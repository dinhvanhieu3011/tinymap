# Demo Digital Twin KCN Phú Hà — thiết kế

Ngày: 2026-10-25 · Trạng thái: chờ duyệt

## 1. Mục đích

Bản demo "trung tâm điều hành KCN" để trình chiếu cho **sếp và đối tác ban quản lý KCN**, chạy trên **laptop**. Người xem phải *thấy* được khu công nghiệp "sống": số liệu nhảy theo thời gian, lô đổi trạng thái, cảnh báo bật lên, bấm vào là bay tới. Mục tiêu là đối tác muốn đi bước tiếp (thí điểm trên khu thật của họ), không phải một hệ thống vận hành thật.

Dữ liệu: dùng tạm quy hoạch **Phú Hà** đã có sẵn trong app (`src/assets/phuha.json`, `phuha-hatang.json`; 49 lô, trong đó 14 lô công nghiệp/kho bãi, có mã lô `kyhieu`).

## 2. Mục tiêu / Không làm / Thất bại nếu

**Mục tiêu**
1. Mỗi quy hoạch một bộ dữ liệu riêng; nhập lại file SHP của cùng quy hoạch thì tự thay thế.
2. Danh mục mẫu nhà, mẫu cây có hình ảnh; gán mẫu theo loại đất.
3. Bấm vào đối tượng (lô, nhà, cây) để xem và đổi mẫu / thông số; lưu vào bộ dữ liệu quy hoạch.
4. Giả lập số liệu realtime nhiều nhóm (mục 5), hiển thị kiểu "big screen" (mục 6).

**Không làm lần này**
- Nhập CAD (.dwg/.dxf).
- Nối hệ thống thật (IoT, ERP, camera thật). Chỉ tách chỗ lấy dữ liệu để sau này thay.
- Màn hình ghép, liên kết nhiều màn hình, lưới 16 camera.
- Module sản xuất / kho bên trong từng nhà máy (ban quản lý nhìn cấp khu).
- Phân quyền, nhiều người dùng, máy chủ.

**Thất bại nếu (dù chạy được)**
- Giật, lag trên laptop lúc demo.
- Số liệu vô lý trước mặt người trong ngành (vd. lấp đầy 140%, COD âm, điện mặt trời phát ban đêm, lô trống mà có điện tiêu thụ lớn).
- Bảng số liệu che hết cảnh 3D, chữ quá nhỏ trên màn laptop.
- Lỗi/màn trắng giữa buổi demo; phụ thuộc mạng ở bước quan trọng.

## 3. Ràng buộc

- Giữ kiến trúc hiện có: chạy hoàn toàn trên trình duyệt, không máy chủ, build ra một file `dist/index.html` (esbuild). JS thuần + three.js + Leaflet, không thêm framework UI.
- Lưu trữ trong IndexedDB của trình duyệt (app đã dùng `tinymap-landuse`).
- Laptop 16:9, khoảng 1366×768 đến 1920×1080; card đồ hoạ tích hợp.
- Dữ liệu giả lập phải **có định** theo hạt giống (cùng lô ra cùng doanh nghiệp, cùng mức điện…) nhưng **biến thiên theo giờ trong ngày** cho hợp lý.
- Tiếng Việt toàn bộ giao diện.

## 4. Bộ dữ liệu cho từng quy hoạch

- Mỗi quy hoạch là một bản ghi trong IndexedDB, khoá bằng `id` quy hoạch. Bản ghi gồm: dữ liệu gốc (GeoJSON lô, đường, hạ tầng), cột phân loại, **phần chỉnh tay** (overrides), danh mục mẫu đang dùng, cấu hình giả lập.
- `id` quy hoạch: tên file đã bỏ phần đuôi và hậu tố phiên bản (vd. `PhuHa_v2.zip` → `phuha`), người dùng sửa được khi nhập. *(Quyết định của Claude.)*
- **Nhập lại cùng `id`**: thay toàn bộ dữ liệu gốc; **giữ phần chỉnh tay** của lô có mã (`kyhieu` hoặc cột mã lô dò được) vẫn còn trong file mới; bỏ chỉnh tay của lô không còn. Báo ngắn: "Đã thay N lô, giữ chỉnh sửa của M lô, bỏ K". *(Quyết định của Claude, người dùng không phản đối.)*
- Có danh sách quy hoạch đã lưu để chuyển qua lại, xoá.
- Xuất / nhập cả bộ dữ liệu ra file `.json` để mang sang máy khác (dự phòng cho laptop demo). *(Quyết định của Claude.)*

## 5. Số liệu giả lập

Tất cả do một bộ giả lập (`sim`) sinh ra, mỗi giây cập nhật một nhịp, sinh từ hạt giống quy hoạch + giờ hiện tại (hoặc giờ đang tua). Mọi màn đọc qua một giao diện chung để sau thay bằng nguồn thật.

| Nhóm | Chỉ số |
|---|---|
| Cho thuê đất | Trạng thái lô (trống / giữ chỗ / đàm phán / đã ký / đang xây / hoạt động), diện tích, giá thuê USD/m², doanh nghiệp, ngành, quốc gia, vốn, ngày hết hạn HĐ, % tiến độ xây, số lao động; toàn khu: tỉ lệ lấp đầy, doanh thu |
| Năng lượng | Tải từng trạm biến áp (%), điện tiêu thụ theo lô và toàn khu; điện mặt trời phát theo vị trí mặt trời thật (`sun.js`) |
| Nước, nước thải | Lưu lượng cấp, áp lực; trạm XLNT: lưu lượng, pH, COD, BOD, TSS so ngưỡng QCVN 40 |
| Môi trường | Nhiệt độ, mưa từ Open-Meteo (thật, có sẵn); AQI, PM2.5, tiếng ồn giả lập |
| KNK | tCO₂e theo lô và toàn khu, Scope 1/2/3; Scope 2 = điện × hệ số lưới; giảm nhờ điện mặt trời; cờ "thuộc diện kiểm kê bắt buộc" (≥ 3.000 tCO₂e/năm hoặc ≥ 1.000 TOE/năm) và đếm ngược hạn nộp 31/3 |
| Giao thông | Xe / container mỗi giờ qua cổng, thời gian chờ, chỗ trống bãi đỗ; mật độ theo giờ cao điểm như mô phỏng xe hiện có |
| An ninh, PCCC | Camera hoạt động / mất tín hiệu, báo khói/cháy theo lô |
| Nhân lực | Công nhân trong ca theo lô và toàn khu |
| Sự kiện | Dòng cảnh báo liên tục, mỗi sự kiện có mức (đỏ / cam / xanh), vị trí, trạng thái xử lý (mới → tiếp nhận → đã xử lý) |

Quy tắc hợp lý tối thiểu: lô trống không có điện/lao động/phát thải; mặt trời = 0 ban đêm; tải và giao thông có đỉnh 7–8h, 17–18h; chỉ tiêu nước thải dao động quanh ngưỡng và thỉnh thoảng vượt để sinh cảnh báo.

Hệ số phát thải lưới điện: dùng giá trị trong cấu hình, mặc định 0,66 tCO₂/MWh, **cần xác nhận lại theo công bố mới nhất của Bộ TN&MT** trước buổi demo. Ngưỡng kiểm kê bắt buộc cũng cần đối chiếu NĐ 119/2025.

## 6. Giao diện (bản phác v3 đã duyệt)

Tham khảo phong cách Tuguan (ảnh `theme02/05/06`). Bố cục cho laptop 16:9:

- **Cảnh 3D kín màn hình**; nền xanh đậm, hiệu ứng phát sáng nhẹ.
- **Thanh tiêu đề**: "KCN PHÚ HÀ · DIGITAL TWIN" phát sáng ở giữa; trái: tên màn; phải: thời tiết, đồng hồ lớn.
- **Thanh chuyển cấp nhìn** dưới tiêu đề: Toàn khu / Phân khu / Lô (máy quay bay tới). *(Bỏ Tỉnh / Vùng của bản phác vì không có dữ liệu ngoài khu — quyết định của Claude.)*
- **Hai cột bảng nổi bán trong suốt**, mỗi bên tối đa 3 bảng, chữ số lớn. Trái: Cho thuê đất, Năng lượng, Điện mặt trời. Phải: Nước thải, KNK, Giao thông / Camera.
- **Menu module** (Tổng quan, Cho thuê, Năng lượng, Môi trường, KNK, An ninh, Giao thông): đổi nội dung hai cột bảng và **cách tô màu lô** trên 3D (vd. tab Cho thuê tô theo trạng thái lô, tab KNK tô theo mức phát thải).
- **Ghim điểm (POI)** trên 3D cho trạm biến áp, trạm XLNT, cổng, camera, sự kiện đang mở.
- **Dải đáy**: dòng cảnh báo chạy + **thanh tua lại 24 giờ** (kéo để xem lại số liệu, cảnh báo, ngày/đêm; nút về "trực tiếp").
- **Nút ẩn/hiện toàn bộ bảng** để khoe 3D; **nút "Tự chạy"**: máy quay bay vòng qua các điểm chính, tự mở thẻ lô và cảnh báo, dừng khi người dùng chạm chuột. *(Người dùng đồng ý cả hai cách dẫn.)*
- **Camera**: một ô nhỏ ở góc, bấm phóng to; nội dung là video/ảnh mẫu đóng gói sẵn. Bấm cảnh báo → bay tới vị trí + mở camera gần nhất.
- Màn hình bản đồ 2D / công cụ vẽ hiện tại vẫn giữ; demo twin là một chế độ riêng vào từ nút "Twin" (hoặc tự vào khi mở quy hoạch Phú Hà).

## 7. Danh mục mẫu và chỉnh sửa đối tượng

- **Mẫu nhà**: nhà xưởng mái tôn, nhà kho, nhà điều hành văn phòng, nhà dịch vụ, trạm kỹ thuật… Mỗi mẫu: tên, ảnh minh hoạ, số tầng, chiều cao tầng, màu tường/mái, lùi ranh, mật độ xây. Mặc định sinh từ kiểu dựng hiện có trong `landuse.js`.
- **Mẫu cây**: các dáng tán có sẵn (3 dáng, phượng, bằng lăng) + thêm vài loại phổ biến trong KCN (sao đen, keo, cau). Mỗi mẫu: tên, ảnh, chiều cao, màu tán, mật độ.
- **Ảnh minh hoạ**: chụp tự động từ chính mô hình 3D của mẫu (render nhỏ) để không phụ thuộc ảnh bên ngoài; người dùng có thể thay bằng ảnh tải lên. *(Quyết định của Claude.)*
- **Bảng cấu hình**: bảng loại đất → mẫu nhà, mẫu cây, dạng lưới thẻ có ảnh.
- **Bấm đối tượng**: bấm lô → thẻ lô (mã, loại đất, diện tích, số liệu giả lập, doanh nghiệp) + nút "Sửa": đổi mẫu nhà, số tầng, mẫu cây, trạng thái cho thuê, tên doanh nghiệp. Bấm nhà / cây → đổi mẫu riêng cho đúng đối tượng đó. Đổi xong dựng lại chỉ phần liên quan, lưu vào phần chỉnh tay của quy hoạch.

## 7b. Các điểm đã chốt sau vòng đọc thử

- **Chế độ twin chỉ chạy cho Phú Hà** (người dùng chốt). Tiêu đề, ghim hạ tầng, giả lập điện/nước bám vào `phuha-hatang.json` (`tba`, `xlnt`, `trambom`…). Không cần dự phòng cho quy hoạch khác. Mục 4 (bộ dữ liệu, nhập lại) vẫn làm chung, nhưng chế độ twin chỉ bật với `id = phuha`.
- **Nhập lại Phú Hà** *(quyết định của Claude)*: chấp nhận file SHP (.zip) hoặc GeoJSON có cùng cột `kyhieu`. Lớp hạ tầng (`phuha-hatang.json`) giữ nguyên, không nhập lại lần này. Kiểm thử mục 9 dùng chính `phuha.json` sửa vài lô làm "bản mới".
- **Phân khu** *(quyết định của Claude)*: nhóm theo tiền tố `kyhieu` (CN = công nghiệp, CX = cây xanh, MN = mặt nước, DV = dịch vụ, HTKT = hạ tầng…). Không cần công cụ vẽ phân khu.
- **Lô cho thuê** *(quyết định của Claude)*: chỉ lô CN và DV có trạng thái cho thuê. **Chỉnh tay là nguồn đúng**: đổi trạng thái/doanh nghiệp thì điện, lao động, phát thải tính lại ngay; khi tua lại 24 giờ, dùng trạng thái hiện tại cho cả 24 giờ (không giả lập lịch sử hợp đồng).
- **Cổng, camera, bãi đỗ, đầu báo cháy** *(quyết định của Claude)*: đặt tay bằng toạ độ ghi trong một file JSON đi kèm Phú Hà; không làm công cụ đặt đối tượng.
- **Video camera** *(quyết định của Claude)*: dùng vài ảnh tĩnh nén nhỏ, chuyển cảnh nhẹ + nhãn "LIVE" + đồng hồ chạy; vẫn giữ một file `dist/index.html`.
- **Mạng hôm demo** *(chưa có câu trả lời; mặc định của Claude)*: giả định có mạng. Thời tiết lưu lần lấy gần nhất làm dự phòng; nền bản đồ thiếu thì chỉ hiện nền tối. Nếu chắc chắn không có mạng, cần thêm việc đóng gói ảnh nền khu Phú Hà.
- **Hiệu ứng phát sáng** *(quyết định của Claude)*: không dùng hậu kỳ bloom; giả bằng vật liệu tự phát sáng + CSS để giữ khung hình trên card tích hợp.
- **Phong cách**: bản phác chốt ở [2026-10-25-kcn-twin-layout-v3.html](2026-10-25-kcn-twin-layout-v3.html) (cùng thư mục); ảnh Tuguan tham khảo: `https://www.tuguan.net/en/img/industry/smart-factory/theme02.jpg`, `theme05.jpg`, `theme06.jpg`.

## 8. Phần để người làm tự quyết

- Cấu trúc file / module mới, tên hàm, định dạng chính xác của bản ghi IndexedDB.
- Thư viện biểu đồ: ưu tiên vẽ tay SVG/Canvas đơn giản; chỉ thêm thư viện nếu thật cần.
- Cách dựng lại cục bộ khi sửa một lô.
- Nội dung video/ảnh camera mẫu (miễn có bản quyền dùng được).
- Kịch bản điểm dừng của "Tự chạy".
- Chia việc thành bước và thứ tự làm (gợi ý: bộ dữ liệu → giả lập → giao diện big screen → bấm sửa + danh mục mẫu → tua lại → tự chạy).

## 9. Kiểm thử

- Mở rộng `test/run.mjs` (Chromium headless): mở Phú Hà, vào chế độ twin, chụp màn hình, không lỗi console; nhập lại cùng file → số lô chỉnh tay giữ đúng.
- Kiểm tra quy tắc hợp lý của giả lập bằng một file self-check nhỏ (assert) chạy qua 24 giờ.
- Thử trên đúng laptop sẽ dùng demo: ≥ 30 khung hình/giây ở chế độ Tổng quan.
