# Sa bàn số KCN theo lô + thư viện GLB — thiết kế MVP

Ngày: 2026-12-01 · Nhánh: `feat/kcn-twin` · Trạng thái: đã duyệt

## 1. Mục đích

Sa bàn số KCN (trước mắt: Amata Sông Khoai) đang dựng nhà bằng khối đùn tự sinh / khoanh từ ảnh, không quản lý
được theo lô, không xem được chi tiết công trình. Cấu trúc lại thành **một hệ thống riêng, tách khỏi nền tảng
quy hoạch hiện có** (ASP.NET + GeoServer + PostGIS `kcnsongkhoai`), ở mức **MVP**:

- **Lô đất là đơn vị quản lý.** Ranh lô, đường, mặt nước chép từ các lớp quy hoạch (PostGIS `geogis` hoặc SHP).
- **Mọi công trình, cây, đèn… là file GLB người dùng tự nhập**, quản lý trong một thư viện. Không tự sinh.
- Mỗi lô có một hoặc nhiều công trình; một công trình có thể nằm trên nhiều lô.
- Bấm công trình → thẻ tóm tắt → **trang xem chi tiết riêng** kiểu Revit: cây thành phần, thuộc tính, cô lập/ẩn.
- Sửa được lô: **ghép, chia**; lô đổi thì công trình bên trong phải đặt lại.

BIM (Revit/IFC) cho nhà chưa có; trang chi tiết đọc cây node của GLB, sau này thay bằng bộ xem IFC.

## 2. Mục tiêu / không làm / tránh

**Mục tiêu MVP**
- Công cụ nhập: chép lớp lô/đường/nước/ranh từ PostGIS `kcnsongkhoai` (hoặc SHP/GeoJSON) thành dự án trong hệ mới.
- Máy chủ Node một tiến trình: phục vụ trang web + API + file GLB; dữ liệu lưu file JSON, GLB lưu thư mục đĩa.
- Sa bàn: nền + lô từ dữ liệu đã nhập; bảng lô.
- Thư viện GLB: nhập (tối ưu trên máy chủ), đặt tên, phân loại, ảnh xem trước, thay file, xoá.
- Đặt GLB lên sa bàn theo lớp Công trình / Cây / Đèn / Khác, từng cái một: kéo thả, tay nắm, nhập số.
- Lô ↔ công trình suy từ vị trí đặt.
- Ghép / chia / khôi phục lô gốc; công trình bị ảnh hưởng vào "chờ đặt lại".
- Trang chi tiết công trình.

**Không làm trong MVP** (để sau, dữ liệu đã chừa chỗ)
- Đăng nhập, phân quyền; nhiều người sửa cùng lúc có đồng bộ trực tiếp.
- CSDL thật (PostgreSQL) — JSON trên đĩa đủ cho ~300 lô, vài nghìn công trình; lớp lưu trữ tách riêng để thay sau.
- Đồng bộ lại khi quy hoạch gốc đổi (lô đã lưu `nguonBang` + `nguonGid`/`nguonHang` để làm sau).
- Hoàn tác/làm lại (Ctrl+Z). Thay bằng: hỏi lại trước thao tác lớn + nhật ký + khôi phục lô gốc.
- Nạp GLB theo khoảng cách camera (LOD). MVP nạp hết bản đã tối ưu; đo, nếu chậm thì làm ở bước sau.
- Màn tạo dự án / nạp SHP trong giao diện (MVP nhập bằng công cụ dòng lệnh).
- Đọc IFC/Revit; sinh nhà/cây/đèn tự động; xuất CityJSON; Docker.

**Tránh (làm đúng kỹ thuật vẫn coi là hỏng)**
- Hệ mới cần hệ cũ (ASP.NET/GeoServer/PostGIS) mới chạy được.
- Ghi bất cứ thứ gì vào CSDL `kcnsongkhoai`. Công cụ nhập chỉ đọc.
- Mật khẩu CSDL nằm trong repo hay bản build.
- Làm vỡ luồng hiện có "vẽ khu → dựng 3D từ OSM" (`index.html` / `src/main.js`).
- Mất dữ liệu: GLB đã nhập, vị trí đặt, lô đã sửa — không có cảnh báo, không có đường khôi phục.
- Sửa lô làm mất lô gốc.
- Gắn chiều cao/thông số đoán vào như số thật.

## 3. Ràng buộc

- Giao diện: three.js 0.186, esbuild (`build.mjs`), chạy trên trình duyệt.
- Máy chủ: Node ≥ 22 (đã dùng cho build; `node --test` với glob trong ngoặc kép cần ≥ 22). Ít phụ thuộc nhất có thể.
- Lớp nguồn Sông Khoai: PostGIS 3.0 / PostgreSQL 9.6 trên máy chủ của người dùng, EPSG:4326 (bảng ở mục 5.3).
- GLB không mang toạ độ địa lý; người dùng đặt sau.
- Triển khai: một lệnh `npm start` trên một máy; mở trình duyệt vào cổng đó.

## 4. Các hướng đã cân nhắc

**Giao diện**

| Hướng | Đánh đổi |
|---|---|
| **1. Trang sa bàn riêng, dùng lại phần dựng cảnh** ✅ | Tốn công tách `world.js`; code gọn, luồng OSM không bị đụng |
| 2. Thêm chế độ vào app hiện có | Nhanh đầu, rối dần; bộ `src/twin/` trước làm kiểu này và đã bị bỏ |
| 3. Như 1 + bộ xem BIM có sẵn (That Open / xeokit) | Thế mạnh cho IFC, chưa có IFC → chưa đáng |

**Dữ liệu**

| Hướng | Đánh đổi |
|---|---|
| **A. Hệ riêng, chép lớp quy hoạch một lần (đồng bộ lại khi cần)** ✅ | Độc lập hoàn toàn; dữ liệu không tự cập nhật |
| B. Hệ riêng đọc thẳng `geogis` (fdw/dblink) | Luôn mới, nhưng hệ cũ dừng là hệ mới hỏng — không thật tách |
| C. Schema `twin` trong `kcnsongkhoai`, API trong backend ASP.NET | Tận dụng sẵn có, nhưng dính chặt hệ cũ |

**Người dùng chọn giao diện 1 + dữ liệu A**, lưu JSON + thư mục đĩa, không đăng nhập, triển khai đơn giản nhất.

## 5. Thiết kế

### 5.1 Tổng thể

```
Trình duyệt                              Máy chủ Node (server/index.mjs, 1 tiến trình)
 saban.html  ──GET /api/du-an/:id/canh──▶  API ──▶ data/du-an/<id>/*.json   (đọc/ghi)
 chitiet.html ─GET /files/mo-hinh/…glb─▶  tĩnh ─▶ data/mo-hinh/<sha>.glb   (cache lâu)
             ──POST /api/… (lệnh sửa)──▶  API ──▶ ghi JSON (nguyên tử) + nhat-ky.jsonl
                                           tĩnh ─▶ dist/*.html

scripts/saban/import.mjs  ──chỉ đọc──▶ PostGIS kcnsongkhoai / file SHP  ──▶ data/du-an/<id>/
```

Thư mục `data/` là toàn bộ trạng thái hệ thống: sao lưu = chép thư mục; chuyển máy = chép thư mục. `data/` nằm ngoài git.

### 5.2 Cấu trúc code

```
index.html  + src/main.js            luồng OSM cũ — giữ nguyên hành vi
saban.html  + src/saban/main.js      sa bàn KCN
chitiet.html + src/chitiet/main.js   xem chi tiết 1 công trình: chitiet.html?du-an=<id>&ct=<id>

src/scene/stage.js    MỚI: lõi tách từ World — renderer, camera, controls, ánh sáng, ngày/đêm, vòng lặp, raycast
src/scene/world.js    World của luồng OSM, dựng trên stage.js
src/scene/*           dùng chung (đã có): materials, basemap, sun, builders (đường, nước, nền)
src/saban/
  api.js              gọi API máy chủ
  lots.js             hình học lô: ghép, chia, diện tích, lô ↔ công trình (thuần, test được)
  scene.js            dựng nền/lô + nạp GLB đã đặt vào stage
  placement.js        kéo thả, TransformControls, nhập số, lớp
  panel.js            bảng lô + thẻ chi tiết (đợt 1); thư viện, thẻ công trình, chờ đặt lại thêm ở các đợt sau
  proj.js             phép chiếu cục bộ ellipsoid WGS84 (thuần) — dùng chung trang sa bàn và công cụ nhập
src/chitiet/viewer.js cây node, thuộc tính, cô lập/ẩn/tách lớp

server/
  index.mjs           http (node:http, không framework), định tuyến, phục vụ tĩnh
  store.mjs           đọc/ghi JSON: ghi nguyên tử (tệp tạm + rename), hàng đợi ghi theo dự án, nhật ký
  models.mjs          nhận GLB, tối ưu (gltf-transform), băm, ảnh xem trước
scripts/saban/import.mjs  nhập lớp từ PostGIS (pg) hoặc SHP/GeoJSON
```

`build.mjs` đóng 3 trang vào `dist/`. `npm start` = build + chạy `server/index.mjs` (cổng mặc định 8080, đổi bằng `PORT`).
`npm run dev` giữ như cũ cho luồng OSM; thêm chế độ dev cho máy chủ (build lại khi sửa) do người làm chọn.

Tách `stage.js` là refactor: luồng OSM phải chạy như cũ (so ảnh chụp trước/sau trên cùng một khu).

### 5.3 Nhập lớp quy hoạch (`scripts/saban/import.mjs`)

Chạy: `PGURL=postgres://… node scripts/saban/import.mjs --du-an songkhoai --cau-hinh scripts/saban/songkhoai.json`
hoặc `--shp <thư mục>` thay cho `PGURL` (chỉ nhận thư mục; trong đó mỗi vai trò là `<tên>.zip` | `.geojson` | `.shp`). Thông tin kết nối **chỉ** lấy từ biến môi trường. Phiên kết nối đặt
`default_transaction_read_only = on`.

Cấu hình (có trong repo, không chứa mật khẩu) ánh xạ bảng → vai trò. Cho Sông Khoai (đã khảo sát 2026-12-01):

| Vai trò | Bảng `geogis.` | Ghi chú |
|---|---|---|
| **Lô** | `qhpk_kcn_amata_qhchucnangsudungdat_a` (293) | `kyhieu`, `chucnang`, `phanloai`, `phanlop`, `matdoxd`, `tangcao`, `hesosdd`. 185 có mã; 108 không mã (107 cây xanh chuyên dụng → `CXCD-…`, 1 cây xanh công cộng → `CXCC-…`). `dientich` lẫn ha/m² → tính lại từ hình. 1 hình tự cắt → `ST_MakeValid` khi đọc |
| Ranh | `qhpk_kcnsongkhoai1_ranhgioiquyhoach` | |
| Tim đường | `qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongbo_l` (25) | không có cột bề rộng |
| Mép lòng đường | `qhpk_kcnsongkhoai_qhgt_longduong_l` (132) | |
| Bề rộng đường | `qhpk_kcnsongkhoai_qhgt_matcatngang_l` | nhãn `thongso` ("45 m"…) → gán tim đường gần nhất |
| Mặt nước | `qhpk_cbkt_matnuoc_84` (142) | |

Đầu ra: `data/du-an/<id>/` (mục 5.4). Mọi đa giác lớp Lô đều là lô; đa giác không mã được gán mã theo `phanlop`
(vd. `CXCD-001`), sửa được trong app. Nhập lại vào dự án đã có → từ chối (MVP chưa đồng bộ), trừ khi `--ghi-de`
(không hỏi lại; tự sao lưu thư mục cũ thành `<id>.bak-<YYYYMMDD-HHmmss>`).

Cách dựng mặt đường (từ mép lòng đường hay tim đường + bề rộng) người làm chọn sau khi xem dữ liệu.

### 5.4 Dữ liệu trên đĩa

```
data/
  du-an/<id>/
    du-an.json         { id, ten, crs, goc:{lon,lat}, mauLoaiDat:{phanLop:'#rrggbb'}, loXayDung:[phanLop],
                         nguon: {loai:'postgis', bang:{vai trò: bảng}, ngayNhap}
                              | {loai:'shp', tep:{vai trò: tên file đã đọc}, ngayNhap} }
    nen.json           { ranh, duong, longDuong, nuoc }  — GeoJSON WGS84, chỉ đọc
    lo-goc.json        Lot[] lúc nhập — không bao giờ sửa
    lo.json            { rev, lo: Lot[] }        — lô hiện hành
    cong-trinh.json    { rev, ct: Placement[] }
    nhat-ky.jsonl      mỗi dòng một lệnh đã áp: { t, lenh, du_lieu[, truoc] } — lenh: ct.them | ct.sua (id, khoá đã đổi)
                       | ct.xoa | ct.loat | ct.xoa-hang-loat (xoá mô hình kèm chỗ đặt; `truoc` = các chỗ đặt bị gỡ)
  mo-hinh/
    thu-vien.json      { rev, mh: Asset[] }      — thư viện dùng chung mọi dự án
    <sha256>.glb       bản đã tối ưu (tên theo băm → cache "immutable")
    <sha256>.png       ảnh xem trước
    goc/<sha256>.glb   bản gốc (giữ lại, để tối ưu lại khi đổi cách nén)
```

```js
Lot {
  id,                       // ổn định, do hệ sinh
  ma,                       // mã hiển thị (CN-M-04), sửa được
  geom,                     // GeoJSON Polygon/MultiPolygon WGS84
  chiTieu: { dienTichM2, matDo, tangCao, hsSdd, loaiDat, phanLop },
  nguon: 'nhap' | 'ghep' | 'chia',
  tu: [lotId],              // lô cha khi ghép/chia
  nguonBang, nguonGid,      // truy về nguồn (lô 'nhap'): PostGIS → tên bảng + gid; shp → tên file đã đọc + null
  nguonHang,                // số hàng 1-based trong nguồn (luôn có). id lô 'nhap' = lo-<gid> (PostGIS) | lo-<số hàng> (shp)
}
Asset {
  id, ten, loai,            // id 'mh-<8+ ký tự đầu sha>'; loai: 'cong-trinh' | 'cay' | 'den' | 'khac'
  file, anh,                // '<sha>.glb' (bản tối ưu), '<sha>.png' | null (trình duyệt dựng rồi PUT /anh)
  bbox: {x,y,z, min:[x,y,z], max:[x,y,z]},  // mét, ĐÃ nhân heSo, hệ glTF (Y lên, −Z = Bắc)
  heSo,                     // 0.001 | 0.01 | 1 — byte trên đĩa chưa nhân, trình duyệt nhân lúc dựng
  dungLuong: { goc, toiUu }, nodes, tris,
  ngayNhap, ghiChu,
}
Placement {
  id, moHinh,               // assetId
  ten, trangThai: 'da-dat' | 'cho-dat',
  lon, lat, z, xoay, tiLe,  // xoay: độ, theo chiều kim đồng hồ từ hướng Bắc
  lo: [lotId],              // tính ở trình duyệt khi đặt/dời (mục 5.6), máy chủ lưu nguyên
  thuocTinh: {},            // ghi thêm tự do (tên DN, chiều cao + nguồn…)
}
```

Toạ độ lưu kinh/vĩ độ; trình duyệt đổi sang mét cục bộ theo `goc` bằng `makeEllipsoidProjection` (`src/saban/proj.js`):
bán kính cục bộ ellipsoid WGS84 (M cho Bắc–Nam, N·cos φ cho Đông–Tây). Không dùng `makeProjection` của `src/geo.js`
(một bán kính cầu, dư ~0,5% Bắc–Nam ở 21°; giữ nguyên cho luồng OSM). Công cụ nhập tính `dienTichM2` và khoảng cách
gán bề rộng đường cùng phép chiếu này; diện tích khớp `ST_Area(geography)` (trung vị tỉ lệ trên 293 lô Sông Khoai ≈ 1,0000).
Người dùng xuất GLB từ Blender theo **UTM 48N (EPSG:32648)**. **Đợt 3** (chưa làm): hàm `utm48ToLonLat(E, N)` / ngược lại
(công thức Krüger/Snyder, không thêm thư viện) để đặt GLB toàn khu theo toạ độ UTM; đợt 2 không có hàm này — mẫu GLB đặt bằng
bấm trên sa bàn (gốc mẫu = điểm bấm). Gốc UTM (686712, 2319686) = lat 20,9682935, lng 106,7959381.
**Góc xoay lưu theo quy ước của spec** (độ, theo chiều kim đồng hồ từ hướng Bắc); khi nhập từ glTF (quay quanh Y,
dương = ngược chiều kim đồng hồ nhìn từ trên, 0 = trục +X Đông) quy đổi: `xoayBac = (90 − yawGltf) mod 360`.
**Đã làm (đợt 2)**: thẻ công trình hiện VN2000 bằng tham số **giả định** cố định `VN2000_GIA_DINH` (`src/saban/vn2000.js`:
KTT 107°45', múi 3°, ghi "giả định" trên thẻ). `crs` trong `du-an.json` **chưa được đọc** (công cụ nhập ghi `crs: null`), nên sửa
`crs` hiện chưa có tác dụng. **Dự kiến**: hiển thị VN2000 theo `crs` của dự án khi có; thiếu thì dùng tham số giả định trên.

### 5.5 API

Mọi yêu cầu qua chốt chặn trước khi định tuyến: `Host` phải là localhost / 127.0.0.1 / [::1] (cổng bất kỳ), `HOST` đã cấu hình
(khác 0.0.0.0/::) hoặc một tên trong `SABAN_ALLOWED_HOSTS`; thiếu/khác → 403 `{loi}`. Lệnh ghi còn bị 403 khi `Origin` có
tên máy ngoài danh sách hoặc `Sec-Fetch-Site: cross-site` (chống DNS rebinding/CSRF; chưa có đăng nhập).

| Phương thức | Đường dẫn | Việc |
|---|---|---|
| GET | `/api/du-an` | danh sách dự án |
| GET | `/api/du-an/:id/canh` | một gói `{ duAn, nen, lo, congTrinh, thuVien, revCongTrinh, revThuVien }` (nén gzip) |
| GET | `/api/du-an/:id/lo-goc` | lô gốc (cho khôi phục) |
| GET | `/api/mo-hinh` | `{ mh, rev }` |
| POST | `/api/mo-hinh?ten=&loai=&heSo=` | thân = byte GLB (`model/gltf-binary`), **không cần rev** → tối ưu, lưu → 201 `{ mh, canhBao, rev }`; cùng bản tối ưu đã có → trả Asset cũ, không ghi |
| PATCH | `/api/mo-hinh/:id` | `{ ten?, loai?, ghiChu?, rev }` → `{ mh, rev }` |
| PUT | `/api/mo-hinh/:id/file?rev=&heSo=` | thay file, giữ id (thiếu heSo = giữ hệ số cũ); file đã thuộc mô hình khác → 409 `{ loi, trungVoi }`; bản tối ưu đổi → `anh = null` |
| PUT | `/api/mo-hinh/:id/anh?rev=` | thân PNG ≤ 2 MB → `{ mh, rev }` |
| DELETE | `/api/mo-hinh/:id?rev=[&ca-cho-dat=1]` | 204; còn chỗ đặt ở bất kỳ dự án nào → 409 `{ loi, soCho, duAn:[{ id, soCho }] }` trừ khi `ca-cho-dat=1` (gỡ chỗ đặt trước, có nhật ký) |
| POST | `/api/du-an/:id/cong-trinh` | `{ moHinh, lon, lat, z?, xoay?, tiLe?, ten?, lo?, thuocTinh?, trangThai?, rev }` → 201 `{ ct, rev }` |
| PATCH | `/api/du-an/:id/cong-trinh/:ct` | khoá `ten, lon, lat, z, xoay, tiLe, lo, thuocTinh, trangThai` + `rev` → `{ ct, rev }` |
| DELETE | `/api/du-an/:id/cong-trinh/:ct?rev=` | 204 |
| POST | `/api/du-an/:id/cong-trinh/lo-loat` | `{ viec:[{ op:'them'\|'sua'\|'xoa', … }], rev }` — nguyên tử, ≤ 500 việc → `{ ket, rev }` |
| POST | `/api/du-an/:id/lo/doi` | (đợt 4) **một lệnh nguyên tử** cho ghép/chia/khôi phục: `{ xoa:[lotId], them:[Lot], choDat:[ctId], rev }` |
| PATCH | `/api/du-an/:id/lo/:lo` | (đợt 4) sửa mã/chỉ tiêu |
| GET | `/files/mo-hinh/<sha>.(glb\|png)` | tĩnh, `Cache-Control: immutable` |

- **Rev**: mỗi tài liệu có `rev` riêng — `cong-trinh.json` của từng dự án (thiếu tệp = rev 0) và `thu-vien.json` dùng chung.
  Lệnh ghi gửi rev đang giữ (thân JSON hoặc `?rev=`); khác rev trên đĩa → 409 `{ loi, revHienTai }`, không ghi gì; thành công
  → rev + 1 và trả rev mới. Riêng `POST /api/mo-hinh` không nhận rev; trình duyệt chỉ nhận rev phản hồi khi đúng rev đang giữ + 1
  (lệch hơn = có người ghi xen giữa → giữ rev cũ để lệnh sau 409 và nạp lại). Hai loại 409 không có `revHienTai` (`soCho`,
  `trungVoi`) là lỗi nghiệp vụ, bảng thư viện tự xử lý tại chỗ.
- Trình duyệt (`src/saban/api.js`) xếp hàng ghi theo tài liệu (lệnh sau dùng rev mới của lệnh trước), hết giờ chờ 30 s (JSON) /
  120 s (thân GLB/PNG). Hết giờ chỉ huỷ phía trình duyệt: một PUT/PATCH/DELETE đã huỷ có thể vẫn được máy chủ áp — rev
  trình duyệt giữ khi đó đã cũ nên lệnh ghi kế tiếp nhận 409 và trang nạp lại. 409 có `revHienTai` → băng "Có người vừa sửa — đã tải lại dữ liệu", chờ hàng ghi rỗi (`flushWrites`) rồi `GET /canh`.
- `lo` do trình duyệt tính và gửi; máy chủ chỉ giữ id có trong `lo.json` của dự án.
- Mọi lệnh ghi công trình thêm một dòng vào `nhat-ky.jsonl` của dự án.
- Hình học ghép/chia tính ở trình duyệt (`lots.js`, cần để xem trước); máy chủ chỉ kiểm tra hợp lệ cơ bản và áp nguyên tử.
- Giới hạn tải lên: 200 MB/file (`SABAN_MAX_UPLOAD_MB`). GLB hỏng / tham chiếu `uri` ngoài / không có mesh / quá lớn → 422 `{ loi, ma }`.

### 5.6 Sa bàn, lớp, đặt công trình

- Nạp: một lần `GET /canh`, dựng nền (builders có sẵn) + lô (mảng phẳng màu theo loại đất — bảng màu `mauLoaiDat` trong cấu hình nhập; hiện là bảng tạm, chờ đối chiếu `cms.land_type.color_hex`; viền, nhãn mã) + GLB đã đặt.
- **Bố cục**: bảng bên hai tab **Lô | Thư viện**; thẻ lô dưới bảng; thẻ công trình nổi góc phải cảnh. Màn < 720 px: bảng thành
  ngăn kéo, hai thẻ là tấm đáy và chỉ hiện thẻ của lần chọn gần nhất.
- **Lớp:** Công trình / Cây / Đèn / Khác — bật/tắt, khoá (thanh lớp trong tab Thư viện, nhớ theo phiên). Ẩn lớp của công trình
  đang chọn thì bỏ chọn. Cây/Đèn cùng mẫu từ 20 chỗ trở lên vẽ bằng `InstancedMesh`; mọi chỗ đặt cùng mẫu dùng chung hình học.
- **Đặt từng cái một:** bấm thẻ thư viện → chế độ đặt (bóng mờ theo con trỏ, thanh "Đặt mẫu: …" có ✕); mỗi lần bấm xuống sa
  bàn thêm một cái, **gốc mẫu (góc tây-nam) tại điểm bấm** (không phải tâm bbox), đáy chạm đất (`z = 0`, nâng theo `bbox.min.y`).
  Esc thoát. Kéo thẻ thả xuống sa bàn: chưa làm. Ctrl+D nhân bản cái đang chọn, lệch 10 m về Đông.
- Chọn → `TransformControls`: dời trên mặt ngang (Shift mở trục đứng), xoay trục đứng. Phím `G` dời, `R` xoay, `Del` mở hỏi
  xoá trong thẻ, `Esc` bỏ chọn. Phím tắt bỏ qua khi đang gõ chữ hoặc tiêu điểm nằm trong bảng bên/thẻ (`[data-no-shortcuts]`).
  Thả tay nắm mà không đổi thật (ngưỡng 1e-9° lon/lat, 1e-6 m z, 1e-6° xoay) thì không ghi; `xoay` làm tròn 1e-6°, `z` chặn ±10 km.
  Ghi lỗi (không phải 409) → công trình về chỗ máy chủ đã lưu. 409 khi đặt mới: cú bấm đó bị bỏ (có báo), thoát chế độ đặt.
- Bảng số: **VN2000 (giả định)** KTT 107°45′ múi 3° — Đông (E) / Bắc (N), kinh/vĩ độ, cao độ, góc xoay, tỉ lệ. Tuỳ chọn xoay song
  song cạnh lô gần nhất (≤ 30 m).
- **Lô ↔ công trình:** lô giao với đáy (bbox xoay) của GLB, bỏ phần giao < 5% diện tích đáy; tính ở trình duyệt khi đặt/dời/xoay
  và gửi kèm. Ngoài mọi lô → `lo: []`, hiện ở mục "Ngoài lô" của tab Lô.
- **Bảng lô** (bấm vùng lô): mã, loại đất, diện tích (tính từ hình), chỉ tiêu; mật độ thực = hợp đáy lớp Công trình nằm trong lô / diện tích lô
  (ghi "ước tính theo khối bao"), quá chỉ tiêu thì cảnh báo, không chặn; danh sách công trình (bấm để chọn); mục "Chờ đặt lại";
  nút Ghép / Chia / Khôi phục gốc (đợt 4). Mặc định lọc lô xây dựng (CN, DV, HTKT); bỏ lọc để thấy tất cả.
- **Thẻ công trình** (bấm công trình): tên (sửa được), ảnh, loại, file, lô, bảng số, thuộc tính tự do. Nút **Xem chi tiết**
  (tab mới `chitiet.html?du-an=&ct=`, đợt 3), **Nhân bản**, **Xoá** (xác nhận tại chỗ).

### 5.7 Thư viện GLB

- Bảng bên (tab Thư viện): lưới thẻ có ảnh, tên, loại, dung lượng (gốc → tối ưu), số chỗ đang đặt. Lọc theo loại, tìm theo tên.
- Nhập: kéo thả/chọn nhiều `.glb`. Máy chủ:
  1. lưu bản gốc `goc/<sha>.glb`;
  2. tối ưu bằng `@gltf-transform` (Node): `dedup`, `prune`, `weld`, nén lưới **meshopt** (texture chưa thu nhỏ/WebP — chưa cài `sharp`);
     **giữ nguyên tên node và `extras`**, không gộp mesh khác node (trang chi tiết dựa vào đó);
  3. đo bbox; ảnh xem trước do trình duyệt chụp (tone mapping ACES như sa bàn) rồi `PUT /anh` (máy chủ không có WebGL).
- Tên mặc định = tên file; loại đoán từ tên (`cay`, `den`…), còn lại `cong-trinh`.
- **Thư viện khởi đầu:** 13 mẫu người dùng đã dựng trong thư mục `models/` (Blender, node có tên, `extras` giàu thuộc tính):
  `factory_template_S/M/L/XL`, `factory_tamagawa`, `amata_operations_office`, `football_pitch_7aside`,
  `raw_water_intake_pump_station`, `water_supply_plant`, `substation_110kv(_02)`, `wastewater_treatment_plant(_02)`.
  **Không dùng** `kcn_song_khoai_full.glb` và `kcn_song_khoai_masterplan.glb` (người dùng loại). Nạp bằng `npm run saban:seed`
  (`scripts/saban/seed-models.mjs`, gọi thẳng `saveModel` — cùng đường ống với `POST /api/mo-hinh`). Gốc của mẫu: góc tây-nam lô,
  mặt tiền hướng nam, đơn vị mét, Y lên — mẫu xưởng có `extras.lot_size_m` (S/M/L/XL), hiện trong tên hiển thị.
- Đơn vị: coi là mét, Y lên. bbox > 2 km hoặc < 0,1 m → cảnh báo nghi sai đơn vị, cho chọn hệ số 0,001 / 0,01 / 1 (lưu vào Asset; đổi bằng `PUT /file?heSo=`).
- Thay file: giữ id, mọi chỗ đặt dùng file mới. Xoá: 409 kèm số chỗ nếu đang đặt; người dùng chọn xoá kèm chỗ đặt (`ca-cho-dat=1`).

### 5.8 Ghép / chia / khôi phục lô

- **Ghép:** chọn ≥ 2 lô liền kề (Shift+bấm) → xem trước → Ghép. Hình = hợp; mã mặc định `<mã đầu>+<đuôi lô sau>`
  (vd. `CN-M-04+05`), sửa được; chỉ tiêu theo lô đầu, sửa được. Không liền kề → từ chối, nêu lý do. Khác loại đất → cảnh báo.
- **Chia:** chọn 1 lô → vẽ đường cắt → xem trước → Chia; mã `<mã>A`, `<mã>B`…, chỉ tiêu kế thừa.
- **Công trình:** mọi Placement thuộc các lô bị đổi → `cho-dat` (giữ vị trí cũ để "Đặt lại tại chỗ cũ" một nút), ẩn khỏi sa bàn,
  hiện trong "Chờ đặt lại" của lô mới.
- **Khôi phục gốc:** một lô (về các lô gốc qua `tu`) hoặc toàn bộ; công trình liên quan về "chờ đặt lại".
- Mọi thao tác trên đi qua một lệnh `POST /lo/doi`, hỏi lại trước khi gửi.
- Hình học: thư viện boolean đa giác nhẹ (vd. `polygon-clipping`) trong `lots.js`.

### 5.9 Trang chi tiết

`chitiet.html?du-an=<id>&ct=<placementId>` — tải Placement + Asset qua API, GLB qua `/files`.

```
┌───────────────┬──────────────────────────────┬──────────────────┐
│ Cây thành phần│                              │ Thuộc tính       │
│ ▾ Xưởng A     │      (mô hình 3D, xoay/zoom; │ Tên: Mái tôn     │
│   ▾ Kết cấu   │       thành phần chọn        │ Loại node: Mesh  │
│     ▸ Cột     │       sáng lên)              │ Vật liệu: ...    │
│   ▸ Mái       │                              │ Kích thước: ...  │
│   ▸ Tường     │                              │ extras: {...}    │
├───────────────┴──────────────────────────────┴──────────────────┤
│ [Cô lập] [Ẩn] [Hiện tất cả] [Tách lớp ↕] [Khung dây] [Chụp ảnh] │
└──────────────────────────────────────────────────────────────────┘
```

- Cây = cây node GLB (node không tên → `Mesh #n`); bấm cây ↔ bấm mô hình đồng bộ.
- Thuộc tính: tên, loại node, vật liệu, số tam giác, kích thước, toàn bộ `extras`.
- Phía trên: tên công trình, lô, thuộc tính Placement.

## 6. Thứ tự làm (mỗi đợt một kế hoạch)

1. **Nền:** tách `stage.js`, build 3 trang, máy chủ (tĩnh + API đọc), `store.mjs`, công cụ nhập Sông Khoai, `saban.html` hiện nền + lô + bảng lô.
2. **Thư viện + đặt:** tải lên + tối ưu, thư viện, lớp, đặt/dời/xoay/xoá, lô ↔ công trình, thẻ công trình.
3. **Trang chi tiết.**
4. **Ghép / chia / khôi phục.**

**Mốc demo (sau đợt 2, 12/2026)** — theo yêu cầu chủ dự án "có trang demo trước, dữ liệu tự điền, theo SHP và hình ảnh":
- `scripts/saban/auto-fill.mjs` (chỉ qua HTTP) điền công trình/cây/đèn theo quy tắc `demo-quy-tac.json`; mọi chỗ đặt mang
  `thuocTinh.nguon = 'demo-tu-dong'`, chạy lại = xoá nhãn đó rồi đặt lại (chỗ đặt tay không bị đụng). Mẫu "cả lô" tách thành khối
  nhà (cong-trinh) + sân (khac) cùng gốc để mật độ tính theo phần nhà; mẫu tạm cây/đèn tự vẽ (gốc tâm đáy).
- `saban.html`: công tắc nền Vệ tinh (Esri, trình duyệt tải) | Sơ đồ, `?nen=`; instancing mọi lớp từ 6 chỗ cùng mẫu, gộp
  mảnh theo vật liệu; thẻ lô ≤ 50 nút, cây/đèn chỉ đếm.

**Demo v2 (12/2026, sau phản hồi của chủ dự án)** — "không đẹp bằng bản tôi dựng từ file quy hoạch: xưởng tự co theo lô; nền
sai màu, trong suốt; đường và mặt nước không hợp lý". Chủ dự án xác nhận: (1) nền Sơ đồ phẳng, ĐẶC, đúng màu như bản dựng tham
chiếu `models/kcn_song_khoai_full.glb` (chỉ để so, không nạp vào app); (2) xưởng = MỘT khối theo hình lô (như `lod1_buildings`).
- Nền Sơ đồ là mặc định: tấm nền #a99f7f; lô đặc theo bảng màu tham chiếu (`songkhoai.json` → `mauLoaiDat`; bảng màu tạm cũ còn
  trong du-an.json được trang coi như chưa chọn); mặt nhựa #606264 = (ranh − lô) ∪ (tim đường × lộ giới, ngoài ranh); nen.nuoc
  chỉ vẽ phần ngoài lô (lô sông/hồ là mặt nước — trước đây vẽ chồng hai màu); ranh đỏ #c72c2c; không trong suốt/sương/ACES.
- Tự điền: lô CN-*/CC-* → một GLB khối đùn (lô co Minkowski tới mật độ 35–55 %, lùi ≥ 6 m), một chỗ đặt (`thuocTinh.day` = đáy
  thật cho `densityOf`); lô HT/CC-01/sân bóng → mẫu thật thu nhỏ đều vừa lô (sàn 0,5); `--don-thu-vien` xoá mẫu "(demo)" cũ
  không ai đặt tay; cây ~3 400 (lô xanh, ranh, lề đường); đèn chỉ khi `--den`.

**Demo v3 (03/12/2026, chủ dự án bác "một khối mỗi lô")** — "giống trang Phú Hà (sabanso.tetdy.top)"; lô có công trình hiện
hữu không phải một khối; mẫu GLB "sửa khớp" = kích thước, hướng, bỏ nền/cây/nhà/tường thừa — lõi đã xuất đúng.
- Cảnh trang sa bàn = bộ dựng của trang OSM (`World` + `planLandUse`, `src/saban/engine-model.js`): xưởng mái dốc, đường vạch
  kẻ/vỉa hè/nút giao, cây, đèn, xe; lô CN có dữ liệu khảo sát (`songkhoai.json` → `congtrinh`) dựng đúng hiện trạng; lô có GLB đặt
  sẵn chỉ trải nền. Nền Sơ đồ = không ảnh; Vệ tinh = ảnh Esri dưới cùng cảnh. Chỗ đặt đơn gộp lệnh vẽ theo vật liệu.
- Mẫu khớp lô (`scripts/saban/fit-template*.mjs`): lõi chép nguyên; sân/rào/cây dựng lại theo lô; mặt tiền ra đường gần nhất;
  chỉ thu nhỏ đều khi lõi không lọt (sàn 0,6). Tự điền: lô đặc biệt + lô CN không khảo sát + sân bóng, mỗi lô một GLB
  `<mẫu> — <mã lô>`; không cây/đèn GLB. Chi tiết: README "Trang demo".

Trước đợt 1: chốt mốc so sánh cho luồng OSM (working tree hiện có nhiều thay đổi chưa commit — hỏi người dùng có commit làm mốc không).

## 7. Để người làm tự quyết

- Bố cục, màu, chữ giao diện (theo `styles.css` hiện có).
- Chia file cụ thể, tên hàm; định tuyến máy chủ.
- Cách dựng mặt đường từ dữ liệu.
- Thư viện zip/hình học/ảnh; ngưỡng hiệu năng.
- Cách test: đơn vị cho `lots.js`, `store.mjs`, API; e2e Playwright cho luồng chính. Đặt trong `tests/` (`tools/` và `test/` đang bị `.gitignore`).

## 8. Các quyết định do Claude đề xuất (người dùng chưa xác nhận riêng)

- Giữ luồng OSM cũ, sa bàn là trang riêng.
- Máy chủ `node:http` không framework; một gói `/canh` cho cả KCN.
- Thư viện GLB dùng chung mọi dự án; giữ bản gốc để tối ưu lại.
- Toạ độ công trình lưu kinh/vĩ độ; VN2000 hiện dùng tham số giả định KTT 107°45' (`crs` của dự án chưa được đọc, xem 5.4).
- Mọi đa giác lớp Lô là lô; đa giác không mã gán mã tự động; diện tích tính lại từ hình.
- Lô ↔ công trình theo giao khối bao đáy, ngưỡng 5%; gỡ **toàn bộ** công trình của lô bị đổi.
- Xung đột ghi: so `rev`, 409 → tải lại.
- MVP bỏ: hoàn tác, LOD, đồng bộ lại, màn nạp SHP trong giao diện, Docker.
- Ảnh xem trước chụp ở trình duyệt.

## 9. Đường nội bộ trong lô (đợt 6, 04/12/2026)
Chủ dự án: "Thường nhà xưởng sẽ có đường bao quanh nữa chứ không hoàn toàn chỉ là cây."
- Hình học thuần, dùng chung: `src/saban/duong-noi-bo.js` (`planInternalRoad`, `surveyedLotRoads`, `vergeTrees`, `yardTrees`).
  Mép ngoài = ranh lô co 3 m (dải cỏ, một hàng cây 8–12 m; rào ở ranh), bo góc 5 m; rộng CN-S 6 / M 7 / L 8 / XL 9 / CC 6 m;
  cách nhà ≥ 3 m; đường ∩ nhà < 0,5 m². Lùi: vòng → vòng hẹp (≥ 4 m) → chữ U/L → chỉ đường vào; đường vào từ cổng mặt tiền.
- Lô khớp mẫu: nút `site/internal_road` (extras `rong_m`, `kieu`); khớp mẫu thử lùi lõi 3 + w + 3 m (w giảm dần tới 4) trước khi
  lùi 6 m thường. Lõi không đổi.
- Lô khảo sát: lưới `Đường nội bộ` ở nền Sơ đồ (dựng lười); nền Vệ tinh không vẽ.
- Kết quả 78 lô khớp mẫu (bản chép data/, 04/12): vòng 15, vòng hẹp 4, chữ U 59, chỉ cổng 0. Chữ U chủ yếu do văn phòng / nhà bảo vệ
  của mẫu sát rào mặt tiền (mẫu S: 33/33 lô CN-S). 11 lô khảo sát: vòng hẹp 3, chữ U 8.
