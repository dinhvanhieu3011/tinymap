# Máy chủ 3D Tiles (đợt 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dựng các lớp 3D Tiles 1.1 của một dự án sa bàn bằng Node (không trình duyệt), công bố qua URL `/3d/...` có khóa, và có trang `xem.html` chỉ đọc tile.

**Architecture:** Tách phần lắp hình của `World` thành module thuần `src/scene/compose.js` dùng chung cho trang sửa và bộ dựng tile. Bộ dựng (`server/tiles/`) chạy trong tiến trình con, ghi `data/tiles/<duAn>/v<rev>/`, kiểm bằng `3d-tiles-validator`, rồi mới đổi con trỏ `hien-hanh.json`. Server Node hiện có phát file qua route `/3d/`.

**Tech Stack:** Node ≥ 22 (`node:test`), three 0.186.1 (BufferGeometry, không renderer), `@gltf-transform/*` 4.5.1 (đã có: `EXTMeshFeatures`, `EXTStructuralMetadata`, `EXTMeshGPUInstancing`, `EXTMeshoptCompression`), `meshoptimizer` 1.3.0, `polygon-clipping` 0.15.7, `3d-tiles-validator` 0.6.1 (mới), `3d-tiles-renderer` 0.5.4 (mới, khóa đúng số), esbuild, Playwright (e2e).

**Spec:** `docs/superpowers/specs/2026-12-07-may-chu-3d-tiles-design.md` (đọc kèm; số mục `§` dưới đây là mục của spec).

## Global Constraints

- Tile: 3D Tiles **1.1**, nội dung **GLB**; glTF y-up đặt thẳng tọa độ cảnh (x Đông, y lên, z = −Bắc) — khi 3D Tiles đổi y-up → z-up thì ra đúng ENU, nên `root.transform` chỉ là ENU→ECEF, không thêm phép xoay.
- Độ cao ellipsoid của gốc = `caoDo.geoidN + caoDo.sanNen` (§5.2 bước 5). Sông Khoai tạm `sanNen = 0`, `nguon: "tạm, chờ số liệu thiết kế"`.
- Lớp: `duong-nuoc`, `nha`, `cay-den`, `cong-trinh`, `mat-phang`, `lo`, `tat-ca`; `tat-ca` chỉ tham chiếu `duong-nuoc`, `nha`, `cay-den`, `cong-trinh`. GLB loại `cay`/`den` → `cay-den`; `cong-trinh`/`khac` → `cong-trinh`.
- Vùng cắt = `areaRing` (không phải `nen.ranh`). Không đùn LoD1 cho cả lô.
- Tên vật liệu thống nhất (task 1): `nha`, `duong`, `nuoc`, `mang-xanh`, `nen`, `rao`, `cay`, `den`, `xe`, `cau`, `tru-cau`, `tin-hieu`, `pin`. Thuộc tính tùy biến: `_AINFO` (nhà), `_AROAD` (đường), giữ float32.
- Thư mục: `data/tiles/<duAn>/{hien-hanh.json, v<rev>/…, nhat-ky-dung.jsonl}`; giữ 3 phiên bản gần nhất, xóa cũ **sau** khi đổi con trỏ.
- Dựng lại sau **90 s** yên tĩnh; kiểm `mtime` đầu vào mỗi **5 phút** (không dùng `fs.watch`); mỗi dự án một lần dựng cùng lúc, trong tiến trình con.
- Cache: `/3d/<duAn>/v<rev>/…` → `public, max-age=31536000, immutable`; còn lại `no-cache`. CORS `Access-Control-Allow-Origin: *`. Khóa ≥ 32 ký tự trong đường dẫn `/3d/k/<khoa>/…`; sai/hết hạn/không quyền → **404**. Chặn `..`.
- Không thêm Chromium/Java vào runtime; VPS Node 20 (spec §6) — task 13 kiểm API Node dùng.
- Test thuần dùng `node:test` (`tests/*.test.mjs`); hình ảnh kiểm bằng e2e Playwright (`tests/e2e/`). Commit tiếng Việt kiểu `feat(3d): …`, kết thúc `Co-Authored-By: Claude Code <noreply@anthropic.com>`.

## Review Focus

1. **Ô/lớp rỗng**: dự án không có công trình đặt, lớp không có đối tượng, ô không có nhà → không sinh GLB hỏng hay `content` trỏ vào file không có; `tat-ca` bỏ lớp rỗng (test ở task 6, 7).
2. **Chỗ đặt GLB**: `tiLe`, `xoay` = 90, `z` ≠ 0; mẫu trong thư viện mất file `.glb` → bỏ chỗ đó, ghi nhật ký, lần dựng vẫn xong (task 7).
3. **Dự án thiếu `khao-sat.json` hoặc `caoDo`** (mọi dự án trừ Sông Khoai) → mặc định (không khảo sát; `geoidN=0, sanNen=0`), dựng vẫn ra tile hợp lệ (task 2, 3, 8).
4. **Dựng hỏng/ngắt giữa chừng** (kể cả tiến trình bị kill, validator báo lỗi) → `hien-hanh.json` giữ nguyên, thư mục tạm bị dọn, người xem không thấy file dở (task 8).
5. **Khóa và đường dẫn**: `..` và `%2f` trong đường dẫn, khóa hết hạn, khóa đúng nhưng sai dự án/lớp (phải 404 y như không tồn tại), `HEAD`, `OPTIONS` (task 9).
6. **Bộ nhớ/dung lượng**: một lá tile không vượt trần `MAX_LEAF_BYTES` (đặt ở task 5); dựng Sông Khoai không vượt ~1 GB RSS của tiến trình con (đo ở task 13).
7. **Viewer không hỗ trợ `EXT_mesh_gpu_instancing`** (cây/đèn/xe đỗ biến mất): chấp nhận ở đợt này, ghi vào `meta.json.canhBao` và README (task 8, 13).

---

## File Structure

| File | Trách nhiệm |
|---|---|
| `src/scene/compose.js` (mới) | `chunkify`, `composeStatic`, `composeChunk` — lắp hình thuần (THREE, không DOM/Stage) |
| `src/scene/world.js` (sửa) | `setModel`/`_buildChunk` gọi `compose.js` |
| `src/scene/materials.js` (sửa) | đặt `material.name` |
| `server/store.mjs` (sửa) | đọc `khao-sat.json` vào canh; `onWrite` callback |
| `server/tiles/georef.mjs` | ENU→ECEF, độ cao ellipsoid |
| `server/tiles/gltf-out.mjs` | `Object3D[]` → GLB (PBR, `_AINFO/_AROAD`, instancing, feature ID) |
| `server/tiles/tileset.mjs` | chia quadtree, ghi `tileset.json` |
| `server/tiles/layers.mjs` | 5 lớp từ `composeStatic/composeChunk` |
| `server/tiles/layer-cong-trinh.mjs` | lớp `cong-trinh` từ chỗ đặt + GLB thư viện |
| `server/tiles/publish.mjs` | dựng vào thư mục tạm → kiểm → đổi con trỏ → dọn |
| `server/tiles/worker.mjs` | điểm vào tiến trình con / CLI |
| `server/tiles/scheduler.mjs` | gộp 90 s, poll `mtime`, một lần dựng/dự án |
| `server/tiles/quyen.mjs`, `routes-3d.mjs` | quyền, route `/3d/` |
| `xem.html`, `src/xem/main.js`, `src/xem/adopt.js` | trang xem |
| `build.mjs` (sửa) | thêm trang `xem`, bó `dist/tiles-worker.mjs` |
| `scripts/saban/seed-khao-sat.mjs` | chép `songkhoai.json → data/du-an/<id>/khao-sat.json` |

---

### Task 1: Tách module lắp hình `compose.js`

**Files:**
- Create: `src/scene/compose.js`, `tests/compose.test.mjs`
- Modify: `src/scene/world.js:43-190`, `src/scene/materials.js` (các hàm `*Material`), `tests/e2e/saban.mjs` (ảnh tham chiếu)

**Interfaces:**
- Produces:
  - `chunkify({ buildings, trees, lamps, solar, parked }, radius) → { chunks: Chunk[], chunkSize: number }`; `Chunk = { key, cx, cy, buildings, trees, lamps, solar, parked, built:false }` (cùng thuật toán `_prepareChunks`: `cs = max(300, min(700, radius/3))`).
  - `composeStatic(data) → { items: Item[], network, junctions, trees, lamps, scale }` với `Item = { name, object: THREE.Object3D, cast: boolean, receive: boolean }` — `data` giống tham số `World.setModel`; thứ tự và tên giữ như `setModel` hiện nay (`'Nền'`, `'Mảng xanh'`, `'Mặt nước'`, `'Đường'`, `'Cầu'`, `'Trụ cầu'`, `'Tường rào'`, `'_glow'`, `'_traffic'`…); `network` = `roads.network`.
  - `composeChunk(c: Chunk, ctx: { mats, chunkSeed, treeLite, lampsOn }) → { group: THREE.Group, buildingMeshes: Mesh[], lampGroup: Group|null }` (thân của `_buildChunk`, gồm `userData.near`).
  - `makeChunkMaterials() → { building, lamp, pool, vehicle, carGeo }`.
- Mọi `*Material()` trong `materials.js` đặt `m.name` theo bảng tên Global Constraints (`buildingMaterial → 'nha'`, `roadMaterial → 'duong'`, `waterMaterial → 'nuoc'`, `flatMaterial(key) → 'mang-xanh'`, `lampMaterial → 'den'`, `vehicleMaterial → 'xe'`…).

- [ ] **Step 1: Chụp ảnh tham chiếu của trang sửa trước khi đổi** — chạy `node tests/e2e/saban.mjs`, chép `tests/out/saban-mau.png` thành `tests/out/ref-truoc-compose.png` (cả hai kiểu nền `ve-tinh` và `so-do`; cố định giờ, tắt xe) .
- [ ] **Step 2: Viết test thất bại `tests/compose.test.mjs`** — dựng `canh` mẫu như `tests/engine-model.test.mjs` (`FIX`), gọi `buildEngineModel`:
  - `composeStatic` trả `items` có tên `'Nền'`, `'Đường'`, `'Mặt nước'` (khi có nước); mọi `item.object.geometry.getAttribute('position').count > 0`.
  - `chunkify(...)` → `chunks.length ≥ 1`, tổng `Σ c.buildings.length === buildings.length`, `chunkSize` trong [300, 700].
  - `composeChunk` của ô đầu có `group.name === 'Ô ' + c.key`; có mesh tên `'Nhà'` với `material.name === 'nha'`.
  - `composeStatic` không chạm `document` (chạy trong Node là đủ chứng minh).
- [ ] **Step 3: Chạy `node --test tests/compose.test.mjs`** — Expected: FAIL (`compose.js` chưa có).
- [ ] **Step 4: Cài `compose.js`** bằng cách chuyển nguyên thân `setModel` (phần dựng mesh, không có `makeMask`, `setBounds`, nhãn, `Traffic`, `resetView`) và `_prepareChunks/_buildChunk` sang đây; `World.setModel` gọi `composeStatic` rồi `this.model.add(...)` từng item với `cast/receive`, `makeMask` và `Traffic` vẫn ở `World`. Đặt `material.name` trong `materials.js`.
- [ ] **Step 5: Chạy `node --test tests/compose.test.mjs tests/engine-model.test.mjs tests/builders-roads.test.mjs`** — Expected: PASS.
- [ ] **Step 6: So ảnh** — chạy lại `node tests/e2e/saban.mjs`, so `saban-mau.png` với `ref-truoc-compose.png` bằng cùng cách `tests/e2e/` đang so ảnh (nếu chưa có, tính khác biệt điểm ảnh trung bình < 0,5% bằng `pixelmatch` hoặc đoạn so thô trong script). Expected: không khác biệt đáng kể, cả hai kiểu nền.
- [ ] **Step 7: Commit** `refactor(scene): tách compose.js khỏi World (chuẩn bị dựng tile)`.

---

### Task 2: Dữ liệu khảo sát vào dự án + trường `caoDo`

**Files:**
- Create: `scripts/saban/seed-khao-sat.mjs`, `tests/store-khaosat.test.mjs`
- Modify: `server/store.mjs:125-139` (`readCanh`, `checkDuAn`), `src/saban/main.js:445-451` (`surveyedFor`), `package.json` (script `saban:seed-khao-sat`)

**Interfaces:**
- Produces: `readCanh(id)` thêm `khaoSat: Feature[] | null` (từ `data/du-an/<id>/khao-sat.json` = `{ features: [...] }`, thiếu file → `null`); `checkDuAn` chấp nhận `caoDo?: { geoidN: number, sanNen: number, nguon: string }` (sai kiểu → `StoreError('CORRUPT')`).
- `surveyedFor(canh)` → `canh.khaoSat ?? null` (bỏ đoán theo tên dự án).

- [ ] **Step 1: Test thất bại** — trong `tests/store-khaosat.test.mjs`: thư mục tạm có `du-an/x/{du-an,nen,lo}.json`; (a) không `khao-sat.json` → `canh.khaoSat === null`; (b) có file 2 feature → `canh.khaoSat.length === 2`; (c) `du-an.json` có `caoDo: { geoidN: 'abc' }` → ném `CORRUPT`; (d) `caoDo` hợp lệ đi qua nguyên vẹn.
- [ ] **Step 2: Chạy** `node --test tests/store-khaosat.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Cài** `readCanh` đọc `khao-sat.json` (`readJsonFile(..., { optional: true })`); `checkDuAn` kiểm `caoDo`; `surveyedFor` như trên. Script seed: đọc `src/assets/songkhoai.json`, ghi `data/du-an/songkhoai/khao-sat.json` = `{ features: congtrinh }`, in số feature (100).
- [ ] **Step 4: Chạy** test trên + `node --test tests/store.test.mjs tests/server.test.mjs` — Expected: PASS.
- [ ] **Step 5: Chạy** `npm run saban:seed-khao-sat`, sửa `data/du-an/songkhoai/du-an.json` thêm `"caoDo": { "geoidN": <m>, "sanNen": 0, "nguon": "tạm, chờ số liệu thiết kế" }`. `geoidN` là độ cao geoid EGM2008 tại `goc` (106.8258, 20.9804): tính một lần (lưới EGM2008 hoặc công cụ ngoài), ghi nguồn trong commit. (`data/` nằm trong `.gitignore` — không commit file dữ liệu; ghi các bước này vào README deploy ở task 13.)
- [ ] **Step 6: Commit** `feat(store): khao-sat.json và caoDo trong dự án`.

---

### Task 3: Phép chiếu ENU → ECEF

**Files:**
- Create: `server/tiles/georef.mjs`, `tests/tiles-georef.test.mjs`

**Interfaces:**
- Produces:
  - `ellipsoidHeight(duAn) → number` = `(duAn.caoDo?.geoidN ?? 0) + (duAn.caoDo?.sanNen ?? 0)`.
  - `enuToEcef(lon: number, lat: number, h: number) → number[16]` — ma trận 4×4 **cột-chính** (đúng định dạng `transform` của 3D Tiles): cột 0 = hướng Đông, 1 = Bắc, 2 = Lên (ECEF), cột 3 = ECEF của (lon, lat, h) trên WGS84.
  - `geodeticToEcef(lon, lat, h) → [x, y, z]` (viết độc lập, dùng làm đối chứng trong test).

- [ ] **Step 1: Test thất bại** — (a) `enuToEcef(0, 0, 0)` = cột 0 `[0,1,0]`, cột 1 `[0,0,1]`, cột 2 `[1,0,0]`, cột 3 `[6378137,0,0]`; (b) tại gốc Sông Khoai, nhân ma trận với `(E=1000, N=-500, U=20)` rồi so với `geodeticToEcef` của điểm tương ứng tính qua `makeEllipsoidProjection(...).toLL(1000, -500)`: lệch **< 0,05 m** ngang (phép chiếu tiếp tuyến, khoảng 1 km) — ghi lại sai số ở 3 km và 5 km bằng `assert.ok(err < 1.0)` ở 3 km (spec: ≤ 1 m tại 4 góc khu); (c) `ellipsoidHeight({})` = 0, `ellipsoidHeight({caoDo:{geoidN:-2.1,sanNen:3.5}})` = 1.4.
- [ ] **Step 2: Chạy** — Expected: FAIL.
- [ ] **Step 3: Cài** theo công thức WGS84 chuẩn (`a=6378137`, `f=1/298.257223563`). Nếu sai số ở 3 km vượt 1 m, ghi lại số đo và báo người dùng trước khi tiếp (spec: chấp nhận sai số phép chiếu tiếp tuyến trong vài km).
- [ ] **Step 4: Chạy** — Expected: PASS. **Step 5: Commit** `feat(3d): georef ENU→ECEF`.

---

### Task 4: Ghi GLB từ hình THREE (`gltf-out.mjs`)

**Files:**
- Create: `server/tiles/gltf-out.mjs`, `tests/tiles-gltf-out.test.mjs`

**Interfaces:**
- Consumes: `Item.object` của task 1 (Mesh / InstancedMesh / Group, `material.name`, thuộc tính `position/normal/color/aInfo/aRoad/bIndex`).
- Produces:
  - `async writeGlb(objects: Object3D[], opts?: { features?: FeatureTable }) → Promise<{ buf: Buffer, bytes: number, bbox: { min:[3], max:[3] } }>`
  - `FeatureTable = { name: string, ids: 'bIndex', props: Array<Record<string, string|number|boolean>> }` — `ids` là tên thuộc tính đỉnh mang chỉ số đối tượng; `props[i]` là thuộc tính đối tượng thứ i (ghi `EXT_mesh_features` + `EXT_structural_metadata`).
  - `MAX_LEAF_BYTES = 8 * 1024 * 1024` (Review Focus 6; `tileset.mjs` dùng để quyết định tách ô).

- [ ] **Step 1: Test thất bại** — dùng hình thật từ `buildBuildings`/`buildRoads` của fixture `mau` (hoặc tam giác tay cho phần cấu trúc):
  - GLB đọc lại bằng `NodeIO` (đăng ký extension): có node/mesh theo số object; `material.getName()` giữ `'nha'`/`'duong'`; `COLOR_0` có khi hình có `color`.
  - `_AINFO` và `_AROAD` **còn nguyên giá trị float32** (so từng phần tử, sai số < 1e-3, trong đó có giá trị `aRoad.x > 1000`) — chặn việc meshopt lượng tử hóa nhầm.
  - `InstancedMesh` 3 instance → `EXT_mesh_gpu_instancing` với `TRANSLATION` có 3 phần tử.
  - `features` 4 nhà → property table 4 hàng, `EXT_mesh_features` có featureId trỏ đúng thuộc tính.
  - Object rỗng (0 đỉnh) bị bỏ qua; mảng rỗng → ném `Error('Không có hình để ghi')` (người gọi phải kiểm — Review Focus 1).
  - Hộp bao `bbox` khớp `Box3.setFromObject`.
- [ ] **Step 2: Chạy** — Expected: FAIL.
- [ ] **Step 3: Cài** — chuyển `BufferGeometry` → `Primitive` gltf-transform; `MeshStandardMaterial` → PBR (`color`, `roughness`, `metalness`, `emissive`); `instanceColor` → thuộc tính `_COLOR` của instancing; nén meshopt **chỉ** cho position/normal/index (cùng cấu hình `server/models.mjs` nhưng không lượng tử hóa thuộc tính tùy biến — chọn tùy chọn `quantize*` của `meshopt()` hoặc nén bằng `EXTMeshoptCompression` thủ công).
- [ ] **Step 4: Chạy** — Expected: PASS. **Step 5: Commit** `feat(3d): ghi GLB từ hình THREE (PBR, instancing, feature ID)`.

---

### Task 5: Chia cây tile và ghi `tileset.json`

**Files:**
- Create: `server/tiles/tileset.mjs`, `tests/tiles-tileset.test.mjs`

**Interfaces:**
- Produces:
  - `type Entry = { id: string, x: number, y: number, bytes: number, payload: unknown }` (x Đông, y Bắc, mét cục bộ; `payload` do người gọi định nghĩa).
  - `partition(entries: Entry[], bounds: { min:[x,y], max:[x,y] }, opts: { leafSize: number, maxLeafBytes: number, maxDepth: number }) → Node` với `Node = { box: {min:[x,y], max:[x,y]}, depth: number, entries: Entry[], children: Node[] }` (quadtree; dừng khi cạnh ≤ `leafSize`, hoặc `Σbytes ≤ maxLeafBytes`, hoặc đạt `maxDepth`; nút không có entry bị loại).
  - `toTileset(root: Node, opts: { zMin: number, zMax: number, transform?: number[16], refine: 'ADD'|'REPLACE', contentUri(node): string|null, errorOf(node): number }) → object` — `asset.version = '1.1'`; `boundingVolume.box` 12 số ENU-cục-bộ (đổi trục: x Đông, y lên, z = −Bắc theo glTF); `geometricError` nút cha > nút con, gốc có `transform`.
  - `nodeBytes(node) → number`.

- [ ] **Step 1: Test thất bại** — 1000 điểm ngẫu nhiên có hạt giống cố định: mọi entry nằm đúng một lá; không nút rỗng; `geometricError` giảm dần theo độ sâu; mỗi `boundingVolume` chứa hộp con; lá có `Σbytes ≤ maxLeafBytes` trừ khi đã tới `maxDepth`; entries rỗng → `partition` trả `null`; `toTileset` có `asset.version === '1.1'` và `root.transform` khi truyền.
- [ ] **Step 2: Chạy** — FAIL. **Step 3: Cài.** `leafSize`, `maxDepth`, `errorOf` là việc của người làm (gợi ý §5.2: lá ~300–350 m); đo ở task 13.
- [ ] **Step 4: Chạy** — PASS. **Step 5: Commit** `feat(3d): quadtree và tileset.json`.

---

### Task 6: Các lớp từ dữ liệu engine

**Files:**
- Create: `server/tiles/layers.mjs`, `tests/tiles-layers.test.mjs`

**Interfaces:**
- Consumes: `buildEngineModel` (engine-model.js), `composeStatic`, `chunkify`, `composeChunk`, `makeChunkMaterials` (task 1), `writeGlb` (4), `partition/toTileset` (5), `buildSurveyedLotRoads` (`src/saban/duong-noi-bo-mesh.js`).
- Produces: `async buildEngineLayers(canh, opts: { outDir: string, density?: number }) → Promise<{ layers: Record<string, LayerInfo>, network: unknown, areaRing: number[][], proj }>` với `LayerInfo = { dir: string, bytes: number, files: number, box: {min:[3],max:[3]}, tiles: number }`. Ghi `outDir/<lop>/tileset.json` + `*.glb` cho `duong-nuoc`, `nha`, `cay-den`, `mat-phang`, `lo`; **lớp không có đối tượng thì không có khóa** trong `layers` (không tạo thư mục).
- Phân lớp theo Global Constraints. `mat-phang` = `'Nền'`, `'Mảng xanh'`, đường nội bộ khảo sát (khi `canh.khaoSat`). `duong-nuoc` = đường, cầu, trụ cầu, tín hiệu, mặt nước, tường rào (bỏ `_glow`, `_traffic`). `nha` = `'Nhà'`, `'Chi tiết nhà'`, `'Bồn nước'`, thuộc tính nhà qua `FeatureTable` (`ma_lo`, `nguon` = `survey|uoc-tinh`, `chieu_cao`). `cay-den` = cây, cột đèn, xe đỗ, pin mặt trời. `lo` = mặt phẳng lô tô theo `duAn.mauLoaiDat[phanLop]`, thuộc tính (`ma_lo`, `loai_dat`, `mat_do`, `tang_cao`).
- **Cắt theo `areaRing`**: dùng `polygon-clipping` cắt các đa giác phẳng (nền, mảng xanh, nước, mặt đường) lúc dựng; hàm `clipToRing(geometry, ring)` nằm trong file này và có test riêng.
- Nội dung ô: đối tượng `userData.near` chỉ đưa vào **lá** (chi tiết nhìn gần); nhà/cây xa nằm ở nút giữa/gốc (§5.2 bước 3). `refine: 'ADD'` cho `nha`, `cay-den`; `'REPLACE'` cho `cong-trinh` (task 7).

- [ ] **Step 1: Test thất bại** (fixture `mau`, ghi vào thư mục tạm): (a) cả 5 lớp có `tileset.json` hợp lệ về cấu trúc (`asset.version==='1.1'`, mọi `content.uri` trỏ file tồn tại); (b) lớp `nha` có property table với `ma_lo`; (c) `clipToRing`: đa giác tràn ra ngoài ring bị cắt, mọi đỉnh sau cắt nằm trong ring (+1e-6); (d) canh không có `khaoSat` → không có đường nội bộ, không lỗi; (e) canh không có nước → `duong-nuoc` vẫn dựng, không có mesh nước; (f) **không có `lo`** (mảng rỗng) → không có khóa `lo` trong `layers`; (g) mọi GLB ≤ `MAX_LEAF_BYTES`.
- [ ] **Step 2: Chạy** — FAIL. **Step 3: Cài.** **Step 4: Chạy** — PASS.
- [ ] **Step 5: Commit** `feat(3d): dựng các lớp duong-nuoc, nha, cay-den, mat-phang, lo`.

---

### Task 7: Lớp `cong-trinh` (GLB đã đặt)

**Files:**
- Create: `server/tiles/layer-cong-trinh.mjs`, `tests/tiles-cong-trinh.test.mjs`

**Interfaces:**
- Consumes: `canh.congTrinh`, `canh.thuVien`, `placementToObject` (`src/saban/transform.js`), `groundOffset` (`src/saban/glb-util.js`), `store.readBytes('mo-hinh/<sha>.glb')`, `NodeIO` + `meshopt.decoder`.
- Produces: `async buildCongTrinhLayer(canh, { proj, readModel: (file) => Promise<Buffer|null>, outDir, log }) → Promise<LayerInfo | null>` (`null` khi không có chỗ đặt hợp lệ). Mỗi chỗ đặt có `moHinh` loại `cong-trinh`/`khac`, `trangThai !== 'cho-dat'`. Ma trận mỗi bản **đúng bằng** `T(điểm đặt)·R_y(−xoay)·S(tiLe)·T(0, groundOffset(bbox), 0)·(ma trận trong mẫu, gồm heSo)` (`placement.js:9`). Nút xa: hộp `bbox` (đã nhân `heSo·tiLe`) làm mức thô (`REPLACE` bằng GLB đầy đủ ở lá). Loại `cay`/`den` đi vào `cay-den`: hàm này **cũng** trả danh sách chỗ đặt loại đó cho `layers.mjs` ghép (`placedForCayDen`), do đó tên xuất thêm: `splitPlacements(canh) → { congTrinh: CT[], cayDen: CT[] }`.
- Feature: mỗi chỗ đặt một đối tượng (`ma_cho_dat = ct.id`, `ma_mo_hinh`, `ten_mo_hinh`, `loai`).

- [ ] **Step 1: Test thất bại** — dùng `tests/helpers/make-glb.mjs`: (a) chỗ đặt `xoay: 90`, `tiLe: 2`, `z: 3` → điểm gốc mẫu `(0,0,0)` và điểm `(0,0,-1)` của mẫu sau biến đổi trùng với `placementToObject` (đối chiếu số tới 1e-6, giống `tests/lots-placement.test.mjs`); (b) mẫu thiếu file → bỏ chỗ đó, `log` được gọi một lần với mã chỗ đặt, hàm vẫn trả lớp (nếu còn chỗ khác); (c) mọi chỗ đặt đều `cho-dat` hoặc không có → trả `null`; (d) `splitPlacements` chia `cay`/`den` sang `cayDen`; (e) chỗ đặt cùng mẫu nhiều lần → GLB mẫu chỉ đọc một lần (đếm lần gọi `readModel`).
- [ ] **Step 2–4: Chạy FAIL → cài → PASS.** **Step 5: Commit** `feat(3d): lớp cong-trinh từ chỗ đặt GLB`.

---

### Task 8: Công bố phiên bản (`publish.mjs`) và lệnh dựng

**Files:**
- Create: `server/tiles/publish.mjs`, `server/tiles/worker.mjs`, `tests/tiles-publish.test.mjs`
- Modify: `package.json` (`"tiles:build": "node server/tiles/worker.mjs"`, dependency `3d-tiles-validator` `0.6.1`)

**Interfaces:**
- Consumes: `buildEngineLayers` (6), `buildCongTrinhLayer` (7), `enuToEcef`/`ellipsoidHeight` (3), `createStore`.
- Produces:
  - `async buildProject({ dataRoot, duAn, log, keep = 3, validate = defaultValidate }) → Promise<{ rev: number, dir: string } | { loi: string }>` — (1) đọc canh qua `store.readCanh`; (2) tạo `data/tiles/<duAn>/.tmp-<rev>/`; (3) dựng 6 lớp + `tat-ca/tileset.json` (tham chiếu 4 lớp có mặt, `transform` đặt ở `root` của từng lớp; lớp rỗng bị bỏ); (4) ghi `mang-duong.json` (từ `network`) và `meta.json` = `{ rev, ngayDung, goc, caoDo, areaRing bbox (lon/lat/cao), layers: {lop: {bytes, files, tiles, box}}, dauVao: { <tệp>: mtimeMs }, canhBao: string[] }` (`canhBao` có `'EXT_mesh_gpu_instancing'` nếu có instancing); (5) `validate(dir)` — mặc định gọi `3d-tiles-validator` trên mỗi `tileset.json`, có lỗi (`severity ERROR`) → xóa `.tmp-*`, ghi `nhat-ky-dung.jsonl`, trả `{ loi }`, **không** đổi con trỏ; (6) `rename` `.tmp-<rev>` → `v<rev>`; (7) ghi `hien-hanh.json` nguyên tử (ghi tệp tạm + `rename`); (8) xóa phiên bản cũ ngoài `keep` mới nhất; (9) ghi nhật ký.
  - `rev` = `(hien-hanh.rev ?? 0) + 1`.
  - Khi khởi động, `.tmp-*` còn sót (tiến trình bị kill) bị xóa.
  - `worker.mjs`: `node server/tiles/worker.mjs --du-an <id> [--data <dir>]`; chạy dưới `child_process.fork` thì gửi `process.send({ rev } | { loi })` rồi thoát mã 0/1.

- [ ] **Step 1: Test thất bại** (canh mẫu chép vào thư mục tạm, `validate` mặc định thật cho một ca): (a) dựng thành công → có `v1/`, `hien-hanh.json = {rev:1}`, `meta.json` đủ trường, `v1/tat-ca/tileset.json` tham chiếu đúng các lớp có mặt; (b) dựng lần 2 → `v2`, vẫn còn `v1`; sau 4 lần chỉ còn 3 thư mục `v*` (con trỏ chuyển trước khi xóa); (c) `validate` giả trả lỗi → `hien-hanh.json` không đổi, không còn `.tmp-*`, `nhat-ky-dung.jsonl` có dòng lỗi; (d) có `.tmp-9` sót từ trước → bị dọn; (e) dự án không có `khaoSat`, không `caoDo` → vẫn thành công, `meta.caoDo` có `geoidN: 0, sanNen: 0`; (f) dự án không có chỗ đặt → không có lớp `cong-trinh`, `tat-ca` hợp lệ.
- [ ] **Step 2–4: Chạy FAIL → cài → PASS** (`npm i 3d-tiles-validator@0.6.1 -E` trong bước cài). **Step 5: Chạy thử** `npm run tiles:build -- --du-an songkhoai` trên dữ liệu thật; ghi thời gian, dung lượng từng lớp, số lỗi validator vào mô tả commit. **Step 6: Commit** `feat(3d): dựng và công bố phiên bản tile (kiểm, đổi con trỏ nguyên tử)`.

---

### Task 9: Quyền và route `/3d/`

**Files:**
- Create: `server/tiles/quyen.mjs`, `server/tiles/routes-3d.mjs`, `tests/tiles-routes.test.mjs`
- Modify: `server/index.mjs:181-263` (`createServer` nhận `tilesRoot` mặc định `path.join(dataRoot,'tiles')`, nối `...tilesRoutes(ctx)`; `ROUTE_METHODS` thêm `OPTIONS` cho `/3d/`)

**Interfaces:**
- Produces:
  - `loadQuyen(file) → { get(): Quyen }` (đọc lại khi `mtime` đổi); `Quyen = { congKhai: Record<duAn, string[]>, khoa: Record<string, { donVi, lop: Record<duAn, string[]>, hetHan: string|null }> }`.
  - `canRead(quyen, { khoa?: string, duAn: string, lop: string }, now = Date.now()) → boolean` — `"*"` = mọi lớp; khóa ngắn hơn 32 ký tự không bao giờ hợp lệ; `hetHan` ISO đã qua → false.
  - `tilesRoutes(ctx, { tilesRoot, quyenFile }) → Route[]` theo bảng §5.5: `GET /3d/`, `/3d/<duAn>/` (danh mục; `?f=html`), `/3d/<duAn>/<lop>/tileset.json` (sinh động, `content.uri` tương đối `../v<rev>/<lop>/tileset.json`, `boundingVolume` lấy từ `meta.json`), `/3d/<duAn>/v<rev>/<lop>/<tệp>`, `/3d/<duAn>/{mang-duong,meta}.json`, tiền tố `/3d/k/<khoa>/…`, `OPTIONS` → 204 + CORS. Header theo Global Constraints. Danh mục chỉ liệt kê lớp mà người gọi được phép.

- [ ] **Step 1: Test thất bại** (server thật cổng 0, thư mục `tiles` dựng sẵn bằng `buildProject` hoặc tệp giả): (a) công khai: `tileset.json` 200, `Cache-Control: no-cache`, `Access-Control-Allow-Origin: *`; tệp `v1/...glb` có `immutable`; (b) lớp không công khai không khóa → 404 (cùng thân với lớp không tồn tại); (c) khóa đúng → 200 cho mọi tệp con kể cả `../v1/…` đi qua tiền tố khóa; (d) khóa sai, hết hạn, đúng khóa nhưng dự án/lớp không thuộc quyền → 404; (e) `/3d/songkhoai/..%2f..%2fdu-an.json`, `/3d/songkhoai/v1/../../x` → 404 và không đọc ngoài `tilesRoot`; (f) `HEAD` ok; `OPTIONS` 204; (g) `tileset.json` sinh động đổi `uri` sang `v2` ngay khi `hien-hanh.json` đổi; (h) danh mục không lộ lớp ngoài quyền và không lộ giá trị khóa; (i) `POST` vào `/3d/` → 405 (nginx chỉ GET cho công khai nhưng server vẫn từ chối).
- [ ] **Step 2–4: FAIL → cài → PASS** (chạy kèm `node --test tests/server.test.mjs tests/server-host.test.mjs`). **Step 5: Commit** `feat(3d): route /3d/ có khóa và CORS`.

---

### Task 10: Lịch dựng tự động

**Files:**
- Create: `server/tiles/scheduler.mjs`, `tests/tiles-scheduler.test.mjs`
- Modify: `server/store.mjs` (`createStore(root, { renameSleep, onWrite })` gọi `onWrite(relPath)` sau mỗi `updateDoc`/`writeJson` thành công), `server/index.mjs` (khi `process.env.SABAN_TILES === '1'` hoặc tùy chọn `tiles: true`: tạo scheduler, `fork` worker, dọn khi `server.close`)

**Interfaces:**
- Produces: `createScheduler({ run: (duAn) => Promise<void>, inputs: (duAn) => Promise<Record<string, number>>, last: (duAn) => Promise<Record<string, number>>, listProjects: () => Promise<string[]>, quietMs = 90_000, pollMs = 300_000, setTimer = setTimeout, clearTimer = clearTimeout }) → { touch(relPath: string): void, poll(): Promise<void>, start(): void, stop(): void, idle(): Promise<void> }`.
  - `touch('du-an/<id>/…')` → lên lịch dự án `<id>`; `touch('mo-hinh/thu-vien.json')` → lên lịch **mọi** dự án; mỗi lần `touch` đẩy lùi lịch (`quietMs`).
  - Mỗi dự án tối đa một `run` cùng lúc; `touch` trong lúc đang chạy → chạy thêm đúng **một** lần sau khi xong (không chồng).
  - `poll()`: với mỗi dự án so `inputs` với `last` (mtime lưu trong `meta.json.dauVao`); khác → lên lịch.

- [ ] **Step 1: Test thất bại** (hẹn giờ giả bằng `t.mock.timers` hoặc `setTimer` tiêm): (a) 5 lần `touch` cách nhau 30 s → `run` đúng 1 lần sau 90 s kể từ lần cuối; (b) `touch` khi đang `run` → đúng 1 `run` kế tiếp, không chạy song song; (c) `touch('mo-hinh/thu-vien.json')` → `run` cho mọi dự án; (d) `poll()` mtime khác → `run`, bằng nhau → không; dự án chưa có `meta.json` → `run`; (e) `run` ném lỗi → lịch không chết (lần `touch` sau vẫn chạy), lỗi được `log`; (f) `stop()` hủy hẹn giờ.
- [ ] **Step 2–4: FAIL → cài → PASS.** **Step 5:** thêm test tích hợp nhỏ trong `tests/server-ct.test.mjs` hoặc file mới: bật `tiles: true` với `run` giả, `POST` một chỗ đặt → `run('songkhoai')` được gọi sau `quietMs` (rút còn 50 ms qua tùy chọn). **Step 6: Commit** `feat(3d): lịch dựng tile (gộp 90 s, poll mtime, một lần/dự án)`.

---

### Task 11: Trang xem `xem.html`

**Files:**
- Create: `xem.html`, `src/xem/main.js`, `src/xem/adopt.js`, `tests/xem-adopt.test.mjs`
- Modify: `build.mjs` (`PAGES.xem = 'src/xem/main.js'`), `server/index.mjs:18` (`PAGE_NAMES` thêm `'xem'`), `package.json` (`3d-tiles-renderer` `0.5.4` -E)

**Interfaces:**
- Produces:
  - `adopt.js`: `adoptMesh(mesh: THREE.Mesh, mats: { nha, duong, nuoc, den, xe }) → void` — theo `mesh.material.name`: thay vật liệu bằng bản vá shader của `materials.js` (`buildingMaterial()`…), đổi thuộc tính `_ainfo` → `aInfo`, `_aroad` → `aRoad` (GLTFLoader hạ chữ thường tên thuộc tính tùy biến — test xác nhận bằng cách parse một GLB thật), bật `castShadow/receiveShadow`; vật liệu tên lạ để nguyên.
  - `main.js`: `xem.html?du-an=<id>&khoa=<khoa>&nen=ve-tinh|so-do`. Lấy `meta.json`, `mang-duong.json` từ `/3d/<duAn>/` (hoặc `/3d/k/<khoa>/<duAn>/`); dựng `Stage` (`src/scene/stage.js`) + `TilesRenderer` cho `tat-ca/tileset.json`; nghịch đảo `root.transform` để tile dùng chung hệ cục bộ của Stage; `createImagery(stage)` như trang sửa; `Traffic` từ `network`; nhận sự kiện `load-model` → `adoptMesh`; chọn nhà/công trình/lô đọc metadata từ tile hoặc lớp `lo` và hiện thẻ thông tin; nút chọn nền: `so-do` nạp thêm `mat-phang` và tắt ảnh vệ tinh; không gọi `/api/du-an/:id/canh`, không import `engine-model.js`.

- [ ] **Step 1: Test thất bại `tests/xem-adopt.test.mjs`** — (a) GLB dựng bằng `writeGlb` từ một mesh `nha` có `aInfo` → `GLTFLoader.parse` trong Node → `adoptMesh` → mesh có `geometry.getAttribute('aInfo')` với giá trị cũ, `material.name === 'nha'` và `material.onBeforeCompile` là hàm; (b) tên vật liệu lạ → không đổi; (c) `Traffic` dựng từ `JSON.parse(JSON.stringify(network))` có số cạnh (`edges.length`) bằng bản dựng trực tiếp.
- [ ] **Step 2–3: FAIL → cài `adopt.js`.** **Step 4: PASS.**
- [ ] **Step 5: Cài `main.js` + `xem.html`; chạy** `node build.mjs`, mở `xem.html?du-an=songkhoai` bằng server thật trên dữ liệu đã dựng ở task 8: không `pageerror`, không `console.error`; khung hình đầu hiện ra. (Đo và ghi lại: dữ liệu tải trước khung đầu, thời gian khung đầu — mục tiêu §7: ≤ 2 MB, ≤ 3 s.)
- [ ] **Step 6: Commit** `feat(xem): trang xem 3D Tiles (3DTilesRendererJS + Stage + imagery + xe chạy)`.

---

### Task 12: Dòng trạng thái ở trang sửa

**Files:**
- Modify: `src/saban/main.js`, `src/saban/api.js` (hàm `getTileStatus(duAn)` gọi `GET /3d/<duAn>/`), `saban.html` (một phần tử trạng thái)
- Test: `tests/api-client.test.mjs` (mở rộng)

**Interfaces:**
- Produces: `getTileStatus(duAn) → Promise<{ rev: number|null, ngayDung: string|null, dangDung: boolean, loi: string|null }>` — lỗi mạng/404 → `{ rev:null, … }` (không ném). Dòng chữ: "Bản xem công khai: đang cập nhật…" khi `dangDung`, "cập nhật lúc HH:MM" khi có `ngayDung`, "lỗi dựng — xem nhật ký" khi `loi`. Danh mục `/3d/<duAn>/` thêm hai trường `dangDung`, `loi` (đọc từ cờ do scheduler ghi trong `data/tiles/<duAn>/trang-thai.json`; scheduler ghi trước/sau mỗi lần `run`).

- [ ] **Step 1: Test thất bại** — `getTileStatus` với `fetch` giả: 200 đầy đủ; 404 → `rev:null`; mạng lỗi → không ném. Test scheduler (task 10) thêm: `run` ghi `trang-thai.json` `{ dangDung: true }` rồi `{ dangDung:false, loi }`.
- [ ] **Step 2–4: FAIL → cài → PASS.** Hiển thị cập nhật mỗi 15 s khi trang đang mở và sau mỗi lần lưu. **Step 5: Commit** `feat(saban): dòng trạng thái bản xem công khai`.

---

### Task 13: Đóng gói, triển khai, đo đạc nghiệm thu

**Files:**
- Modify: `build.mjs` (thêm bước `esbuild` bó `server/tiles/worker.mjs` → `dist/tiles-worker.mjs`, `platform:'node'`, `format:'esm'`, `external` các gói trong `dependencies`), `server/index.mjs` (resolve worker: `dist/tiles-worker.mjs` nếu có, không thì `server/tiles/worker.mjs`), `README.md` (mục "3D Tiles": lệnh, URL, khóa, deploy, cảnh báo instancing)
- Create: `tests/tiles-bundle.test.mjs`, `data/3d-quyen.json` mẫu trong `tests/fixtures/saban/` (không commit `data/` thật)

- [ ] **Step 1: Test thất bại** — sau `node build.mjs --out <tmp>`, có `<tmp>/tiles-worker.mjs`; chạy nó bằng `node` **từ thư mục không có `src/`** (sao `<tmp>` + `server/` + `node_modules` + fixture data sang thư mục khác) dựng thành công một dự án mẫu.
- [ ] **Step 2: Chạy FAIL → cài → PASS.**
- [ ] **Step 3: Kiểm Node 20** — VPS dùng Node 20: chạy test bó bằng Node 20 (dùng `npx node@20`) hoặc rà bằng tay các API Node ≥ 21 trong `server/tiles/*` (`fs.glob`, `Array.fromAsync`, `import.meta.dirname`…); ghi kết quả. Nếu cần Node 22, **dừng và báo người dùng** (ảnh hưởng deploy).
- [ ] **Step 4: Nghiệm thu bằng số thật (Sông Khoai, §7)** — ghi vào `docs/superpowers/specs/…-design.md` mục "Kết quả đo" hoặc README:
  - validator: 0 lỗi cho mọi lớp;
  - độ lệch ngang ≤ 1 m: lấy 4 góc `areaRing` + 4 lô trong `lo.json`, so `ECEF(root.transform · local)` với `geodeticToEcef(lon, lat, ellipsoidHeight)` độc lập;
  - độ cao chân tại `goc` = `geoidN + sanNen`;
  - thời gian dựng, RSS lớn nhất của tiến trình con (Review Focus 6), dung lượng từng lớp, dung lượng 3 phiên bản;
  - trang xem: dữ liệu tải trước khung đầu và thời gian khung đầu (task 11);
  - mở `/3d/songkhoai/tat-ca/tileset.json` trong CesiumJS (trang thử cục bộ nạp Cesium từ `node_modules` hoặc CDN) — chụp ảnh, xác nhận đúng vị trí trên ảnh vệ tinh và đúng hướng Bắc; nếu chưa làm được, ghi rõ **chưa kiểm bằng CesiumJS**.
  - Khóa: sai → 404, đúng → mở được qua `Cesium3DTileset.fromUrl` với đường dẫn có khóa.
- [ ] **Step 5: Deploy thử lên VPS** theo ghi chú `deploy-sabanso-tetdy` (không đụng app khác): gói thêm `dist/tiles-worker.mjs`, `data/du-an/songkhoai/khao-sat.json`, `data/3d-quyen.json`, env `SABAN_TILES=1`; `npm ci --omit=dev`; `pm2 restart saban-songkhoai`; kiểm `/3d/songkhoai/` từ ngoài. **Hỏi người dùng trước khi chạm VPS.**
- [ ] **Step 6: Commit** `feat(3d): đóng gói bộ dựng, tài liệu triển khai, số đo nghiệm thu`.

---

### Task 14: e2e so ảnh trang sửa và trang xem

**Files:**
- Create: `tests/e2e/xem.mjs`; Modify: `tests/e2e/run-all.mjs`

- [ ] **Step 1:** Kịch bản (theo khung `tests/e2e/saban.mjs`): dựng tile cho fixture `mau`, chạy server, mở `saban.html` và `xem.html` cùng góc nhìn (`lookDown`), cố định giờ, tắt xe, **cả hai kiểu nền** `ve-tinh` và `so-do`; so ảnh với ngưỡng đặt sau lần chạy đầu (ghi ngưỡng và lý do vào file). Chờ tile tải đủ (`tiles.loadProgress === 1` hoặc tương đương) trước khi chụp.
- [ ] **Step 2:** `node tests/e2e/xem.mjs` — Expected: không `pageerror`/`console.error`; hai ảnh trong ngưỡng. Khác biệt có chủ ý (tile mức thô ở xa) ghi rõ trong comment.
- [ ] **Step 3:** thêm vào `run-all.mjs`. **Step 4: Commit** `test(e2e): so ảnh trang sửa và trang xem`.

---

## Self-Review

- **Spec coverage:** §5.1 → T1; §5.2 bước 1–2 → T6, T7; bước 3 → T5, T6; bước 4 (meshopt, instancing) → T4; bước 5 (ECEF, độ cao) → T2, T3, T8; bước 6 (tên vật liệu, thuộc tính tùy biến) → T1, T4, T11; bước 7 (metadata) → T4, T6, T7; bước 8 (validator) → T8; bước 9 (`mang-duong.json`, `meta.json`) → T8; §5.3 → T6–T8; §5.4 → T10 (kích hoạt), T8 (nguyên tử); §5.5 → T9; §5.6 → T11; §5.7 → T12; §6 (Node 20, deploy gói, `data/`) → T13; §7 → T13, T14; §3 phản mục tiêu (lệch hình, nền che ảnh, dựng dở) → T1 step 6, `mat-phang` ở T6, T8.
- **Chưa có task riêng:** I3S/GeoVolumes/đồng bộ 3DCityDB/IFC (ngoài phạm vi đợt này, theo spec).
- **Kiểu nhất quán:** `Item`, `Chunk`, `FeatureTable`, `LayerInfo`, `Entry/Node`, `splitPlacements` được định nghĩa ở task sinh ra chúng và dùng đúng tên ở task sau.
- **Độ dài:** kế hoạch gồm chữ ký, tên test và giá trị spec cố định; không chép thân hàm.
