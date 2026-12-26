/** Форматирует время решения в «m:ss» (например, 7000 мс → «0:07», 83000 → «1:23»). */
export function formatSolveTime(ms: number): string {
  const safe = Number.isFinite(ms) && ms > 0 ? ms : 0;
  const totalSeconds = Math.floor(safe / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** Среднее время в мс → «m:ss» или «—», если данных нет. */
export function formatAverageTime(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  return formatSolveTime(ms);
}
