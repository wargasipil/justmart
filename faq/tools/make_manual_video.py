#!/usr/bin/env python3
"""Make the user manual's copy of an FAQ tutorial video.

    python faq/tools/make_manual_video.py can-an-order-be-cancelled
    python faq/tools/make_manual_video.py --all

The manual (user_manual/, bundled into justmart.exe at /manual) plays each FAQ
video in the page it belongs to (<Video name="..." />). It does not ship the
recording itself: faq/videos/<slug>/tutorial.webm is a 720p VP8 capture of
10+ MB that the recorder writes for YouTube. This makes the manual's copy:

  user_manual/public/videos/<slug>.webm   VP9 at 15 fps, quiet music kept,
                                          ~1/5 of the size, same 1280x720
  user_manual/public/videos/<slug>.webp   the poster: the video's "poster"
                                          frame (marks.json), else 40% in

Both are committed (like the manual's screenshots): a release build must not
depend on a recording made on someone's PC. Re-run after `make faq-video`.
UI text must stay readable, so the frame size is never lowered: the bitrate
comes down through VP9, a lower frame rate (the screen is mostly still) and
a quality-based rate (-crf) that spends bits only where the picture moves.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FAQ = ROOT / "faq" / "videos"
OUT = ROOT / "user_manual" / "public" / "videos"

# VP9 quality (lower = better, bigger). 40 keeps 14 px UI text sharp on a
# still screen; motion (the cursor gliding) is where it softens, briefly.
CRF = 40
FPS = 15


def duration(path: Path) -> float:
    out = subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(path)])
    return float(out.strip())


def poster_time(slug: str, length: float) -> float:
    marks = FAQ / slug / "marks.json"
    if marks.exists():
        m = json.loads(marks.read_text(encoding="utf-8"))
        # The recorder marks the moment the answer is on screen, before its
        # spotlight dims the page ("poster", else its first mark).
        for name in ("poster", *m.keys()):
            if name in m:
                return min(length - 0.5, float(m[name]) + 0.3)
    return length * 0.4


def make(slug: str) -> None:
    src = FAQ / slug / "tutorial.webm"
    if not src.exists():
        sys.exit(f"{src} is missing: record it first (make faq-video q={slug})")
    OUT.mkdir(parents=True, exist_ok=True)
    webm, webp = OUT / f"{slug}.webm", OUT / f"{slug}.webp"
    length = duration(src)
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error", "-i", str(src),
            "-vf", f"fps={FPS}",
            "-c:v", "libvpx-vp9", "-crf", str(CRF), "-b:v", "0", "-row-mt", "1", "-deadline", "good", "-cpu-used", "2",
            "-c:a", "libopus", "-b:a", "40k", "-ac", "1",
            str(webm),
        ],
        check=True,
    )
    at = poster_time(slug, length)
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-ss", f"{at:.2f}", "-i", str(src), "-frames:v", "1", "-c:v", "libwebp", "-quality", "80", str(webp)],
        check=True,
    )
    print(f"{slug}: {src.stat().st_size // 1024} KB -> {webm.name} {webm.stat().st_size // 1024} KB, poster at {at:.1f}s ({webp.stat().st_size // 1024} KB)")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("slug", nargs="?", help="faq/videos/<slug>")
    ap.add_argument("--all", action="store_true", help="every question that has a tutorial.webm")
    a = ap.parse_args()
    if a.all:
        slugs = sorted(p.parent.name for p in FAQ.glob("*/tutorial.webm"))
    elif a.slug:
        slugs = [a.slug]
    else:
        ap.error("name a slug or pass --all")
    for s in slugs:
        make(s)


if __name__ == "__main__":
    main()
