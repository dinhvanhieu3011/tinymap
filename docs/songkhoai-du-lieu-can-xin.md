# KCN Sông Khoai (Amata City Hạ Long): danh mục dữ liệu đề nghị cung cấp

Mục đích: dựng sa bàn 3D và digital twin của KCN Sông Khoai. Sa bàn lấy quy hoạch sử dụng đất làm nền. Lô đã xây được dựng đúng hiện trạng. Lô chưa xây được dựng theo quy hoạch, có ghi chú "Demo".

Mỗi mục dưới đây ghi rõ dữ liệu đó dùng để làm gì. Nếu chưa có đúng định dạng mong muốn, có thể gửi theo mức "tối thiểu chấp nhận".

Bản Excel để theo dõi tiến độ (có cột trạng thái, người phụ trách, ngày nhận): `docs/songkhoai-du-lieu-can-xin.xlsx`, sinh bằng `scripts/make_songkhoai_data_request_xlsx.py`. Sửa nội dung thì sửa cả hai.

## Mức 1: cần có để sa bàn đúng hiện trạng

| # | Dữ liệu | Dùng để làm gì | Định dạng mong muốn | Tối thiểu chấp nhận |
|---|---|---|---|---|
| 1 | **Danh sách lô và tình trạng**: mã lô, diện tích, tình trạng (trống, đã ký, đang xây, đang vận hành), năm đưa vào vận hành | Xác định lô nào dựng theo hiện trạng, lô nào là "Demo". Hiện chỉ suy ra được từ ảnh. | Excel, mỗi lô một dòng | Bản đồ phân lô có tô màu theo tình trạng (PDF) |
| 2 | **Bảng đối chiếu mã lô** giữa hệ thống của Amata và quy hoạch phân khu | Ghép đúng số liệu của Amata vào từng lô trên sa bàn. Trong quy hoạch có 108 lô chưa có ký hiệu. | Excel 2 cột: mã Amata, mã quy hoạch | Bản đồ phân lô có ghi mã lô (PDF) |
| 3 | **Tổng mặt bằng hiện trạng (hoàn công)** toàn khu: ranh lô, nhà xưởng đã xây, đường, hồ, kênh | Vẽ đúng vị trí và kích thước công trình. Ảnh vệ tinh hiện có chỉ đạt khoảng 4,5 m/điểm ảnh. | DWG có toạ độ (ghi rõ hệ toạ độ VN-2000 hoặc WGS84) | PDF tổng mặt bằng có tỉ lệ |
| 4 | **Hồ sơ các công trình hạ tầng chính**: Trạm XLNT số 1 và 2, Trạm xử lý nước cấp số 1 và 2, Trạm biến áp 110 kV Amata 1 và 2, Văn phòng Amata, các trạm bơm, đê và cống chống lũ | Dựng các công trình này ở mức chi tiết cao: bể, máy biến áp, khung giàn, nhà điều hành | Mô hình 3D (IFC, Revit, SketchUp hoặc GLB) | Bản vẽ mặt bằng, mặt đứng, mặt cắt có kích thước (DWG hoặc PDF) |
| 5 | **Ảnh drone mới nhất**: ảnh chụp thẳng đứng toàn khu và ảnh chụp chéo các công trình hạ tầng | Cập nhật hiện trạng. Ảnh chụp chéo có toạ độ còn dùng để dựng mô hình 3D tự động. | Ảnh trực giao (orthophoto) GeoTIFF; ảnh gốc JPG còn dữ liệu GPS | Ảnh JPG gốc từ drone, không chỉnh sửa |

## Mức 2: nên có để sa bàn chi tiết và đầy đủ

| # | Dữ liệu | Dùng để làm gì | Định dạng mong muốn | Tối thiểu chấp nhận |
|---|---|---|---|---|
| 6 | **Thông số nhà xưởng đã xây** (từ giấy phép xây dựng): chiều cao, số tầng, kiểu mái, diện tích xây dựng | Dựng đúng chiều cao. Hiện đang lấy mặc định 8–13 m. | Excel theo mã lô | Bản sao trang thông số trong giấy phép xây dựng |
| 7 | **Ranh các giai đoạn 1–5** và các đợt cho thuê đất | Tô màu sa bàn theo giai đoạn và tỷ lệ lấp đầy. Hiện chỉ căn được gần đúng từ ảnh trong brochure. | DWG hoặc Shapefile | PDF có tỉ lệ |
| 8 | **Vị trí các điểm vận hành**: cổng, bãi đỗ xe (số chỗ), camera, trạm cứu hoả, đầu báo cháy, trạm cân, nhà bảo vệ | Hiện trên sa bàn và twin. Các mục An ninh, Giao thông hiện đang ghi "Chưa có dữ liệu". | Excel có toạ độ, hoặc DWG | Đánh dấu trên tổng mặt bằng (PDF) |
| 9 | **Mặt bằng cảnh quan và cây xanh** đã trồng: vị trí, loại cây, thảm cỏ | Dựng lô cây xanh đúng mật độ thực tế (thảm cỏ hay cây kín) | DWG | Ảnh chụp các dải cây xanh |
| 10 | **Tên và logo doanh nghiệp được phép hiển thị** trên từng lô | Ghi nhãn trên sa bàn | Excel và file logo (PNG hoặc SVG) | Danh sách tên doanh nghiệp theo lô |

## Mức 3: để twin dùng số liệu thật (không bắt buộc cho sa bàn)

| # | Dữ liệu | Dùng để làm gì | Định dạng mong muốn | Tối thiểu chấp nhận |
|---|---|---|---|---|
| 11 | **Điện tiêu thụ** theo trạm biến áp và theo lô | Thay số liệu mô phỏng ở mục Năng lượng | API hoặc file xuất định kỳ | Excel theo tháng, 12 tháng gần nhất |
| 12 | **Nước cấp, nước thải và quan trắc** đầu vào, đầu ra XLNT (COD, BOD₅, TSS, pH, lưu lượng) | Thay số liệu mô phỏng ở mục Môi trường | API của trạm quan trắc tự động | Báo cáo quan trắc định kỳ (PDF hoặc Excel) |
| 13 | **Luồng camera** hoặc hệ thống SCADA | Hiện camera thật trong twin | Luồng RTSP hoặc HLS, kèm quyền truy cập | Không có |

## Mức 4: quyền sử dụng

| # | Nội dung | Lý do |
|---|---|---|
| 14 | Cho phép dùng ảnh drone và ảnh trong brochure trên website amatavn.com | Ảnh dùng để xác định hiện trạng và làm ảnh tham khảo trên sa bàn |
| 15 | Cho phép dùng tour VR360 (khaosat.datvangvietnam.net/amata): ảnh 360 và video. Tour này do đơn vị khác thực hiện, cần cho biết đầu mối liên hệ. | Ghim ảnh 360 và phát video drone trên sa bàn |
| 16 | Phạm vi được phép công bố: nội bộ, trình diễn với khách hàng, hay công khai | Quyết định cách ẩn tên doanh nghiệp và số liệu |

## Đã có, không cần cung cấp lại

- Quy hoạch sử dụng đất, ranh giới, giao thông và hạ tầng kỹ thuật theo quy hoạch phân khu (CSDL `kcnsongkhoai`, 46 lớp bản đồ)
- Tour VR360 tháng 10/2025: 18 ảnh 360, 12 video
- Ảnh drone tháng 05/2026 và brochure 2026 trên amatavn.com
- Thông số hạ tầng công bố: TBA 1 là 189 MVA, TBA 2 là 126 MVA; cấp nước 27.000 m³/ngày; XLNT 16.000 m³/ngày
- Các quyết định và giấy phép đã công khai trên amatavn.com

## Cách gửi

- Đặt tên file theo mã lô khi có thể, ví dụ `CN-XL-09_GPXD.pdf`.
- Với bản vẽ có toạ độ, ghi rõ hệ toạ độ và kinh tuyến trục.
