#!/usr/bin/env python3
"""Import music files (mp4/mp3/flac) + .lrc + cover into the v2.0.0 music box.

Usage:
  python scripts/import-music.py "E:\\ZiDianBlog\\素材\\Music" [--out data/music.json]
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

FFMPEG = r"D:\Downloads\ffmpeg\bin\ffmpeg.exe"
FFPROBE = r"D:\Downloads\ffmpeg\bin\ffprobe.exe"
ROOT = Path(__file__).resolve().parents[1]
PUB = ROOT / "apps" / "web" / "public" / "assets" / "music"
COVERS = PUB / "covers"
AUDIO_EXT = {".mp4", ".mp3", ".flac", ".m4a", ".wav"}
IMAGE_EXT = {".webp", ".jpg", ".jpeg", ".png"}


def run(cmd: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, capture_output=True)


def probe(path: Path) -> float:
    j = run([FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "json", str(path)])
    try:
        return float(json.loads(j.stdout.decode("utf-8", "replace"))["format"]["duration"])
    except Exception:
        return 0.0


def clean_stem(stem: str) -> str:
    s = stem.replace("_歌词", "").strip()
    s = re.sub(r"\s*-\s*", " - ", s)
    return s.strip()


def split_title(stem: str) -> tuple[str, str]:
    s = clean_stem(stem)
    if " - " in s:
        a, b = s.split(" - ", 1)
        return a.strip(), b.strip()
    return s, "DaZiDian"


def slugify(s: str) -> str:
    s = s.lower()
    s = re.sub(r"[^a-z0-9\u4e00-\u9fff]+", "-", s)
    return s.strip("-") or "track"


def find_mate(folder: Path, stem: str, exts: set[str]) -> Path | None:
    want = clean_stem(stem).replace(" ", "").lower()
    best = None
    for p in folder.iterdir():
        if p.suffix.lower() not in exts:
            continue
        have = clean_stem(p.stem).replace(" ", "").lower()
        if have == want:
            return p
        if have.startswith(want) or want.startswith(have):
            best = best or p
    return best


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("--out", default=str(ROOT / "data" / "music.json"))
    ap.add_argument("--skip-existing", action="store_true")
    args = ap.parse_args()

    folder = Path(args.src)
    if not folder.is_dir():
        print(f"not a folder: {folder}")
        return 1

    PUB.mkdir(parents=True, exist_ok=True)
    COVERS.mkdir(parents=True, exist_ok=True)

    outs, seen = [], set()
    for src in sorted(folder.iterdir()):
        if src.suffix.lower() not in AUDIO_EXT:
            continue
        title, artist = split_title(src.stem)
        key = (title, artist)
        if key in seen:
            continue
        seen.add(key)

        slug = slugify(f"{title}-{artist}")
        mp3 = PUB / f"{slug}.mp3"
        cover_name = f"{slug}.jpg"
        cover = COVERS / cover_name
        lrc_src = find_mate(folder, src.stem, {".lrc"})
        img_src = find_mate(folder, src.stem, IMAGE_EXT)

        dur = probe(src)
        if not (args.skip_existing and mp3.exists()):
            r = run([FFMPEG, "-y", "-v", "error", "-i", str(src), "-vn",
                     "-af", "loudnorm=I=-16:TP=-1.5:LRA=11",
                     "-c:a", "libmp3lame", "-b:a", "320k", "-ar", "44100", str(mp3)])
            if r.returncode != 0:
                print(f"[fail] {src.name}: {r.stderr.decode('utf-8','replace')[:200]}")
                continue

        if img_src and not (args.skip_existing and cover.exists()):
            run([FFMPEG, "-y", "-v", "error", "-i", str(img_src), "-vf",
                 "scale=512:512:force_original_aspect_ratio=increase,crop=512:512",
                 "-q:v", "3", str(cover)])

        lyrics = ""
        if lrc_src and lrc_src.exists():
            lyrics = lrc_src.read_text(encoding="utf-8", errors="replace").strip()

        outs.append({
            "id": slug,
            "title": title,
            "artist": artist,
            "album": "",
            "src": f"/assets/music/{slug}.mp3",
            "cover": f"/assets/music/covers/{cover_name}" if cover.exists() else "",
            "lyrics": lyrics,
            "duration": round(dur, 1),
        })
        print(f"[ok] {title} - {artist}  {dur:.0f}s  cover={'Y' if cover.exists() else 'N'} lrc={'Y' if lyrics else 'N'}")

    out = Path(args.out)
    doc = {"songs": outs}
    out.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"wrote {out} ({len(outs)} songs)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
