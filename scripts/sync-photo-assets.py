"""Regenerate collection assets without the Xiaomi/Leica watermark.

The camera stamps date + GPS coordinates into a white strip at the bottom of
every export. We crop that strip off (and never write coordinates anywhere),
then resolve province/city from the EXIF GPS via scripts/geocode-cn.mjs.

Run: python scripts/sync-photo-assets.py
"""
import glob
import json
import os
import subprocess
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = r"E:\ZiDianBlog\素材"
OUT = os.path.join(ROOT, "apps", "web", "public", "assets", "collections")
MAX_W = 1600
QUALITY = 88

REMOVE = {
    # people bathing / shirtless swimmers in the sea — kept out on purpose
    "mvimg_20250815_171242",
    "mvimg_20250815_171345",
    "mvimg_20250815_171351",
    "mvimg_20250815_171858",
}


def watermark_top(im):
    """Return the y where the white watermark strip starts (or im.height)."""
    gray = im.convert("L")
    w, h = gray.size
    px = gray.load()
    step = max(1, w // 120)
    for y in range(h - 1, int(h * 0.80), -1):
        total = 0
        n = 0
        for x in range(0, w, step):
            total += px[x, y]
            n += 1
        if total / n < 205:  # first non-white row from the bottom
            return y + 1
    return h


def dms(v):
    if not v:
        return None
    d, m, s = [float(x) for x in v]
    return d + m / 60 + s / 3600


def geocode(lat, lng):
    try:
        p = subprocess.run(
            ["node", os.path.join(ROOT, "scripts", "geocode-cn.mjs"), str(lat), str(lng)],
            capture_output=True, text=True, encoding="utf-8", timeout=60,
        )
        out = p.stdout.strip()
        return json.loads(out) if out else None
    except Exception:
        return None


def main():
    os.makedirs(OUT, exist_ok=True)
    locations = {}
    kept = 0
    for path in sorted(glob.glob(os.path.join(SRC, "*.jpg"))):
        base = os.path.splitext(os.path.basename(path))[0]
        key = base.lower()
        if key in REMOVE:
            print("skip (sensitive):", base)
            continue
        im = Image.open(path)
        im = im.convert("RGB")
        top = watermark_top(im)
        if top < im.height:
            im = im.crop((0, 0, im.width, top))
        if im.width > MAX_W:
            im = im.resize((MAX_W, round(im.height * MAX_W / im.width)), Image.LANCZOS)
        im.save(os.path.join(OUT, key + ".jpg"), "JPEG", quality=QUALITY, optimize=True)

        ex = Image.open(path).getexif()
        g = ex.get_ifd(0x8825)
        lat = dms(g.get(2))
        lng = dms(g.get(4))
        if lat is not None and g.get(1) == "S":
            lat = -lat
        if lng is not None and g.get(3) == "W":
            lng = -lng
        loc = geocode(lat, lng) if (lat is not None and lng is not None) else None
        if not loc:
            loc = {"province": "山东", "city": "青岛"}
        locations[key] = {"province": loc.get("province") or "", "city": loc.get("city") or ""}
        kept += 1
        print("%-32s %s · %s" % (key, locations[key]["province"], locations[key]["city"]))

    with open(os.path.join(ROOT, "data", "photo-locations.json"), "w", encoding="utf-8") as f:
        json.dump(locations, f, ensure_ascii=False, indent=2)
    print("assets:", kept, "->", OUT)


if __name__ == "__main__":
    main()
