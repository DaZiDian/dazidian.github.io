"""Generate a few short, royalty-free demo tracks for the site's music box.

Everything here is synthesized from scratch (sine partials + noise + delay),
so the audio can be shipped in the repo without any licensing question.
Covers are generated gradients; lyrics are hand-written LRC.

Usage:
    .venv/Scripts/python.exe scripts/make-demo-music.py   (any python with numpy+Pillow)
"""

from __future__ import annotations

import json
import math
import os
import subprocess
import wave
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "apps" / "web" / "public" / "assets" / "music"
COVERS = OUT / "covers"
DATA = ROOT / "data" / "music.json"
FFMPEG = Path(r"D:\Downloads\ffmpeg\bin\ffmpeg.exe")

SR = 44100


def note(freq: float, dur: float, amp: float = 0.25, partials=(1, 2, 3, 4.02), decay=3.2) -> np.ndarray:
    n = int(SR * dur)
    t = np.arange(n) / SR
    env = np.exp(-decay * t) * (1 - np.exp(-60 * t))
    out = np.zeros(n)
    for i, p in enumerate(partials):
        out += (0.72**i) * np.sin(2 * math.pi * freq * p * t)
    return amp * env * out / len(partials)


def chord(freqs, dur, amp=0.22) -> np.ndarray:
    n = int(SR * dur)
    out = np.zeros(n)
    for f in freqs:
        seg = note(f, dur, amp / len(freqs))
        out[: len(seg)] += seg
    return out


def add_reverb(x: np.ndarray, delay=0.19, fb=0.42, mix=0.5) -> np.ndarray:
    d = int(SR * delay)
    y = x.copy()
    buf = np.zeros_like(x)
    for tap in (1, 2, 3, 4):
        s = d * tap
        if s < len(x):
            buf[s:] += (fb**tap) * x[: -s]
    return (1 - mix) * y + mix * buf


def render_track(name, chords, melody, bpm=84.0, seconds=64.0):
    total = int(SR * seconds)
    mix = np.zeros(total)
    beat = 60.0 / bpm
    # pad
    step = beat * 4
    for i, ch in enumerate(chords):
        pos = int(i * step * SR)
        seg = chord(ch, step * 1.15, 0.16)
        end = min(total, pos + len(seg))
        mix[pos:end] += seg[: end - pos]
    # melody
    t = 0.0
    mi = 0
    while t < seconds:
        f, d, a = melody[mi % len(melody)]
        pos = int(t * SR)
        seg = note(f, d, a)
        end = min(total, pos + len(seg))
        mix[pos:end] += seg[: end - pos]
        t += d * (0.55 + 0.5 * ((mi * 7) % 3) / 2)
        mi += 1
    # soft pulse
    pulse = np.zeros(total)
    for k in range(int(seconds / beat)):
        pos = int(k * beat * SR)
        n = int(0.18 * SR)
        tt = np.arange(n) / SR
        env = np.exp(-14 * tt)
        pulse[pos : pos + n] += 0.10 * env * np.sin(2 * math.pi * 60 * tt)
    mix += pulse
    mix = add_reverb(mix)
    mix = np.tanh(mix * 1.1)
    peak = np.max(np.abs(mix)) or 1.0
    mix = mix / peak * 0.92
    stereo = np.stack([mix, np.roll(mix, 220) * 0.98], axis=1)
    path = OUT / f"{name}.wav"
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((stereo * 32767).astype("<i2").tobytes())
    mp3 = OUT / f"{name}.mp3"
    subprocess.run(
        [str(FFMPEG), "-y", "-v", "error", "-i", str(path), "-codec:a", "libmp3lame", "-b:a", "192k", str(mp3)],
        check=True,
    )
    path.unlink()
    return mp3, seconds


def make_cover(name, c1, c2, c3):
    size = 512
    img = Image.new("RGB", (size, size), c1)
    px = img.load()
    for y in range(size):
        for x in range(size):
            u, v = x / size, y / size
            r = int(c1[0] + (c2[0] - c1[0]) * v + 28 * math.sin(u * 9 + v * 4))
            g = int(c1[1] + (c2[1] - c1[1]) * v + 22 * math.sin(u * 7 - v * 5))
            b = int(c1[2] + (c2[2] - c1[2]) * v + 18 * math.cos(u * 6 + v * 8))
            if (u - 0.5) ** 2 + (v - 0.45) ** 2 < 0.02:
                r, g, b = c3
            px[x, y] = (max(0, min(255, r)), max(0, min(255, g)), max(0, min(255, b)))
    img = img.filter(ImageFilter.GaussianBlur(0.6))
    d = ImageDraw.Draw(img, "RGBA")
    d.rectangle([0, size - 84, size, size], fill=(0, 0, 0, 90))
    for i in range(9):
        d.line([(0, size - 40 - i * 5), (size, size - 60 - i * 5)], fill=(255, 255, 255, 26), width=1)
    out = COVERS / f"{name}.jpg"
    img.save(out, quality=88)
    return out


def lrc(lines):
    return "\n".join(f"[{int(t // 60):02d}:{t % 60:05.2f}]{text}" for t, text in lines)


TRACKS = [
    dict(
        id="night-voyage",
        title="Night Voyage",
        artist="DaZiDian",
        album="Signal Drift",
        name="night-voyage",
        chords=[[220, 261.63, 329.63], [196, 246.94, 293.66], [174.61, 220, 261.63], [196, 246.94, 329.63]],
        melody=[(440, 1.2, 0.18), (523.25, 0.9, 0.15), (659.25, 1.4, 0.14), (587.33, 0.8, 0.13), (493.88, 1.1, 0.15)],
        cover=((18, 34, 48), (78, 133, 143), (216, 185, 106)),
        lyrics=[
            (0.0, "Night Voyage — DaZiDian"),
            (6.0, "我把硬盘里的旧照片归档"),
            (12.5, "把系统变轻，把夜晚留给风"),
            (19.0, "在信号消失之前"),
            (25.5, "再向未知发一次请求"),
            (32.0, "灯塔亮着，像没有关掉的窗口"),
            (38.5, "海浪把噪声推回岸边"),
            (45.0, "我们都在夜里赶路"),
            (51.5, "把名字写进下一段日志"),
            (58.0, "晚安，明天见"),
        ],
    ),
    dict(
        id="last-campfire",
        title="The Last Campfire",
        artist="DaZiDian",
        album="Signal Drift",
        name="last-campfire",
        chords=[[146.83, 185.0, 220], [164.81, 196, 246.94], [130.81, 164.81, 196], [146.83, 185, 233.08]],
        melody=[(293.66, 1.5, 0.2), (369.99, 1.0, 0.16), (440, 1.3, 0.14), (329.63, 1.1, 0.15)],
        cover=((40, 26, 20), (150, 84, 48), (227, 181, 107)),
        lyrics=[
            (0.0, "The Last Campfire — DaZiDian"),
            (7.0, "火堆小下去的时候，星星才看得清"),
            (14.0, "背包里还剩半块面包和一颗糖"),
            (21.0, "地图上没有这条路"),
            (28.0, "但我们还是走完了"),
            (35.0, "把木头添上，再坐一会儿"),
            (42.0, "听见风从很远的地方来"),
            (49.0, "等天亮，就回家"),
            (56.0, "等天亮，就回家"),
        ],
    ),
    dict(
        id="signal-drift",
        title="Signal Drift",
        artist="DaZiDian",
        album="Signal Drift",
        name="signal-drift",
        chords=[[174.61, 220, 261.63], [155.56, 196, 233.08], [130.81, 164.81, 196], [146.83, 185, 220]],
        melody=[(349.23, 0.8, 0.16), (440, 0.6, 0.14), (523.25, 0.7, 0.13), (392, 0.9, 0.14), (329.63, 0.6, 0.12)],
        cover=((24, 24, 36), (86, 74, 128), (240, 210, 138)),
        lyrics=[
            (0.0, "Signal Drift — DaZiDian"),
            (8.0, "频率在漂移，像退潮的线"),
            (16.0, "我在噪声里找你的名字"),
            (24.0, "数据包穿过海底的光缆"),
            (32.0, "落在凌晨三点的屏幕上"),
            (40.0, "如果收到，请回一个字"),
            (48.0, "哪怕只是「在」"),
            (56.0, "哪怕只是「在」"),
        ],
    ),
]


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    COVERS.mkdir(parents=True, exist_ok=True)
    songs = []
    for i, t in enumerate(TRACKS):
        mp3, seconds = render_track(t["name"], t["chords"], t["melody"], bpm=82 + i * 6, seconds=64)
        cover = make_cover(t["name"], *t["cover"])
        songs.append(
            {
                "id": t["id"],
                "title": t["title"],
                "artist": t["artist"],
                "album": t["album"],
                "src": f"/assets/music/{mp3.name}",
                "cover": f"/assets/music/covers/{cover.name}",
                "lyrics": lrc(t["lyrics"]),
                "duration": round(seconds, 2),
                "order": i,
                "created_at": "2026-11-24T00:00:00+08:00",
            }
        )
        print("built", mp3.name, mp3.stat().st_size // 1024, "KB")
    DATA.parent.mkdir(parents=True, exist_ok=True)
    DATA.write_text(json.dumps({"songs": songs}, ensure_ascii=False, indent=2), encoding="utf-8")
    print("wrote", DATA)


if __name__ == "__main__":
    main()
