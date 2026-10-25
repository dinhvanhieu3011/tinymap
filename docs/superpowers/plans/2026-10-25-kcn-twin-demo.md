# Demo Digital Twin KCN Phú Hà — Kế hoạch triển khai

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Thêm chế độ "trung tâm điều hành KCN" cho quy hoạch Phú Hà: bộ dữ liệu riêng cho từng quy hoạch (nhập lại giữ chỉnh tay), số liệu giả lập realtime, giao diện big screen phủ trên cảnh 3D, bấm sửa lô/nhà/cây theo danh mục mẫu, tua lại 24 giờ, tự chạy.

**Architecture:** Mọi thứ mới nằm trong `src/twin/`. Lõi thuần (không DOM, không three): `store.js` (gộp khi nhập lại), `sim.js` (giả lập có định theo hạt giống + thời điểm), `events.js` (sinh cảnh báo từ ảnh chụp sim), `catalog.js` (mẫu nhà/cây). Lớp giao diện: `hud.js` + `charts.js` + `editor.js` + `tour.js`, nối vào `main.js` qua một hàm `enterTwin(ctx)`. `world.js` chỉ thêm vài API nhỏ (tô màu lô, bay máy quay, ghim, chụp ảnh mẫu). `planLandUse` nhận thêm `overrides`.

**Tech Stack:** JS thuần (ES modules, Node 24), three.js 0.186, Leaflet, esbuild đóng gói một file `dist/index.html`. Kiểm thử lõi: `node --test`. Kiểm thử đầu-cuối: `test/run.mjs` (Playwright Chromium).

**Spec:** [docs/superpowers/specs/2026-10-25-kcn-twin-demo-design.md](../specs/2026-10-25-kcn-twin-demo-design.md) · bản phác giao diện: [2026-10-25-kcn-twin-layout-v3.html](../specs/2026-10-25-kcn-twin-layout-v3.html)

## Global Constraints

- Chạy hoàn toàn trên trình duyệt, không máy chủ; build ra **một** file `dist/index.html`. Không thêm framework UI, không thêm thư viện biểu đồ (vẽ SVG tay).
- Không thêm dependency mới vào `package.json`.
- Toàn bộ chữ giao diện tiếng Việt; số định dạng `vi-VN` (dấu phẩy thập phân).
- Chế độ twin chỉ bật với quy hoạch `id = 'phuha'`.
- Giả lập **có định**: cùng `seed` + cùng thời điểm ⇒ cùng kết quả. Không dùng `Math.random()` trong `src/twin/` (dùng `rng`/`hashSeed` từ `src/geo.js`).
- Laptop 16:9 (1366×768 → 1920×1080), card tích hợp: không dùng hậu kỳ bloom; phát sáng bằng vật liệu emissive + CSS. Mục tiêu ≥ 30 fps ở Tổng quan.
- Bảng nổi: mỗi bên tối đa 3 bảng; có nút ẩn/hiện tất cả.
- Hằng số (đặt trong `sim.js`, xuất ra để chỉnh): hệ số lưới `GRID_EF = 0.66` tCO₂/MWh *(cần xác nhận)*; `TOE_PER_MWH = 0.1543` *(cần xác nhận)*; ngưỡng kiểm kê `3000` tCO₂e/năm hoặc `1000` TOE/năm; hạn nộp 31/3; QCVN 40 cột B: `COD 150`, `BOD5 50`, `TSS 100` mg/L, `pH 5.5–9`.
- Mã mới theo phong cách sẵn có: chú thích tiếng Việt ngắn, hàm nhỏ, `ponytail:` cho chỗ cố ý đơn giản.

## Review Focus

1. **Lô bị sửa tay thành "trống" giữa lúc đang có cảnh báo/số liệu** → điện, lao động, CO₂e của lô về 0 ngay, cảnh báo của lô đó đóng; tổng toàn khu khớp tổng các lô. *(Test ở Task 2: `edit to vacant zeros lot`.)*
2. **Nhập lại file mất một lô đã sửa tay, hoặc file mới thiếu cột `kyhieu`** → bỏ chỉnh tay của lô mất; thiếu cột thì báo lỗi rõ ràng, không xoá dữ liệu cũ. *(Test ở Task 1: `missing key field keeps old record`.)*
3. **Tua tới thời điểm ban đêm / qua nửa đêm** → điện mặt trời = 0, giao thông thấp, đồng hồ và ngày/đêm 3D khớp thanh tua; nút "Trực tiếp" đưa về giờ thật. *(Test ở Task 2: `night solar zero`; Task 8: kiểm thử đầu-cuối kéo tua 02:00.)*
4. **IndexedDB không dùng được (cửa sổ ẩn danh, bị chặn)** → twin vẫn chạy với dữ liệu gốc Phú Hà, chỉ báo "không lưu được chỉnh sửa". *(Test ở Task 1: `store falls back to memory`.)*
5. **Laptop màn 1366×768** → bảng không đè lên nhau, không thanh cuộn ngang, chữ số chính ≥ 14px. *(Test ở Task 5: chụp màn hình ở 1366×768 và kiểm tra khung các bảng không giao nhau.)*

---

## File Structure

| File | Trách nhiệm |
|---|---|
| `src/twin/store.js` *(tạo)* | IndexedDB `tinymap-plans` (store `plans`, khoá `id`); `mergeReimport` thuần; xuất/nhập JSON; dự phòng bộ nhớ |
| `src/twin/sim.js` *(tạo)* | Giả lập: hồ sơ lô (doanh nghiệp, ngành…), `snapshot(utcMs)` trả số liệu toàn khu + theo lô |
| `src/twin/events.js` *(tạo)* | Từ chuỗi snapshot sinh sự kiện có mức, vị trí, trạng thái xử lý |
| `src/twin/catalog.js` *(tạo)* | Danh mục mẫu nhà/cây mặc định; gán loại đất → mẫu; áp `overrides` |
| `src/assets/phuha-twin.json` *(tạo)* | Toạ độ cổng, camera, bãi đỗ, đầu báo cháy, tên các trạm cho Phú Hà |
| `src/assets/cam/*.jpg` *(tạo)* | 4–6 ảnh camera mẫu nén nhỏ (≤ 40 KB/ảnh, ảnh tự chụp từ cảnh 3D hoặc ảnh CC0) |
| `src/twin/charts.js` *(tạo)* | SVG: `donut`, `bars`, `gauge`, `spark` |
| `src/twin/hud.js` + `src/twin/hud.css` *(tạo)* | Lớp giao diện big screen: tiêu đề, đồng hồ, cấp nhìn, menu module, 2 cột bảng, dải cảnh báo + thanh tua, camera, nút ẩn bảng, nút tự chạy |
| `src/twin/editor.js` *(tạo)* | Thẻ lô, form sửa, bảng cấu hình mẫu dạng lưới ảnh |
| `src/twin/tour.js` *(tạo)* | Kịch bản tự chạy |
| `src/twin/index.js` *(tạo)* | `enterTwin(ctx)` / `exitTwin()`: nối store + sim + hud + world |
| `src/landuse.js` *(sửa)* | `planLandUse` nhận `overrides` theo mã lô; gắn `lot` (mã lô) vào mỗi công trình, cây |
| `src/scene/world.js` *(sửa)* | `setLotTint`, `flyTo`, `setPins`, `pickLot` callback, `snapshotTemplate` |
| `src/scene/builders.js` *(sửa)* | `buildTrees` tôn trọng `t.species` (màu, dáng, cỡ) |
| `src/main.js` *(sửa)* | Nút "Twin", chuyển nạp Phú Hà sang `store.js`, gọi `enterTwin` |
| `index.html`, `src/styles.css` *(sửa)* | Nút "Twin", chỗ gắn HUD |
| `test/twin.test.mjs` *(tạo)* | Kiểm thử lõi bằng `node --test` |
| `test/run.mjs` *(sửa)* | Kịch bản đầu-cuối twin |
| `README.md` *(sửa)* | Mục "Demo digital twin KCN Phú Hà" |

---

### Task 1: Bộ dữ liệu quy hoạch và nhập lại

**Files:**
- Create: `src/twin/store.js`, `test/twin.test.mjs`
- Modify: `src/main.js:187-198` (nạp/ghi Phú Hà qua store), `src/main.js:340-366` (`loadLanduse` lưu theo `id`)

**Interfaces:**
- Produces:
  - `planId(fileName: string) => string`: chữ thường, bỏ dấu, bỏ đuôi, bỏ hậu tố `_v\d+|-v\d+|\s*\(\d+\)` → `'PhuHa_v2.zip' → 'phuha'`.
  - `mergeReimport(oldRec: PlanRecord|null, features: Feature[], keyField: string) => { rec: PlanRecord, kept: number, dropped: number, replaced: number }`. Ném `Error('Thiếu cột mã lô: ' + keyField)` nếu không feature nào có `keyField`.
  - `PlanRecord = { id, name, keyField, features, field, overrides: { [lotKey]: LotOverride }, catalog: CatalogState|null, savedAt }`.
  - `LotOverride = { status?, company?, house?: templateId, levels?, tree?: templateId, objects?: { [objectId]: { house?|tree? } } }`.
  - `openStore() => Promise<{ get(id), put(rec), list(), del(id), persistent: boolean }>`: IndexedDB `tinymap-plans`; nếu `indexedDB.open` lỗi/ném thì trả bản trong bộ nhớ với `persistent: false`.
  - `exportPlan(rec) => Blob` (JSON), `importPlan(file: File) => Promise<PlanRecord>`.

- [ ] **Step 1: Viết test hỏng** trong `test/twin.test.mjs` (dùng `node:test`, `node:assert/strict`, đọc `src/assets/phuha.json`):
  - `planId`: `'PhuHa_v2.zip' → 'phuha'`, `'Phú Hà (3).zip' → 'phuha'`.
  - `reimport keeps edits of surviving lots`: rec cũ có overrides cho `CN-01`, `CN-02`; features mới = phuha bỏ `CN-02` ⇒ `rec.overrides` có `CN-01`, không có `CN-02`, `kept === 1`, `dropped === 1`, `replaced === 48`.
  - `missing key field keeps old record`: features không có `kyhieu` ⇒ ném lỗi đúng chuỗi.
  - `store falls back to memory`: đặt `globalThis.indexedDB = undefined` ⇒ `openStore()` trả `persistent === false`, `put` rồi `get` trả lại đúng bản ghi.
- [ ] **Step 2:** `node --test test/` → FAIL (`Cannot find module '../src/twin/store.js'`).
- [ ] **Step 3: Viết `src/twin/store.js`** theo Interfaces. `mergeReimport` khớp theo `String(props[keyField]).trim()`.
- [ ] **Step 4:** `node --test test/` → PASS.
- [ ] **Step 5: Nối vào `main.js`**: preset Phú Hà ⇒ `store.get('phuha')`, không có thì tạo từ `phuha.json`; nhập SHP/GeoJSON có `planId === 'phuha'` ⇒ `mergeReimport` + toast `Đã thay ${replaced} lô, giữ chỉnh sửa của ${kept} lô, bỏ ${dropped}`. Giữ nguyên luồng cũ cho quy hoạch khác (khoá `landuse` cũ vẫn đọc được). Nhận thêm `.geojson,.json` trong `#shpInput`.
- [ ] **Step 6:** `npm run build` không lỗi; mở `dist/index.html`, bấm ví dụ Phú Hà, tải lại trang ⇒ vẫn là Phú Hà.
- [ ] **Step 7: Commit** `feat(twin): bộ dữ liệu theo quy hoạch, nhập lại giữ chỉnh tay`

---

### Task 2: Giả lập số liệu

**Files:**
- Create: `src/twin/sim.js`
- Test: `test/twin.test.mjs`

**Interfaces:**
- Consumes: `PlanRecord.features`, `overrides` (Task 1); `sunPosition` từ `src/scene/sun.js`; `rng`, `hashSeed`, `ringArea` từ `src/geo.js`; `phuha-hatang.json` (`points` có `t` ∈ `tba|xlnt|trambom|cuuhoa|…`).
- Produces:
  - `makeSim({ features, keyField, overrides, infra, sites, seed, lat, lon }) => Sim`
  - `Sim.lots: Lot[]` với `Lot = { key, cat, areaHa, leasable, status, company, industry, country, capitalMUSD, rentUSD, leaseEnd, buildPct, profile }`. `leasable` = `key` bắt đầu bằng `CN` hoặc `DV`. `status ∈ 'vacant'|'reserved'|'negotiating'|'signed'|'building'|'operating'`; mặc định sinh theo hạt giống với ≈ 65–72% diện tích CN ở `signed|building|operating`. Override `status`/`company` thắng.
  - `Sim.snapshot(utcMs: number) => Snapshot`:
    ```
    Snapshot = {
      t, hour,
      lease: { occupancyPct, vacant, negotiating, signed, revenueMUSD },
      power: { totalMW, solarMW, tba: [{ id, name, loadPct }] },
      water: { supplyM3h, pressureBar, wwtp: { flowM3h, pH, COD, BOD5, TSS } },
      env:   { aqi, pm25, noiseDb },
      ghg:   { todayT, scope1, scope2, scope3, solarAvoidedT, mandatory: string[] /* lot keys */, daysToDeadline },
      traffic: { vehPerH, containersPerH, gateWaitMin, parkingFreePct },
      security: { camerasOnline, camerasTotal, offline: string[], smoke: string[] },
      people: { onShift },
      lots: { [key]: { powerMW, workers, co2tDay, status } }
    }
    ```
  - `Sim.setOverride(key, LotOverride)`: cập nhật lô, snapshot sau phản ánh ngay.
  - Hằng số xuất: `GRID_EF`, `TOE_PER_MWH`, `QCVN40`, `MANDATORY_T`, `MANDATORY_TOE`.
- Quy tắc (pin bằng test): lô không ở `operating` ⇒ `powerMW = workers = co2tDay = 0` (riêng `building`: điện 5% công suất, lao động xây 30–120). Điện mặt trời = công suất lắp × max(0, sin(độ cao mặt trời)) × hệ số mây. Tải, giao thông có đỉnh 7–8h và 17–18h (dùng lại `rush` của `src/scene/traffic.js` nếu khớp). COD dao động quanh 110–145, mỗi ngày có 1–2 khoảng ≥ 20 phút vượt 150 (vị trí trong ngày theo hạt giống). `mandatory` = lô có (co2tDay × 365 ≥ 3000) hoặc (MWh/năm × TOE_PER_MWH ≥ 1000). `daysToDeadline` = số ngày tới 31/3 kế tiếp.

- [ ] **Step 1: Viết test hỏng** (mỗi test là một `test(...)`):
  - `deterministic`: hai `makeSim` cùng tham số ⇒ `snapshot(t)` `deepEqual`.
  - `occupancy plausible`: `0 <= occupancyPct <= 100`; với dữ liệu Phú Hà ∈ [60, 75].
  - `edit to vacant zeros lot`: chọn lô `operating`, `setOverride(key, { status: 'vacant' })` ⇒ `lots[key]` toàn 0 và `power.totalMW` giảm đúng bằng điện cũ của lô (sai số 1e-9).
  - `night solar zero`: 02:00 giờ VN ⇒ `solarMW === 0`; 12:00 ⇒ `> 0`.
  - `24h sanity`: lặp mỗi 10 phút trong một ngày: mọi số ≥ 0, `pH ∈ [5.5, 9]`, có ít nhất 1 mốc `COD > 150` và phần lớn mốc `COD <= 150`, `vehPerH` lúc 07:30 > lúc 02:00.
  - `scope2 equals power`: `ghg.scope2` ≈ tổng MWh trong ngày tính tới `t` × `GRID_EF` (sai số 1%).
- [ ] **Step 2:** `node --test test/` → FAIL.
- [ ] **Step 3: Viết `src/twin/sim.js`.** Mọi ngẫu nhiên lấy từ `rng(hashSeed(seed + ':' + key + ':' + bucket))`, `bucket` = phút làm tròn 1 hoặc 10 tuỳ chỉ số; nhiễu mượt bằng nội suy giữa hai bucket. Danh sách công ty/ngành/quốc gia giả: mảng hằng ~20 tên kiểu "Công ty TNHH … Việt Nam" (không dùng tên doanh nghiệp có thật).
- [ ] **Step 4:** `node --test test/` → PASS.
- [ ] **Step 5: Commit** `feat(twin): giả lập số liệu KCN có định theo hạt giống`

---

### Task 3: Dòng sự kiện

**Files:**
- Create: `src/twin/events.js`
- Test: `test/twin.test.mjs`

**Interfaces:**
- Consumes: `Snapshot` (Task 2).
- Produces:
  - `Event = { id, t, level: 'red'|'amber'|'green', kind, text, at: { lot?: string, site?: string }, state: 'new'|'ack'|'done' }`.
  - `diffEvents(prev: Snapshot|null, cur: Snapshot) => Event[]`: sinh khi vượt ngưỡng hoặc thay đổi. Gồm: COD/BOD5/TSS vượt QCVN40 (red), pH ra ngoài khoảng (red), TBA ≥ 85% (amber), camera mới offline (red), báo khói (red), cổng chờ ≥ 10 phút (amber), lô đổi sang `signed` (green, "Lô X ký hợp đồng"), lô mới vào `mandatory` (amber).
  - `eventsBetween(sim, t0, t1, stepMs = 60000) => Event[]`: chạy `diffEvents` trên dải thời gian (dùng cho tua lại và mở màn).
  - `Event.id` có định: `kind + ':' + (lot|site) + ':' + phút bắt đầu`.

- [ ] **Step 1: Test hỏng:** `COD crossing makes one red event` (2 snapshot giả tay, COD 140 → 160 ⇒ đúng 1 event red `kind === 'wwtp'`; 160 → 165 ⇒ 0 event); `eventsBetween 24h` cho Phú Hà ⇒ 5 ≤ số event ≤ 200, id không trùng.
- [ ] **Step 2:** FAIL. **Step 3:** viết `events.js`. **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(twin): sinh cảnh báo từ số liệu giả lập`

---

### Task 4: Danh mục mẫu và áp chỉnh tay khi dựng

**Files:**
- Create: `src/twin/catalog.js`
- Modify: `src/landuse.js` (`planLandUse` thêm tham số `overrides = null`, `keyOf = p => p.props?.kyhieu`; mỗi công trình và `edgeTrees` gắn `lot: key`), `src/scene/builders.js:1016-1060` (`buildTrees` đọc `t.species`)
- Test: `test/twin.test.mjs`

**Interfaces:**
- Produces:
  - `HOUSE_TEMPLATES: { [id]: { name, levels: [min,max], floorH, wall, roof, roofShape, setback, cover, kind: 'factory'|'warehouse'|'office'|'service'|'utility' } }`: tối thiểu `xuong-mai-ton`, `kho`, `dieu-hanh`, `dich-vu`, `tram-ky-thuat`. Mặc định suy từ nhánh `industrial`/`public`/`utility` hiện có trong `planLandUse` (cùng màu, cùng lùi ranh 8–9 m).
  - `TREE_TEMPLATES: { [id]: { name, shape: 0|1|2, color, scale } }`: `tron`, `doi`, `cao`, `phuong` (đỏ), `bang-lang` (tím), `sao-den`, `keo`, `cau`.
  - `defaultCatalog() => CatalogState` với `CatalogState = { byCat: { [cat]: { house?: id, tree?: id } }, images: { [templateId]: dataURL } }`.
  - `resolveLot(cat, override, catalog) => { house: Template|null, tree: Template|null, levels: number|null }`.
  - `planLandUse({ ..., overrides, catalog })`: khi lô có `house` khác mặc định ⇒ dùng màu/mái/số tầng/lùi ranh/mật độ của mẫu; `levels` override thắng `tangcao`. Không có override ⇒ **kết quả y hệt hiện tại** (không đổi nhà Phú Hà đang có).
- [ ] **Step 1: Test hỏng** (Node, chạy `planLandUse` trên vài lô CN của Phú Hà với `makeProjection` từ `src/geo.js`):
  - `no overrides unchanged`: tổng số công trình và `height` của công trình đầu tiên giống hệt khi gọi không có tham số mới.
  - `levels override`: `overrides = { 'CN-01': { levels: 6 } }` ⇒ mọi công trình có `lot === 'CN-01'` và `kind` xưởng có `levels === 6`.
  - `tree species`: `overrides = { 'CN-01': { tree: 'phuong' } }` ⇒ cây có `lot === 'CN-01'` có `species === 'phuong'`.
- [ ] **Step 2:** FAIL. **Step 3:** viết `catalog.js`, sửa `planLandUse` (truyền mẫu xuống `addB` qua `opts`), sửa `buildTrees` (`species` ⇒ chọn `shapes[tpl.shape]`, màu `tpl.color`, nhân `tpl.scale`). **Step 4:** PASS, và `node --test test/` toàn bộ PASS.
- [ ] **Step 5:** `npm run build`; mở Phú Hà như cũ ⇒ nhìn không đổi (so ảnh chụp trước/sau bằng mắt).
- [ ] **Step 6: Commit** `feat(twin): danh mục mẫu nhà/cây, dựng theo chỉnh tay từng lô`

---

### Task 5: Vào chế độ twin, khung giao diện big screen

**Files:**
- Create: `src/twin/index.js`, `src/twin/hud.js`, `src/twin/hud.css`, `src/twin/charts.js`, `src/assets/phuha-twin.json`
- Modify: `index.html` (nút `#btnTwin` cạnh `#btnFull`, phần tử `<div id="twinHud" hidden>` trong khung 3D), `src/main.js` (nút Twin chỉ hiện khi `state.landuse?.id === 'phuha'` và đã dựng; tự vào twin sau khi bấm ví dụ Phú Hà)

**Interfaces:**
- Consumes: `openStore`, `makeSim`, `eventsBetween`, `diffEvents`.
- Produces:
  - `enterTwin({ world, store, rec, proj, infra, sites, lat, lon, onRebuild }) => Twin`; `exitTwin()`.
  - `Twin = { sim, hud, module, setModule(name), setTime(utcMs|null /* null = trực tiếp */), selectLot(key), destroy() }`.
  - `Hud(host, { onModule, onLevel, onEvent, onTogglePanels, onTour, onSeek })` với `render(snapshot, events)`.
  - `charts.donut(pct, label)`, `charts.bars(values, {highlightLast})`, `charts.gauge(pct)`, `charts.spark(values)` ⇒ `SVGElement`.
  - `phuha-twin.json = { title: 'KCN PHÚ HÀ · DIGITAL TWIN', gates: [{id,name,c:[lon,lat]}], cameras: [{id,name,c,img}], parking: [...], smoke: [{id,lot}], solarMWp }`: toạ độ lấy trong ranh `phuha.boundary`, cổng đặt ở chỗ đường quy hoạch cắt ranh.
- Bố cục và phong cách theo bản phác v3: tiêu đề phát sáng ở giữa, đồng hồ + thời tiết (lấy `state.weather` có sẵn) bên phải; thanh cấp nhìn Toàn khu / Phân khu / Lô; menu module Tổng quan · Cho thuê · Năng lượng · Môi trường · KNK · An ninh · Giao thông; 2 cột × ≤ 3 bảng; dải đáy (cảnh báo + chỗ cho thanh tua của Task 8); ô camera góc phải dưới (Task 7 điền).
- Nội dung bảng theo module (trái | phải):
  - Tổng quan: Cho thuê (donut), Năng lượng (gauge + TBA), Điện mặt trời (spark) | Nước thải QCVN40, KNK hôm nay, Giao thông cổng.
  - Cho thuê: Lấp đầy (donut), Lấp đầy theo tháng (bars), Lô trống lớn nhất | Đang đàm phán, Doanh thu, Hợp đồng sắp hết hạn.
  - Năng lượng / Môi trường / KNK / An ninh / Giao thông: 3+3 bảng lấy từ các trường tương ứng của `Snapshot` (người làm tự sắp).
- Cập nhật mỗi 1 giây bằng `setInterval`; chỉ ghi lại `textContent`/thuộc tính SVG, không dựng lại DOM.
- Mất mạng (spec 7b): thời tiết lần lấy được gần nhất lưu `localStorage['tinymap.twin.wx']`; không lấy được thì HUD hiện bản lưu kèm "(lần cập nhật hh:mm)"; nền bản đồ lỗi thì để nền tối, không toast lỗi trong twin.
- [ ] **Step 1:** Viết `charts.js` + `hud.js` + `hud.css` (biến màu ở `:root` của `.twin`; chữ số chính ≥ 14px; bảng `backdrop-filter` chỉ khi trình duyệt hỗ trợ).
- [ ] **Step 2:** Viết `index.js` `enterTwin`: tạo sim từ `rec`, sinh `eventsBetween(now-6h, now)` để dải cảnh báo có sẵn nội dung, gắn HUD, ẩn bảng thông tin cũ và bản đồ 2D (`toggleOnly3d(true)`), Esc hoặc nút "Thoát twin" ⇒ `exitTwin`.
- [ ] **Step 3:** Thêm vào `test/run.mjs` kịch bản `twin`: mở trang `?noauto`, bấm `#btnExamplePh`, chờ dựng xong, đợi `#twinHud` hiện; chụp `twin-1366.png` ở viewport 1366×768 và `twin-1920.png` ở 1920×1080; kiểm tra (a) không lỗi console, (b) `getBoundingClientRect` của các `.twin-panel` không giao nhau, (c) `document.documentElement.scrollWidth <= innerWidth`, (d) chữ số `.twin-big` có `font-size >= 14px`.
- [ ] **Step 4:** `npm run build && node test/run.mjs test/out --fast` → PASS (nếu `test/run.mjs` không tìm thấy Playwright ở `/opt/npm-tools`, sửa đường dẫn import thành gói `playwright` cài cục bộ hoặc qua `npx`, ghi lại trong README).
- [ ] **Step 5: Commit** `feat(twin): chế độ trung tâm điều hành, khung giao diện big screen`

---

### Task 6: Tô màu lô theo module, ghim điểm, bay máy quay

**Files:**
- Modify: `src/scene/world.js` (thêm API), `src/twin/index.js`
- Test: `test/run.mjs`

**Interfaces:**
- Produces trên `World`:
  - `setLotTint(map: { [lotKey]: '#rrggbb' } | null)`: tô **mặt nền lô** (một `Mesh` phẳng mỏng y = 0.08 dựng từ `rings` các lô, mỗi lô một nhóm màu, `MeshBasicMaterial` trong suốt 0.45, emissive cho ban đêm) và nhân màu công trình có `lot` khớp (qua `instanceColor`/thuộc tính màu đỉnh sẵn có; `null` ⇒ trả màu gốc).
  - `setPins(pins: [{ id, x, y, color, label, pulse? }])`: dùng lại cơ chế nhãn HTML của `_makeLabels`/`_updateLabels`, thêm lớp `.pin` (giọt nước phát sáng CSS).
  - `flyTo({ x, y, dist, pitch?, ms = 1200 })`: nội suy `controls.target` và vị trí máy quay theo easing, trả `Promise` khi xong; bị chuột ngắt thì resolve sớm.
  - `onLotPick(key, screenX, screenY)` callback: gọi khi bấm trúng công trình có `lot` hoặc mặt đất trong lô (mở rộng `_bindPicking`, ưu tiên sau hạ tầng).
- Bảng màu theo module: Cho thuê (`vacant #64748b`, `reserved #a78bfa`, `negotiating #f59e0b`, `signed #38bdf8`, `building #facc15`, `operating #22c55e`); Năng lượng/KNK: thang xanh → vàng → đỏ theo `powerMW`/`co2tDay`; lô `mandatory` viền đỏ nhấp nháy ở module KNK; module khác: `null`.
- Cấp nhìn: Toàn khu = `resetView()`; Phân khu = dropdown nhóm theo tiền tố `kyhieu` (`CN`, `CX`, `MN`, `DV`, `HTKT`…) ⇒ `flyTo` tâm bbox nhóm; Lô = lô đang chọn.
- Ghim: TBA, XLNT, trạm bơm (từ `phuha-hatang.json`), cổng, camera (từ `phuha-twin.json`), sự kiện đang mở (đỏ, nháy).
- [ ] **Step 1:** Thêm API vào `world.js`; nối trong `index.js` theo `setModule`.
- [ ] **Step 2:** Bổ sung kịch bản `twin` trong `test/run.mjs`: bấm module "Cho thuê" ⇒ chụp `twin-lease.png`; gọi `world.flyTo` tới một lô qua `page.evaluate` (xuất `window.__twin` chỉ khi `?test`) ⇒ promise resolve trong < 2 s; không lỗi console.
- [ ] **Step 3:** `npm run build && node test/run.mjs test/out --fast` → PASS; mở ảnh, các lô có màu đúng chú giải.
- [ ] **Step 4: Commit** `feat(twin): tô màu lô theo module, ghim điểm, bay máy quay`

---

### Task 7: Cảnh báo bấm được và camera

**Files:**
- Modify: `src/twin/hud.js`, `src/twin/index.js`
- Create: `src/assets/cam/cam1.jpg` … `cam4.jpg` (cổng, đường nội khu, XLNT, nhà xưởng; ≤ 40 KB/ảnh). Cách tạo gợi ý: chụp từ chính cảnh 3D (`renderer.domElement.toDataURL('image/jpeg', 0.6)`) ở 4 góc nhìn, thêm lọc xám-xanh + nhiễu CSS. `build.mjs` thêm loader `.jpg: 'dataurl'`.

**Interfaces:**
- Consumes: `Event` (Task 3), `flyTo`, `setPins` (Task 6), `phuha-twin.json.cameras`.
- Produces: bấm một sự kiện ⇒ `flyTo` tới `at.lot` (tâm lô) hoặc `at.site`, mở camera gần nhất (khoảng cách phẳng), trạng thái sự kiện `new → ack`; nút "Đã xử lý" trong thẻ sự kiện ⇒ `done`, sự kiện mờ đi. Ô camera: ảnh + chữ "● LIVE" đỏ + tên camera + đồng hồ chạy giây + chuyển ảnh kiểu "zoom chậm" CSS; bấm ⇒ phóng to giữa màn, Esc thu lại. Camera offline (theo `security.offline`) ⇒ khung "MẤT TÍN HIỆU" sọc nhiễu CSS.
- [ ] **Step 1:** Cài đặt như trên.
- [ ] **Step 2:** `test/run.mjs`: bấm sự kiện đầu tiên trong dải cảnh báo ⇒ ô camera đổi tên camera, thẻ sự kiện có trạng thái "Đã tiếp nhận"; `dist/index.html` < 3 MB (`fs.statSync`).
- [ ] **Step 3:** `npm run build && node test/run.mjs test/out --fast` → PASS.
- [ ] **Step 4: Commit** `feat(twin): cảnh báo bấm để bay tới, ô camera`

---

### Task 8: Thanh tua lại 24 giờ

**Files:**
- Modify: `src/twin/hud.js`, `src/twin/index.js`, `src/main.js` (cho twin điều khiển `state.date/minutes` + `applyTime()` có sẵn)

**Interfaces:**
- Consumes: `Twin.setTime`, `eventsBetween`, `applyTime` (main.js).
- Produces: thanh trượt ở dải đáy, phạm vi [bây giờ − 24h, bây giờ], bước 5 phút; nút ▶ phát tua nhanh (1 giờ / 2 giây), nút "Trực tiếp". Kéo ⇒ `twin.setTime(t)`: snapshot theo `t`, danh sách cảnh báo = `eventsBetween(t − 6h, t)`, đồng hồ HUD + ngày/đêm 3D + xe chạy theo `t` (qua `applyTime`). Khi đang tua, viền HUD đổi màu hổ phách + nhãn "XEM LẠI hh:mm". Trạng thái lô dùng trạng thái hiện tại (theo spec 7b).
- [ ] **Step 1:** Cài đặt.
- [ ] **Step 2:** `test/run.mjs`: đặt thanh tua về 02:00 hôm nay ⇒ chữ điện mặt trời hiển thị `0`, nhãn "XEM LẠI 02:00" hiện; bấm "Trực tiếp" ⇒ nhãn ẩn, đồng hồ HUD lệch giờ máy < 2 phút.
- [ ] **Step 3:** `npm run build && node test/run.mjs test/out --fast` → PASS.
- [ ] **Step 4: Commit** `feat(twin): tua lại 24 giờ`

---

### Task 9: Thẻ lô, sửa đối tượng, bảng cấu hình mẫu có ảnh

**Files:**
- Create: `src/twin/editor.js`
- Modify: `src/twin/index.js`, `src/scene/world.js` (`snapshotTemplate`), `src/main.js` (`onRebuild` dựng lại cảnh với `overrides` + `catalog` của `rec`)

**Interfaces:**
- Consumes: `onLotPick` (Task 6), `Sim.setOverride` (Task 2), `HOUSE_TEMPLATES`, `TREE_TEMPLATES`, `resolveLot`, `defaultCatalog` (Task 4), `store.put` (Task 1).
- Produces:
  - Thẻ lô (bấm lô): mã, loại đất, diện tích ha, trạng thái, doanh nghiệp, ngành, quốc gia, giá thuê, hạn HĐ, điện, lao động, CO₂e/ngày, cờ "Thuộc diện kiểm kê KNK" + đếm ngược 31/3; nút "Sửa".
  - Form sửa lô: trạng thái (select 6 giá trị), tên doanh nghiệp, mẫu nhà (lưới ảnh), số tầng (1–12), mẫu cây (lưới ảnh). Lưu ⇒ `rec.overrides[key] = …`, `store.put(rec)`, `sim.setOverride`, nếu đổi mẫu/số tầng/cây ⇒ `onRebuild()` (dựng lại toàn cảnh với `keepView: true`; ponytail: dựng lại cả cảnh, nâng lên dựng cục bộ theo ô nếu > 1,5 s trên laptop demo).
  - Bấm một nhà/cây riêng ⇒ form rút gọn chỉ đổi mẫu cho đúng đối tượng đó (`overrides[key].objects[objectId]`); `objectId` = `id` công trình (`plan/N`) hoặc chỉ số cây trong lô.
  - Nút "Cấu hình mẫu" trên HUD ⇒ bảng lưới thẻ: mỗi loại đất một hàng, chọn mẫu nhà/cây mặc định; mỗi mẫu có ảnh. Lưu vào `rec.catalog`.
  - `world.snapshotTemplate(template, kind: 'house'|'tree') => Promise<dataURL>`: dựng mẫu đơn lẻ trên `WebGLRenderTarget` 160×120 với cùng vật liệu, đọc ra canvas ⇒ JPEG. Gọi lười lần đầu mở bảng, lưu vào `rec.catalog.images`. Có nút "Tải ảnh lên" thay ảnh (đọc `FileReader`, thu nhỏ về 160×120).
  - Nút "Xuất dữ liệu" / "Nhập dữ liệu" (JSON) trong bảng cấu hình ⇒ `exportPlan`/`importPlan`.
- [ ] **Step 1:** Test Node bổ sung trong `test/twin.test.mjs`: `override survives roundtrip`: `exportPlan(rec)` → đọc lại bằng `importPlan` ⇒ `deepEqual` (dùng `Blob`/`File` của Node 24).
- [ ] **Step 2:** `node --test test/` FAIL → cài `exportPlan/importPlan` nếu chưa đủ → PASS.
- [ ] **Step 3:** Cài editor + `snapshotTemplate` + `onRebuild`.
- [ ] **Step 4:** `test/run.mjs`: chọn lô `CN-01` qua `window.__twin.selectLot('CN-01')`, mở "Sửa", đặt số tầng 6, đổi trạng thái "Trống", Lưu ⇒ thẻ lô điện = 0; tải lại trang, vào twin ⇒ lô `CN-01` vẫn "Trống" và công trình lô đó cao ≥ 6 × 3,2 m (đọc `world.buildings`). Mở "Cấu hình mẫu" ⇒ ≥ 5 ảnh `img[src^="data:image/jpeg"]`.
- [ ] **Step 5:** `npm run build && node test/run.mjs test/out --fast` → PASS.
- [ ] **Step 6: Commit** `feat(twin): thẻ lô, sửa đối tượng, cấu hình mẫu có ảnh`

---

### Task 10: Ẩn bảng và tự chạy

**Files:**
- Create: `src/twin/tour.js`
- Modify: `src/twin/hud.js`, `src/twin/index.js`

**Interfaces:**
- Consumes: `flyTo`, `setModule`, `selectLot`, sự kiện.
- Produces: `runTour(twin, { signal: AbortSignal }) => Promise<void>`; lặp vô hạn tới khi `signal` huỷ. Kịch bản mặc định (người làm có thể tinh chỉnh): Toàn khu xoay chậm 8 s → module Cho thuê, bay tới lô trống lớn nhất, mở thẻ 6 s → module Năng lượng, bay tới TBA tải cao nhất 6 s → sự kiện đỏ mới nhất, mở camera 6 s → module KNK, bay tới lô `mandatory` có CO₂e cao nhất 6 s → về Tổng quan. `pointerdown`/`wheel`/`keydown` bất kỳ ⇒ huỷ tour. Nút "Ẩn bảng" (phím `H`) ⇒ thêm lớp `.twin--clean` ẩn 2 cột bảng và dải cảnh báo, giữ tiêu đề + đồng hồ.
- [ ] **Step 1:** Cài đặt.
- [ ] **Step 2:** `test/run.mjs`: bấm "Tự chạy", chờ 10 s ⇒ module đã đổi khỏi "Tổng quan"; `page.mouse.click` ⇒ tour dừng (module đứng yên 3 s); phím `H` ⇒ `.twin-panel` không hiển thị.
- [ ] **Step 3:** `npm run build && node test/run.mjs test/out --fast` → PASS.
- [ ] **Step 4: Commit** `feat(twin): ẩn bảng, chế độ tự chạy`

---

### Task 11: Hoàn thiện, đo khung hình, tài liệu

**Files:**
- Modify: `README.md`, `test/run.mjs`

- [ ] **Step 1:** `test/run.mjs`: trong twin Tổng quan, đo fps 5 s bằng đếm `requestAnimationFrame` ⇒ ghi ra log (SwiftShader chậm nên chỉ ghi, không fail). Ghi chú README: tự đo trên laptop demo, mục tiêu ≥ 30 fps.
- [ ] **Step 2:** README thêm mục "Demo digital twin KCN Phú Hà": cách vào, các module, số liệu là **giả lập**, các hằng số cần xác nhận (`GRID_EF`, `TOE_PER_MWH`, ngưỡng theo NĐ 119/2025), xuất/nhập dữ liệu, phím tắt (`H`, Esc), cấu trúc `src/twin/`.
- [ ] **Step 3:** `node --test test/ && npm run build && node test/run.mjs test/out` → toàn bộ PASS, `dist/index.html` < 3 MB.
- [ ] **Step 4: Commit** `docs(twin): hướng dẫn demo digital twin`
