import { useState, type FormEvent } from 'react';
import type { CoachAnswer, CoachQuestion, GameMistake } from '../api';
import {
  buildCandidateChips,
  buildCoachTextSegments,
  type CoachMoveTarget,
  type CoachTextMode,
} from '../puzzle/coach';
import { useGameCoach } from '../puzzle/useGameCoach';
import type { GamesTrainer } from '../puzzle/useGamesTrainer';
import { SolutionLine } from './SolutionLine';

function CoachRichText({
  answer,
  text,
  mode,
  onMove,
}: {
  answer: CoachAnswer;
  text: string;
  mode: CoachTextMode;
  onMove: (move: CoachMoveTarget) => void;
}) {
  const segments = buildCoachTextSegments(answer, text, mode);
  return (
    <>
      {segments.map((segment, index) =>
        segment.move ? (
          <button
            key={index}
            type="button"
            className="move-link coach-move-link"
            title={`Показать на доске: ${segment.text}`}
            onClick={() => onMove(segment.move!)}
          >
            {segment.text}
          </button>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  );
}

interface CoachPanelProps {
  task: GameMistake;
  trainer: GamesTrainer;
}

interface QuickQuestion {
  intent: CoachQuestion;
  label: string;
  candidate?: string | null;
}

/**
 * ИИ-учитель в разборе ошибки: вопросы о лучшем/сыгранном ходе, проверка
 * произвольного хода-кандидата и кликабельные линии Stockfish.
 */
export function CoachPanel({ task, trainer }: CoachPanelProps) {
  const coach = useGameCoach(task);
  const [customMove, setCustomMove] = useState('');
  const [activeLine, setActiveLine] = useState<{ kind: 'best' | 'refutation'; step: number } | null>(
    null,
  );
  const answer = coach.answer;

  const quickQuestions: QuickQuestion[] = answer
    ? answer.suggestedQuestions.map((item) => ({
        intent: item.intent,
        label: item.label,
        candidate: item.candidate,
      }))
    : [
        { intent: 'why_best', label: 'Почему лучший ход?' },
        ...(task.playedUci !== task.bestUci
          ? [{ intent: 'why_played' as CoachQuestion, label: `Почему ${task.playedSan} — ошибка?` }]
          : []),
      ];

  function ask(intent: CoachQuestion, candidate?: string | null): void {
    setActiveLine(null);
    coach.ask(intent, candidate);
  }

  function submitCustom(event: FormEvent): void {
    event.preventDefault();
    const value = customMove.trim();
    if (!value || coach.pending) return;
    ask('what_if', value);
    setCustomMove('');
  }

  function showMove(move: CoachMoveTarget): void {
    if (move.lineKind === 'best') {
      setActiveLine({ kind: 'best', step: move.moveIndex + 1 });
    } else if (move.lineKind === 'refutation') {
      setActiveLine({ kind: 'refutation', step: move.moveIndex + 1 });
    } else {
      setActiveLine(null);
    }
    trainer.previewCoachLine(move.fen, move.line, move.moveIndex);
  }

  const chips = answer ? buildCandidateChips(answer) : [];

  return (
    <div className="coach-panel" aria-label="ИИ-учитель">
      <div className="coach-panel__head">
        <div className="coach-panel__title">
          <span aria-hidden="true">🧑‍🏫</span> ИИ-учитель
        </div>
        <span className="coach-badge">по фактам Stockfish</span>
        {answer?.meta.cached && <span className="coach-badge coach-badge--cached">из кэша</span>}
      </div>
      {!answer && !coach.pending && (
        <p className="coach-panel__hint">
          Спросите, почему ход лучший или почему так ходить нельзя: учитель опирается только на
          оценку и варианты Stockfish.
        </p>
      )}

      <div className="coach-questions" role="group" aria-label="Вопросы учителю">
        {quickQuestions.map((question) => (
          <button
            key={`${question.intent}-${question.candidate ?? ''}-${question.label}`}
            type="button"
            className="coach-question"
            disabled={coach.pending}
            onClick={() => ask(question.intent, question.candidate ?? null)}
          >
            {question.label}
          </button>
        ))}
      </div>

      {answer && (
        <div className="coach-answer" data-coach-answer>
          <div className="coach-answer__title">
            <CoachRichText
              answer={answer}
              text={answer.answer.title}
              mode="title"
              onMove={showMove}
            />
          </div>
          {answer.answer.facts.length > 0 && (
            <div className="coach-facts">
              {answer.answer.facts.map((fact) => (
                <span key={fact.label} className="coach-fact">
                  <span className="coach-fact__label">{fact.label}:</span>{' '}
                  <CoachRichText
                    answer={answer}
                    text={fact.value}
                    mode="fact"
                    onMove={showMove}
                  />
                </span>
              ))}
            </div>
          )}
          {answer.answer.paragraphs.map((paragraph, index) => (
            <p key={index} className="coach-answer__text">
              <CoachRichText
                answer={answer}
                text={paragraph}
                mode="paragraph"
                onMove={showMove}
              />
            </p>
          ))}
          {answer.best.pvSan.length > 0 && (
            <div className="coach-line">
              <div className="field__label">Лучший вариант Stockfish</div>
              <SolutionLine
                moves={answer.best.pvSan}
                activePly={activeLine?.kind === 'best' ? activeLine.step : 0}
                onSelect={(moveIndex) => {
                  setActiveLine({ kind: 'best', step: moveIndex + 1 });
                  trainer.previewCoachLine(answer.position.fenBefore, answer.best.pvSan, moveIndex);
                }}
              />
            </div>
          )}
          {answer.refutation && (
            <div className="coach-line">
              <div className="field__label">Опровержение: {answer.refutation.san}</div>
              <SolutionLine
                moves={answer.refutation.pvSan}
                activePly={activeLine?.kind === 'refutation' ? activeLine.step : 0}
                onSelect={(moveIndex) => {
                  if (!answer.refutation) return;
                  setActiveLine({ kind: 'refutation', step: moveIndex + 1 });
                  trainer.previewCoachLine(
                    answer.position.fenBefore,
                    answer.refutation.pvSan,
                    moveIndex,
                  );
                }}
              />
            </div>
          )}
          {chips.length > 0 && (
            <div className="coach-candidates" role="group" aria-label="Проверить ход">
              {chips.map((chip) => (
                <button
                  key={chip.value}
                  type="button"
                  className="coach-chip"
                  disabled={coach.pending}
                  title={`Что если ${chip.label} (${chip.hint})?`}
                  onClick={() => ask('what_if', chip.value)}
                >
                  <span className="coach-chip__san">{chip.label}</span>
                  <span className="coach-chip__hint">{chip.hint}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {coach.pending && (
        <div className="coach-loading" role="status">
          Учитель считает вариант…
        </div>
      )}
      {coach.error && (
        <div className="error-box" role="alert">
          <span>{coach.error}</span>
        </div>
      )}

      <form className="coach-form" onSubmit={submitCustom}>
        <input
          className="text-input coach-form__input"
          type="text"
          value={customMove}
          onChange={(event) => setCustomMove(event.target.value)}
          placeholder="Другой ход: SAN или UCI (например, Nf3 или g1f3)"
          aria-label="Другой ход для проверки"
        />
        <button
          type="submit"
          className="btn btn--secondary"
          disabled={!customMove.trim() || coach.pending}
        >
          Проверить ход
        </button>
      </form>
    </div>
  );
}
