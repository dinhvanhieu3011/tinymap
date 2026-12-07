# Máy chủ 3D Tiles cho sa bàn (đợt 1: bộ dựng tile + công bố URL)

Ngày: 2026-12-07 · Nhánh: `feat/kcn-twin` · Tài liệu nền: `docs/kien-truc/phuc-vu-ban-do-2d-3d.docx` (mục 7–8)

## 1. Mục đích

Trang sa bàn hiện tải cả gói `/api/du-an/:id/canh`, dựng toàn bộ hình 3D trên CPU trình duyệt (`engine-model.js` → `World.setModel`)
và tải mọi GLB công trình trước khi xem được. Khu càng lớn càng chậm, và không hệ thống nào khác dùng lại được hình đã dựng.

Mục tiêu dài hạn: một **máy chủ dữ liệu 3D dùng chung, vai trò như GeoServer ở 2D**. Mỗi lớp 3D có một URL; ai có quyền dán URL đó
vào CesiumJS, ArcGIS, QGIS, deck.gl hoặc trang sa bàn là lớp hiện đúng chỗ trên Trái Đất.

Toàn bộ việc được chia thành ba đợt, làm lần lượt:

1. **Bộ dựng tile + công bố URL** ← tài liệu này.
2. Nhận mô hình: upload IFC/GLB → GLB → 3 mức LOD (khối hộp, giản lược, đầy đủ).
3. Nơi quản lý: trang quản trị dự án/lớp/khóa, bấm dựng lại, tùy chọn GeoServer GeoVolumes.

## 2. Bối cảnh đã chốt với người dùng

- **Cán bộ** là người sửa dữ liệu (upload mô hình, dời công trình).
- **Hai chế độ:**
  - *Chế độ sửa* (trang `saban.html` hiện tại): giữ nguyên cách tải và dựng như bây giờ, thấy thay đổi ngay.
  - *Chế độ xem*: chỉ đọc 3D Tiles. Chấp nhận trễ vài phút sau khi cán bộ lưu. Không bao giờ thấy bản dựng dở.
- **Cách dựng tile: phương án B** — tách phần dựng hình của engine ra chạy được trong Node, dùng chung một code với trình duyệt.
  Loại: chạy Chromium ẩn trên VPS (A, dễ hỏng trên máy dùng chung); chỉ tile hóa GLB (C, không bỏ được bước dựng ở client).
- **Công bố URL: phương án A** — server Node hiện có (`server/index.mjs`, cổng 8090) phát luôn `/3d/...`. nginx trên VPS đã chuyển
  mọi GET về Node nên không phải sửa nginx. Loại: nginx phát file (B, để dành khi tải tăng — chỉ đổi đoạn trả file, URL giữ nguyên);
  GeoServer GeoVolumes (C, để đợt 3).
- **Chuẩn:** 3D Tiles 1.1, nội dung GLB. Đợt này **chưa** đồng bộ 3DCityDB / xuất CityJSON (người dùng: "chưa cần ngay").
- **Độ cao: theo độ cao thật** (người dùng chọn A). Tile đặt ở mực nước biển + cao độ san nền, để khớp khi hệ ngoài bật địa hình
  (Cesium World Terrain, ArcGIS World Elevation, Google 3D Tiles). Chấp nhận lệch vài chục mét theo chiều đứng khi mở trên quả cầu
  trống (ellipsoid). Chi tiết ở 5.2 bước 5.

## 3. Mục tiêu, không làm, phản mục tiêu

**Mục tiêu**
- Dựng các lớp 3D Tiles cho một dự án từ dữ liệu sa bàn hiện có, tự chạy lại sau mỗi lần cán bộ lưu.
- Công bố URL ổn định theo lớp, có phiên bản, có danh mục, có khóa cho lớp hạn chế.
- Tile mở đúng chỗ trong CesiumJS (và các viewer 3D Tiles chuẩn) mà không cần code của sa bàn.
- Một trang xem (`xem.html`) chỉ đọc tile, giữ ánh sáng theo giờ, nền ảnh vệ tinh, xe chạy, sóng nước, đèn đêm.

**Không làm trong đợt này**
- Upload IFC; sinh mức LOD giản lược cho từng mẫu GLB (đợt 2). Đợt này dùng: khối hộp từ `bbox` cho mức xa, GLB đầy đủ cho mức gần.
- Trang quản trị, cấp khóa qua giao diện (đợt 3). Khóa cấu hình bằng file.
- 3DCityDB, CityJSON, I3S, GeoServer GeoVolumes.
- Dựng lại riêng từng ô bị đổi (dựng lại cả dự án là đủ ở quy mô hiện tại).
- Thay đổi chế độ sửa, ngoài một dòng trạng thái bản xem công khai.

**Phản mục tiêu** (chạy được nhưng vẫn là thất bại)
- Tile hiện sai vị trí, sai hướng hoặc sai cao độ trong CesiumJS.
- Người xem thấy tile dựng dở, hoặc trộn file của hai phiên bản.
- Việc dựng tile làm API của chế độ sửa chậm hoặc treo (gltf-transform phần lớn chạy đồng bộ — xem ghi chú trong `server/models.mjs`).
- Chế độ xem và chế độ sửa trông khác nhau rõ rệt ở cùng một chỗ (lệch hình do hai code dựng khác nhau).
- Hệ ngoài thấy đường, nước tràn ra ngoài vùng dựng (hiện nay được che bằng shader `uMask` theo `areaRing`, hệ ngoài không có
  shader này).
- Khối nền sáng hoặc mảng phẳng che mất ảnh vệ tinh/địa hình của hệ ngoài.

## 4. Hiện trạng liên quan (đã đọc code)

| Phần | Ở đâu | Ghi chú cho bộ dựng |
|---|---|---|
| Gói cảnh | `server/store.mjs` `readCanh` → `{ duAn, nen, lo, congTrinh, thuVien, revCongTrinh, revThuVien }` | Đầu vào chính |
| Công trình khảo sát | `src/assets/songkhoai.json` → `congtrinh`, chọn bởi `surveyedFor` (`src/saban/main.js:448`) | Bộ dựng phải đọc cùng file, cùng quy tắc |
| Mô hình engine | `buildEngineModel` (`src/saban/engine-model.js`) — thuần, đã chạy trong `node:test` | Dùng lại nguyên |
| Lắp hình | `World.setModel` + `_prepareChunks/_buildChunk` (`src/scene/world.js:43-190`) | Phải tách phần lắp hình khỏi `World` (Stage, camera, DOM) |
| Hàm dựng | `src/scene/builders.js` — dùng THREE (BufferGeometry), **không dùng DOM** | Chạy được trong Node với `three` |
| Vật liệu | `src/scene/materials.js`: `patch()` vá shader; `makeMask` vẽ canvas (DOM) | Mặt nạ cắt khu phải thay bằng cắt hình học lúc dựng |
| Ô và LOD có sẵn | `_prepareChunks`: ô 300–700 m; `userData.near` = chi tiết chỉ hiện khi gần | Làm nền cho cây tile |
| Chỗ đặt GLB | `src/saban/placement.js` (ma trận dòng 9), `transform.js`, `glb-util.js groundOffset` | Bộ dựng phải tái tạo **đúng** ma trận này |
| GLB đã tối ưu | `server/models.mjs`: meshopt, tên theo SHA-256, `data/mo-hinh/<sha>.glb` | Dùng trực tiếp làm mức đầy đủ |
| Phép chiếu | `src/saban/proj.js` `makeEllipsoidProjection(goc)` — mặt phẳng tiếp tuyến quanh `duAn.goc` | Cơ sở để chuyển sang ECEF |
| Ghi dữ liệu | `store.updateDoc` ở `routes-ct.mjs`, `routes-models.mjs` | Điểm móc để kích hoạt dựng lại |
| Xe chạy | `src/scene/traffic.js` `Traffic(network, areaRing, seed, profile)` | Lớp động ở trang xem, cần mạng đường |
| Kiểu nền | `src/saban/scene.js:228-253` `setNen`: `ve-tinh` (mặc định) ẩn khối "Nền" và mọi "Mảng xanh" (cỏ, sân, bãi đỗ, vỉa hè, dải phân cách — `engine-model.js` gộp `plan.paved`, `net.paved` vào `osm.greens`); `so-do` hiện chúng và thêm đường nội bộ khảo sát (`buildSurveyedLotRoads`) | Quyết định chia lớp ở 5.3 |
| Vùng cắt | `uMask` cắt theo `areaRing` = bao lồi(ranh + mọi lô) nới 80 m (`engine-model.js:187`, `world.js:46`) — **không** theo `nen.ranh` | Bộ dựng cắt theo đúng `areaRing` |
| Ghi dữ liệu ngoài server | `lo.json`, `nen.json`, `du-an.json` chỉ do script (`scripts/saban/osm-duong.mjs`, `lib.mjs`…) sửa thẳng file, không qua `store.updateDoc` | Kích hoạt ở 5.4 phải bắt cả trường hợp này |
| Đóng gói deploy | Chỉ gửi `dist/`, `server/`, `package.json`, `data/` lên VPS — không có `src/` | Bộ dựng phải đóng gói (5.2) |

## 5. Thiết kế

### 5.1. Tách phần lắp hình (dùng chung trình duyệt và Node)

Tạo một module thuần (không Stage, không camera, không DOM) nhận đầu ra của `buildEngineModel` và trả các nhóm hình theo ô:
nền, mảng xanh, nước, đường (+ cầu, trụ), tường rào, nhà (khối + chi tiết + bồn), cây, đèn, pin mặt trời, xe đỗ. `World.setModel`
gọi module này thay cho code đang nằm trong nó, để chế độ sửa và bộ dựng tile **dùng chung một code** (chống lệch hình).

- `makeMask` (canvas) vẫn dùng cho chế độ sửa. Bộ dựng tile **cắt hình học theo `areaRing`** lúc dựng — đúng vùng mà `uMask`
  đang cắt, để hai chế độ giống nhau (thư viện `polygon-clipping` đã có trong dependencies). Cắt theo ranh chính thức `nen.ranh`
  là việc sau, nếu cần thì đổi cả hai chế độ cùng lúc.
- Đường nội bộ khảo sát (`buildSurveyedLotRoads`, hiện ở `scene.js`) cũng đưa vào module chung vì thuộc lớp `mat-phang` (5.3).
- Nhãn, chọn đối tượng, giao thông không thuộc module này.

### 5.2. Bộ dựng tile (`scripts/tiles/` hoặc `server/tiles/`, chạy trong tiến trình con)

Đầu vào: gói cảnh của một dự án + công trình khảo sát + thư mục `data/mo-hinh/`.

- *Đóng gói (quyết định của tôi):* bộ dựng được esbuild đóng gói thành một file (ví dụ `dist/tiles-builder.mjs`) trong `build.mjs`,
  kèm luôn code `src/scene/*`, `src/saban/*` nó dùng. VPS không cần `src/`.
- *Công trình khảo sát (quyết định của tôi):* chuyển `src/assets/songkhoai.json → congtrinh` thành dữ liệu của dự án,
  `data/du-an/<id>/khao-sat.json`, do `readCanh` đọc. Trang sửa và bộ dựng cùng đọc một chỗ; bỏ quy tắc đoán theo tên trong
  `surveyedFor`.

Các bước:
1. `buildEngineModel` → module lắp hình (5.1) → các nhóm hình theo ô.
2. Đặt các GLB đã đặt theo đúng ma trận của `placement.js`; bỏ chỗ đặt `trangThai: 'cho-dat'`.
3. Mỗi lớp (5.3) có **cây tile riêng** (quadtree trên hộp bao vùng dựng). Yêu cầu về hình ảnh (cách chia mức là việc của người làm):
   - Nhìn xa giống chế độ sửa khi ở xa: nhà chỉ có khối chính, một nửa số cây; không cột đèn, bồn nước, xe đỗ
     (đúng như `_lodChunk` ẩn các đối tượng `userData.near`).
   - Nhìn gần: thêm chi tiết nhà, bồn, toàn bộ cây, đèn, xe đỗ, pin mặt trời. Phần chi tiết là **thêm vào** khối chính
     (gợi ý `refine: ADD`).
   - Lớp `cong-trinh`: ô xa là khối hộp theo `bbox` của mẫu, ô gần là GLB đầy đủ, **thay thế** (`refine: REPLACE`).
   Kích thước ô, `geometricError`, cách tách mức đo bằng số thật (mục 7). Ô hiện nay: 300–700 m (`_prepareChunks`).
4. Ghi GLB bằng gltf-transform, nén meshopt (cùng cấu hình `server/models.mjs`). Mẫu lặp (cây, đèn, xe) dùng
   `EXT_mesh_gpu_instancing`.
5. Tọa độ: dữ liệu trong ô ở mét cục bộ (Đông, Bắc, lên) quanh `duAn.goc`; `root.transform` của tileset = ma trận ENU→ECEF tại
   `duAn.goc`, nâng lên độ cao ellipsoid `h = N + H`:
   - `N`: độ cao geoid EGM2008 tại `duAn.goc` (độ chênh mực nước biển so với ellipsoid; tính một lần bằng công cụ hoặc lưới EGM2008).
   - `H`: cao độ san nền thiết kế của khu theo hệ cao độ quốc gia (mốc Hòn Dấu).
   - Lưu thành trường mới trong `du-an.json`: `"caoDo": { "geoidN": <m>, "sanNen": <m>, "nguon": "..." }`. Sông Khoai chưa có
     cao độ san nền: **tạm `sanNen = 0`**, ghi `nguon` là "tạm, chờ số liệu thiết kế". Đổi trường này rồi dựng lại là xong, không phải
     sửa dữ liệu khác.
   glTF y-up → z-up theo quy ước 3D Tiles. Sai số của phép chiếu tiếp tuyến trong vài km là chấp nhận được; người làm phải kiểm bằng
   số (mục 7).
6. Vật liệu: PBR chuẩn + màu đỉnh `COLOR_0` để hệ ngoài thấy đúng màu. Tên vật liệu thống nhất để trang xem gắn lại hiệu ứng:
   `nha`, `duong`, `nuoc`, `mang-xanh`, `den`, `xe`… Thuộc tính đỉnh riêng (`aInfo` của nhà, `aRoad` của đường) xuất dưới tên
   `_AINFO`, `_AROAD` (glTF cho phép thuộc tính tùy biến có tiền tố `_`); hệ ngoài bỏ qua, trang xem dùng để vẽ cửa sổ, vạch đường.
7. Thuộc tính đối tượng: `EXT_mesh_features` + `EXT_structural_metadata` cho nhà (mã lô, nguồn `survey`/ước tính, chiều cao),
   lô (mã lô, loại đất, mật độ, tầng cao) và công trình (mã chỗ đặt, mã và tên mẫu, loại). Cây, đèn, xe đỗ không cần thuộc tính.
8. Kiểm tra bằng `3d-tiles-validator`. Có lỗi thì **không công bố**, giữ phiên bản cũ, ghi lỗi vào nhật ký dựng.
9. Xuất thêm `mang-duong.json` (đồ thị đường cho lớp xe chạy) và `meta.json` (vùng bao, `goc`, thống kê, thời gian dựng).

### 5.3. Lớp và thư mục

Chia lớp theo kiểu nền mặc định `ve-tinh` của trang sửa: những gì chế độ `ve-tinh` ẩn đi (vì sẽ che ảnh) tách thành lớp riêng
`mat-phang`, không nằm trong `tat-ca`.

| Lớp (`lop`) | Nội dung | Trong `tat-ca` |
|---|---|---|
| `duong-nuoc` | Đường, cầu, trụ cầu, đèn tín hiệu, mặt nước, tường rào | Có |
| `nha` | Nhà engine sinh + nhà khảo sát (khối chính, chi tiết, bồn) | Có |
| `cay-den` | Cây, đèn, xe đỗ, pin mặt trời **và** GLB đã đặt có loại `cay`, `den` | Có |
| `cong-trinh` | GLB đã đặt có loại `cong-trinh`, `khac` | Có |
| `mat-phang` | Khối nền sáng ("Nền"), mảng xanh, sân, bãi đỗ, vỉa hè, dải phân cách, đường nội bộ khảo sát | **Không** |
| `lo` | Mặt phẳng từng lô (dày 0, không che ảnh nhờ chỉ là lớp dữ liệu), màu theo loại đất, kèm thuộc tính lô — giống một lớp WMS ranh lô | **Không** |
| `tat-ca` | Tileset gộp, tham chiếu 4 lớp đánh dấu "Có" như tileset ngoài | — |

*Quyết định của tôi:* đợt này **không** dựng khối LoD1 đùn theo tầng cao cho cả lô. Đùn cả lô lên theo tầng cao sẽ sai hình (lô
không phải nhà) và trùng với nhà thật; khối LoD1 đúng chuẩn để dành cho việc đồng bộ 3DCityDB sau này.

```
data/tiles/<duAn>/
├── hien-hanh.json             ← { rev, ngayDung } — con trỏ phiên bản đang công bố, ghi nguyên tử (rename)
├── v<rev>/
│   ├── meta.json, mang-duong.json
│   ├── lo/tileset.json + *.glb
│   ├── duong-nuoc/…  nha/…  cay-den/…  cong-trinh/…  mat-phang/…
│   └── tat-ca/tileset.json
└── nhat-ky-dung.jsonl
```

`rev` là số tăng dần của lần dựng. Giữ 3 phiên bản gần nhất, xóa bản cũ hơn **sau khi** con trỏ đã chuyển.

### 5.4. Kích hoạt dựng lại

- Sau mỗi lần ghi thành công vào `du-an/<id>/cong-trinh.json`, `lo.json`, `nen.json`, `du-an.json` hoặc thư viện mô hình (mọi dự án
  dùng mẫu đó), đặt lịch dựng cho dự án sau **90 giây yên tĩnh** (lần ghi mới đẩy lùi lịch).
- Dựng trong **tiến trình con** (`child_process.fork`), mỗi dự án tối đa một lần dựng cùng lúc; có thay đổi trong khi đang dựng thì dựng
  thêm một lần sau khi xong.
- Có lệnh tay: `npm run tiles:build -- --du-an songkhoai` (dùng khi deploy, khi khôi phục).
- *Bắt thay đổi do script (quyết định của tôi):* `lo.json`, `nen.json`, `du-an.json`, `khao-sat.json` hay bị script sửa thẳng file.
  Mỗi lần dựng ghi lại `mtime` của các file đầu vào vào `meta.json`. Khi server khởi động, và định kỳ 5 phút, so `mtime` hiện tại với
  bản hiện hành; khác thì đặt lịch dựng như trên. Không dùng `fs.watch` (không ổn định trên Windows và qua giải nén đè khi deploy).
- Dựng xong và qua kiểm tra: ghi thư mục `v<rev>/` đầy đủ trước, rồi mới đổi `hien-hanh.json`.

### 5.5. Công bố URL (route trong `server/index.mjs`)

| URL | Trả về | Cache |
|---|---|---|
| `GET /3d/` | Danh mục dự án công khai (JSON) | `no-cache` |
| `GET /3d/<duAn>/` | Danh mục lớp: tên, mô tả, vùng bao (lon/lat/cao), `rev`, ngày dựng, URL (JSON; có `?f=html` cho người đọc) | `no-cache` |
| `GET /3d/<duAn>/<lop>/tileset.json` | Tileset nhỏ sinh động: gốc trỏ tới `v<rev>/<lop>/tileset.json` của bản hiện hành (tileset ngoài) | `no-cache` |
| `GET /3d/<duAn>/v<rev>/<lop>/…` | File tile bất biến | `public, max-age=31536000, immutable` |
| `GET /3d/<duAn>/mang-duong.json`, `meta.json` | Của bản hiện hành | `no-cache` |
| `GET /3d/k/<khoa>/<duAn>/…` | Như trên, cho lớp hạn chế | như trên |

- Dạng danh mục theo `OGC API – 3D GeoVolumes` (`/collections`) ở mức đơn giản để đợt 3 nối sang GeoServer dễ.
- **CORS:** `Access-Control-Allow-Origin: *` cho mọi route `/3d/` (lớp hạn chế được bảo vệ bằng khóa trong đường dẫn).
- **Khóa:** file `data/3d-quyen.json`:
  ```json
  { "congKhai": { "songkhoai": ["duong-nuoc", "nha", "cay-den", "cong-trinh", "mat-phang", "lo", "tat-ca"] },
    "khoa": { "<chuỗi ngẫu nhiên ≥ 32 ký tự>": { "donVi": "Sở XD", "lop": { "songkhoai": ["*"] }, "hetHan": null } } }
  ```
  Đọc lại khi file đổi. Khóa sai/hết hạn/không có quyền → 404 (không lộ là lớp có tồn tại). Đường dẫn tương đối trong tileset giữ
  nguyên tiền tố `/3d/k/<khoa>/` nên mọi file con tự mang khóa.
- Chặn `..`, chỉ phát file trong `data/tiles/`.

### 5.6. Trang xem (`xem.html?du-an=<id>`)

- Dùng `3d-tiles-renderer` (3DTilesRendererJS, **khóa phiên bản** vì còn 0.x) trên three.js + Stage hiện có (ánh sáng theo giờ, trời,
  mưa, sương) + `imagery.js` (nền vệ tinh) + `Traffic` (đọc `mang-duong.json`).
- Có cùng nút chọn nền như trang sửa: `ve-tinh` (mặc định) tải `tat-ca`; `so-do` tải thêm `mat-phang` và tắt ảnh vệ tinh.
- Viền lô và bấm chọn lô lấy từ lớp `lo` (vẽ viền, không vẽ mặt; mặt chỉ dùng để bấm chọn).
- Tile được đặt về tọa độ cục bộ của cảnh (nghịch đảo `root.transform`) để dùng chung camera, Stage, imagery hiện có.
- Khi mỗi tile tải xong: gắn lại hiệu ứng theo tên vật liệu (sóng nước `uTime`, đèn đêm `uNight`, cửa sổ và vạch đường từ
  `_AINFO`/`_AROAD`), bật bóng đổ.
- Bấm vào nhà/công trình: đọc thuộc tính từ metadata của tile, hiện thẻ thông tin.
- Không tải `/api/du-an/:id/canh`, không chạy `buildEngineModel`.

### 5.7. Chế độ sửa

- Không đổi cách tải và dựng.
- Thêm một dòng trạng thái lấy từ `GET /3d/<duAn>/`: "Bản xem công khai: đang cập nhật…" / "cập nhật lúc 14:32" / "lỗi dựng — xem
  nhật ký".

## 6. Ràng buộc

- VPS dùng chung (`ebill-admin`, Node 20/22, pm2 `saban-songkhoai`, nginx chỉ cho GET). Không thêm dịch vụ hệ thống mới.
- `engines.node >= 22` trong `package.json`; VPS đang Node 20 theo ghi chú deploy — người làm kiểm và thống nhất trước khi dùng API mới.
- Gói deploy hiện có (`dist/`, `server/`, `package.json`, `data/`) được phép thay đổi theo 5.2 (thêm file bộ dựng đã đóng gói vào
  `dist/`); cập nhật hướng dẫn deploy tương ứng.
- Dữ liệu tile nằm trong `data/` để được giữ qua các lần deploy (deploy hiện giải nén đè `dist`, `server`).
- Không thêm phụ thuộc nặng (Chromium, Java) vào runtime server.
- Mọi logic thuần có test `node:test` như phần còn lại của repo; phần hình ảnh kiểm bằng e2e Playwright hiện có.

## 7. Thế nào là xong (đo bằng số thật trên Sông Khoai)

- `3d-tiles-validator` không lỗi cho mọi lớp.
- Mở `/3d/songkhoai/tat-ca/tileset.json` bằng CesiumJS (sandcastle hoặc trang thử): nhà nằm đúng vị trí trên ảnh vệ tinh, lệch
  ngang ≤ 1 m tại 4 góc khu so với tọa độ lô trong `lo.json`; đúng hướng Bắc.
- Độ cao: chân công trình tại `duAn.goc` có độ cao ellipsoid đúng bằng `geoidN + sanNen` (kiểm bằng số). Kiểm bằng mắt với
  Cesium World Terrain sẽ làm khi có cao độ san nền thật; với `sanNen = 0` tạm thời, chênh với địa hình là dự kiến.
- Trang xem: dữ liệu tải trước khung hình đầu tiên ≤ 2 MB; khung hình đầu ≤ 3 s trên máy tầm trung (đo và ghi lại, đây là mục tiêu,
  không phải cam kết).
- Ảnh chụp cùng góc nhìn ở chế độ sửa và trang xem, **ở cả hai kiểu nền `ve-tinh` và `so-do`**, không khác biệt đáng kể (e2e so ảnh,
  ngưỡng do người làm đặt; tắt xe chạy và cố định giờ để ảnh ổn định).
- Dựng toàn bộ Sông Khoai trên VPS ≤ 5 phút; trong lúc dựng, API chế độ sửa vẫn trả lời bình thường.
- Sửa một chỗ đặt ở chế độ sửa → sau ≤ 90 s + thời gian dựng, `/3d/songkhoai/` báo `rev` mới và trang xem thấy thay đổi;
  trong lúc dựng, trang xem vẫn chạy bản cũ không lỗi.
- Khóa sai → 404; khóa đúng → đủ mọi file con.

## 8. Để người làm quyết định

- Đặt bộ dựng ở `server/tiles/` hay `scripts/tiles/` (miễn chạy được cả trong tiến trình con của server lẫn bằng lệnh tay).
- Kích thước ô, số mức, `geometricError`, ngưỡng tách cây "một nửa".
- Cách chuyển BufferGeometry của THREE sang gltf-transform (tự viết hay dùng `GLTFExporter` trong Node).
- Cách ghi `EXT_mesh_features`/`EXT_structural_metadata` (gltf-transform chưa có sẵn lớp cho hai extension này).
- Cách cắt hình học theo `areaRing` (cắt đa giác 2D rồi dựng lại, hay cắt tam giác).
- Cách lấy độ cao geoid `geoidN` tại `duAn.goc` (lưới EGM2008 hay công cụ ngoài, làm một lần).
- Dạng HTML của trang danh mục.

## 9. Rủi ro

| Rủi ro | Cách xử lý |
|---|---|
| Tách `World.setModel` làm lệch hình chế độ sửa | Làm tách trước, kiểm bằng e2e so ảnh trước khi viết bộ dựng tile |
| Hiệu ứng shader mất ở hệ ngoài | Chấp nhận: hệ ngoài thấy màu PBR chuẩn; hiệu ứng chỉ có ở trang xem |
| Dung lượng đĩa (3 phiên bản × số lớp) | Đo ở lần dựng đầu; giảm số bản giữ lại nếu cần |
| 3DTilesRendererJS đổi API (0.x) | Khóa phiên bản, nâng cấp có chủ đích |
| Bộ dựng chạy lâu trên VPS dùng chung | Tiến trình con, `nice`, giới hạn một lần dựng/dự án |
