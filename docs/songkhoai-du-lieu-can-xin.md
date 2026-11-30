# KCN Sông Khoai (Amata City Hạ Long): dữ liệu đề nghị cung cấp

Mục đích: dựng bản sao 3D KCN Sông Khoai. Lô đã xây được dựng đúng hiện trạng, lô chưa xây dựng theo quy hoạch (ghi "Demo"). Chưa có định dạng mong muốn thì gửi theo cột "Tối thiểu chấp nhận".

Bản Excel theo dõi: `docs/songkhoai-du-lieu-can-xin.xlsx`, sinh bằng `scripts/make_songkhoai_data_request_xlsx.py`. Sửa nội dung thì sửa cả hai.

| # | Mức | Dữ liệu | Dùng để làm gì | Định dạng mong muốn | Tối thiểu chấp nhận |
|---|---|---|---|---|---|
| 1 | Cần | **Tổng mặt bằng hiện trạng (hoàn công)** toàn khu: ranh lô, đường, hồ, kênh, cổng, bãi xe; từng công trình đã xây kèm chiều cao, số tầng (theo giấy phép xây dựng) | Đặt đúng vị trí, kích thước và chiều cao công trình | DWG có toạ độ (ghi rõ hệ toạ độ) | PDF có tỉ lệ |
| 2 | Cần | **Bản đồ quy hoạch điều chỉnh 2025** (QĐ 158/QĐ-BQLKKT và QĐ 482), các lớp xem bên dưới | Làm nền ranh lô. Dữ liệu đang dùng là bản trước điều chỉnh (714 ha, bản mới 686,82 ha) | Shapefile/GeoPackage hoặc DWG có toạ độ | PDF có tỉ lệ |
| 3 | Cần | **Bản vẽ tất cả công trình hạ tầng**, càng đầy đủ càng tốt: Trạm XLNT số 1 và 2, Trạm xử lý nước cấp số 1 và 2, TBA 110 kV Amata 1 và 2, văn phòng Amata, các trạm bơm, hồ điều hoà, đê và cống chống lũ. Gồm cả công trình đã có giấy phép xây dựng (giấy phép chỉ có kích thước tổng) | Dựng chi tiết bể, đường ống, máy biến áp, khung giàn, nhà điều hành | Mô hình 3D (IFC, Revit, SketchUp hoặc GLB), kèm hồ sơ hoàn công DWG | Mặt bằng, mặt đứng, mặt cắt có kích thước (DWG hoặc PDF) |
| 4 | Nên có | **Mô hình hoặc hồ sơ hoàn công từng nhà máy đã xây** (nếu Amata có hoặc xin được từ doanh nghiệp) | Dựng chi tiết nhà xưởng: kiểu mái, mặt đứng, công trình phụ trong lô | Mô hình 3D (IFC, Revit, SketchUp hoặc GLB) | Mặt bằng, mặt đứng có kích thước (DWG hoặc PDF) |
| 5 | Nên có | **Ảnh drone mới**: ảnh trực giao toàn khu, ảnh chụp chéo các công trình hạ tầng | Xác định lô đã xây và lô "Demo"; cập nhật hiện trạng; dựng mô hình 3D từ ảnh | GeoTIFF; ảnh gốc JPG còn GPS | Ảnh JPG gốc |

Các lớp cần trong bản đồ quy hoạch điều chỉnh 2025 (mục 2):

- Ranh giới quy hoạch
- Sử dụng đất: ranh lô, ký hiệu lô, chức năng, diện tích, mật độ xây dựng, tầng cao, chỉ giới xây dựng
- Giao thông: tim đường, lòng đường, vỉa hè, dải phân cách, chỉ giới đường đỏ, mặt cắt ngang, bãi đỗ xe
- San nền, thoát nước mưa: cao độ san nền, mạng lưới cống, hồ điều hoà, kênh, mặt nước, trạm bơm, đê
- Cấp nước: mạng lưới, trụ cứu hoả, trạm cấp nước
- Thoát nước thải: mạng lưới, trạm bơm, trạm XLNT
- Cấp điện, chiếu sáng: trạm biến áp, đường dây, mạng chiếu sáng
- Thông tin liên lạc: mạng lưới, công trình
- Cây xanh, mặt nước

Chưa cần lúc này: số liệu điện, nước, quan trắc, camera.

Đặt tên file theo STT hoặc mã lô, ví dụ `1_TongMatBang.dwg`, `CN-XL-09_GPXD.pdf`.

## Đã có, không cần gửi lại

- Quy hoạch phân khu: sử dụng đất, giao thông, hạ tầng kỹ thuật (CSDL `kcnsongkhoai`)
- Tour VR360 10/2025, ảnh drone 05/2026, brochure 2026
- QĐ quy hoạch chi tiết 1/500; văn bản QĐ 158 và QĐ 482 (không kèm bản đồ)
- GPXD TBA 110 kV Amata 2 (HT-06); GPXD và nghiệm thu Trạm xử lý nước số 1 (HT-02)
