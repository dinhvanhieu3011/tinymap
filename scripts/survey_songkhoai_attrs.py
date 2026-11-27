"""Khảo sát thuộc tính các bảng hạ tầng KCN Sông Khoai (chỉ đọc).
Mật khẩu: biến môi trường SK_DB_PASSWORD. Không ghi mật khẩu ra file.
Chạy: SK_DB_PASSWORD=... python -X utf8 scripts/survey_songkhoai_attrs.py > docs/twin-songkhoai-hatang-attrs.md
"""
import json
import os
import pathlib
import sys

import psycopg2
from psycopg2 import sql

ROOT = pathlib.Path(__file__).resolve().parents[1]
CFG = json.loads((ROOT / "src/assets/songkhoai-twin.json").read_text(encoding="utf-8"))
SKIP_GROUPS = {621, 623, 626, 632}  # ranh giới, sử dụng đất, kiến trúc cảnh quan; 632 = hiện trạng, trùng với quy hoạch
SKIP_COLS = {"geom", "geometry", "created_by", "created_date", "modified_by", "modified_date",
             "planning_id", "gallery", "documents"}


def main():
    pw = os.environ.get("SK_DB_PASSWORD")
    if not pw:
        sys.exit("Thiếu SK_DB_PASSWORD")
    conn = psycopg2.connect(host="14.225.11.8", port=5432, user="postgres", password=pw,
                            dbname="kcnsongkhoai", connect_timeout=15)
    cur = conn.cursor()
    print("| Bảng | Cột | Kiểu | Số giá trị khác nhau | Mẫu (tối đa 6) | Khác null |")
    print("|---|---|---|---|---|---|")
    for l in CFG["layers"]:
        if l["missing"] or l["group"] in SKIP_GROUPS:
            continue
        table = l["source"].split(".", 1)[1]
        cur.execute("select column_name, data_type from information_schema.columns "
                    "where table_schema='geogis' and table_name=%s order by ordinal_position", (table,))
        for col, dtype in cur.fetchall():
            if col in SKIP_COLS:
                continue
            q = sql.SQL("select count({c}), count(distinct {c}), "
                        "(array_agg(distinct left({c}::text, 40)) filter (where {c} is not null))[1:6] "
                        "from geogis.{t}").format(c=sql.Identifier(col), t=sql.Identifier(table))
            cur.execute(q)
            n, nd, vals = cur.fetchone()
            if not n:
                continue
            sample = "; ".join(vals or []).replace("|", "/").replace("\n", " ")
            print(f"| {table} | {col} | {dtype} | {nd} | {sample} | {n} |")
    conn.close()


if __name__ == "__main__":
    main()
