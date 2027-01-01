import {
  assessCalibration,
  buildDepthLine,
  percent,
  type TrainingStats,
} from '../puzzle/trainingStats';

interface TrainingStatsViewProps {
  stats: TrainingStats;
}

function accuracyText(solved: number, attempts: number): string {
  const value = percent(solved, attempts);
  return value === null ? '—' : `${solved}/${attempts} · ${value}%`;
}

/** Процессные метрики: свежие задачи отдельно от повторов, медиана по глубине, калибровка 75–85%. */
export function TrainingStatsView({ stats }: TrainingStatsViewProps) {
  const total = stats.freshAttempts + stats.repeatAttempts;
  if (total === 0) return null;
  const freshAccuracy = percent(stats.freshSolved, stats.freshAttempts);
  const calibration = assessCalibration(freshAccuracy);
  const depthLine = buildDepthLine(stats.depthMedians);
  return (
    <div className="training-stats" data-testid="training-stats">
      <span className="field__label">Прогресс</span>
      <div className="training-stats__row">
        <span data-testid="fresh-accuracy">
          Свежие: <b>{accuracyText(stats.freshSolved, stats.freshAttempts)}</b>
        </span>
        <span data-testid="repeat-accuracy">
          Повторы: <b>{accuracyText(stats.repeatSolved, stats.repeatAttempts)}</b>
        </span>
      </div>
      {depthLine && (
        <div className="training-stats__row" data-testid="depth-medians">
          Медиана времени: <b>{depthLine}</b>
        </div>
      )}
      {calibration.hint && (
        <p
          className={`training-stats__hint training-stats__hint--${calibration.tone}`}
          data-testid="calibration-hint"
        >
          {calibration.hint}
        </p>
      )}
    </div>
  );
}
