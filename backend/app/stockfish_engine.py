from __future__ import annotations

import os
import shutil
import threading
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path

import chess
import chess.engine

from .evaluation import EVAL_MOVETIME_MS, EvalScore, terminal_eval, win_percent_from_cp

DATA_DIR = Path(__file__).resolve().parents[2] / "data"
STOCKFISH_DIR = DATA_DIR / "stockfish"


class EngineUnavailableError(RuntimeError):
    """Stockfish не найден, не запускается или вернул ошибку."""


class InvalidFenError(ValueError):
    """Некорректный FEN."""


class GameBusyError(RuntimeError):
    """Партия уже в очереди или анализируется."""


@dataclass(frozen=True)
class EngineLine:
    score: EvalScore
    pv_uci: list[str]
    rank: int | None = None
    depth: int | None = None
    nodes: int | None = None
    time_ms: int | None = None


@dataclass(frozen=True)
class EngineMove:
    best_uci: str
    best_san: str
    fen_after: str


@dataclass(frozen=True)
class EngineStatus:
    available: bool
    path: str | None
    error: str | None


def _stockfish_hint() -> str:
    return (
        "Stockfish не найден. Запустите: python scripts/download_stockfish.py "
        "(или задайте переменную STOCKFISH_PATH)."
    )


def find_stockfish(explicit_path: Path | str | None = None) -> Path | None:
    """Ищет Stockfish: явный путь/STOCKFISH_PATH → data/stockfish/** → PATH."""
    candidates: list[Path | str | None] = [explicit_path, os.environ.get("STOCKFISH_PATH")]
    for candidate in candidates:
        if candidate:
            path = Path(candidate)
            if path.is_file():
                return path

    if STOCKFISH_DIR.is_dir():
        found = [
            p
            for p in STOCKFISH_DIR.rglob("*")
            if p.is_file() and p.name.lower().startswith("stockfish")
        ]
        if found:
            found.sort(
                key=lambda p: (
                    p.name.lower() not in ("stockfish.exe", "stockfish"),
                    len(p.parts),
                    str(p).lower(),
                )
            )
            return found[0]

    for name in ("stockfish", "stockfish.exe"):
        which = shutil.which(name)
        if which:
            return Path(which)
    return None


def engine_status(explicit_path: Path | str | None = None) -> EngineStatus:
    path = find_stockfish(explicit_path)
    if path is None:
        return EngineStatus(available=False, path=None, error=_stockfish_hint())
    return EngineStatus(available=True, path=str(path), error=None)


def score_from_pov(score: chess.engine.PovScore) -> EvalScore:
    """Переводит PovScore python-chess в EvalScore в белой перспективе."""
    white = score.white()
    if white.is_mate():
        mate = white.mate()
        return EvalScore(cp=None, mate=mate, win=100.0 if mate is not None and mate > 0 else 0.0)
    cp = white.score()
    cp_int = int(cp) if cp is not None else 0
    return EvalScore(cp=cp_int, mate=None, win=win_percent_from_cp(cp_int))


class StockfishRunner:
    """Обёртка над UCI-движком для анализа и live-оценки."""

    def __init__(self, path: Path | str, threads: int = 1, hash_mb: int = 64) -> None:
        self.engine_name: str | None = None
        try:
            self._engine = chess.engine.SimpleEngine.popen_uci(str(path))
        except Exception as exc:  # noqa: BLE001 - любые ошибки запуска движка
            raise EngineUnavailableError(f"Не удалось запустить Stockfish: {exc}") from exc
        try:
            ident = self._engine.id
            if isinstance(ident, dict):
                name = ident.get("name")
                self.engine_name = str(name) if name else None
        except Exception:
            self.engine_name = None
        try:
            self._engine.configure({"Threads": threads, "Hash": hash_mb})
        except Exception:
            # Старые/нестандартные сборки могут не понимать опцию — не критично для работы.
            pass

    def analyse(self, fen: str, movetime_ms: int, multipv: int = 1) -> list[EngineLine]:
        try:
            board = chess.Board(fen)
        except ValueError as exc:
            raise InvalidFenError(f"Некорректный FEN: {exc}") from exc
        if terminal_eval(board) is not None:
            return []
        try:
            infos = self._engine.analyse(
                board,
                chess.engine.Limit(time=max(0.01, movetime_ms / 1000.0)),
                multipv=max(1, multipv),
            )
        except Exception as exc:  # noqa: BLE001 - движок мог упасть
            raise EngineUnavailableError(f"Ошибка Stockfish: {exc}") from exc
        if isinstance(infos, dict):
            infos = [infos]
        lines: list[EngineLine] = []
        for rank, info in enumerate(infos, start=1):
            pv = info.get("pv") or []
            if not pv:
                continue
            pov_score = info.get("score")
            if pov_score is None:
                continue
            nodes = info.get("nodes")
            time_sec = info.get("time")
            time_ms = int(round(time_sec * 1000)) if isinstance(time_sec, (int, float)) else None
            lines.append(
                EngineLine(
                    score=score_from_pov(pov_score),
                    pv_uci=[move.uci() for move in pv],
                    rank=rank,
                    depth=info.get("depth") if isinstance(info.get("depth"), int) else None,
                    nodes=int(nodes) if isinstance(nodes, int) else None,
                    time_ms=time_ms,
                )
            )
        return lines

    def close(self) -> None:
        try:
            self._engine.quit()
        except Exception:
            pass

    def __enter__(self) -> "StockfishRunner":
        return self

    def __exit__(self, *args: object) -> None:
        self.close()


class LiveEvaluator:
    """Live-оценка FEN для столбика у доски: отдельный движок, лок, LRU-кэш."""

    def __init__(
        self,
        explicit_path: Path | str | None = None,
        movetime_ms: int = EVAL_MOVETIME_MS,
        max_cache: int = 2000,
    ) -> None:
        self._explicit_path = explicit_path
        self._movetime_ms = movetime_ms
        self._max_cache = max_cache
        self._cache: OrderedDict[str, EvalScore] = OrderedDict()
        self._lock = threading.RLock()
        self._runner: StockfishRunner | None = None
        self._runner_path: str | None = None

    def _remember(self, key: str, value: EvalScore) -> EvalScore:
        self._cache[key] = value
        self._cache.move_to_end(key)
        while len(self._cache) > self._max_cache:
            self._cache.popitem(last=False)
        return value

    def _close_runner(self) -> None:
        if self._runner is not None:
            self._runner.close()
            self._runner = None
            self._runner_path = None

    def _runner_for(self, path: Path) -> StockfishRunner:
        if self._runner is None or self._runner_path != str(path):
            self._close_runner()
            self._runner = StockfishRunner(path)
            self._runner_path = str(path)
        return self._runner

    def evaluate(self, fen: str) -> EvalScore:
        try:
            board = chess.Board(fen)
        except ValueError as exc:
            raise InvalidFenError(f"Некорректный FEN: {exc}") from exc
        key = board.fen()
        with self._lock:
            cached = self._cache.get(key)
            if cached is not None:
                self._cache.move_to_end(key)
                return cached

            # Некорректная (невозможная) позиция — нейтральная оценка без движка.
            if not board.is_valid():
                return self._remember(key, EvalScore(cp=0, mate=None, win=50.0))

            terminal = terminal_eval(board)
            if terminal is not None:
                return self._remember(key, terminal)

            path = find_stockfish(self._explicit_path)
            if path is None:
                raise EngineUnavailableError(_stockfish_hint())
            try:
                lines = self._runner_for(path).analyse(key, self._movetime_ms, multipv=1)
            except EngineUnavailableError:
                self._close_runner()
                raise
            except Exception as exc:  # noqa: BLE001
                self._close_runner()
                raise EngineUnavailableError(f"Ошибка Stockfish: {exc}") from exc
            if not lines:
                raise EngineUnavailableError("Stockfish не вернул оценку позиции")
            return self._remember(key, lines[0].score)

    def best_move(self, fen: str, movetime_ms: int = 300) -> EngineMove:
        """Лучший ход Stockfish из позиции (для продолжения варианта в тренировке)."""
        try:
            board = chess.Board(fen)
        except ValueError as exc:
            raise InvalidFenError(f"Некорректный FEN: {exc}") from exc
        if not board.is_valid():
            raise InvalidFenError("Некорректная позиция")
        if board.is_game_over() or not any(board.legal_moves):
            raise InvalidFenError("Партия уже завершена — ходов больше нет")
        with self._lock:
            path = find_stockfish(self._explicit_path)
            if path is None:
                raise EngineUnavailableError(_stockfish_hint())
            try:
                lines = self._runner_for(path).analyse(board.fen(), movetime_ms, multipv=1)
            except EngineUnavailableError:
                self._close_runner()
                raise
            except Exception as exc:  # noqa: BLE001
                self._close_runner()
                raise EngineUnavailableError(f"Ошибка Stockfish: {exc}") from exc
            if not lines or not lines[0].pv_uci:
                raise EngineUnavailableError("Stockfish не вернул ход")
            try:
                move = chess.Move.from_uci(lines[0].pv_uci[0])
                if move not in board.legal_moves:
                    raise ValueError("нелегальный ход")
                san = board.san(move)
                board.push(move)
            except ValueError as exc:
                raise EngineUnavailableError(f"Stockfish вернул некорректный ход: {exc}") from exc
            return EngineMove(best_uci=move.uci(), best_san=san, fen_after=board.fen())

    def close(self) -> None:
        with self._lock:
            self._close_runner()
