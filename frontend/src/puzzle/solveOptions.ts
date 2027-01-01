export const SOLUTION_MOVE_CHOICES: (number | null)[] = [null, 1, 2, 3, 4, 5];

export interface TimeLimitChoice {
  value: number | null;
  label: string;
}

export const TIME_LIMIT_CHOICES: TimeLimitChoice[] = [
  { value: null, label: 'Без лимита' },
  { value: 15, label: '15 с' },
  { value: 30, label: '30 с' },
  { value: 60, label: '1 мин' },
  { value: 120, label: '2 мин' },
  { value: 180, label: '3 мин' },
];

export function parseSolutionMoves(raw: string | null): number | null {
  const value = Number.parseInt(raw ?? '', 10);
  return Number.isInteger(value) && value >= 1 && value <= 5 ? value : null;
}

export function parseTimeLimitSec(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return null;
  const value = Number.parseInt(raw, 10);
  return TIME_LIMIT_CHOICES.some((item) => item.value === value) ? value : null;
}

export function formatTimeLimitLabel(sec: number | null): string {
  if (sec === null) return 'без лимита';
  return TIME_LIMIT_CHOICES.find((item) => item.value === sec)?.label ?? `${sec} с`;
}
