#!/usr/bin/env python3
"""Create and verify the ZIP that is uploaded to the Chrome Web Store.

    python3 scripts/package.py                   # dist/rookery-<version>.zip
    python3 scripts/package.py --draft           # for testing, before the publisher's details are set
    python3 scripts/package.py --out ../upload   # write it somewhere else
"""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import posixpath
import re
import sys
import zipfile


ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"

RELEASE_FILES = (
    "manifest.json",
    # Pages and their styles
    "index.html",
    "popup.html",
    "theme.css",
    "world.css",
    "review.css",
    "insights.css",
    "popup.css",
    # Interface
    "app.js",
    "art.js",
    "audio.js",
    "board-motion.js",
    "board-ui.js",
    "insights-ui.js",
    "live.js",
    "music.js",
    "popup.js",
    "practice-ui.js",
    "publisher.js",
    "report-ui.js",
    "share.js",
    "sprites.js",
    "ui.js",
    "world.js",
    # Chess logic
    "lib/backup.js",
    "lib/board-data.js",
    "lib/classics.js",
    "lib/coach.js",
    "lib/engine.js",
    "lib/export.js",
    "lib/game.js",
    "lib/insights.js",
    "lib/moments.js",
    "lib/openings.js",
    "lib/openings-data.js",
    "lib/practice.js",
    "lib/review.js",
    "lib/review-compat.js",
    "lib/scoring.js",
    "lib/store.js",
    "lib/story.js",
    "lib/tactics.js",
    # Third-party code, unmodified, with licences
    "vendor/chess.js",
    "vendor/stockfish-19-lite-single.js",
    "vendor/stockfish-19-lite-single.wasm",
    "vendor/CHESS-JS-LICENSE.txt",
    "vendor/STOCKFISH-COPYING.txt",
    # Art, type and music
    "assets/scenes/castle.png",
    "assets/scenes/clouds.png",
    "assets/scenes/hills.png",
    "assets/scenes/meadow.png",
    "assets/scenes/sky.png",
    "assets/scenes/strip.png",
    "assets/music/courtyard.m4a",
    "assets/music/study.m4a",
    "assets/PixelifySans.ttf",
    "assets/OFL.txt",
    "assets/icon-16.png",
    "assets/icon-32.png",
    "assets/icon-48.png",
    "assets/icon-128.png",
    # Licence
    "LICENSE.txt",
    "COPYRIGHT.txt",
)

LOCAL_REFERENCE = re.compile(
    r"(?:from\s+|import\(|new URL\()(['\"])(\.{1,2}/[^'\"]+)\1|(?:src|href)\s*=\s*(['\"])([^'\"#$]+)\3|url\((['\"]?)([^'\"()]+)\5\)"
)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load_manifest() -> dict:
    try:
        manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise RuntimeError(f"manifest.json is unreadable: {error}") from error
    if manifest.get("manifest_version") != 3:
        raise RuntimeError("Only a Manifest V3 release can be packaged.")
    version = manifest.get("version")
    if not isinstance(version, str) or not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise RuntimeError("manifest.json must contain a three-part numeric version.")
    if manifest.get("permissions") != ["storage"]:
        raise RuntimeError("Release permission review failed: expected only the storage permission.")
    if manifest.get("host_permissions") or manifest.get("optional_permissions"):
        raise RuntimeError("Unexpected host or optional permissions are present.")
    return manifest


def missing_details() -> list[str]:
    """Things only the publisher can supply. A release needs all of them."""
    problems = [f"publisher.js: {name} is blank" for name in re.findall(r"^  (\w+): (?:''|\"\"),$", (ROOT / "publisher.js").read_text(encoding="utf-8"), re.M) if name != "email"]
    for name in ("COPYRIGHT.txt", "PRIVACY.md"):
        problems += [f"{name}: {token} is not filled in" for token in sorted(set(re.findall(r"\{\{\w+\}\}", (ROOT / name).read_text(encoding="utf-8"))))]
    return problems


def release_entries() -> list[tuple[str, bytes]]:
    entries: list[tuple[str, bytes]] = []
    missing: list[str] = []
    for relative in RELEASE_FILES:
        path = ROOT / relative
        if not path.is_file() or path.is_symlink():
            missing.append(relative)
            continue
        if ROOT not in path.resolve().parents:
            raise RuntimeError(f"Release path escapes the project: {relative}")
        entries.append((relative, path.read_bytes()))
    if missing:
        raise RuntimeError("Required release files are missing: " + ", ".join(missing))
    return entries


def validate_references(entries: list[tuple[str, bytes]]) -> None:
    names = {name for name, _ in entries}
    for name, raw in entries:
        if Path(name).suffix not in {".js", ".html", ".css"} or name.startswith("vendor/"):
            continue
        text = raw.decode("utf-8")
        for match in LOCAL_REFERENCE.finditer(text):
            reference = match.group(2) or match.group(4) or match.group(6)
            if not reference or reference.startswith(("data:", "http:", "https:", "#")):
                continue
            clean = reference.split("?", 1)[0]
            source_dir = Path(name).parent
            resolved = (source_dir / clean).as_posix()
            while resolved.startswith("./"):
                resolved = resolved[2:]
            normalized = posixpath.normpath(resolved)
            if normalized not in names:
                raise RuntimeError(f"{name} references unpackaged file: {reference}")


def zip_info(name: str) -> zipfile.ZipInfo:
    info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o100644 << 16
    info.create_system = 3
    return info


def verify_zip(path: Path, entries: list[tuple[str, bytes]]) -> None:
    expected = {name: digest(raw) for name, raw in entries}
    with zipfile.ZipFile(path) as archive:
        if archive.testzip() is not None:
            raise RuntimeError("ZIP integrity test failed.")
        names = archive.namelist()
        if not names or names[0] != "manifest.json":
            raise RuntimeError("manifest.json is not at the release archive root.")
        if len(names) != len(set(names)) or set(names) != set(expected):
            raise RuntimeError("ZIP file list does not match the reviewed release whitelist.")
        for name, expected_hash in expected.items():
            if digest(archive.read(name)) != expected_hash:
                raise RuntimeError(f"ZIP hash verification failed for {name}.")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="validate inputs without writing a ZIP")
    parser.add_argument("--draft", action="store_true", help="build a test ZIP even if the publisher's details are missing")
    parser.add_argument("--out", type=Path, default=DIST, help="folder for the ZIP (default: dist)")
    args = parser.parse_args()

    manifest = load_manifest()
    entries = release_entries()
    validate_references(entries)
    total = sum(len(raw) for _, raw in entries)
    # Engine 1.8 MB, music 2 MB, openings and code under 1 MB.
    if total > 8 * 1024 * 1024:
        raise RuntimeError(f"Release input is unexpectedly large ({total:,} bytes).")

    print(f"Validated {len(entries)} release files ({total:,} bytes before compression).")
    if args.check:
        print("Dry validation complete; no archive was written.")
        return 0

    problems = missing_details()
    if problems and not args.draft:
        raise RuntimeError("your details are missing. Run scripts/set-details.py first, or use --draft for a test build.\n  " + "\n  ".join(problems))
    args.out.mkdir(parents=True, exist_ok=True)
    output = args.out / f"rookery-{manifest['version']}{'-DRAFT' if args.draft else ''}.zip"
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name, raw in entries:
            archive.writestr(zip_info(name), raw)
    verify_zip(output, entries)
    print(f"Created {output} ({output.stat().st_size:,} bytes).")
    print(f"SHA-256 {digest(output.read_bytes())}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except RuntimeError as error:
        print(f"Packaging failed: {error}", file=sys.stderr)
        raise SystemExit(1)

