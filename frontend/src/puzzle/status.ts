import type { SessionState } from './session';
import { formatSolveTime } from './time';

export interface Stats {
  solved: number;
  mistakes: number;
  streak: number;
}

export type StatusTone =
  | 'idle'
  | 'player'
  | 'wrong'
  | 'solved'
  | 'revealed'
  | 'timeout'
  | 'loading'
  | 'error';

export interface StatusView {
  tone: StatusTone;
  title: string;
}

/** Подпись очереди хода: «Ход белых» / «Ход чёрных». */
export function turnLabel(playerColor: SessionState['playerColor']): string {
  return playerColor === 'white' ? 'Ход белых' : 'Ход чёрных';
}

/** Доступна ли кнопка «Перезапустить задачу»: была ошибка, задача ещё не решена/не показана. */
export function canRestartPuzzle(
  session: SessionState | null,
  loading: boolean,
  revealing: boolean,
): boolean {
  if (!session || loading || revealing) return false;
  if (
    session.phase === 'solved' ||
    session.phase === 'revealed' ||
    session.phase === 'timeout'
  ) {
    return false;
  }
  return session.mistakes > 0;
}

/** Текст и тон статусной карточки панели по состоянию текущей задачи. */
export function buildStatus(
  session: SessionState | null,
  loading: boolean,
  revealing: boolean,
  loadError: string | null,
  timeLimitSec: number | null = null,
): StatusView {
  if (loading) return { tone: 'loading', title: 'Загружаем задачу…' };
  if (revealing) return { tone: 'revealed', title: 'Показываю решение…' };
  if (!session) {
    return loadError
      ? { tone: 'error', title: 'Не удалось загрузить задачу' }
      : { tone: 'loading', title: 'Загружаем задачу…' };
  }
  switch (session.phase) {
    case 'player':
      return {
        tone: 'player',
        title:
          session.step === 0
            ? `${turnLabel(session.playerColor)} — найдите лучшую комбинацию.`
            : 'Продолжайте комбинацию.',
      };
    case 'opponent':
      return { tone: 'loading', title: 'Соперник отвечает…' };
    case 'wrong':
      return {
        tone: 'wrong',
        title: 'Неверно — перезапустите задачу, чтобы попробовать ещё.',
      };
    case 'solved':
      return { tone: 'solved', title: 'Решено!' };
    case 'revealed':
      return { tone: 'revealed', title: 'Решение:' };
    case 'timeout':
      return {
        tone: 'timeout',
        title: timeLimitSec
          ? `Время вышло — лимит ${formatSolveTime(timeLimitSec * 1000)} истёк. Нажмите «Показать решение» или «Следующая задача».`
          : 'Время вышло — лимит на задачу истёк. Нажмите «Показать решение» или «Следующая задача».',
      };
  }
}
