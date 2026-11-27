# Twin KCN Sông Khoai Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dựng twin KCN Sông Khoai với đầy đủ module của twin Phú Hà, dữ liệu lô và hạ tầng lấy từ CSDL `kcnsongkhoai`, số liệu vẫn giả lập.

**Architecture:** Bản sao riêng `src/twin-songkhoai/` copy từ `src/twin/`, không sửa twin Phú Hà. Dữ liệu sinh lúc build bằng Python (`scripts/build_songkhoai_data.py`) từ DB và WFS, ghi vào `src/assets/songkhoai-sites.json` và `src/assets/songkhoai-hatang.json`. `src/main.js` nhận biết quy hoạch đang nạp để chọn twin và bản ghi chỉnh tay tương ứng.

**Tech Stack:** Node 23 (`node --test`, esbuild, Playwright Chromium), Python 3.14 (`psycopg2`, `requests` hoặc `urllib`), Leaflet, Three.js. Không thêm dependency mới vào `package.json`.

**Spec:** `docs/superpowers/specs/2026-11-27-twin-songkhoai-design.md` (commit `13f6cbf`).

---

## Điều chỉnh so với spec (đã kiểm trên dữ liệu thật)

Các điểm dưới đây khác spec. Plan này theo dữ liệu thật. Cập nhật spec sau khi plan được duyệt.

1. **Tiền tố mã lô sinh thêm.** Spec ghi "Cây xanh chuyên dụng → CX". Dữ liệu cho thấy `CX` trong Sông Khoai là **cây xanh công cộng** (38 feature có `kyhieu` `CX-…`). Nếu sinh `CX-S01` cho chuyên dụng, hai nhóm cùng vào zone `CX` trong HUD. Plan dùng `CD-S01` cho chuyên dụng.
2. **Sản xuất công nghiệp không cần sinh mã.** Cả 88 feature đều đã có `kyhieu` `CN-…`. Chỉ 103 chuyên dụng, 1 công cộng và 4 hạ tầng kỹ thuật thiếu mã. Prefix `SX` trong spec không dùng.
3. **Lô thuê được** theo `isLeasable = /^(CN|DV)/` (`src/twin/sim.js:94`). `CD-`, `CX-`, `HT-`, `CC-` không cho thuê. Đúng ý đồ.
4. **Camera giả.** `cameraIds()` (`src/twin/sim.js:170-174`) trả về 12 camera `C-01..C-12` khi `sites.cameras` rỗng. Sông Khoai không có camera thật, nên bản sao phải trả về `[]`. Nếu không, HUD báo "12 camera" giả, trái với yêu cầu "Chưa có dữ liệu".
5. **Số "245 lô"** là số feature. Số lô thật là số khoá riêng sau khi gộp (`collectLots`, `src/twin/sim.js:97`). Script build in cả hai.
6. **Trạng thái WMS đang chưa commit.** Lúc lập plan, `git status` còn: `index.html` và `src/main.js` đã sửa từ trước khi bắt đầu công việc này (M ngay từ đầu phiên, không phải của công việc WMS), cộng với phần WMS đã thêm. Xem Task 0.

---

## File Structure

**Create:**
- `scripts/build_songkhoai_data.py`: đọc DB + WFS, ghi hai file JSON dữ liệu. Một nhiệm vụ.
- `scripts/songkhoai_keys.py`: hàm thuần sinh mã lô (tách ra để test được không cần DB).
- `test/songkhoai-data.test.mjs`: kiểm JSON sinh ra (đếm, mã duy nhất, không có sông/hồ).
- `src/twin-songkhoai/` (copy toàn bộ `src/twin/`): `index.js sim.js events.js hud.js hud.css charts.js editor.js catalog.js store.js tour.js`.
- `src/assets/songkhoai-sites.json`: lô + ranh giới + tiêu đề + danh sách rỗng (cổng, camera, bãi xe, khói).
- `src/assets/songkhoai-hatang.json`: hạ tầng theo định dạng `phuha-hatang.json`.
- `test/songkhoai-twin.test.mjs`: unit test cho bản sao twin.
- `test/songkhoai-e2e.mjs`: E2E Chromium cho Sông Khoai, theo mẫu `test/twin-e2e.mjs`.

**Modify:**
- `src/main.js`: `PRESETS.songkhoai`, bản ghi chỉnh tay theo quy hoạch, `canTwin`, `startTwin`, nhãn nút Twin, các điều kiện `phuha` (dòng 419, 427, 881).
- `src/twin/sim.js`: **không sửa** (twin Phú Hà giữ nguyên). Sửa ở bản sao.
- `src/twin-songkhoai/sim.js:170-174`: `cameraIds` trả `[]`.
- `src/twin-songkhoai/index.js:1`: comment mô tả.
- `src/twin-songkhoai/hud.js:104`: không đổi default, `title` lấy từ `sites.title` (đã có ở `src/twin/index.js:180`).
- `README.md`: ngưỡng dung lượng `dist/index.html` và mục Sông Khoai.

---

### Task 0: Chốt phần WMS đang chưa commit

**Files:**
- Stage: `src/songkhoai.js`, `src/assets/songkhoai-twin.json`, `scripts/build_songkhoai_config.py`
- Stage có chọn lọc: `index.html`, `src/main.js`, `src/styles.css` (chỉ hunk WMS)

- [ ] **Step 1: Xem diff hiện tại, tách hunk của người dùng**

Run: `git diff -- index.html src/main.js src/styles.css`

Expected: có hunk không thuộc WMS (lúc lập plan `src/main.js` có 10 dòng xoá từ trước khi bắt đầu công việc này). Các hunk đó **không được commit** nếu chưa có xác nhận của người dùng.

- [ ] **Step 2: Hỏi người dùng** trước khi commit hunk không thuộc WMS. Không tự commit.

- [ ] **Step 3: Commit phần WMS**

```bash
git add src/songkhoai.js src/assets/songkhoai-twin.json scripts/build_songkhoai_config.py
git commit -m "feat(songkhoai): lớp quy hoạch WMS 46 lớp trên bản đồ 2D"
```

Các hunk WMS trong `index.html`, `src/main.js`, `src/styles.css` commit cùng nếu người dùng đồng ý. Dùng `git add -p` không được (môi trường không hỗ trợ tương tác), nên phải tách bằng cách khác: tạm sao lưu file, khôi phục bản gốc, áp lại hunk WMS rồi commit.

---

### Task 1: Khảo sát thuộc tính 43 bảng hạ tầng

Điều kiện chặn Task 4. Chưa biết thuộc tính thì không ánh xạ được `t`, `p`, `d`.

**Files:**
- Create: `scripts/survey_songkhoai_attrs.py`
- Output: `docs/twin-songkhoai-hatang-attrs.md` (bảng: bảng, tên cột, kiểu, 3 giá trị mẫu, số giá trị khác null)

- [ ] **Step 1: Viết script khảo sát**

```python
# scripts/survey_songkhoai_attrs.py
"""Khảo sát thuộc tính các bảng hạ tầng KCN Sông Khoai (chỉ đọc).
Mật khẩu: biến môi trường SK_DB_PASSWORD. Không ghi mật khẩu ra file.
Chạy: SK_DB_PASSWORD=... python -X utf8 scripts/survey_songkhoai_attrs.py > docs/twin-songkhoai-hatang-attrs.md
"""
import json, os, pathlib, sys
import psycopg2
from psycopg2 import sql

ROOT = pathlib.Path(__file__).resolve().parents[1]
CFG = json.loads((ROOT / "src/assets/songkhoai-twin.json").read_text(encoding="utf-8"))
SKIP_GROUPS = {621, 623, 626}  # ranh giới, sử dụng đất, kiến trúc cảnh quan: không phải hạ tầng

def main():
    pw = os.environ.get("SK_DB_PASSWORD")
    if not pw:
        sys.exit("Thiếu SK_DB_PASSWORD")
    conn = psycopg2.connect(host="14.225.11.8", port=5432, user="postgres", password=pw,
                            dbname="kcnsongkhoai", connect_timeout=15)
    cur = conn.cursor()
    print("| Bảng | Cột | Kiểu | Mẫu | Khác null |")
    print("|---|---|---|---|---|")
    for l in CFG["layers"]:
        if l["missing"] or l["group"] in SKIP_GROUPS:
            continue
        table = l["source"].split(".", 1)[1]
        cur.execute("select column_name, data_type from information_schema.columns "
                    "where table_schema='geogis' and table_name=%s "
                    "and column_name not in ('geom','geometry') order by ordinal_position", (table,))
        for col, dtype in cur.fetchall():
            q = sql.SQL("select count({c}), array_agg(distinct {c}::text) filter (where {c} is not null) "
                        "from (select {c} from geogis.{t} limit 2000) s").format(
                c=sql.Identifier(col), t=sql.Identifier(table))
            cur.execute(q)
            n, vals = cur.fetchone()
            sample = ", ".join((vals or [])[:3]).replace("|", "/")[:120]
            print(f"| {table} | {col} | {dtype} | {sample} | {n} |")
    conn.close()

if __name__ == "__main__":
    main()
```

- [ ] **Step 2: Chạy và lưu kết quả**

Run: `SK_DB_PASSWORD='<mật khẩu>' python -X utf8 scripts/survey_songkhoai_attrs.py > docs/twin-songkhoai-hatang-attrs.md`

Expected: bảng markdown có dòng cho mọi cột của 40 bảng hạ tầng (43 trừ 3 bảng ranh giới/sử dụng đất đã loại). Nếu một bảng trả về 0 dòng thì ghi chú trong file.

- [ ] **Step 3: Đọc kết quả, lập bảng ánh xạ**

Ghi vào đầu `docs/twin-songkhoai-hatang-attrs.md` một bảng ánh xạ `bảng → t (loại), p (tên), d (đường kính nếu có)` cho từng bảng. Các giá trị `t` phải thuộc tập dùng bởi `src/scene/utilities.js`: `ke, mua, capnuoc, bovia, thai, dien, thongtin, chieusang, dienkhong` (đường) và `ga, cuuhoa, cuaxa, rmu, tucap, tba, anten, trambom, xlnt, ctr, bechua` (điểm). Bảng không khớp loại nào thì không đưa vào hạ tầng, ghi lý do.

- [ ] **Step 4: Commit**

```bash
git add scripts/survey_songkhoai_attrs.py docs/twin-songkhoai-hatang-attrs.md
git commit -m "docs(songkhoai): khảo sát thuộc tính hạ tầng và bảng ánh xạ"
```

---

### Task 2: Sinh mã lô (hàm thuần, có test)

**Files:**
- Create: `scripts/songkhoai_keys.py`
- Test: `test/songkhoai-keys.test.mjs` (gọi Python qua `child_process`, theo cách `npm test` chạy được)

Đây là phần sinh mã, phải tách khỏi DB để test được.

- [ ] **Step 1: Viết test thất bại (Python, dùng unittest)**

Tạo `scripts/test_songkhoai_keys.py`:

```python
import unittest
from songkhoai_keys import assign_keys, PREFIX_BY_CATEGORY

class AssignKeys(unittest.TestCase):
    def test_keeps_real_keys(self):
        feats = [{"objectid": 1, "phanloai": "Đất sản xuất công nghiệp, kho bãi", "kyhieu": "CN-12"}]
        out = assign_keys(feats)
        self.assertEqual(out[0]["kyhieu"], "CN-12")
        self.assertFalse(out[0]["generated"])

    def test_generates_for_missing_with_suffix(self):
        feats = [
            {"objectid": 5, "phanloai": "Đất cây xanh chuyên dụng", "kyhieu": None},
            {"objectid": 2, "phanloai": "Đất cây xanh chuyên dụng", "kyhieu": ""},
        ]
        out = assign_keys(feats)
        self.assertEqual(sorted(f["kyhieu"] for f in out), ["CD-S01", "CD-S02"])
        self.assertTrue(all(f["generated"] for f in out))

    def test_numbering_follows_objectid(self):
        feats = [
            {"objectid": 9, "phanloai": "Đất hạ tầng kỹ thuật", "kyhieu": None},
            {"objectid": 3, "phanloai": "Đất hạ tầng kỹ thuật", "kyhieu": None},
        ]
        out = {f["objectid"]: f["kyhieu"] for f in assign_keys(feats)}
        self.assertEqual(out[3], "HT-S01")
        self.assertEqual(out[9], "HT-S02")

    def test_no_collision_with_real_key(self):
        feats = [
            {"objectid": 1, "phanloai": "Đất hạ tầng kỹ thuật", "kyhieu": "HT-S01"},
            {"objectid": 2, "phanloai": "Đất hạ tầng kỹ thuật", "kyhieu": None},
        ]
        with self.assertRaises(ValueError):
            assign_keys(feats)

    def test_water_not_a_lot(self):
        feats = [{"objectid": 1, "phanloai": "Sông, kênh", "kyhieu": "K-01"}]
        with self.assertRaises(ValueError):
            assign_keys(feats)

if __name__ == "__main__":
    unittest.main()
```


- [ ] **Step 2: Chạy, thấy lỗi import**

Run: `cd scripts && python -X utf8 -m unittest test_songkhoai_keys -v`
Expected: FAIL / ERROR `No module named 'songkhoai_keys'`

- [ ] **Step 3: Cài đặt tối thiểu**

```python
# scripts/songkhoai_keys.py
"""Sinh mã lô cho feature Sông Khoai thiếu kyhieu. Hàm thuần, không đụng DB."""

PREFIX_BY_CATEGORY = {
    "Đất cây xanh chuyên dụng": "CD",
    "Đất cây xanh sử dụng công cộng": "CX",
    "Đất sản xuất công nghiệp, kho bãi": "CN",
    "Đất hạ tầng kỹ thuật": "HT",
    "Đất dịch vụ": "DV",
}
WATER = {"Sông, kênh", "Hồ nước"}

def assign_keys(features):
    """features: list dict có objectid, phanloai, kyhieu. Trả list đã có kyhieu, cờ generated."""
    out = []
    real = set()
    for f in features:
        cat = f["phanloai"]
        if cat in WATER:
            raise ValueError(f"Mặt nước không phải lô: objectid={f['objectid']}")
        k = (f.get("kyhieu") or "").strip()
        if k:
            real.add(k)
    missing = sorted((f for f in features if not (f.get("kyhieu") or "").strip()), key=lambda f: f["objectid"])
    counters = {}
    gen = {}
    for f in missing:
        p = PREFIX_BY_CATEGORY[f["phanloai"]]
        counters[p] = counters.get(p, 0) + 1
        key = f"{p}-S{counters[p]:02d}"
        if key in real:
            raise ValueError(f"Mã sinh trùng mã thật: {key}")
        gen[f["objectid"]] = key
    for f in features:
        k = (f.get("kyhieu") or "").strip()
        if k:
            out.append({**f, "kyhieu": k, "generated": False})
        else:
            out.append({**f, "kyhieu": gen[f["objectid"]], "generated": True})
    return out
```

Lưu ý: `objectid` phải duy nhất trong tập feature đầu vào. Thêm kiểm tra nếu cần.

- [ ] **Step 4: Chạy lại test, phải pass**

Run: `cd scripts && python -X utf8 -m unittest test_songkhoai_keys -v`
Expected: 5 test PASS

- [ ] **Step 5: Commit**

```bash
git add scripts/songkhoai_keys.py scripts/test_songkhoai_keys.py
git commit -m "feat(songkhoai): sinh mã lô cho feature thiếu kyhieu"
```

---

### Task 3: Script build dữ liệu lô và hạ tầng

**Files:**
- Create: `scripts/build_songkhoai_data.py`
- Output: `src/assets/songkhoai-sites.json`, `src/assets/songkhoai-hatang.json`

- [ ] **Step 1: Viết script**

```python
# scripts/build_songkhoai_data.py
"""Sinh dữ liệu twin Sông Khoai: lô (WFS) + hạ tầng (DB geogis, ánh xạ theo docs/twin-songkhoai-hatang-attrs.md).
Mật khẩu: SK_DB_PASSWORD. Chạy: python -X utf8 scripts/build_songkhoai_data.py
"""
import json, os, pathlib, sys, urllib.parse, urllib.request
import psycopg2
from psycopg2 import sql
from songkhoai_keys import assign_keys, WATER

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT_SITES = ROOT / "src/assets/songkhoai-sites.json"
OUT_HT = ROOT / "src/assets/songkhoai-hatang.json"
WFS = "https://geo3.cgis.asia/geoserver/wfs"
LOT_LAYER = "kcnsongkhoai:qhpk_kcn_amata_qhchucnangsudungdat_a"
BOUNDARY_TABLE = "qhpk_kcn_amata_ranhgioiquyhoach_a"  # chưa chốt, xem spec mục 3.3
PREC = 5

# Ánh xạ bảng -> (t, p) lấy từ docs/twin-songkhoai-hatang-attrs.md (Task 1). Điền sau khi khảo sát.
HT_MAP = {}  # ví dụ: "qhpk_cbkt_mangluoithoatnuocmua_84": ("mua", "Đường ống thoát nước mưa")

def r(x):
    return round(float(x), PREC)

def ring_round(ring):
    return [[r(x), r(y)] for x, y in ring]

def wfs_lots():
    q = urllib.parse.urlencode({"service": "WFS", "version": "1.0.0", "request": "GetFeature",
                                "typeName": LOT_LAYER, "outputFormat": "application/json"})
    with urllib.request.urlopen(f"{WFS}?{q}", timeout=120) as resp:
        return json.load(resp)["features"]

def build_lots():
    feats = wfs_lots()
    water = [f for f in feats if f["properties"].get("phanloai") in WATER]
    lots = [f for f in feats if f["properties"].get("phanloai") not in WATER]
    keyed = assign_keys([{**f["properties"], "geometry": f["geometry"]} for f in lots])
    out = []
    for f in keyed:
        geom = f["geometry"]
        if geom["type"] == "Polygon":
            geom = {"type": "MultiPolygon", "coordinates": [[ring_round(rg) for rg in geom["coordinates"]]]}
        else:
            geom = {"type": "MultiPolygon", "coordinates": [[ring_round(rg) for rg in p] for p in geom["coordinates"]]}
        out.append({"type": "Feature", "geometry": geom,
                    "properties": {"kyhieu": f["kyhieu"], "phanloai": f["phanloai"],
                                   "dientich": f.get("dientich"), "objectid": f["objectid"],
                                   "generated": f["generated"]}})
    return out, len(water)

def build_ht(cur):
    lines, points, ngam = [], [], []
    for table, (t, p) in HT_MAP.items():
        cur.execute(sql.SQL("select st_asgeojson(geom, %s) from geogis.{}").format(sql.Identifier(table)), (PREC,))
        for (gj,) in cur.fetchall():
            g = json.loads(gj)
            if g["type"] in ("LineString", "MultiLineString"):
                parts = [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]
                for part in parts:
                    lines.append({"t": t, "p": p, "c": [[r(x), r(y)] for x, y in part]})
            elif g["type"] == "Point":
                points.append({"t": t, "p": p, "c": [r(g["coordinates"][0]), r(g["coordinates"][1])]})
    return {"lines": lines, "points": points, "ngam": ngam}

def main():
    pw = os.environ.get("SK_DB_PASSWORD")
    if not pw:
        sys.exit("Thiếu SK_DB_PASSWORD")
    lots, n_water = build_lots()
    keys = [f["properties"]["kyhieu"] for f in lots]
    if not keys:
        sys.exit("Không có lô")
    conn = psycopg2.connect(host="14.225.11.8", port=5432, user="postgres", password=pw,
                            dbname="kcnsongkhoai", connect_timeout=15)
    cur = conn.cursor()
    ht = build_ht(cur)
    conn.close()

    sites = {
        "title": "KCN SÔNG KHOAI · DIGITAL TWIN",
        "name": "KCN Sông Khoai",
        "lots": {"type": "FeatureCollection", "features": lots},
        "gates": [], "cameras": [], "parking": [], "smoke": [],
        "solarMWp": None,
        "stats": {"lotFeatures": len(lots), "lotKeys": len(set(keys)), "water": n_water,
                  "generated": sum(1 for f in lots if f["properties"]["generated"])},
    }
    OUT_SITES.write_text(json.dumps(sites, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    OUT_HT.write_text(json.dumps(ht, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(json.dumps(sites["stats"], ensure_ascii=False))
    print(f"hatang: lines={len(ht['lines'])} points={len(ht['points'])}")

if __name__ == "__main__":
    main()
```

Ghi chú bắt buộc đọc trước khi chạy:
- `HT_MAP` đang rỗng. Phải điền từ Task 1, nếu không `hatang` sẽ rỗng.
- Ranh giới chưa có trong script này. Thêm ở Task 5 khi người dùng chốt bảng. Không để chỗ giữ trong code.
- Trùng mã đã được kiểm trong `assign_keys` (Task 2), không kiểm lại ở đây.
- Mã lô trùng giữa các feature (cùng `kyhieu`, nhiều mảnh) là bình thường: `collectLots` gộp theo khoá. `lotKeys` trong stats đo số khoá, `lotFeatures` đo số feature.
- Dung lượng: `st_asgeojson(geom, 5)` làm tròn 5 chữ số. Lô dùng `wfs_lots()` gọi WFS đầy đủ (không dùng `propertyName`, vì cần geometry).

- [ ] **Step 2: Sửa ba điểm trên, rồi chạy**

Run: `SK_DB_PASSWORD='<mật khẩu>' python -X utf8 scripts/build_songkhoai_data.py`
Expected: in `{"lotFeatures": 245, "lotKeys": <n>, "water": 48, "generated": 108}` (`lotFeatures` phải là 245. Nếu khác, dừng và báo lại), và `hatang: lines=… points=…` với số > 0.

- [ ] **Step 3: Commit**

```bash
git add scripts/build_songkhoai_data.py src/assets/songkhoai-sites.json src/assets/songkhoai-hatang.json
git commit -m "feat(songkhoai): dữ liệu lô và hạ tầng cho twin"
```

---

### Task 4: Kiểm dữ liệu sinh ra (Node test)

**Files:**
- Create: `test/songkhoai-data.test.mjs`

- [ ] **Step 1: Viết test**

```js
// test/songkhoai-data.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sites = JSON.parse(readFileSync(new URL('../src/assets/songkhoai-sites.json', import.meta.url), 'utf8'));
const ht = JSON.parse(readFileSync(new URL('../src/assets/songkhoai-hatang.json', import.meta.url), 'utf8'));
const CFG = JSON.parse(readFileSync(new URL('../src/assets/songkhoai-twin.json', import.meta.url), 'utf8'));

test('245 feature lô, không có sông/kênh/hồ', () => {
  assert.equal(sites.lots.features.length, 245);
  assert.equal(sites.stats.water, 48);
  for (const f of sites.lots.features) assert.ok(!['Sông, kênh', 'Hồ nước'].includes(f.properties.phanloai));
});

test('mã lô có kyhieu, mã sinh có hậu tố -S và đúng tiền tố', () => {
  for (const f of sites.lots.features) {
    const k = f.properties.kyhieu;
    assert.ok(k && k !== 'null', 'thiếu kyhieu');
    if (f.properties.generated) assert.match(k, /^(CD|CX|HT|CC|DV|CN)-S\d{2}$/);
  }
  assert.equal(sites.stats.generated, 108);
});

test('không có camera/cổng/bãi xe giả', () => {
  assert.deepEqual(sites.cameras, []);
  assert.deepEqual(sites.gates, []);
  assert.deepEqual(sites.parking, []);
  assert.deepEqual(sites.smoke, []);
});

test('hạ tầng có đường và điểm, toạ độ nằm trong khung khu', () => {
  assert.ok(ht.lines.length > 0 && ht.points.length > 0);
  const [x0, y0, x1, y1] = CFG.plan.extent; // khung khu từ songkhoai-twin.json
  for (const p of ht.points) {
    assert.ok(p.c[0] >= x0 && p.c[0] <= x1 && p.c[1] >= y0 && p.c[1] <= y1, `ngoài khung: ${p.c}`);
  }
});
```

- [ ] **Step 2: Chạy**

Run: `node --test test/songkhoai-data.test.mjs`
Expected: PASS 4 test. Nếu test "245 feature" fail, không sửa test. Quay lại Task 3.

- [ ] **Step 3: Commit**

```bash
git add test/songkhoai-data.test.mjs
git commit -m "test(songkhoai): kiểm dữ liệu lô và hạ tầng sinh ra"
```

---

### Task 5: Chốt ranh giới khu

Đây là quyết định của người dùng. Spec mục 9.1.

- [ ] **Step 1: Hỏi người dùng** chọn một trong hai:
  - `qhpk_kcn_amata_ranhgioiquyhoach_a` (4 polygon, mặc định)
  - `qhpk_kcnsongkhoai1_ranhgioiquyhoach` (chưa kiểm tra)

- [ ] **Step 2: Nếu chọn bảng thứ hai**, kiểm số polygon và bbox trước khi dùng:

```bash
SK_DB_PASSWORD='<mật khẩu>' python -X utf8 -c "import psycopg2,os;c=psycopg2.connect(host='14.225.11.8',port=5432,user='postgres',password=os.environ['SK_DB_PASSWORD'],dbname='kcnsongkhoai');cur=c.cursor();cur.execute('select count(*), st_astext(st_extent(geom)) from geogis.qhpk_kcnsongkhoai1_ranhgioiquyhoach');print(cur.fetchall())"
```

- [ ] **Step 3: Gán `BOUNDARY_TABLE`** trong `scripts/build_songkhoai_data.py`, thêm `boundary` (MultiPolygon, 5 số thập phân) vào `songkhoai-sites.json`. Chạy lại Task 3 để sinh lại.

- [ ] **Step 4: Commit**

```bash
git add scripts/build_songkhoai_data.py src/assets/songkhoai-sites.json
git commit -m "feat(songkhoai): ranh giới khu từ <tên bảng đã chọn>"
```

---

### Task 6: Copy twin sang `src/twin-songkhoai/`

**Files:**
- Create: `src/twin-songkhoai/` (copy toàn bộ `src/twin/`)
- Modify: `src/twin-songkhoai/sim.js:170-174`, `src/twin-songkhoai/index.js:1`

- [ ] **Step 1: Copy nguyên văn**

Run: `cp -r src/twin src/twin-songkhoai`

Run: `diff -r src/twin src/twin-songkhoai`
Expected: không có khác biệt.

- [ ] **Step 2: Viết test thất bại cho camera giả**

Tạo `test/songkhoai-twin.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeSim } from '../src/twin-songkhoai/sim.js';
import { fromGeoJSON } from '../src/landuse.js';

const sites = JSON.parse(readFileSync(new URL('../src/assets/songkhoai-sites.json', import.meta.url), 'utf8'));
const ht = JSON.parse(readFileSync(new URL('../src/assets/songkhoai-hatang.json', import.meta.url), 'utf8'));
const features = fromGeoJSON(sites.name, sites.lots.features).features;

test('không có camera giả: camerasTotal = 0', () => {
  const sim = makeSim({ features, keyField: 'kyhieu', infra: ht, sites, seed: 'songkhoai', field: 'phanloai' });
  const snap = sim.snapshot(Date.UTC(2026, 10, 27, 5, 0));
  assert.equal(snap.security.camerasTotal, 0);
  assert.equal(snap.security.camerasOnline, 0);
});

test('mô phỏng chạy được và có lô thuê', () => {
  const sim = makeSim({ features, keyField: 'kyhieu', infra: ht, sites, seed: 'songkhoai', field: 'phanloai' });
  const snap = sim.snapshot(Date.UTC(2026, 10, 27, 5, 0));
  assert.ok(snap.lots.length > 0);
  assert.ok(snap.lots.some(l => l.leasable));
});
```

Lưu ý: tên trường `snap.lots`, `l.leasable`, `snap.security` phải khớp với `sim.js`. Kiểm bằng `grep -n "snapshot" src/twin-songkhoai/sim.js` trước khi chạy, và sửa nếu tên khác.

- [ ] **Step 3: Chạy, thấy fail**

Run: `node --test test/songkhoai-twin.test.mjs`
Expected: FAIL `camerasTotal` = 12 (camera giả từ `cameraIds`).

- [ ] **Step 4: Sửa `cameraIds` trong bản sao**

Thay `src/twin-songkhoai/sim.js:169-174`:

```js
/** Sông Khoai: không có camera thật, trả về rỗng (không tạo camera giả). */
function cameraIds(sites) {
  const list = sites?.cameras;
  if (Array.isArray(list)) return list.map((c, i) => String(c.id ?? c.name ?? `C-${String(i + 1).padStart(2, '0')}`));
  return [];
}
```

- [ ] **Step 5: Chạy lại, phải pass**

Run: `node --test test/songkhoai-twin.test.mjs`
Expected: PASS 2 test.

- [ ] **Step 6: Đổi comment đầu file**

Sửa dòng 1 `src/twin-songkhoai/index.js`:

```js
// Chế độ twin KCN Sông Khoai (bản sao của src/twin/ cho Phú Hà): sim + dòng cảnh báo + HUD big screen, cập nhật mỗi giây.
```

- [ ] **Step 7: Commit**

```bash
git add src/twin-songkhoai test/songkhoai-twin.test.mjs
git commit -m "feat(songkhoai): bản sao module twin, không tạo camera giả"
```

---

### Task 7: Nối vào `main.js`, theo quy hoạch đang nạp

**Files:**
- Modify: `src/main.js` (dòng 17-18 import, 191-196 PRESETS, 200-210 planRec, 243-250 startTwin, 419, 427, 881)

Hiện tại `twin` chỉ dùng `phuha` (dòng 237 `canTwin`, 427 `exitTwin`, 881 `rec`). Cần thêm một nhánh cho `songkhoai`, không đổi hành vi Phú Hà.

- [ ] **Step 1: Viết test cho `planId`**

Thêm vào `test/songkhoai-twin.test.mjs`:

```js
import { planId } from '../src/twin/store.js';

test('tên file Sông Khoai ra mã songkhoai', () => {
  assert.equal(planId('Sông Khoai.zip'), 'songkhoai');
  assert.equal(planId('SongKhoai_v2.zip'), 'songkhoai');
  assert.equal(planId('Phú Hà (3).zip'), 'phuha');
});
```

Run: `node --test test/songkhoai-twin.test.mjs`
Expected: PASS (đã đúng từ trước, `planId` không đổi). Nếu fail thì sửa `planId`, nhưng phải kiểm `test/twin.test.mjs` vẫn pass.

- [ ] **Step 2: Thêm preset và bản ghi theo mã**

Trong `src/main.js`, sau `import skConfig ...` (dòng 27-28 hiện tại), thêm:

```js
import skSites from './assets/songkhoai-sites.json';
import skHT from './assets/songkhoai-hatang.json';
```

(Import module twin Sông Khoai ở Step 4, không ở đây.)

Thay `PRESETS` (dòng 191-196) bằng:

```js
const PRESETS = {
  phuha: rec => ({
    ...fromGeoJSON(phuha.name, rec.features, phuha.roads, {
      rails: phuha.rails, lamps: phuha.lamps.map(f => f.geometry.coordinates), utilities: phuhaHT,
    }), id: 'phuha', boundary: phuha.boundary,
  }),
  songkhoai: rec => ({
    ...fromGeoJSON(skSites.name, rec.features, [], { utilities: skHT }),
    id: 'songkhoai', boundary: skSites.boundary ?? null,
  }),
};
```

Lưu ý: `fromGeoJSON` nhận `rec.features` dạng Feature có `geometry`, kiểm khớp với `songkhoai-sites.json` (`lots.features`). Trong `songkhoai` preset phải dùng `rec.features` = `skSites.lots.features`. Bản ghi mặc định của Sông Khoai tạo từ JSON này (xem bước 3).

- [ ] **Step 3: Bản ghi chỉnh tay riêng**

Thay `phuhaRec` bằng hàm nhận id. Thay toàn bộ khối từ `let planRec = null;` đến hết `async function phuhaRec() {...}` bằng:

```js
const planRecs = new Map(); // id -> bản ghi đang dùng (chung đối tượng với twin.rec)
const SEED_RECS = {
  phuha: () => ({ id: 'phuha', name: phuha.name, keyField: 'kyhieu', features: phuha.landuse, field: 'kyhieu', overrides: {}, catalog: null, savedAt: Date.now() }),
  songkhoai: () => ({ id: 'songkhoai', name: skSites.name, keyField: 'kyhieu', features: skSites.lots.features, field: 'phanloai', overrides: {}, catalog: null, savedAt: Date.now() }),
};
async function planRec(id) {
  if (planRecs.has(id)) return planRecs.get(id);
  const st = await planStore;
  let rec = await st.get(id).catch(() => null);
  if (!rec) {
    rec = SEED_RECS[id]();
    await st.put(rec).catch(console.warn); // lưu lỗi vẫn dùng dữ liệu gốc
  }
  planRecs.set(id, rec);
  return rec;
}
```

Lưu ý: `field: 'phanloai'` cho Sông Khoai vì mã `kyhieu` đã sinh nhưng phân loại đúng nằm ở `phanloai` (xem `collectLots` / `categorize`). Kiểm `makeSim` đọc `rec.field` đúng.

Sau đó sửa mọi chỗ gọi `phuhaRec()` (đổi tên thành `planRec(id)`):
- `replacePhuHa` (dòng ~212) → nhận `rec` và dùng `rec.id` để đặt vào `planRecs`. Đổi `planRec = rec;` thành `planRecs.set(rec.id, rec);`.
- `presetOf` (dòng ~225): `const presetOf = async id => PRESETS[id]?.(await planRec(id));`
- `startTwin` (dòng ~250): không gọi `planRec` trực tiếp, dùng cấu hình theo quy hoạch ở Step 4 (`cfg.rec = await planRec(state.landuse.id)`).
- Dòng ~881 `const rec = lu.id === 'phuha' ? planRec : null;` → `const rec = PRESETS[lu.id] ? planRecs.get(lu.id) ?? null : null;`

- [ ] **Step 4: Điều kiện twin theo quy hoạch**

Thay `canTwin` (dòng ~237) bằng:

```js
const TWIN_BY_PLAN = { phuha: 'phuha', songkhoai: 'songkhoai' };
const canTwin = () => !!TWIN_BY_PLAN[state.landuse?.id] && !!state.model && !!state.last?.proj;
const twinLabel = () => state.landuse?.id === 'songkhoai' ? 'Twin Sông Khoai' : 'Twin';
function syncTwinBtn() { const b = $('btnTwin'); b.hidden = !canTwin() || twinActive(); b.textContent = twinLabel(); }
```

Sửa dòng ~427 `if (lu.id !== 'phuha') exitTwin();` thành `if (!TWIN_BY_PLAN[lu.id]) exitTwin();`.

Hai module twin độc lập: `src/twin/` (Phú Hà) và `src/twin-songkhoai/` (Sông Khoai). Chỉ một cái chạy tại một thời điểm. `main.js` chọn theo quy hoạch đang nạp.

Thay import `twin` ở dòng ~23:

```js
import * as twinPh from './twin/index.js';
import * as twinSk from './twin-songkhoai/index.js';
const twinOf = () => state.landuse?.id === 'songkhoai' ? twinSk : twinPh;
```

Sửa `startTwin` để chọn bộ dữ liệu và module theo quy hoạch:

```js
const isSK = state.landuse.id === 'songkhoai';
const cfg = isSK
  ? { infra: skHT, sites: skSites, rec: await planRec('songkhoai') }
  : { infra: phuhaHT, sites: phuhaTwin, rec: await planRec('phuha') };
twinOf().enterTwin({ world, store: await planStore, proj: state.last.proj, camImg: { cam1, cam2, cam3, cam4 },
  lat: c.lat, lon: c.lon, onRebuild: rebuildScene, onReplace: replacePhuHa, getWeather: () => state.weather,
  onClock, onLayout, ...cfg });
```

Giữ nguyên các callback `onClock`/`onLayout` hiện có (dòng ~245–266), chỉ đổi lời gọi. Khi đổi quy hoạch, gọi `twinPh.exitTwin()` và `twinSk.exitTwin()` cả hai để không còn HUD cũ.

Thay `exitTwin()` và `twinActive()` trong `main.js` bằng `twinOf().exitTwin()` / `twinOf().twinActive()`. Khi chuyển quy hoạch (dòng ~427), gọi cả hai `exitTwin`.

- [ ] **Step 5: Build và chạy test**

Run: `npm run build && npm test`
Expected: build không lỗi. 44 test cũ + test mới pass.

- [ ] **Step 6: Commit**

```bash
git add src/main.js test/songkhoai-twin.test.mjs
git commit -m "feat(songkhoai): nối twin Sông Khoai, chọn twin theo quy hoạch đang nạp"
```

---

### Task 8: Nhãn "GIẢ LẬP" và tiêu đề

**Files:**
- Modify: `src/twin-songkhoai/hud.js`, `src/twin-songkhoai/index.js`

Spec mục 5 yêu cầu nhãn "GIẢ LẬP" trên HUD.

- [ ] **Step 1: Đọc chỗ vẽ tiêu đề**

Run: `grep -n "title" src/twin-songkhoai/hud.js | head`

- [ ] **Step 2: Thêm nhãn cố định**

Trong `src/twin-songkhoai/hud.js`, ngay sau khi vẽ tiêu đề, thêm một phần tử `<span class="twin-sim-tag">GIẢ LẬP · số liệu mô phỏng</span>`, CSS trong `src/twin-songkhoai/hud.css`:

```css
.twin-sim-tag { font-size: 11px; letter-spacing: .08em; color: #f59e0b; border: 1px solid #f59e0b; border-radius: 4px; padding: 1px 6px; margin-left: 8px; }
```

- [ ] **Step 3: Chạy build**

Run: `npm run build`
Expected: không lỗi.

- [ ] **Step 4: Commit**

```bash
git add src/twin-songkhoai/hud.js src/twin-songkhoai/hud.css
git commit -m "feat(songkhoai): nhãn GIẢ LẬP trên HUD"
```

---

### Task 9: E2E Chromium

**Files:**
- Create: `test/songkhoai-e2e.mjs`

- [ ] **Step 1: Viết E2E** theo `test/twin-e2e.mjs`:

```js
// node test/songkhoai-e2e.mjs  (sau npm run build). Chặn mạng ngoài, dùng file:// như người dùng.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const OUT = 'test/out';
mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errs = [];
p.on('pageerror', e => errs.push(String(e)));
await p.route(/^https?:\/\/(?!localhost)/, r => r.abort()); // chặn mạng ngoài
await p.goto(pathToFileURL(path.resolve('dist/index.html')).href + '?noauto');
await p.waitForTimeout(1200);

// Nạp quy hoạch Sông Khoai: nút #btnSongKhoai mở bảng lớp WMS, không nạp quy hoạch.
// Nút nạp quy hoạch Sông Khoai là #btnExampleSK, thêm ở Task 7 (cùng kiểu #btnExamplePh).
await p.click('#btnExampleSK');
await p.waitForSelector('#btnTwin:not([hidden])', { timeout: 60000 });
assert.equal(await p.textContent('#btnTwin'), 'Twin Sông Khoai');
await p.click('#btnTwin');
await p.waitForTimeout(2500);

const title = await p.textContent('#twinHud .twin-title');
assert.match(title || '', /SÔNG KHOAI/);
const hud = await p.textContent('#twinHud');
assert.ok(/GIẢ LẬP/.test(hud), 'thiếu nhãn GIẢ LẬP');
assert.ok(!/C-\d\d/.test(hud), 'có mã camera giả trên HUD');
await p.screenshot({ path: `${OUT}/songkhoai-twin.png` });
assert.deepEqual(errs, [], 'lỗi JS: ' + errs.join(' | '));
console.log('songkhoai e2e OK');
await b.close();
```

Lưu ý:
- Task 7 phải thêm nút `#btnExampleSK` (index.html, cạnh `#btnExamplePh`) và handler: nạp `PRESETS.songkhoai`, dựng khu theo `skSites.boundary` (hoặc `skSites.lots` nếu chưa có ranh giới, xem Task 5), rồi `startTwin()`. Thêm vào Task 7 trước khi chạy Task 9.
- Selector tiêu đề `.twin-title` đã kiểm: `src/twin/hud.js:114` tạo `h('div', 'twin-title', title, hdr)`. Bản sao giữ nguyên selector.
- Kiểm camera giả bằng `!/C-\d\d/`: mã camera giả có dạng `C-01`; HUD Sông Khoai không được hiện mã này.

- [ ] **Step 2: Chạy**

Run: `node test/songkhoai-e2e.mjs`
Expected: `songkhoai e2e OK`, ảnh `test/out/songkhoai-twin.png`.

- [ ] **Step 3: Xem ảnh** và xác nhận: tiêu đề Sông Khoai, nhãn GIẢ LẬP, lô hiển thị, không có camera giả.

- [ ] **Step 4: Commit**

```bash
git add test/songkhoai-e2e.mjs
git commit -m "test(songkhoai): E2E twin trên Chromium qua file://"
```

---

### Task 10: Dung lượng và tài liệu

**Files:**
- Modify: `README.md` (mục "Ngưỡng 3 MB", thêm mục Sông Khoai)

- [ ] **Step 1: Đo dung lượng**

Run: `npm run build && ls -la dist/index.html`

Expected: khoảng 2,5–3,5 MB (spec mục 6). Ghi số thật vào README.

- [ ] **Step 2: Cập nhật README**

- Dòng `npm run build      # xuất dist/index.html (một file duy nhất, ~2,5 MB, < 3 MB)`: đổi thành số thật, bỏ "< 3 MB".
- Thêm mục "Demo digital twin KCN Sông Khoai" ngắn gọn: cách vào (nút Sông Khoai → Twin Sông Khoai), ghi rõ "số liệu GIẢ LẬP", chưa có cổng/camera/bãi xe.

- [ ] **Step 3: Cập nhật spec** cho đúng các điểm trong mục "Điều chỉnh so với spec" ở trên (`CD-S` thay `CX-S`, bỏ `SX`, camera rỗng, "lô" là khoá sau gộp).

- [ ] **Step 4: Chạy toàn bộ kiểm thử**

Run: `npm test && node test/songkhoai-e2e.mjs && node test/twin-e2e.mjs`
Expected: mọi test pass. Nếu `twin-e2e.mjs` fail, dừng: có thể đã đụng twin Phú Hà.

- [ ] **Step 5: Commit**

```bash
git add README.md docs/superpowers/specs/2026-11-27-twin-songkhoai-design.md
git commit -m "docs(songkhoai): dung lượng thật, hướng dẫn, đồng bộ spec"
```

---

## Checklist tự rà (self-review)

**Độ phủ spec:**
- Mục 1 mục tiêu → Task 3, 6, 7, 8.
- Mục 2 quyết định (bản sao riêng, đủ module, sinh mã, để trống camera) → Task 6, 2, 6 step 2–5.
- Mục 3.1 lô → Task 2, 3. Mục 3.2 hạ tầng → Task 1, 3. Mục 3.3 ranh giới → Task 5. Mục 3.4 WMS → Task 0.
- Mục 4 dữ liệu sinh lúc build → Task 2, 3. Mục 4.2 mã lô (có sửa) → Task 2.
- Mục 5 kiến trúc → Task 6, 7, 8.
- Mục 6 dung lượng → Task 10.
- Mục 7 kiểm thử → Task 4, 6, 7, 9.
- Mục 8 rủi ro → được xử lý ở Task 1 (hạ cấp khi thiếu thuộc tính) và Task 8 (nhãn GIẢ LẬP).

**Placeholder:** Các chỗ còn mở có chủ đích, đều gắn với một task cụ thể: `HT_MAP` (điền ở Task 1), `BOUNDARY_TABLE` (Task 5), chọn cách nạp quy hoạch cho E2E (Task 9). Chưa được phép thực hiện bước đó nếu thiếu thông tin.

**Nhất quán tên:** `planRec(id)` (Task 7) được dùng nhất quán ở `presetOf`, `startTwin`, dòng 881. `TWIN_BY_PLAN` dùng ở `canTwin`, `exitTwin`. `songkhoai` là id xuyên suốt (planId, SEED_RECS, PRESETS, TWIN_BY_PLAN, IndexedDB key).

**Chưa giải quyết trong plan này:**
- Vẽ hạ tầng trong 3D cho các loại `t` mới (nếu Task 1 phát hiện loại ngoài tập đã có) cần sửa `src/scene/utilities.js`. Plan này không bao gồm; nếu xảy ra, dừng và báo lại.
- Ranh giới khu trong 3D (không chỉ 2D) cần kiểm riêng, không nằm trong plan này.
