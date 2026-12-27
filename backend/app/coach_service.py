"""Детерминированный ИИ-учитель: Stockfish считает факты, сервис строит русский ответ."""

from __future__ import annotations

import json
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

import chess

from .coach_facts import (
    COACH_MULTIPV,
    AnalysisRunner,
    baseline_from_mistake,
    build_baseline,
    clamp_movetime,
    evaluate_candidate_after,
    parse_candidate,
    played_move_from_mistake,
    played_san_from_move,
    verdict_for,
)
from .evaluation import AnalysisSettings, terminal_eval
from .game_analysis import _build_positions, win_for_color
from .game_db import connect_games
from .game_service import (
    _mistake_from_row,
    get_cached_coach_answer,
    save_cached_coach_answer,
)
from .schemas import (
    CoachAlternativeOut,
    CoachAnswerOut,
    CoachAnswerTextOut,
    CoachAskIn,
    CoachBestOut,
    CoachFactOut,
    CoachMetaOut,
    CoachPositionOut,
    CoachRefutationOut,
    CoachStatusOut,
    CoachSuggestedQuestionOut,
    CoachTargetOut,
)
from .stockfish_engine import (
    EngineUnavailableError,
    InvalidFenError,
    StockfishRunner,
    find_stockfish,
)

COACH_TEMPLATE_VERSION = "ru1"
SUPPORTED_QUESTIONS = ("auto", "why_played", "why_best", "what_if", "threat")
VERDICT_LABELS = {
    "best": "лучший ход",
    "acceptable": "допустимый ход",
    "inaccuracy": "неточность",
    "mistake": "ошибка",
    "blunder": "зевок",
}


class CoachError(Exception):
    status_code = 500


class CoachNotFoundError(CoachError):
    status_code = 404


class CoachValidationError(CoachError):
    status_code = 422


class CoachConflictError(CoachError):
    status_code = 409


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _side_name(mover: str) -> str:
    return "белых" if mover == "white" else "чёрных"


def _fmt_number(value: float) -> str:
    if abs(value - round(value)) < 0.05:
        return str(int(round(value)))
    return f"{value:.1f}"


class CoachService:
    """Учитель по фактам Stockfish с кэшем ответов в coach_explanations."""

    def __init__(
        self,
        db_path: Path,
        runner_factory: Callable[[Path], AnalysisRunner] | None = None,
        stockfish_path: Path | str | None = None,
    ) -> None:
        self.db_path = Path(db_path)
        self._runner_factory = runner_factory
        self._uses_default_runner = runner_factory is None
        self._stockfish_path = stockfish_path
        self._runner: AnalysisRunner | None = None
        self._lock = threading.Lock()

    # ---------- Движок ----------

    def engine_status(self) -> CoachStatusOut:
        return CoachStatusOut(
            llm_enabled=False,
            llm_available=False,
            model=None,
            mode="deterministic",
        )

    def _engine_identity(self) -> str:
        if not self._uses_default_runner:
            return "injected"
        path = find_stockfish(self._stockfish_path)
        if path is None:
            return "missing"
        try:
            stat = path.stat()
            return f"{path}|{stat.st_size}|{stat.st_mtime_ns}"
        except OSError:
            return str(path)

    def _engine_label(self) -> str | None:
        if self._runner is not None:
            name = getattr(self._runner, "engine_name", None)
            if name:
                return str(name)
        if not self._uses_default_runner:
            return "injected"
        path = find_stockfish(self._stockfish_path)
        return path.name if path is not None else None

    def _get_runner(self) -> AnalysisRunner:
        if self._runner is not None:
            return self._runner
        if self._runner_factory is not None:
            self._runner = self._runner_factory(
                Path(self._stockfish_path) if self._stockfish_path else Path("stockfish")
            )
            return self._runner
        path = find_stockfish(self._stockfish_path)
        if path is None:
            raise EngineUnavailableError(
                "Stockfish не найден. Запустите: python scripts/download_stockfish.py "
                "(или задайте переменную STOCKFISH_PATH)."
            )
        self._runner = StockfishRunner(path, threads=1, hash_mb=64)
        return self._runner

    def close(self) -> None:
        with self._lock:
            if self._runner is not None:
                try:
                    self._runner.close()
                except Exception:
                    pass
                self._runner = None

    # ---------- Кэш ----------

    def _cache_key(
        self,
        *,
        fen_before: str,
        question: str,
        target: str,
        settings: AnalysisSettings,
    ) -> str:
        return "|".join(
            [
                "coach",
                COACH_TEMPLATE_VERSION,
                fen_before,
                question,
                target,
                str(settings.movetime_ms),
                f"{settings.inaccuracy:.2f}",
                f"{settings.mistake:.2f}",
                f"{settings.blunder:.2f}",
                self._engine_identity(),
            ]
        )

    # ---------- Публичный API ----------

    def ask(self, payload: CoachAskIn) -> CoachAnswerOut:
        with self._lock:
            return self._ask_locked(payload)

    def _ask_locked(self, payload: CoachAskIn) -> CoachAnswerOut:
        has_game = payload.game_id is not None or payload.ply is not None
        if has_game and payload.fen is not None:
            raise CoachValidationError(
                "Укажите либо пару gameId + ply, либо fen — не одновременно"
            )
        if has_game:
            if payload.game_id is None or payload.ply is None:
                raise CoachValidationError("Нужны оба параметра: gameId и ply")
        else:
            if not payload.fen or not payload.fen.strip():
                raise CoachValidationError(
                    "Не указана позиция: передайте gameId + ply или fen"
                )

        con = connect_games(self.db_path)
        try:
            if has_game:
                assert payload.game_id is not None and payload.ply is not None
                context = self._resolve_game(con, payload.game_id, payload.ply)
            else:
                context = self._resolve_fen(payload.fen or "")
            return self._answer(con, context, payload)
        finally:
            con.close()

    # ---------- Контекст ----------

    def _resolve_game(self, con: sqlite3.Connection, game_id: int, ply: int) -> dict:
        row = con.execute("SELECT * FROM games WHERE id = ?", (game_id,)).fetchone()
        if row is None:
            raise CoachNotFoundError("Партия не найдена")
        analysis = con.execute(
            "SELECT * FROM game_analyses WHERE game_id = ?", (game_id,)
        ).fetchone()
        if analysis is None or analysis["status"] != "done":
            raise CoachConflictError(
                "Партия ещё не проанализирована — дождитесь окончания анализа или запустите его."
            )
        try:
            moves = json.loads(row["moves_json"])
        except (TypeError, ValueError) as exc:
            raise CoachValidationError("В партии повреждены данные о ходах") from exc
        if not isinstance(moves, list):
            raise CoachValidationError("В партии повреждены данные о ходах")
        if ply < 0 or ply >= len(moves):
            raise CoachValidationError(
                f"Нет хода с полуходом {ply}: в партии {len(moves)} полуходов"
            )
        try:
            positions = _build_positions(row["start_fen"], moves)
        except ValueError as exc:
            raise CoachValidationError(str(exc)) from exc
        board = positions[ply]
        settings = AnalysisSettings(
            side=str(analysis["side"]),
            inaccuracy=float(analysis["inaccuracy"]),
            mistake=float(analysis["mistake"]),
            blunder=float(analysis["blunder"]),
            movetime_ms=clamp_movetime(analysis["movetime_ms"]),
        )
        mistake = None
        mistake_row = con.execute(
            "SELECT * FROM game_mistakes WHERE game_id = ? AND ply = ?", (game_id, ply)
        ).fetchone()
        if mistake_row is not None:
            mistake = _mistake_from_row(mistake_row)
        return {
            "board": board,
            "fen_before": board.fen(),
            "played_uci": str(moves[ply].get("uci", "")) or None,
            "played_san": played_san_from_move(board, moves[ply], ply),
            "ply": ply,
            "game_id": game_id,
            "settings": settings,
            "mistake": mistake,
        }

    def _resolve_fen(self, fen: str) -> dict:
        try:
            board = chess.Board(fen.strip())
        except ValueError as exc:
            raise InvalidFenError(f"Некорректный FEN: {exc}") from exc
        if not board.is_valid():
            raise CoachValidationError(
                "Некорректная позиция (FEN не описывает допустимую шахматную позицию)"
            )
        if board.is_game_over() or not any(board.legal_moves):
            raise CoachValidationError("Партия уже завершена — ходов больше нет")
        return {
            "board": board,
            "fen_before": board.fen(),
            "played_uci": None,
            "played_san": None,
            "ply": None,
            "game_id": None,
            "settings": AnalysisSettings(movetime_ms=500),
            "mistake": None,
        }

    # ---------- Основной расчёт ----------

    def _answer(
        self, con: sqlite3.Connection, context: dict, payload: CoachAskIn
    ) -> CoachAnswerOut:
        board: chess.Board = context["board"]
        settings: AnalysisSettings = context["settings"]
        mistake: dict | None = context["mistake"]
        played_uci: str | None = context["played_uci"]
        played_san: str | None = context["played_san"]

        raw_question = (payload.question or "auto").strip().lower()
        if raw_question == "free":
            raise CoachValidationError(
                "Свободный вопрос появится вместе с LLM-слоем; выберите готовый вопрос "
                "(почему лучший ход, почему сыгранный ход, что если, угрозы)."
            )
        if raw_question not in SUPPORTED_QUESTIONS:
            raise CoachValidationError(
                f"Неизвестный вопрос: {payload.question}. Доступны: {', '.join(SUPPORTED_QUESTIONS)}"
            )

        candidate_move: chess.Move | None = None
        candidate_san: str | None = None
        candidate_uci: str | None = None
        if payload.candidate and payload.candidate.strip():
            try:
                candidate_move, candidate_san, candidate_uci = parse_candidate(
                    board, payload.candidate
                )
            except ValueError as exc:
                raise CoachValidationError(str(exc)) from exc

        question = raw_question
        if question == "auto":
            if candidate_uci is not None:
                question = "what_if"
            elif played_uci is not None:
                question = "why_played"
            else:
                question = "why_best"
        if question == "what_if" and candidate_uci is None:
            raise CoachValidationError(
                "Для вопроса «а если…» укажите ход-кандидат (SAN или UCI)."
            )
        if question == "why_played" and played_uci is None:
            raise CoachValidationError(
                "В этой позиции не указан сыгранный ход — используйте «что если» с кандидатом."
            )

        target_key = "best"
        if question == "why_played":
            target_key = played_uci or ""
        elif question == "what_if":
            target_key = candidate_uci or ""
        cache_key = self._cache_key(
            fen_before=context["fen_before"],
            question=question,
            target=target_key,
            settings=settings,
        )
        cached = get_cached_coach_answer(con, cache_key)
        if cached is not None:
            try:
                answer = CoachAnswerOut.model_validate(json.loads(cached))
            except (TypeError, ValueError):
                answer = None
            if answer is not None:
                return answer.model_copy(
                    update={"meta": answer.meta.model_copy(update={"cached": True})}
                )

        # Baseline: из сохранённой ошибки (без движка) либо MultiPV.
        if mistake is not None:
            base = baseline_from_mistake(board, mistake)
        else:
            base = build_baseline(board, self._get_runner(), settings, settings.movetime_ms)

        best = base["best"]
        best_uci = str(best["uci"])
        best_san = str(best["san"])
        win_before = float(base["win_before"])
        mover = "white" if board.turn == chess.WHITE else "black"

        target_move: chess.Move | None = None
        target_san: str | None = None
        target_uci: str | None = None
        if question == "why_played":
            assert played_uci is not None and played_san is not None
            if mistake is not None:
                target_move, target_san, target_uci = played_move_from_mistake(board, mistake)
            else:
                try:
                    target_move = chess.Move.from_uci(played_uci)
                except ValueError as exc:
                    raise CoachValidationError(
                        f"Сохранённый ход {played_uci} некорректен"
                    ) from exc
                if target_move not in board.legal_moves:
                    raise CoachValidationError(f"Сохранённый ход {played_uci} нелегален")
                target_san, target_uci = played_san, played_uci
        elif question == "what_if":
            assert candidate_move is not None and candidate_san is not None and candidate_uci is not None
            target_move, target_san, target_uci = candidate_move, candidate_san, candidate_uci

        target_out: CoachTargetOut | None = None
        refutation_out: CoachRefutationOut | None = None
        terminal_note: str | None = None
        best_after_note: str | None = None
        fen_after_target: str | None = None

        best_after = board.copy(stack=False)
        best_after.push(chess.Move.from_uci(best_uci))
        if best_after.is_checkmate():
            best_after_note = "Ход сразу ставит мат."
        elif best_after.is_game_over():
            best_after_note = "Ход приводит к ничьей."
        elif best_after.is_check():
            best_after_note = "Ход даёт шах."

        if question in ("why_best", "threat"):
            fen_after_target = best_after.fen()
            if question == "why_best":
                target_san = best_san
                target_uci = best_uci
                target_move = chess.Move.from_uci(best_uci)
                target_out = CoachTargetOut(
                    uci=best_uci,
                    san=best_san,
                    verdict="best",
                    loss=0.0,
                    win_for_mover_before=round(win_before, 1),
                    win_for_mover_after=round(win_before, 1),
                    classification=None,
                )
        else:
            assert target_move is not None and target_san is not None and target_uci is not None
            if target_uci == best_uci:
                fen_after_target = best_after.fen()
                target_out = CoachTargetOut(
                    uci=target_uci,
                    san=target_san,
                    verdict="best",
                    loss=0.0,
                    win_for_mover_before=round(win_before, 1),
                    win_for_mover_after=round(win_before, 1),
                    classification=None,
                )
                terminal_note = best_after_note
            else:
                if mistake is not None and target_uci == mistake.get("played_uci"):
                    # loss/classification берём из сохранённой ошибки, чтобы не расходиться
                    # с тренировкой; опровержение считаем поиском из позиции после хода.
                    after = evaluate_candidate_after(
                        board,
                        target_move,
                        self._get_runner(),
                        settings.movetime_ms,
                        win_before,
                        board.turn,
                    )
                    target_win_before = float(mistake["win_before"])
                    target_win_after = float(mistake["win_after"])
                    loss = max(0.0, float(mistake["loss"]))
                    verdict = str(mistake["classification"])
                    classification: str | None = verdict
                else:
                    after = evaluate_candidate_after(
                        board,
                        target_move,
                        self._get_runner(),
                        settings.movetime_ms,
                        win_before,
                        board.turn,
                    )
                    target_win_before = win_before
                    target_win_after = float(after["win_after"])
                    loss = max(0.0, target_win_before - target_win_after)
                    verdict, classification = verdict_for(
                        is_best=False, loss=loss, settings=settings
                    )
                fen_after_target = str(after["fen_after"])
                terminal_note = after.get("terminal_note")
                target_out = CoachTargetOut(
                    uci=target_uci,
                    san=target_san,
                    verdict=verdict,
                    loss=round(loss, 1),
                    win_for_mover_before=round(target_win_before, 1),
                    win_for_mover_after=round(target_win_after, 1),
                    classification=classification,
                )
                raw_ref = after.get("refutation")
                if raw_ref is not None:
                    refutation_out = CoachRefutationOut(
                        uci=str(raw_ref["uci"]),
                        san=str(raw_ref["san"]),
                        win_for_mover_after=float(raw_ref["win_for_mover_after"]),
                        score_cp=raw_ref.get("score_cp"),
                        score_mate=raw_ref.get("score_mate"),
                        pv_san=[target_san, *[str(item) for item in raw_ref["pv_san"]]],
                    )

        alternatives = [
            CoachAlternativeOut(**item) for item in base.get("alternatives", [])
        ]
        best_out = CoachBestOut(**best)
        if target_out is None:
            best_after = board.copy(stack=False)
            best_after.push(chess.Move.from_uci(best_uci))
            fen_after_target = best_after.fen()

        answer_text, suggestions = self._build_text(
            intent=question,
            mover=mover,
            best=best_out,
            target=target_out,
            refutation=refutation_out,
            alternatives=alternatives,
            played_uci=played_uci,
            played_san=played_san,
            settings=settings,
            movetime_ms=settings.movetime_ms,
            terminal_note=terminal_note,
            best_after_note=best_after_note,
        )
        result = CoachAnswerOut(
            meta=CoachMetaOut(
                source="deterministic",
                model=None,
                cached=False,
                engine=self._engine_label(),
                movetime_ms=settings.movetime_ms,
                multipv=COACH_MULTIPV,
                depth=base.get("depth"),
            ),
            position=CoachPositionOut(
                fen_before=context["fen_before"],
                fen_after=fen_after_target,
                ply=context["ply"],
                move_number=board.fullmove_number,
                mover=mover,
                played_uci=played_uci,
                played_san=played_san,
            ),
            target=target_out,
            best=best_out,
            refutation=refutation_out,
            alternatives=alternatives,
            answer=answer_text,
            llm_comment=None,
            suggested_questions=suggestions,
        )
        try:
            save_cached_coach_answer(
                con,
                cache_key,
                context["game_id"],
                context["ply"],
                question,
                json.dumps(result.model_dump(), ensure_ascii=False),
            )
        except sqlite3.Error:
            # Кэш — оптимизация: ошибка записи не должна ломать ответ учителя.
            pass
        return result

    # ---------- Русские шаблоны ----------

    def _build_text(
        self,
        *,
        intent: str,
        mover: str,
        best: CoachBestOut,
        target: CoachTargetOut | None,
        refutation: CoachRefutationOut | None,
        alternatives: list[CoachAlternativeOut],
        played_uci: str | None,
        played_san: str | None,
        settings: AnalysisSettings,
        movetime_ms: int,
        terminal_note: str | None,
        best_after_note: str | None,
    ) -> tuple[CoachAnswerTextOut, list[CoachSuggestedQuestionOut]]:
        side = _side_name(mover)
        label = (
            VERDICT_LABELS.get(target.verdict, target.verdict) if target is not None else ""
        )
        if intent == "why_best":
            title = f"Лучший ход — {best.san}"
        elif intent == "threat":
            title = f"Лучший ход — {best.san}: что происходит дальше"
        elif target is not None:
            if target.verdict == "best":
                title = f"Ход {target.san} — лучший"
            elif target.verdict == "acceptable":
                title = f"Ход {target.san} — допустимый (потеря {target.loss:.1f} п.п.)"
            else:
                title = f"Ход {target.san} — {label}: потеря {target.loss:.1f} п.п. шансов"
        else:
            title = "Разбор хода"

        paragraphs: list[str] = []
        best_pv = best.pv_san
        best_line = f"Лучший ход по Stockfish — {best.san}. Шансы {side}: {round(best.win_for_mover)}%."
        if len(best_pv) > 1:
            best_line += f" Главный вариант: {' '.join(best_pv[:8])}."
        if best_after_note:
            best_line += f" {best_after_note}"
        paragraphs.append(best_line)

        if intent == "threat":
            if len(best_pv) > 1:
                paragraphs.append(
                    f"После {best.san} Stockfish ожидает продолжение: {' '.join(best_pv[1:8])}."
                )
            else:
                paragraphs.append(f"После {best.san} позиция сразу завершается.")

        if target is not None:
            if target.verdict == "best":
                paragraphs.append(
                    f"Ход {target.san} совпадает с лучшим: он не ухудшает шансы {side} "
                    f"({round(target.win_for_mover_before)}%)."
                )
            else:
                base_sentence = (
                    f"После {target.san} шансы {side} меняются с "
                    f"{round(target.win_for_mover_before)}% до {round(target.win_for_mover_after)}% "
                    f"— потеря {target.loss:.1f} п.п."
                )
                if target.verdict == "acceptable":
                    paragraphs.append(
                        base_sentence
                        + f" Это меньше порога неточности ({_fmt_number(settings.inaccuracy)} п.п.), "
                        "поэтому ход допустимый, но не лучший."
                    )
                else:
                    paragraphs.append(
                        base_sentence
                        + " По порогам анализа (неточность от "
                        + f"{_fmt_number(settings.inaccuracy)}, ошибка от "
                        + f"{_fmt_number(settings.mistake)}, зевок от "
                        + f"{_fmt_number(settings.blunder)} п.п.) это {label}."
                    )
                if terminal_note:
                    paragraphs.append(terminal_note)
                elif refutation is not None:
                    paragraphs.append(
                        f"Соперник отвечает {refutation.san}. Вариант опровержения: "
                        f"{' '.join(refutation.pv_san[:8])}."
                    )

        accepted_alts = [
            item for item in alternatives if item.accepted and item.uci != best.uci
        ]
        if accepted_alts and intent in ("why_best", "threat", "why_played"):
            names = ", ".join(item.san for item in accepted_alts[:4])
            paragraphs.append(
                f"Кроме того, в пределах порога неточности допустимы: {names}."
            )
        elif intent in ("why_best", "threat") and not accepted_alts:
            paragraphs.append(
                "Других ходов в пределах порога неточности Stockfish не нашёл."
            )

        facts: list[CoachFactOut] = [
            CoachFactOut(label="Лучший ход", value=best.san),
        ]
        if len(best.pv_san) > 1:
            facts.append(
                CoachFactOut(
                    label="Вариант лучшего хода", value=" ".join(best.pv_san[:6])
                )
            )
        if target is not None:
            facts.extend(
                [
                    CoachFactOut(label="Ход", value=target.san),
                    CoachFactOut(
                        label="Вердикт",
                        value=VERDICT_LABELS.get(target.verdict, target.verdict),
                    ),
                    CoachFactOut(
                        label="Шансы до", value=f"{round(target.win_for_mover_before)}%"
                    ),
                    CoachFactOut(
                        label="Шансы после",
                        value=f"{round(target.win_for_mover_after)}%",
                    ),
                    CoachFactOut(label="Потеря", value=f"{target.loss:.1f} п.п."),
                ]
            )
        facts.append(CoachFactOut(label="Поиск", value=f"{movetime_ms} мс"))

        suggestions: list[CoachSuggestedQuestionOut] = [
            CoachSuggestedQuestionOut(
                intent="why_best", label="Почему лучший ход?", candidate=None
            ),
            CoachSuggestedQuestionOut(
                intent="threat",
                label="Что происходит после лучшего хода?",
                candidate=None,
            ),
        ]
        if played_uci is not None and played_uci != best.uci:
            suggestions.append(
                CoachSuggestedQuestionOut(
                    intent="why_played",
                    label=f"Почему {played_san or played_uci} — ошибка?",
                    candidate=None,
                )
            )
        for alt in accepted_alts:
            if alt.uci == played_uci:
                continue
            if target is not None and alt.uci == target.uci:
                continue
            suggestions.append(
                CoachSuggestedQuestionOut(
                    intent="what_if", label=f"А если {alt.san}?", candidate=alt.uci
                )
            )
            break
        return (
            CoachAnswerTextOut(title=title, paragraphs=paragraphs, facts=facts),
            suggestions,
        )
