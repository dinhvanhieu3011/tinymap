# Sa bàn — đường giao thông đúng quy hoạch + hiện trạng — kế hoạch triển khai

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dựng lại mạng đường sa bàn Sông Khoai theo hình quy hoạch (lòng đường từ mép `longDuong`, ngã giao liền một mặt, mạng xe liền) và theo hiện trạng (OSM: đã xây/chưa xây; hào giữa trục chính vẽ nước).

**Architecture:** Module thuần mới `src/saban/roadnet.js` nhận lớp nền đã nhập (tim, mép, nước, lô, OSM, `hienTrang`) ở mét cục bộ, trả lòng đường/giao lộ/vỉa hè/hào theo dạng `World.setModel` đã hiểu. `engine-model.js` gọi nó thay cho `roadsFromLines`. `buildRoads` (dùng chung với trang OSM) chỉ thêm hai nhánh tùy chọn: `junction.ring` và `road.built === false`. Dữ liệu OSM tải một lần bằng lệnh `scripts/saban/osm-duong.mjs`, lưu `nen.osmDuong`.

**Tech Stack:** Node ≥ 22 ESM, `node:test`, three 0.186, polygon-clipping 0.15.7 (đã có), Playwright (e2e).

**Spec:** `docs/superpowers/specs/2026-12-03-saban-duong-giao-thong-design.md`

## Global Constraints

- Không sửa dữ liệu quy hoạch gốc (`nen.duong`, `nen.longDuong`, lô); mọi chỉnh nằm trong lớp dựng và `hienTrang`.
- Trục chính (tim 0): dải ±26 m là hào (nước), **không** vẽ 2 lòng đường quy hoạch bên trong; xe chạy 2 đường gom ±27…±37 m.
- Mở trang không gọi mạng; OSM chỉ tải bằng lệnh. User-Agent `tinymap-saban`, không gửi thông tin dự án.
- Trang OSM (`index.html`) không đổi hành vi: nhánh mới trong `buildRoads` chỉ chạy khi có `junction.ring` / `road.built === false`.
- Bước dựng đường thêm ≤ 1 s trên máy dev (đo bằng `engine.modelMs`).
- Ngưỡng ban đầu (được chỉnh nếu kiểm Sông Khoai xấu, ghi giá trị cuối vào spec §9): gộp tim song song ≤ 8 m trên ≥ 20 m; gộp nút < max(12 m, 0,6 × lộ giới lớn nhất); nối đầu hở ≤ 60 m, lệch hướng ≤ 35°, bỏ qua nếu cách mép vùng dựng ≤ 30 m; mẫu mặt cắt mỗi 20 m, nửa bề rộng cắt = lộ giới/2 + 15 m; lòng đường 3–40 m, cùng độ lệch ±1,5 m, có ở ≥ 60% mẫu; mặc định 0,6 × `logioi` hoặc 10 m; OSM khớp: lệch hướng ≤ 20°, cách tâm ≤ rộng/2 + 6 m, ≥ 50% chiều dài đoạn.
- Chú thích mã, thông báo, README viết tiếng Việt như phần còn lại của repo.

## Review Focus

1. **Tim không có mép `longDuong` nào gần** (tim 4, 7, 10, 23 ở rìa vùng dựng): phải ra đúng một lòng đường mặc định, không ném lỗi, không rỗng → test trong Task 3.
2. **`nen.osmDuong` thiếu** (dự án nhập trước tính năng này, fixture `mau`): mọi đoạn coi là *đã xây* (giữ hành vi cũ: có xe), không lỗi → test trong Task 5.
3. **polygon-clipping ném lỗi số học** với đa giác giao lộ/vỉa hè sát nhau: bọc bằng `unionAll`/`safeOp` của `flat.js`, đếm `stats.skipped`, không làm hỏng cả cảnh → test trong Task 4 (đa giác trùng cạnh khít).
4. **`hienTrang.dai` trỏ tới `tim` không tồn tại** (nhập lại đổi thứ tự): bỏ qua dòng đó + `console.warn`, không ném → test trong Task 3.
5. **Nút giao nằm trong lô sông** (tim 8/15/18 đi giữa kênh): đa giác giao lộ trừ nước, không phủ kênh → test trong Task 4.

---

## File Structure

| Tệp | Trách nhiệm |
|---|---|
| `src/saban/roadnet.js` (mới) | Điểm vào `buildRoadNet` + ghép các bước. |
| `src/saban/roadnet-graph.js` (mới) | Mạng tim sạch: gộp tim trùng, cắt, gộp nút, nối đầu hở. |
| `src/saban/roadnet-section.js` (mới) | Mặt cắt ngang → lòng đường / dải phân cách / vỉa hè; dải `hienTrang`. |
| `src/saban/roadnet-junction.js` (mới) | Đa giác giao lộ, cắt lùi, đoạn nối xe qua nút. |
| `src/saban/roadnet-osm.js` (mới) | Gán đã xây/chưa xây, chọn đường OSM ngoài hành lang. |
| `src/saban/flat.js` | Xuất thêm `safeOp` (đang nội bộ) để dùng lại. |
| `src/saban/engine-model.js` | Gọi `buildRoadNet`, ghép vào `osm`. |
| `src/landuse.js` | `planLandUse` nhận `roads`/`junctions` dựng sẵn. |
| `src/scene/builders.js` | `junction.ring`; `built === false`. |
| `scripts/saban/osm-duong.mjs` (mới), `scripts/saban/lib.mjs`, `scripts/saban/import.mjs`, `scripts/saban/songkhoai.json` | Tải OSM, `hienTrang`. |
| `server/store.mjs` | `checkNen` nhận `osmDuong`. |
| `scripts/saban/kiem-duong.mjs` (mới) | In số liệu kiểm trên dữ liệu thật (spec §8). |
| Tests: `tests/roadnet-graph.test.mjs`, `tests/roadnet-section.test.mjs`, `tests/roadnet-junction.test.mjs`, `tests/roadnet-osm.test.mjs`, `tests/roadnet.test.mjs`, `tests/osm-duong.test.mjs`, `tests/builders-roads.test.mjs`; sửa `tests/engine-model.test.mjs`, `tests/e2e/saban.mjs`. |

Kiểu dùng chung (mét cục bộ, x Đông, y Bắc; định nghĩa trong JSDoc đầu `roadnet.js`):

```js
/** @typedef {{ id:string, x:number, y:number }} Node */
/** @typedef {{ id:string, tim:number, a:string, b:string, pts:number[][], logioi:number|null }} Edge   // tim = chỉ số feature nen.duong */
/** @typedef {{ edge:string, lech:number, rong:number, mep:boolean }} Lane                            // lech: + = trái theo chiều pts; mep: đo được từ longDuong */
/** @typedef {{ kind:'nuoc'|'co', tim:number, lech:[number,number] }} Dai */
```

---

### Task 1: Dữ liệu — lệnh tải OSM, `hienTrang`, `checkNen`

**Files:**
- Create: `scripts/saban/osm-duong.mjs`
- Modify: `scripts/saban/lib.mjs` (thêm `osmQuery`, `osmToFeatures`, `bboxDuAn`), `scripts/saban/import.mjs` (cờ `--osm`; chép `cfg.hienTrang` vào `du-an.json` trong `buildProject`), `scripts/saban/songkhoai.json` (thêm `hienTrang`), `server/store.mjs:56` (thêm `'osmDuong'` vào danh sách khóa), `README.md` (mục "Đường hiện trạng (OSM)")
- Test: `tests/osm-duong.test.mjs`, `tests/import.test.mjs` (thêm 1 case), `tests/store.test.mjs` (thêm 1 case)

**Interfaces:**
- Produces: `osmQuery([s, w, n, e]) -> string` (Overpass QL: `[out:json][timeout:90];way["highway"](s,w,n,e);out tags geom;`); `osmToFeatures(json) -> Feature[]` (LineString, `properties` chỉ giữ `id, highway, name, oneway, lanes, width, construction`); `bboxDuAn(nen, lo, padM = 300) -> [s, w, n, e]`; `taiOsmDuong({ duAnDir, cfg, fetchImpl = fetch, mirrors = MIRRORS }) -> { soDuong }` — ghi `nen.json` (khóa `osmDuong` = FeatureCollection) và, nếu `cfg.hienTrang`, ghi `du-an.json.hienTrang`; ghi qua tệp tạm rồi `rename`.
- `du-an.json.hienTrang` dạng spec §5.2.

- [ ] **Step 1: Viết test hỏng** — `tests/osm-duong.test.mjs`:
  - `osmToFeatures` với 2 way (`highway=primary`, `oneway=yes`, có tag lạ `surface`) → 2 Feature LineString `[lon, lat]`, `properties` không có `surface`.
  - `bboxDuAn` với fixture `tests/fixtures/saban/du-an/mau` → khung chứa mọi đỉnh lô, nới ≥ 300 m mỗi phía (so bằng `makeEllipsoidProjection`).
  - `taiOsmDuong` trên bản sao fixture trong thư mục tạm, `fetchImpl` giả trả JSON 2 way: `nen.json` mới có `osmDuong.features.length === 2`, các khóa cũ giữ nguyên byte-equal sau `JSON.stringify`; `cfg.hienTrang` được chép vào `du-an.json`; `fetchImpl` nhận header `User-Agent: tinymap-saban`.
  - `fetchImpl` ném ở máy đầu, máy thứ hai trả JSON → vẫn thành công.
  - Mọi máy hỏng → ném `Error` có chữ "Overpass", `nen.json` không đổi.
  - `tests/store.test.mjs`: `nen.osmDuong` là FeatureCollection → đọc được; `osmDuong: 5` → lỗi `CORRUPT`.
  - `tests/import.test.mjs`: `buildProject` với `cfg.hienTrang` → `du-an.json.hienTrang` deep-equal.
- [ ] **Step 2: Chạy** `node --test tests/osm-duong.test.mjs tests/store.test.mjs tests/import.test.mjs` — FAIL (thiếu export / khóa).
- [ ] **Step 3: Cài** các hàm trên trong `lib.mjs`; `osm-duong.mjs` là CLI `--du-an <mã> [--cau-hinh <cfg>]` đọc `SABAN_DATA` như `import.mjs`, gọi `taiOsmDuong`, in "Đã lưu N đường OSM". Thử lần lượt từng máy trong `MIRRORS` của `src/sources/overpass.js` (tuần tự, timeout 100 s mỗi máy — không cần chạy song song như trình duyệt). `import.mjs --osm` gọi `taiOsmDuong` sau khi ghi dự án. `songkhoai.json` thêm:
  ```json
  "hienTrang": { "dai": [{ "tim": 0, "loai": "nuoc", "lech": [-26, 26], "ghiChu": "hào giữa trục chính" }], "duong": [] }
  ```
- [ ] **Step 4: Chạy lại test** — PASS. `npm test` — PASS toàn bộ.
- [ ] **Step 5: Chạy thật** `node scripts/saban/osm-duong.mjs --du-an songkhoai --cau-hinh scripts/saban/songkhoai.json` — in "Đã lưu ~529 đường OSM"; `du-an.json` có `hienTrang`. (Dừng máy chủ trước trên Windows.)
- [ ] **Step 6: Commit** `feat(saban): tải đường OSM hiện trạng vào nen.osmDuong, cấu hình hienTrang`

---

### Task 2: Mạng tim sạch (`roadnet-graph.js`)

**Files:**
- Create: `src/saban/roadnet-graph.js`
- Test: `tests/roadnet-graph.test.mjs`

**Interfaces:**
- Consumes: `distToSegment`, `polylineLength` từ `src/geo.js`.
- Produces: `cleanNetwork(lines, { areaRing, mergeDist = 8, mergeLen = 20, nodeMin = 12, gapMax = 60, gapAngle = 35, edgeMargin = 30 }) -> { nodes: Map<string, Node>, edges: Edge[], stats: { merged, nodesMerged, gapsClosed } }` với `lines: { tim:number, pts:number[][], logioi:number|null }[]`. Mỗi `Edge` nối hai nút (bậc bất kỳ); `edge.pts[0]` = tọa độ nút `a`, `edge.pts.at(-1)` = nút `b`.

- [ ] **Step 1: Viết test hỏng** — `tests/roadnet-graph.test.mjs`, mỗi test dựng tim bằng tay:
  - `chồng ở khúc cua`: tim A `[[0,0],[100,0],[100,100]]`, tim B `[[60,3],[97,3],[97,100]]` (song song cách 3 m) → sau gộp: không còn 2 cạnh song song < 8 m; `stats.merged === 1`; mọi nút bậc ≥ 3 cách nhau ≥ 12 m.
  - `ba nút sát nhau`: 3 tim nhánh cắt trục ở x = 0, 8, 16 (lộ giới 20) → đúng 1 nút bậc ≥ 3 trên trục, tọa độ trong [0, 16].
  - `đầu hở cùng hướng 40 m`: trục `[[0,0],[300,0]]`, nhánh `[[150,40],[150,200]]` (đầu dưới hướng về trục) → nối: có nút bậc 3 tại ~[150,0]; `stats.gapsClosed === 1`.
  - `đầu hở vuông góc 40 m`: nhánh `[[190,40],[340,40]]` (song song trục, đầu trái cách trục 40 m theo hướng không chĩa về trục) → không nối.
  - `đầu hở sát mép vùng dựng`: `areaRing` là hình vuông [-10…310], đầu nhánh ở y = 305 → không nối dù có tim cách 50 m.
  - `logioi` giữ theo tim; tim bị gộp lấy `max(logioi)`.
- [ ] **Step 2: Chạy** `node --test tests/roadnet-graph.test.mjs` — FAIL (không có module).
- [ ] **Step 3: Cài `cleanNetwork`** theo thứ tự: (1) gộp tim song song: duyệt cặp tim, lấy mẫu tim ngắn hơn mỗi 2 m, đoạn liên tục có khoảng cách tới tim kia ≤ `mergeDist` dài ≥ `mergeLen` → cắt phần đó khỏi tim ngắn hơn (giữ hai đầu còn lại làm tim riêng nếu ≥ 2 m); (2) cắt tại giao điểm và đầu mút chạm ≤ 1,5 m (logic như `roadsFromLines`, `src/landuse.js:157-210`); (3) gộp nút bằng union-find, ngưỡng `max(nodeMin, 0,6 × max logioi đi vào)`, vị trí = trung bình; cạnh co lại thành điểm thì bỏ; (4) nối đầu hở bậc 1: chiếu điểm lên mọi cạnh khác, nhận nếu ≤ `gapMax` và góc giữa hướng đầu mút (từ điểm áp chót ra đầu) với vector tới điểm chiếu ≤ `gapAngle`, bỏ nếu khoảng cách từ đầu tới mép `areaRing` ≤ `edgeMargin`; cắt cạnh đích tại điểm chiếu.
- [ ] **Step 4: Chạy test** — PASS.
- [ ] **Step 5: Commit** `feat(saban): mạng tim đường sạch — gộp tim trùng, gộp nút, nối đầu hở`

---

### Task 3: Mặt cắt → lòng đường, dải phân cách, vỉa hè, dải hiện trạng (`roadnet-section.js`)

**Files:**
- Create: `src/saban/roadnet-section.js`
- Modify: `src/saban/flat.js` (export `safeOp`)
- Test: `tests/roadnet-section.test.mjs`

**Interfaces:**
- Consumes: `Edge` (Task 2); `ribbonPieces`, `unionAll`, `safeOp`, `polyOf`, `dropSlivers` từ `flat.js`; `pointInPolygon` từ `geo.js`.
- Produces:
  - `measureLanes(edge, ctx) -> Lane[]` với `ctx = { curbs: number[][][], lotIndex, waterIndex, dai: Dai[] }`; `lotIndex`/`waterIndex` = `makeIndex(rings[]) -> { hit(x, y): boolean }`.
  - `makeIndex(polys: number[][][][]) -> { hit(x,y): boolean, polys }` (lưới bbox đơn giản).
  - `offsetLine(pts, lech) -> number[][]` (song song, nối góc kiểu miter giới hạn 2× như `ribbon`).
  - `corridorPieces(edge, lanes, ctx) -> { medians: MultiPolygon, sidewalks: MultiPolygon }` — dải giữa hai `Lane` cùng cạnh (không thuộc lô/nước) = median; phần còn lại của hành lang `logioi` (hoặc `max(|lech|+rong/2)+5`) không thuộc lô/nước/lòng đường = vỉa hè.
  - `daiPolys(edges, hienTrang, warn) -> { nuoc: MultiPolygon, co: MultiPolygon, dai: Dai[] }`.

- [ ] **Step 1: Viết test hỏng** — `tests/roadnet-section.test.mjs` (tim thẳng `[[0,0],[400,0]]`, trái = +y):
  - `đường đôi như trục chính` (mép theo cặp như dữ liệu thật): mép tại y = ±1,5, ±16,2, ±17,2, ±26, ±27, ±37,5; lô sông 18 ≤ |y| ≤ 26; lô thường |y| > 48 → `measureLanes` (chưa có `dai`) trả 4 lòng đường: lech ≈ ±8,85 (rong 14,7) và ±32,25 (rong 10,5), sai ≤ 0,5 m; khoảng 16,2…17,2 và 26…27 (< 3 m) không là lòng đường; không lòng đường nào trong [37,5; 48].
  - `có dai nước [-26,26]`: cùng dữ liệu + `dai` → chỉ 2 lòng đường lech ≈ ±32,25.
  - `kênh giữa`: lô sông |y| ≤ 6, mép tại ±13, lô thường |y| ≥ 21 → 2 lòng đường lech ≈ ±9,5 rong ≈ 7; `mep === true`; khoảng 13…21 không là lòng đường.
  - `không có mép`: `logioi = 30` → 1 lòng đường `{ lech: 0, rong: 18, mep: false }`; `logioi = null` → rong 10.
  - `mép chỉ ở 40% mẫu` (mép dài 160/400 m) → không nhận lòng đường từ mép, trả mặc định.
  - `corridorPieces` trường hợp trục chính không `dai`: median nằm giữa ±1,5 (diện tích ≈ 3 × 400 ± 5%), vỉa hè có mặt ở |y| ∈ [37,5; 48], không mảnh nào trong lô sông.
  - `daiPolys` với `tim: 99` (không có) → bỏ qua, `warn` được gọi 1 lần, không ném.
- [ ] **Step 2: Chạy** `node --test tests/roadnet-section.test.mjs` — FAIL.
- [ ] **Step 3: Cài.** `measureLanes`: mẫu mỗi 20 m (bỏ 15 m đầu/cuối gần nút), pháp tuyến tại mẫu, cắt đoạn ±(`logioi`/2 + 15) (mặc định 45) với `curbs` → danh sách độ lệch mép đã sắp. Mỗi bên tim, đi từ trong ra: điểm "ranh trong" = độ lệch đầu tiên mà `lotIndex.hit || waterIndex.hit || trong dai` đổi từ đúng sang sai (nếu tim nằm trong lô/nước/dai), hoặc 0. Ứng viên = [ranh trong hoặc mép k, mép k+1] với cả hai là mép hoặc (ranh trong, mép đầu tiên phía ngoài); loại nếu rộng ∉ [3, 40] hoặc điểm giữa trúng lô/nước/dai. Không có ứng viên nào ra ngoài mép ngoài cùng. Gom ứng viên giữa các mẫu theo tâm (±1,5 m), giữ nhóm có ở ≥ 60% mẫu, `lech`/`rong` = trung vị. Rỗng → mặc định một lòng đường giữa tim.
- [ ] **Step 4: Chạy test** — PASS.
- [ ] **Step 5: Commit** `feat(saban): đo lòng đường từ mép longDuong, dải phân cách, vỉa hè, dải hiện trạng`

---

### Task 4: Ngã giao (`roadnet-junction.js`)

**Files:**
- Create: `src/saban/roadnet-junction.js`
- Test: `tests/roadnet-junction.test.mjs`

**Interfaces:**
- Consumes: `Node`, `Edge` (Task 2); `Lane`, `offsetLine`, `makeIndex` (Task 3); `safeOp`, `unionAll` (flat.js).
- Produces: `buildJunctions(nodes, edges, lanesByEdge: Map<string, Lane[]>, ctx) -> { junctions: { id, x, y, r, ring: number[][] }[], cut: Map<string /*edge.id*/, { start:number, end:number }>, stats: { skipped } }`.
  - Chỉ nút bậc ≥ 3 (bậc 2 không có mặt giao lộ; cạnh nối tiếp nhau liền).
  - `r` = nửa `logioi` lớn nhất đi vào + 10 (mặc định `logioi` 20).
  - `cut.get(e.id).start/end` = khoảng cắt lùi (m dọc tim) ở đầu `a`/`b`; 0 nếu nút bậc < 3.
  - `ring` = vòng ngoài đa giác (CCW), = (đĩa r ∩ ¬lô ∩ ¬nước) ∩ nửa mặt phẳng phía nút của từng đường cắt lùi; lấy thành phần chứa tâm nút (hoặc lớn nhất nếu tâm trong nước).
  - `connectors(junction, edges, lanesByEdge) -> { pts, nodes, width, oneway, drivable:true, connector:true }[]` — mỗi lòng đường của nhánh: đoạn thẳng từ điểm cuối `offsetLine(edge.pts, lane.lech)` phía nút tới tâm nút; `nodes = [laneEndNodeId, junction.id]` (mạng xe dùng `pts` đầy đủ, không cắt lùi).

- [ ] **Step 1: Viết test hỏng** — `tests/roadnet-junction.test.mjs`:
  - `ngã tư thẳng`: 4 cạnh từ (0,0) ra ±x, ±y dài 200, `logioi` 30, 1 lòng đường rong 18, lô là 4 ô vuông góc [20…200]² mỗi phần tư → 1 junction, `ring` không có điểm nào trong lô (kiểm 200 điểm ngẫu nhiên trong ring), diện tích ≥ 18 × 18; `cut` mỗi cạnh ∈ [9, 25].
  - `ngã ba có kênh`: nhánh giữa kênh (lô nước |x| ≤ 6 dọc nhánh +y) → `ring` không có điểm nào trong nước.
  - `bậc 2`: hai cạnh nối tiếp → `junctions.length === 0`, `cut` = 0 ở nút đó.
  - `đa giác trùng cạnh khít` (hai lô chung cạnh đúng qua tâm nút) → không ném, `stats.skipped` là số.
  - `connectors`: ngã tư trên → 4 đoạn, mỗi đoạn `nodes.at(-1) === junction.id`, điểm cuối = tâm nút, điểm đầu = điểm cuối lòng đường phía nút (sai ≤ 0,01).
- [ ] **Step 2: Chạy** `node --test tests/roadnet-junction.test.mjs` — FAIL.
- [ ] **Step 3: Cài** — cắt lùi mỗi nhánh = khoảng dọc tim nhỏ nhất mà mọi lòng đường của nhánh ra khỏi mọi lòng đường của nhánh khác (lấy mẫu 1 m, kiểm khoảng cách tới `offsetLine` các nhánh khác > rong/2), tối thiểu 3 m, tối đa `r`. Đa giác: `safeOp('intersection', disc(r), …)` rồi `safeOp('difference', …, lô ∪ nước)`, rồi cắt bởi nửa mặt phẳng tại mỗi điểm cắt lùi (pháp tuyến = hướng nhánh).
- [ ] **Step 4: Chạy test** — PASS.
- [ ] **Step 5: Commit** `feat(saban): mặt giao lộ một đa giác theo ranh lô, cắt lùi và đoạn nối xe qua nút`

---

### Task 5: Hiện trạng từ OSM (`roadnet-osm.js`)

**Files:**
- Create: `src/saban/roadnet-osm.js`
- Test: `tests/roadnet-osm.test.mjs`

**Interfaces:**
- Consumes: `Edge`, `Lane`, `offsetLine`.
- Produces:
  - `markBuilt(edges, lanesByEdge, osmLines, hienTrang) -> Map<string /*edge.id + ':' + lane index*/, 'da-xay'|'chua-xay'|'bo'>` với `osmLines: { pts, highway, oneway, id }[]` (mét cục bộ). `osmLines === null` (không có `nen.osmDuong`) → mọi lòng đường `'da-xay'`.
  - `osmOutside(osmLines, edges, lanesByEdge) -> osmLines[]` — way OSM có < 50% chiều dài nằm trong hành lang (lộ giới/2 + 5 m) của mọi tim, `highway` ∈ {motorway, trunk, primary, secondary, tertiary, *_link, unclassified, residential, construction}.

- [ ] **Step 1: Viết test hỏng** — `tests/roadnet-osm.test.mjs`:
  - tim `[[0,0],[1000,0]]`, lòng đường lech ±32,25 rong 10,5; OSM way `[[0,34],[1000,34]]` → lòng +32,25 `'da-xay'`, lòng −32,25 `'chua-xay'`.
  - OSM way chỉ phủ [0, 400] → `'chua-xay'` (40% < 50%); phủ [0, 600] → `'da-xay'`.
  - OSM way lệch hướng 30° → không khớp.
  - `highway=construction` khớp như đường thường.
  - `hienTrang.duong = [{ tim: 0, lech: [-40, -20], trangThai: 'bo' }]` → lòng −32,25 `'bo'` dù có OSM.
  - `osmLines = null` → mọi lòng `'da-xay'`.
  - `osmOutside`: way vuông góc cắt ngang ra ngoài 500 m → giữ; way trùng hành lang → bỏ; `highway=footway` → bỏ.
- [ ] **Step 2: Chạy** `node --test tests/roadnet-osm.test.mjs` — FAIL.
- [ ] **Step 3: Cài** — lấy mẫu `offsetLine(edge.pts, lane.lech)` mỗi 5 m; mẫu "phủ" nếu có đoạn OSM cách ≤ rong/2 + 6 m và lệch hướng ≤ 20°; tỉ lệ phủ ≥ 0,5 → `'da-xay'`. `hienTrang.duong` áp sau, khớp lòng có `lech` trong khoảng (thiếu `lech` = mọi lòng của tim).
- [ ] **Step 4: Chạy test** — PASS.
- [ ] **Step 5: Commit** `feat(saban): trạng thái đã xây/chưa xây theo OSM, sửa tay qua hienTrang`

---

### Task 6: Ghép `buildRoadNet` (`roadnet.js`)

**Files:**
- Create: `src/saban/roadnet.js`
- Test: `tests/roadnet.test.mjs`

**Interfaces:**
- Consumes: Task 2–5.
- Produces: `buildRoadNet({ nen, lots, hienTrang, proj, areaRing, warn = console.warn }) -> { roads, junctions, paved, greens, waters, osmRoads, stats }`:
  - `nen` thô (lon/lat; dùng `duong`, `longDuong`, `nuoc`, `osmDuong`), `lots` = lô thô (`geom` lon/lat, `chiTieu.phanLop`; lô `Songsuoi`/`Honuoc` vào `waterIndex`, mọi lô vào `lotIndex`).
  - `roads[]` — mỗi lòng đường × đoạn: `{ id, kind, pts, width, layer:0, bridge:false, nodes, oneway, drivable, path:false, name, planned:true, built, trimStart, trimEnd }`; `kind` theo `width` như `roadsFromLines` (`>= 24 primary`, `>= 14 secondary`, `>= 9 tertiary`, còn lại `residential`); `oneway = lanes.length >= 2 && |lech| > rong/2` với chiều đi bên phải (lòng lech < 0 đi theo chiều `pts`, lech > 0 ngược); lòng `'bo'` không xuất; `built = status === 'da-xay'`; `drivable = built`; cộng thêm các `connectors` (Task 4) với `connector: true`, `built` theo lòng đường của nó, không vẽ (xem Task 7).
  - `junctions[]` từ Task 4 (giữ `ring`).
  - `paved[]` = vỉa hè `{ rings, color: '#cfccc4' }`; `greens[]` = median cỏ ≥ 3 m `{ kind: 'lawn', rings }`, dải `co`; median < 3 m vào `paved` `#b9b6ae`; `waters[]` = dải `nuoc` `{ rings }`.
  - `osmRoads` = `parseOSM({ elements: osmOutside(...) chuyển lại dạng way-geom }, proj, areaRing).roads`.
  - `stats = { edges, lanes, junctions, gapsClosed, merged, built, unbuilt, skipped, ms }`.

- [ ] **Step 1: Viết test hỏng** — `tests/roadnet.test.mjs` với fixture `tests/fixtures/saban/du-an/mau` (1 tim, không mép, không OSM): `roads.length >= 1`, mọi `road.built === true` (Review Focus 2), mọi `road.pts` ≥ 2 điểm hữu hạn, `waters.length === 0`. Thêm fixture tổng hợp nhỏ dựng trong test (trục như case "đường đôi như trục chính" của Task 3 + `hienTrang.dai` nước ±26 + 1 nhánh vuông góc + OSM song song +34): có `waters` diện tích ≈ 52 × chiều dài ± 10%; không `road` nào (trừ `connector`) có điểm giữa với |y| < 26; có 1 junction có `ring`; lòng +32 `built`, −32 không `built` và `drivable === false`.
- [ ] **Step 2: Chạy** `node --test tests/roadnet.test.mjs` — FAIL.
- [ ] **Step 3: Cài** — chiếu mọi thứ sang mét bằng `proj.toXY`, gọi lần lượt Task 2 → 3 → 4 → 5; `pts` của lòng đường = `offsetLine` đầy đủ, `trimStart/trimEnd` = `cut.start/end` (để `buildRoads` tự cắt lùi và vẽ vạch qua đường như cũ); gán mã nút: đầu lòng đường tại nút bậc ≥ 3 nhận `nodes[0] = '${edge.id}:${i}:a'` để connector nối; tại nút bậc 2 dùng `'${nodeId}:${laneSide}'` để hai cạnh liên tiếp nối nhau (cùng phía lech dấu). Đo `stats.ms` bằng `performance.now()`.
- [ ] **Step 4: Chạy test** — PASS.
- [ ] **Step 5: Commit** `feat(saban): buildRoadNet — mạng đường sa bàn theo quy hoạch + hiện trạng`

---

### Task 7: Bộ dựng dùng chung — `junction.ring`, đường chưa xây, connector

**Files:**
- Modify: `src/scene/builders.js` (`PALETTE.road.planned = '#8d8f93'`; `buildRoads` 565–707)
- Test: `tests/builders-roads.test.mjs`

**Interfaces:**
- Consumes: dạng `roads`/`junctions` của Task 6.
- Produces: `buildRoads` không đổi chữ ký. Hành vi mới:
  - `j.ring` có → tam giác hóa `ring` (dùng `THREE.ShapeUtils.triangulateShape` như `polygonGeometry`) làm mặt giao lộ, cùng `yJ`, cờ `1 | 16`, màu nhánh hạng cao nhất (hoặc `planned` nếu mọi nhánh chưa xây); không gọi `convexHull`/`disc`.
  - `r.connector === true` → không vẽ mặt, không quầng sáng, không lớp giao thông; vào `network` nếu `drivable`.
  - `r.built === false` → màu `PALETTE.road.planned`, không `crosswalk`, không quầng sáng, không vào `network`/`trafficSpans`.
  - Không có các trường mới → y như cũ.

- [ ] **Step 1: Viết test hỏng** — `tests/builders-roads.test.mjs` (import trực tiếp `buildRoads`; three chạy được trong node như `tests/glb-preview.test.mjs`):
  - 1 đường `built:false` + 1 đường thường → `network.length === 1`; `trafficSpans` chỉ có đường thường.
  - 1 connector `drivable:true` → có trong `network`; số đỉnh `surface` không đổi so với khi bỏ connector.
  - junction có `ring` hình vuông 20×20 → `surface` có tam giác phủ điểm (5, 5) tại `yJ` (quét tam giác), không có đỉnh nào cách tâm > 15 m thuộc mặt giao lộ (cờ 16).
  - junction không `ring`, 3 đầu đường → kết quả `surface.attributes.position.count` bằng đúng giá trị trước thay đổi (ghi lại giá trị ở Step 2 trên mã cũ, dán vào test).
- [ ] **Step 2: Chạy** `node --test tests/builders-roads.test.mjs` — FAIL ở 3 case mới; case cuối ghi số đỉnh hiện tại rồi sửa test thành so bằng.
- [ ] **Step 3: Cài** theo Interfaces.
- [ ] **Step 4: Chạy** `node --test tests/builders-roads.test.mjs` — PASS; `npm test` — PASS.
- [ ] **Step 5: Commit** `feat(scene): mặt giao lộ theo đa giác, đường chưa xây nhạt không xe, đoạn nối xe ẩn`

---

### Task 8: Ghép vào sa bàn (`engine-model.js`, `landuse.js`)

**Files:**
- Modify: `src/saban/engine-model.js:85-120`, `src/landuse.js:272-313` (tham số mới `roads = null, junctions = null`: có thì dùng thẳng, bỏ nhánh `roadLines`/`planRoads`)
- Test: `tests/engine-model.test.mjs` (thêm case)

**Interfaces:**
- Consumes: `buildRoadNet` (Task 6).
- Produces: `buildEngineModel(canh, opts)` trả thêm `roadnet: stats`; `M.osm.roads = net.roads.concat(net.osmRoads)` sau `connectToOsm(net.osmRoads, net.roads, net.junctions)` (`src/planroads.js:317`); `osm.junctions = net.junctions` (+ nút link); `osm.greens` thêm `net.paved` (kind `paved`) và `net.greens`; `osm.waterAreas` thêm `net.waters`. `planLandUse` nhận `roads: net.roads, junctions: net.junctions` để chặn nhà/cây trên đường.

- [ ] **Step 1: Viết test hỏng** — `tests/engine-model.test.mjs`: `buildEngineModel(canhMau())` → `a.roadnet` có `edges >= 1`; mọi `a.osm.roads` có `planned === true` hoặc đến từ OSM; không nhà (`a.buildings`) nào có tâm cách tim fixture < nửa bề rộng lòng đường. Thêm case `canh.duAn.hienTrang = { dai: [{ tim: 0, loai: 'nuoc', lech: [-3, 3] }] }` → `a.osm.waterAreas.length` tăng 1.
- [ ] **Step 2: Chạy** `node --test tests/engine-model.test.mjs` — FAIL.
- [ ] **Step 3: Cài** theo Interfaces; xóa import `roadsFromLines` khỏi đường đi sa bàn (giữ hàm cho trang OSM).
- [ ] **Step 4: Chạy** `npm test` — PASS.
- [ ] **Step 5: Commit** `feat(saban): sa bàn dựng đường bằng buildRoadNet thay cho dải theo tim`

---

### Task 9: Kiểm trên Sông Khoai, ảnh e2e, chỉnh ngưỡng, tài liệu

**Files:**
- Create: `scripts/saban/kiem-duong.mjs`
- Modify: `tests/e2e/saban.mjs` (khối songkhoai, sau ảnh HT-01), `README.md`, spec §9 (ghi ngưỡng cuối), `scripts/saban/songkhoai.json` (`hienTrang` nếu phải chỉnh)

**Interfaces:**
- Consumes: `buildRoadNet`, dữ liệu `data/du-an/songkhoai`.
- Produces: `node scripts/saban/kiem-duong.mjs --du-an songkhoai` in bảng và thoát ≠ 0 nếu trượt.

- [ ] **Step 1: Viết `kiem-duong.mjs`** in và kiểm (spec §8):
  - không hai junction cách nhau < 25 m;
  - không đầu lòng đường bậc 1 cách lòng đường khác < 60 m nằm cách mép `areaRing` > 30 m;
  - diện tích lòng đường (ribbon `width`) ∩ (lô Songsuoi/Honuoc ∪ `nuoc` ∪ dải `nuoc`) < 1% tổng;
  - tim 0: tại 20 mặt cắt cách đều (bỏ 40 m quanh junction) — điểm lệch 0, ±13, ±25 nằm trong `waters`; có lòng đường `built` với tâm |lech| ∈ [27, 37];
  - tim 8, 13, 15, 18: mỗi tim có đúng 2 lòng đường tâm |lech| ∈ [6, 13], kênh giữa còn là nước;
  - `stats.ms` < 1000.
- [ ] **Step 2: Chạy** `node scripts/saban/kiem-duong.mjs --du-an songkhoai`. Trượt → chỉnh ngưỡng trong `buildRoadNet` opts / `hienTrang` (không đổi test đơn vị) cho tới khi qua; ghi ngưỡng cuối vào spec §9.
- [ ] **Step 3: e2e** — trong `tests/e2e/saban.mjs` khối songkhoai, dùng `lookDown` chụp 4 ảnh nền Sơ đồ + 4 ảnh nền Vệ tinh (`?nen=ve-tinh`): `saban-duong-nga4-tay.png` (−2470, 460, dist 260), `saban-duong-truc-hao.png` (−700, −360, dist 220), `saban-duong-cua-12-14.png` (−1130, 300, dist 200), `saban-duong-nga3-15-17.png` (−560, −110, dist 200). `check` thêm: `window.saban.built` có `engine.roadnet.junctions >= 10` và không pageerror.
- [ ] **Step 4: Chạy** `npm run test:e2e` — ĐẠT toàn bộ (gồm `osm-smoke`). Mở 8 ảnh, so với `tests/out/diag/satW.png`, `satAxis.png`: hào xanh ở giữa trục, 2 đường gom, ngã giao liền mặt, không vết vỡ. Ảnh xấu → quay lại Step 2.
- [ ] **Step 5: README** — mục "Đường giao thông sa bàn": nguồn (tim, mép, OSM), lệnh `osm-duong.mjs`, `hienTrang` (dạng, chỉ số `tim` phải kiểm lại sau nhập lại), lệnh `kiem-duong.mjs`.
- [ ] **Step 6: Commit** `test(saban): kiểm mạng đường Sông Khoai, ảnh e2e ngã giao/hào; README`
