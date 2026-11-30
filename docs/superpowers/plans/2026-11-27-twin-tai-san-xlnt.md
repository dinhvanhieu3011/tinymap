# Twin KCN Phú Hà: module Tài sản (trạm XLNT) — kế hoạch triển khai

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Thêm module "Tài sản" vào twin Phú Hà. Module có mô hình giả lập trạm XLNT trên lô HTKT-01 và 3 tab BIM (LOIN) / Tài sản (bảo trì) / Cảm biến. Có kịch bản máy thổi khí MTK-02 quá hạn bảo trì và rung tăng, sinh cảnh báo.

**Architecture:**
- Dữ liệu giả nằm trong `src/assets/phuha-xlnt.json`.
- Ba mô-đun thuần logic trong `src/twin/asset/`: `loin.js`, `maint.js`, `sensors.js`. Kiểm bằng `node --test`.
- `sim.snapshot(t)` có thêm `assets` và `assetsDue`. Nhờ vậy cảnh báo, tua 24 giờ và tour dùng lại cơ chế sẵn có.
- `model.js` dựng mô hình three.js. `panel.js` dựng thẻ cấu kiện ở cột phải HUD.
- Nhiễu tất định tách sang `src/twin/noise.js`, để `sensors.js` và `sim.js` dùng chung mà không import vòng.

**Tech Stack:** JS thuần (ES module), three.js 0.186, `node:test`, Playwright (e2e), esbuild (build một file `dist/index.html` < 3 MB).

**Spec:** `docs/superpowers/specs/2026-11-27-twin-tai-san-xlnt-design.md`

**Lưu ý cho người thực hiện:**
- **Mã của người dùng chưa commit:** `src/main.js` và `index.html` đang có sửa đổi chưa commit của người dùng. Khi commit `src/main.js`, dùng `git add -p src/main.js` và chỉ chọn hunk của task. Không commit `index.html`.
- **Chạy lệnh từ thư mục gốc** `d:\Work\tinymap`.
- **Kiểm thử:**
  - Unit: `npm test`. Mốc hiện tại: 44 test đạt.
  - E2E: `npm run build && npm run test:e2e`.
- **Quy ước mã:** chú thích tiếng Việt; chữ từ dữ liệu ghi bằng `textContent`, không dùng `innerHTML`; không dùng `Math.random`.

---

## Cấu trúc tệp

| Tệp | Trách nhiệm |
|---|---|
| `src/assets/phuha-xlnt.json` (mới) | 19 cấu kiện giả, đường ống, kịch bản (máy chính / máy dự phòng) |
| `src/twin/noise.js` (mới) | `bucketVal`, `noise`: nhiễu mượt tất định. Chuyển nguyên từ `sim.js` |
| `src/twin/asset/loin.js` (mới) | `checkLoin`, `loinSummary` |
| `src/twin/asset/maint.js` (mới) | `dayVN`, `dueInfo`, `workOrders`, `maintSummary`, `incidentOrder` |
| `src/twin/asset/sensors.js` (mới) | `VIB`, `DO_MIN`, `LEVEL_MAX`, `cyclePhase`, `plantState` |
| `src/twin/asset/model.js` (mới) | `buildPlant(plant, proj)` → `{ group, meshes, pick, select, tint, center, dispose }` |
| `src/twin/asset/panel.js` (mới) | `makeAssetPanel(twin, plant)` → thẻ cấu kiện 3 tab |
| `src/twin/sim.js` | Nhận `plant`, thêm `assets`, `assetsDue` vào snapshot, thêm `assetsAt(t)` |
| `src/twin/events.js` | Cảnh báo loại `asset`, `asset-due` |
| `src/landuse.js` | `planLandUse({ skipLots })` |
| `src/scene/world.js` | Dựng và bấm chọn mô hình trạm, `onPlantPick` |
| `src/main.js` | Nạp JSON, truyền `skipLots`, `plant` |
| `src/twin/hud.js`, `src/twin/hud.css` | Module "Tài sản", 3 bảng cột trái, CSS thẻ |
| `src/twin/index.js` | Nối module, chọn cấu kiện, cảnh báo, ghim |
| `src/twin/editor.js` | Nút "Mở mô hình công trình" trên thẻ lô HTKT-01 |
| `src/twin/tour.js` | 2 điểm dừng mới |
| `test/asset.test.mjs` (mới) | Unit test các phần trên |
| `test/twin-e2e.mjs`, `README.md` | E2E, tài liệu |

### Task 1: Tách nhiễu tất định ra `noise.js`

**Files:**
- Create: `src/twin/noise.js`
- Modify: `src/twin/sim.js` (khối "nhiễu mượt xác định", khoảng dòng 58–71)
- Test: `test/asset.test.mjs`

- [ ] **Step 1: Viết test hỏng**

Tạo `test/asset.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { noise, bucketVal } from '../src/twin/noise.js';

export const plant = JSON.parse(readFileSync(new URL('../src/assets/phuha-xlnt.json', import.meta.url), 'utf8'));

test('noise: tất định, trong [0,1], liên tục', () => {
  const t = Date.UTC(2026, 5, 15, 3);
  assert.equal(noise('s', 'k', t, 10), noise('s', 'k', t, 10));
  assert.equal(bucketVal('s', 'k', 5), bucketVal('s', 'k', 5));
  for (let m = 0; m < 120; m += 7) { const v = noise('s', 'k', t + m * 60e3, 10); assert.ok(v >= 0 && v <= 1); }
  assert.ok(Math.abs(noise('s', 'k', t, 10) - noise('s', 'k', t + 1000, 10)) < 0.01);
});
```

Lưu ý: dòng `plant` đọc `src/assets/phuha-xlnt.json`. Tệp này tạo ở Task 2, nên tạm thời tạo tệp rỗng `{"elements":[]}` để Task 1 chạy được. Task 2 sẽ ghi đè.

```bash
echo '{"elements":[]}' > src/assets/phuha-xlnt.json
```

- [ ] **Step 2: Chạy test, phải hỏng**

Run: `node --test test/asset.test.mjs`
Expected: FAIL, `Cannot find module ... src/twin/noise.js`

- [ ] **Step 3: Tạo `src/twin/noise.js`**

```js
// Nhiễu mượt tất định dùng chung (sim KCN, cảm biến tài sản): cùng seed + key + thời điểm ⇒ cùng số. Không dùng Math.random.
import { rng, hashSeed } from '../geo.js';

const MIN = 60000;
const cache = new Map();

/** Giá trị 0..1 cố định của một bucket (seed, key, chỉ số b). */
export function bucketVal(seed, key, b) {
  const id = `${seed}:${key}:${b}`;
  let v = cache.get(id);
  if (v === undefined) { const r = rng(hashSeed(id)); r(); v = r(); cache.set(id, v); }
  return v;
}
/** Nhiễu 0..1 liên tục theo thời gian: nội suy mượt giữa hai bucket `stepMin` phút. */
export function noise(seed, key, tMs, stepMin) {
  const x = tMs / (stepMin * MIN), b = Math.floor(x), f = x - b, s = f * f * (3 - 2 * f);
  const a = bucketVal(seed, key, b);
  return a + (bucketVal(seed, key, b + 1) - a) * s;
}
```

- [ ] **Step 4: Sửa `src/twin/sim.js` dùng `noise.js`**

Xoá các dòng sau trong `src/twin/sim.js` (ngay sau dòng `// ---------------- nhiễu mượt xác định ----------------`):

```js
const cache = new Map();
function bucketVal(seed, key, b) {
  const id = `${seed}:${key}:${b}`;
  let v = cache.get(id);
  if (v === undefined) { const r = rng(hashSeed(id)); r(); v = r(); cache.set(id, v); }
  return v;
}
/** Nhiễu 0..1 liên tục theo thời gian: nội suy mượt giữa hai bucket `stepMin` phút. */
function noise(seed, key, tMs, stepMin) {
  const x = tMs / (stepMin * MIN), b = Math.floor(x), f = x - b, s = f * f * (3 - 2 * f);
  const a = bucketVal(seed, key, b);
  return a + (bucketVal(seed, key, b + 1) - a) * s;
}
```

Thêm vào khối import đầu tệp, sau dòng `import { rush } from '../scene/traffic.js'; ...`:

```js
import { bucketVal, noise } from './noise.js';
```

- [ ] **Step 5: Chạy toàn bộ test**

Run: `npm test`
Expected: PASS, 45 test (44 cũ + 1 mới).

- [ ] **Step 6: Commit**

```bash
git add src/twin/noise.js src/twin/sim.js test/asset.test.mjs src/assets/phuha-xlnt.json
git commit -m "refactor(twin): tách nhiễu tất định ra noise.js"
```

---

### Task 2: Dữ liệu trạm XLNT giả + kiểm LOIN

**Files:**
- Create (ghi đè tệp tạm): `src/assets/phuha-xlnt.json`
- Create: `src/twin/asset/loin.js`
- Test: `test/asset.test.mjs`

**Quy ước hình học trong JSON:**
- Toạ độ là mét, gốc là `anchor` (tâm lô HTKT-01), `x` hướng Đông, `y` hướng Bắc, `z` là cao độ đáy.
- `box`: `at` là tâm đáy, `size` là `[rộng theo x, sâu theo y, cao]`.
- `cyl`: `at` là tâm đáy, có `r` (bán kính) và `h` (cao).
- Lô HTKT-01 quanh gốc trải khoảng x −70..40, y −75..70, nên mọi cấu kiện nằm trong x −60..35, y −60..60.

- [ ] **Step 1: Ghi `src/assets/phuha-xlnt.json`**

```json
{
  "name": "Trạm XLNT tập trung",
  "lot": "HTKT-01",
  "anchor": [105.8690132, 20.8143338],
  "capacityM3d": 12000,
  "breakdown": ["KCN Phú Hà", "HTKT-01", "Trạm XLNT tập trung"],
  "systems": {
    "thu-gom": "Thu gom, điều hoà", "sinh-hoc": "Xử lý sinh học", "cap-khi": "Cấp khí",
    "lang": "Lắng, khử trùng", "bun": "Xử lý bùn", "dien": "Điện, điều khiển"
  },
  "scenario": { "duty": "MTK-02", "standby": "MTK-01", "periodMin": 360 },
  "elements": [
    { "id": "T-01", "asset": "PH-HTKT01-XLNT-T-01", "name": "Bể thu gom, song chắn rác", "ifc": "IfcTank", "system": "thu-gom", "lodG": 200,
      "shape": { "kind": "box", "at": [-52, 10, 0], "size": [10, 8, 1.5] },
      "props": { "Vật liệu": "Bê tông cốt thép B25", "Dung tích (m³)": 320 }, "docs": ["Bản vẽ kết cấu bể T-01.pdf"],
      "maint": { "task": "Vớt rác song chắn, kiểm tra cửa phai", "periodDays": 30, "lastDoneDaysAgo": 12 } },
    { "id": "T-02", "asset": "PH-HTKT01-XLNT-T-02", "name": "Bể điều hoà", "ifc": "IfcTank", "system": "thu-gom", "lodG": 200,
      "shape": { "kind": "box", "at": [-35, 10, 0], "size": [16, 12, 1.5] },
      "props": { "Vật liệu": "Bê tông cốt thép B25", "Dung tích (m³)": 1150 }, "docs": ["Bản vẽ kết cấu bể T-02.pdf"],
      "sensors": ["level"] },
    { "id": "P-01", "asset": "PH-HTKT01-XLNT-P-01", "name": "Bơm nước thải số 1", "ifc": "IfcPump", "system": "thu-gom", "lodG": 200,
      "shape": { "kind": "cyl", "at": [-39, 10, 1.5], "r": 0.5, "h": 1.2 },
      "props": { "Nhà sản xuất": "Hãng mẫu A", "Model": "SP-150", "Công suất (kW)": 15, "Năm lắp đặt": 2023, "Vật liệu vỏ": "Gang" },
      "docs": ["Hướng dẫn vận hành bơm SP-150.pdf"],
      "maint": { "task": "Kiểm tra phớt, đo cách điện motor", "periodDays": 30, "lastDoneDaysAgo": 20 }, "sensors": ["amp"] },
    { "id": "P-02", "asset": "PH-HTKT01-XLNT-P-02", "name": "Bơm nước thải số 2", "ifc": "IfcPump", "system": "thu-gom", "lodG": 200,
      "shape": { "kind": "cyl", "at": [-31, 10, 1.5], "r": 0.5, "h": 1.2 },
      "props": { "Nhà sản xuất": "Hãng mẫu A", "Model": "SP-150", "Công suất (kW)": 15, "Năm lắp đặt": 2023, "Vật liệu vỏ": "Gang" },
      "docs": ["Hướng dẫn vận hành bơm SP-150.pdf"],
      "maint": { "task": "Kiểm tra phớt, đo cách điện motor", "periodDays": 30, "lastDoneDaysAgo": 25 }, "sensors": ["amp"] },
    { "id": "MX-01", "asset": "PH-HTKT01-XLNT-MX-01", "name": "Máy khuấy chìm bể điều hoà", "ifc": "IfcFlowMovingDevice", "system": "thu-gom", "lodG": 200,
      "shape": { "kind": "cyl", "at": [-35, 5, 1.5], "r": 0.4, "h": 0.9 },
      "props": { "Nhà sản xuất": "Hãng mẫu B", "Model": "MX-5", "Công suất (kW)": 5.5, "Năm lắp đặt": 2023 },
      "docs": ["Hướng dẫn máy khuấy MX-5.pdf"],
      "maint": { "task": "Kiểm tra cánh khuấy, dầu hộp số", "periodDays": 60, "lastDoneDaysAgo": 30 } },
    { "id": "T-03", "asset": "PH-HTKT01-XLNT-T-03", "name": "Bể thiếu khí (Anoxic)", "ifc": "IfcTank", "system": "sinh-hoc", "lodG": 200,
      "shape": { "kind": "box", "at": [-15, 10, 0], "size": [14, 12, 1.5] },
      "props": { "Vật liệu": "Bê tông cốt thép B25", "Dung tích (m³)": 1000 }, "docs": ["Bản vẽ kết cấu bể T-03.pdf"] },
    { "id": "T-04A", "asset": "PH-HTKT01-XLNT-T-04A", "name": "Bể hiếu khí A (Aerotank)", "ifc": "IfcTank", "system": "sinh-hoc", "lodG": 200,
      "shape": { "kind": "box", "at": [5, 17, 0], "size": [16, 10, 1.5] },
      "props": { "Vật liệu": "Bê tông cốt thép B25", "Dung tích (m³)": 960 }, "docs": ["Bản vẽ kết cấu bể T-04.pdf"], "sensors": ["do"] },
    { "id": "T-04B", "asset": "PH-HTKT01-XLNT-T-04B", "name": "Bể hiếu khí B (Aerotank)", "ifc": "IfcTank", "system": "sinh-hoc", "lodG": 200,
      "shape": { "kind": "box", "at": [5, 4, 0], "size": [16, 10, 1.5] },
      "props": { "Vật liệu": "Bê tông cốt thép B25", "Dung tích (m³)": 960 }, "docs": ["Bản vẽ kết cấu bể T-04.pdf"], "sensors": ["do"] },
    { "id": "NMK", "asset": "PH-HTKT01-XLNT-NMK", "name": "Nhà đặt máy thổi khí", "ifc": "IfcBuilding", "system": "cap-khi", "lodG": 200,
      "shape": { "kind": "box", "at": [2, 42, 0], "size": [16, 10, 5] },
      "props": { "Vật liệu": "Khung thép, tường tôn cách âm", "Số tầng": 1, "Diện tích sàn (m²)": 160 }, "docs": [] },
    { "id": "MTK-01", "asset": "PH-HTKT01-XLNT-MTK-01", "name": "Máy thổi khí số 1 (dự phòng)", "ifc": "IfcFlowMovingDevice", "system": "cap-khi", "lodG": 200,
      "shape": { "kind": "box", "at": [-2, 42, 0], "size": [2.4, 1.6, 1.8] },
      "props": { "Nhà sản xuất": "Hãng mẫu C", "Model": "RB-80", "Công suất (kW)": 37, "Năm lắp đặt": 2023, "Vật liệu vỏ": "Gang" },
      "docs": ["Hướng dẫn vận hành máy thổi khí RB-80.pdf", "Chứng chỉ xuất xưởng MTK-01.pdf"],
      "maint": { "task": "Thay dầu, kiểm tra ổ bi, căng dây đai", "periodDays": 90, "lastDoneDaysAgo": 40 }, "sensors": ["vib", "amp"] },
    { "id": "MTK-02", "asset": "PH-HTKT01-XLNT-MTK-02", "name": "Máy thổi khí số 2", "ifc": "IfcFlowMovingDevice", "system": "cap-khi", "lodG": 200,
      "shape": { "kind": "box", "at": [6, 42, 0], "size": [2.4, 1.6, 1.8] },
      "props": { "Nhà sản xuất": "Hãng mẫu C", "Model": "RB-80", "Công suất (kW)": 37, "Năm lắp đặt": 2023, "Vật liệu vỏ": "Gang" },
      "docs": ["Hướng dẫn vận hành máy thổi khí RB-80.pdf", "Chứng chỉ xuất xưởng MTK-02.pdf"],
      "maint": { "task": "Thay dầu, kiểm tra ổ bi, căng dây đai", "periodDays": 90, "lastDoneDaysAgo": 102 }, "sensors": ["vib", "amp"] },
    { "id": "T-05", "asset": "PH-HTKT01-XLNT-T-05", "name": "Bể lắng thứ cấp (tròn)", "ifc": "IfcTank", "system": "lang", "lodG": 200,
      "shape": { "kind": "cyl", "at": [22, -18, 0], "r": 8, "h": 1.8 },
      "props": { "Vật liệu": "Bê tông cốt thép B25", "Dung tích (m³)": 900, "Cầu gạt bùn": "Có" }, "docs": ["Bản vẽ bể lắng T-05.pdf"],
      "maint": { "task": "Kiểm tra cầu gạt, bôi trơn bánh xe", "periodDays": 180, "lastDoneDaysAgo": 90 } },
    { "id": "T-06", "asset": "PH-HTKT01-XLNT-T-06", "name": "Bể khử trùng", "ifc": "IfcTank", "system": "lang", "lodG": 200,
      "shape": { "kind": "box", "at": [0, -32, 0], "size": [12, 6, 1.5] },
      "props": { "Vật liệu": "Bê tông cốt thép B25", "Dung tích (m³)": 150 }, "docs": ["Bản vẽ bể T-06.pdf"] },
    { "id": "FIT-01", "asset": "PH-HTKT01-XLNT-FIT-01", "name": "Đồng hồ lưu lượng đầu ra", "ifc": "IfcFlowMeter", "system": "lang", "lodG": 200,
      "shape": { "kind": "cyl", "at": [-9, -32, 0], "r": 0.4, "h": 1.2 },
      "props": { "Nhà sản xuất": "Hãng mẫu D", "Model": "EMF-300", "Công suất (kW)": 0.02, "Năm lắp đặt": 2023, "Vật liệu vỏ": "Thép không gỉ" },
      "docs": ["Chứng chỉ kiểm định FIT-01.pdf"],
      "maint": { "task": "Hiệu chuẩn, vệ sinh điện cực", "periodDays": 180, "lastDoneDaysAgo": 60 }, "sensors": ["flow"] },
    { "id": "T-07", "asset": "PH-HTKT01-XLNT-T-07", "name": "Bể chứa bùn", "ifc": "IfcTank", "system": "bun", "lodG": 200,
      "shape": { "kind": "box", "at": [24, -46, 0], "size": [8, 8, 1.5] },
      "props": { "Vật liệu": "Bê tông cốt thép B25", "Dung tích (m³)": 90 }, "docs": [] },
    { "id": "P-03", "name": "Bơm bùn", "ifc": "IfcPump", "system": "bun", "lodG": 200,
      "shape": { "kind": "cyl", "at": [16, -46, 0], "r": 0.45, "h": 1.0 },
      "props": { "Nhà sản xuất": "Hãng mẫu A", "Model": "SL-80", "Công suất (kW)": 4, "Năm lắp đặt": 2023, "Vật liệu vỏ": "Gang" },
      "docs": ["Hướng dẫn vận hành bơm SL-80.pdf"],
      "maint": { "task": "Kiểm tra phớt, xả cặn", "periodDays": 30, "lastDoneDaysAgo": 10 } },
    { "id": "MEB", "asset": "PH-HTKT01-XLNT-MEB", "name": "Máy ép bùn băng tải", "ifc": "IfcFlowTreatmentDevice", "system": "bun", "lodG": 200,
      "shape": { "kind": "box", "at": [2, -50, 0], "size": [6, 3, 2.5] },
      "props": { "Nhà sản xuất": "Hãng mẫu E", "Model": "BP-1500", "Công suất (kW)": 7.5, "Năm lắp đặt": 2023, "Vật liệu vỏ": "Thép không gỉ" },
      "docs": ["Hướng dẫn máy ép bùn BP-1500.pdf"],
      "maint": { "task": "Rửa băng lọc, kiểm tra con lăn", "periodDays": 30, "lastDoneDaysAgo": 24 } },
    { "id": "NDH", "asset": "PH-HTKT01-XLNT-NDH", "name": "Nhà điều hành, phòng thí nghiệm", "ifc": "IfcBuilding", "system": "dien", "lodG": 200,
      "shape": { "kind": "box", "at": [-45, 44, 0], "size": [20, 14, 7.2] },
      "props": { "Vật liệu": "Khung BTCT, tường gạch", "Số tầng": 2, "Diện tích sàn (m²)": 560 }, "docs": ["Bản vẽ kiến trúc NDH.pdf"] },
    { "id": "MCC-01", "asset": "PH-HTKT01-XLNT-MCC-01", "name": "Tủ điện động lực MCC", "ifc": "IfcElectricDistributionBoard", "system": "dien", "lodG": 200,
      "shape": { "kind": "box", "at": [-24, 42, 0], "size": [2.4, 0.8, 2.2] },
      "props": { "Nhà sản xuất": "Hãng mẫu F", "Model": "MCC-400", "Công suất (kW)": 250, "Năm lắp đặt": 2023, "Vật liệu vỏ": "Thép sơn tĩnh điện" },
      "docs": ["Sơ đồ nguyên lý MCC-01.pdf"],
      "maint": { "task": "Siết đầu cốt, đo nhiệt hồng ngoại", "periodDays": 365, "lastDoneDaysAgo": 100 } }
  ],
  "pipes": [
    ["T-01", "T-02"], ["T-02", "T-03"], ["T-03", "T-04A"], ["T-03", "T-04B"], ["T-04A", "T-05"], ["T-04B", "T-05"],
    ["T-05", "T-06"], ["T-05", "T-07"], ["T-07", "MEB"], ["NMK", "T-04A"]
  ]
}
```

- [ ] **Step 2: Viết test hỏng cho LOIN**

Thêm vào cuối `test/asset.test.mjs`:

```js
import { checkLoin, loinSummary } from '../src/twin/asset/loin.js';

test('dữ liệu trạm: 19 cấu kiện, mã duy nhất, ống nối đúng mã', () => {
  const ids = plant.elements.map(e => e.id);
  assert.equal(ids.length, 19);
  assert.equal(new Set(ids).size, 19);
  for (const [a, b] of plant.pipes) assert.ok(ids.includes(a) && ids.includes(b), a + '→' + b);
  for (const e of plant.elements) assert.ok(plant.systems[e.system], e.id + ' hệ thống lạ');
});

test('LOIN: đúng 3 cấu kiện thiếu, đúng mục thiếu', () => {
  const s = loinSummary(plant);
  assert.equal(s.total, 19);
  assert.equal(s.ok, 16);
  assert.deepEqual(Object.fromEntries(s.missing.map(m => [m.id, m.miss])), {
    'MX-01': ['Vật liệu'],
    'T-07': ['Tài liệu O&M'],
    'P-03': ['Mã tài sản'],
  });
});

test('LOIN: cấu kiện đủ thông tin trả []; thiếu thuộc tính thiết bị thì báo', () => {
  const mtk = plant.elements.find(e => e.id === 'MTK-02');
  assert.deepEqual(checkLoin(mtk), []);
  assert.deepEqual(checkLoin({ ...mtk, props: { ...mtk.props, Model: '' } }), ['Model']);
  assert.deepEqual(checkLoin({ id: 'X', ifc: 'IfcTank', system: 'lang', shape: {}, asset: 'a', props: { 'Vật liệu': 'BT' }, docs: ['a'] }), ['Dung tích (m³)']);
  assert.deepEqual(checkLoin({ id: 'B', ifc: 'IfcBuilding', system: 'dien', shape: {}, asset: 'b', props: { 'Vật liệu': 'BT', 'Số tầng': 1 } }), ['Diện tích sàn (m²)']);
});
```

- [ ] **Step 3: Chạy test, phải hỏng**

Run: `node --test test/asset.test.mjs`
Expected: FAIL, `Cannot find module ... src/twin/asset/loin.js`

- [ ] **Step 4: Tạo `src/twin/asset/loin.js`**

```js
// Kiểm mức độ nhu cầu thông tin (LOIN, mục 3.3.7 Hướng dẫn BIM 1986/QĐ-BXD) cho cấu kiện trạm: bảng yêu cầu theo lớp IFC, kiểu IDS rút gọn.
export const MATERIAL_KEYS = ['Vật liệu', 'Vật liệu vỏ'];
const EQUIP = ['Nhà sản xuất', 'Model', 'Công suất (kW)', 'Năm lắp đặt'];
const filled = v => v != null && v !== '';

/** Danh sách mục còn thiếu của một cấu kiện ([] = đạt). Thứ tự cố định: chung → theo lớp → tài liệu. */
export function checkLoin(e) {
  const miss = [], p = e.props || {};
  if (!filled(e.asset)) miss.push('Mã tài sản');
  if (!filled(e.ifc)) miss.push('Lớp IFC');
  if (!filled(e.system)) miss.push('Hệ thống');
  if (!e.shape) miss.push('Hình học');
  if (!MATERIAL_KEYS.some(k => filled(p[k]))) miss.push('Vật liệu');
  const bldg = e.ifc === 'IfcBuilding', tank = e.ifc === 'IfcTank';
  const need = bldg ? ['Số tầng', 'Diện tích sàn (m²)'] : tank ? ['Dung tích (m³)'] : EQUIP;
  for (const k of need) if (!filled(p[k])) miss.push(k);
  if (!bldg && !e.docs?.length) miss.push('Tài liệu O&M');
  return miss;
}

/** Tóm tắt cả trạm: { total, ok, missing: [{ id, name, miss }] } theo thứ tự trong dữ liệu. */
export function loinSummary(plant) {
  const missing = plant.elements.map(e => ({ id: e.id, name: e.name, miss: checkLoin(e) })).filter(x => x.miss.length);
  return { total: plant.elements.length, ok: plant.elements.length - missing.length, missing };
}
```

- [ ] **Step 5: Chạy test, phải đạt**

Run: `node --test test/asset.test.mjs`
Expected: PASS, 4 test.

Lưu ý: test so khớp theo từng mã nên thứ tự các mã trong `missing` không quan trọng. Thứ tự trong dữ liệu là MX-01, T-07, P-03.

- [ ] **Step 6: Commit**

```bash
git add src/assets/phuha-xlnt.json src/twin/asset/loin.js test/asset.test.mjs
git commit -m "feat(twin): dữ liệu trạm XLNT giả và kiểm LOIN"
```

---

### Task 3: Bảo trì (`maint.js`)

**Files:**
- Create: `src/twin/asset/maint.js`
- Test: `test/asset.test.mjs`

**Số liệu mong đợi:** với dữ liệu Task 2, chỉ có MTK-02 quá hạn, 12 ngày. Hai cấu kiện đến hạn trong 7 ngày là P-02 (còn 5 ngày) và MEB (còn 6 ngày).

- [ ] **Step 1: Viết test hỏng**

Thêm vào cuối `test/asset.test.mjs`:

```js
import { dayVN, dueInfo, maintSummary, workOrders, incidentOrder } from '../src/twin/asset/maint.js';

const vnT = (y, mo, d, h, mi = 0) => Date.UTC(y, mo - 1, d, h - 7, mi); // giờ VN -> UTC ms
const el = id => plant.elements.find(e => e.id === id);

test('bảo trì: MTK-02 luôn quá hạn 12 ngày, 2 việc đến hạn trong 7 ngày', () => {
  for (const t of [vnT(2026, 6, 15, 9), vnT(2026, 11, 27, 23, 30), vnT(2027, 1, 1, 0, 5)]) {
    assert.equal(dueInfo(el('MTK-02'), t).overdue, 12);
    const s = maintSummary(plant, t);
    assert.deepEqual(s.overdue, [{ id: 'MTK-02', days: 12 }]);
    assert.deepEqual(s.dueSoon.map(x => [x.id, x.daysLeft]), [['P-02', 5], ['MEB', 6]]);
  }
  assert.equal(dueInfo(el('T-03'), vnT(2026, 6, 15, 9)), null); // bể không có lịch
});

test('bảo trì: ngày đổi theo nửa đêm giờ VN, không theo UTC', () => {
  const a = dueInfo(el('MTK-02'), vnT(2026, 6, 15, 23, 59)), b = dueInfo(el('MTK-02'), vnT(2026, 6, 16, 0, 1));
  assert.equal(a.lastDone, '2026-03-05');
  assert.equal(b.lastDone, '2026-03-06');
  assert.equal(a.nextDue, '2026-06-03');
  const c = dueInfo(el('MTK-02'), Date.UTC(2026, 5, 15, 23, 59)), d = dueInfo(el('MTK-02'), Date.UTC(2026, 5, 16, 0, 1)); // 06:59 và 07:01 cùng ngày VN 16/6
  assert.equal(c.lastDone, d.lastDone);
  assert.equal(dayVN(vnT(2026, 6, 16, 0, 1)) - dayVN(vnT(2026, 6, 15, 23, 59)), 1);
});

test('bảo trì: lệnh công việc tất định, mới nhất trước, lần đầu trùng lần cuối', () => {
  const t = vnT(2026, 6, 15, 9), a = workOrders(el('MTK-02'), t, 'phuha'), b = workOrders(el('MTK-02'), t, 'phuha');
  assert.deepEqual(a, b);
  assert.equal(a.length, 4);
  assert.equal(a[0].date, dueInfo(el('MTK-02'), t).lastDone);
  for (let i = 1; i < a.length; i++) assert.ok(a[i].date < a[i - 1].date);
  for (const o of a) assert.ok(o.by && o.task && o.result === 'Hoàn thành');
  assert.deepEqual(workOrders(el('T-03'), t, 'phuha'), []);
});

test('lệnh công việc sự cố lấy trạng thái từ cảnh báo', () => {
  const e = { t: vnT(2026, 6, 15, 9, 7), state: 'ack', text: 'MTK-02 rung 7.4 mm/s, nguy hiểm' };
  assert.deepEqual(incidentOrder(e), { date: '2026-06-15 09:07', task: 'Kiểm tra rung bất thường', by: 'Tổ vận hành ca', result: 'Đã tiếp nhận', incident: true });
  assert.equal(incidentOrder({ ...e, state: 'new' }).result, 'Mới');
  assert.equal(incidentOrder({ ...e, state: 'done' }).result, 'Đã xử lý');
});
```

- [ ] **Step 2: Chạy test, phải hỏng**

Run: `node --test test/asset.test.mjs`
Expected: FAIL, `Cannot find module ... src/twin/asset/maint.js`

- [ ] **Step 3: Tạo `src/twin/asset/maint.js`**

```js
// Bảo trì định kỳ (mục 3.8, 4.2.3 Hướng dẫn BIM): hạn tới, quá hạn, lệnh công việc giả. Ngày tính theo giờ VN; tất định theo seed.
import { rng, hashSeed } from '../../geo.js';

const DAY = 86400000, VN = 7 * 3600000;
const PEOPLE = ['Nguyễn Văn An', 'Trần Thị Bình', 'Lê Văn Cường', 'Phạm Thị Dung'];
const STATE_VN = { new: 'Mới', ack: 'Đã tiếp nhận', done: 'Đã xử lý' };

/** Chỉ số ngày VN (0 = 1/1/1970 theo giờ VN). */
export const dayVN = t => Math.floor((t + VN) / DAY);
const iso = day => new Date(day * DAY).toISOString().slice(0, 10);

/** { task, periodDays, lastDone, nextDue, daysLeft, overdue } hoặc null nếu không có lịch. lastDoneDaysAgo tính lùi từ ngày VN của t. */
export function dueInfo(e, t) {
  const m = e.maint;
  if (!m) return null;
  const today = dayVN(t), last = today - m.lastDoneDaysAgo, next = last + m.periodDays, daysLeft = next - today;
  return { task: m.task, periodDays: m.periodDays, lastDone: iso(last), nextDue: iso(next), daysLeft, overdue: Math.max(0, -daysLeft) };
}

/** Toàn trạm: overdue [{ id, days }] (nhiều ngày trước), dueSoon [{ id, daysLeft }] trong 0..7 ngày (gần trước). */
export function maintSummary(plant, t) {
  const overdue = [], dueSoon = [];
  for (const e of plant.elements) {
    const d = dueInfo(e, t);
    if (!d) continue;
    if (d.overdue > 0) overdue.push({ id: e.id, days: d.overdue });
    else if (d.daysLeft <= 7) dueSoon.push({ id: e.id, daysLeft: d.daysLeft });
  }
  overdue.sort((a, b) => b.days - a.days);
  dueSoon.sort((a, b) => a.daysLeft - b.daysLeft);
  return { overdue, dueSoon };
}

/** 4 lệnh đã làm gần nhất (mới trước): lần 0 đúng ngày lần cuối, các lần trước lùi theo chu kỳ ±3 ngày. */
export function workOrders(e, t, seed) {
  const m = e.maint;
  if (!m) return [];
  const last = dayVN(t) - m.lastDoneDaysAgo, out = [];
  for (let k = 0; k < 4; k++) {
    const r = rng(hashSeed(`${seed}:wo:${e.id}:${k}`));
    const jitter = k ? Math.round((r() - 0.5) * 6) : 0;
    out.push({ date: iso(last - k * m.periodDays + jitter), task: m.task, by: PEOPLE[Math.floor(r() * PEOPLE.length)], result: 'Hoàn thành' });
  }
  return out;
}

/** Lệnh công việc sinh từ cảnh báo đỏ của thiết bị; trạng thái theo sự kiện (Mới / Đã tiếp nhận / Đã xử lý). */
export function incidentOrder(ev) {
  const d = new Date(ev.t + VN).toISOString();
  return { date: d.slice(0, 10) + ' ' + d.slice(11, 16), task: 'Kiểm tra rung bất thường', by: 'Tổ vận hành ca', result: STATE_VN[ev.state] ?? ev.state, incident: true };
}
```

- [ ] **Step 4: Chạy test, phải đạt**

Run: `node --test test/asset.test.mjs`
Expected: PASS, 8 test.

Nếu `a.lastDone` lệch: MTK-02 có `lastDoneDaysAgo` = 102, nên ngày lần cuối = 15/6/2026 − 102 ngày = 5/3/2026, và hạn tới = 5/3 + 90 ngày = 3/6/2026. Kiểm lại phép tính ngày trước khi sửa test.

- [ ] **Step 5: Commit**

```bash
git add src/twin/asset/maint.js test/asset.test.mjs
git commit -m "feat(twin): lịch bảo trì và lệnh công việc giả cho trạm XLNT"
```

---

### Task 4: Cảm biến và kịch bản MTK-02 (`sensors.js`)

**Files:**
- Create: `src/twin/asset/sensors.js`
- Test: `test/asset.test.mjs`

**Kịch bản** (chu kỳ 360 phút, lệch pha theo seed):

| Phút | Pha | MTK-02 | MTK-01 |
|---|---|---|---|
| 0–179 | `normal` | chạy, rung 1,8–2,8 | chờ |
| 180–299 | `rising` | chạy, rung tăng lên khoảng 6,5, qua 4,5 khoảng phút 258 | chờ |
| 300–319 | `danger` | chạy, rung 7,3–7,9 | chờ |
| 320–359 | `trip` | dừng bảo vệ, rung 0, dòng 0 | chạy thay |

- [ ] **Step 1: Viết test hỏng**

Thêm vào cuối `test/asset.test.mjs`:

```js
import { VIB, DO_MIN, cyclePhase, plantState } from '../src/twin/asset/sensors.js';

test('cảm biến: tất định, đủ pha trong một chu kỳ', () => {
  const t0 = vnT(2026, 6, 15, 0);
  assert.deepEqual(plantState(plant, t0, 'phuha', 420), plantState(plant, t0, 'phuha', 420));
  const n = { normal: 0, rising: 0, danger: 0, trip: 0 };
  for (let m = 0; m < 360; m++) n[cyclePhase(t0 + m * 60e3, 'phuha', 360).phase]++;
  assert.deepEqual(n, { normal: 180, rising: 120, danger: 20, trip: 40 });
});

test('cảm biến: ngưỡng rung theo pha; máy dự phòng chạy khi máy chính dừng', () => {
  const t0 = vnT(2026, 6, 15, 0);
  let maxRise = 0, crossed = false;
  for (let m = 0; m < 360; m++) {
    const t = t0 + m * 60e3, { phase } = cyclePhase(t, 'phuha', 360), s = plantState(plant, t, 'phuha', 420);
    const duty = s['MTK-02'], sb = s['MTK-01'];
    if (phase === 'normal') assert.ok(duty.vib >= 1.8 && duty.vib <= 2.8 && duty.state === 'run' && sb.state === 'standby' && sb.vib === 0);
    if (phase === 'rising') { maxRise = Math.max(maxRise, duty.vib); crossed ||= duty.vib >= VIB.amber; }
    if (phase === 'danger') assert.ok(duty.vib >= VIB.red);
    if (phase === 'trip') {
      assert.ok(duty.state === 'trip' && duty.vib === 0 && duty.amp === 0 && duty.backup === 'MTK-01');
      assert.ok(sb.state === 'run' && sb.vib > 0 && sb.amp > 0);
    }
  }
  assert.ok(crossed && maxRise < VIB.red, 'pha tăng phải qua ngưỡng cam nhưng chưa tới đỏ: ' + maxRise);
});

test('cảm biến: DO không âm và không dưới ngưỡng, mực nước 40–80, lưu lượng theo sim', () => {
  const t0 = vnT(2026, 6, 15, 0);
  for (let m = 0; m < 1440; m += 5) {
    const s = plantState(plant, t0 + m * 60e3, 'phuha', 420);
    for (const id of ['T-04A', 'T-04B']) assert.ok(s[id].do >= DO_MIN && s[id].do <= 3.0, id + ' ' + s[id].do);
    assert.ok(s['T-02'].level >= 40 && s['T-02'].level <= 80);
    assert.equal(s['FIT-01'].flow, 420);
    assert.ok(s['P-01'].amp > 0 && s['P-01'].state === 'run');
    assert.equal(s['T-02'].state, undefined); // bể không có trạng thái chạy
  }
});
```

- [ ] **Step 2: Chạy test, phải hỏng**

Run: `node --test test/asset.test.mjs`
Expected: FAIL, `Cannot find module ... src/twin/asset/sensors.js`

- [ ] **Step 3: Tạo `src/twin/asset/sensors.js`**

```js
// Cảm biến giả của trạm XLNT, tất định theo seed + thời điểm. Kịch bản: máy thổi khí chính rung tăng → dừng bảo vệ → máy dự phòng chạy thay.
import { noise, bucketVal } from '../noise.js';

export const VIB = { amber: 4.5, red: 7.1 }; // mm/s RMS, thang ISO 10816 máy nhóm II (ngưỡng tham khảo)
export const DO_MIN = 1.0;                   // mg/L, bể hiếu khí
export const LEVEL_MAX = 90;                 // %, bể điều hoà
const MIN = 60000;
const NO_STATE = new Set(['IfcTank', 'IfcBuilding', 'IfcFlowMeter']);

/** Pha kịch bản của máy chính tại t: { m (phút trong chu kỳ), phase }. */
export function cyclePhase(t, seed, periodMin = 360) {
  const off = Math.floor(bucketVal(seed, 'xlnt-phase', 0) * periodMin);
  const m = (((Math.floor(t / MIN) + off) % periodMin) + periodMin) % periodMin;
  return { m, phase: m < 180 ? 'normal' : m < 300 ? 'rising' : m < 320 ? 'danger' : 'trip' };
}

/**
 * Trạng thái mọi cấu kiện có cảm biến hoặc thuộc kịch bản: { [id]: { state?, vib?, amp?, do?, level?, flow?, backup? } }.
 * flowM3h: lưu lượng XLNT của sim (đồng hồ đầu ra đọc đúng số này).
 */
export function plantState(plant, t, seed, flowM3h) {
  const sc = plant.scenario || {}, { m, phase } = cyclePhase(t, seed, sc.periodMin || 360);
  const n = (k, step = 10) => noise(seed, k, t, step);
  const out = {};
  for (const e of plant.elements) {
    if (!e.sensors?.length && e.id !== sc.duty && e.id !== sc.standby) continue;
    const s = NO_STATE.has(e.ifc) ? {} : { state: 'run' };
    const has = k => e.sensors?.includes(k);
    if (e.id === sc.duty) {
      if (phase === 'trip') Object.assign(s, { state: 'trip', vib: 0, amp: 0, backup: sc.standby });
      else {
        // pha tăng: nhiễu biên độ nhỏ (0,15) để đường rung đi lên đơn điệu ⇒ qua ngưỡng cam đúng một lần
        const x = phase === 'rising' ? (m - 180) / 120 : 0;
        const vib = phase === 'danger' ? 7.3 + 0.6 * n('vibd:' + e.id, 5)
          : phase === 'rising' ? 2.3 + 4.2 * x ** 1.5 + 0.15 * n('vib:' + e.id) : 1.8 + 1.0 * n('vib:' + e.id);
        Object.assign(s, { vib, amp: 58 + 6 * n('amp:' + e.id) + 4 * x });
      }
    } else if (e.id === sc.standby) {
      if (phase === 'trip') Object.assign(s, { vib: 2.0 + 0.8 * n('vib:' + e.id), amp: 60 + 5 * n('amp:' + e.id) });
      else Object.assign(s, { state: 'standby', vib: 0, amp: 0 });
    } else if (has('amp')) s.amp = 24 + 6 * n('amp:' + e.id);
    if (has('do')) s.do = (1.6 + 1.3 * n('do:' + e.id, 20)) * (phase === 'trip' && m < 330 ? 0.75 : 1); // chuyển máy: DO giảm nhẹ
    if (has('level')) s.level = 50 + 25 * n('level:' + e.id, 30);
    if (has('flow')) s.flow = flowM3h;
    out[e.id] = s;
  }
  return out;
}
```

- [ ] **Step 4: Chạy test, phải đạt**

Run: `node --test test/asset.test.mjs`
Expected: PASS, 11 test.

Kiểm nhanh các khoảng giá trị:
- DO thấp nhất khi đang chuyển máy là 1,6 × 0,75 = 1,2, cao nhất là 2,9. Cả hai đều trong 1,0–3,0.
- Ở cuối pha `rising`, rung tối đa khoảng 2,3 + 4,15 + 0,15 = 6,6, dưới 7,1.
- Rung qua 4,5 khi x khoảng 0,65 (phút 258). Ở đó đường xu hướng tăng khoảng 0,042 mm/s mỗi phút, còn nhiễu thay đổi tối đa 0,15 × 1,5 / 10 = 0,0225 mm/s mỗi phút. Vì vậy rung không lên xuống quanh ngưỡng.

- [ ] **Step 5: Commit**

```bash
git add src/twin/asset/sensors.js test/asset.test.mjs
git commit -m "feat(twin): cảm biến giả và kịch bản rung máy thổi khí"
```

---

### Task 5: Gắn tài sản vào `sim.snapshot`

**Files:**
- Modify: `src/twin/sim.js` (`makeSim`, hàm `snapshot`, đối tượng trả về)
- Test: `test/asset.test.mjs`

- [ ] **Step 1: Viết test hỏng**

Thêm vào cuối `test/asset.test.mjs`:

```js
import { makeSim } from '../src/twin/sim.js';
import { fromGeoJSON } from '../src/landuse.js';

const phuha = JSON.parse(readFileSync(new URL('../src/assets/phuha.json', import.meta.url), 'utf8'));
const infra = JSON.parse(readFileSync(new URL('../src/assets/phuha-hatang.json', import.meta.url), 'utf8'));
const feats = fromGeoJSON('phuha', phuha.landuse, phuha.roads).features;
const mkSim = extra => makeSim({ features: feats, keyField: 'kyhieu', overrides: {}, infra, seed: 'phuha', lat: 20.81, lon: 105.865, ...extra });

test('sim + plant: assets trong snapshot, tất định, khớp lưu lượng XLNT', () => {
  const t = vnT(2026, 6, 15, 10, 13), a = mkSim({ plant }), b = mkSim({ plant });
  const s = a.snapshot(t);
  assert.deepEqual(s, b.snapshot(t));
  assert.equal(s.assets['FIT-01'].flow, s.water.wwtp.flowM3h);
  assert.deepEqual(s.assetsDue, [{ id: 'MTK-02', days: 12 }]);
  assert.deepEqual(a.assetsAt(t), s.assets);
  assert.ok(['run', 'trip'].includes(s.assets['MTK-02'].state));
});

test('sim không có plant: assets rỗng, phần khác không đổi', () => {
  const t = vnT(2026, 6, 15, 10, 13), s0 = mkSim().snapshot(t), s1 = mkSim({ plant }).snapshot(t);
  assert.deepEqual(s0.assets, {});
  assert.deepEqual(s0.assetsDue, []);
  assert.deepEqual(mkSim().assetsAt(t), {});
  const { assets, assetsDue, ...rest0 } = s0, { assets: a1, assetsDue: d1, ...rest1 } = s1;
  assert.deepEqual(rest0, rest1);
});

test('sim + plant: snapshot không chậm hơn rõ rệt', () => {
  const s0 = mkSim(), s1 = mkSim({ plant }), t0 = vnT(2026, 6, 15, 8);
  const run = s => { const a = performance.now(); for (let i = 0; i < 200; i++) s.snapshot(t0 + i * 60e3); return performance.now() - a; };
  run(s0); run(s1); // làm nóng
  const r = Math.min(run(s1), run(s1)) / Math.min(run(s0), run(s0));
  assert.ok(r < 1.3, 'chậm hơn ' + r.toFixed(2) + ' lần');
});
```

- [ ] **Step 2: Chạy test, phải hỏng**

Run: `node --test test/asset.test.mjs`
Expected: FAIL, `s.assets` là `undefined`, `a.assetsAt is not a function`.

- [ ] **Step 3: Sửa `src/twin/sim.js`**

3a. Thêm import sau dòng `import { bucketVal, noise } from './noise.js';`:

```js
import { plantState } from './asset/sensors.js';
import { maintSummary } from './asset/maint.js';
```

3b. Đổi chữ ký `makeSim`: thêm `plant = null` vào cuối tham số:

```js
export function makeSim({ features, keyField = 'kyhieu', overrides = {}, infra, sites, seed = 'twin', lat = 20.81, lon = 105.865, field, plant = null }) {
```

3c. Ngay trên `function snapshot(t) {`, thêm:

```js
  /** Lưu lượng vào trạm XLNT (m³/h) từ trạng thái tức thời: 80% lượng nước cấp. */
  const wwtpFlow = s => (s.water * 1.15 + s.workers * 0.004) * 0.8;
```

3d. Trong `snapshot`, giữ nguyên dòng `const supply = ...`. Trong đối tượng trả về, thêm hai khoá sau `lots: lotsOut,`:

```js
      assets: plant ? plantState(plant, t, seed, supply * 0.8) : {},
      assetsDue: plant ? maintSummary(plant, t).overdue : [],
```

3e. Trong đối tượng `return { ... }` cuối `makeSim`, thêm sau `snapshot,`:

```js
    /** Chỉ phần tài sản tại t (rẻ hơn snapshot: không tính luỹ kế), cho biểu đồ cảm biến 12 giờ. */
    assetsAt(t) { return plant ? plantState(plant, t, seed, wwtpFlow(instant(cur(), t))) : {}; },
```

- [ ] **Step 4: Chạy toàn bộ test**

Run: `npm test`
Expected: PASS. Các test sim cũ vẫn đạt vì chúng không truyền `plant`.

- [ ] **Step 5: Commit**

```bash
git add src/twin/sim.js test/asset.test.mjs
git commit -m "feat(twin): snapshot có trạng thái tài sản trạm XLNT"
```

---

### Task 6: Cảnh báo tài sản (`events.js`)

**Files:**
- Modify: `src/twin/events.js` (đầu tệp, hàm `conds`)
- Test: `test/asset.test.mjs`

Khoá điều kiện tách riêng cho cam, đỏ và dừng. Lý do: `diffEvents` chỉ phát khi khoá **mới xuất hiện**. Nếu cam và đỏ dùng chung một khoá thì lúc rung chuyển từ cam lên đỏ sẽ không có sự kiện đỏ.

- [ ] **Step 1: Viết test hỏng**

Thêm vào cuối `test/asset.test.mjs`:

```js
import { diffEvents, eventsBetween } from '../src/twin/events.js';

test('cảnh báo tài sản: một chu kỳ có cam → đỏ → dừng, đúng thứ tự, đúng chỗ', () => {
  // cửa sổ bắt đầu đúng đầu chu kỳ (pha bình thường) ⇒ thứ tự sự kiện không phụ thuộc độ lệch pha theo seed
  const sim = mkSim({ plant }), base = vnT(2026, 6, 15, 0), t0 = base - cyclePhase(base, 'phuha', 360).m * 60e3;
  const ev = eventsBetween(sim, t0, t0 + 360 * 60e3).filter(e => e.t > t0 && e.kind === 'asset');
  assert.deepEqual(ev.map(e => e.level), ['amber', 'red', 'amber']);
  assert.match(ev[0].text, /^MTK-02 rung \d+,\d mm\/s, vượt ngưỡng cảnh báo$/);
  assert.match(ev[1].text, /^MTK-02 rung \d+,\d mm\/s, nguy hiểm$/);
  assert.equal(ev[2].text, 'MTK-02 dừng bảo vệ, MTK-01 chạy thay');
  for (const e of ev) assert.deepEqual(e.at, { site: 'MTK-02' });
});

test('cảnh báo quá hạn bảo trì: điều kiện kéo dài, chỉ có khi mở cửa sổ', () => {
  const sim = mkSim({ plant }), t0 = vnT(2026, 6, 15, 9);
  const first = diffEvents(null, sim.snapshot(t0)).filter(e => e.kind === 'asset-due');
  assert.equal(first.length, 1);
  assert.equal(first[0].text, 'MTK-02 quá hạn bảo trì 12 ngày');
  assert.equal(first[0].level, 'amber');
  assert.equal(diffEvents(sim.snapshot(t0), sim.snapshot(t0 + 60e3)).filter(e => e.kind === 'asset-due').length, 0);
});
```

- [ ] **Step 2: Chạy test, phải hỏng**

Run: `node --test test/asset.test.mjs`
Expected: FAIL, mảng sự kiện `asset` rỗng.

- [ ] **Step 3: Sửa `src/twin/events.js`**

3a. Thêm vào cuối khối import:

```js
import { VIB, DO_MIN, LEVEL_MAX } from './asset/sensors.js';
```

3b. Ngay trên `/** Mọi điều kiện cảnh báo đang đúng tại một snapshot. */`, thêm:

```js
const vn1 = x => x.toFixed(1).replace('.', ',');
/** Thiết bị trạm XLNT: rung (cam/đỏ, khoá riêng để lên đỏ vẫn phát), dừng bảo vệ, DO, mực nước, quá hạn bảo trì. */
function assetConds(s) {
  const out = [];
  for (const [id, a] of Object.entries(s.assets || {})) {
    const at = { site: id };
    if (a.vib >= VIB.amber) out.push(cond('vib-amber:' + id, 'asset', 'amber', `${id} rung ${vn1(a.vib)} mm/s, vượt ngưỡng cảnh báo`, at));
    if (a.vib >= VIB.red) out.push(cond('vib-red:' + id, 'asset', 'red', `${id} rung ${vn1(a.vib)} mm/s, nguy hiểm`, at));
    if (a.state === 'trip') out.push(cond('trip:' + id, 'asset', 'amber', `${id} dừng bảo vệ${a.backup ? `, ${a.backup} chạy thay` : ''}`, at));
    if (a.do != null && a.do < DO_MIN) out.push(cond('do:' + id, 'asset', 'amber', `${id} DO ${vn1(a.do)} mg/L thấp`, at));
    if (a.level != null && a.level >= LEVEL_MAX) out.push(cond('level:' + id, 'asset', 'amber', `${id} mực nước ${Math.round(a.level)}%`, at));
  }
  for (const d of s.assetsDue || []) out.push(cond('due:' + d.id, 'asset-due', 'amber', `${d.id} quá hạn bảo trì ${d.days} ngày`, { site: d.id }));
  return out;
}
```

3c. Trong `conds(s)`, đổi dòng đầu:

```js
  const out = wwtpConds(s.water.wwtp);
```

thành:

```js
  const out = [...wwtpConds(s.water.wwtp), ...assetConds(s)];
```

Lưu ý: cam và đỏ có thể cùng xuất hiện trong một phút (khi rung nhảy qua cả hai ngưỡng). Khi đó `diffEvents` gộp chúng thành một sự kiện vì cùng `kind:site:minute`, và giữ mức của điều kiện đến trước là cam. Với kịch bản ở Task 4 điều này không xảy ra: pha `rising` dừng ở 6,5, còn pha `danger` bắt đầu ở 7,3. Vì vậy cam và đỏ luôn cách nhau nhiều phút.

- [ ] **Step 4: Chạy toàn bộ test**

Run: `npm test`
Expected: PASS. Các test sự kiện cũ dùng snapshot giả không có `assets`, và `assetConds` đã chặn bằng `|| {}`.

- [ ] **Step 5: Commit**

```bash
git add src/twin/events.js test/asset.test.mjs
git commit -m "feat(twin): cảnh báo rung, dừng bảo vệ, quá hạn bảo trì thiết bị"
```

---

### Task 7: Bỏ khối nhà ước tính trên lô có mô hình (`planLandUse({ skipLots })`)

**Files:**
- Modify: `src/landuse.js` (chữ ký `planLandUse` khoảng dòng 234, vòng `for (const p of P)` khoảng dòng 373, ngay sau khi tính `out.yardOk` khoảng dòng 260)
- Test: `test/twin.test.mjs` (gần test `'no overrides unchanged'`)

- [ ] **Step 1: Viết test hỏng**

Thêm vào `test/twin.test.mjs`, ngay sau test `'levels override'`:

```js
test('skipLots: lô có mô hình chi tiết không sinh nhà, cây sân không mọc trong lô', () => {
  const a = phPlan({}), o = phPlan({ skipLots: new Set(['HTKT-01']) });
  assert.ok(a.buildings.some(b => b.lot === 'HTKT-01'), 'Phú Hà vốn có nhà ước tính trên HTKT-01');
  assert.equal(o.buildings.filter(b => b.lot === 'HTKT-01').length, 0);
  assert.ok(o.buildings.length > 150);
  assert.deepEqual(o.skipped.map(s => s.key), ['HTKT-01']);
  const [x0, y0, x1, y1] = bboxOf(o.skipped[0].rings[0]);
  assert.equal(o.yardOk((x0 + x1) / 2, (y0 + y1) / 2), false);
});
```

Thêm `bboxOf` vào dòng import `geo.js` của phần đó:

```js
import { makeProjection, ensureCCW, bboxOf } from '../src/geo.js';
```

- [ ] **Step 2: Chạy test, phải hỏng**

Run: `node --test test/twin.test.mjs`
Expected: FAIL, `o.buildings` vẫn còn nhà của HTKT-01 và `o.skipped` là `undefined`.

- [ ] **Step 3: Sửa `src/landuse.js`**

3a. Thêm `skipLots = null` vào cuối danh sách tham số của `planLandUse`:

```js
export function planLandUse({ parcels, proj, areaRing, osm, realBuildings, seed, density, roadLines = null, overrides = null, catalog = null, keyOf = p => p.props?.kyhieu, skipLots = null }) {
```

3b. Trong khai báo `const out = { ... }`, thêm khoá `skipped: []`:

```js
  const out = { blockRings: [], greens: [], waters: [], paved: [], buildings: [], solar: [], parked: [], edgeTrees: [], edgeLamps: [], allowRings: [], barriers: [], counts: {}, skipped: [] };
```

3c. Trong vòng `for (const p of P) {`, ngay sau dòng `if (C.ground) out.paved.push({ rings: p.rings, color: C.ground });`, thêm:

```js
    // lô có mô hình công trình chi tiết (vd. trạm XLNT twin): giữ nền, chặn nhà lấp đầy, không dựng khối ước tính
    if (skipLots?.has(keyOf(p))) { out.blockRings.push(p.rings[0]); out.skipped.push({ key: keyOf(p), rings: p.rings }); continue; }
```

3d. Ngay trước dòng `return out;` cuối `planLandUse`, thêm:

```js
  if (out.skipped.length) { // cây sân không mọc trong lô có mô hình chi tiết
    const f = out.yardOk;
    out.yardOk = (x, y) => !out.skipped.some(s => pointInPolygon(x, y, s.rings)) && f(x, y);
  }
```

Kiểm `pointInPolygon` đã được import trong `landuse.js` bằng `grep -n "pointInPolygon" src/landuse.js | head -2`. Nếu chưa, thêm vào import từ `./geo.js`.

- [ ] **Step 4: Chạy toàn bộ test**

Run: `npm test`
Expected: PASS. Test `'no overrides unchanged'` vẫn đạt vì không truyền `skipLots`.

- [ ] **Step 5: Commit**

```bash
git add src/landuse.js test/twin.test.mjs
git commit -m "feat(landuse): skipLots bỏ khối ước tính trên lô có mô hình chi tiết"
```

---

### Task 8: Mô hình 3D trạm (`model.js`)

**Files:**
- Create: `src/twin/asset/model.js`
- Test: `test/asset.test.mjs`

**Quy ước:**
- Mặt bằng: `x` hướng Đông, `y` hướng Bắc, đơn vị mét. Toạ độ thế giới của một cấu kiện = `proj.toXY(anchor)` + `shape.at`.
- three.js: `position = (x, z, -y)`. Đây là quy ước đang dùng trong `world.js`.
- Mỗi cấu kiện là một `THREE.Group`. Các mesh con mang `userData.elementId`. Vật liệu thân được clone riêng cho từng cấu kiện, để tô màu và làm sáng không lan sang cấu kiện khác.
- Ống nối không bấm được.

- [ ] **Step 1: Viết test hỏng**

Thêm vào cuối `test/asset.test.mjs`:

```js
import { buildPlant } from '../src/twin/asset/model.js';
import { makeProjection } from '../src/geo.js';

test('mô hình trạm: đủ cấu kiện bấm được, toạ độ theo anchor, tô màu/chọn không ném', () => {
  const proj = makeProjection(plant.anchor[1], plant.anchor[0]); // gốc chiếu trùng anchor ⇒ toXY(anchor) = [0, 0]
  const p = buildPlant(plant, proj);
  assert.equal(new Set(p.meshes.map(m => m.userData.elementId)).size, 19);
  assert.deepEqual(p.center('MTK-02').map(v => Math.round(v)), [6, 42]);
  assert.deepEqual(p.center().map(v => Math.round(v)), [0, 0]);
  assert.equal(p.element('T-05').name, 'Bể lắng thứ cấp (tròn)');
  p.select('MTK-02');
  assert.equal(p.selected, 'MTK-02');
  p.tint({ 'MX-01': '#ef4444' });
  assert.equal(p.bodyColor('MX-01'), 'ef4444');
  p.tint(null);
  assert.notEqual(p.bodyColor('MX-01'), 'ef4444');
  p.select(null);
  assert.equal(p.selected, null);
  p.dispose();
});
```

- [ ] **Step 2: Chạy test, phải hỏng**

Run: `node --test test/asset.test.mjs`
Expected: FAIL, `Cannot find module ... src/twin/asset/model.js`

- [ ] **Step 3: Tạo `src/twin/asset/model.js`**

```js
// Mô hình 3D giả lập trạm XLNT (khối đơn giản, không phải IFC thật): bể hộp/tròn có mặt nước, nhà, thiết bị, ống nối.
// x Đông, y Bắc (mét) quanh anchor; three: (x, cao độ, -y). Mỗi cấu kiện một Group, mesh con có userData.elementId.
import * as THREE from 'three';

const COLOR = { tank: 0xbfc3c4, building: 0xe6e2d8, equip: 0x4f7396, pump: 0x2f6db5, board: 0xd0d4d8, water: 0x5b7f5f, pipe: 0x6b7280, roof: 0x8a949e };
const EQUIP_COLOR = { IfcPump: COLOR.pump, IfcElectricDistributionBoard: COLOR.board };
const SEL = new THREE.Color(0x22d3ee);

export function buildPlant(plant, proj) {
  const [ax, ay] = proj.toXY(plant.anchor[0], plant.anchor[1]);
  const group = new THREE.Group();
  group.name = 'Trạm XLNT';
  const meshes = [], parts = new Map(), byId = new Map(plant.elements.map(e => [e.id, e]));
  const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0.05, ...extra });

  for (const e of plant.elements) {
    const g = new THREE.Group(), s = e.shape, [x, y, z] = s.at, body = [];
    g.position.set(ax + x, z, -(ay + y));
    const kind = e.ifc === 'IfcTank' ? 'tank' : e.ifc === 'IfcBuilding' ? 'building' : 'equip';
    const add = (geo, mat, isBody = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true; m.receiveShadow = true; m.userData.elementId = e.id;
      g.add(m); meshes.push(m);
      if (isBody) body.push({ m, base: mat.color.getHex() });
      return m;
    };
    const color = kind === 'equip' ? EQUIP_COLOR[e.ifc] ?? COLOR.equip : COLOR[kind];
    // nhà đặt máy thổi khí: tường nửa trong suốt để thấy máy bên trong
    const mat = std(color, e.id === 'NMK' ? { transparent: true, opacity: 0.35, depthWrite: false } : kind === 'equip' ? { metalness: 0.4, roughness: 0.5 } : {});
    if (s.kind === 'cyl') {
      add(new THREE.CylinderGeometry(s.r, s.r, s.h, kind === 'tank' ? 48 : 16).translate(0, s.h / 2, 0), mat);
      if (kind === 'tank') {
        add(new THREE.CircleGeometry(s.r - 0.35, 48).rotateX(-Math.PI / 2).translate(0, s.h + 0.02, 0), std(COLOR.water, { roughness: 0.25 }), false);
        add(new THREE.BoxGeometry(2 * s.r, 0.5, 1.2).translate(0, s.h + 0.7, 0), std(COLOR.equip, { metalness: 0.4 }), false); // cầu gạt bùn
      }
    } else {
      const [w, d, hh] = s.size;
      add(new THREE.BoxGeometry(w, hh, d).translate(0, hh / 2, 0), mat);
      if (kind === 'tank') add(new THREE.PlaneGeometry(w - 0.6, d - 0.6).rotateX(-Math.PI / 2).translate(0, hh + 0.02, 0), std(COLOR.water, { roughness: 0.25 }), false);
      if (kind === 'building' && e.id !== 'NMK') add(new THREE.BoxGeometry(w + 0.6, 0.3, d + 0.6).translate(0, hh + 0.15, 0), std(COLOR.roof), false);
    }
    group.add(g);
    parts.set(e.id, { g, body, xy: [ax + x, ay + y] });
  }

  // ống nối: đi theo trục x rồi y, nổi 0,5 m
  const pipeMat = std(COLOR.pipe, { metalness: 0.3 });
  for (const [a, b] of plant.pipes || []) {
    const pa = parts.get(a)?.xy, pb = parts.get(b)?.xy;
    if (!pa || !pb) continue;
    const v = (px, py) => new THREE.Vector3(px, 0.5, -py), path = new THREE.CurvePath();
    path.add(new THREE.LineCurve3(v(pa[0], pa[1]), v(pb[0], pa[1])));
    path.add(new THREE.LineCurve3(v(pb[0], pa[1]), v(pb[0], pb[1])));
    const m = new THREE.Mesh(new THREE.TubeGeometry(path, 24, 0.25, 8, false), pipeMat);
    m.castShadow = true;
    group.add(m);
  }

  let selected = null;
  return {
    group, meshes, name: plant.name, lot: plant.lot,
    get selected() { return selected; },
    element: id => byId.get(id),
    /** Toạ độ mặt bằng (x Đông, y Bắc) của cấu kiện; không id ⇒ anchor. */
    center: id => (id ? [...parts.get(id).xy] : [ax, ay]),
    /** Làm sáng cấu kiện đang chọn (null ⇒ bỏ chọn). */
    select(id) {
      selected = parts.has(id) ? id : null;
      for (const [k, p] of parts) for (const { m } of p.body) { m.material.emissive.copy(k === selected ? SEL : new THREE.Color(0)); m.material.emissiveIntensity = k === selected ? 0.55 : 0; }
    },
    /** Tô màu thân cấu kiện theo map { id: '#rrggbb' } (null ⇒ màu gốc). */
    tint(map) { for (const [k, p] of parts) for (const { m, base } of p.body) m.material.color.set(map?.[k] ?? base); },
    bodyColor: id => parts.get(id).body[0].m.material.color.getHexString(),
    dispose() { group.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); group.parent?.remove(group); },
  };
}
```

- [ ] **Step 4: Chạy test, phải đạt**

Run: `node --test test/asset.test.mjs`
Expected: PASS, 17 test.

Lưu ý: three.js nạp được trong Node vì `sim.js` đã import gián tiếp qua `traffic.js`, nên không cần DOM.

- [ ] **Step 5: Commit**

```bash
git add src/twin/asset/model.js test/asset.test.mjs
git commit -m "feat(twin): mô hình 3D giả lập trạm XLNT"
```

---

### Task 9: Đưa mô hình vào cảnh (`world.js`, `main.js`)

**Files:**
- Modify: `src/scene/world.js` (import, `clear()`, `setModel()`, `_bindPicking()`)
- Modify: `src/main.js` (import, `buildScene()`, `startTwin()`)

Task này chỉ kiểm được bằng trình duyệt. E2E đầy đủ nằm ở Task 13. Ở đây kiểm tay bằng `npm run dev`.

- [ ] **Step 1: `src/scene/world.js`: import và `clear()`**

Thêm vào khối import đầu tệp:

```js
import { buildPlant } from '../twin/asset/model.js';
```

Trong `clear()`, ngay sau dòng `this.buildingMeshes = [];`, thêm:

```js
    this.plant?.dispose(); this.plant = null;
```

- [ ] **Step 2: `setModel()` dựng mô hình**

Trong `setModel(data)`, ngay sau khối:

```js
    if (data.utilities) {
      this.util = buildUtilities(data.utilities, data.proj);
      this.model.add(this.util.group);
    }
```

thêm:

```js
    // mô hình công trình chi tiết (twin: trạm XLNT giả lập trên lô đã bỏ khối ước tính)
    if (data.plant && data.proj) { this.plant = buildPlant(data.plant, data.proj); this.model.add(this.plant.group); }
```

- [ ] **Step 3: `_bindPicking()` bấm cấu kiện**

Trong `_bindPicking()`, thay dòng:

```js
      const hit = this.buildingMeshes?.length ? ray.intersectObjects(this.buildingMeshes, false)[0] : null;
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
```

bằng:

```js
      const hit = this.buildingMeshes?.length ? ray.intersectObjects(this.buildingMeshes, false)[0] : null;
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      // cấu kiện mô hình trạm (gần hơn nhà thì thắng): twin chọn cấu kiện, ngoài twin hiện tip
      const pHit = this.plant ? ray.intersectObjects(this.plant.meshes, false)[0] : null;
      if (pHit && (!hit || pHit.distance <= hit.distance)) {
        const id = pHit.object.userData.elementId;
        if (this.onPlantPick?.(id, sx, sy)) { this.tipEl.hidden = true; return; }
        const el = this.plant.element(id);
        this.tipEl.innerHTML = `<b>${escapeHtml(this.plant.name)} (mô hình giả lập)</b><br>${escapeHtml(el.id + ' · ' + el.name)}`;
        this.tipEl.style.left = `${sx}px`; this.tipEl.style.top = `${sy}px`;
        this.tipEl.hidden = false;
        return;
      }
```

- [ ] **Step 4: `src/main.js`: nạp dữ liệu, bỏ khối ước tính, truyền mô hình**

4a. Thêm sau dòng `import phuhaTwin from './assets/phuha-twin.json';`:

```js
import phuhaXlnt from './assets/phuha-xlnt.json';
```

4b. Trong `buildScene`, ở lời gọi `plan = planLandUse({ ... keyOf: p => { ... } });`, thêm tham số `skipLots` trước `keyOf`:

```js
skipLots: lu.id === 'phuha' ? new Set([phuhaXlnt.lot]) : null,
```

4c. Trong lời gọi `world.setModel({ ... })` của `buildScene`, thêm sau dòng `utilities: plan ? state.landuse.utilities : null, proj,`:

```js
    plant: plan?.skipped?.length ? phuhaXlnt : null, // lô HTKT-01 nằm trong khu đang dựng ⇒ có mô hình trạm
```

4d. Trong `startTwin()`, ở lời gọi `enterTwin({ ... })`, thêm sau `sites: phuhaTwin,`:

```js
plant: phuhaXlnt,
```

- [ ] **Step 5: Kiểm tay**

Run: `npm run dev`, mở http://localhost:5173, bấm **KCN Phú Hà**, thoát twin bằng Esc. Kiểm:
- Ở góc Bắc khu, quanh ghim "XLNT", có các bể có mặt nước, một bể tròn, hai nhà, ống nối. Không có khối nhà xám ước tính chồng lên, không có cây trong lô.
- Bấm một bể thì tooltip hiện "Trạm XLNT tập trung (mô hình giả lập)" kèm mã và tên.
- Console không có lỗi.

Run: `npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/scene/world.js
git add -p src/main.js   # chỉ chọn hunk import phuhaXlnt, skipLots, plant
git commit -m "feat(scene): dựng mô hình trạm XLNT trên lô HTKT-01"
```

---

### Task 10: Thẻ cấu kiện 3 tab (`panel.js`) + CSS

**Files:**
- Create: `src/twin/asset/panel.js`
- Modify: `src/twin/hud.css` (thêm cuối tệp)

Thẻ chỉ chạy trong trình duyệt, cần DOM. Kiểm ở Task 11 (tay) và Task 13 (e2e). Node test chỉ kiểm phần định dạng thuần.

- [ ] **Step 1: Viết test hỏng cho bảng nhãn cảm biến**

Thêm vào cuối `test/asset.test.mjs`:

```js
import { SENSORS, TABS, STATE_VN } from '../src/twin/asset/panel.js';

test('thẻ cấu kiện: mọi cảm biến trong dữ liệu có nhãn, ngưỡng hiển thị đúng', () => {
  for (const e of plant.elements) for (const k of e.sensors || []) assert.ok(SENSORS[k], e.id + ' thiếu nhãn ' + k);
  assert.equal(SENSORS.vib[2], 'cam ≥ 4,5 · đỏ ≥ 7,1');
  assert.equal(SENSORS.vib[1](7.36), '7,4');
  assert.ok(SENSORS.vib[3](4.5) && !SENSORS.vib[3](4.4));
  assert.ok(SENSORS.do[3](0.9) && !SENSORS.do[3](1.2));
  assert.deepEqual(TABS.map(t => t[0]), ['bim', 'asset', 'sensors']);
  assert.equal(STATE_VN.trip, 'Dừng bảo vệ');
});
```

- [ ] **Step 2: Chạy test, phải hỏng**

Run: `node --test test/asset.test.mjs`
Expected: FAIL, `Cannot find module ... src/twin/asset/panel.js`

- [ ] **Step 3: Tạo `src/twin/asset/panel.js`**

```js
// Thẻ cấu kiện trạm XLNT (cột phải, module "Tài sản"): đầu thẻ, đường dẫn cấp, 3 tab BIM / Tài sản / Cảm biến.
// Dựng DOM khi đổi cấu kiện hoặc tab; render() mỗi giây chỉ ghi chữ và biểu đồ. Chữ từ dữ liệu ghi bằng textContent.
import * as charts from '../charts.js';
import { checkLoin } from './loin.js';
import { dayVN, dueInfo, workOrders, incidentOrder } from './maint.js';
import { VIB, DO_MIN, LEVEL_MAX } from './sensors.js';

const Q = 15 * 60e3; // bước biểu đồ cảm biến: 15 phút × 48 = 12 giờ
const nf1 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const vnDate = iso => iso.split('-').reverse().join('/');
export const TABS = [['bim', 'BIM'], ['asset', 'Tài sản'], ['sensors', 'Cảm biến']];
export const STATE_VN = { run: 'Đang chạy', standby: 'Chờ (dự phòng)', trip: 'Dừng bảo vệ' };
/** [nhãn, định dạng, chữ ngưỡng, vượt?] theo mã cảm biến. */
export const SENSORS = {
  vib: ['Rung (mm/s)', v => nf1.format(v), `cam ≥ ${nf1.format(VIB.amber)} · đỏ ≥ ${nf1.format(VIB.red)}`, v => v >= VIB.amber],
  amp: ['Dòng điện (A)', v => nf0.format(v), 'chỉ theo dõi', () => false],
  do: ['DO (mg/L)', v => nf1.format(v), `cam < ${nf1.format(DO_MIN)}`, v => v < DO_MIN],
  level: ['Mực nước (%)', v => nf0.format(v), `cam ≥ ${LEVEL_MAX}`, v => v >= LEVEL_MAX],
  flow: ['Lưu lượng (m³/h)', v => nf0.format(v), 'đầu ra trạm', () => false],
};
const GENERAL = ['Mã tài sản', 'Lớp IFC', 'Hệ thống', 'Hình học', 'Tài liệu O&M']; // mục thiếu đã có dòng riêng

const h = (tag, cls, text, parent) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
};
const setText = (e, v) => { if (e.textContent !== v) e.textContent = v; };
const button = (cls, text, parent, fn) => { const b = h('button', cls, text, parent); b.type = 'button'; b.addEventListener('click', fn); return b; };

/**
 * host: #twinHud. deps: { plant, sim (có assetsAt), seed, onLoin(on), onCrumb(level: 'site' | 'lot' | 'plant'), onTab?(id, tab) }.
 * Trả { show, select(id, tab?), setLoin(on), render(snap, events), selected, tab, loinOn, destroy }.
 */
export function makeAssetPanel(host, { plant, sim, seed, onLoin, onCrumb, onTab }) {
  const root = h('section', 'twin-assetcard', null, host);
  root.hidden = true;
  root.setAttribute('aria-label', 'Thẻ cấu kiện');
  const head = h('div', 'ac-head', null, root);
  const title = h('h3', null, '', head), stateEl = h('b', 'ac-state', '', head);
  const crumbs = h('nav', 'ac-crumbs', null, root);
  crumbs.setAttribute('aria-label', 'Cấp tài sản');
  const tabsEl = h('div', 'ac-tabs', null, root);
  const tabBtns = TABS.map(([id, name]) => { const b = button('twin-tab', name, tabsEl, () => { api.select(cur, id); onTab?.(cur, id); }); b.dataset.tab = id; return b; });
  const body = h('div', 'ac-body', null, root);
  let cur = null, tab = 'bim', loinOn = false, ups = [], last = null, builtDay = null, loinBtn = null;
  const hist = { key: '', data: null };

  const row = (label, value, bad = false, parent = body) => {
    const r = h('div', 'twin-row', null, parent);
    h('span', null, label, r);
    const v = h('b', 'twin-val' + (bad ? ' twin-bad' : ''), value, r);
    return v;
  };
  /** Chuỗi 48 điểm × 15 phút của cấu kiện cur (tính lại khi sang ô 15 phút mới hoặc đổi cấu kiện). */
  function series(t, k) {
    const key = cur + '|' + Math.floor(t / Q);
    if (hist.key !== key) {
      const end = Math.floor(t / Q) * Q;
      hist.data = Array.from({ length: 48 }, (_, i) => sim.assetsAt(end - (47 - i) * Q)[cur] || {});
      hist.key = key;
    }
    return hist.data.map(a => a[k] ?? 0);
  }
  const loinText = () => (loinOn ? 'Tắt tô theo LOIN' : 'Tô theo LOIN trên mô hình');

  function build() {
    body.replaceChildren();
    ups = [];
    const e = plant.elements.find(x => x.id === cur);
    if (!e) return;
    for (const b of tabBtns) b.classList.toggle('on', b.dataset.tab === tab);
    setText(title, `${e.id} · ${e.name}`);
    crumbs.replaceChildren();
    const [kcn, lot, name] = plant.breakdown;
    [[kcn, 'site'], [lot, 'lot'], [name, 'plant']].forEach(([text, level]) => { button('ac-crumb', text, crumbs, () => onCrumb?.(level)); h('span', 'ac-sep', '›', crumbs); });
    h('span', 'ac-crumb', plant.systems[e.system] ?? e.system ?? '—', crumbs);
    h('span', 'ac-sep', '›', crumbs);
    h('span', 'ac-crumb ac-crumb--cur', e.id, crumbs);
    const t = last?.[0]?.t ?? Date.now();
    builtDay = dayVN(t);
    if (tab === 'bim') {
      const miss = checkLoin(e);
      row('Lớp IFC', e.ifc || 'Thiếu', !e.ifc);
      row('LOD-G', String(e.lodG ?? '—'));
      row('Mã tài sản', e.asset || 'Thiếu', !e.asset);
      row('Hệ thống', plant.systems[e.system] ?? 'Thiếu', !plant.systems[e.system]);
      for (const [k, v] of Object.entries(e.props || {})) row(k, String(v));
      for (const k of miss) if (!GENERAL.includes(k)) row(k, 'Thiếu', true);
      h('h4', null, 'Tài liệu đính kèm (giả lập)', body);
      if (e.docs?.length) for (const d of e.docs) h('div', 'ac-doc', '📄 ' + d, body);
      else h('div', 'ac-doc' + (miss.includes('Tài liệu O&M') ? ' twin-bad' : ''), miss.includes('Tài liệu O&M') ? 'Thiếu tài liệu O&M' : 'Không có', body);
      h('div', 'ac-loinres' + (miss.length ? ' twin-bad' : ''), miss.length ? `LOIN: thiếu ${miss.length} mục` : 'LOIN: đạt', body);
      loinBtn = button('twin-btn ac-loin', loinText(), body, () => api.setLoin(!loinOn));
      loinBtn.setAttribute('aria-pressed', String(loinOn));
    } else if (tab === 'asset') {
      const d = dueInfo(e, t);
      if (!d) h('div', 'twin-empty', 'Không có lịch bảo trì định kỳ', body);
      else {
        row('Công việc', d.task);
        row('Chu kỳ', `${d.periodDays} ngày`);
        row('Lần cuối', vnDate(d.lastDone));
        row('Hạn tới', `${vnDate(d.nextDue)} · ${d.overdue ? `quá hạn ${d.overdue} ngày` : `còn ${d.daysLeft} ngày`}`, d.overdue > 0);
      }
      h('h4', null, 'Lệnh công việc', body);
      const list = h('div', 'ac-wo', null, body);
      let sig = null;
      ups.push((s, events) => {
        const inc = events.filter(x => x.kind === 'asset' && x.level === 'red' && x.at.site === e.id).slice(-1).map(incidentOrder);
        const all = [...inc, ...workOrders(e, s.t, seed)], next = JSON.stringify(all);
        if (next === sig) return;
        sig = next;
        list.replaceChildren();
        if (!all.length) h('div', 'twin-empty', 'Không có', list);
        for (const o of all) {
          const it = h('div', 'ac-wo__i' + (o.incident && o.result !== 'Đã xử lý' ? ' twin-bad' : ''), null, list);
          h('b', null, `${o.date} · ${o.result}`, it);
          h('span', null, `${o.task} · ${o.by}`, it);
        }
      });
    } else {
      if (!e.sensors?.length) h('div', 'twin-empty', 'Không gắn cảm biến', body);
      for (const k of e.sensors || []) {
        const [label, fmt, thr, bad] = SENSORS[k], box = h('div', 'ac-sensor', null, body);
        const v = row(label, '—', false, box);
        h('small', 'ac-thr', 'Ngưỡng: ' + thr + ' · 12 giờ qua', box);
        const ch = charts.spark([]);
        box.appendChild(ch);
        ups.push(s => {
          const x = s.assets?.[e.id]?.[k];
          setText(v, x == null ? '—' : fmt(x));
          v.classList.toggle('twin-bad', x != null && bad(x));
          ch.set(series(s.t, k));
        });
      }
    }
  }

  const api = {
    get selected() { return cur; },
    get tab() { return tab; },
    get loinOn() { return loinOn; },
    show(on) { root.hidden = !on; if (on && last) api.render(...last); },
    select(id, t = tab) {
      if (!plant.elements.some(x => x.id === id)) return;
      cur = id; tab = t; build();
      if (last) api.render(...last);
    },
    setLoin(on) {
      loinOn = !!on; onLoin?.(loinOn);
      if (loinBtn?.isConnected) { setText(loinBtn, loinText()); loinBtn.setAttribute('aria-pressed', String(loinOn)); }
    },
    render(snap, events = []) {
      last = [snap, events];
      if (root.hidden || !cur) return;
      if (tab === 'asset' && dayVN(snap.t) !== builtDay) build(); // qua nửa đêm VN: hạn bảo trì đổi
      const a = snap.assets?.[cur];
      setText(stateEl, STATE_VN[a?.state] ?? '');
      stateEl.classList.toggle('twin-bad', a?.state === 'trip');
      for (const u of ups) u(snap, events);
    },
    destroy() { root.remove(); },
  };
  return api;
}
```

- [ ] **Step 4: Thêm CSS vào cuối `src/twin/hud.css`**

```css
/* ---------- module Tài sản: thẻ cấu kiện thay cột phải ---------- */
.twin-modules .twin-tab { padding: 5px 11px; } /* 8 module vẫn nằm một hàng ở 1366 px */
.twin-assetcard { position: absolute; right: var(--t-gap); top: var(--t-top); bottom: var(--t-bottom); width: var(--t-col); display: flex; flex-direction: column; gap: 6px;
  background: var(--t-panel); border: 1px solid var(--t-line); padding: 8px 10px; overflow: auto; overscroll-behavior: contain; color: var(--t-text); font-size: 0.92em; }
.twin-assetcard[hidden], .twin--bare .twin-assetcard { display: none; }
.ac-head { display: flex; align-items: baseline; gap: 8px; }
.ac-head h3 { flex: 1; margin: 0; font-size: 1.08em; color: var(--t-ink); }
.ac-state { font-size: 0.85em; color: var(--t-green); white-space: nowrap; }
.ac-state.twin-bad { color: var(--t-red); }
.ac-crumbs { display: flex; flex-wrap: wrap; gap: 2px 4px; font-size: 0.82em; color: var(--t-dim); }
.ac-crumb { background: none; border: 0; padding: 0; color: var(--t-sky); font: inherit; cursor: pointer; }
span.ac-crumb { color: var(--t-text); cursor: default; }
.ac-crumb--cur { color: var(--t-ink); font-weight: 600; }
.ac-tabs { display: flex; gap: 4px; }
.ac-tabs .twin-tab { flex: 1; padding: 4px 6px; }
.ac-body { display: flex; flex-direction: column; gap: 4px; }
.ac-body h4 { margin: 6px 0 2px; font-size: 0.95em; color: var(--t-cyan); }
.ac-body .twin-row > span { color: var(--t-text); }
.ac-body .twin-val { text-align: right; overflow-wrap: anywhere; }
.ac-doc { font-size: 0.9em; color: var(--t-ink); }
.ac-loinres { margin-top: 4px; font-weight: 600; color: var(--t-green); }
.ac-loinres.twin-bad { color: var(--t-red); }
.ac-loin { align-self: flex-start; }
.ac-loin[aria-pressed="true"] { border-color: var(--t-cyan); color: var(--t-ink); }
.ac-wo { display: flex; flex-direction: column; gap: 4px; }
.ac-wo__i { display: flex; flex-direction: column; padding: 3px 6px; border-left: 2px solid var(--t-line); }
.ac-wo__i b { color: var(--t-ink); font-weight: 600; }
.ac-wo__i.twin-bad { border-left-color: var(--t-red); }
.ac-wo__i.twin-bad b { color: var(--t-red); }
.ac-sensor { padding: 4px 0; border-top: 1px solid var(--t-line); }
.ac-thr { color: var(--t-dim); font-size: 0.8em; }
.ac-sensor .twin-spark { width: 100%; height: 36px; display: block; }
```

- [ ] **Step 5: Chạy test**

Run: `npm test`
Expected: PASS. Node import được `panel.js` vì `charts.js` chỉ gọi `document` khi dựng biểu đồ, không gọi lúc nạp.

- [ ] **Step 6: Commit**

```bash
git add src/twin/asset/panel.js src/twin/hud.css test/asset.test.mjs
git commit -m "feat(twin): thẻ cấu kiện 3 tab BIM / Tài sản / Cảm biến"
```

---

### Task 11: Nối module "Tài sản" vào twin (`hud.js`, `index.js`, `editor.js`)

**Files:**
- Modify: `src/twin/hud.js` (`MODULES`, `PANELS`)
- Modify: `src/twin/index.js` (import, `enterTwin`, `focusEvent`, `tick`, cleanup)
- Modify: `src/twin/editor.js` (nút trên thẻ lô)

- [ ] **Step 1: `src/twin/hud.js`: thêm module và 3 bảng cột trái**

1a. Trong `MODULES`, thêm `['assets', 'Tài sản']` vào cuối mảng:

```js
export const MODULES = [
  ['overview', 'Tổng quan'], ['lease', 'Cho thuê'], ['energy', 'Năng lượng'], ['env', 'Môi trường'],
  ['ghg', 'KNK'], ['security', 'An ninh'], ['traffic', 'Giao thông'], ['assets', 'Tài sản'],
];
```

1b. Trong `const PANELS = { ... }`, thêm khoá `assets` sau `traffic: [...]`. Cột phải để rỗng `[]` vì thẻ cấu kiện nằm ở đó.

```js
  assets: [
    [['Trạm XLNT 12.000 m³/ngđ', ['big', s => s.assets?.['FIT-01']?.flow ?? 0, 'm³/h đầu ra', f0], ['row', 'Cấu kiện đạt LOIN', (s, c) => (c.loin ? `${c.loin.ok}/${c.loin.total}` : '—'), String]],
      ['Bảo trì', ['row', 'Quá hạn', s => s.assetsDue?.length ?? 0, f0, v => v > 0], ['row', 'Đến hạn trong 7 ngày', (s, c) => c.maint?.dueSoon.length ?? 0, f0],
        ['list', s => (s.assetsDue || []).map(d => [d.id, `quá ${f0(d.days)} ngày`]), 2]],
      ['Thiếu thông tin (LOIN)', ['list', (s, c) => (c.loin?.missing || []).map(m => [m.id, m.miss.join(', ')]), 3]]],
    [],
  ],
```

- [ ] **Step 2: `src/twin/index.js`: import và tạo sim kèm trạm**

2a. Thêm vào khối import:

```js
import { makeAssetPanel } from './asset/panel.js';
import { loinSummary } from './asset/loin.js';
import { maintSummary } from './asset/maint.js';
```

2b. Trong `enterTwin(opts)`, thêm `plant = null` vào phần destructure `opts`:

```js
  const { world, store, rec, proj, infra, sites, lat, lon, onRebuild, onReplace, getWeather = () => null, onLayout, onClock, camImg = {}, plant = null } = opts;
```

2c. Trong lời gọi `makeSim({ ... })`, thêm `plant` vào cuối danh sách tham số: `..., field: rec.field, plant })`.

2d. Ngay sau vòng `for (const c of sites?.cameras || []) { ... }` (trước `let pinSig = null;`), thêm:

```js
  // cấu kiện trạm XLNT: toạ độ cho ghim sự kiện, bay máy quay, camera gần nhất
  const plantXY = id => {
    const [ax, ay] = proj.toXY(...plant.anchor), e = id && plant.elements.find(x => x.id === id);
    return e ? [ax + e.shape.at[0], ay + e.shape.at[1]] : [ax, ay];
  };
  for (const e of plant?.elements || []) siteAt[e.id] = proj.toLL(...plantXY(e.id));
  const loin = plant ? loinSummary(plant) : null;
  const loinMap = loin && Object.fromEntries(plant.elements.map(e => [e.id, loin.missing.some(m => m.id === e.id) ? '#ef4444' : '#22c55e']));
```

- [ ] **Step 3: `twin.setModule`, `openAsset`, `selectAsset`**

3a. Trong đối tượng `twin`, thay dòng `setModule(name) { ... },` bằng:

```js
    setModule(name) {
      twin.module = name; hud.setModule(name);
      assetPanel?.show(name === 'assets');
      if (name === 'assets') {
        if (!assetPanel.selected) twin.selectAsset(plant.scenario.duty);
        world.plant?.tint(assetPanel.loinOn ? loinMap : null);
      } else { world.plant?.select(null); world.plant?.tint(null); }
      if (lastSnap) refreshTint(lastSnap);
    },
    /** Chọn cấu kiện trạm (làm sáng trên mô hình + thẻ). */
    selectAsset(id, tab) { assetPanel?.select(id, tab); world.plant?.select(assetPanel?.selected ?? null); },
    /** Mở module Tài sản, chọn cấu kiện, bay tới (dist mặc định 180 = cả trạm; truyền id + dist nhỏ để bay sát). */
    openAsset(id = plant?.scenario?.duty, tab = 'bim', { loin: lo, dist = 180, whole = dist >= 150 } = {}) {
      if (!plant) return Promise.resolve();
      if (twin.module !== 'assets') twin.setModule('assets');
      twin.selectAsset(id, tab);
      if (lo != null) assetPanel.setLoin(lo);
      const [x, y] = plantXY(whole ? null : id);
      return world.flyTo({ x, y, dist, pitch: 50, ms: flyMs() });
    },
```

3b. Ngay sau `const editor = makeEditor(twin, host); twin.editor = editor;`, thêm:

```js
  const assetPanel = plant ? makeAssetPanel(host, {
    plant, sim, seed: rec.id,
    onLoin: on => world.plant?.tint(on ? loinMap : null),
      // đường dẫn cấp: KCN ⇒ toàn khu, HTKT-01 ⇒ khung lô, Trạm ⇒ cả trạm (flyLevel('lot') bay tới lô đang chọn, không phải lô trạm)
    onCrumb: level => (level === 'plant' ? twin.openAsset(assetPanel.selected, assetPanel.tab)
      : level === 'lot' && lotRings[plant.lot] ? flyBox(bboxOfLots([plant.lot])) : flyLevel('site')),
  }) : null;
  twin.assetPanel = assetPanel;
  twin.plant = plant;
```

3c. Trong `new Hud(host, { ... })`, đổi `onModule: name => twin.setModule(name),` thành:

```js
    onModule: name => (name === 'assets' ? twin.openAsset() : twin.setModule(name)),
```

- [ ] **Step 4: Sự kiện thiết bị mở thẻ**

Trong `function focusEvent(e, { ack = true } = {})`, thay hai dòng cuối:

```js
    showCam(nearestCamera(sites?.cameras, xy, proj.toXY));
    return e.at.lot ? flyBox(bboxOfLots([k])) : world.flyTo({ x: xy[0], y: xy[1], dist: 260, pitch: 55, ms: flyMs() });
```

bằng:

```js
    showCam(nearestCamera(sites?.cameras, xy, proj.toXY));
    if (plant && (e.kind === 'asset' || e.kind === 'asset-due')) return twin.openAsset(e.at.site, e.kind === 'asset' ? 'sensors' : 'asset', { dist: 60 });
    return e.at.lot ? flyBox(bboxOfLots([k])) : world.flyTo({ x: xy[0], y: xy[1], dist: 260, pitch: 55, ms: flyMs() });
```

- [ ] **Step 5: `tick`, bấm mô hình, dọn dẹp**

5a. Trong `tick()`, thay dòng:

```js
    hud.render(snap, events, { lots: sim.lots, hist, months, sites });
```

bằng:

```js
    hud.render(snap, events, { lots: sim.lots, hist, months, sites, loin, maint: plant ? maintSummary(plant, t) : null });
    assetPanel?.render(snap, events);
```

5b. Ngay sau dòng `world.onLotPick = (key, sx, sy, b) => { twin.selectLot(key, b); return true; };`, thêm:

```js
  // bấm cấu kiện trạm: chuyển module Tài sản (không bay), giữ tab đang xem
  world.onPlantPick = id => { if (!plant) return false; if (twin.module !== 'assets') twin.setModule('assets'); twin.selectAsset(id, assetPanel.tab); return true; };
```

5c. Trong `cleanup()` của `active`, ngay sau `world.onLotPick = null;`, thêm:

```js
 world.onPlantPick = null; world.plant?.select(null); world.plant?.tint(null); assetPanel?.destroy();
```

- [ ] **Step 6: `src/twin/editor.js`: nút trên thẻ lô HTKT-01**

6a. Ngay sau `const editBtn = btn('twin-btn', 'Sửa', actions, () => openForm());`, thêm:

```js
  const plantBtn = btn('twin-btn', 'Mở mô hình công trình', actions, () => { closeCard(); twin.openAsset?.(); });
  plantBtn.hidden = true;
```

6b. Trong `function showLot(key, b = null) {`, ngay sau `curKey = key; curB = ...;`, thêm:

```js
    plantBtn.hidden = key !== twin.plant?.lot;
```

Lưu ý: `twin.plant` được gán sau khi `makeEditor` chạy (bước 3b), nhưng `showLot` chỉ chạy khi người dùng bấm, lúc đó `twin.plant` đã có.

- [ ] **Step 7: Kiểm tay**

Run: `npm test`, rồi `npm run dev`, mở http://localhost:5173, bấm **KCN Phú Hà**.

| Thao tác | Mong đợi |
|---|---|
| Menu module | Có mục "Tài sản", menu không xuống hàng |
| Bấm "Tài sản" | Bay tới trạm. Cột trái có 3 bảng. Cột phải là thẻ "MTK-02 · Máy thổi khí số 2". MTK-02 sáng viền xanh |
| Tab BIM, bấm "Tô theo LOIN trên mô hình" | MX-01, P-03, T-07 đỏ; các cấu kiện khác xanh |
| Tab Tài sản | Hạn tới đỏ, "quá hạn 12 ngày", 4 lệnh công việc |
| Tab Cảm biến | Rung, dòng điện, biểu đồ 12 giờ có đoạn tăng |
| Bấm bể tròn T-05 trên 3D | Thẻ đổi sang T-05 |
| Bấm cảnh báo "MTK-02 rung ..." trên dải | Module Tài sản, tab Cảm biến, bay sát |
| Bấm "An ninh" | Thẻ ẩn, mô hình về màu gốc |
| Bấm lô HTKT-01 (nền) | Thẻ lô có nút "Mở mô hình công trình" |
| Esc | Thoát twin, không lỗi console |

- [ ] **Step 8: Commit**

```bash
git add src/twin/hud.js src/twin/index.js src/twin/editor.js
git commit -m "feat(twin): module Tài sản — chọn cấu kiện, tô LOIN, cảnh báo thiết bị"
```

---

### Task 12: Tour tự chạy thêm 2 điểm dừng

**Files:**
- Modify: `src/twin/tour.js` (`tourSteps`, `runTour`)
- Test: `test/tour.test.mjs`

- [ ] **Step 1: Viết test hỏng**

Thêm vào cuối `test/tour.test.mjs`:

```js
test('tourSteps: có trạm ⇒ 2 điểm dừng Tài sản sau An ninh, trước KNK', () => {
  const s = tourSteps(snap, sim, events, { duty: 'MTK-02' });
  assert.deepEqual(s.map(x => x.module), ['overview', 'lease', 'energy', 'security', 'assets', 'assets', 'ghg']);
  assert.deepEqual(s[4].target, { asset: 'MTK-02', tab: 'bim', loin: true });
  assert.deepEqual(s[5].target, { asset: 'MTK-02', tab: 'sensors', loin: false });
  assert.deepEqual(tourSteps(snap, sim, events).map(x => x.module), ['overview', 'lease', 'energy', 'security', 'ghg']); // không có trạm: như cũ
});

test('runTour: điểm dừng tài sản gọi openAsset, không selectLot', async () => {
  const log = [], ac = new AbortController();
  const twin = {
    sim, events, snap, world: { rotate() {} }, plant: { scenario: { duty: 'MTK-02' } },
    setTime() {}, setModule: m => log.push('m:' + m), setLevel() {}, closeLot() {}, flyLevel() {}, flySite() {}, hideEvent() {},
    selectLot: k => log.push('lot:' + k), focusEvent() { return new Promise(() => {}); },
    openAsset: (id, tab, o) => { log.push(`asset:${id}:${tab}:${o.loin}`); if (tab === 'sensors') ac.abort(); return new Promise(() => {}); },
  };
  await runTour(twin, { signal: ac.signal, ms: 1 });
  assert.deepEqual(log.filter(x => x.startsWith('asset:')), ['asset:MTK-02:bim:true', 'asset:MTK-02:sensors:false']);
  assert.ok(!log.includes('m:assets'), 'openAsset tự đổi module, tour không gọi setModule("assets")');
});
```

- [ ] **Step 2: Chạy test, phải hỏng**

Run: `node --test test/tour.test.mjs`
Expected: FAIL, danh sách module chưa có `assets`.

- [ ] **Step 3: Sửa `src/twin/tour.js`**

3a. Đổi chữ ký và thêm điểm dừng trong `tourSteps`:

```js
/** Các điểm dừng cho một vòng: [{ module, target: { site | lot | event | asset }, ms }]; thiếu dữ liệu ⇒ bỏ bước. plant: { duty } (máy chính của trạm) nếu có. */
export function tourSteps(snap, sim, events = [], plant = null) {
```

Ngay trước dòng `const mand = (snap?.ghg?.mandatory || []).filter(k => snap.lots?.[k]);`, thêm:

```js
  if (plant?.duty) { // câu chuyện trạm XLNT: thiếu thông tin LOIN → cảm biến máy thổi khí
    steps.push({ module: 'assets', target: { asset: plant.duty, tab: 'bim', loin: true }, ms: 7000 });
    steps.push({ module: 'assets', target: { asset: plant.duty, tab: 'sensors', loin: false }, ms: 7000 });
  }
```

3b. Trong `runTour`, đổi dòng lặp:

```js
    for (const s of tourSteps(twin.snap, twin.sim, twin.events)) {
```

thành:

```js
    for (const s of tourSteps(twin.snap, twin.sim, twin.events, twin.plant?.scenario)) {
```

3c. Trong thân vòng lặp, ngay sau dòng `const dur = ms ?? s.ms, { lot, site, event } = s.target;`, thêm:

```js
      if (s.target.asset) { // openAsset tự đổi module + bay; không chờ chuyến bay
        twin.closeLot();
        twin.openAsset(s.target.asset, s.target.tab, { loin: s.target.loin });
        await wait(dur, signal);
        continue;
      }
```

3d. Trong `src/twin/index.js`, `setModule` gọi `world.plant?.tint(null)` khi rời module nên LOIN tự tắt. Bước tour thứ hai truyền `loin: false` nên mô hình về màu gốc trước khi sang KNK.

- [ ] **Step 4: Chạy toàn bộ test**

Run: `npm test`
Expected: PASS. Test tour cũ gọi `tourSteps(snap, sim, events)` không có `plant`, nên vẫn ra 5 điểm dừng.

- [ ] **Step 5: Commit**

```bash
git add src/twin/tour.js test/tour.test.mjs
git commit -m "feat(twin): tour tự chạy qua trạm XLNT (LOIN, cảm biến)"
```

---

### Task 13: E2E, README, kiểm cuối

**Files:**
- Modify: `test/twin-e2e.mjs`
- Modify: `README.md` (mục "Demo digital twin KCN Phú Hà")

- [ ] **Step 1: Sửa vòng module trong e2e**

Trong `test/twin-e2e.mjs`, vòng:

```js
for (const m of ['lease', 'energy', 'env', 'ghg', 'security', 'traffic']) {
```

giữ nguyên. Module `assets` có cột phải là thẻ, không phải 3 bảng, nên `check()` (đòi `panels === 6`) không áp dụng. Kiểm riêng ở bước 2.

Ở đoạn chọn cảnh báo để bấm (`const pick = await page.evaluate(cams => {`), loại bỏ cảnh báo thiết bị. Lý do: bấm cảnh báo thiết bị sẽ chuyển sang module Tài sản, mà các bước sau đó (tua 02:00, đọc bảng "Điện mặt trời") cần module Tổng quan. Đổi dòng:

```js
  const tw = window.__twin, slots = tw.hud.slots.filter(s => s.b.offsetParent && s.b._ev); // ô thứ 5 ẩn bằng CSS ở 1366
```

thành:

```js
  const tw = window.__twin, slots = tw.hud.slots.filter(s => s.b.offsetParent && s.b._ev && !/^asset/.test(s.b._ev.kind)); // ô thứ 5 ẩn bằng CSS ở 1366; cảnh báo thiết bị đổi module ⇒ bỏ
```

- [ ] **Step 2: Thêm khối kiểm module Tài sản**

Chèn ngay **trước** dòng `// Task 6: tô màu lô theo module, ghim, bay máy quay`:

```js
// Module Tài sản: thẻ cấu kiện, 3 tab, tô LOIN, bấm mô hình, không chồng HUD
await page.click('.twin-modules [data-module="assets"]');
await page.waitForTimeout(1600);
const as0 = await page.evaluate(() => {
  const tw = window.__twin, card = document.querySelector('.twin-assetcard');
  const r = card.getBoundingClientRect(), cam = document.querySelector('.twin-cam').getBoundingClientRect();
  return {
    shown: !card.hidden, title: card.querySelector('h3').textContent, panels: document.querySelectorAll('.twin-col--l .twin-panel').length,
    sel: tw.world.plant?.selected, overlapCam: r.left < cam.right && cam.left < r.right && r.top < cam.bottom && cam.top < r.bottom,
    oneRow: new Set([...document.querySelectorAll('.twin-modules .twin-tab')].map(b => Math.round(b.getBoundingClientRect().top))).size === 1,
    noHouse: !tw.world.buildings.some(b => b.lot === 'HTKT-01'),
  };
});
console.log('assets', JSON.stringify(as0));
assert.ok(as0.shown && as0.title.startsWith('MTK-02') && as0.sel === 'MTK-02', 'module Tài sản không mở thẻ MTK-02');
assert.ok(as0.panels === 3 && !as0.overlapCam && as0.oneRow && as0.noHouse, 'bố cục module Tài sản sai');
await page.screenshot({ path: `${OUT}/twin-assets-bim.png` });
await page.click('.twin-assetcard .ac-loin');
await page.waitForTimeout(300);
const tinted = await page.evaluate(() => ['MX-01', 'P-03', 'T-07', 'MTK-02'].map(id => window.__twin.world.plant.bodyColor(id)));
assert.deepEqual(tinted, ['ef4444', 'ef4444', 'ef4444', '22c55e'], 'tô LOIN sai');
await page.screenshot({ path: `${OUT}/twin-assets-loin.png` });
for (const tab of ['asset', 'sensors']) {
  await page.click(`.twin-assetcard .ac-tabs [data-tab="${tab}"]`);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/twin-assets-${tab}.png` });
}
const tabs = await page.evaluate(() => ({
  spark: document.querySelectorAll('.twin-assetcard .twin-spark').length,
  path: document.querySelector('.twin-assetcard .twin-spark__l')?.getAttribute('d')?.length ?? 0,
}));
assert.ok(tabs.spark === 2 && tabs.path > 20, 'tab Cảm biến thiếu biểu đồ');
await page.click('.twin-assetcard .ac-tabs [data-tab="asset"]');
assert.match(await page.textContent('.twin-assetcard .ac-body'), /quá hạn 12 ngày/);
// bấm thẳng vào bể tròn T-05 trên màn hình ⇒ thẻ đổi
const t05 = await page.evaluate(() => {
  const w = window.__twin.world, [x, y] = w.plant.center('T-05');
  const v = new w.camera.position.constructor(x, 1, -y).project(w.camera), r = w.renderer.domElement.getBoundingClientRect();
  return { sx: r.left + (v.x + 1) / 2 * r.width, sy: r.top + (1 - v.y) / 2 * r.height };
});
await page.mouse.click(t05.sx, t05.sy);
await page.waitForTimeout(500);
assert.ok((await page.textContent('.twin-assetcard h3')).startsWith('T-05'), 'bấm mô hình không đổi thẻ');
// rời module ⇒ thẻ ẩn, mô hình về màu gốc
await page.click('.twin-modules [data-module="overview"]');
await page.waitForTimeout(500);
assert.ok(await page.$eval('.twin-assetcard', e => e.hidden), 'thẻ cấu kiện còn hiện ở Tổng quan');
assert.notEqual(await page.evaluate(() => window.__twin.world.plant.bodyColor('MX-01')), 'ef4444', 'màu LOIN còn sau khi rời module');
// cảnh báo thiết bị ⇒ module Tài sản, tab Cảm biến (lấy sự kiện có sẵn hoặc dựng một sự kiện giả qua focusEvent)
const viaEvent = await page.evaluate(async () => {
  const tw = window.__twin, e = tw.events.find(x => x.kind === 'asset') ?? { id: 'asset:MTK-02:0', kind: 'asset', level: 'red', t: Date.now(), text: 'thử', at: { site: 'MTK-02' }, state: 'new' };
  tw.focusEvent(e, { ack: false });
  await new Promise(r => setTimeout(r, 300));
  return { mod: tw.module, tab: tw.assetPanel.tab, sel: tw.assetPanel.selected };
});
assert.deepEqual(viaEvent, { mod: 'assets', tab: 'sensors', sel: 'MTK-02' }, 'cảnh báo thiết bị không mở đúng thẻ');
await page.click('.twin-modules [data-module="overview"]');
await page.evaluate(() => window.__twin.hideEvent());
```

Lưu ý: `t05` lấy toạ độ màn hình bằng cách chiếu điểm tâm bể (cao 1 m) qua camera. `w.camera.position.constructor` là `THREE.Vector3`; dùng nó để khỏi import three trong trang.

- [ ] **Step 3: README**

Trong `README.md`, mục "Demo digital twin KCN Phú Hà":

3a. Ở dòng `**Module** (menu giữa trên): ...`, thêm "Tài sản" sau "Giao thông".

3b. Ngay trước tiêu đề `### Số liệu là giả lập`, thêm:

```markdown
### Module Tài sản (trạm XLNT, lô HTKT-01)

Câu chuyện "dữ liệu xuống tới thiết bị" theo Hướng dẫn BIM 1986/QĐ-BXD. Lô HTKT-01 có mô hình giả lập trạm xử lý nước thải 12.000 m³/ngày đêm (19 cấu kiện: bể, nhà, bơm, máy thổi khí, tủ điện), thay khối nhà ước tính.

- **BIM:** bấm cấu kiện xem lớp IFC, LOD-G, mã tài sản, thuộc tính, tài liệu (chỉ tên tệp). "Tô theo LOIN" tô đỏ cấu kiện thiếu thông tin (cố ý thiếu: MX-01, P-03, T-07).
- **Tài sản:** đường dẫn KCN › HTKT-01 › Trạm › hệ thống › thiết bị, lịch bảo trì, lệnh công việc. MTK-02 luôn quá hạn 12 ngày.
- **Cảm biến:** rung, dòng điện, DO, mực nước, lưu lượng, biểu đồ 12 giờ. Mỗi 6 giờ MTK-02 rung tăng (cảnh báo cam ≥ 4,5 mm/s, đỏ ≥ 7,1 mm/s) rồi dừng bảo vệ, MTK-01 chạy thay.
- Vào bằng menu "Tài sản", nút "Mở mô hình công trình" trên thẻ lô HTKT-01, hoặc bấm cảnh báo thiết bị. Tour tự chạy có 2 điểm dừng ở trạm.

Không đọc tệp IFC thật; hình khối, thuộc tính, lịch bảo trì, cảm biến đều là **giả lập** (`src/assets/phuha-xlnt.json`, `src/twin/asset/`). Ngưỡng rung lấy theo thang ISO 10816 nhóm II để tham khảo.
```

- [ ] **Step 4: Chạy toàn bộ kiểm thử**

Run: `npm test`
Expected: PASS, 65 test (44 cũ + 18 trong `asset.test.mjs` + 1 trong `twin.test.mjs` + 2 trong `tour.test.mjs`).

Run: `npm run build && npm run test:e2e`
Expected:
- Dòng `dist/index.html x.xx MB` dưới 3 MB. Trước thay đổi là khoảng 1,92 MB, dữ liệu mới thêm khoảng 15 KB.
- Kết thúc bằng `twin e2e: PASS`.
- Ảnh `twin-assets-*.png` có trong `test/out/`.

Mở xem các ảnh `test/out/twin-assets-bim.png`, `twin-assets-loin.png`, `twin-assets-sensors.png`. Kiểm: thẻ không tràn, chữ không bị cắt, mô hình nhìn rõ.

- [ ] **Step 5: Commit**

```bash
git add test/twin-e2e.mjs README.md
git commit -m "test(twin): e2e module Tài sản; docs: README trạm XLNT giả lập"
```

