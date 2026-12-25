"""Скачивает официальный Stockfish NNUE (Windows x86-64 AVX2) в data/stockfish/.

Запуск:
    .\\.venv\\Scripts\\python scripts/download_stockfish.py
    .\\.venv\\Scripts\\python scripts/download_stockfish.py --force
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TARGET_DIR = ROOT / "data" / "stockfish"
RELEASES_API = "https://api.github.com/repos/official-stockfish/Stockfish/releases/latest"


def verify_engine(exe: Path) -> bool:
    try:
        proc = subprocess.run(
            [str(exe)],
            input="uci\nisready\nquit\n",
            text=True,
            capture_output=True,
            timeout=20,
            check=False,
        )
    except Exception:
        return False
    return "uciok" in proc.stdout and "readyok" in proc.stdout


def find_existing(target: Path) -> Path | None:
    if not target.is_dir():
        return None
    candidates = [
        p
        for p in target.rglob("*")
        if p.is_file() and p.name.lower().startswith("stockfish")
    ]
    candidates.sort(key=lambda p: (p.name.lower() != "stockfish.exe", len(p.parts), str(p).lower()))
    for candidate in candidates:
        if verify_engine(candidate):
            return candidate
    return None


def fetch_json(url: str) -> dict:
    request = urllib.request.Request(
        url,
        headers={"User-Agent": "chess-trainer-stockfish-downloader", "Accept": "application/vnd.github+json"},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.loads(response.read().decode("utf-8"))


def pick_asset(release: dict) -> dict:
    assets = release.get("assets") or []
    for pattern in ("windows-x86-64-avx2", "windows-x86-64"):
        matches = [
            asset
            for asset in assets
            if pattern in asset.get("name", "").lower()
            and asset.get("name", "").lower().endswith(".zip")
        ]
        if matches:
            return matches[0]
    names = ", ".join(asset.get("name", "?") for asset in assets)
    raise RuntimeError(f"В релизе Stockfish не найден Windows x86-64 архив. Доступно: {names}")


def download(url: str, dest: Path) -> None:
    request = urllib.request.Request(url, headers={"User-Agent": "chess-trainer-stockfish-downloader"})
    with urllib.request.urlopen(request, timeout=180) as response, dest.open("wb") as out:
        shutil.copyfileobj(response, out)


def main() -> int:
    parser = argparse.ArgumentParser(description="Скачать официальный Stockfish NNUE в data/stockfish/")
    parser.add_argument("--force", action="store_true", help="скачать заново, даже если рабочий бинарник уже есть")
    args = parser.parse_args()

    if not args.force:
        existing = find_existing(TARGET_DIR)
        if existing is not None:
            print(f"Stockfish уже установлен: {existing}")
            return 0

    TARGET_DIR.mkdir(parents=True, exist_ok=True)
    print("Получаем информацию о последнем релизе Stockfish…")
    release = fetch_json(RELEASES_API)
    asset = pick_asset(release)
    name = asset["name"]
    print(f"Скачиваем {name} ({int(asset.get('size', 0)) / 1024 / 1024:.1f} МБ)…")

    with tempfile.TemporaryDirectory(prefix="stockfish_dl_", dir=TARGET_DIR) as tmp:
        tmp_path = Path(tmp)
        archive = tmp_path / name
        download(asset["browser_download_url"], archive)
        extract_dir = tmp_path / "extracted"
        extract_dir.mkdir()
        with zipfile.ZipFile(archive) as zf:
            zf.extractall(extract_dir)
        exes = [
            p
            for p in extract_dir.rglob("*")
            if p.is_file() and p.name.lower().startswith("stockfish") and p.suffix.lower() == ".exe"
        ]
        if not exes:
            exes = [p for p in extract_dir.rglob("*") if p.is_file() and p.name.lower().startswith("stockfish")]
        if not exes:
            print("Ошибка: в архиве не найден бинарник Stockfish.", file=sys.stderr)
            return 1
        exes.sort(key=lambda p: (p.name.lower() != "stockfish.exe", len(p.parts), str(p).lower()))
        chosen = exes[0]
        final = TARGET_DIR / "stockfish.exe"
        shutil.copy2(chosen, final)

    if not verify_engine(final):
        print(
            f"Ошибка: скачанный бинарник {final} не отвечает на UCI. "
            "Возможно, процессор не поддерживает AVX2 — скачайте официальный билд под свой CPU вручную "
            "и положите в data/stockfish/ или задайте STOCKFISH_PATH.",
            file=sys.stderr,
        )
        return 1
    print(f"Готово: {final} (версия {release.get('tag_name', '?')})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
