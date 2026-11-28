"""Gộp kết quả vẽ tay từ ảnh (D:\\tmp\\lo\\traced_*.json) vào src/assets/songkhoai-lo.json (lots[k].traced, note, evidence).

Mỗi file: { "tie": {...}, "lots": { "<mã lô>": { "traced": [...], "note": "..." } } }.
Kiểm trước khi gộp: kiểu đối tượng hợp lệ, vòng khép kín, mọi đỉnh trong ranh lô (sai số 1e-6 độ ≈ 0,1 m).
Lô không phải 'built' trong bảng thì bỏ qua (không tự đổi trạng thái).
Dùng: python -X utf8 scripts/merge_traced.py D:/tmp/lo/traced_dong.json [...]
"""
import json
import pathlib
import sys

from shapely.geometry import Point, shape

ROOT = pathlib.Path(__file__).resolve().parents[1]
LO = ROOT / "src/assets/songkhoai-lo.json"
SITES = json.loads((ROOT / "src/assets/songkhoai-sites.json").read_text(encoding="utf-8"))
LOTS = {f["properties"]["kyhieu"]: shape(f["geometry"]).buffer(1e-6) for f in SITES["lots"]["features"]}
TYPES = {"building", "tank_round", "tank_rect", "parking_roof", "yard", "paved", "lawn", "trees", "water", "fence"}


def check(key, objs):
    errs = []
    g = LOTS.get(key)
    if g is None:
        return [f"mã lô lạ {key}"]
    for i, o in enumerate(objs):
        if o.get("type") not in TYPES:
            errs.append(f"#{i} kiểu lạ {o.get('type')}")
        if "ring" in o:
            r = o["ring"]
            if len(r) < 4 or r[0] != r[-1]:
                errs.append(f"#{i} vòng không khép")
            elif not all(g.contains(Point(p)) for p in r):
                errs.append(f"#{i} ra ngoài lô ({o.get('name')})")
        elif "c" in o:
            if not g.contains(Point(o["c"])):
                errs.append(f"#{i} tâm ngoài lô ({o.get('name')})")
        else:
            errs.append(f"#{i} thiếu ring/c")
    return errs


def main(paths):
    doc = json.loads(LO.read_text(encoding="utf-8"))
    for path in paths:
        src = json.loads(pathlib.Path(path).read_text(encoding="utf-8"))
        for key, v in src.get("lots", {}).items():
            row = doc["lots"].get(key)
            if not row or row.get("state") != "built":
                print(f"bỏ {key}: không phải lô đã xây trong bảng"); continue
            errs = check(key, v["traced"])
            if errs:
                print(f"bỏ {key}: {errs[:3]}"); continue
            row["traced"] = v["traced"]
            srcs = sorted({o.get("source", "") for o in v["traced"] if o.get("source")})
            row["evidence"] = sorted(set(row.get("evidence", [])) | {f"traced:{s}" for s in srcs})
            if v.get("note"):
                row["tracedNote"] = v["note"]
            print(f"gộp {key}: {len(v['traced'])} đối tượng, nguồn {srcs}")
    LO.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main(sys.argv[1:] or sys.exit(__doc__))
