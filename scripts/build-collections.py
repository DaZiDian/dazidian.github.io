"""Build data/collections.json from the EXIF dump + hand-written titles.

Only province/city is kept for location; latitude/longitude from EXIF is never
written anywhere. Run: python scripts/build-collections.py
"""
import io
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXIF = os.path.join(ROOT, "exif-out.json")
LOCATIONS = os.path.join(ROOT, "data", "photo-locations.json")

REMOVE = {
    "mvimg_20250815_171242",
    "mvimg_20250815_171345",
    "mvimg_20250815_171351",
    "mvimg_20250815_171858",
}

CATS = [
    ("city", "城市", "CITY"),
    ("coast", "海岸", "COAST"),
    ("arch", "建筑", "ARCH"),
    ("daily", "日常", "DAILY"),
]

META = {
    "mvimg_20250720_185630": ("city", "红瓦与海平线", "从老城的屋顶望出去，红瓦一直铺到海平线。"),
    "mvimg_20250720_185635": ("city", "老城的屋顶", "傍晚的风把云推得很低，屋顶还留着白天的余温。"),
    "mvimg_20250720_185703": ("city", "云压红瓦", "天空压下来，红瓦反而更亮了一点。"),
    "mvimg_20250810_190108": ("city", "暮色巷口", "路灯亮起之前，巷子先暗了下来。"),
    "mvimg_20250815_090544": ("city", "晨间的路口", "早高峰的出租车，和还没睡醒的街。"),
    "mvimg_20250815_154229": ("city", "去海边的路", "沿着这条路一直走，就能闻到海。"),
    "mvimg_20250815_154332": ("city", "五月的风", "广场中央那阵不会停的风。"),
    "mvimg_20250815_155131": ("city", "广场上的人潮", "暑假的下午，人群比楼还密。"),
    "mvimg_20250815_184111": ("city", "中山路的傍晚", "招牌一个接一个亮起来。"),
    "mvimg_20250815_205232": ("city", "夜行", "车窗外的霓虹被拉成一条线。"),
    "mvimg_20251109_175835": ("city", "散场之后", "街空了，灯还亮着。"),
    "mvimg_20250815_090008": ("coast", "防波堤的早晨", "海面很平，栏杆把城市挡在身后。"),
    "mvimg_20250815_165421": ("coast", "第一海水浴场", "遮阳伞、沙滩和挤在一起的人。"),
    "mvimg_20250815_171242": ("coast", "浪", "浪一层一层推上来，把脚印抹掉。"),
    "mvimg_20250815_171345": ("coast", "下海的人", "海水比想象中凉。"),
    "mvimg_20250815_171351": ("coast", "仰泳", "只露出一个头，和远处的浮标。"),
    "mvimg_20250815_171858": ("coast", "退潮前", "风大了，海面开始起皱。"),
    "mvimg_20250816_111356": ("coast", "海与城", "栏杆外是海，栏杆内是城市。"),
    "mvimg_20250831_150430": ("coast", "礁石", "退潮后露出来的黑色礁石。"),
    "mvimg_20250831_150435": ("coast", "远处的船", "一条小船停在海天交界的地方。"),
    "mvimg_20250831_151858": ("coast", "滩涂", "海水退到很远，留下湿润的滩涂。"),
    "mvimg_20250815_164030": ("arch", "青岛站", "红顶的钟楼，出站就能看见。"),
    "mvimg_20250815_171132": ("arch", "回澜阁", "栈桥尽头的小楼，海雾里也认得出。"),
    "mvimg_20251213_115446": ("arch", "午后的楼", "阳光落在楼面上，一格一格的窗。"),
    "mvimg_20250815_192140": ("daily", "晚饭", "两碗面，一杯饮料，逛累了的一天。"),
    "mvimg_20251214_112311": ("daily", "雪后", "树枝上还挂着没化的雪。"),
    "mvimg_20251214_112313": ("daily", "冬天的街", "雪把路边的颜色都盖住了。"),
}


def date_of(taken):
    # "2025:08:15 15:42:29" -> "2025.08.15"
    d = taken.split(" ")[0].replace(":", ".")
    return d


def main():
    rows = json.load(io.open(EXIF, encoding="utf-8"))
    locs = json.load(io.open(LOCATIONS, encoding="utf-8")) if os.path.exists(LOCATIONS) else {}
    cats = {cid: {"id": cid, "name": name, "en": en, "photos": []} for cid, name, en in CATS}
    for row in rows:
        base = os.path.splitext(os.path.basename(row["out"]))[0].lower()
        if base in REMOVE:
            continue
        if base not in META:
            raise SystemExit("missing meta for " + base)
        cid, title, note = META[base]
        taken = row.get("taken") or ""
        photo = {
            "id": "p-" + base,
            "src": "/assets/collections/" + base + ".jpg",
            "title": title,
            "date": date_of(taken),
            "category": cid,
            "label": "",
            "note": note,
            "meta": {
                "camera": row.get("camera") or "",
                "aperture": row.get("aperture") or "",
                "shutter": row.get("shutter") or "",
                "iso": row.get("iso") or "",
                "focal": row.get("focal") or "",
                "location": (locs.get(base, {}).get("province", "山东") + " · " + locs.get(base, {}).get("city", "青岛")),
                "takenAt": taken.replace(":", "-", 2).replace(" ", " "),
            },
        }
        cats[cid]["photos"].append(photo)

    for cid, _, en in CATS:
        for i, photo in enumerate(cats[cid]["photos"], start=1):
            photo["label"] = "%02d / %s" % (i, en)

    doc = {"categories": [cats[cid] for cid, _, _ in CATS]}
    out = os.path.join(ROOT, "data", "collections.json")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    io.open(out, "w", encoding="utf-8", newline="\n").write(
        json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
    )
    fallback = os.path.join(ROOT, "apps", "web", "src", "mock", "collections.json")
    io.open(fallback, "w", encoding="utf-8", newline="\n").write(
        json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
    )
    total = sum(len(c["photos"]) for c in doc["categories"])
    print("collections:", ", ".join("%s=%d" % (c["name"], len(c["photos"])) for c in doc["categories"]), "total", total)


if __name__ == "__main__":
    main()


