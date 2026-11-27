# Twin KCN Sông Khoai: bản sao riêng của twin Phú Hà

Ngày: 2026-11-27. Trạng thái: đã triển khai. Các điểm khác với thiết kế ban đầu ghi ở mục 10.

## 1. Mục tiêu

Dựng digital twin cho KCN Sông Khoai với đầy đủ chức năng như twin Phú Hà: Tổng quan, Cho thuê, Năng lượng, Môi trường, KNK, An ninh, Giao thông, cảnh báo, tua 24 giờ, Tự chạy và cảnh 3D.

Dữ liệu hình học lấy từ CSDL `kcnsongkhoai` (schema `geogis`) và từ lớp quy hoạch đã kiểm tra trên GeoServer `geo3.cgis.asia`. Số liệu vận hành (điện, nước, khí thải, camera, cảnh báo, doanh nghiệp, trạng thái lô) vẫn là **giả lập**, sinh có định theo hạt giống, như twin Phú Hà. Giao diện phải ghi rõ dòng "GIẢ LẬP".

Ngoài phạm vi: cổng, camera, bãi xe, lô khói (để trống, hiện "Chưa có dữ liệu"); cảm biến hay hệ thống thật; lớp WMS trong cảnh 3D; thay đổi hành vi của twin Phú Hà.

## 2. Quyết định đã chốt

| Vấn đề | Quyết định |
|---|---|
| Cách tổ chức code | Bản sao riêng. Copy `src/twin/` sang `src/twin-songkhoai/`, đổi tên và nguồn dữ liệu. Twin Phú Hà không đổi. |
| Phạm vi | Đủ như Phú Hà. Sim vẫn giả lập. |
| Mã lô | 108/293 feature thiếu `kyhieu`. Sinh mã từ nhóm chức năng và số thứ tự (xem mục 4.2). |
| Cổng, camera, bãi xe, lô khói | Để trống. |
| Kích thước `dist/index.html` | Vượt ngưỡng 3 MB của README. Người dùng chấp nhận. Vẫn làm tròn toạ độ về 5 chữ số thập phân để giảm dung lượng. |

## 3. Nguồn dữ liệu

### 3.1. Lô (diện tích sử dụng đất)

WFS `kcnsongkhoai:qhpk_kcn_amata_qhchucnangsudungdat_a`, 293 feature, EPSG:4326. Thuộc tính dùng: `objectid`, `phanloai`, `kyhieu`, `dientich`, `chucnang`.

Phân loại `phanloai` (số feature):

| Nhóm | Số lượng | Xử lý |
|---|---|---|
| Đất cây xanh chuyên dụng | 103 | Lô |
| Đất sản xuất công nghiệp, kho bãi | 88 | Lô |
| Đất cây xanh sử dụng công cộng | 39 | Lô |
| Đất hạ tầng kỹ thuật | 12 | Lô |
| Đất dịch vụ | 3 | Lô |
| Sông, kênh | 44 | Loại khỏi twin, là nền |
| Hồ nước | 4 | Loại khỏi twin, là nền |

Kết quả: **245 lô** đưa vào twin.

### 3.2. Hạ tầng kỹ thuật

43 bảng `geogis` có geometry (tổng khoảng 4.861 feature). Chỉ lấy các bảng hạ tầng, không lấy bảng ranh giới hay sử dụng đất. Bảng nằm trong nhóm "Hiện trạng hạ tầng kỹ thuật", "Cấp điện", "Thoát nước mưa", "Tổng mặt bằng cấp nước", "Tổng mặt bằng thoát nước thải", "Thông tin liên lạc", "San nền", và "Giao thông" (đường, đường sắt, bó vỉa). Danh sách cụ thể do script sinh, lấy từ `src/assets/songkhoai-twin.json` (`groups`).

**Chưa biết:** thuộc tính từng bảng (loại công trình, đường kính, tên). Phú Hà dùng `t`, `p`, `d`, `c` (xem `src/assets/phuha-hatang.json`). Bước đầu của kế hoạch là khảo sát thuộc tính các bảng này rồi lập bảng ánh xạ.

### 3.3. Ranh giới khu

**Chưa chốt.** Hai ứng viên:
- `qhpk_kcn_amata_ranhgioiquyhoach_a` (4 polygon, tên bảng "amata")
- `qhpk_kcnsongkhoai1_ranhgioiquyhoach` (chưa kiểm tra)

Mặc định tạm: `qhpk_kcn_amata_ranhgioiquyhoach_a`, đặt thành hằng số trong script để đổi một chỗ khi có xác nhận.

### 3.4. Lớp WMS (2D)

Đã có trong `src/songkhoai.js` và `src/assets/songkhoai-twin.json`. Không thay đổi trong bản này.

## 4. Dữ liệu sinh lúc build

Script `scripts/build_songkhoai_data.py` đọc DB và WFS, ghi ra:

### 4.1. `src/assets/songkhoai-sites.json`

Lô, theo cùng cấu trúc `features` của `phuha.landuse` (GeoJSON Feature, thuộc tính `kyhieu`, `phanloai`, `dientich`), cộng `boundary` và `name`.

### 4.2. Sinh mã lô

Tiền tố theo `phanloai`:

| Nhóm | Tiền tố |
|---|---|
| Cây xanh chuyên dụng | CX |
| Cây xanh công cộng | CC |
| Sản xuất công nghiệp, kho bãi | SX |
| Hạ tầng kỹ thuật | HT |
| Dịch vụ | DV |

Feature có `kyhieu` thật thì giữ nguyên. Feature thiếu thì sinh `<tiền tố>-S<số 2 chữ số>`, đánh số theo thứ tự `objectid` trong từng tiền tố. Ví dụ: `CX-S01`. Script kiểm tra không trùng mã với `kyhieu` thật, lỗi nếu trùng.

### 4.3. `src/assets/songkhoai-hatang.json`

Cùng cấu trúc với `phuha-hatang.json` (`lines`, `points`, `ngam`), sinh từ các bảng đã chọn ở 3.2 sau khi ánh xạ thuộc tính. Toạ độ làm tròn 5 chữ số thập phân.

### 4.4. Ràng buộc

- Script chỉ đọc DB. Mật khẩu lấy từ biến môi trường `SK_DB_PASSWORD`, không ghi ra file.
- Script in số liệu kiểm: số lô, số feature hạ tầng, số bảng thiếu, số mã sinh ra.

## 5. Kiến trúc code

```
src/twin-songkhoai/      copy từ src/twin/, đổi tên và cấu hình
  index.js   sim.js   events.js   hud.js   hud.css   charts.js
  editor.js  catalog.js  store.js  tour.js
src/assets/songkhoai-sites.json       lô + ranh giới
src/assets/songkhoai-hatang.json      hạ tầng
src/main.js                           thêm PRESETS.songkhoai, nút Twin Sông Khoai
```

Thay đổi trong `src/twin-songkhoai/`:
- `sim.js`: `keyField = 'kyhieu'`, không đổi công thức. `sites` truyền `{ gates: [], cameras: [], parking: [], smoke: [] }`.
- `index.js`: tiêu đề "KCN SÔNG KHOAI · DIGITAL TWIN", các mục cổng/camera/bãi xe hiện "Chưa có dữ liệu".
- `hud.js`: tiêu đề, nhãn "GIẢ LẬP" ở các chỉ số.
- `store.js`: `planId` trả `songkhoai` cho tên file có "Sông Khoai".

Thay đổi trong `src/main.js`:
- `PRESETS.songkhoai` dựng `fromGeoJSON` từ `songkhoai-sites.json`.
- Bản ghi chỉnh tay lưu IndexedDB khoá `songkhoai`, tách khỏi `phuha`.
- `canTwin()` nhận cả `phuha` và `songkhoai`. Nút "Twin" đổi nhãn theo quy hoạch đang nạp.
- Nút "Sông Khoai" trong thanh trên (đã có) nạp quy hoạch Sông Khoai, dựng khu, rồi vào twin.

## 6. Dung lượng

Ước tính thêm khoảng 1,5 MB GeoJSON thô trước khi làm tròn. `dist/index.html` hiện 1,94 MB, sau thêm dự kiến khoảng 2,5–3,5 MB. Người dùng chấp nhận vượt 3 MB. README cần cập nhật ngưỡng cho đúng.

## 7. Kiểm thử

- **Unit** (`npm test`): mã lô duy nhất và đúng tiền tố; loại đúng 48 feature sông/hồ; còn đúng 245 lô; ánh xạ hạ tầng không mất feature.
- **E2E** (Chromium, `file://`): mở quy hoạch Sông Khoai, dựng khu, vào twin, kiểm tiêu đề, mục cổng/camera hiện "Chưa có dữ liệu", ảnh chụp các module chính.
- **Build**: `npm run build` không lỗi, `dist/index.html` mở được qua `file://`.

## 8. Rủi ro

- **Trùng code:** lỗi sửa ở twin này phải sửa ở twin kia. Chấp nhận khi chọn bản sao riêng.
- **Hiểu nhầm số liệu:** số giả lập có thể bị đọc là số thật của KCN Sông Khoai. Giảm bằng nhãn "GIẢ LẬP" trên HUD và tiêu đề.
- **Thuộc tính hạ tầng chưa rõ:** nếu bảng không có trường loại/đường kính, phải hạ cấp hiển thị (chỉ vẽ, không tra cứu thông số).
- **Ranh giới chưa chốt:** nếu chọn sai bảng, khung khu lệch so với lô. Đổi được bằng một hằng số.

## 9. Câu hỏi còn mở

1. Ranh giới: `qhpk_kcn_amata_ranhgioiquyhoach_a` hay `qhpk_kcnsongkhoai1_ranhgioiquyhoach`?
2. Thuộc tính các bảng hạ tầng: khảo sát ở bước đầu kế hoạch, không cần người dùng trả lời trước khi duyệt thiết kế.

## 10. Khác biệt khi triển khai

Kiểm trên dữ liệu và code thật, thay cho các mục tương ứng ở trên.

| Mục | Thiết kế ban đầu | Đã làm | Lý do |
|---|---|---|---|
| 4.2 Mã lô | `CX` cho cây xanh chuyên dụng, `SX` cho sản xuất | `CD` cho chuyên dụng; `SX` không dùng | `CX` đã là mã thật của cây xanh công cộng; mọi lô sản xuất đã có mã `CN-…` |
| 4.2 Số chữ số | `-S01` | Theo tổng từng tiền tố: `CD-S001…CD-S103`, `HT-S01…HT-S04` | 103 lô chuyên dụng: 2 chữ số làm `CD-S100` xếp sai thứ tự |
| 3.3 Ranh giới | Chưa chốt | `qhpk_kcn_amata_ranhgioiquyhoach_a`, gộp thành MultiPolygon 4 mảnh | 3 bảng ranh giới trùng nhau (lệch < 1 m). Khu dựng bằng `planOutline` vì 4 mảnh rời |
| 3.2 Hạ tầng | 43 bảng | 16 nguồn quy hoạch, bỏ nhóm 632 "Hiện trạng" | Hiện trạng trùng loại với quy hoạch, vẽ chồng trong 3D. Chi tiết: `docs/twin-songkhoai-hatang-attrs.md` |
| 3.2 Đường | Không nêu | Thêm tim đường (25) và đường sắt (6) | Thiếu thì cảnh 3D không có đường quy hoạch. Không có cột độ rộng: mặc định 10 m |
| 1 Camera | Để trống | Để trống, và bản sao không tạo 12 camera giả | `cameraIds()` gốc sinh `C-01…C-12` khi danh sách rỗng |
| 1 Khói, cổng | Để trống | Không sinh cảnh báo khói và chờ cổng | Sim gốc sinh hai loại cảnh báo này bất kể có thiết bị |
| 5 HUD | Nhãn GIẢ LẬP | Thêm "Chưa có dữ liệu" cho camera, cổng, bãi đỗ, đầu báo; ẩn ô camera LIVE | HUD gốc hiện `0/0`, "72% còn trống" từ sim |
| 6 Dung lượng | 2,5–3,5 MB | 2,48 MB | Dữ liệu sau làm tròn 5 chữ số chỉ khoảng 430 KB |
| 5 Nút | Nút "Sông Khoai" nạp quy hoạch | `KCN Sông Khoai` nạp và vào twin; `Lớp Sông Khoai` bật WMS 2D | Nút WMS đã có trước |
