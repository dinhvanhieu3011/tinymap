# KCN Sông Khoai (Amata City Hạ Long): danh mục dữ liệu đề nghị cung cấp

Mục đích: dựng bản sao 3D chi tiết của KCN Sông Khoai (sa bàn số). Quy hoạch sử dụng đất làm nền. Lô đã xây được dựng đúng hiện trạng. Lô chưa xây được dựng theo quy hoạch, có ghi chú "Demo".

Mỗi mục ghi rõ dữ liệu đó dùng để làm gì. Nếu chưa có đúng định dạng mong muốn, có thể gửi theo cột "Tối thiểu chấp nhận". Cột "Đang dùng tạm" cho biết bản sao 3D hiện đang dựng từ nguồn nào trong lúc chờ dữ liệu.

Bản Excel để theo dõi tiến độ (có cột trạng thái, người phụ trách, ngày nhận): `docs/songkhoai-du-lieu-can-xin.xlsx`, sinh bằng `scripts/make_songkhoai_data_request_xlsx.py`. Sửa nội dung thì sửa cả hai.

Mức đáp ứng tạm: **Một phần** (dựng được nhưng chưa chính xác), **Chưa có** (không có nguồn thay thế), **Giả lập** (số liệu mô phỏng), **Thay thế** (dùng nguồn khác thay).

## Mức 1: cần có để bản sao 3D đúng hiện trạng

| # | Dữ liệu | Dùng để làm gì | Định dạng mong muốn | Tối thiểu chấp nhận | Đang dùng tạm | Đáp ứng |
|---|---|---|---|---|---|---|
| 1 | **Danh sách lô và tình trạng**: mã lô, diện tích, tình trạng (trống, đã ký, đang xây, đang vận hành), năm đưa vào vận hành | Xác định lô nào dựng theo hiện trạng, lô nào là "Demo". Hiện chỉ suy ra được từ ảnh. | Excel, mỗi lô một dòng | Bản đồ phân lô có tô màu theo tình trạng (PDF) | Suy từ ảnh: tour VR360 (10/2025), ảnh drone amatavn.com (05/2026), ảnh vệ tinh. Đã nhận ra 6 lô có nhà xưởng (CN-XL-09, CN-XL-11, CN-XL-06, CN-M-08, CN-M-04, HT-06). | Một phần |
| 2 | **Bảng đối chiếu mã lô** giữa hệ thống của Amata và quy hoạch phân khu | Ghép đúng số liệu của Amata vào từng lô. Trong quy hoạch có 108 lô chưa có ký hiệu. | Excel 2 cột: mã Amata, mã quy hoạch | Bản đồ phân lô có ghi mã lô (PDF) | Không thay được. Tạm dùng mã quy hoạch; 108 lô thiếu mã được đặt mã tạm có hậu tố -S (vd. CD-S001). | Chưa có |
| 3 | **Tổng mặt bằng hiện trạng (hoàn công)** toàn khu: ranh lô, nhà xưởng đã xây, đường, hồ, kênh | Vẽ đúng vị trí và kích thước công trình. Ảnh vệ tinh hiện có chỉ đạt khoảng 4,5 m/điểm ảnh. | DWG có toạ độ (ghi rõ hệ toạ độ VN-2000 hoặc WGS84) | PDF tổng mặt bằng có tỉ lệ | Ảnh bản đồ tour VR360 đã căn khớp ranh giới quy hoạch (sai số < 1 px, ~4,5 m/px). Trích được 21 khối mái nhà xưởng. Nhà nhỏ dưới ~1.500 m² không nhận được. | Một phần |
| 4 | **Hồ sơ các công trình hạ tầng chính**: Trạm XLNT số 1 và 2, Trạm xử lý nước cấp số 1 và 2, Trạm biến áp 110 kV Amata 1 và 2, Văn phòng Amata, các trạm bơm, đê và cống chống lũ | Dựng các công trình này ở mức chi tiết cao: bể, máy biến áp, khung giàn, nhà điều hành | Mô hình 3D (IFC, Revit, SketchUp hoặc GLB) | Bản vẽ mặt bằng, mặt đứng, mặt cắt có kích thước (DWG hoặc PDF) | QĐ 1/500 (công khai) xác định chức năng lô HT: HT-01, HT-04, HT-07 là trạm XLNT; HT-02, HT-03, HT-05 là trạm cấp nước; HT-06 là TBA 110 kV Amata 2; HT-08 là TBA 110 kV. GPXD TBA Amata 2 (công khai) có đủ kích thước từng hạng mục. Ảnh drone trạm XLNT số 1 (amatavn.com). Các trạm khác chưa có kích thước. | Một phần |
| 5 | **Ảnh drone mới nhất**: ảnh chụp thẳng đứng toàn khu và ảnh chụp chéo các công trình hạ tầng | Cập nhật hiện trạng. Ảnh chụp chéo có toạ độ còn dùng để dựng mô hình 3D tự động. | Ảnh trực giao (orthophoto) GeoTIFF; ảnh gốc JPG còn dữ liệu GPS | Ảnh JPG gốc từ drone, không chỉnh sửa | 12 video 4K và 18 ảnh 360 của tour VR360 (10/2025); 1 ảnh drone 05/2026. Không có ảnh trực giao, không có GPS từng ảnh, nên chưa dựng mô hình 3D tự động được. | Một phần |

## Mức 2: nên có để bản sao 3D chi tiết và đầy đủ

| # | Dữ liệu | Dùng để làm gì | Định dạng mong muốn | Tối thiểu chấp nhận | Đang dùng tạm | Đáp ứng |
|---|---|---|---|---|---|---|
| 6 | **Thông số nhà xưởng đã xây** (từ giấy phép xây dựng): chiều cao, số tầng, kiểu mái, diện tích xây dựng | Dựng đúng chiều cao. Hiện đang lấy mặc định 8–13 m. | Excel theo mã lô | Bản sao trang thông số trong giấy phép xây dựng | Quy hoạch: mật độ xây dựng 70%, tầng cao 10–40 m cho lô CN. Hiện dùng chiều cao mặc định 8–13 m theo diện tích mái. | Một phần |
| 7 | **Vị trí các điểm vận hành**: cổng, bãi đỗ xe (số chỗ), camera, trạm cứu hoả, đầu báo cháy, trạm cân, nhà bảo vệ | Hiện trên bản sao 3D và twin. Các mục An ninh, Giao thông hiện đang ghi "Chưa có dữ liệu". | Excel có toạ độ, hoặc DWG | Đánh dấu trên tổng mặt bằng (PDF) | QĐ 1/500: 04 trạm bơm thoát nước mưa và hồ điều hoà. CSDL hạ tầng: 164 trụ cứu hoả. Cổng, camera, bãi xe chưa có; twin đang ghi "Chưa có dữ liệu". | Một phần |
| 8 | **Mặt bằng cảnh quan và cây xanh** đã trồng: vị trí, loại cây, thảm cỏ | Dựng lô cây xanh đúng mật độ thực tế (thảm cỏ hay cây kín) | DWG | Ảnh chụp các dải cây xanh | Quy hoạch: lô cây xanh, dải cây xanh cách ly trục Đông–Tây và Bắc–Nam (QĐ 1/500). Ảnh VR360/drone cho biết mật độ thực tế (thảm cỏ hay cây kín). | Một phần |

## Mức 3: để twin dùng số liệu thật (không bắt buộc cho bản sao 3D)

| # | Dữ liệu | Dùng để làm gì | Định dạng mong muốn | Tối thiểu chấp nhận | Đang dùng tạm | Đáp ứng |
|---|---|---|---|---|---|---|
| 9 | **Điện tiêu thụ** theo trạm biến áp và theo lô | Thay số liệu mô phỏng ở mục Năng lượng | API hoặc file xuất định kỳ | Excel theo tháng, 12 tháng gần nhất | Công suất TBA công bố (189 MVA, 126 MVA). Số liệu tiêu thụ trong twin là GIẢ LẬP. | Giả lập |
| 10 | **Nước cấp, nước thải và quan trắc** đầu vào, đầu ra XLNT (COD, BOD₅, TSS, pH, lưu lượng) | Thay số liệu mô phỏng ở mục Môi trường | API của trạm quan trắc tự động | Báo cáo quan trắc định kỳ (PDF hoặc Excel) | Công suất cấp nước, XLNT công bố; quy chuẩn xả QCVN 40:2011 cột B (QĐ 1/500). Số liệu quan trắc trong twin là GIẢ LẬP. | Giả lập |
| 11 | **Luồng camera** hoặc hệ thống SCADA | Hiện camera thật trong twin | Luồng RTSP hoặc HLS, kèm quyền truy cập | Không có | Ô camera đang phát video drone của tour VR360 (không trực tiếp). | Thay thế |

## Đã có, không cần cung cấp lại

- Quy hoạch sử dụng đất, ranh giới, giao thông và hạ tầng kỹ thuật theo quy hoạch phân khu (CSDL `kcnsongkhoai`, 46 lớp bản đồ)
- Tour VR360 tháng 10/2025: 18 ảnh 360, 12 video
- Ảnh drone tháng 05/2026 và brochure 2026 trên amatavn.com
- Thông số hạ tầng công bố: TBA 1 là 189 MVA, TBA 2 là 126 MVA; cấp nước 27.000 m³/ngày; XLNT 16.000 m³/ngày
- QĐ phê duyệt quy hoạch chi tiết 1/500: chức năng từng lô hạ tầng (HT-01..HT-08), mật độ xây dựng, 04 trạm bơm
- Giấy phép xây dựng TBA 110 kV Amata 2 (lô HT-06): kích thước và chiều cao 6 hạng mục
- Các quyết định và giấy phép khác đã công khai trên amatavn.com

## Cách gửi

- Đặt tên file theo mã lô khi có thể, ví dụ `CN-XL-09_GPXD.pdf`.
- Với bản vẽ có toạ độ, ghi rõ hệ toạ độ và kinh tuyến trục.
