"""Crop the Xiaomi/Leica watermark bar (white or dark variant) from collection photos."""
import glob
import os
from PIL import Image

SRC = r"E:\ZiDianBlog\素材"
DST = r"E:\ZiDianBlog\v2.0.0\apps\web\public\assets\collections"
REMOVE = {
    "mvimg_20250815_171242",
    "mvimg_20250815_171345",
    "mvimg_20250815_171351",
    "mvimg_20250815_171858",
}


def bar_top(im: Image.Image) -> int:
    """Find the top edge of the uniform watermark bar at the bottom."""
    w, h = im.size
    gray = im.convert("L").resize((160, max(1, round(h * 160 / w))), Image.BILINEAR)
    pw, ph = gray.size
    px = gray.load()
    rows = []
    for y in range(ph):
        vals = [px[x, y] for x in range(pw)]
        rows.append(sum(vals) / pw)

    med, dev = [], []
    for y in range(ph):
        vals = [px[x, y] for x in range(pw)]
        sv = sorted(vals)
        med.append(sv[len(sv) // 2])
        mean = sum(vals) / pw
        dev.append((sum((v - mean) ** 2 for v in vals) / pw) ** 0.5)

    def flat(y: int) -> bool:
        return med[y] > 235 or (med[y] < 25 and dev[y] < 8)

    if not flat(ph - 1):
        return h
    y = ph - 1
    streak = 0
    while y > 1:
        if flat(y - 1):
            y -= 1
            streak = 0
        elif streak < 12:
            y -= 1
            streak += 1
        else:
            break
    if ph - y < ph * 0.05:
        return h
    # bar must be at least 2% of the height, otherwise it is a dark scene
    if y > ph * 0.98:
        return h
    y = max(0, y - int(ph * 0.025))
    return int(y * h / ph)


def main() -> None:
    os.makedirs(DST, exist_ok=True)
    done, skipped = 0, []
    for path in sorted(glob.glob(os.path.join(SRC, "*.jpg"))):
        base = os.path.splitext(os.path.basename(path))[0].lower()
        if base in REMOVE:
            continue
        im = Image.open(path)
        top = bar_top(im)
        if top >= im.size[1] - 16:
            skipped.append(base)
            continue
        im = im.crop((0, 0, im.size[0], top))
        if im.size[0] > 1600:
            im = im.resize((1600, round(im.size[1] * 1600 / im.size[0])), Image.LANCZOS)
        im.convert("RGB").save(os.path.join(DST, base + ".jpg"), quality=88, optimize=True)
        done += 1
    print("processed", done, "skipped", skipped)


if __name__ == "__main__":
    main()







