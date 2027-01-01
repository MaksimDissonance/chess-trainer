from pydantic import BaseModel, ConfigDict, StrictInt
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


# ---------- Анализ партий и live-оценка ----------


class EngineStatusOut(ApiModel):
    available: bool
    path: str | None = None
    error: str | None = None


class EvalOut(ApiModel):
    fen: str
    cp: int | None = None
    mate: int | None = None
    win: float


class EngineMoveOut(ApiModel):
    best_uci: str
    best_san: str
    fen_after: str


class GameCountsOut(ApiModel):
    inaccuracy: int = 0
    mistake: int = 0
    blunder: int = 0


class GameAnalysisOut(ApiModel):
    status: str
    progress: int
    total: int
    side: str
    inaccuracy: float
    mistake: float
    blunder: float
    movetime_ms: int
    analyzed_at: str | None = None
    error: str | None = None
    counts: GameCountsOut


class GameSummaryOut(ApiModel):
    id: int
    white: str
    black: str
    white_elo: int | None = None
    black_elo: int | None = None
    result: str
    event: str | None = None
    site: str | None = None
    date: str | None = None
    eco: str | None = None
    opening: str | None = None
    moves_count: int
    imported_at: str
    analysis: GameAnalysisOut | None = None


class GamesListOut(ApiModel):
    engine: EngineStatusOut
    games: list[GameSummaryOut]


class GameImportIn(ApiModel):
    pgn: str


class SkippedGameOut(ApiModel):
    index: int
    reason: str


class GamesImportOut(ApiModel):
    imported: list[GameSummaryOut]
    skipped: list[SkippedGameOut]
    duplicates: int


class GameAnalyzeIn(ApiModel):
    side: str = "both"
    inaccuracy: float = 10.0
    mistake: float = 20.0
    blunder: float = 30.0
    movetime_ms: int = 500


class GameMistakeOut(ApiModel):
    id: int
    game_id: int
    ply: int
    move_number: int
    color: str
    played_uci: str
    played_san: str
    best_uci: str
    best_san: str
    accepted_ucis: list[str]
    fen: str
    eval_before_cp: int | None = None
    eval_before_mate: int | None = None
    eval_after_cp: int | None = None
    eval_after_mate: int | None = None
    win_before: float
    win_after: float
    loss: float
    classification: str
    pv_san: list[str]
    hint_text: str


class GameMistakesOut(ApiModel):
    game_id: int
    mistakes: list[GameMistakeOut]


class GameDeletedOut(ApiModel):
    deleted: bool


# ---------- Учитель по фактам Stockfish ----------


class CoachAskIn(ApiModel):
    game_id: int | None = None
    ply: int | None = None
    fen: str | None = None
    question: str = "auto"
    candidate: str | None = None


class CoachStatusOut(ApiModel):
    llm_enabled: bool = False
    llm_available: bool = False
    model: str | None = None
    mode: str = "deterministic"


class CoachMetaOut(ApiModel):
    source: str = "deterministic"
    model: str | None = None
    cached: bool = False
    engine: str | None = None
    movetime_ms: int
    multipv: int = 3
    depth: int | None = None


class CoachPositionOut(ApiModel):
    fen_before: str
    fen_after: str | None = None
    ply: int | None = None
    move_number: int | None = None
    mover: str
    played_uci: str | None = None
    played_san: str | None = None


class CoachTargetOut(ApiModel):
    uci: str
    san: str
    verdict: str
    loss: float
    win_for_mover_before: float
    win_for_mover_after: float
    classification: str | None = None


class CoachBestOut(ApiModel):
    uci: str
    san: str
    rank: int = 1
    win_for_mover: float
    pv_san: list[str]


class CoachRefutationOut(ApiModel):
    uci: str
    san: str
    win_for_mover_after: float
    score_cp: int | None = None
    score_mate: int | None = None
    pv_san: list[str]


class CoachAlternativeOut(ApiModel):
    uci: str
    san: str
    win_for_mover: float | None = None
    loss: float | None = None
    accepted: bool = True
    pv_san: list[str] = []


class CoachFactOut(ApiModel):
    label: str
    value: str


class CoachAnswerTextOut(ApiModel):
    title: str
    paragraphs: list[str]
    facts: list[CoachFactOut]


class CoachSuggestedQuestionOut(ApiModel):
    intent: str
    label: str
    candidate: str | None = None


class CoachAnswerOut(ApiModel):
    meta: CoachMetaOut
    position: CoachPositionOut
    target: CoachTargetOut | None = None
    best: CoachBestOut
    refutation: CoachRefutationOut | None = None
    alternatives: list[CoachAlternativeOut]
    answer: CoachAnswerTextOut
    llm_comment: str | None = None
    suggested_questions: list[CoachSuggestedQuestionOut]


# ---------- Профиль: рейтинг тренажёра и время решения ----------


class ProfileCategoryOut(ApiModel):
    key: str
    title: str
    rated: bool
    rating: int
    rd: int
    attempts: int
    solved: int
    avg_time_ms: int | None = None
    last_duration_ms: int | None = None


class DepthMedianOut(ApiModel):
    moves: int
    attempts: int
    median_ms: int


class TrainingStatsOut(ApiModel):
    """Процессные метрики тактики: свежие задачи отдельно от повторов, медиана времени по глубине."""

    fresh_attempts: int
    fresh_solved: int
    repeat_attempts: int
    repeat_solved: int
    depth_medians: list[DepthMedianOut]


class ProfileOut(ApiModel):
    chess_com_rating: int
    total_attempts: int
    # Решено задач за всё время: тактика, дебютные задачи и тренировка ошибок (без открытых ответов и теории).
    total_solved: int = 0
    categories: list[ProfileCategoryOut]
    training_stats: TrainingStatsOut


class ProfileSettingsIn(ApiModel):
    chess_com_rating: int


class AttemptIn(ApiModel):
    kind: str
    result: str
    duration_ms: int
    puzzle_id: str | None = None
    puzzle_rating: int | None = None
    motif: str | None = None
    opening_id: str | None = None
    # Глубина решения задачи в ходах игрока (для медианы времени по глубине).
    solution_moves: StrictInt | None = None


class AttemptResultOut(ApiModel):
    profile: ProfileOut
    score: float
