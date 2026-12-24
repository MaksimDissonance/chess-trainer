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
from .puzzle_service import build_puzzle, pick_puzzle
from .schemas import AnyMotifOut, DifficultyOut, HealthOut, MetaOut, MotifOut, PuzzleOut


def meta_payload() -> MetaOut:
    return MetaOut(
        motifs=[MotifOut(id=m.id, title=m.title, description=m.description) for m in MOTIFS],
        difficulties=[
            DifficultyOut(id=d.id, title=d.title, min=d.min_rating, max=d.max_rating)
            for d in DIFFICULTIES
        ],
        any_motif=AnyMotifOut(id=ANY_MOTIF, title=ANY_MOTIF_TITLE),
    )


def create_app(db_path: Path | None = None) -> FastAPI:
    application = FastAPI(title="Шахматный тренажёр API")
    application.state.db_path = db_path or default_db_path()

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
        if difficulty not in DIFFICULTY_BY_ID:
            raise HTTPException(status_code=422, detail=f"Неизвестная сложность: {difficulty}")

        exclude_ids = {item for item in exclude.split(",") if item}
        if len(exclude_ids) > MAX_EXCLUDE:
            raise HTTPException(
                status_code=422, detail=f"Можно исключить не более {MAX_EXCLUDE} задач"
            )

        try:
            con = connect(application.state.db_path)
        except PuzzleDBError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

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

    return application


app = create_app()
