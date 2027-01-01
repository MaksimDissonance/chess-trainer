export interface Motif {
  id: string;
  title: string;
  description: string;
}

export interface Difficulty {
  id: string;
  title: string;
  min: number;
  max: number;
}

export interface AnyMotif {
  id: string;
  title: string;
}

export interface Meta {
  motifs: Motif[];
  difficulties: Difficulty[];
  anyMotif: AnyMotif;
}

export type PlayerColor = 'white' | 'black';

export interface Puzzle {
  id: string;
  fen: string;
  moves: string[];
  rating: number;
  themes: string[];
  motif: string | null;
  motifTitle: string;
  difficulty: string;
  sideToMove: PlayerColor;
  gameUrl: string | null;
  // Поля дебютного раздела (есть только у задач из /api/openings/next)
  openingId?: string;
  openingTitle?: string;
  situationId?: string;
  situationTitle?: string;
}

export interface SituationInfo {
  id: string;
  title: string;
  description: string;
  count: number;
  counts: Record<string, number>;
  /** Число задач ситуации в запрошенном диапазоне рейтинга (null — диапазон не запрашивался) */
  rangeCount: number | null;
}

export interface OpeningInfo {
  id: string;
  title: string;
  eco: string;
  moves: string;
  summary: string;
  ideas: string[];
  lines: string[];
  situations: SituationInfo[];
}

export interface OpeningsMeta {
  openings: OpeningInfo[];
  difficulties: Difficulty[];
}

// ---------- Тренажёр теории дебютов ----------

export interface TheoryMove {
  uci: string;
  san: string;
  games: number;
  frequency: number;
  weight: number;
  score: number | null;
  isBest: boolean;
}

export interface TheoryLine {
  id: string;
  title: string;
  moves: string[];
  san: string[];
}

export interface TheoryOpening {
  id: string;
  title: string;
  ourColor: PlayerColor;
  rootFen: string;
  rootLastMove: [string, string] | null;
  nodes: number;
  maxPly: number;
  mainLineSan: string | null;
  lines: TheoryLine[];
}

export interface TheoryInfo {
  sources: string[];
  builtAt: string | null;
  openings: TheoryOpening[];
}

export interface TheoryNode {
  opening: string;
  openingTitle: string;
  path: string;
  fen: string;
  ply: number;
  ourColor: PlayerColor;
  ourTurn: boolean;
  terminal: boolean;
  lastMove: [string, string] | null;
  lastMoveSan: string | null;
  totalGames: number;
  openingName: string | null;
  moves: TheoryMove[];
}

/** Переводит ошибку загрузки в понятное русское сообщение для панели/экрана ошибки. */
export function describeError(error: unknown, fallback: string): string {
  if (error instanceof TypeError) {
    return `${fallback}: нет связи с сервером. Проверьте, что backend запущен на порту 8000.`;
  }
  if (error instanceof Error && error.message) {
    return `${fallback}: ${error.message}`;
  }
  return fallback;
}

async function errorFrom(response: Response): Promise<Error> {
  let detail = `Ошибка сервера (${response.status})`;
  try {
    const body: unknown = await response.json();
    if (
      body !== null &&
      typeof body === 'object' &&
      'detail' in body &&
      typeof (body as { detail: unknown }).detail === 'string' &&
      (body as { detail: string }).detail
    ) {
      detail = (body as { detail: string }).detail;
    }
  } catch {
    // тело не JSON — оставляем общий текст
  }
  return new Error(detail);
}

export async function fetchMeta(): Promise<Meta> {
  const response = await fetch('/api/meta');
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as Meta;
}

export async function fetchPuzzleById(id: string): Promise<Puzzle> {
  const response = await fetch(`/api/puzzles/${encodeURIComponent(id)}`);
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as Puzzle;
}

export async function fetchNextPuzzle(params: {
  motif: string;
  difficulty?: string;
  minRating?: number;
  maxRating?: number;
  exclude: string[];
  adaptive?: boolean;
  solutionMoves?: number | null;
}): Promise<Puzzle> {
  const query = new URLSearchParams({ motif: params.motif });
  if (params.difficulty) query.set('difficulty', params.difficulty);
  if (params.minRating !== undefined) query.set('min_rating', String(params.minRating));
  if (params.maxRating !== undefined) query.set('max_rating', String(params.maxRating));
  if (params.adaptive) query.set('adaptive', 'true');
  if (params.solutionMoves != null) query.set('solution_moves', String(params.solutionMoves));
  query.set('exclude', params.exclude.join(','));
  const response = await fetch(`/api/puzzles/next?${query.toString()}`);
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as Puzzle;
}

export async function fetchOpenings(range?: { min: number; max: number }): Promise<OpeningsMeta> {
  const query = new URLSearchParams();
  if (range) {
    query.set('min_rating', String(range.min));
    query.set('max_rating', String(range.max));
  }
  const suffix = query.toString();
  const response = await fetch(`/api/openings${suffix ? `?${suffix}` : ''}`);
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as OpeningsMeta;
}

export async function fetchNextOpeningPuzzle(params: {
  opening: string;
  situation: string;
  minRating?: number;
  maxRating?: number;
  exclude: string[];
  adaptive?: boolean;
  solutionMoves?: number | null;
}): Promise<Puzzle> {
  const query = new URLSearchParams({
    opening: params.opening,
    situation: params.situation,
    exclude: params.exclude.join(','),
  });
  if (params.minRating !== undefined) query.set('min_rating', String(params.minRating));
  if (params.maxRating !== undefined) query.set('max_rating', String(params.maxRating));
  if (params.adaptive) query.set('adaptive', 'true');
  if (params.solutionMoves != null) query.set('solution_moves', String(params.solutionMoves));
  const response = await fetch(`/api/openings/next?${query.toString()}`);
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as Puzzle;
}

export async function fetchTheoryInfo(): Promise<TheoryInfo> {
  const response = await fetch('/api/theory');
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as TheoryInfo;
}

export async function fetchTheoryNode(opening: string, path: string[]): Promise<TheoryNode> {
  const query = new URLSearchParams({ opening, path: path.join(' ') });
  const response = await fetch(`/api/theory/node?${query.toString()}`);
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as TheoryNode;
}

// ---------- Анализ партий и live-оценка ----------

export interface EngineStatus {
  available: boolean;
  path: string | null;
  error: string | null;
}

export interface EvalScore {
  fen: string;
  cp: number | null;
  mate: number | null;
  win: number;
}

export interface EngineMove {
  bestUci: string;
  bestSan: string;
  fenAfter: string;
}

export type GameClassification = 'inaccuracy' | 'mistake' | 'blunder';
export type GameSide = 'both' | 'white' | 'black';
export type GameAnalysisStatus = 'queued' | 'analyzing' | 'done' | 'error';

export interface GameCounts {
  inaccuracy: number;
  mistake: number;
  blunder: number;
}

export interface GameAnalysis {
  status: GameAnalysisStatus;
  progress: number;
  total: number;
  side: GameSide;
  inaccuracy: number;
  mistake: number;
  blunder: number;
  movetimeMs: number;
  analyzedAt: string | null;
  error: string | null;
  counts: GameCounts;
}

export interface GameSummary {
  id: number;
  white: string;
  black: string;
  whiteElo: number | null;
  blackElo: number | null;
  result: string;
  event: string | null;
  site: string | null;
  date: string | null;
  eco: string | null;
  opening: string | null;
  movesCount: number;
  importedAt: string;
  analysis: GameAnalysis | null;
}

export interface GamesList {
  engine: EngineStatus;
  games: GameSummary[];
}

export interface SkippedGame {
  index: number;
  reason: string;
}

export interface ImportGamesResult {
  imported: GameSummary[];
  skipped: SkippedGame[];
  duplicates: number;
}

export interface GameAnalysisSettings {
  /** Пользователь выбирает только сторону анализа; пороги и время — системные константы. */
  side: GameSide;
}

export interface GameMistake {
  id: number;
  gameId: number;
  ply: number;
  moveNumber: number;
  color: PlayerColor;
  playedUci: string;
  playedSan: string;
  bestUci: string;
  bestSan: string;
  acceptedUcis: string[];
  fen: string;
  evalBeforeCp: number | null;
  evalBeforeMate: number | null;
  evalAfterCp: number | null;
  evalAfterMate: number | null;
  winBefore: number;
  winAfter: number;
  loss: number;
  classification: GameClassification;
  pvSan: string[];
  hintText: string;
}

export interface GameMistakesResponse {
  gameId: number;
  mistakes: GameMistake[];
}

// ---------- ИИ-учитель по фактам Stockfish ----------

export type CoachQuestion = 'auto' | 'why_played' | 'why_best' | 'what_if' | 'threat';
export type CoachVerdict = 'best' | 'acceptable' | 'inaccuracy' | 'mistake' | 'blunder';

export interface CoachAskInput {
  gameId?: number;
  ply?: number;
  fen?: string;
  question?: CoachQuestion;
  candidate?: string | null;
}

export interface CoachStatus {
  llmEnabled: boolean;
  llmAvailable: boolean;
  model: string | null;
  mode: string;
}

export interface CoachMeta {
  source: string;
  model: string | null;
  cached: boolean;
  engine: string | null;
  movetimeMs: number;
  multipv: number;
  depth: number | null;
}

export interface CoachPosition {
  fenBefore: string;
  fenAfter: string | null;
  ply: number | null;
  moveNumber: number | null;
  mover: PlayerColor;
  playedUci: string | null;
  playedSan: string | null;
}

export interface CoachTarget {
  uci: string;
  san: string;
  verdict: CoachVerdict;
  loss: number;
  winForMoverBefore: number;
  winForMoverAfter: number;
  classification: string | null;
}

export interface CoachBest {
  uci: string;
  san: string;
  rank: number;
  winForMover: number;
  pvSan: string[];
}

export interface CoachRefutation {
  uci: string;
  san: string;
  winForMoverAfter: number;
  scoreCp: number | null;
  scoreMate: number | null;
  pvSan: string[];
}

export interface CoachAlternative {
  uci: string;
  san: string;
  winForMover: number | null;
  loss: number | null;
  accepted: boolean;
  pvSan: string[];
}

export interface CoachFact {
  label: string;
  value: string;
}

export interface CoachAnswerText {
  title: string;
  paragraphs: string[];
  facts: CoachFact[];
}

export interface CoachSuggestedQuestion {
  intent: CoachQuestion;
  label: string;
  candidate: string | null;
}

export interface CoachAnswer {
  meta: CoachMeta;
  position: CoachPosition;
  target: CoachTarget | null;
  best: CoachBest;
  refutation: CoachRefutation | null;
  alternatives: CoachAlternative[];
  answer: CoachAnswerText;
  llmComment: string | null;
  suggestedQuestions: CoachSuggestedQuestion[];
}

export async function fetchCoachStatus(): Promise<CoachStatus> {
  const response = await fetch('/api/coach/status');
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as CoachStatus;
}

export async function askCoach(
  input: CoachAskInput,
  signal?: AbortSignal,
): Promise<CoachAnswer> {
  const response = await fetch('/api/coach/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  });
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as CoachAnswer;
}

export async function fetchEval(fen: string, signal?: AbortSignal): Promise<EvalScore> {
  const query = new URLSearchParams({ fen });
  const response = await fetch(`/api/eval?${query.toString()}`, { signal });
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as EvalScore;
}

export async function fetchEngineMove(
  fen: string,
  movetimeMs = 300,
  signal?: AbortSignal,
): Promise<EngineMove> {
  const query = new URLSearchParams({ fen, movetime_ms: String(movetimeMs) });
  const response = await fetch(`/api/engine/move?${query.toString()}`, { signal });
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as EngineMove;
}

export async function fetchGames(): Promise<GamesList> {
  const response = await fetch('/api/games');
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as GamesList;
}

export async function fetchEngineStatus(): Promise<EngineStatus> {
  const response = await fetch('/api/games/engine');
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as EngineStatus;
}

export async function importGames(pgn: string): Promise<ImportGamesResult> {
  const response = await fetch('/api/games/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pgn }),
  });
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as ImportGamesResult;
}

export async function deleteGame(id: number): Promise<void> {
  const response = await fetch(`/api/games/${id}`, { method: 'DELETE' });
  if (!response.ok) throw await errorFrom(response);
}

export async function analyzeGame(
  id: number,
  settings: GameAnalysisSettings,
): Promise<GameSummary> {
  const response = await fetch(`/api/games/${id}/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as GameSummary;
}

export async function fetchGameMistakes(id: number): Promise<GameMistakesResponse> {
  const response = await fetch(`/api/games/${id}/mistakes`);
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as GameMistakesResponse;
}

// ---------- Профиль: рейтинг тренажёра, время решения, попытки ----------

export type AttemptKind = 'tactics' | 'opening' | 'theory' | 'game_mistakes';
export type AttemptResultKind = 'clean' | 'mistakes' | 'revealed';

export interface ProfileCategory {
  key: string;
  title: string;
  rated: boolean;
  rating: number;
  rd: number;
  attempts: number;
  solved: number;
  avgTimeMs: number | null;
  lastDurationMs: number | null;
}

export interface DepthMedian {
  moves: number;
  attempts: number;
  medianMs: number;
}

export interface TrainingStats {
  freshAttempts: number;
  freshSolved: number;
  repeatAttempts: number;
  repeatSolved: number;
  depthMedians: DepthMedian[];
}

export interface Profile {
  chessComRating: number;
  totalAttempts: number;
  totalSolved: number;
  categories: ProfileCategory[];
  trainingStats?: TrainingStats;
}

export interface AttemptInput {
  kind: AttemptKind;
  result: AttemptResultKind;
  durationMs: number;
  puzzleId?: string;
  puzzleRating?: number;
  motif?: string;
  openingId?: string;
  /** Число ходов игрока в решении (для медианы времени по глубине). */
  solutionMoves?: number;
}

export interface AttemptResponse {
  profile: Profile;
  score: number;
}

export async function fetchProfile(): Promise<Profile> {
  const response = await fetch('/api/profile');
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as Profile;
}

export async function updateChessComRating(chessComRating: number): Promise<Profile> {
  const response = await fetch('/api/profile', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chessComRating }),
  });
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as Profile;
}

export async function postAttempt(input: AttemptInput): Promise<AttemptResponse> {
  const response = await fetch('/api/profile/attempt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as AttemptResponse;
}

export async function resetProfile(): Promise<Profile> {
  const response = await fetch('/api/profile/reset', { method: 'POST' });
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as Profile;
}

export function profileCategory(profile: Profile | null, key: string): ProfileCategory | null {
  if (!profile) return null;
  return profile.categories.find((item) => item.key === key) ?? null;
}
