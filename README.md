# Tiny Map

Vẽ một khu trên bản đồ, bấm **Dựng khu này**, trình duyệt tự tải dữ liệu miễn phí và dựng thành mô hình 3D: nhà, đường, cầu vượt, sông hồ, công viên, cây, xe chạy, đèn đường, ngày/đêm theo vị trí mặt trời thật.

Không có máy chủ riêng. Mọi yêu cầu đi thẳng từ trình duyệt tới các nguồn công khai.

## Chạy thử

Cách nhanh nhất: mở `dist/index.html` bằng Chrome/Edge/Firefox (bấm đúp là được, file đã gói sẵn mọi thứ).

Nếu muốn sửa mã:

```bash
npm install
npm run dev      # http://localhost:5173, tự đóng gói lại mỗi lần tải trang
npm run build    # xuất dist/index.html (một file duy nhất, ~1 MB)
```

Kiểm thử:

```bash
npm test                          # kiểm thử lõi (node --test "test/*.test.mjs")
npm run build && npm run test:e2e # chế độ twin trên Chromium headless, ảnh chụp ở test/out/
npx playwright install chromium   # chỉ khi máy chưa có trình duyệt cho Playwright
```

Đưa lên mạng: chép `dist/index.html` lên GitHub Pages, Netlify, Cloudflare Pages hay bất kỳ hosting tĩnh nào.

## Nguồn dữ liệu

| Nguồn | Lấy gì | Ghi chú |
|---|---|---|
| OpenStreetMap qua **Overpass API** | Nhà vẽ tay (số tầng, chiều cao, màu, kiểu mái nếu có), đường, đường sắt, sông, hồ, công viên, đình chùa, di tích, tường rào | Hỏi `overpass-api.de` trước. Quá 7 giây chưa trả lời (hoặc lỗi) thì hỏi thêm `overpass.private.coffee` và `maps.mail.ru`, máy nào trả trước thì dùng, các yêu cầu còn lại bị huỷ. |
| **Open Buildings** (Google + Microsoft, bản gộp của VIDA) trên `data.source.coop` | Đường viền nhà dò từ ảnh vệ tinh, kèm độ tin cậy | File GeoParquet chia theo nước và theo ô S2 cấp 6, mỗi file tới vài GB. App chỉ đọc phần chân file và đúng những nhóm dòng / trang có `bbox` giao với khu đã vẽ (yêu cầu HTTP Range, thư viện hyparquet). |
| **Nominatim** | Tên khu (vd. “Khương Thượng, Đống Đa”) và mã nước để biết đọc thư mục Open Buildings nào | Cũng dùng cho ô tìm địa điểm. |
| Open-Meteo (thêm) | Nhiệt độ, mưa, mây theo giờ cho thẻ thời tiết | Không bắt buộc; lỗi thì app vẫn chạy. |

Nền bản đồ 2D là ảnh CARTO Dark Matter (dữ liệu OSM).

## Ghép hai nguồn nhà

- Nhà OSM luôn được giữ (ưu tiên).
- Nhà Open Buildings bị bỏ nếu:
  - độ tin cậy dưới **0,7** (nhà Microsoft không có độ tin cậy nên được giữ);
  - **trùng chỗ nhà OSM** (tâm nằm trong nhà OSM, tâm nhà OSM nằm trong nó, hoặc quá nửa số đỉnh nằm trong nhà OSM);
  - nằm **trên lòng đường** (tâm cách tim đường dưới nửa bề rộng đường; không tính cầu vượt vì nhà có thể nằm dưới cầu);
  - nằm **trên mặt nước** (trong vùng nước, hoặc cách tim sông/kênh dưới nửa bề rộng).

Bấm vào thẻ thông tin góc trên trái để xem số nhà bị bỏ theo từng lý do. Bấm vào một ngôi nhà để xem nó đến từ nguồn nào.

## Bảng chỉnh mật độ (nút thanh trượt ở góc trên phải)

- **Mật độ nhà** (mặc định 70%): lấp đất trống bằng nhà ống ước tính, trước hết dọc mặt phố (mặt tiền 3,6–6 m, sâu 9–20 m, đường lớn có nhà cao hơn), sau đó nhà nhỏ trong ngõ, chừa lối đi. Không lấn đường, sông hồ, công viên, đường ray hay nhà có thật. Kéo về **0** thì chỉ còn nhà OSM và Open Buildings. Nhà lấp đầy được ghi riêng trên thẻ thông tin, bấm vào sẽ thấy dòng “Nhà lấp đầy (ước tính)”.
- **Cây xanh** (mặc định 75%): cây vỉa hè, hai hàng ven sông/hồ, cây trong công viên và trong sân. Có ba dáng tán, thỉnh thoảng có cây phượng đỏ, bằng lăng tím. 0 = chỉ cây có trong OSM.
- **Cột đèn đường**: cột cao dọc đường xe (đường lớn đèn hai bên, đường nhỏ so le, cả trên cầu), cột thấp dọc lối đi bộ. Ban đêm bóng đèn sáng và toả quầng cam xuống mặt đường.

Thay đổi được áp dụng ngay mà không tải lại dữ liệu, và được nhớ cho lần sau.

## Tìm địa chỉ bằng Goong (tuỳ chọn)

Có khoá REST API của [Goong](https://goong.io) thì ô tìm kiếm gợi ý địa chỉ Việt Nam chi tiết (số nhà, ngõ), và tên khu lấy theo phường/xã, quận/huyện của Goong. Không có khoá thì dùng Nominatim như cũ.

- Nhập khoá trong bảng chỉnh (nút thanh trượt góc trên phải); khoá lưu trong trình duyệt đó.
- Hoặc gắn sẵn khi build: `GOONG_KEY=... npm run build` (khoá không nằm trong mã nguồn).
- Khoá miễn phí: 1.000 yêu cầu/ngày. Vì app chạy trên trình duyệt nên khoá nhìn thấy được: **hãy giới hạn khoá theo tên miền** trong trang quản lý của Goong.

## Bản đồ quy hoạch / sử dụng đất (Shapefile)

Bấm nút lớp (hình chồng giấy) trên bản đồ hoặc kéo thả file `.zip` Shapefile (hoặc bộ `.shp` + `.dbf` + `.prj` + `.cpg`). File chỉ được đọc trong trình duyệt, không gửi đi đâu, và cần nạp lại khi tải lại trang.

- App tự tìm cột loại đất (vd. `loaiDat`, `MDSD`), có thể đổi trong chú giải. Phân loại theo chữ tiếng Việt và ký hiệu kiểu TT 04/2022/TT-BXD (`DAT_O_`, `DAT_SX_`, `DAT_HTKT_`...).
- Mỗi loại dựng một kiểu: nhà ở → dãy liền kề quay ra đường + nhà vườn; tái định cư/NOXH lô lớn → chung cư 9–12 tầng; hỗn hợp lô lớn → tháp 15–26 tầng; công nghiệp → nhà xưởng mái tôn lùi 8 m khỏi ranh; trường học → dãy nhà tường vàng mái ngói quanh sân; y tế, dịch vụ công cộng, hạ tầng kỹ thuật → khối nhà tương ứng; điện mặt trời → hàng tấm pin nghiêng về hướng Nam; bãi đỗ → xe đỗ; cây xanh, cách ly, sông hồ → mảng xanh, rừng cây, mặt nước.
- Khe giữa các lô được coi là đường quy hoạch (mặt nhựa, có cây và cột đèn dọc mép lô).
- Nhà OSM và Open Buildings vẫn được giữ và ưu tiên; quy tắc ghép không đổi. Công trình dựng theo quy hoạch là **ước tính** (bấm vào sẽ thấy “Theo quy hoạch: …”) và thể hiện quy hoạch, không phải hiện trạng.
- **Dựng cả khu**: nút trong chú giải tự vạch đường bao theo các lô (khép các khe đường ≤ 60 m, lấy khối liền lớn nhất) rồi dựng toàn bộ. Khi có bản đồ quy hoạch, giới hạn diện tích là 40 km² (khu phố thường vẫn 6 km²). Khu lớn tự giảm chi tiết (tán cây ít đa giác, không đổ bóng thân cây) để chạy mượt.
- **Giao lộ**: các nút sát nhau (hoặc nối bằng đoạn ngắn hơn bề rộng đường) được gộp thành một giao lộ; đường dẫn vào kết thúc đúng tâm giao lộ, được cắt lùi, có vạch qua đường, và mặt giao lộ là đa giác bao khít các mép đường (không vạch kẻ). Đầu cụt của đường quy hoạch cách đường OSM ≤ 35 m được nối vào đường đó để xe chạy liên thông.
- **Đường quy hoạch có xe chạy**: tim đường được dò từ khe giữa các lô (làm mảnh vùng trống, đo bề rộng bằng khoảng cách tới mép lô, bỏ nhánh cụt ngắn). Đường này có vạch kẻ, vỉa hè, cây, cột đèn và xe chạy. Khu có đất công nghiệp dùng tỉ lệ xe riêng: nhiều xe tải và đầu kéo container (container nhiều màu hãng tàu), xe lớn ưu tiên đường lớn.
- File phải ở WGS84, hoặc có `.prj` (vd. VN-2000) để chuyển đổi. File không có tầng cao nên chiều cao vẫn ước theo loại đất.

## Dựng dần và bản đồ nền

- Cảnh 3D không dựng hết một lúc: nhà, cây, đèn, pin mặt trời, xe đỗ được chia theo ô (300–700 m) và dựng dần từ chỗ đang nhìn ra ngoài, mỗi khung hình chỉ tốn khoảng 10 ms. Kéo bản đồ tới đâu, ô ở đó được ưu tiên. Ô ở xa tự ẩn chi tiết nhỏ (cột đèn, bồn nước, xe đỗ, một nửa số cây) để nhẹ máy; quầng đèn ban đêm vẫn hiện.
- Ngoài khu, mặt đất được phủ bản đồ nền (mờ dần ở rìa, tối theo ban đêm) và bản đồ 2D cũng đổi theo. Chọn trong bảng chỉnh: vệ tinh Esri, bản đồ sáng/tối CARTO, **Google vệ tinh / Google bản đồ** hoặc không có nền.
- **Đường dẫn ô ảnh tuỳ chỉnh (XYZ)**: dán đường dẫn có `{x}`, `{y}`, `{z}` (và tuỳ chọn `{s}`) trong bảng chỉnh để dùng nguồn ảnh khác cho cả 2D và nền 3D. Nền 3D chỉ hiện được nếu máy chủ ảnh cho phép CORS. Người dùng tự chịu trách nhiệm về điều khoản của nguồn ảnh: các đường dẫn nội bộ `mt*.google.com/vt/...` không phải API chính thức và trái điều khoản của Google.
- Google dùng **Map Tiles API** chính thức: cần khoá Google Cloud đã bật Map Tiles API và thanh toán (khác khoá Goong), nhập trong bảng chỉnh. App tạo phiên (session), tải ô ảnh theo phiên, hiện “Google Maps” và dòng bản quyền lấy từ API như chính sách yêu cầu, không lưu trữ ảnh. Khi đăng app công khai nên thay chữ “Google Maps” bằng logo chính thức theo hướng dẫn của Google. Không dùng đường dẫn ảnh Google không chính thức (mt*.google.com) vì trái điều khoản.

## Những gì là ước tính / mô phỏng

- Chiều cao nhà không có trong dữ liệu: ước theo loại nhà và diện tích (nhà ống 2–5 tầng là phổ biến). Mỗi khu luôn ra cùng một kết quả.
- Mái dốc: dùng `roof:shape` nếu có; một phần nhà nhỏ gần chữ nhật được cho mái ngói.
- Xe chạy và lớp giao thông (xanh/cam/đỏ) là **mô phỏng theo giờ** (cao điểm 7–8h, 17–18h), không phải dữ liệu giao thông thật.
- Nhà lấp đầy, cửa sổ sáng đèn, bồn nước inox trên mái, cây, cột đèn là chi tiết sinh ngẫu nhiên có định (cùng khu luôn ra cùng kết quả).

## Cấu trúc mã

```
src/
  main.js                 điều phối: giao diện, tiến độ, thời gian, gọi 3 nguồn
  map2d.js                bản đồ Leaflet + công cụ vẽ chữ nhật / đa giác
  sources/overpass.js     truy vấn + chạy đua máy dự phòng sau 7 s
  sources/openbuildings.js liệt kê file S2, đọc metadata, lọc theo bbox, đọc theo byte
  sources/nominatim.js    tìm địa điểm, tên khu, mã nước
  sources/weather.js      Open-Meteo
  s2.js                   tính mã ô S2 từ toạ độ (chọn file Open Buildings)
  osm.js                  phản hồi Overpass -> lớp nhà/đường/nước/xanh/điểm
  merge.js                quy tắc ghép hai nguồn nhà
  infill.js               lấp đầy chỗ trống bằng nhà ống ước tính
  landuse.js              đọc Shapefile quy hoạch, phân loại đất, dựng theo loại đất
  sources/goong.js        tìm địa chỉ, tên phường qua Goong (khi có khoá)
  scene/                  three.js: vật liệu, dựng hình, xe, mặt trời, cảnh
test/                     dữ liệu giả lập + kiểm thử đầu-cuối bằng Chromium
```

Giấy phép dữ liệu: © OpenStreetMap contributors (ODbL). Open Buildings: Google (CC BY 4.0), Microsoft (ODbL), bản gộp của VIDA. Hãy giữ dòng ghi nguồn trong app khi đăng lên mạng.

Lưu ý: các máy chủ Overpass/Nominatim miễn phí có giới hạn tần suất. App lưu kết quả của mỗi khu trong trình duyệt 3 ngày (IndexedDB) để không phải hỏi lại.
