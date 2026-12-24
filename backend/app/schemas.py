from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class ApiModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class HealthOut(ApiModel):
    status: str


class MotifOut(ApiModel):
    id: str
    title: str
    description: str


class AnyMotifOut(ApiModel):
    id: str
    title: str


class DifficultyOut(ApiModel):
    id: str
    title: str
    min: int
    max: int


class MetaOut(ApiModel):
    motifs: list[MotifOut]
    difficulties: list[DifficultyOut]
    any_motif: AnyMotifOut


class PuzzleOut(ApiModel):
    id: str
    fen: str
    moves: list[str]
    rating: int
    themes: list[str]
    motif: str | None
    motif_title: str
    difficulty: str
    side_to_move: str
    game_url: str | None


class SituationOut(ApiModel):
    id: str
    title: str
    description: str
    count: int
    counts: dict[str, int]
    # Число задач ситуации в запрошенном диапазоне рейтинга (если диапазон передан)
    range_count: int | None = None


class OpeningOut(ApiModel):
    id: str
    title: str
    eco: str
    moves: str
    summary: str
    ideas: list[str]
    lines: list[str]
    situations: list[SituationOut]


class OpeningsOut(ApiModel):
    openings: list[OpeningOut]
    difficulties: list[DifficultyOut]


class OpeningPuzzleOut(PuzzleOut):
    opening_id: str
    opening_title: str
    situation_id: str
    situation_title: str
