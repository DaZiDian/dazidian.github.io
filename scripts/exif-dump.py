"""Dump EXIF for a folder of photos and write web-sized copies.

Usage:
    python scripts/exif-dump.py <folder> <out-dir> [--max 2400] [--quality 82]

Prints a JSON array on stdout. Coordinates are returned only so the caller can
resolve them to a province/city; they are never persisted by the importer.
"""
import json
import os
import sys
from fractions import Fraction

from PIL import Image, ExifTags

MAX = 2400
QUALITY = 82
EXTS = {".jpg", ".jpeg", ".png", ".webp"}


def rational(value):
    try:
        if isinstance(value, tuple) and len(value) == 2:
            return float(value[0]) / float(value[1] or 1)
        return float(value)
    except Exception:
        return None


def dms_to_deg(dms, ref):
    try:
        d, m, s = (rational(x) for x in dms)
        deg = d + m / 60 + s / 3600
        if ref in ("S", "W"):
            deg = -deg
        return deg
    except Exception:
        return None


def slug(name):
    keep = []
    for ch in name.lower():
        keep.append(ch if ch.isalnum() or ch in "-_" else "-")
    return "".join(keep).strip("-") or "photo"


def main():
    folder = sys.argv[1]
    out_dir = sys.argv[2]
    max_px = MAX
    quality = QUALITY
    args = sys.argv[3:]
    for i, arg in enumerate(args):
        if arg == "--max" and i + 1 < len(args):
            max_px = int(args[i + 1])
        if arg == "--quality" and i + 1 < len(args):
            quality = int(args[i + 1])

    os.makedirs(out_dir, exist_ok=True)
    rows = []
    for root, _dirs, files in os.walk(folder):
        for filename in sorted(files):
            ext = os.path.splitext(filename)[1].lower()
            if ext not in EXTS:
                continue
            src = os.path.join(root, filename)
            try:
                with Image.open(src) as im:
                    exif = im.getexif()
                    tags = {ExifTags.TAGS.get(k, k): v for k, v in exif.items()}
                    try:
                        ifd = exif.get_ifd(ExifTags.IFD.Exif) or {}
                        tags.update({ExifTags.TAGS.get(k, k): v for k, v in ifd.items()})
                    except Exception:
                        pass
                    try:
                        gps_ifd = exif.get_ifd(ExifTags.IFD.GPSInfo) or {}
                    except Exception:
                        gps_ifd = {}

                    make = str(tags.get("Make", "") or "").strip()
                    model = str(tags.get("Model", "") or "").strip()
                    lens = str(tags.get("LensModel", "") or "").strip()
                    fnum = rational(tags.get("FNumber"))
                    exposure = rational(tags.get("ExposureTime"))
                    iso = tags.get("ISOSpeedRatings") or tags.get("PhotographicSensitivity")
                    focal = rational(tags.get("FocalLength"))
                    taken = str(tags.get("DateTimeOriginal", "") or "").strip()

                    lat = lng = None
                    try:
                        lat = dms_to_deg(gps_ifd.get("GPSLatitude", ()), gps_ifd.get("GPSLatitudeRef", "N"))
                        lng = dms_to_deg(gps_ifd.get("GPSLongitude", ()), gps_ifd.get("GPSLongitudeRef", "E"))
                    except Exception:
                        lat = lng = None

                    base = os.path.splitext(filename)[0]
                    out_name = f"{slug(base)}.jpg"
                    out_path = os.path.join(out_dir, out_name)
                    work = im.convert("RGB")
                    work.thumbnail((max_px, max_px))
                    work.save(out_path, "JPEG", quality=quality, optimize=True)

                    rows.append({
                        "file": src,
                        "out": out_path,
                        "width": im.width,
                        "height": im.height,
                        "make": make,
                        "model": model,
                        "camera": " ".join(x for x in (make, model) if x).strip(),
                        "lens": lens,
                        "aperture": f"f/{fnum:g}" if fnum else "",
                        "shutter": (f"1/{round(1 / exposure)}s" if exposure and exposure < 1 else (f"{exposure:g}s" if exposure else "")),
                        "iso": f"ISO {iso}" if iso else "",
                        "focal": f"{round(focal)}mm" if focal else "",
                        "taken": taken,
                        "lat": lat,
                        "lng": lng,
                    })
            except Exception as err:  # noqa: BLE001 - keep the batch going
                rows.append({"file": src, "error": str(err)})

    json.dump(rows, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
