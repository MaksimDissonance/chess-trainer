import type { CSSProperties } from 'react';
import { clampWin, formatEvalDescription } from '../puzzle/eval';
import { useBoardEval } from '../puzzle/useBoardEval';

interface EvalBarProps {
  fen: string;
  orientation: 'white' | 'black';
}

/**
 * Вертикальный столбик оценки слева от доски. Белая доля примыкает к стороне белых
 * (снизу при ориентации за белых, сверху — за чёрных).
 */
export function EvalBar({ fen, orientation }: EvalBarProps) {
  const { value, status } = useBoardEval(fen);
  const ready = status === 'ready' && value !== null;
  const showPrevious = status === 'loading' && value !== null;
  const win = ready || showPrevious ? clampWin(value?.win ?? 50) : 50;
  const label =
    ready && value ? formatEvalDescription(value) : 'Оценка позиции загружается или недоступна';
  const flexDirection: CSSProperties['flexDirection'] =
    orientation === 'white' ? 'column-reverse' : 'column';

  return (
    <div
      className="eval-bar"
      role="img"
      aria-label={label}
      title={label}
      data-eval={status}
      data-white-win={ready ? win.toFixed(1) : undefined}
      data-orientation={orientation}
      style={{ flexDirection }}
    >
      <div className="eval-bar__fill eval-bar__fill--white" style={{ height: `${win}%` }} />
      <div className="eval-bar__fill eval-bar__fill--black" style={{ height: `${100 - win}%` }} />
    </div>
  );
}
