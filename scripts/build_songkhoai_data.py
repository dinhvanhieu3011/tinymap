"""Sinh dữ liệu twin KCN Sông Khoai (chỉ đọc DB và WFS).

  src/assets/songkhoai-sites.json   lô (WFS), ranh giới, tim đường, đường sắt, danh sách cổng/camera/bãi xe/khói rỗng
  src/assets/songkhoai-hatang.json  hạ tầng theo định dạng phuha-hatang.json (lines, points, ngam)

Ánh xạ bảng -> loại hạ tầng: docs/twin-songkhoai-hatang-attrs.md.
Mật khẩu: biến môi trường SK_DB_PASSWORD, không ghi ra file.
Chạy (từ gốc repo): SK_DB_PASSWORD=... python -X utf8 scripts/build_songkhoai_data.py
"""
import json
import os
import pathlib
import re
import sys
import urllib.parse
import urllib.request

import psycopg2
from psycopg2 import sql

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from songkhoai_keys import WATER, assign_keys  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT_SITES = ROOT / "src/assets/songkhoai-sites.json"
OUT_HT = ROOT / "src/assets/songkhoai-hatang.json"
WFS = "https://geo3.cgis.asia/geoserver/wfs"
LOT_LAYER = "kcnsongkhoai:qhpk_kcn_amata_qhchucnangsudungdat_a"
BOUNDARY_TABLE = "qhpk_kcn_amata_ranhgioiquyhoach_a"  # 3 bảng ranh giới trùng nhau (lệch < 1 m)
ROADS_TABLE = "qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongbo_l"
RAILS_TABLE = "qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongsat_l"
WATER_TABLE = "qhpk_cbkt_matnuoc_84"  # lớp mặt nước riêng (sông suối, hồ), cắt theo ranh giới khu
PREC = 5

# (bảng, t, điều kiện SQL hằng hoặc None). Điều kiện ghép thẳng vào SQL: chỉ chuỗi viết tay ở đây.
HT_MAP = [
    ("qhpk_capnuoc_mangluoicapnuoc_84", "capnuoc", None),
    ("qhpk_cbkt_mangluoithoatnuocmua_84", "mua", "phanloai in ('Cống TNM', 'Cống hộp nối kênh')"),
    ("qhpk_tnt_mangluoithoatnuocthai_84", "thai", None),
    ("qhpk_kcn_amata_qhmangluoiphanphoidien_l", "dien",
     "phanloai like '%xây mới%' and phanloai not like '%đi nổi%' and phanloai not like '%0.4%'"),
    ("qhpk_kcn_amata_qhmangluoiphanphoidien_l", "dienkhong", "phanloai like '%đi nổi%'"),
    ("qhpk_kcn_amata_qhmangluoichieusang_l", "chieusang", "phanloai = 'Tuyến cáp chiếu sáng'"),
    ("qhpk_ttll_mangluoicapthongtin_84", "thongtin", None),
    ("qhpk_kcnsongkhoai_qhgt_boviadaiphancach_l", "bovia", None),
    ("qhpk_kcn_amata_qhcongtrinhcapdien_p", "tba", "phanloai like 'Trạm biến áp%'"),
    ("qhpk_kcn_amata_qhcongtrinhcapdien_p", "rmu", "phanloai = 'Trạm cắt xây mới'"),
    ("qhpk_tnt_congtrinhtntvavsmt_84", "xlnt", "phanloai = 'Trạm xử lý nước thải'"),
    ("qhpk_tnt_congtrinhtntvavsmt_84", "trambom", "phanloai = 'Trạm bơm chuyển bậc'"),
    ("qhpk_tnt_congtrinhtntvavsmt_84", "ga", "phanloai = 'Hố ga thoát nước thải'"),
    ("qhpk_capnuoc_congtrinhcapnuocpccc_84", "cuuhoa", "phanloai = 'Trụ cứu hỏa dự kiến'"),
    ("qhpk_capnuoc_congtrinhcapnuocpccc_84", "bechua", "phanloai = 'Trạm xử lý nước cấp'"),
    ("qhpk_ttll_congtrinhthongtin_84", "anten", "phanloai = 'Trạm BTS'"),
]
LABEL_COLS = ["tendoituon", "phanloai"]                             # p: cột đầu tiên khác rỗng
DIAM_COLS = ["duongkinh", "thongtin", "tendoituon", "phanloai", "ghichu"]  # d: tìm D110 / DN500
DIAM_RE = re.compile(r"\bDN?(\d{2,4})\b")


def r(x):
    return round(float(x), PREC)


def pts(coords):
    return [[r(x), r(y)] for x, y, *_ in coords]


def round_geom(g):
    t, c = g["type"], g["coordinates"]
    if t == "Point":
        return {"type": t, "coordinates": [r(c[0]), r(c[1])]}
    if t == "LineString":
        return {"type": t, "coordinates": pts(c)}
    if t == "MultiLineString" or t == "Polygon":
        return {"type": t, "coordinates": [pts(p) for p in c]}
    if t == "MultiPolygon":
        return {"type": t, "coordinates": [[pts(rg) for rg in p] for p in c]}
    raise ValueError(f"Kiểu hình học chưa hỗ trợ: {t}")


def wfs_lots():
    q = urllib.parse.urlencode({"service": "WFS", "version": "1.0.0", "request": "GetFeature",
                                "typeName": LOT_LAYER, "outputFormat": "application/json"})
    with urllib.request.urlopen(f"{WFS}?{q}", timeout=120) as resp:
        return json.load(resp)["features"]


def build_lots():
    feats = wfs_lots()
    water = [f for f in feats if f["properties"].get("phanloai") in WATER]
    lots = [f for f in feats if f["properties"].get("phanloai") not in WATER]
    keyed = assign_keys([{**f["properties"], "_geom": f["geometry"]} for f in lots])
    out = []
    for f in keyed:
        g = round_geom(f["_geom"])
        if g["type"] == "Polygon":
            g = {"type": "MultiPolygon", "coordinates": [g["coordinates"]]}
        out.append({"type": "Feature", "geometry": g,
                    "properties": {"kyhieu": f["kyhieu"], "phanloai": f["phanloai"],
                                   "dientich": f.get("dientich"), "objectid": f["objectid"],
                                   "generated": f["generated"]}})
    return out, len(water)


def columns(cur, table):
    cur.execute("select column_name from information_schema.columns where table_schema='geogis' and table_name=%s",
                (table,))
    return {row[0] for row in cur.fetchall()}


def build_ht(cur):
    lines, points = [], []
    for table, t, where in HT_MAP:
        have = columns(cur, table)
        lab = [c for c in LABEL_COLS if c in have]
        dia = [c for c in DIAM_COLS if c in have]
        sel = sql.SQL(", ").join([sql.SQL("st_asgeojson(geom, %s)")]
                                 + [sql.Identifier(c) for c in lab + dia])
        q = sql.SQL("select {} from geogis.{}").format(sel, sql.Identifier(table))
        if where:
            q = q + sql.SQL(" where ") + sql.SQL(where.replace("%", "%%"))  # % trong LIKE, không phải placeholder
        cur.execute(q, (PREC,))
        for row in cur.fetchall():
            g = json.loads(row[0])
            vals = row[1:]
            p = next((str(v).strip() for v in vals[:len(lab)] if v and str(v).strip()), t)
            m = next((DIAM_RE.search(str(v)) for v in vals[len(lab):] if v and DIAM_RE.search(str(v))), None)
            d = int(m.group(1)) if m else None
            if g["type"] in ("LineString", "MultiLineString"):
                for part in ([g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]):
                    if len(part) >= 2:
                        e = {"t": t, "p": p, "c": pts(part)}
                        if d:
                            e["d"] = d
                        lines.append(e)
            elif g["type"] in ("Point", "MultiPoint"):
                for c in ([g["coordinates"]] if g["type"] == "Point" else g["coordinates"]):
                    points.append({"t": t, "p": p, "c": [r(c[0]), r(c[1])]})
            else:
                raise ValueError(f"{table}: hình học {g['type']} không dùng được cho hạ tầng")
    return {"lines": lines, "points": points, "ngam": []}


def build_boundary(cur):
    cur.execute(sql.SQL("select st_asgeojson(st_multi(st_union(st_buffer(geom, 0))), %s) from geogis.{}")
                .format(sql.Identifier(BOUNDARY_TABLE)), (PREC,))
    return round_geom(json.loads(cur.fetchone()[0]))


def build_lines(cur, table, cols):
    """cols: {cột DB: tên thuộc tính trong JSON}."""
    have = columns(cur, table)
    use = [c for c in cols if c in have]
    sel = sql.SQL(", ").join([sql.SQL("st_asgeojson(geom, %s)")] + [sql.Identifier(c) for c in use])
    cur.execute(sql.SQL("select {} from geogis.{}").format(sel, sql.Identifier(table)), (PREC,))
    out = []
    for row in cur.fetchall():
        props = {cols[c]: v for c, v in zip(use, row[1:]) if v is not None}
        out.append({"type": "Feature", "geometry": round_geom(json.loads(row[0])), "properties": props})
    return out


def main():
    pw = os.environ.get("SK_DB_PASSWORD")
    if not pw:
        sys.exit("Thiếu SK_DB_PASSWORD")
    lots, n_water = build_lots()
    keys = [f["properties"]["kyhieu"] for f in lots]
    if not keys:
        sys.exit("Không có lô")

    conn = psycopg2.connect(host=os.environ.get("SK_DB_HOST", "14.225.11.8"),
                            port=int(os.environ.get("SK_DB_PORT", "5432")),
                            user=os.environ.get("SK_DB_USER", "postgres"), password=pw,
                            dbname="kcnsongkhoai", connect_timeout=15)
    conn.set_client_encoding("UTF8")
    cur = conn.cursor()
    ht = build_ht(cur)
    boundary = build_boundary(cur)
    roads = build_lines(cur, ROADS_TABLE, {"tendoituon": "ten", "phanloai": "phanloai"})
    rails = build_lines(cur, RAILS_TABLE, {"tendoituon": "ten"})
    cur.execute(sql.SQL(
        "select st_asgeojson(st_multi(st_collectionextract(st_intersection(st_buffer(w.geom, 0), b.u), 3)), %s), w.phanloai "
        "from geogis.{} w, (select st_union(st_buffer(geom, 0)) u from geogis.{}) b "
        "where st_intersects(w.geom, b.u)").format(sql.Identifier(WATER_TABLE), sql.Identifier(BOUNDARY_TABLE)), (PREC,))
    water = [{"type": "Feature", "geometry": round_geom(json.loads(g)), "properties": {"phanloai": k}}
             for g, k in cur.fetchall() if g and json.loads(g)["coordinates"]]
    conn.close()

    for t in ("tba", "xlnt"):
        if not any(p["t"] == t for p in ht["points"]):
            sys.exit(f"Thiếu điểm hạ tầng t='{t}': kiểm lại HT_MAP")

    sites = {
        "title": "KCN SÔNG KHOAI · DIGITAL TWIN",
        "name": "KCN Sông Khoai",
        "boundary": boundary,
        "lots": {"type": "FeatureCollection", "features": lots},
        "roads": roads,
        "rails": rails,
        "water": water,
        "gates": [], "cameras": [], "parking": [], "smoke": [],
        "stats": {"lotFeatures": len(lots), "lotKeys": len(set(keys)), "water": n_water,
                  "generated": sum(1 for f in lots if f["properties"]["generated"]),
                  "roads": len(roads), "rails": len(rails), "waterAreas": len(water)},
    }
    OUT_SITES.write_text(json.dumps(sites, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    OUT_HT.write_text(json.dumps(ht, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    by_t = {}
    for e in ht["lines"] + ht["points"]:
        by_t[e["t"]] = by_t.get(e["t"], 0) + 1
    print(json.dumps(sites["stats"], ensure_ascii=False))
    print(f"hatang: lines={len(ht['lines'])} points={len(ht['points'])} {json.dumps(by_t, ensure_ascii=False)}")
    print(f"size: sites={OUT_SITES.stat().st_size // 1024} KB, hatang={OUT_HT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
