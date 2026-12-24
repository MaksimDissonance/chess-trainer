import os
from pathlib import Path

from fastapi import FastAPI

from .config import ANY_MOTIF, ANY_MOTIF_TITLE, DIFFICULTIES, MOTIFS
from .schemas import AnyMotifOut, DifficultyOut, HealthOut, MetaOut, MotifOut


def default_db_path() -> Path:
    env = os.environ.get("CHESS_TRAINER_DB")
    if env:
        return Path(env)
    return Path(__file__).resolve().parents[2] / "data" / "puzzles.sqlite"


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

    return application


app = create_app()
