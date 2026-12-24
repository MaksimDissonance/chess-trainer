import random
import re
import sqlite3
from contextlib import closing
from pathlib import Path

from fastapi import FastAPI, HTTPException

from .config import (
    ANY_MOTIF,
    ANY_MOTIF_TITLE,
    DIFFICULTIES,
    DIFFICULTY_BY_ID,
    MAX_EXCLUDE,
    MOTIF_IDS,
    MOTIFS,
    difficulty_for_range,
    validate_rating_range,
)
from .db import PuzzleDBError, connect, default_db_path
from .openings import OPENING_BY_ID, OPENINGS, get_situation
from .puzzle_service import (
    build_opening_puzzle,
    build_puzzle,
    count_opening_puzzles,
    count_opening_puzzles_in_range,
    pick_opening_puzzle,
    pick_opening_puzzle_by_rating,
    pick_puzzle,
    pick_puzzle_by_rating,
)
from .schemas import (
    AnyMotifOut,
    DifficultyOut,
    HealthOut,
    MetaOut,
    MotifOut,
    OpeningOut,
    OpeningPuzzleOut,
    OpeningsOut,
    PuzzleOut,
    SituationOut,
    TheoryInfoOut,
    TheoryNodeOut,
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


def create_app(db_path: Path | None = None, book_path: Path | None = None) -> FastAPI:
    application = FastAPI(title="Шахматный тренер API")
    application.state.db_path = db_path or default_db_path()
    application.state.book_path = book_path or default_book_path()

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
    ) -> PuzzleOut:
        if motif != ANY_MOTIF and motif not in MOTIF_IDS:
            raise HTTPException(status_code=422, detail=f"Неизвестный приём: {motif}")
        _validate_difficulty(difficulty)
        exclude_ids = _parse_exclude(exclude)
        rating_range = _parse_rating_range(min_rating, max_rating)

        con = open_db()
        with closing(con):
            if rating_range is not None:
                lo, hi = rating_range
                row = pick_puzzle_by_rating(con, motif, lo, hi, exclude_ids)
                difficulty_out = difficulty_for_range(lo, hi)
            else:
                row = pick_puzzle(con, motif, difficulty, exclude_ids)
                difficulty_out = difficulty
            if row is None:
                raise HTTPException(status_code=404, detail="Нет задач для выбранных параметров")
            try:
                return build_puzzle(row, motif, difficulty_out)
            except ValueError as exc:
                raise HTTPException(
                    status_code=500, detail=f"Повреждённая задача {row['id']}: {exc}"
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

        con = open_db()
        with closing(con):
            if rating_range is not None:
                lo, hi = rating_range
                row = pick_opening_puzzle_by_rating(
                    con, opening, situation, lo, hi, exclude_ids
                )
                difficulty_out = difficulty_for_range(lo, hi)
            else:
                row = pick_opening_puzzle(con, opening, situation, difficulty, exclude_ids)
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

    return application


app = create_app()
