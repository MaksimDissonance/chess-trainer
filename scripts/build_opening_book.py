#!/usr/bin/env python
"""Строит книгу дебютов для тренажёра теории: data/opening_book.sqlite.

Источник статистики ходов — Opening Explorer Lichess:
  * база мастеров (https://explorer.lichess.ovh/masters) — доступна без токена;
  * база всех партий Lichess (https://explorer.lichess.ovh/lichess) — нужен токен
    Lichess API (переменная окружения LICHESS_TOKEN или файл data/lichess_token.txt).
    С токеном используется объединённая статистика «мастера + Lichess (1600+)».

Для каждого дебюта строится дерево позиций:
  * на наших ходах остаются только ходы выбранной системы (французская/лондонская),
    отсортированные по популярности; первый — главный («лучший») ход, остальные — тоже
    книжные (правильные); сохраняются до OUR_BOOK_MAX ходов;
  * на ходах соперника — до OPP_BRANCH_MAX самых популярных ответов (вес — доля партий);
  * ветка заканчивается («дебют пройден»), если позиция стала редкой, ходы кончились
    или достигнут предел полуходов.

Примеры:
  python scripts/build_opening_book.py                 # мастера (+ Lichess, если есть токен)
  python scripts/build_opening_book.py --source masters
  python scripts/build_opening_book.py --source lichess --token-file data/lichess_token.txt
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sqlite3
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path

import chess

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "backend"))
from app.openings import OPENING_BY_ID  # noqa: E402

MASTERS_URL = "https://explorer.lichess.ovh/masters"
LICHESS_URL = "https://explorer.lichess.ovh/lichess"
USER_AGENT = "chess-trainer-book-builder/1.0 (+local)"

MAX_PLY = 20
LINE_MAX_COUNT = 8
LINE_TITLE_PLIES = 8
LINE_MAX_COMMON_PREFIX = 8

# Значения по умолчанию соответствуют книге из README (мастера; для Lichess пороги выше).
DEFAULT_MIN_POS_GAMES = 40
DEFAULT_MIN_MOVE_GAMES = 15
DEFAULT_OUR_BOOK_MAX = 3
DEFAULT_OPP_BRANCH_MAX = 5
DEFAULT_MAX_NODES = 3500
DEFAULT_MIN_WEIGHT = 0.002

# Lichess Opening Explorer отдаёт рокировку как «король берёт свою ладью»
# (e1h1/e1a1/e8h8/e8a8), а chess.js (фронтенд) понимает только стандартную
# запись e1g1/e1c1/e8g8/e8c8. Нормализуем UCI сразу при разборе ответа Explorer.
CASTLING_UCI = {
    "e1h1": "e1g1",
    "e1a1": "e1c1",
    "e8h8": "e8g8",
    "e8a8": "e8c8",
}

SCHEMA = """
CREATE TABLE book_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE book_openings(
    opening TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    our_color TEXT NOT NULL,
    root_fen TEXT NOT NULL,
    root_last_move TEXT,
    nodes INTEGER NOT NULL,
    max_ply INTEGER NOT NULL,
    main_line_san TEXT
);

CREATE TABLE book_nodes(
    id INTEGER PRIMARY KEY,
    opening TEXT NOT NULL,
    path TEXT NOT NULL,
    ply INTEGER NOT NULL,
    fen TEXT NOT NULL,
    last_move TEXT,
    last_move_san TEXT,
    terminal INTEGER NOT NULL DEFAULT 0,
    our_turn INTEGER NOT NULL,
    weight REAL NOT NULL DEFAULT 0,
    total_games INTEGER NOT NULL DEFAULT 0,
    opening_name TEXT,
    UNIQUE(opening, path)
);

CREATE TABLE book_moves(
    node_id INTEGER NOT NULL,
    idx INTEGER NOT NULL,
    uci TEXT NOT NULL,
    san TEXT NOT NULL,
    games INTEGER NOT NULL,
    share REAL NOT NULL,
    total_share REAL NOT NULL,
    score REAL,
    is_best INTEGER NOT NULL DEFAULT 0,
    child_id INTEGER,
    PRIMARY KEY(node_id, idx)
);

CREATE TABLE book_lines(
    opening TEXT NOT NULL,
    line_id TEXT NOT NULL,
    title TEXT NOT NULL,
    idx INTEGER NOT NULL,
    uci TEXT NOT NULL,
    san TEXT NOT NULL,
    weight REAL NOT NULL DEFAULT 0,
    PRIMARY KEY(opening, line_id, idx)
);
"""


# ---------------------------------------------------------------------------
# Правила «наших» ходов (какие ходы относятся к выбранной системе)
# ---------------------------------------------------------------------------


def is_french_our_move(board: chess.Board, uci: str) -> bool:
    """За чёрных во французской защите: 1...e6, затем 2...d5, дальше — любой ход."""
    if board.turn != chess.BLACK:
        return False
    if board.fullmove_number == 1:
        return uci == "e7e6"
    if board.fullmove_number == 2:
        return uci == "d7d5"
    return True


LONDON_PAWN_MOVES = {
    "d2d4",
    "e2e3",
    "c2c3",
    "f2f4",
    "h2h3",
    "e3e4",
    "d4d5",
    "a2a3",
}
LONDON_KNIGHT_MOVES = {"g1f3", "b1d2", "f3e5"}
LONDON_QUEEN_MOVES = {"d1e2", "d1c2", "d1d2", "d1b3"}


def is_london_our_move(board: chess.Board, uci: str) -> bool:
    """За белых в лондонской системе: треугольник d4/e3/c3, слон f4, Nf3/Nbd2/Bd3, O-O,
    Ne5/f4/e4/Re1/h3 и отступления слона с f4; остальные ходы — не лондонская система."""
    if board.turn != chess.WHITE:
        return False
    move = chess.Move.from_uci(uci)
    piece = board.piece_at(move.from_square)
    if piece is None or piece.color != chess.WHITE:
        return False
    from_sq = chess.square_name(move.from_square)
    # Пока пешка d2 не тронута, из «лондонских» ходов возможны только 1.d4 и 1.Nf3
    # (иначе в книгу попали бы 1.e3, 1.f4, 1.h3 и прочие начала).
    d2_piece = board.piece_at(chess.D2)
    if (
        d2_piece is not None
        and d2_piece.piece_type == chess.PAWN
        and d2_piece.color == chess.WHITE
        and uci not in {"d2d4", "g1f3"}
    ):
        return False
    if piece.piece_type == chess.PAWN:
        return uci in LONDON_PAWN_MOVES
    if piece.piece_type == chess.KNIGHT:
        return uci in LONDON_KNIGHT_MOVES
    if piece.piece_type == chess.BISHOP:
        return uci in {"c1f4", "f1d3"} or from_sq == "f4"
    if piece.piece_type == chess.ROOK:
        return uci == "f1e1"
    if piece.piece_type == chess.KING:
        return uci == "e1g1"
    if piece.piece_type == chess.QUEEN:
        return uci in LONDON_QUEEN_MOVES
    return False


@dataclass(frozen=True)
class OpeningRoot:
    id: str
    title: str
    our_color: chess.Color
    root_fen: str
    root_last_move: str | None
    our_move_filter: object


def _after_e4_fen() -> str:
    board = chess.Board()
    board.push_uci("e2e4")
    return board.fen()


def opening_roots() -> dict[str, OpeningRoot]:
    board = chess.Board()
    return {
        "french": OpeningRoot(
            id="french",
            title=OPENING_BY_ID["french"].title,
            our_color=chess.BLACK,
            root_fen=_after_e4_fen(),
            root_last_move="e2 e4",
            our_move_filter=is_french_our_move,
        ),
        "london": OpeningRoot(
            id="london",
            title=OPENING_BY_ID["london"].title,
            our_color=chess.WHITE,
            root_fen=board.fen(),
            root_last_move=None,
            our_move_filter=is_london_our_move,
        ),
    }


# ---------------------------------------------------------------------------
# Загрузка статистики из Opening Explorer с дисковым кешем
# ---------------------------------------------------------------------------


@dataclass
class MoveStat:
    uci: str
    san: str
    games: int
    white_score: float  # 0..1: доля очков белых (победа 1, ничья 0.5)
    opening_name: str | None = None


@dataclass
class PosStat:
    total_games: int
    moves: list[MoveStat]
    opening_name: str | None = None


class Explorer:
    def __init__(self, cache_dir: Path, token: str | None, sleep_s: float = 0.08) -> None:
        self.cache_dir = cache_dir
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.token = token
        self.sleep_s = sleep_s
        self.requests = 0
        self.cache_hits = 0

    def _raw(self, source: str, fen: str) -> dict:
        key = hashlib.sha1(fen.encode("utf-8")).hexdigest()[:24]
        cache_file = self.cache_dir / f"{source}_{key}.json"
        if cache_file.exists():
            try:
                cached = json.loads(cache_file.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                cached = None  # повреждённый файл кеша — считаем промахом и перезапросим
            if isinstance(cached, dict):
                self.cache_hits += 1
                return cached
        if source == "masters":
            params = {"fen": fen, "topGames": "0", "moves": "12"}
            url = f"{MASTERS_URL}?{urllib.parse.urlencode(params)}"
        else:
            params = {
                "variant": "standard",
                "fen": fen,
                "speeds": "blitz,rapid,classical",
                "ratings": "1600,1800,2000,2200,2500",
                "topGames": "0",
                "moves": "12",
            }
            url = f"{LICHESS_URL}?{urllib.parse.urlencode(params)}"
        headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
        if source == "lichess" and self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        last_error: Exception | None = None
        for attempt in range(4):
            try:
                req = urllib.request.Request(url, headers=headers)
                with urllib.request.urlopen(req, timeout=40) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                cache_file.write_text(json.dumps(data), encoding="utf-8")
                self.requests += 1
                time.sleep(self.sleep_s)
                return data
            except urllib.error.HTTPError as exc:
                last_error = exc
                if exc.code in (429, 500, 502, 503, 504):
                    time.sleep(1.5 * (attempt + 1))
                    continue
                raise RuntimeError(
                    f"Explorer ({source}) вернул HTTP {exc.code} для {url}. "
                    "Для базы Lichess нужен действующий токен API (LICHESS_TOKEN)."
                ) from exc
            except (urllib.error.URLError, TimeoutError) as exc:
                last_error = exc
                time.sleep(1.5 * (attempt + 1))
        raise RuntimeError(f"Не удалось получить данные Explorer ({source}): {last_error}")

    @staticmethod
    def _parse(data: dict) -> PosStat:
        total = int(data.get("white", 0)) + int(data.get("draws", 0)) + int(data.get("black", 0))
        moves: list[MoveStat] = []
        for m in data.get("moves", []):
            w, d, b = int(m.get("white", 0)), int(m.get("draws", 0)), int(m.get("black", 0))
            games = w + d + b
            if games <= 0:
                continue
            opening = m.get("opening") or {}
            uci = CASTLING_UCI.get(m["uci"], m["uci"])
            moves.append(
                MoveStat(
                    uci=uci,
                    san=m["san"],
                    games=games,
                    white_score=(w + 0.5 * d) / games,
                    opening_name=opening.get("name"),
                )
            )
        opening = data.get("opening") or {}
        return PosStat(total_games=total, moves=moves, opening_name=opening.get("name"))

    def position(self, fen: str, sources: tuple[str, ...]) -> PosStat:
        merged_total = 0
        by_uci: dict[str, MoveStat] = {}
        opening_name: str | None = None
        for source in sources:
            pos = self._parse(self._raw(source, fen))
            merged_total += pos.total_games
            if pos.opening_name and (opening_name is None or source == "lichess"):
                opening_name = pos.opening_name
            for m in pos.moves:
                existing = by_uci.get(m.uci)
                if existing is None:
                    by_uci[m.uci] = MoveStat(m.uci, m.san, m.games, m.white_score, m.opening_name)
                else:
                    total = existing.games + m.games
                    existing.white_score = (
                        existing.white_score * existing.games + m.white_score * m.games
                    ) / total
                    existing.games = total
                    existing.opening_name = existing.opening_name or m.opening_name
        moves = sorted(by_uci.values(), key=lambda m: (-m.games, m.uci))
        return PosStat(total_games=merged_total, moves=moves, opening_name=opening_name)


# ---------------------------------------------------------------------------
# Построение дерева
# ---------------------------------------------------------------------------


@dataclass
class BuildConfig:
    sources: tuple[str, ...]
    max_ply: int = MAX_PLY
    min_pos_games: int = DEFAULT_MIN_POS_GAMES
    min_move_games: int = DEFAULT_MIN_MOVE_GAMES
    our_book_max: int = DEFAULT_OUR_BOOK_MAX
    opp_branch_max: int = DEFAULT_OPP_BRANCH_MAX
    max_nodes: int = DEFAULT_MAX_NODES
    line_max_count: int = LINE_MAX_COUNT
    min_weight: float = DEFAULT_MIN_WEIGHT


@dataclass
class Node:
    id: int
    opening: str
    path: str
    ply: int
    fen: str
    board: chess.Board
    last_move: str | None = None
    last_move_san: str | None = None
    terminal: bool = False
    our_turn: bool = False
    weight: float = 0.0
    total_games: int = 0
    opening_name: str | None = None
    best_only_path: bool = True
    parent: int | None = None
    moves: list[dict] = field(default_factory=list)


class BookBuilder:
    def __init__(self, explorer: Explorer, roots: dict[str, OpeningRoot], config: BuildConfig) -> None:
        self.explorer = explorer
        self.roots = roots
        self.config = config

    def build_opening(self, root: OpeningRoot, id_offset: int = 0) -> tuple[list[Node], bool]:
        cfg = self.config
        board = chess.Board(root.root_fen)
        root_node = Node(
            id=id_offset,
            opening=root.id,
            path="",
            ply=0,
            fen=board.fen(),
            board=board,
            last_move=root.root_last_move,
            last_move_san="e4" if root.root_last_move else None,
            weight=1.0,
            our_turn=board.turn == root.our_color,
        )
        nodes: list[Node] = [root_node]
        queue: deque[Node] = deque([root_node])
        truncated = False
        while queue:
            node = queue.popleft()
            if node.terminal:
                continue
            if node.ply >= cfg.max_ply:
                node.terminal = True
                continue
            # Слишком редкая ветка — считаем, что теория закончилась (не тратим запросы).
            if cfg.min_weight > 0 and node.weight < cfg.min_weight:
                node.terminal = True
                continue
            if len(nodes) >= cfg.max_nodes:
                truncated = True
                node.terminal = True
                continue

            pos = self.explorer.position(node.fen, cfg.sources)
            node.total_games = pos.total_games
            node.opening_name = pos.opening_name or node.opening_name
            if pos.total_games < cfg.min_pos_games:
                node.terminal = True
                continue

            board = node.board
            our_turn = board.turn == root.our_color
            node.our_turn = our_turn
            candidates: list[MoveStat] = []
            for m in pos.moves:
                if m.games < cfg.min_move_games:
                    continue
                if our_turn and not root.our_move_filter(board, m.uci):  # type: ignore[operator]
                    continue
                try:
                    if chess.Move.from_uci(m.uci) not in board.legal_moves:
                        continue
                except ValueError:
                    continue
                candidates.append(m)
            candidates = candidates[: cfg.our_book_max if our_turn else cfg.opp_branch_max]
            if not candidates:
                node.terminal = True
                continue

            kept_games = sum(m.games for m in candidates)
            for idx, m in enumerate(candidates):
                child_board = board.copy(stack=False)
                move = chess.Move.from_uci(m.uci)
                child_board.push(move)
                share = m.games / kept_games if kept_games else 0.0
                # «Главный» (лучший) ход — только на наших ходах; у соперника ходы
                # просто упорядочены по популярности.
                is_best = our_turn and idx == 0
                child = Node(
                    id=id_offset + len(nodes),
                    opening=root.id,
                    path=f"{node.path} {m.uci}".strip(),
                    ply=node.ply + 1,
                    fen=child_board.fen(),
                    board=child_board,
                    last_move=f"{chess.square_name(move.from_square)} {chess.square_name(move.to_square)}",
                    last_move_san=m.san,
                    weight=node.weight * share,
                    our_turn=child_board.turn == root.our_color,
                    best_only_path=node.best_only_path and (not our_turn or is_best),
                    parent=node.id,
                )
                nodes.append(child)
                score_for_us = m.white_score if root.our_color == chess.WHITE else 1.0 - m.white_score
                node.moves.append(
                    {
                        "idx": idx,
                        "uci": m.uci,
                        "san": m.san,
                        "games": m.games,
                        "share": share,
                        "total_share": m.games / pos.total_games if pos.total_games else 0.0,
                        "score": score_for_us,
                        "is_best": 1 if is_best else 0,
                        "child_id": child.id,
                    }
                )
                queue.append(child)
        return nodes, truncated

    def build_lines(self, root: OpeningRoot, nodes: list[Node]) -> list[dict]:
        """Главные линии: терминальные пути, где все наши ходы — главные (is_best)."""
        leaves = [n for n in nodes if n.terminal and n.best_only_path and n.path]
        leaves.sort(key=lambda n: -n.weight)
        accepted: list[list[str]] = []
        lines: list[dict] = []
        for leaf in leaves:
            if len(lines) >= self.config.line_max_count:
                break
            path_ucis = leaf.path.split(" ")
            ok = True
            for prev in accepted:
                common = 0
                for a, b in zip(prev, path_ucis):
                    if a != b:
                        break
                    common += 1
                if common == min(len(prev), len(path_ucis)):
                    ok = False
                    break
                if common >= LINE_MAX_COMMON_PREFIX:
                    ok = False
                    break
            if not ok:
                continue
            accepted.append(path_ucis)
            # SAN-ходы вдоль пути: проходим от корня по дереву
            by_path = {n.path: n for n in nodes}
            san_moves: list[str] = []
            cur_path = ""
            for uci in path_ucis:
                nxt_path = f"{cur_path} {uci}".strip()
                node = by_path[nxt_path]
                san_moves.append(node.last_move_san or uci)
                cur_path = nxt_path
            title_plies = min(len(san_moves), LINE_TITLE_PLIES)
            title = format_san_line(san_moves[:title_plies], start_move=1 if root.id == "london" else 1)
            if root.id == "french":
                # корень — позиция после 1.e4: ходы линии начинаются с 1...e6
                title = format_san_line(san_moves[:title_plies], start_move=1, black_first=True)
            lines.append(
                {
                    "line_id": "main" if not lines else f"line{len(lines)}",
                    "title": title,
                    "ucis": path_ucis,
                    "sans": san_moves,
                    "weight": leaf.weight,
                }
            )
        return lines


def format_san_line(sans: list[str], start_move: int = 1, black_first: bool = False) -> str:
    parts: list[str] = []
    num = start_move
    white_to_move = not black_first
    for index, san in enumerate(sans):
        if white_to_move:
            parts.append(f"{num}.{san}")
            white_to_move = False
        else:
            parts.append(f"{num}...{san}" if index == 0 and black_first else san)
            white_to_move = True
            num += 1
    return " ".join(parts)


# ---------------------------------------------------------------------------
# Запись SQLite
# ---------------------------------------------------------------------------


def write_book(db_path: Path, builder: BookBuilder, meta: dict[str, str]) -> dict[str, int]:
    tmp = db_path.with_name(db_path.name + ".tmp")
    if tmp.exists():
        tmp.unlink()
    # Параметры сборки всегда попадают в book_meta (даже если вызывающий их не передал).
    cfg = builder.config
    meta = dict(meta)
    meta.setdefault("max_ply", str(cfg.max_ply))
    meta.setdefault("min_pos_games", str(cfg.min_pos_games))
    meta.setdefault("min_move_games", str(cfg.min_move_games))
    meta.setdefault("our_book_max", str(cfg.our_book_max))
    meta.setdefault("opp_branch_max", str(cfg.opp_branch_max))
    meta.setdefault("max_nodes", str(cfg.max_nodes))
    meta.setdefault("min_weight", f"{cfg.min_weight:g}")
    meta.setdefault("line_max_count", str(cfg.line_max_count))
    con = sqlite3.connect(tmp)
    stats: dict[str, int] = {}
    try:
        con.executescript(SCHEMA)
        con.executemany("INSERT INTO book_meta VALUES (?, ?)", list(meta.items()))
        next_id = 0
        truncated_openings: list[str] = []
        for opening_id, root in builder.roots.items():
            nodes, truncated = builder.build_opening(root, next_id)
            next_id += len(nodes)
            if truncated:
                truncated_openings.append(opening_id)
            lines = builder.build_lines(root, nodes)
            main_san = " ".join(lines[0]["sans"]) if lines else None
            con.execute(
                "INSERT INTO book_openings VALUES (?,?,?,?,?,?,?,?)",
                (
                    root.id,
                    root.title,
                    "white" if root.our_color == chess.WHITE else "black",
                    root.root_fen,
                    root.root_last_move,
                    len(nodes),
                    builder.config.max_ply,
                    main_san,
                ),
            )
            con.executemany(
                "INSERT INTO book_nodes(id, opening, path, ply, fen, last_move, last_move_san, terminal, our_turn, weight, total_games, opening_name) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                [
                    (
                        n.id,
                        n.opening,
                        n.path,
                        n.ply,
                        n.fen,
                        n.last_move,
                        n.last_move_san,
                        1 if n.terminal else 0,
                        1 if n.our_turn else 0,
                        n.weight,
                        n.total_games,
                        n.opening_name,
                    )
                    for n in nodes
                ],
            )
            con.executemany(
                "INSERT INTO book_moves VALUES (?,?,?,?,?,?,?,?,?,?)",
                [
                    (
                        n.id,
                        m["idx"],
                        m["uci"],
                        m["san"],
                        m["games"],
                        m["share"],
                        m["total_share"],
                        m["score"],
                        m["is_best"],
                        m["child_id"],
                    )
                    for n in nodes
                    for m in n.moves
                ],
            )
            con.executemany(
                "INSERT INTO book_lines VALUES (?,?,?,?,?,?,?)",
                [
                    (root.id, line["line_id"], line["title"], idx, uci, san, line["weight"])
                    for line in lines
                    for idx, (uci, san) in enumerate(zip(line["ucis"], line["sans"]))
                ],
            )
            terminal = sum(1 for n in nodes if n.terminal)
            our_nodes = sum(1 for n in nodes if n.our_turn and not n.terminal)
            stats[opening_id] = len(nodes)
            print(
                f"  {opening_id}: узлов {len(nodes)} (терминальных {terminal}, наших ходов {our_nodes}), "
                f"линий {len(lines)}, обрезано={truncated}, главная: {main_san[:120] if main_san else '—'}…",
                flush=True,
            )
        con.execute(
            "INSERT OR REPLACE INTO book_meta VALUES (?, ?)",
            ("truncated", ",".join(truncated_openings)),
        )
        con.commit()
    except Exception:
        con.close()
        if tmp.exists():
            tmp.unlink()
        raise
    con.close()
    os.replace(tmp, db_path)
    return stats


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Построение книги дебютов для тренажёра теории")
    parser.add_argument("--source", choices=("auto", "masters", "lichess", "both"), default="auto")
    parser.add_argument("--token-file", type=Path, default=REPO_ROOT / "data" / "lichess_token.txt")
    parser.add_argument("--token", default=None, help="токен Lichess API (лучше через LICHESS_TOKEN или файл)")
    parser.add_argument("--db", type=Path, default=REPO_ROOT / "data" / "opening_book.sqlite")
    parser.add_argument("--cache-dir", type=Path, default=REPO_ROOT / "data" / "explorer_cache")
    parser.add_argument("--openings", default="french,london")
    parser.add_argument("--max-ply", type=int, default=MAX_PLY)
    parser.add_argument("--min-pos-games", type=int, default=None)
    parser.add_argument("--min-move-games", type=int, default=None)
    parser.add_argument("--our-book-max", type=int, default=DEFAULT_OUR_BOOK_MAX)
    parser.add_argument("--opp-branch-max", type=int, default=DEFAULT_OPP_BRANCH_MAX)
    parser.add_argument("--max-nodes", type=int, default=DEFAULT_MAX_NODES)
    parser.add_argument("--min-weight", type=float, default=DEFAULT_MIN_WEIGHT)
    args = parser.parse_args(argv)

    token = args.token or os.environ.get("LICHESS_TOKEN")
    if not token and args.token_file.exists():
        token = args.token_file.read_text(encoding="utf-8").strip() or None

    if args.source == "auto":
        sources: tuple[str, ...] = ("masters", "lichess") if token else ("masters",)
    elif args.source == "masters":
        sources = ("masters",)
    elif args.source == "lichess":
        if not token:
            print("Для --source lichess нужен токен Lichess (LICHESS_TOKEN, --token или data/lichess_token.txt)")
            return 2
        sources = ("lichess",)
    else:
        if not token:
            print("Для --source both нужен токен Lichess (LICHESS_TOKEN, --token или data/lichess_token.txt)")
            return 2
        sources = ("masters", "lichess")

    # Пороги зависят от объёма базы: у Lichess партий на порядки больше.
    big = "lichess" in sources
    cfg = BuildConfig(
        sources=sources,
        max_ply=args.max_ply,
        min_pos_games=args.min_pos_games if args.min_pos_games is not None else (600 if big else DEFAULT_MIN_POS_GAMES),
        min_move_games=args.min_move_games if args.min_move_games is not None else (250 if big else DEFAULT_MIN_MOVE_GAMES),
        our_book_max=args.our_book_max,
        opp_branch_max=args.opp_branch_max,
        max_nodes=args.max_nodes,
        min_weight=args.min_weight,
    )

    roots = opening_roots()
    wanted = [name.strip() for name in args.openings.split(",") if name.strip()]
    missing = [name for name in wanted if name not in roots]
    if missing:
        print(f"Неизвестные дебюты: {missing}")
        return 2
    roots = {name: roots[name] for name in wanted}

    explorer = Explorer(args.cache_dir, token if "lichess" in sources else None)
    builder = BookBuilder(explorer, roots, cfg)
    started = time.time()
    print(f"Источники: {', '.join(sources)}; пороги: позиция ≥ {cfg.min_pos_games}, ход ≥ {cfg.min_move_games}", flush=True)
    meta = {
        "sources": ",".join(sources),
        "built_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "max_ply": str(cfg.max_ply),
        "min_pos_games": str(cfg.min_pos_games),
        "min_move_games": str(cfg.min_move_games),
        "our_book_max": str(cfg.our_book_max),
        "opp_branch_max": str(cfg.opp_branch_max),
        "max_nodes": str(cfg.max_nodes),
        "min_weight": f"{cfg.min_weight:g}",
        "line_max_count": str(cfg.line_max_count),
    }
    stats = write_book(args.db, builder, meta)
    print(
        f"Готово за {time.time() - started:.1f} с; запросов к сети {explorer.requests}, "
        f"из кеша {explorer.cache_hits}; узлов по дебютам: {stats}; база: {args.db}",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
