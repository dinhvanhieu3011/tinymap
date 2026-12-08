# Máy chủ 3D Tiles — kết quả đo nghiệm thu (Task 13, 08/12/2026)

Spec: `2026-12-07-may-chu-3d-tiles-design.md` §7. Dữ liệu: Sông Khoai thật (`data/`), bản công bố `v3` (`ngayDung`
2026-12-07T23:14:51Z). Máy đo: máy dev Windows 11 (không phải VPS). Các lần dựng để đo thời gian/RSS chạy trên **bản chép**
`data/` trong thư mục tạm — `data/tiles/songkhoai` thật không bị dựng lại (vẫn `rev 3`). Tệp quyền dùng khi đo là tệp tạm ngoài
`data/`, khóa sinh ngẫu nhiên lúc chạy, không ghi ra đâu.

## Bảng §7

| Mục tiêu §7 | Kết quả | Đạt? |
|---|---|---|
| Validator không lỗi cho mọi lớp | 0 lỗi / 7 lớp; 110 cảnh báo, cùng một loại, đều ở `cong-trinh` | **Đạt** |
| Lệch ngang ≤ 1 m tại 4 góc khu so với `lo.json` | lớn nhất 0,381 m (góc Đông-Nam `areaRing`, cách gốc 3,39 km); 4 lô góc 0,27–0,36 m | **Đạt** |
| Mở `tat-ca` bằng CesiumJS: đúng vị trí trên ảnh vệ tinh, đúng hướng Bắc | Cesium 1.148.1: nhà nằm đúng trên mái nhà ảnh Esri (ảnh trực giao), trục Bắc của khung · Bắc ENU = 1 | **Đạt** |
| Chân công trình tại `goc` có cao độ ellipsoid = `geoidN + sanNen` | −25,190 m = −25,19 + 0 (lệch ECEF 0 m; Cesium đọc lại h = −25,1900000011 m) | **Đạt** |
| Trang xem: ≤ 2 MB trước khung đầu | 0,580 MB (Vệ tinh), 0,832 MB (Sơ đồ) | **Đạt** |
| Trang xem: khung đầu ≤ 3 s | 2,09 s / 2,08 s (SwiftShader, máy chủ cục bộ — chưa đo qua mạng thật) | **Đạt** (cục bộ) |
| Ảnh trang sửa ≈ trang xem (cả `ve-tinh`, `so-do`) | thuộc Task 14 | **Chưa đo** |
| Dựng toàn bộ Sông Khoai trên VPS ≤ 5 phút; API sửa vẫn trả lời khi dựng | máy dev: 11,5 s (Node 24), 15,5 s (Node 20); chưa chạy trên VPS; chưa đo API trong lúc dựng ở task này | **Chưa đo trên VPS** (dự báo đạt xa) |
| Sửa chỗ đặt → ≤ 90 s + dựng, `/3d/songkhoai/` báo `rev` mới | cơ chế đã có e2e ở Task 10 (quietMs 2 s, v2 sau 3,7 s); chưa đo với 90 s thật | **Chưa đo** |
| Khóa sai → 404; khóa đúng → đủ mọi tệp con | sai → 404 và `Cesium3DTileset.fromUrl` từ chối; đúng → nạp được, 59 yêu cầu qua `/3d/k/<khóa>/…` đều 200, 0 `tileFailed`; khóa chỉ có `tat-ca` hỏi lớp `lo` → 404 | **Đạt** |

## a. Validator

`node server/tiles/kiem.mjs data/tiles/songkhoai/v3` (cùng bộ kiểm mà bộ dựng dùng trước khi công bố):

- **0 lỗi** trên cả 7 `tileset.json` (`duong-nuoc`, `nha`, `cay-den`, `cong-trinh`, `mat-phang`, `lo`, `tat-ca` — `tat-ca` chỉ kiểm
  phần JSON vì các con là tileset ngoài đã kiểm riêng).
- **110 cảnh báo**, tất cả `CONTENT_VALIDATION_WARNING` ở lớp `cong-trinh`: *"Material requires a tangent space but the mesh
  primitive does not provide it"* (mô hình GLB của thư viện có normal map nhưng không có TANGENT — viewer tự sinh). Không ảnh hưởng
  vị trí. `meta.json` giữ 20 cảnh báo đầu + `EXT_mesh_gpu_instancing`.
- Các lần dựng thử ở mục d (4 lần, cả Node 20 lẫn 24, mã nguồn lẫn bản đóng gói): cùng 0 lỗi, cùng 22 dòng `canhBao`.

## b. Lệch ngang/dọc (phép chiếu tiếp tuyến)

Cách đo (script tạm ngoài repo): điểm cảnh (x Đông, y Bắc, z lên) → `ECEF = root.transform · [x, y, z, 1]` (transform đọc từ
`v3/<lop>/tileset.json`, 6 lớp giống hệt nhau; `tat-ca` không có transform). Đối chiếu độc lập:
`geodeticToEcef(lon, lat, ellipsoidHeight(duAn) + z)` với (lon, lat) = `makeEllipsoidProjection(goc).toLL(x, y)` cho góc
`areaRing`, và (lon, lat) **gốc trong `lo.json`** cho 4 lô (đỉnh lô xa nhất theo 4 hướng chéo). Hiệu chiếu lên Đông/Bắc (ngang)
và Lên (dọc) tại điểm đó.

| Điểm | Cách gốc | Ngang | Dọc |
|---|---:|---:|---:|
| `areaRing` Tây-Bắc (106,797738; 20,991630) | 3 174 m | 0,341 m | +0,790 m |
| `areaRing` Đông-Bắc (106,856319; 20,979987) | 3 173 m | 0,303 m | +0,789 m |
| `areaRing` Đông-Nam (106,855827; 20,968386) — xa nhất | 3 392 m | **0,381 m** | +0,902 m |
| `areaRing` Tây-Nam (106,796925; 20,975604) | 3 049 m | 0,286 m | +0,728 m |
| lô CX-01 (Tây-Bắc) | 3 098 m | 0,324 m | +0,753 m |
| lô CX-29 (Đông-Bắc) | 3 092 m | 0,287 m | +0,749 m |
| lô CX-30 (Đông-Nam) | 3 296 m | 0,359 m | +0,852 m |
| lô CX-11 (Tây-Nam) | 2 967 m | 0,269 m | +0,690 m |

- Ngang lớn nhất **0,381 m ≤ 1 m** (spec §7). Ghi chú Task 3 dự báo "góc xa nhất ~4,7 km" — thực tế góc xa nhất của `areaRing`
  (bao lồi ranh + lô, nới 80 m) chỉ cách `goc` 3,39 km.
- Dọc: tile nằm **cao hơn** mặt ellipsoid thật 0,69–0,90 m ở rìa khu (mặt phẳng tiếp tuyến không cong theo Trái Đất, ≈ d²/2R).
  Spec không đặt ngưỡng dọc; ghi để biết khi so với địa hình thật.

## c. Cao độ chân tại `goc`

`du-an.json` → `caoDo = { geoidN: −25.19, sanNen: 0, nguon: "EGM2008 (pyproj/PROJ us_nga_egm08_25 tại goc …); sanNen tạm, chờ số
liệu thiết kế" }`. Điểm (0, 0, 0) qua `root.transform` → ECEF trùng `geodeticToEcef(goc.lon, goc.lat, −25.19)` (lệch 0 m); đổi
ngược ECEF → trắc địa: h = −25,190000 m. CesiumJS đọc `computedTransform` của lớp: (106,82580466; 20,98035842; h = −25,19 m).
Chân nhà thấp nhất của lớp `nha` (`meta.layers.nha.box.min[1]`) = 0 m (cảnh) → đúng −25,19 m ellipsoid.

## d. Thời gian dựng, RSS, dung lượng

Bản chép `data/` (Sông Khoai, 195 MB gồm `mo-hinh/`), mỗi lần là một lần dựng đầy đủ + validator thật, `--max-old-space-size=1024`
như lịch dựng tự động. RSS đỉnh lấy từ `process.resourceUsage().maxRSS` lúc thoát của **từng** tiến trình (hook `--import` tạm ngoài
repo). Bản đóng gói chạy trong bố cục triển khai (dist/ + server/ + package.json + `node_modules` cài sạch bằng `npm ci --omit=dev`
dưới Node 20).

| Lần | Node | Thời gian dựng (`meta.thoiGianMs`) | Wall | RSS đỉnh worker | RSS đỉnh validator (con) |
|---|---|---:|---:|---:|---:|
| `server/tiles/worker.mjs` | 24.21.0 | 11,6 s | 12,0 s | 393 MB | 365 MB |
| `dist/tiles-worker.mjs` | 24.21.0 | 11,5 s | 11,9 s | 386 MB | 365 MB |
| `dist/tiles-worker.mjs` (lần 2) | 24.21.0 | 11,5 s | 11,9 s | 394 MB | 341 MB |
| `server/tiles/worker.mjs` | 20.20.2 | 15,6 s | 16,0 s | 276 MB | 266 MB |
| `dist/tiles-worker.mjs` | 20.20.2 | 15,4 s | 15,9 s | 276 MB | 287 MB |
| `dist/tiles-worker.mjs` (lần 2) | 20.20.2 | 15,5 s | 16,0 s | 276 MB | 263 MB |

- Bản đóng gói và mã nguồn như nhau (cùng thư viện, cùng mã). Node 20 chậm hơn ~35 % nhưng ít RSS hơn ~30 %.
- Validator chạy tuần tự sau phần dựng (worker chờ) → đỉnh bộ nhớ của cả cây tiến trình ≈ worker + validator ≈ 550–760 MB trong
  ~2–3 s cuối. Validator không kế thừa trần heap 1 GB (ghi chú T10).
- Bản `v3` thật (`meta.thoiGianMs` 25,9 s vì máy đang bận lúc đó; các bản v1/v2: 11,3 / 10,1 s).

Dung lượng từng lớp (`v3`, giống hệt mọi lần dựng thử):

| Lớp | Byte | Tệp | Ô (tile) | Trong `tat-ca` |
|---|---:|---:|---:|---|
| `duong-nuoc` | 768 416 | 88 | 137 | có |
| `nha` | 177 680 | 17 | 28 | có |
| `cay-den` | 5 197 076 | 95 | 129 | có |
| `cong-trinh` | 17 268 868 | 61 | 74 | có |
| `mat-phang` | 376 868 | 96 | 145 | không |
| `lo` | 309 992 | 71 | 110 | không |

Một phiên bản (`v3/`, gồm `meta.json`, `mang-duong.json`, `tat-ca/`): 24 754 406 B (23,6 MiB). **Ba phiên bản giữ lại**
(`v1`–`v3`) + nhật ký: 74 225 978 B (70,8 MiB). `cong-trinh` chiếm ~70 % (texture lặp ở mỗi lá — ghi chú T7).

## e. Trang xem (`node tests/e2e/xem.mjs --chi-that`, v3 đã ổn định)

Máy chủ cục bộ, Chromium SwiftShader, ô ảnh vệ tinh thay bằng PNG giả. ĐẠT (25 kiểm tra, không pageerror/console.error).

| | Vệ tinh | Sơ đồ |
|---|---:|---:|
| `/3d/` nhận trước khung đầu có nhà | 0,580 MB (33 yêu cầu) | 0,832 MB (68 yêu cầu) |
| theo lớp (KB) | meta 8, tat-ca 4, nha 117, cay-den 100, duong-nuoc 121, cong-trinh 244 | + mat-phang 280 |
| khung đầu có nhà sau điều hướng | 2,09 s | 2,08 s |
| tổng `/3d/` khi toàn cảnh xong | 4,00 MB | 4,51 MB |
| tổng `/3d/` sau cảnh gần (mức đường phố) | 7,50 MB (217 yêu cầu) | 8,00 MB (315 yêu cầu) |
| trang `xem.html` (một tệp) | 807 KB | 807 KB |

Chân nhà y ≈ 0, nóc cao 25,0 m, 834 xe trên 213 cạnh. Số đo cục bộ — trên VPS cộng thêm thời gian mạng.

## f. Kiểm bằng CesiumJS

Trang thử tạm ngoài repo, nạp `node_modules/cesium/Build/Cesium` (**1.148.1**, đã có sẵn trong `node_modules` của repo vì là phụ
thuộc của `3d-tiles-validator` — không cài thêm gì). Máy chủ sa bàn của repo trên `data/` thật (chỉ đọc) + tệp quyền tạm. Ảnh nền:
ô Esri World Imagery đã đệm sẵn ở `tools/cache/esri/` (z15–z18, không gọi mạng; mọi yêu cầu ra ngoài bị chặn). Globe =
`EllipsoidTerrainProvider` (mặc định không địa hình). Viền đỏ = lô từ `lo.json` vẽ bằng entity Cesium ở cao độ `geoidN + sanNen
+ 0,3 m`. Chạy bằng Playwright (Chromium SwiftShader). Ảnh chụp không đưa vào repo.

Đã xem ảnh:

- **Vị trí** (ảnh trực giao nhìn thẳng xuống, cùng khung bật/tắt tile, 3 chỗ: CN-XL-11 giữa khu, góc Tây-Nam, phía Đông): nhà
  xưởng của tile nằm đúng chỗ mái xưởng trên ảnh Esri (các xưởng lớn ở CN-XL-11, dãy nhà trắng phía Bắc kênh); kênh trục chính
  của tile trùng kênh trên ảnh; viền lô `lo.json` trùng mép lô của tile. Không thấy lệch nhìn ra được ở cỡ ảnh ~0,5 m/điểm ảnh.
  (Ở phía Đông, tile vẽ xưởng *quy hoạch* trên đất ảnh còn là ruộng/làng — đúng ý: lô chưa xây dựng theo ước tính.)
- **Hướng Bắc**: ảnh nhìn thẳng xuống heading 0 — toàn khu đúng bố cục trang sửa; số: trục Bắc/Đông của `computedTransform`
  · Bắc/Đông ENU tại gốc = 1,000 / 1,000.
- **Cao độ** (đúng phương án A): tile đặt ở h = −25,19 m, tức **thấp hơn mặt ellipsoid 25 m** (mặt geoid ở đây thấp hơn ellipsoid).
  Với globe ellipsoid mặc định:
  - `depthTestAgainstTerrain` mặc định của Cesium 1.148 = `false` → tile vẫn vẽ đè lên globe (ảnh xiên: nhà, cây, đường hiện đủ,
    nhưng nền ảnh vệ tinh không "chạm" chân nhà); nhìn thẳng xuống bằng phối cảnh, các vật thấp hơn 25 m bị lệch thị sai nhẹ về
    phía tâm ảnh — ảnh trực giao không có hiện tượng này.
  - bật `depthTestAgainstTerrain = true` → **globe che toàn bộ tile** (ảnh xiên chỉ còn ảnh vệ tinh) vì tile nằm dưới mặt globe.
  - Đây đúng là hành vi dự kiến của `h = geoidN + sanNen`: với Cesium World Terrain (độ cao ellipsoid thật ≈ N + H) chân nhà sẽ
    nằm trên địa hình khi `sanNen` = cao độ san nền thật; với `sanNen = 0` tạm thời và globe phẳng ellipsoid thì nằm dưới 25 m.
    Hệ ngoài dùng globe ellipsoid phải tắt kiểm sâu với mặt đất, hoặc chờ có địa hình/`sanNen` thật.
- **Khóa**: khóa sai → `fetch` 404 và `Cesium3DTileset.fromUrl` từ chối; khóa đúng (chỉ có quyền `tat-ca`) →
  `Cesium3DTileset.fromUrl('/3d/k/<khóa>/songkhoai/tat-ca/tileset.json')` nạp được, các tileset ngoài `../<lop>/tileset.json` và
  GLB con đều đi qua `/3d/k/<khóa>/…` (59 yêu cầu, tất cả 200, 0 `tileFailed`), ảnh giống hệt bản công khai; cùng khóa hỏi
  `/3d/k/<khóa>/songkhoai/lo/tileset.json` → 404.
- Chưa kiểm bằng CesiumJS: Cesium World Terrain / Google Photorealistic (cần mạng + token ion); trang Sandcastle công khai.

## g. Ghi chú đo

- Không đo trên VPS (không được truy cập). Số trên VPS cần đo lại sau khi deploy (runbook ở README, mục 3D Tiles).
- Không đo API sửa trả lời trong lúc dựng (spec §7) ở task này; bộ dựng chạy tiến trình con ưu tiên thấp, máy chủ không nạp
  three/gltf-transform (T10).
