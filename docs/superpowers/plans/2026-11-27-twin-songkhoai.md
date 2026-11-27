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
7. **Ranh giới đã rõ, không cần hỏi.** Ba bảng `qhpk_kcn_amata_ranhgioiquyhoach_a`, `qhpk_kcnsongkhoai1_ranhgioiquyhoach`, `ranhgioiquyhoach_a84` gần như trùng nhau: cùng 4 polygon, 6,87 km², lệch < 1 m. Dùng bảng đầu. Ranh giới là **MultiPolygon 4 mảnh rời** (3,07 + 3,04 + 0,53 + 0,23 km²). Không được làm như nút Phú Hà (`b.coordinates[0][0]`, chỉ lấy mảnh đầu). Dựng khu bằng `planOutline(lu.features)` như nút `#luWhole` (`src/main.js:501-509`). Giới hạn `MAX_KM2_PLAN = 40` đủ.
8. **Báo khói không phụ thuộc `sites.smoke`.** `security()` (`src/twin/sim.js:269-276`) sinh cảnh báo khói 40% số ngày ở một lô đang chạy, bất kể có đầu báo hay không. Để trống `smoke` thì HUD hiện "Đang giám sát 0" nhưng vẫn có cảnh báo đỏ "Báo khói tại lô …". Bản sao phải tắt khói khi `sites.smoke` rỗng.
9. **`snapshot().lots` là object theo mã lô**, chỉ có `powerMW, workers, co2tDay, status` (`src/twin/sim.js:292-296`). Không có `length`, không có `leasable`. Mảng lô có `leasable` là getter `sim.lots` (`src/twin/sim.js:331`).
10. **CSS của bản sao không được nạp.** `main.js:3` chỉ import `./twin/hud.css`. Class trùng nên HUD vẫn đúng kiểu, nhưng CSS mới thêm vào `src/twin-songkhoai/hud.css` (nhãn GIẢ LẬP) sẽ không có. Phải import thêm trong `main.js`.
11. **`replacePhuHa` gắn cứng `PRESETS.phuha`** (`src/main.js:216`). Nếu truyền làm `onReplace` cho twin Sông Khoai, nhập JSON ở editor Sông Khoai sẽ dựng lại theo preset Phú Hà. Cần `replacePlan(rec)` dùng `PRESETS[rec.id]`.
12. **"Chưa có dữ liệu" chưa có ở đâu.** Với danh sách rỗng, HUD hiện `0/0` camera, danh sách cổng rỗng, và "Bãi đỗ 72% còn trống" (vẫn tính từ sim dù không có bãi). Spec yêu cầu hiện "Chưa có dữ liệu". Task 8 xử lý.
13. **Thiếu TBA/XLNT thì module mất nội dung.** Năng lượng theo TBA lấy `infra.points` có `t === 'tba'` (`sim.js:194`), Tự chạy bay tới TBA tải cao nhất (`tour.js:10-11`), ghim XLNT lấy `t === 'xlnt'` (`index.js:116`). Task 1 phải ánh xạ được ít nhất `tba` và `xlnt`, nếu không phải báo lại.
14. **Hạ tầng trùng giữa quy hoạch và hiện trạng.** Nhóm 632 "Hiện trạng hạ tầng kỹ thuật" trùng loại với các nhóm quy hoạch (vd. thoát nước mưa: `qhpk_cbkt_mangluoithoatnuocmua_84` 844 đoạn và `qhpk_kcnsongkhoai_hthtkt_mangluoithoatnuocmua_l84` 281 đoạn). Đưa cả hai vào 3D sẽ vẽ chồng. Lô lấy theo quy hoạch, nên hạ tầng cũng lấy **quy hoạch**, bỏ nhóm 632.
15. **Thiếu đường quy hoạch.** Phú Hà truyền `phuha.roads` (có `dorongld`, `logioi`…) vào `fromGeoJSON` để dựng đường. Plan cũ truyền `[]` cho Sông Khoai, cảnh 3D sẽ không có đường quy hoạch. Task 1 khảo sát thêm `qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongbo_l`, Task 3 xuất `roads`.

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

Expected: có hunk không thuộc WMS. Lúc rà plan đã thấy, có từ trước khi bắt đầu công việc này:
- `index.html`: bỏ nút `#btnExample` ("Ví dụ Khương Thượng") và `#btnExampleQh` ("Ví dụ quy hoạch").
- `src/main.js`: bỏ `import qhZip from './assets/QH03_SDD_84.zip'`, bỏ handler 2 nút trên; khi mở trang tự bấm `#btnExamplePh` thay cho `build()`.

Các hunk đó **không được commit** nếu chưa có xác nhận của người dùng.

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
SKIP_GROUPS = {621, 623, 626, 632}  # ranh giới, sử dụng đất, kiến trúc cảnh quan; 632 = hiện trạng, trùng với quy hoạch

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

Expected: bảng markdown có dòng cho mọi cột của 30 bảng (43 có trong DB, trừ 3 bảng ranh giới/sử dụng đất và 10 bảng hiện trạng nhóm 632). Nếu một bảng trả về 0 dòng thì ghi chú trong file.

- [ ] **Step 3: Đọc kết quả, lập bảng ánh xạ**

Ghi vào đầu `docs/twin-songkhoai-hatang-attrs.md` một bảng ánh xạ `bảng → t (loại), p (tên), d (đường kính nếu có)` cho từng bảng. Các giá trị `t` phải thuộc tập dùng bởi `src/scene/utilities.js`: `ke, mua, capnuoc, bovia, thai, dien, thongtin, chieusang, dienkhong` (đường) và `ga, cuuhoa, cuaxa, rmu, tucap, tba, anten, trambom, xlnt, ctr, bechua` (điểm). Bảng không khớp loại nào thì không đưa vào hạ tầng, ghi lý do.

Điều kiện bắt buộc của bảng ánh xạ:
- Có ít nhất một nguồn điểm ra `t = 'tba'` (ứng viên: `qhpk_kcn_amata_qhcongtrinhcapdien_p`, 57 điểm, lọc theo cột loại công trình) và một nguồn ra `t = 'xlnt'` (ứng viên: `qhpk_tnt_congtrinhtntvavsmt_84`, 68 điểm). Nếu thuộc tính không phân biệt được trạm biến áp / trạm xử lý, **dừng và báo lại**: module Năng lượng, Môi trường và Tự chạy sẽ thiếu nội dung.
- Ghi rõ cột nào lọc, giá trị nào (vd. `loaicongtrinh = 'Trạm biến áp'`), vì Task 3 lọc theo đúng điều kiện đó.

- [ ] **Step 3b: Khảo sát cột đường quy hoạch**

Chạy thêm cho bảng đường (không nằm trong vòng lặp trên vì nhóm 625 là giao thông, vẫn được quét; kiểm lại riêng):

```bash
SK_DB_PASSWORD='<mật khẩu>' python -X utf8 -c "import psycopg2,os;c=psycopg2.connect(host='14.225.11.8',port=5432,user='postgres',password=os.environ['SK_DB_PASSWORD'],dbname='kcnsongkhoai');cur=c.cursor();cur.execute(\"select column_name from information_schema.columns where table_schema='geogis' and table_name='qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongbo_l'\");print([r[0] for r in cur.fetchall()])"
```

So với thuộc tính đường Phú Hà (`ten, phanloai, matcat, dorongld, dorongvh, daiphancac, logioi`, xem `src/assets/phuha.json` mục `roads`). Ghi vào `docs/twin-songkhoai-hatang-attrs.md` cột nào tương ứng. Nếu không có cột độ rộng, ghi rõ: đường sẽ dựng theo độ rộng mặc định.

- [ ] **Step 4: Commit**

```bash
git add scripts/survey_songkhoai_attrs.py docs/twin-songkhoai-hatang-attrs.md
git commit -m "docs(songkhoai): khảo sát thuộc tính hạ tầng và bảng ánh xạ"
```

---

### Task 2: Sinh mã lô (hàm thuần, có test)

**Files:**
- Create: `scripts/songkhoai_keys.py`
- Test: `scripts/test_songkhoai_keys.py` (Python `unittest`, không nằm trong `npm test`; JSON đầu ra được kiểm bằng Node ở Task 4)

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
BOUNDARY_TABLE = "qhpk_kcn_amata_ranhgioiquyhoach_a"  # 3 bảng ranh giới trùng nhau (lệch < 1 m), xem mục Điều chỉnh 7
ROADS_TABLE = "qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongbo_l"
PREC = 5

# Ánh xạ từ docs/twin-songkhoai-hatang-attrs.md (Task 1). Mỗi mục: (bảng, t, p, where hoặc None).
# where là điều kiện SQL cố định (không lấy từ input ngoài), vd. "loaicongtrinh = 'Trạm biến áp'".
# Một bảng có thể xuất hiện nhiều lần với where khác nhau (tách TBA khỏi công trình điện khác).
HT_MAP = []  # Task 1 điền. Bắt buộc có ít nhất một mục t='tba' và một mục t='xlnt'.

# Cột đường quy hoạch -> tên thuộc tính đường Phú Hà (Task 1 Step 3b). Cột không có thì bỏ khỏi dict.
ROAD_COLS = {}  # vd. {"ten": "ten", "phanloai": "phanloai", "dorong": "dorongld"}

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

def build_boundary(cur):
    cur.execute(sql.SQL("select st_asgeojson(st_multi(st_union(st_buffer(geom, 0))), %s) from geogis.{}")
                .format(sql.Identifier(BOUNDARY_TABLE)), (PREC,))
    return json.loads(cur.fetchone()[0])  # MultiPolygon 4 mảnh, ~6,87 km²

def build_roads(cur):
    cols = list(ROAD_COLS)
    sel = sql.SQL(", ").join([sql.SQL("st_asgeojson(geom, %s)")] + [sql.Identifier(c) for c in cols])
    cur.execute(sql.SQL("select {} from geogis.{}").format(sel, sql.Identifier(ROADS_TABLE)), (PREC,))
    out = []
    for row in cur.fetchall():
        props = {ROAD_COLS[c]: v for c, v in zip(cols, row[1:]) if v is not None}
        out.append({"type": "Feature", "geometry": json.loads(row[0]), "properties": props})
    return out

def build_ht(cur):
    lines, points, ngam = [], [], []
    for table, t, p, where in HT_MAP:
        q = sql.SQL("select st_asgeojson(geom, %s) from geogis.{}").format(sql.Identifier(table))
        if where:
            q = q + sql.SQL(" where ") + sql.SQL(where)
        cur.execute(q, (PREC,))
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
    boundary = build_boundary(cur)
    roads = build_roads(cur)
    conn.close()
    for t in ("tba", "xlnt"):
        if not any(p["t"] == t for p in ht["points"]):
            sys.exit(f"Thiếu điểm hạ tầng t='{t}': kiểm lại HT_MAP (Task 1)")

    sites = {
        "title": "KCN SÔNG KHOAI · DIGITAL TWIN",
        "name": "KCN Sông Khoai",
        "boundary": boundary,
        "lots": {"type": "FeatureCollection", "features": lots},
        "roads": roads,
        "gates": [], "cameras": [], "parking": [], "smoke": [],
        "stats": {"lotFeatures": len(lots), "lotKeys": len(set(keys)), "water": n_water,
                  "generated": sum(1 for f in lots if f["properties"]["generated"]),
                  "roads": len(roads)},
    }
    OUT_SITES.write_text(json.dumps(sites, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    OUT_HT.write_text(json.dumps(ht, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(json.dumps(sites["stats"], ensure_ascii=False))
    print(f"hatang: lines={len(ht['lines'])} points={len(ht['points'])}")

if __name__ == "__main__":
    main()
```

Ghi chú bắt buộc đọc trước khi chạy:
- `HT_MAP` và `ROAD_COLS` đang rỗng. Phải điền từ Task 1. `HT_MAP` rỗng thì script dừng ở kiểm `tba`/`xlnt`.
- `where` trong `HT_MAP` ghép thẳng vào SQL. Chỉ dùng chuỗi hằng viết tay trong file này, không nhận từ ngoài.
- Ranh giới: `st_union` gộp 4 hàng thành một MultiPolygon. Không dùng `coordinates[0][0]` khi dựng khu (chỉ lấy mảnh đầu).
- `solarMWp` không có: không file nào trong `src/twin/` đọc trường này.
- Trùng mã đã được kiểm trong `assign_keys` (Task 2), không kiểm lại ở đây.
- Mã lô trùng giữa các feature (cùng `kyhieu`, nhiều mảnh) là bình thường: `collectLots` gộp theo khoá. `lotKeys` trong stats đo số khoá, `lotFeatures` đo số feature.
- Dung lượng: `st_asgeojson(geom, 5)` làm tròn 5 chữ số. Lô dùng `wfs_lots()` gọi WFS đầy đủ (không dùng `propertyName`, vì cần geometry).

- [ ] **Step 2: Điền `HT_MAP` từ Task 1, rồi chạy**

Run: `SK_DB_PASSWORD='<mật khẩu>' python -X utf8 scripts/build_songkhoai_data.py`
Expected: in `{"lotFeatures": 245, "lotKeys": <n>, "water": 48, "generated": 108, "roads": <n>}` (`lotFeatures` phải là 245. Nếu khác, dừng và báo lại), và `hatang: lines=… points=…` với số > 0.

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

test('có trạm biến áp và trạm XLNT (module Năng lượng, Môi trường, Tự chạy cần)', () => {
  assert.ok(ht.points.some(p => p.t === 'tba'), 'thiếu tba');
  assert.ok(ht.points.some(p => p.t === 'xlnt'), 'thiếu xlnt');
});

test('ranh giới là MultiPolygon 4 mảnh', () => {
  assert.equal(sites.boundary.type, 'MultiPolygon');
  assert.equal(sites.boundary.coordinates.length, 4);
});
```

- [ ] **Step 2: Chạy**

Run: `node --test test/songkhoai-data.test.mjs`
Expected: PASS 6 test. Nếu test "245 feature" fail, không sửa test. Quay lại Task 3.

Lưu ý: test này đọc file sinh ra, nên `npm test` (`node --test "test/*.test.mjs"`) sẽ fail nếu chưa chạy Task 3. Thứ tự task bảo đảm điều đó.

- [ ] **Step 3: Commit**

```bash
git add test/songkhoai-data.test.mjs
git commit -m "test(songkhoai): kiểm dữ liệu lô và hạ tầng sinh ra"
```

---

### Task 5: (Đã bỏ) Ranh giới khu

Đã kiểm lúc rà plan: ba bảng ranh giới trùng nhau (4 polygon, 6,87 km², lệch < 1 m). Ranh giới sinh ở Task 3 (`build_boundary`). Không còn quyết định cần hỏi. Giữ số task để các tham chiếu không lệch.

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

const mk = () => makeSim({ features, keyField: 'kyhieu', infra: ht, sites, seed: 'songkhoai', field: 'phanloai' });
const DAY = 24 * 3600e3, T0 = Date.UTC(2026, 10, 1);

test('không có camera giả: camerasTotal = 0', () => {
  const snap = mk().snapshot(Date.UTC(2026, 10, 27, 5, 0));
  assert.equal(snap.security.camerasTotal, 0);
  assert.equal(snap.security.camerasOnline, 0);
});

test('không có đầu báo khói thì không có cảnh báo khói, quét 30 ngày theo bước 10 phút', () => {
  const sim = mk();
  for (let t = T0; t < T0 + 30 * DAY; t += 10 * 60e3) assert.deepEqual(sim.snapshot(t).security.smoke, [], `khói lúc ${new Date(t).toISOString()}`);
});

test('mô phỏng chạy được, có lô cho thuê, lô CN có trạng thái', () => {
  const sim = mk();
  const lots = sim.lots;                               // mảng, có leasable (getter, sim.js:331)
  assert.ok(lots.length > 0);
  assert.ok(lots.some(l => l.leasable && l.key.startsWith('CN')));
  const snap = sim.snapshot(Date.UTC(2026, 10, 27, 5, 0));
  assert.ok(Object.keys(snap.lots).length > 0);        // snapshot.lots là object theo mã lô
});

test('lô phân loại đúng theo phanloai', () => {
  const byKey = Object.fromEntries(mk().lots.map(l => [l.key, l.cat]));
  const cn = Object.keys(byKey).find(k => k.startsWith('CN-'));
  const cd = Object.keys(byKey).find(k => k.startsWith('CD-'));
  assert.equal(byKey[cn], 'industrial');
  assert.equal(byKey[cd], 'buffer');
});
```

Các tên trường đã kiểm khi rà plan: `snapshot().security.{camerasTotal, camerasOnline, smoke}` (`sim.js:324`), `snapshot().lots` là object theo mã (`sim.js:292-296`), `sim.lots` là mảng có `key, cat, leasable` (`sim.js:139-140, 331`). `categorize` trả `industrial` cho "Đất sản xuất công nghiệp, kho bãi" và `buffer` cho "Đất cây xanh chuyên dụng" (đã chạy thử).

- [ ] **Step 3: Chạy, thấy fail**

Run: `node --test test/songkhoai-twin.test.mjs`
Expected: FAIL 2 test: `camerasTotal` = 12 (camera giả từ `cameraIds`) và có khói ở một số ngày (`security()` sinh khói 40% số ngày).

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

- [ ] **Step 4b: Tắt khói khi không có đầu báo**

Trong `src/twin-songkhoai/sim.js`, hàm `security(c, t)` (dòng 269-276), sửa dòng tính `smoke`:

```js
    const detectors = (sites?.smoke || []).length > 0;
    const smoke = detectors && has && op.length && mins >= start && mins < start + 20 ? [op[pick % op.length]] : [];
```

Giữ nguyên các lời gọi `r()` phía trên (thứ tự rút số ngẫu nhiên không đổi, để khi có đầu báo thì kết quả cùng seed khớp với Phú Hà).

- [ ] **Step 5: Chạy lại, phải pass**

Run: `node --test test/songkhoai-twin.test.mjs`
Expected: PASS 4 test.

- [ ] **Step 6: Đổi comment đầu file**

Sửa dòng 1 `src/twin-songkhoai/index.js`:

```js
// Chế độ twin KCN Sông Khoai (bản sao của src/twin/ cho Phú Hà): sim + dòng cảnh báo + HUD big screen, cập nhật mỗi giây.
```

- [ ] **Step 7: Commit**

```bash
git add src/twin-songkhoai test/songkhoai-twin.test.mjs
git commit -m "feat(songkhoai): bản sao module twin, không tạo camera và khói giả"
```

---

### Task 7: Nối vào `main.js`, theo quy hoạch đang nạp

**Files:**
- Modify: `index.html` (thêm nút `#btnExampleSK`)
- Modify: `src/main.js` (import dòng 3 và 15-28, PRESETS 189-196, bản ghi 197-222, twin 243-269, loadLanduse 419-427, reimport 444-449, luRemove 518, build 715)
- Test: `test/songkhoai-twin.test.mjs`

Mọi số dòng dưới đây là của `src/main.js` lúc rà plan (sau khi có phần WMS chưa commit). Nếu Task 0 làm lệch dòng, tìm theo nội dung trích dẫn, không theo số.

Nguyên tắc: hành vi Phú Hà không đổi. Mọi chỗ hiện so sánh `=== 'phuha'` hoặc gọi thẳng module `./twin/` được chuyển sang tra theo id quy hoạch.

- [ ] **Step 1: Test `planId` cho tên file Sông Khoai**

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
Expected: PASS (logic `planId` hiện có đã đúng). Đây là test giữ hành vi, không phải test đỏ trước.

- [ ] **Step 2: Import dữ liệu, module twin, CSS**

Dòng 3, ngay sau `import './twin/hud.css';`, thêm:

```js
import './twin-songkhoai/hud.css'; // CSS riêng của bản sao (nhãn GIẢ LẬP, Task 8). Class trùng với twin/hud.css là chủ ý.
```

Sau `import { mountSongKhoai } from './songkhoai.js';` thêm:

```js
import skSites from './assets/songkhoai-sites.json';
import skHT from './assets/songkhoai-hatang.json';
```

Thay dòng 25 `import { enterTwin, exitTwin, twinActive } from './twin/index.js';` bằng:

```js
import * as twinPh from './twin/index.js';
import * as twinSk from './twin-songkhoai/index.js';
const TWINS = { phuha: twinPh, songkhoai: twinSk };             // id quy hoạch -> module twin
const twinActive = () => twinPh.twinActive() || twinSk.twinActive();
const exitTwin = () => { twinPh.exitTwin(); twinSk.exitTwin(); }; // module nào đang chạy thì nó tự thoát
```

Giữ tên `exitTwin` và `twinActive` để các chỗ gọi ở dòng 219, 245, 518, 573, 715 không phải sửa. `exitTwin()` của module không chạy là no-op: kiểm `src/twin/index.js:284` (`export function exitTwin`) có `if (!active) return` ở đầu. Nếu không có, thêm vào **bản sao** và báo lại (không sửa `src/twin/`).

- [ ] **Step 3: Preset Sông Khoai**

Thay `PRESETS` (dòng 189-196) bằng:

```js
const PRESETS = {
  phuha: rec => ({
    ...fromGeoJSON(phuha.name, rec.features, phuha.roads, {
      rails: phuha.rails, lamps: phuha.lamps.map(f => f.geometry.coordinates), utilities: phuhaHT,
    }), id: 'phuha', boundary: phuha.boundary,
  }),
  songkhoai: rec => ({
    ...fromGeoJSON(skSites.name, rec.features, skSites.roads, { utilities: skHT }),
    id: 'songkhoai', boundary: skSites.boundary,
  }),
};
```

`fromGeoJSON(name, polygonFeatures, lines, extras)` (`src/landuse.js:112`): `rec.features` là Feature GeoJSON có `geometry`, giống `phuha.landuse`.

- [ ] **Step 4: Bản ghi chỉnh tay theo id**

Thay khối từ `let planRec = null;` (dòng 200) đến hết `async function phuhaRec() {...}` (dòng 210) bằng:

```js
const planRecs = new Map(); // id quy hoạch -> bản ghi đang dùng (chung đối tượng với twin.rec): buildScene đọc overrides + catalog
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

`field: 'phanloai'` cho Sông Khoai: `kyhieu` của Sông Khoai là mã (`CN-01`), `categorize({kyhieu:'CN-01'}, 'kyhieu')` trả `other`, còn `categorize({phanloai: 'Đất sản xuất công nghiệp, kho bãi'}, 'phanloai')` trả `industrial` (đã chạy thử khi rà plan).

- [ ] **Step 5: `replacePlan` thay `replacePhuHa`**

Thay hàm `replacePhuHa` (dòng 215-226) bằng:

```js
/**
 * Thay bản ghi quy hoạch (nhập lại SHP / nhập JSON): lưu, dựng lại cảnh, đang twin thì vào lại với bản mới.
 * Lưu hỏng: vẫn áp bản ghi trong phiên, báo đỏ và trả false.
 */
async function replacePlan(rec) {
  const lu = PRESETS[rec.id](rec); // dựng thử trước: hỏng thì ném lỗi, chưa lưu / chưa thay gì
  const saved = await (await planStore).put(rec).then(() => true, e => (console.warn(e), false));
  planRecs.set(rec.id, rec);
  const wasTwin = twinActive();
  await loadLanduse(null, null, lu);
  if (wasTwin) await startTwin(); // vào twin ẩn toast ⇒ báo sau
  if (!saved) toast(UNSAVED, true, 10000);
  return saved;
}
```

Nếu thân hàm hiện tại khác đoạn trên ngoài 2 dòng `PRESETS.phuha(rec)` và `planRec = rec;`, giữ phần khác, chỉ đổi 2 dòng đó.

Đổi `presetOf` (dòng ~225):

```js
const presetOf = async id => PRESETS[id]?.(await planRec(id));
```

Đổi `reimportPhuHa` (dòng 444-449): `await phuhaRec()` → `await planRec('phuha')`, `replacePhuHa(rec)` → `replacePlan(rec)`. Nhập lại SHP chỉ hỗ trợ Phú Hà như cũ (dòng 421 giữ `=== 'phuha'`). Sông Khoai lấy dữ liệu từ script build, không nhập lại SHP.

- [ ] **Step 6: Twin theo quy hoạch**

Thay dòng 243-245:

```js
// ================= Chế độ twin (Phú Hà, Sông Khoai) =================
const TWIN_DATA = {
  phuha: () => ({ infra: phuhaHT, sites: phuhaTwin }),
  songkhoai: () => ({ infra: skHT, sites: skSites }),
};
const canTwin = () => !!TWINS[state.landuse?.id] && !!state.model && !!state.last?.proj;
function syncTwinBtn() {
  const b = $('btnTwin');
  b.hidden = !canTwin() || twinActive();
  b.textContent = state.landuse?.id === 'songkhoai' ? 'Twin Sông Khoai' : 'Twin';
}
```

Trong `startTwin` (dòng 246-269), thay 3 dòng đầu của lời gọi:

```js
async function startTwin() {
  if (!canTwin()) return;
  const id = state.landuse.id;
  const c = state.center || { lat: 20.81, lon: 105.87 };
  exitTwin(); // đổi từ twin này sang twin kia: không để HUD cũ
  TWINS[id].enterTwin({
    world, store: await planStore, rec: await planRec(id), proj: state.last.proj, ...TWIN_DATA[id](), camImg: { cam1, cam2, cam3, cam4 },
    lat: c.lat, lon: c.lon, onRebuild: rebuildScene, onReplace: replacePlan, getWeather: () => state.weather,
```

Phần `onClock(t) {...}` và `onLayout(on) {...}` giữ nguyên.

Dòng 427: `if (lu.id !== 'phuha') exitTwin(); // twin chỉ cho Phú Hà` → `if (!TWINS[lu.id]) exitTwin(); // twin chỉ cho quy hoạch có module twin`.

Dòng ~881: `const rec = lu.id === 'phuha' ? planRec : null;` → `const rec = planRecs.get(lu.id) ?? null; // chỉnh tay + bảng cấu hình mẫu (quy hoạch có bản ghi)`.

Tìm còn sót: `grep -n "phuhaRec\|replacePhuHa\|planRec\b[^(s]" src/main.js` phải không còn kết quả (ngoài định nghĩa `planRec(id)` và `planRecs`).

- [ ] **Step 7: Nút nạp Sông Khoai**

`index.html`, ngay sau dòng `#btnExamplePh`:

```html
      <button class="btn btn--ghost" id="btnExampleSK" type="button" title="Quy hoạch phân khu KCN Sông Khoai 1/2000: dựng cả khu rồi vào twin">KCN Sông Khoai</button>
```

`src/main.js`, ngay sau handler `#btnExamplePh` (dòng 234-241):

```js
$('btnExampleSK').addEventListener('click', async () => {
  await loadLanduse(null, null, await presetOf('songkhoai'));
  // ranh giới là MultiPolygon 4 mảnh rời: vạch đường bao từ các lô như "Dựng cả khu", không lấy mảnh đầu
  map2d.setRing(planOutline(state.landuse.features));
  await build();
  if (canTwin()) startTwin();
});
```

`planOutline` đã được import ở dòng 14. Diện tích bao các lô ≈ 17 km² (bbox), dưới `MAX_KM2_PLAN = 40`.

Đổi nhãn nút WMS để khỏi trùng: `#btnSongKhoai` → nội dung `Lớp Sông Khoai` (giữ `id`).

- [ ] **Step 8: Build, test, chạy thử bằng tay**

Run: `npm run build && npm test`
Expected: build không lỗi; 44 test cũ + test Sông Khoai pass.

Run: `node test/twin-e2e.mjs`
Expected: pass như trước (Phú Hà không đổi hành vi). Fail thì dừng, so `git diff src/main.js`.

- [ ] **Step 9: Commit**

```bash
git add index.html src/main.js test/songkhoai-twin.test.mjs
git commit -m "feat(songkhoai): nút KCN Sông Khoai, chọn twin và bản ghi theo quy hoạch"
```

---

### Task 8: Nhãn "GIẢ LẬP" và "Chưa có dữ liệu"

**Files:**
- Modify: `src/twin-songkhoai/hud.js` (dòng 40, 77-89, 114)
- Modify: `src/twin-songkhoai/hud.css`

Không đụng `src/twin/hud.js`.

- [ ] **Step 1: Nhãn GIẢ LẬP cạnh tiêu đề**

`src/twin-songkhoai/hud.js:114` hiện là `h('div', 'twin-title', title, hdr);`. Thêm ngay sau:

```js
    h('span', 'twin-sim-tag', 'GIẢ LẬP · số liệu mô phỏng', hdr);
```

`h(tag, cls, text, parent)` định nghĩa ở `hud.js:94`, gán `textContent` (không phải HTML).

Cuối `src/twin-songkhoai/hud.css`:

```css
.twin-sim-tag { font-size: 11px; letter-spacing: .08em; color: #f59e0b; border: 1px solid #f59e0b; border-radius: 4px; padding: 1px 6px; margin-left: 8px; align-self: center; }
```

- [ ] **Step 2: "Chưa có dữ liệu" khi không có camera, cổng, bãi xe, đầu báo**

Thêm hằng sau dòng 8 (`const f0 = ...`):

```js
const NO_DATA = 'Chưa có dữ liệu';
const orNoData = (n, fmt) => (n > 0 ? fmt : () => NO_DATA);
```

Thay `camRow` (dòng 40):

```js
const camRow = ['row', 'Camera hoạt động', s => (s.security.camerasTotal ? `${f0(s.security.camerasOnline)}/${f0(s.security.camerasTotal)}` : NO_DATA), String];
```

Trong `security` (dòng 77): mục lớn `['big', s => s.security.camerasOnline, 'đang hoạt động', f0]` đổi thành:

```js
['big', s => (s.security.camerasTotal ? s.security.camerasOnline : NO_DATA), 'đang hoạt động', v => (typeof v === 'number' ? f0(v) : v)]
```

Dòng 82 (`'Đầu báo cháy'`): đổi `f0` của hàng "Đang giám sát" thành `v => (v > 0 ? f0(v) : NO_DATA)`.

Trong `traffic` (dòng 88): mục `'Bãi đỗ'` big đổi thành:

```js
['big', (s, c) => (c.sites?.parking?.length ? s.traffic.parkingFreePct : NO_DATA), '% còn trống', v => (typeof v === 'number' ? f0(v) : v)]
```

Hàng `'Cổng ra vào'` (dòng 89) dùng `list`: danh sách rỗng hiện `twin-empty` "Không có" (`hud.js:264`). Đổi chữ đó **chỉ trong bản sao**: `h('div', 'twin-empty', 'Không có', body)` → `h('div', 'twin-empty', NO_DATA, body)`.

`orNoData` không dùng ở các bước trên thì xoá, tránh code chết.

- [ ] **Step 3: Test trong Node**

`hud.js` dùng `document`, không chạy được trong `node --test` không có DOM. Kiểm qua E2E ở Task 9. Chỉ build ở đây:

Run: `npm run build`
Expected: không lỗi.

- [ ] **Step 4: Commit**

```bash
git add src/twin-songkhoai/hud.js src/twin-songkhoai/hud.css
git commit -m "feat(songkhoai): nhãn GIẢ LẬP, hiện Chưa có dữ liệu cho camera/cổng/bãi xe/đầu báo"
```

---

### Task 9: E2E Chromium

**Files:**
- Create: `test/songkhoai-e2e.mjs`

- [ ] **Step 1: Viết E2E** theo `test/twin-e2e.mjs`:

Dùng cùng cách phục vụ trang như `test/twin-e2e.mjs:12-18`: trả `dist/index.html` ở `http://tinymap.test/`, chặn mọi request khác. Không dùng `file://`: `page.route` không chặn được request từ trang `file://` một cách tin cậy, và test cũ đã dùng cách này.

```js
// Kiểm thử đầu-cuối twin Sông Khoai (Chromium headless, chặn mọi mạng ngoài).
// npm run build && node test/songkhoai-e2e.mjs
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const OUT = 'test/out';
mkdirSync(OUT, { recursive: true });
const html = readFileSync('dist/index.html');
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
await page.route('**/*', route => {
  const url = route.request().url();
  if (url.startsWith('http://tinymap.test/')) return route.fulfill({ body: html, contentType: 'text/html; charset=utf-8' });
  return route.abort('internetdisconnected'); // ô nền, WMS, Overpass, Nominatim, Open-Meteo, font...
});
await page.goto('http://tinymap.test/?noauto&test');
await page.waitForTimeout(800);

await page.click('#btnExampleSK');
await page.waitForSelector('#twinHud:not([hidden]) .twin-panel', { timeout: 120000 });
assert.match(await page.textContent('#twinHud .twin-title'), /SÔNG KHOAI/);
assert.match(await page.textContent('#twinHud'), /GIẢ LẬP/);
await page.screenshot({ path: `${OUT}/songkhoai-twin.png` });

await page.click('.twin-modules [data-module="security"]');
await page.waitForTimeout(1500);
const sec = await page.textContent('#twinHud');
assert.match(sec, /Chưa có dữ liệu/, 'An ninh: thiếu Chưa có dữ liệu');
assert.ok(!/\bC-\d\d\b/.test(sec), 'An ninh: có mã camera giả');
assert.ok(!/Báo khói tại lô/.test(await page.textContent('.twin-strip')), 'có cảnh báo khói dù không có đầu báo');
await page.screenshot({ path: `${OUT}/songkhoai-security.png` });

await page.click('.twin-modules [data-module="traffic"]');
await page.waitForTimeout(1500);
assert.match(await page.textContent('#twinHud'), /Chưa có dữ liệu/, 'Giao thông: thiếu Chưa có dữ liệu');

await page.click('.twin-modules [data-module="energy"]');
await page.waitForTimeout(1500);
assert.ok(await page.$$eval('.twin-tba__r', rs => rs.length) > 0, 'Năng lượng: không có TBA');
await page.screenshot({ path: `${OUT}/songkhoai-energy.png` });

await page.click('#twinExit');
assert.ok(await page.$eval('#twinHud', e => e.hidden), 'Thoát twin không chạy');
assert.equal(await page.textContent('#btnTwin'), 'Twin Sông Khoai');

assert.deepEqual(errors.filter(e => !/net::ERR_|Failed to load resource|Open-Meteo|Failed to fetch/i.test(e)), [], 'lỗi console: ' + errors.join(' | '));
console.log('songkhoai e2e OK');
await browser.close();
```

Các selector đã kiểm khi rà plan: `.twin-title` (`src/twin/hud.js:114`), `.twin-modules [data-module=…]`, `.twin-panel`, `.twin-strip`, `#twinExit` (dùng trong `test/twin-e2e.mjs`), `.twin-tba__r` (`hud.js` kind `tba`). Bộ lọc lỗi console giống `test/twin-e2e.mjs:29`.

Kiểm "không có khói" trên dải cảnh báo chỉ đúng ở thời điểm chạy test. Bảo đảm thật nằm ở unit test quét 30 ngày (Task 6).

- [ ] **Step 2: Chạy**

Run: `npm run build && node test/songkhoai-e2e.mjs`
Expected: `songkhoai e2e OK`, ảnh `test/out/songkhoai-{twin,security,energy}.png`.

- [ ] **Step 3: Xem ảnh** và xác nhận: tiêu đề Sông Khoai, nhãn GIẢ LẬP, lô tô màu trong 3D, đường quy hoạch có, ống hạ tầng có, các mục camera/cổng/bãi xe ghi "Chưa có dữ liệu".

- [ ] **Step 4: Commit**

```bash
git add test/songkhoai-e2e.mjs
git commit -m "test(songkhoai): E2E twin Sông Khoai trên Chromium headless"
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
- Thêm mục "Demo digital twin KCN Sông Khoai" ngắn gọn: cách vào (nút **KCN Sông Khoai** dựng cả khu và vào twin; nút **Lớp Sông Khoai** bật lớp WMS 2D), ghi rõ "số liệu GIẢ LẬP", chưa có cổng/camera/bãi xe/đầu báo, cách sinh lại dữ liệu (`SK_DB_PASSWORD=… python -X utf8 scripts/build_songkhoai_data.py`).
- Thêm `npm run test:e2e:sk` vào `package.json` scripts: `"test:e2e:sk": "node test/songkhoai-e2e.mjs"`.

- [ ] **Step 3: Cập nhật spec** cho đúng các điểm 1-15 trong mục "Điều chỉnh so với spec" ở đầu plan.

- [ ] **Step 4: Chạy toàn bộ kiểm thử**

Run: `npm test && node test/songkhoai-e2e.mjs && node test/twin-e2e.mjs`
Expected: mọi test pass. Nếu `twin-e2e.mjs` fail, dừng: có thể đã đụng twin Phú Hà.

- [ ] **Step 5: Commit**

```bash
git add README.md package.json docs/superpowers/specs/2026-11-27-twin-songkhoai-design.md
git commit -m "docs(songkhoai): dung lượng thật, hướng dẫn, đồng bộ spec"
```

---

## Checklist tự rà (self-review)

**Độ phủ spec:**
- Mục 1 mục tiêu → Task 3, 6, 7, 8.
- Mục 2 quyết định (bản sao riêng, đủ module, sinh mã, để trống camera) → Task 6, 2, 6 step 2–5.
- Mục 3.1 lô → Task 2, 3. Mục 3.2 hạ tầng → Task 1, 3. Mục 3.3 ranh giới → Task 3 (`build_boundary`), Task 5 đã bỏ. Mục 3.4 WMS → Task 0.
- Mục 4 dữ liệu sinh lúc build → Task 2, 3. Mục 4.2 mã lô (có sửa) → Task 2.
- Mục 5 kiến trúc → Task 6, 7, 8.
- Mục 6 dung lượng → Task 10.
- Mục 7 kiểm thử → Task 4, 6, 7, 9.
- Mục 8 rủi ro → Task 1 (dừng khi thiếu TBA/XLNT), Task 8 (GIẢ LẬP, Chưa có dữ liệu).

**Placeholder có chủ đích** (chặn bởi dữ liệu chưa khảo sát, không phải thiếu thiết kế): `HT_MAP` và `ROAD_COLS` trong Task 3, điền từ kết quả Task 1. Script tự dừng nếu `HT_MAP` không cho ra `tba` và `xlnt`.

**Nhất quán tên:** `planRec(id)`, `planRecs`, `SEED_RECS`, `PRESETS`, `TWINS`, `TWIN_DATA`, `replacePlan` (Task 7). `exitTwin`/`twinActive` giữ tên trong `main.js` nhưng là hàm bọc cả hai module. `songkhoai` là id xuyên suốt (`planId`, `SEED_RECS`, `PRESETS`, `TWINS`, `TWIN_DATA`, khoá IndexedDB). Nút: `#btnExampleSK` nạp quy hoạch và vào twin; `#btnSongKhoai` (nhãn "Lớp Sông Khoai") bật lớp WMS.

**Chưa giải quyết trong plan này:**
- Loại hạ tầng `t` mới ngoài tập đã có (Task 1) cần sửa `src/scene/utilities.js`. Không bao gồm; nếu xảy ra, dừng và báo lại.
- Nhập lại SHP cho Sông Khoai: không hỗ trợ (dữ liệu từ script build). `planId('Sông Khoai.zip')` ra `songkhoai` nhưng `loadLanduse` chỉ nhập lại cho `phuha`.
- `dist/index.html` lớn hơn 3 MB là chấp nhận được (người dùng đã đồng ý).
