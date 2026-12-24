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

export async function fetchNextPuzzle(params: {
  motif: string;
  difficulty?: string;
  minRating?: number;
  maxRating?: number;
  exclude: string[];
}): Promise<Puzzle> {
  const query = new URLSearchParams({ motif: params.motif });
  if (params.difficulty) query.set('difficulty', params.difficulty);
  if (params.minRating !== undefined) query.set('min_rating', String(params.minRating));
  if (params.maxRating !== undefined) query.set('max_rating', String(params.maxRating));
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
  minRating: number;
  maxRating: number;
  exclude: string[];
}): Promise<Puzzle> {
  const query = new URLSearchParams({
    opening: params.opening,
    situation: params.situation,
    min_rating: String(params.minRating),
    max_rating: String(params.maxRating),
    exclude: params.exclude.join(','),
  });
  const response = await fetch(`/api/openings/next?${query.toString()}`);
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as Puzzle;
}
