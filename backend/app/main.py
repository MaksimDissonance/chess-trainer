import random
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
)
from .db import PuzzleDBError, connect, default_db_path
from .openings import OPENING_BY_ID, OPENINGS, get_situation
from .puzzle_service import (
    build_opening_puzzle,
    build_puzzle,
    count_opening_puzzles,
    pick_opening_puzzle,
    pick_puzzle,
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
)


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


def create_app(db_path: Path | None = None) -> FastAPI:
    application = FastAPI(title="Шахматный тренер API")
    application.state.db_path = db_path or default_db_path()

    def open_db():
        try:
            return connect(application.state.db_path)
        except PuzzleDBError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    @application.get("/api/health", response_model=HealthOut)
    def health() -> HealthOut:
        return HealthOut(status="ok")

    @application.get("/api/meta", response_model=MetaOut)
    def meta() -> MetaOut:
        return meta_payload()

    @application.get("/api/puzzles/next", response_model=PuzzleOut)
    def next_puzzle(motif: str = ANY_MOTIF, difficulty: str = "easy", exclude: str = "") -> PuzzleOut:
        if motif != ANY_MOTIF and motif not in MOTIF_IDS:
            raise HTTPException(status_code=422, detail=f"Неизвестный приём: {motif}")
        _validate_difficulty(difficulty)
        exclude_ids = _parse_exclude(exclude)

        con = open_db()
        with closing(con):
            row = pick_puzzle(con, motif, difficulty, exclude_ids)
            if row is None:
                raise HTTPException(status_code=404, detail="Нет задач для выбранных параметров")
            try:
                return build_puzzle(row, motif, difficulty)
            except ValueError as exc:
                raise HTTPException(
                    status_code=500, detail=f"Повреждённая задача {row['id']}: {exc}"
                ) from exc

    @application.get("/api/openings", response_model=OpeningsOut)
    def openings() -> OpeningsOut:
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
                    situations.append(
                        SituationOut(
                            id=situation.id,
                            title=situation.title,
                            description=situation.description,
                            count=sum(counts.values()),
                            counts=counts,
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
    ) -> OpeningPuzzleOut:
        if opening not in OPENING_BY_ID:
            raise HTTPException(status_code=422, detail=f"Неизвестный дебют: {opening}")
        if get_situation(opening, situation) is None:
            raise HTTPException(
                status_code=422, detail=f"Неизвестная ситуация дебюта: {opening}/{situation}"
            )
        _validate_difficulty(difficulty)
        exclude_ids = _parse_exclude(exclude)

        con = open_db()
        with closing(con):
            row = pick_opening_puzzle(con, opening, situation, difficulty, exclude_ids)
            if row is None:
                raise HTTPException(
                    status_code=404, detail="Нет задач для выбранной ситуации и сложности"
                )
            try:
                return build_opening_puzzle(row, opening, situation, difficulty)
            except ValueError as exc:
                raise HTTPException(
                    status_code=500, detail=f"Повреждённая задача {row['id']}: {exc}"
                ) from exc

    return application


app = create_app()
