import random
import re
import sqlite3
from contextlib import closing
from pathlib import Path

from fastapi import FastAPI, HTTPException

from .adaptive import choose_adaptive_opening, choose_adaptive_tactics
from .config import (
    ANY_MOTIF,
    ANY_MOTIF_TITLE,
    DIFFICULTIES,
    DIFFICULTY_BY_ID,
    MAX_EXCLUDE,
    MAX_RATING,
    MIN_RATING,
    MOTIF_IDS,
    MOTIFS,
    difficulty_for_range,
    validate_rating_range,
)
from .coach_service import CoachError, CoachService
from .db import PuzzleDBError, connect, default_db_path
from .profile_db import connect_profile, default_profile_db_path
from .profile_service import (
    get_profile,
    record_attempt as record_profile_attempt,
    reset_profile,
    set_chess_com_rating,
)
from .evaluation import validate_settings
from .game_analysis import GameAnalysisManager
from .game_db import connect_games, default_games_db_path
from .game_service import (
    delete_game as delete_game_row,
    get_game as get_game_row,
    get_mistakes as get_game_mistakes,
    import_pgn as import_games_pgn,
    list_games as list_game_rows,
)
from .openings import OPENING_BY_ID, OPENINGS, get_situation
from .puzzle_service import (
    build_opening_puzzle,
    build_puzzle,
    count_opening_puzzles,
    count_opening_puzzles_in_range,
    fetch_puzzle_by_id,
    pick_opening_puzzle,
    pick_opening_puzzle_by_rating,
    pick_puzzle,
    pick_puzzle_by_rating,
)
from .schemas import (
    AnyMotifOut,
    AttemptIn,
    AttemptResultOut,
    CoachAnswerOut,
    CoachAskIn,
    CoachStatusOut,
    DifficultyOut,
    EngineMoveOut,
    EngineStatusOut,
    EvalOut,
    GameAnalyzeIn,
    GameAnalysisOut,
    GameCountsOut,
    GameDeletedOut,
    GameImportIn,
    GameMistakeOut,
    GameMistakesOut,
    GameSummaryOut,
    GamesImportOut,
    GamesListOut,
    HealthOut,
    MetaOut,
    MotifOut,
    OpeningOut,
    OpeningPuzzleOut,
    OpeningsOut,
    ProfileOut,
    ProfileSettingsIn,
    PuzzleOut,
    SituationOut,
    SkippedGameOut,
    TheoryInfoOut,
    TheoryNodeOut,
)
from .stockfish_engine import (
    EngineUnavailableError,
    GameBusyError,
    InvalidFenError,
    LiveEvaluator,
)
from .theory_service import (
    BookDBError,
    connect_book,
    default_book_path,
    get_info as get_theory_info,
    get_node as get_theory_node,
)

_PATH_TOKEN = re.compile(r"^[a-h][1-8][a-h][1-8][qrbn]?$")
_MAX_BOOK_PATH_TOKENS = 40


def meta_payload() -> MetaOut:
    return MetaOut(
        motifs=[MotifOut(id=m.id, title=m.title, description=m.description) for m in MOTIFS],
        difficulties=[
            DifficultyOut(id=d.id, title=d.title, min=d.min_rating, max=d.max_rating)
            for d in DIFFICULTIES
        ],
        any_motif=AnyMotifOut(id=ANY_MOTIF, title=ANY_MOTIF_TITLE),
    )


def _parse_exclude(exclude: str) -> set[str]:
    ids = {item for item in exclude.split(",") if item}
    if len(ids) > MAX_EXCLUDE:
        raise HTTPException(status_code=422, detail=f"Можно исключить не более {MAX_EXCLUDE} задач")
    return ids


def _validate_difficulty(difficulty: str) -> None:
    if difficulty not in DIFFICULTY_BY_ID:
        raise HTTPException(status_code=422, detail=f"Неизвестная сложность: {difficulty}")


def _parse_solution_moves(solution_moves: int | None) -> int | None:
    if solution_moves is None:
        return None
    if not (1 <= solution_moves <= 5):
        raise HTTPException(
            status_code=422, detail="Число ходов в решении должно быть от 1 до 5"
        )
    return solution_moves


def _parse_rating_range(min_rating: int | None, max_rating: int | None) -> tuple[int, int] | None:
    """Произвольный диапазон рейтинга: либо оба параметра, либо ни одного."""
    if min_rating is None and max_rating is None:
        return None
    if min_rating is None or max_rating is None:
        raise HTTPException(
            status_code=422, detail="Укажите оба параметра диапазона рейтинга: min_rating и max_rating"
        )
    try:
        validate_rating_range(min_rating, max_rating)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return min_rating, max_rating


def _validate_book_path(path: str) -> str:
    normalized = " ".join(path.split())
    if not normalized:
        return ""
    tokens = normalized.split(" ")
    if len(tokens) > _MAX_BOOK_PATH_TOKENS or any(not _PATH_TOKEN.match(t) for t in tokens):
        raise HTTPException(status_code=422, detail="Некорректный путь (ожидаются ходы UCI через пробел)")
    return normalized


def create_app(
    db_path: Path | None = None,
    book_path: Path | None = None,
    games_db_path: Path | None = None,
    profile_db_path: Path | None = None,
    game_manager: GameAnalysisManager | None = None,
    live_evaluator: LiveEvaluator | None = None,
    coach_service: CoachService | None = None,
) -> FastAPI:
    application = FastAPI(title="Шахматный тренер API")
    application.state.db_path = db_path or default_db_path()
    application.state.book_path = book_path or default_book_path()
    application.state.games_db_path = (
        Path(games_db_path) if games_db_path is not None else default_games_db_path()
    )
    application.state.profile_db_path = (
        Path(profile_db_path) if profile_db_path is not None else default_profile_db_path()
    )
    application.state.game_manager = game_manager or GameAnalysisManager(
        application.state.games_db_path
    )
    application.state.live_evaluator = live_evaluator or LiveEvaluator()
    application.state.coach_service = coach_service or CoachService(
        application.state.games_db_path
    )

    def open_db():
        try:
            return connect(application.state.db_path)
        except PuzzleDBError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    def open_book():
        try:
            return connect_book(application.state.book_path)
        except BookDBError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    def open_games():
        try:
            return connect_games(application.state.games_db_path)
        except sqlite3.Error as exc:
            raise HTTPException(
                status_code=503,
                detail=f"База партий повреждена или недоступна ({exc}).",
            ) from exc

    def open_profile():
        try:
            return connect_profile(application.state.profile_db_path)
        except sqlite3.Error as exc:
            raise HTTPException(
                status_code=503,
                detail=f"База профиля повреждена или недоступна ({exc}).",
            ) from exc

    def games_unavailable(exc: sqlite3.Error) -> HTTPException:
        return HTTPException(
            status_code=503,
            detail=f"База партий повреждена или недоступна ({exc}).",
        )

    def book_unavailable(exc: sqlite3.Error) -> HTTPException:
        return HTTPException(
            status_code=503,
            detail=(
                f"Книга дебютов повреждена или недоступна ({exc}). "
                "Пересоберите: python scripts/build_opening_book.py"
            ),
        )

    @application.get("/api/health", response_model=HealthOut)
    def health() -> HealthOut:
        return HealthOut(status="ok")

    @application.get("/api/meta", response_model=MetaOut)
    def meta() -> MetaOut:
        return meta_payload()

    @application.get("/api/puzzles/next", response_model=PuzzleOut)
    def next_puzzle(
        motif: str = ANY_MOTIF,
        difficulty: str = "easy",
        exclude: str = "",
        min_rating: int | None = None,
        max_rating: int | None = None,
        adaptive: bool = False,
        solution_moves: int | None = None,
    ) -> PuzzleOut:
        if motif != ANY_MOTIF and motif not in MOTIF_IDS:
            raise HTTPException(status_code=422, detail=f"Неизвестный приём: {motif}")
        _validate_difficulty(difficulty)
        exclude_ids = _parse_exclude(exclude)
        rating_range = _parse_rating_range(min_rating, max_rating)
        solution_moves = _parse_solution_moves(solution_moves)

        if adaptive:
            con = open_db()
            with closing(con):
                pcon = open_profile()
                with closing(pcon):
                    row, chosen, target = choose_adaptive_tactics(
                        con,
                        pcon,
                        motif,
                        exclude_ids,
                        random.Random(),
                        solution_moves=solution_moves,
                    )
                if row is None:
                    raise HTTPException(
                        status_code=404, detail="Нет задач для выбранных параметров"
                    )
                lo = max(MIN_RATING, target - 200)
                hi = min(MAX_RATING, target + 200)
                difficulty_out = difficulty_for_range(lo, hi)
                try:
                    return build_puzzle(row, chosen, difficulty_out)
                except ValueError as exc:
                    raise HTTPException(
                        status_code=500, detail=f"Повреждённая задача {row['id']}: {exc}"
                    ) from exc

        con = open_db()
        with closing(con):
            if rating_range is not None:
                lo, hi = rating_range
                row = pick_puzzle_by_rating(
                    con, motif, lo, hi, exclude_ids, solution_moves=solution_moves
                )
                difficulty_out = difficulty_for_range(lo, hi)
            else:
                row = pick_puzzle(
                    con, motif, difficulty, exclude_ids, solution_moves=solution_moves
                )
                difficulty_out = difficulty
            if row is None:
                raise HTTPException(status_code=404, detail="Нет задач для выбранных параметров")
            try:
                return build_puzzle(row, motif, difficulty_out)
            except ValueError as exc:
                raise HTTPException(
                    status_code=500, detail=f"Повреждённая задача {row['id']}: {exc}"
                ) from exc

    @application.get("/api/puzzles/{puzzle_id}", response_model=PuzzleOut)
    def puzzle_by_id(puzzle_id: str) -> PuzzleOut:
        con = open_db()
        with closing(con):
            row = fetch_puzzle_by_id(con, puzzle_id)
            if row is None:
                raise HTTPException(status_code=404, detail="Задача не найдена")
            difficulty_out = next(
                (
                    d.id
                    for d in DIFFICULTIES
                    if d.min_rating <= row["rating"] <= d.max_rating
                ),
                "custom",
            )
            try:
                return build_puzzle(row, ANY_MOTIF, difficulty_out)
            except ValueError as exc:
                raise HTTPException(
                    status_code=500, detail=f"Повреждённая задача {row['id']}: {exc}"
                ) from exc

    # ---------- Профиль: рейтинг тренажёра и время решения ----------

    @application.get("/api/profile", response_model=ProfileOut)
    def profile_get() -> ProfileOut:
        con = open_profile()
        try:
            with closing(con):
                return get_profile(con)
        except sqlite3.Error as exc:
            raise HTTPException(
                status_code=503, detail=f"База профиля повреждена или недоступна ({exc})."
            ) from exc

    @application.put("/api/profile", response_model=ProfileOut)
    def profile_put(payload: ProfileSettingsIn) -> ProfileOut:
        con = open_profile()
        try:
            with closing(con):
                return set_chess_com_rating(con, payload.chess_com_rating)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except sqlite3.Error as exc:
            raise HTTPException(
                status_code=503, detail=f"База профиля повреждена или недоступна ({exc})."
            ) from exc

    @application.post("/api/profile/attempt", response_model=AttemptResultOut)
    def profile_attempt(payload: AttemptIn) -> AttemptResultOut:
        con = open_profile()
        try:
            with closing(con):
                return record_profile_attempt(con, payload)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except sqlite3.Error as exc:
            raise HTTPException(
                status_code=503, detail=f"База профиля повреждена или недоступна ({exc})."
            ) from exc

    @application.post("/api/profile/reset", response_model=ProfileOut)
    def profile_reset() -> ProfileOut:
        con = open_profile()
        try:
            with closing(con):
                return reset_profile(con)
        except sqlite3.Error as exc:
            raise HTTPException(
                status_code=503, detail=f"База профиля повреждена или недоступна ({exc})."
            ) from exc

    @application.get("/api/openings", response_model=OpeningsOut)
    def openings(
        min_rating: int | None = None,
        max_rating: int | None = None,
    ) -> OpeningsOut:
        rating_range = _parse_rating_range(min_rating, max_rating)
        con = open_db()
        result: list[OpeningOut] = []
        with closing(con):
            for opening in OPENINGS:
                situations: list[SituationOut] = []
                for situation in opening.situations:
                    counts = {
                        d.id: count_opening_puzzles(con, opening.id, situation.id, d.id)
                        for d in DIFFICULTIES
                    }
                    range_count = (
                        count_opening_puzzles_in_range(
                            con, opening.id, situation.id, rating_range[0], rating_range[1]
                        )
                        if rating_range is not None
                        else None
                    )
                    situations.append(
                        SituationOut(
                            id=situation.id,
                            title=situation.title,
                            description=situation.description,
                            count=sum(counts.values()),
                            counts=counts,
                            range_count=range_count,
                        )
                    )
                result.append(
                    OpeningOut(
                        id=opening.id,
                        title=opening.title,
                        eco=opening.eco,
                        moves=opening.moves,
                        summary=opening.summary,
                        ideas=list(opening.ideas),
                        lines=list(opening.lines),
                        situations=situations,
                    )
                )
        return OpeningsOut(
            openings=result,
            difficulties=[
                DifficultyOut(id=d.id, title=d.title, min=d.min_rating, max=d.max_rating)
                for d in DIFFICULTIES
            ],
        )

    @application.get("/api/openings/next", response_model=OpeningPuzzleOut)
    def next_opening_puzzle(
        opening: str = "french",
        situation: str = "all",
        difficulty: str = "medium",
        exclude: str = "",
        min_rating: int | None = None,
        max_rating: int | None = None,
        adaptive: bool = False,
        solution_moves: int | None = None,
    ) -> OpeningPuzzleOut:
        if opening not in OPENING_BY_ID:
            raise HTTPException(status_code=422, detail=f"Неизвестный дебют: {opening}")
        if get_situation(opening, situation) is None:
            raise HTTPException(
                status_code=422, detail=f"Неизвестная ситуация дебюта: {opening}/{situation}"
            )
        _validate_difficulty(difficulty)
        exclude_ids = _parse_exclude(exclude)
        rating_range = _parse_rating_range(min_rating, max_rating)
        solution_moves = _parse_solution_moves(solution_moves)

        if adaptive:
            con = open_db()
            with closing(con):
                pcon = open_profile()
                with closing(pcon):
                    row, target = choose_adaptive_opening(
                        con,
                        pcon,
                        opening,
                        situation,
                        exclude_ids,
                        random.Random(),
                        solution_moves=solution_moves,
                    )
                if row is None:
                    raise HTTPException(
                        status_code=404, detail="Нет задач для выбранных параметров"
                    )
                lo = max(MIN_RATING, target - 200)
                hi = min(MAX_RATING, target + 200)
                try:
                    return build_opening_puzzle(row, opening, situation, difficulty_for_range(lo, hi))
                except ValueError as exc:
                    raise HTTPException(
                        status_code=500, detail=f"Повреждённая задача {row['id']}: {exc}"
                    ) from exc

        con = open_db()
        with closing(con):
            if rating_range is not None:
                lo, hi = rating_range
                row = pick_opening_puzzle_by_rating(
                    con,
                    opening,
                    situation,
                    lo,
                    hi,
                    exclude_ids,
                    solution_moves=solution_moves,
                )
                difficulty_out = difficulty_for_range(lo, hi)
            else:
                row = pick_opening_puzzle(
                    con,
                    opening,
                    situation,
                    difficulty,
                    exclude_ids,
                    solution_moves=solution_moves,
                )
                difficulty_out = difficulty
            if row is None:
                raise HTTPException(status_code=404, detail="Нет задач для выбранных параметров")
            try:
                return build_opening_puzzle(row, opening, situation, difficulty_out)
            except ValueError as exc:
                raise HTTPException(
                    status_code=500, detail=f"Повреждённая задача {row['id']}: {exc}"
                ) from exc

    @application.get("/api/theory", response_model=TheoryInfoOut)
    def theory_info() -> TheoryInfoOut:
        con = open_book()
        try:
            with closing(con):
                return get_theory_info(con)
        except sqlite3.Error as exc:
            raise book_unavailable(exc) from exc

    @application.get("/api/theory/node", response_model=TheoryNodeOut)
    def theory_node(opening: str = "french", path: str = "") -> TheoryNodeOut:
        if opening not in OPENING_BY_ID:
            raise HTTPException(status_code=422, detail=f"Неизвестный дебют: {opening}")
        normalized = _validate_book_path(path)
        con = open_book()
        try:
            with closing(con):
                node = get_theory_node(con, opening, normalized)
                if node is None:
                    raise HTTPException(
                        status_code=404, detail="Позиция не найдена в книге дебютов"
                    )
                return node
        except sqlite3.Error as exc:
            raise book_unavailable(exc) from exc

    # ---------- Анализ партий и live-оценка ----------

    def engine_out() -> EngineStatusOut:
        status = application.state.game_manager.engine_status()
        return EngineStatusOut(available=status.available, path=status.path, error=status.error)

    @application.get("/api/games/engine", response_model=EngineStatusOut)
    def games_engine() -> EngineStatusOut:
        return engine_out()

    @application.get("/api/games", response_model=GamesListOut)
    def games_list() -> GamesListOut:
        con = open_games()
        try:
            with closing(con):
                games = list_game_rows(con)
        except sqlite3.Error as exc:
            raise games_unavailable(exc) from exc
        return GamesListOut(engine=engine_out(), games=games)

    @application.post("/api/games/import", response_model=GamesImportOut)
    def games_import(payload: GameImportIn) -> GamesImportOut:
        con = open_games()
        try:
            with closing(con):
                ids, skipped, duplicates = import_games_pgn(con, payload.pgn)
                imported = []
                for game_id in ids:
                    summary = get_game_row(con, game_id)
                    if summary is not None:
                        imported.append(summary)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except sqlite3.Error as exc:
            raise games_unavailable(exc) from exc
        if not ids and duplicates == 0 and skipped:
            raise HTTPException(
                status_code=422,
                detail=f"Не удалось разобрать PGN: {skipped[0].reason}",
            )
        return GamesImportOut(
            imported=imported,
            skipped=[SkippedGameOut(index=item.index, reason=item.reason) for item in skipped],
            duplicates=duplicates,
        )

    @application.delete("/api/games/{game_id}", response_model=GameDeletedOut)
    def games_delete(game_id: int) -> GameDeletedOut:
        if application.state.game_manager.is_active(game_id):
            raise HTTPException(
                status_code=409, detail="Нельзя удалить партию, пока идёт её анализ"
            )
        con = open_games()
        try:
            with closing(con):
                deleted = delete_game_row(con, game_id)
        except sqlite3.Error as exc:
            raise games_unavailable(exc) from exc
        if not deleted:
            raise HTTPException(status_code=404, detail="Партия не найдена")
        return GameDeletedOut(deleted=True)

    @application.post("/api/games/{game_id}/analyze", response_model=GameSummaryOut)
    def games_analyze(game_id: int, payload: GameAnalyzeIn) -> GameSummaryOut:
        try:
            settings = validate_settings(
                payload.side,
                payload.inaccuracy,
                payload.mistake,
                payload.blunder,
                payload.movetime_ms,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        con = open_games()
        try:
            with closing(con):
                existing = get_game_row(con, game_id)
        except sqlite3.Error as exc:
            raise games_unavailable(exc) from exc
        if existing is None:
            raise HTTPException(status_code=404, detail="Партия не найдена")
        try:
            application.state.game_manager.start_analysis(game_id, settings)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail="Партия не найдена") from exc
        except GameBusyError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except EngineUnavailableError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        con = open_games()
        try:
            with closing(con):
                summary = get_game_row(con, game_id) or existing
        except sqlite3.Error:
            summary = existing
        return summary

    @application.get("/api/games/{game_id}/mistakes", response_model=GameMistakesOut)
    def games_mistakes(game_id: int) -> GameMistakesOut:
        con = open_games()
        try:
            with closing(con):
                if get_game_row(con, game_id) is None:
                    raise HTTPException(status_code=404, detail="Партия не найдена")
                mistakes = get_game_mistakes(con, game_id)
        except HTTPException:
            raise
        except sqlite3.Error as exc:
            raise games_unavailable(exc) from exc
        return GameMistakesOut(game_id=game_id, mistakes=mistakes)

    # ---------- Учитель по фактам Stockfish ----------

    @application.get("/api/coach/status", response_model=CoachStatusOut)
    def coach_status() -> CoachStatusOut:
        return application.state.coach_service.engine_status()

    @application.post("/api/coach/ask", response_model=CoachAnswerOut)
    def coach_ask(payload: CoachAskIn) -> CoachAnswerOut:
        try:
            return application.state.coach_service.ask(payload)
        except CoachError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
        except InvalidFenError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except EngineUnavailableError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except sqlite3.Error as exc:
            raise HTTPException(
                status_code=503,
                detail=f"База партий повреждена или недоступна ({exc}).",
            ) from exc

    @application.get("/api/eval", response_model=EvalOut)
    def eval_position(fen: str = "") -> EvalOut:
        if not fen.strip():
            raise HTTPException(status_code=422, detail="Не указан FEN позиции")
        try:
            score = application.state.live_evaluator.evaluate(fen)
        except InvalidFenError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except EngineUnavailableError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        return EvalOut(fen=fen, cp=score.cp, mate=score.mate, win=score.win)

    @application.get("/api/engine/move", response_model=EngineMoveOut)
    def engine_best_move(fen: str = "", movetime_ms: int = 300) -> EngineMoveOut:
        if not fen.strip():
            raise HTTPException(status_code=422, detail="Не указан FEN позиции")
        if not (100 <= movetime_ms <= 5000):
            raise HTTPException(
                status_code=422, detail="Время на ход должно быть от 100 до 5000 мс"
            )
        try:
            move = application.state.live_evaluator.best_move(fen, movetime_ms)
        except InvalidFenError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except EngineUnavailableError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        return EngineMoveOut(
            best_uci=move.best_uci, best_san=move.best_san, fen_after=move.fen_after
        )

    return application


app = create_app()
