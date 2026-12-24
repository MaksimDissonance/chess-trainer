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


# ---------- Тренажёр теории дебютов ----------


class TheoryMoveOut(ApiModel):
    uci: str
    san: str
    games: int
    # Доля хода среди всех партий позиции (для показа «% партий»)
    frequency: float
    # Вероятность выбора среди книжных ходов (сумма по ходам ноды = 1)
    weight: float
    score: float | None
    is_best: bool


class TheoryLineOut(ApiModel):
    id: str
    title: str
    moves: list[str]
    san: list[str]


class TheoryOpeningOut(ApiModel):
    id: str
    title: str
    our_color: str
    root_fen: str
    root_last_move: list[str] | None
    nodes: int
    max_ply: int
    main_line_san: str | None
    lines: list[TheoryLineOut]


class TheoryInfoOut(ApiModel):
    sources: list[str]
    built_at: str | None
    openings: list[TheoryOpeningOut]


class TheoryNodeOut(ApiModel):
    opening: str
    opening_title: str
    path: str
    fen: str
    ply: int
    our_color: str
    our_turn: bool
    terminal: bool
    last_move: list[str] | None
    last_move_san: str | None
    total_games: int
    opening_name: str | None
    moves: list[TheoryMoveOut]
