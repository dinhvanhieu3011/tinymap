#!/usr/bin/env python3
"""Sinh src/assets/songkhoai-twin.json từ DB kcnsongkhoai:
cms.map (id MAP_ID), cms.map_setting (MAP + LAYER), cms.base_map, cms.layer_category, cms.layer
và geogis (geometry_columns + số dòng từng bảng).

Chỉ đọc. Mật khẩu lấy từ biến môi trường SK_DB_PASSWORD, không ghi ra file.
Chạy:  SK_DB_PASSWORD=... python -X utf8 scripts/build_songkhoai_config.py
"""
import json
import os
import pathlib
import sys

import psycopg2
from psycopg2 import sql

MAP_ID = 61
OUT = pathlib.Path(__file__).resolve().parents[1] / "src" / "assets" / "songkhoai-twin.json"
WMS = {
    "url": "https://geo3.cgis.asia/geoserver/wms",
    "workspace": "kcnsongkhoai",
    "format": "image/png",
}

KIND = {
    "POINT": "point", "MULTIPOINT": "point",
    "LINESTRING": "line", "MULTILINESTRING": "line",
    "POLYGON": "polygon", "MULTIPOLYGON": "polygon",
}


def clean_label(label, fallback):
    # cms.layer_category.folder_label có nhãn chuỗi 'null' và khoảng trắng thừa
    if label is None or label.strip() in ("", "null"):
        return fallback.strip()
    return label.strip()


def main():
    pw = os.environ.get("SK_DB_PASSWORD")
    if not pw:
        sys.exit("Thiếu biến môi trường SK_DB_PASSWORD")
    conn = psycopg2.connect(
        host=os.environ.get("SK_DB_HOST", "14.225.11.8"),
        port=int(os.environ.get("SK_DB_PORT", "5432")),
        user=os.environ.get("SK_DB_USER", "postgres"),
        password=pw,
        dbname="kcnsongkhoai",
        connect_timeout=15,
    )
    cur = conn.cursor()

    def q(sql_text, params=None):
        cur.execute(sql_text, params)
        return cur.fetchall()

    # ---- map
    rows = q("select id, name, zoom, minzoom, maxzoom, projection, extent, center "
             "from cms.map where id=%s", (MAP_ID,))
    if not rows:
        sys.exit(f"Không có cms.map id={MAP_ID}")
    mid, mname, zoom, minz, maxz, proj, extent, center = rows[0]
    plan = {
        "mapId": mid,
        "name": mname.strip(),
        "projection": proj,
        "zoom": zoom,
        "minZoom": minz,
        "maxZoom": maxz,
        "center": [float(x) for x in center.split(",")],
        "extent": [float(x) for x in extent.split(",")],
    }

    # ---- map_setting: MAP (nền) và LAYER (lớp dữ liệu)
    settings = dict(q("select type_map, id from cms.map_setting where map_id=%s", (MAP_ID,)))
    base_ms = settings.get("MAP")
    layer_ms = settings.get("LAYER")
    if base_ms is None or layer_ms is None:
        sys.exit(f"Thiếu map_setting MAP/LAYER cho map {MAP_ID}: {settings}")

    # ---- base maps
    basemaps = []
    for bid, bname, url, view_default, ordinal, bms_type, bms_status in q(
        "select bm.id, bm.name, bm.url, bm.view_default, bm.ordinal, "
        "       bms.layer_type, bms.status "
        "from cms.base_map bm join cms.base_map_setting bms on bms.id = bm.base_map_setting_id "
        "where bm.map_setting_id=%s order by bm.ordinal, bm.id", (base_ms,)):
        basemaps.append({
            "id": bid,
            "name": bname.strip(),
            "type": bms_type,
            "url": None if bms_type == "NONE" else url,
            "default": bool(view_default),
            "enabled": bool(bms_status),
        })

    # ---- nhóm lớp
    cats = q("select id, folder_name, folder_label, level from cms.layer_category "
             "where map_setting_id=%s order by level, id", (layer_ms,))
    groups = {}
    for cid, fname, flabel, level in cats:
        groups[cid] = {"id": cid, "label": clean_label(flabel, fname), "level": level, "layers": []}

    # ---- lớp
    layer_rows = q(
        'select l.id, l.name, l."table", l.layer_category_id, l.z_index, l.min_zoom, l.max_zoom, '
        '       l.is_check, l.layer_type '
        "from cms.layer l join cms.layer_category lc on lc.id = l.layer_category_id "
        "where lc.map_setting_id=%s order by lc.level, l.z_index, l.id", (layer_ms,))

    # ---- geogis: kiểu hình học + số dòng
    geom = {r[0]: (r[1], r[2]) for r in q(
        "select f_table_name, type, srid from geometry_columns where f_table_schema='geogis'")}

    layers = []
    missing_all_schemas = []
    for lid, lname, table, cat_id, z, minz_l, maxz_l, is_check, ltype in layer_rows:
        table = (table or "").strip()
        in_geogis = table in geom
        entry = {
            "id": lid,
            "name": lname.strip(),
            "group": cat_id,
            "source": f"geogis.{table}",
            "wms": {**WMS, "layer": f"{WMS['workspace']}:{table}"},
            "sourceType": ltype,
            "zIndex": z,
            "minZoom": minz_l,
            "maxZoom": maxz_l,
            "defaultOn": bool(is_check) and in_geogis,
            "missing": not in_geogis,
        }
        if in_geogis:
            gtype, srid = geom[table]
            cur.execute(sql.SQL("select count(*) from geogis.{}").format(sql.Identifier(table)))
            entry["kind"] = KIND.get(gtype, gtype.lower())
            entry["geomType"] = gtype
            entry["srid"] = srid
            entry["features"] = cur.fetchone()[0]
        else:
            entry["kind"] = None
            entry["features"] = None
            found = q("select table_schema from information_schema.tables where table_name=%s", (table,))
            if not found:
                missing_all_schemas.append(table)
            else:
                entry["foundIn"] = [r[0] for r in found]
        layers.append(entry)
        if cat_id in groups:
            groups[cat_id]["layers"].append(lid)

    conn.close()

    empty_groups = [g["label"] for g in groups.values() if not g["layers"]]
    out_groups = [g for g in groups.values() if g["layers"]]

    doc = {
        "plan": plan,
        "basemaps": basemaps,
        "groups": out_groups,
        "layers": layers,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    present = sum(1 for l in layers if not l["missing"])
    print(f"Ghi {OUT}")
    print(f"  lớp: {len(layers)} (có bảng {present}, thiếu {len(layers) - present})")
    print(f"  nhóm: {len(out_groups)} (bỏ trống: {empty_groups})")
    print(f"  nền: {[b['name'] for b in basemaps]}")
    print(f"  bảng thiếu trong mọi schema: {missing_all_schemas}")


if __name__ == "__main__":
    main()
