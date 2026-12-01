# Sa bàn KCN — Đợt 1: Nền (máy chủ, nhập dữ liệu, sa bàn lô) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Chạy `npm start` mở được `saban.html?du-an=songkhoai`: nền (ranh, đường, nước) + toàn bộ lô Sông Khoai tô màu theo loại đất, bấm lô xem bảng chỉ tiêu — dữ liệu đọc từ thư mục `data/` do công cụ nhập chép từ PostGIS, hệ chạy không cần hệ cũ.

**Architecture:** Tách lõi dựng cảnh từ `World` thành `Stage` (dùng chung cho luồng OSM cũ và sa bàn mới). `build.mjs` đóng 3 trang. Một tiến trình Node (`node:http`, không framework) phục vụ `dist/` + API JSON đọc từ `data/`. Công cụ dòng lệnh `scripts/saban/import.mjs` đọc PostGIS (chỉ đọc) → ghi `data/du-an/<id>/*.json`.

**Tech Stack:** Node ≥ 20 (máy đang có 24), three.js 0.186, esbuild 0.25, `pg` (chỉ cho công cụ nhập), `node:test`, Playwright 1.64 (đã có).

**Spec:** [docs/superpowers/specs/2026-12-01-saban-lo-glb-design.md](../specs/2026-12-01-saban-lo-glb-design.md) — đợt 1 ở mục 6.

## Global Constraints

- Luồng cũ `index.html` / `src/main.js` phải chạy như trước (cùng khu, cùng hình).
- Công cụ nhập **chỉ đọc** CSDL: mọi phiên đặt `SET default_transaction_read_only = on`. Không ghi gì vào `kcnsongkhoai`.
- Thông tin kết nối CSDL **chỉ** từ biến môi trường `PGURL`. Không có mật khẩu trong repo, test, cấu hình, log.
- `data/` nằm ngoài git (thêm vào `.gitignore`). Thư mục dữ liệu = `process.env.SABAN_DATA || 'data'`.
- Test đặt trong `tests/` (thư mục `test/` và `tools/` đang bị `.gitignore`). `npm test` = `node --test "tests/**/*.test.mjs"`.
- Mã định danh dự án hợp lệ: `/^[a-z0-9][a-z0-9-]{0,63}$/`.
- Toạ độ lưu WGS84 (GeoJSON). Trình duyệt đổi sang mét bằng `makeProjection(goc.lat, goc.lon)` (`src/geo.js`).
- Không gắn số đoán như số thật: diện tích hiển thị là diện tích tính từ hình; cột `dientich` gốc không dùng.
- Chữ giao diện tiếng Việt, theo phong cách `src/styles.css`.

## Review Focus

1. **Lô hình lạ** (MultiPolygon, có lỗ, tự cắt đã qua `ST_MakeValid` thành GeometryCollection): diện tích đúng (trừ lỗ), vẫn dựng và bấm được — test ở Task 4 (`area: multipolygon có lỗ`) và Task 6 (lô MultiPolygon trong dữ liệu mẫu).
2. **Đường dẫn API độc hại** (`/api/du-an/..%2F..%2Fetc/canh`, `/files/mo-hinh/../thu-vien.json`): trả 400/404, không đọc file ngoài `data/`/`dist/` — test ở Task 5.
3. **Dữ liệu dự án hỏng/thiếu** (`lo.json` không phải JSON, thiếu `nen.json`): API trả 500 có thông báo rõ tên file, máy chủ không chết, các dự án khác vẫn đọc được — test ở Task 5.
4. **Nhập lại vào dự án đã có:** không ghi đè khi thiếu `--ghi-de`; có `--ghi-de` thì sao lưu thư mục cũ trước — test ở Task 4.
5. **Mã lô trùng hoặc thiếu** (hai đa giác cùng `kyhieu`, 107 đa giác không mã): `id` luôn duy nhất, mã tự sinh ổn định giữa hai lần nhập cùng dữ liệu — test ở Task 4.

---

## File Structure

```
build.mjs                     MODIFY: nhiều trang; export bundlePage(name, {dev})
saban.html, chitiet.html      CREATE: khung HTML (theo mẫu index.html: <!--STYLES--> <!--SCRIPT-->)
src/scene/stage.js            CREATE: lớp Stage (renderer, camera, controls, ánh sáng, trời, mưa, bay, vòng lặp, raycast)
src/scene/world.js            MODIFY: class World extends Stage
src/saban/main.js             CREATE: khởi động trang sa bàn
src/saban/api.js              CREATE: fetch API
src/saban/lots.js             CREATE: hàm thuần về lô (diện tích ha, lọc, tìm lô tại điểm)
src/saban/scene.js            CREATE: dựng nền + lô vào Stage
src/saban/panel.js            CREATE: bảng danh sách lô + thẻ chi tiết lô
src/saban/saban.css           CREATE
src/chitiet/main.js           CREATE: trang giữ chỗ ("đợt 3")
server/index.mjs              CREATE: http, định tuyến, tĩnh, chế độ --dev
server/store.mjs              CREATE: đọc/ghi JSON nguyên tử, danh sách dự án, gói cảnh
scripts/saban/lib.mjs         CREATE: hàm thuần chuyển lớp → dự án
scripts/saban/import.mjs      CREATE: CLI (PostGIS hoặc thư mục GeoJSON/SHP)
scripts/saban/songkhoai.json  CREATE: cấu hình bảng/cột/màu cho Sông Khoai
tests/build.test.mjs, tests/store.test.mjs, tests/import.test.mjs, tests/server.test.mjs, tests/lots.test.mjs
tests/e2e/osm-smoke.mjs, tests/e2e/saban.mjs
tests/fixtures/saban/du-an/mau/*.json   dữ liệu mẫu nhỏ (commit)
package.json, .gitignore, README.md     MODIFY
```

---

### Task 1: Build nhiều trang + khung trang

**Files:**
- Modify: `build.mjs`, `package.json`, `.gitignore`
- Create: `saban.html`, `chitiet.html`, `src/saban/main.js` (tạm: in "Sa bàn" vào body), `src/chitiet/main.js` (tạm: "Xem chi tiết — đợt 3")
- Test: `tests/build.test.mjs`

**Interfaces:**
- Produces: `export const PAGES = { index: 'src/main.js', saban: 'src/saban/main.js', chitiet: 'src/chitiet/main.js' }`; `export async function bundlePage(name: keyof PAGES, { dev = false } = {}): Promise<string>` (HTML hoàn chỉnh, JS+CSS nhúng). Chạy trực tiếp `node build.mjs` → ghi `dist/<name>.html` cho cả 3; `--serve` giữ nguyên hành vi cũ (cổng 5173, phục vụ `/` = index, thêm `/saban.html`, `/chitiet.html`). Phần chạy CLI bọc trong `if (import.meta.url === pathToFileURL(process.argv[1]).href)` để import được từ máy chủ.

- [ ] **Step 1: Viết test** `tests/build.test.mjs`: `bundlePage('saban')` trả chuỗi chứa `<script>` và không còn `<!--SCRIPT-->`; `bundlePage('khong-co')` reject; sau `execFileSync('node', ['build.mjs'])` tồn tại `dist/index.html`, `dist/saban.html`, `dist/chitiet.html`.
- [ ] **Step 2:** `node --test tests/build.test.mjs` → FAIL (`bundlePage` không tồn tại).
- [ ] **Step 3:** Sửa `build.mjs` như Interfaces; tạo 2 HTML + 2 entry tạm. `package.json`: `"test": "node --test \"tests/**/*.test.mjs\""`, `"start": "node build.mjs && node server/index.mjs"` (máy chủ có ở Task 5), `"saban:dev": "node server/index.mjs --dev"`. `.gitignore` thêm `data/`.
- [ ] **Step 4:** `npm test` → PASS. `npm run dev` mở `http://localhost:5173` vẫn ra app cũ.
- [ ] **Step 5:** Commit `build: đóng 3 trang index/saban/chitiet`.

### Task 2: Tách `Stage` khỏi `World` (refactor, giữ hành vi)

**Files:**
- Create: `src/scene/stage.js`, `tests/e2e/osm-smoke.mjs`
- Modify: `src/scene/world.js`

**Interfaces:**
- Produces `export class Stage` trong `src/scene/stage.js`:
  - `constructor(host: HTMLElement, { onFrame } = {})` — renderer, scene (env + fog), `persp`/`ortho`/`camera`, `controls` (MapControls, cấu hình như hiện tại), `hemi`/`sun`/`moon`, `model: THREE.Group`, `basemap`, `radius = 400`, `weather`, mưa, ResizeObserver, `setAnimationLoop`.
  - `setBounds(R: number)` — gom đúng các dòng hiện ở `setModel`: `radius`, `persp.far`, `ortho.near/far`, khung bóng đổ + `mapSize`, `controls.maxDistance`, `_rainBox(R)`.
  - `setTime(t) → { altitudeDeg, bearing, night }` (phần nắng/trời/sương, không giao thông), `setWeather`, `setStyle`, `flyTo`, `resetView`, `zoom`, `rotate`, `faceNorth`, `heading`, `resize`, `exportPNG`.
  - `tick(dt)` — rỗng ở Stage; `frame()` gọi theo thứ tự: uTime, fly, `controls.update`, mưa, `this.tick(dt)`, render, `onFrame(dt)`.
  - `raycast(clientX, clientY, objects: Object3D[]) → Intersection | null`; `groundAt(clientX, clientY) → { x, y } | null` (giao mặt phẳng y=0, trả x Đông, y Bắc).
- `World extends Stage`: giữ nguyên mọi API công khai hiện có (`setModel`, `setLamps`, `buildAllChunks`, `setTrafficOverlay`, `setUnderground`, `showTip`, `exportGLB`, `onChunks`, `onGroundPick`, `labelsEl`, `tipEl`…). `setTime` = `super.setTime(t)` + phần giao thông; `tick(dt)` = traffic, `_pump`, LOD, `_updateLabels`; picking dùng `raycast`/`groundAt`.

- [ ] **Step 1:** Viết `tests/e2e/osm-smoke.mjs` (Playwright, chạy bằng `node`): `npm run build` trước; mở `dist/index.html` qua `file://` hoặc `npm run dev`; chờ `window.tinymap.world.chunks?.length > 0` (tối đa 120 s); ghi `tests/out/osm-<nhãn>.png` (nhãn từ `process.argv[2]`); thoát mã ≠ 0 nếu có `pageerror` hoặc lỗi console. (`tests/out/` thêm vào `.gitignore`.)
- [ ] **Step 2:** Trên mã hiện tại: `node tests/e2e/osm-smoke.mjs truoc` → chạy qua, có `tests/out/osm-truoc.png`.
- [ ] **Step 3:** Tạo `stage.js`, chuyển phần chung khỏi `world.js` theo Interfaces (di chuyển mã, không viết lại logic).
- [ ] **Step 4:** `node tests/e2e/osm-smoke.mjs sau` → chạy qua, không lỗi console. Mở hai ảnh `osm-truoc.png` / `osm-sau.png` đặt cạnh nhau: cùng khu, cùng góc nhìn, cùng nhà/cây/đường (khác biệt chỉ do ảnh nền tải mạng). Thử tay: bấm nhà ra tooltip, bật mưa, đổi kiểu isometric, chế độ ngầm.
- [ ] **Step 5:** Commit `refactor(scene): tách Stage khỏi World`.

### Task 3: `store.mjs` — đọc/ghi dữ liệu trên đĩa

**Files:**
- Create: `server/store.mjs`, `tests/store.test.mjs`, `tests/fixtures/saban/du-an/mau/{du-an,nen,lo-goc,lo}.json`

**Interfaces:**
- `export function createStore(root: string)` trả:
  - `listProjects(): Promise<{ id, ten }[]>` — mọi thư mục con hợp lệ của `du-an/` có `du-an.json`; thư mục hỏng bị bỏ qua (không ném).
  - `readCanh(id): Promise<{ duAn, nen, lo: Lot[], congTrinh: Placement[], thuVien: Asset[] }>` — `lo` lấy từ `lo.json.lo`; thiếu `cong-trinh.json` → `[]`; thiếu `mo-hinh/thu-vien.json` → `[]`.
  - `readLoGoc(id): Promise<Lot[]>`
  - `writeJson(relPath: string, value): Promise<void>` — ghi nguyên tử: `<file>.tmp-<pid>-<n>` rồi `rename`; các lần ghi cùng file nối tiếp nhau (hàng đợi theo đường dẫn).
- Lỗi: `id` sai mẫu → `StoreError { code: 'BAD_ID' }`; dự án không có → `{ code: 'NOT_FOUND' }`; JSON hỏng/thiếu file bắt buộc → `{ code: 'CORRUPT', file: '<tên file>' }`.
- Fixture `mau`: ranh 1 đa giác; 3 lô — `CN-01` (Polygon, `phanLop: 'DAT_SX_Congnghiep_HT'`), `CN-02` (MultiPolygon 2 phần), `CXCD-001` (Polygon có 1 lỗ, cây xanh); 1 tim đường có `logioi: 24`; 1 mặt nước. Toạ độ quanh `[106.81, 20.975]`, kích thước vài trăm mét. Định dạng theo spec mục 5.4.

- [ ] **Step 1:** Test: `listProjects` trên fixture → `[{ id: 'mau', ten: … }]`; `readCanh('mau')` → `lo.length === 3`, `congTrinh` và `thuVien` là `[]`; `readCanh('../x')` → `BAD_ID`; `readCanh('khong-co')` → `NOT_FOUND`; chép fixture sang thư mục tạm, ghi rác vào `lo.json` → `CORRUPT` với `file === 'lo.json'` và `listProjects` vẫn chạy; 20 lần `writeJson` song song cùng file → file cuối là JSON hợp lệ của một trong các giá trị, không còn file `.tmp-*`.
- [ ] **Step 2:** `node --test tests/store.test.mjs` → FAIL.
- [ ] **Step 3:** Cài đặt.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(server): store đọc/ghi dữ liệu dự án`.

### Task 4: Công cụ nhập lớp quy hoạch

**Files:**
- Create: `scripts/saban/lib.mjs`, `scripts/saban/import.mjs`, `scripts/saban/songkhoai.json`, `tests/import.test.mjs`
- Modify: `package.json` (devDependency `pg`)

**Interfaces:**
- Consumes: `createStore(root).writeJson` (Task 3) để ghi từng file nguyên tử.
- `scripts/saban/lib.mjs`:
  - `polygonAreaM2(geom: Polygon|MultiPolygon): number` — tổng các phần, trừ lỗ (dùng `lonLatRingAreaM2` từ `src/geo.js`).
  - `toLots(features: Feature[], cfg.lo) → Lot[]` — `id = 'lo-' + gid`; `ma` = `kyhieu` đã trim, rỗng → `<tienTo[phanlop] ?? 'LO'>-<số 3 chữ số>` đánh theo thứ tự `gid` tăng dần trong từng tiền tố; `chiTieu = { dienTichM2: polygonAreaM2(geom), matDo: số|null, tangCao: chuỗi|null, hsSdd: số|null, loaiDat: chucnang, phanLop: phanlop }`; `nguon: 'nhap'`, `tu: []`, `nguonBang`, `nguonGid`. GeometryCollection → giữ phần đa giác; không còn đa giác → bỏ, ghi cảnh báo.
  - `assignRoadWidths(centerlines: Feature[], labels: Feature[], maxDistM = 80) → Feature[]` — nhãn có `phanloai === 'thongso'`, số đọc từ `tendoituon`/`ghichu` dạng `"45 m"`; điểm nhãn = trung điểm đường nhãn; mỗi nhãn gán cho tim đường gần nhất trong `maxDistM`; tim đường nhận `properties.logioi` = lớn nhất trong các nhãn gán cho nó; không có → không đặt (builder dùng mặc định).
  - `buildProject({ id, ten, layers: { lo, ranh, timDuong, matCat, nuoc, longDuong }, cfg, now }) → { 'du-an.json', 'nen.json', 'lo-goc.json', 'lo.json' }` (giá trị là object). `goc` = tâm bbox của ranh; `lo.json = { rev: 1, lo }`; `du-an.json.nguon = { loai, bang: cfg.bang, ngayNhap: now }`; `crs: null`; `mauLoaiDat`, `loXayDung` chép từ cfg.
- `scripts/saban/songkhoai.json`: `{ ten, bang: { lo, ranh, timDuong, matCat, nuoc, longDuong } (tên bảng ở spec 5.3), cot: { gid, ma: 'kyhieu', loaiDat: 'chucnang', phanLop: 'phanlop', matDo: 'matdoxd', tangCao: 'tangcao', hsSdd: 'hesosdd' }, tienTo: { DAT_Cayxanhchuyendung_HT: 'CXCD', … }, mauLoaiDat: { <phanlop>: '#rrggbb' }, loXayDung: ['DAT_SX_Congnghiep_HT', 'DAT_Dichvu_HT', 'DAT_HTKT_Hatangkhac_HT'] }`. `mauLoaiDat`: chạy một lần `SELECT code, name, color_hex FROM cms.land_type` (chỉ đọc), khớp theo tên loại đất với `phanloai` của bảng lô, chép tay vào file; loại không khớp dùng `#cfcfcf`.
- `import.mjs` CLI: `node scripts/saban/import.mjs --du-an <id> --cau-hinh <file> [--shp <thư mục>] [--ghi-de]`. Không `--shp` → đọc `PGURL` (thiếu thì báo lỗi, thoát 1). Truy vấn mỗi bảng: `SELECT <cột>, ST_AsGeoJSON(ST_CollectionExtract(ST_MakeValid(geom), <2|3>)) AS g FROM geogis.<bảng>` (3 cho vùng, 2 cho đường; ranh/lô/nước là vùng). `--shp`: đọc `<vai trò>.geojson` hoặc `<vai trò>.zip` (shpjs) trong thư mục. Dự án đã có mà không `--ghi-de` → báo, thoát 1, không ghi gì. Có `--ghi-de` → đổi tên thư mục cũ thành `<id>.bak-<YYYYMMDD-HHmmss>` rồi ghi mới. In tóm tắt: số lô (có mã / tự sinh mã), số đường có bề rộng, số mặt nước.

- [ ] **Step 1:** Test `tests/import.test.mjs` (dùng feature dựng tay, không cần CSDL):
  - `area: hình vuông 100×100 m ≈ 10 000 m² (±1%)`; `area: multipolygon có lỗ` = tổng hai phần trừ lỗ (±1%).
  - `toLots`: hai feature cùng `kyhieu: 'CN-01'` → 2 `id` khác nhau, cùng `ma`; 3 feature không mã, `phanlop` cây xanh chuyên dụng, gid 9, 3, 5 → mã `CXCD-001` (gid 3), `CXCD-002` (gid 5), `CXCD-003` (gid 9); gọi lại lần hai cho cùng kết quả; `matdoxd: '70'` → `matDo: 70`; cột `dientich` bị bỏ qua.
  - `assignRoadWidths`: nhãn "45 m" cách tim đường A 20 m, cách B 200 m → A có `logioi: 45`, B không có; nhãn "9 m" và "12 m" cùng gán A → 12.
  - CLI: dựng thư mục `--shp` tạm từ fixture; chạy hai lần không `--ghi-de` → lần hai thoát mã 1, nội dung thư mục dự án không đổi; chạy với `--ghi-de` → có thư mục `*.bak-*`.
- [ ] **Step 2:** `node --test tests/import.test.mjs` → FAIL.
- [ ] **Step 3:** `npm i -D pg`; cài đặt `lib.mjs`, `import.mjs`, `songkhoai.json`.
- [ ] **Step 4:** → PASS. Chạy thật: `PGURL=… node scripts/saban/import.mjs --du-an songkhoai --cau-hinh scripts/saban/songkhoai.json` (người dùng cung cấp `PGURL`) → tóm tắt in ra khoảng 293 lô, có `data/du-an/songkhoai/`.
- [ ] **Step 5:** Commit `feat(saban): công cụ nhập lớp quy hoạch từ PostGIS/SHP` (không commit `data/`).

### Task 5: Máy chủ HTTP

**Files:**
- Create: `server/index.mjs`, `tests/server.test.mjs`

**Interfaces:**
- Consumes: `createStore` (Task 3), `bundlePage`/`PAGES` (Task 1).
- `export function createServer({ dataRoot, distRoot, dev = false }) → http.Server`. Chạy trực tiếp: cổng `process.env.PORT || 8080`, in địa chỉ.
- Định tuyến:
  - `GET /` → 302 `/saban.html`; `GET /index.html`, `/saban.html`, `/chitiet.html` → file trong `distRoot` (dev: `bundlePage(name, { dev: true })` mỗi lần, `Cache-Control: no-store`).
  - `GET /api/du-an` → `listProjects()`.
  - `GET /api/du-an/:id/canh` → `readCanh(id)`; `GET /api/du-an/:id/lo-goc` → `readLoGoc(id)`.
  - `GET /files/mo-hinh/:ten` — `ten` phải khớp `/^[0-9a-f]{64}\.(glb|png)$/`, phục vụ từ `<dataRoot>/mo-hinh/`, `Cache-Control: public, max-age=31536000, immutable`, đúng `Content-Type` (`model/gltf-binary`, `image/png`).
  - Lỗi trả JSON `{ loi: '<thông báo tiếng Việt>' }`: `BAD_ID` → 400, `NOT_FOUND`/đường dẫn không có → 404, `CORRUPT` → 500 với thông báo nêu tên file. Mọi lỗi bắt trong handler, máy chủ không dừng.
  - API trả `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store`; gzip khi client nhận `gzip` (gói cảnh vài MB).

- [ ] **Step 1:** Test (`createServer` trên cổng 0, `dataRoot` = bản chép fixture, `distRoot` = thư mục tạm có 3 file html giả):
  - `/api/du-an` → 200, có `mau`; `/api/du-an/mau/canh` → 200, `lo.length === 3`.
  - `/api/du-an/..%2F..%2Fetc/canh` → 400; `/api/du-an/khong-co/canh` → 404; `/files/mo-hinh/../thu-vien.json` → 404; `/files/mo-hinh/abc.glb` → 404.
  - Ghi rác vào `lo.json` → `/canh` 500, body chứa `lo.json`; ngay sau đó `/api/du-an` vẫn 200.
  - Đặt `<64 hex>.glb` vào `mo-hinh/` → 200, header `immutable`, `Content-Type: model/gltf-binary`.
  - `/` → 302 tới `/saban.html`.
- [ ] **Step 2:** `node --test tests/server.test.mjs` → FAIL.
- [ ] **Step 3:** Cài đặt.
- [ ] **Step 4:** → PASS. `npm start` → mở `http://localhost:8080/api/du-an/songkhoai/canh` ra JSON.
- [ ] **Step 5:** Commit `feat(server): máy chủ tĩnh + API đọc dự án`.

### Task 6: Trang sa bàn — nền, lô, bảng lô

**Files:**
- Create: `src/saban/{api,lots,scene,panel}.js`, `src/saban/saban.css`, `tests/lots.test.mjs`, `tests/e2e/saban.mjs`
- Modify: `src/saban/main.js`, `saban.html`

**Interfaces:**
- Consumes: `Stage` (Task 2); `/api/du-an/:id/canh` (Task 5); từ mã cũ: `makeProjection`, `pointInPolygon` (`src/geo.js`), `makeMask`, `roadMaterial`, `waterMaterial` (`src/scene/materials.js`), `buildGround`, `buildRoads`, `buildWater` (`src/scene/builders.js`), `roadsFromLines` (`src/landuse.js`, đọc `properties.logioi`).
- `src/saban/api.js`: `getCanh(id): Promise<Canh>` — lỗi HTTP → ném `Error(body.loi)`.
- `src/saban/lots.js` (thuần, không THREE):
  - `lotToLocal(lot, proj) → { id, rings: number[][][][] /* các phần, mỗi phần là mảng vòng [x,y] */ }`
  - `lotAt(x, y, localLots) → lotId | null` (điểm trong phần nào, không trong lỗ)
  - `filterLots(lots, { chiXayDung: boolean, tim: string, loXayDung: string[] }) → Lot[]` — `tim` khớp không phân biệt hoa thường, bỏ dấu tiếng Việt, theo `ma`; sắp theo `ma` (so sánh `localeCompare('vi', { numeric: true })`).
  - `fmtHa(m2) → string` — `'1,82 ha'` (vi-VN, 2 chữ số thập phân).
- `src/saban/scene.js`: `buildSaban(stage, canh) → { proj, localLots, lotMeshes: Map<lotId, { mesh, start, count }> /* mọi lô chung một lưới; start/count = dải đỉnh của lô */, highlight(lotId|null) }` — vành ranh → `makeMask`, `buildGround`; tim đường → `roadsFromLines` → `buildRoads(roads, [], ranh, junctions)`; mặt nước → `buildWater`; mỗi lô: `ShapeGeometry` phẳng ở y = 0.06, màu `duAn.mauLoaiDat[phanLop] ?? '#cfcfcf'`, viền `LineSegments`; nhãn mã lô HTML cho lô xây dựng, ẩn khi camera xa (ngưỡng tuỳ người làm); `stage.setBounds(R)` với R = bán kính ranh; `resetView()`.
- `src/saban/panel.js`: `mountPanel(el, { lots, loXayDung, onPick(lotId) }) → { select(lotId) }` — danh sách có ô tìm + công tắc "Chỉ lô xây dựng" (mặc định bật); thẻ chi tiết: mã, loại đất, diện tích (`fmtHa`, chú thích "tính từ hình"), mật độ, tầng cao, hệ số SDĐ (thiếu → "—"), số công trình = 0 (đợt 2).
- `src/saban/main.js`: đọc `?du-an=` (thiếu → lấy dự án đầu của `/api/du-an`); lỗi tải → khung báo lỗi giữa màn hình; bấm cảnh: `stage.groundAt` → `lotAt` → chọn lô (sáng viền + mở thẻ + đánh dấu trong danh sách); chọn trong danh sách → `stage.flyTo` tới tâm lô. `window.saban = { stage, canh, select }`, `window.saban.ready = true` khi dựng xong.

- [ ] **Step 1:** Test `tests/lots.test.mjs`: `lotAt` trúng phần thứ hai của MultiPolygon; điểm trong lỗ → `null`; `filterLots` bật `chiXayDung` bỏ lô cây xanh; `tim: 'cn-0'` khớp `CN-01`, `CN-02`; `tim: 'cây'` không lỗi khi có dấu; sắp `CN-2` trước `CN-10`; `fmtHa(18200) === '1,82 ha'`.
- [ ] **Step 2:** `node --test tests/lots.test.mjs` → FAIL.
- [ ] **Step 3:** Cài đặt `lots.js` → test PASS; rồi `api.js`, `scene.js`, `panel.js`, `main.js`, CSS.
- [ ] **Step 4:** Viết `tests/e2e/saban.mjs`: khởi `createServer` với fixture `mau` trên cổng 0, build trước; mở `/saban.html?du-an=mau`; chờ `window.saban.ready`; kiểm danh sách hiện 2 lô (CN) và 3 khi tắt "Chỉ lô xây dựng"; chiếu tâm phần thứ hai của `CN-02` ra màn hình, bấm → thẻ hiện `CN-02`; mở `?du-an=khong-co` → hiện khung báo lỗi; không có `pageerror`. Ghi ảnh `tests/out/saban-mau.png`. Chạy `node tests/e2e/saban.mjs` → thoát 0.
- [ ] **Step 5:** Chạy thật với dữ liệu Sông Khoai: `npm start`, mở `http://localhost:8080/saban.html?du-an=songkhoai` → thấy toàn KCN, ~293 lô tô màu, đường, nước; bấm vài lô CN đối chiếu mã/mật độ với CSDL. Đo FPS (DevTools) khi xoay toàn cảnh, ghi số vào mô tả commit.
- [ ] **Step 6:** Commit `feat(saban): trang sa bàn hiện nền, lô, bảng lô`.

### Task 7: README + kiểm tổng

**Files:**
- Modify: `README.md`

- [ ] **Step 1:** Thêm mục "Sa bàn KCN (hệ riêng)": cách nhập (`PGURL=… node scripts/saban/import.mjs …`, cảnh báo dùng tài khoản chỉ đọc), `npm start`, `npm run saban:dev`, cổng `PORT`, thư mục `SABAN_DATA`, sao lưu = chép `data/`, nhắc trang phải mở qua máy chủ (không mở `dist/*.html` bằng `file://`). Sửa dòng `npm test` theo thư mục `tests/`.
- [ ] **Step 2:** `npm test` → mọi test PASS; `node tests/e2e/osm-smoke.mjs cuoi` và `node tests/e2e/saban.mjs` → thoát 0.
- [ ] **Step 3:** Commit `docs: hướng dẫn chạy sa bàn KCN`.
