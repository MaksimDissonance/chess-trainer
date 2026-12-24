import type { SessionState } from './session';

export interface Stats {
  solved: number;
  mistakes: number;
  streak: number;
}

export type StatusTone = 'idle' | 'player' | 'wrong' | 'solved' | 'revealed' | 'loading' | 'error';

export interface StatusView {
  tone: StatusTone;
  title: string;
}

/** Текст и тон статусной карточки панели по состоянию текущей задачи. */
export function buildStatus(
  session: SessionState | null,
  loading: boolean,
  revealing: boolean,
  loadError: string | null,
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
            ? 'Ваш ход — найдите лучшую комбинацию.'
            : 'Продолжайте комбинацию.',
      };
    case 'opponent':
      return { tone: 'loading', title: 'Соперник отвечает…' };
    case 'wrong':
      return { tone: 'wrong', title: 'Неверно — попробуйте ещё.' };
    case 'solved':
      return { tone: 'solved', title: 'Решено!' };
    case 'revealed':
      return { tone: 'revealed', title: 'Решение:' };
  }
}
