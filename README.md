# Tiny Map

Vẽ một khu trên bản đồ, bấm **Dựng khu này**, trình duyệt tự tải dữ liệu miễn phí và dựng thành mô hình 3D: nhà, đường, cầu vượt, sông hồ, công viên, cây, xe chạy, đèn đường, ngày/đêm theo vị trí mặt trời thật.

Không có máy chủ riêng. Mọi yêu cầu đi thẳng từ trình duyệt tới các nguồn công khai.

## Chạy thử

Cách nhanh nhất: mở `dist/index.html` bằng Chrome/Edge/Firefox (bấm đúp là được, file đã gói sẵn mọi thứ).

Nếu muốn sửa mã:

```bash
npm install
npm run dev      # http://localhost:5173, tự đóng gói lại mỗi lần tải trang
npm run build    # xuất dist/index.html (một file duy nhất, ~2,5 MB)
```

Kiểm thử:

```bash
npm test                          # kiểm thử lõi (node --test "test/*.test.mjs")
npm run build && npm run test:e2e # chế độ twin trên Chromium headless, ảnh chụp ở test/out/
npm run build && npm run test:e2e:sk # twin KCN Sông Khoai
npx playwright install chromium   # chỉ khi máy chưa có trình duyệt cho Playwright
```

Đưa lên mạng: chép `dist/index.html` lên GitHub Pages, Netlify, Cloudflare Pages hay bất kỳ hosting tĩnh nào.

## Demo digital twin KCN Phú Hà

Màn hình điều hành kiểu trung tâm giám sát, chạy ngay trên cảnh 3D của khu công nghiệp Phú Hà. Chỉ có với bản quy hoạch Phú Hà.

**Cách vào:** bấm nút **KCN Phú Hà** ở thanh trên (nạp quy hoạch, dựng khu rồi tự vào twin). Sau đó nút **Twin** hiện lại để vào lần nữa; **Thoát twin** hoặc Esc để ra.

**Module** (menu giữa trên): Tổng quan, Cho thuê (tô màu lô theo trạng thái), Năng lượng, Môi trường (nước thải đối chiếu QCVN 40), KNK (khí nhà kính), An ninh (camera), Giao thông. Cấp nhìn: Toàn khu / Phân khu / Lô. Dải cảnh báo ở dưới, bấm một cảnh báo thì máy quay bay tới chỗ đó, ô camera đổi sang camera gần nhất, mở thẻ sự kiện ("Đã tiếp nhận" / "Đã xử lý").

### Số liệu là giả lập

**Mọi con số của twin (điện, nước, khí thải, camera, cảnh báo, doanh nghiệp, trạng thái lô) đều là GIẢ LẬP**, sinh có định theo hạt giống (cùng seed + cùng thời điểm ra cùng số, không dùng `Math.random`). Không có cảm biến hay hệ thống thật nào được nối vào. Tên doanh nghiệp chỉ là dữ liệu mẫu.

### Hằng số cần xác nhận trước khi dùng ngoài demo

Khai báo ở `src/twin/sim.js`:

| Hằng số | Giá trị | Ghi chú |
|---|---|---|
| `GRID_EF` | 0,66 tCO₂/MWh | Hệ số phát thải lưới điện. Cố định, chưa theo năm; cần thay bằng hệ số theo công bố mới nhất của Bộ TN&MT. |
| `TOE_PER_MWH` | 0,1543 toe/MWh | Quy đổi điện sang tấn dầu quy đổi. |
| `MANDATORY_T` | 3.000 tCO₂e/năm | Ngưỡng phải kiểm kê khí nhà kính. |
| `MANDATORY_TOE` | 1.000 TOE/năm | Ngưỡng cơ sở sử dụng năng lượng trọng điểm; chính là ngưỡng 1.000 TOE/năm nêu dưới đây (một hằng số, không phải hai ngưỡng). |

Cả bốn đều **chưa được xác nhận**: cần đối chiếu NĐ 06/2022 và NĐ 119/2025 (ngưỡng kiểm kê 3.000 tCO₂e/năm hoặc 1.000 TOE/năm) và hệ số lưới theo công bố mới nhất của Bộ TN&MT. Cột B QCVN 40:2011/BTNMT (`QCVN40`) cũng nên rà lại nếu dùng cho báo cáo thật.

### Chỉnh tay, xuất/nhập

- Bấm một lô (3D) mở thẻ lô, bấm **Sửa**: đổi trạng thái (Trống, Giữ chỗ, Đàm phán, Đã ký, Đang xây, Đang hoạt động), tên doanh nghiệp, số tầng (1–12), mẫu nhà, mẫu cây. Bấm một ngôi nhà thì sửa riêng công trình đó. **Lưu** thì cảnh dựng lại và số liệu tính lại ngay (vd. đặt "Trống" thì điện về 0).
- **Cấu hình mẫu**: bảng mẫu nhà / cây theo loại đất, có ảnh xem trước.
- **Xuất dữ liệu / Nhập dữ liệu** (JSON): xuất toàn bộ chỉnh tay và cấu hình mẫu của quy hoạch; file nhập được kiểm đủ trước khi áp (tối đa 20 MB, chữ từ file chỉ ghi bằng `textContent`).
- Chỉnh tay lưu trong trình duyệt (IndexedDB `tinymap-plans`), mỗi quy hoạch một bản ghi, giữ khi tải lại trang.
- Nhập lại Shapefile **cùng quy hoạch** (cùng mã quy hoạch suy từ tên file, vd. `Phú Hà (3).zip` → `phuha`) thì chỉnh tay được giữ **theo mã lô**; lô không còn trong file mới thì bỏ.

### Xem lại 24 giờ và Tự chạy

- Thanh tua dưới cùng xem lại 24 giờ qua: viền chuyển hổ phách, nhãn "XEM LẠI hh:mm", đồng hồ 3D (ngày/đêm, xe) chạy theo giờ tua. Bấm phát (1 giờ / 2 giây) hoặc **Trực tiếp** để về giờ máy. Trạng thái sự kiện đã xử lý được giữ khi tua.
- **▶ Tự chạy**: máy quay đi qua Tổng quan → lô trống lớn nhất → trạm biến áp tải cao nhất → sự kiện đỏ…, lặp tới khi dừng. Bấm chuột, cuộn hoặc phím bất kỳ (trừ Shift/Ctrl/Alt/Tab) là dừng. Tự chạy không đánh dấu cảnh báo, không bỏ dở form đang sửa (đang mở form thì từ chối và nhắc).

### Phím tắt

| Phím | Tác dụng |
|---|---|
| `H` | Ẩn / hiện các bảng (còn lại tiêu đề, đồng hồ, cảnh báo ẩn) để quay phim. H/Esc bị bỏ qua khi đang gõ trong ô nhập |
| `Esc` | Đóng từng lớp một: dừng Tự chạy → đóng form sửa → thẻ lô / bảng cấu hình → thu ô camera phóng to → thoát twin |

### Khi mất mạng

Twin không cần mạng để chạy. Phông chữ (Be Vietnam Pro, IBM Plex Mono) tải từ Google Fonts; mất mạng thì dùng phông hệ thống thay thế. Thời tiết (Open-Meteo) lưu lại lần gần nhất và hiện kèm "(lần cập nhật hh:mm)"; chưa từng có thì hiện "Chưa có thời tiết". Nền bản đồ ngoài khu (ô ảnh) không tải được thì nền tối, cảnh khu vẫn dựng bình thường.

### Danh sách kiểm trước buổi demo trên laptop

1. Cắm nguồn, tắt chế độ tiết kiệm pin, bật GPU rời nếu có.
2. Mở `dist/index.html` bằng Chrome/Edge, bấm **F11** (toàn màn hình), bấm **KCN Phú Hà**.
3. **Tự đo fps trên đúng máy demo** (mục tiêu ≥ 30 fps ở Tổng quan; bản kiểm thử tự động chỉ ghi fps trên SwiftShader là phần mềm giả GPU nên số rất thấp và không có nghĩa).
4. Kiểm tra mạng: có mạng thì thấy thời tiết thật + nền bản đồ; không có mạng vẫn chạy (xem trên).
5. Thử một vòng: bấm một cảnh báo, bấm một lô, tua về 02:00 rồi **Trực tiếp**, bật **Tự chạy**, phím `H`.
6. Nếu đã chỉnh tay trước đó, xuất JSON làm bản sao dự phòng.

### Cấu trúc `src/twin/`

```
index.js     vào/thoát twin: nhịp 1 giây, tua, phím tắt, thời tiết, nối sim + HUD + cảnh 3D
sim.js       giả lập số liệu KCN theo hạt giống; hằng số GRID_EF, TOE_PER_MWH, ngưỡng, QCVN40
events.js    sinh cảnh báo khi chỉ tiêu chuyển sang vượt ngưỡng; trạng thái Đã tiếp nhận / Đã xử lý
hud.js       khung big screen: tiêu đề, đồng hồ, menu module, bảng, dải cảnh báo, ô camera, thanh tua
hud.css      kiểu của HUD
charts.js    biểu đồ SVG vẽ tay (vành %, cột, đường...)
editor.js    thẻ lô, form sửa lô / công trình, bảng Cấu hình mẫu
catalog.js   mẫu nhà / cây mặc định theo loại đất
store.js     lưu chỉnh tay theo quy hoạch (IndexedDB), xuất / nhập JSON, giữ chỉnh tay khi nhập lại SHP
tour.js      các điểm dừng của Tự chạy
```

### Giới hạn đã biết

- Chỉ có quy hoạch Phú Hà.
- Hình camera là ảnh tĩnh, không phải video.
- Mô phỏng trạng thái lô là tĩnh (do người dùng đặt), không tự diễn biến theo thời gian.
- Không phải CAD / BIM: công trình dựng theo mẫu từ quy hoạch, không có bản vẽ thật.

## Demo digital twin KCN Sông Khoai

Bản sao của twin Phú Hà cho KCN Sông Khoai, mã nguồn riêng ở `src/twin-songkhoai/` (sửa twin này không ảnh hưởng Phú Hà và ngược lại).

**Cách vào:** bấm **KCN Sông Khoai** ở thanh trên: nạp quy hoạch, dựng cả khu rồi tự vào twin. Nút **Lớp Sông Khoai** bật bảng 46 lớp quy hoạch WMS trên bản đồ 2D (cần mạng, lấy từ GeoServer `geo3.cgis.asia`).

**Cảnh 3D theo HIỆN TRẠNG**, không phải nhà mẫu theo quy hoạch. Nguồn: ảnh bản đồ của tour VR360 (`khaosat.datvangvietnam.net/amata`, 10/2025), căn khớp ranh giới CSDL (sai số < 1 px, 4,5 m/px):
- **Nhà xưởng:** 21 khối mái nhận từ ảnh (cụm đã xây phía Tây), cao 8–13 m theo diện tích (không đo được từ ảnh).
- **Nhà dân:** 1.439 nhà Open Buildings trong ranh giới, bỏ nhà trên nước, tim đường, xưởng và trên nền đã san.
- **Lô không có nhà để trống**, nền theo màu ảnh (đất san nền, ruộng); 31 cụm cây theo ảnh.
- **Nước:** lớp mặt nước `qhpk_cbkt_matnuoc_84` của CSDL.
- Lô (theo quy hoạch) vẫn có mã, ranh, hạ tầng ngầm và tim đường quy hoạch.

**VR360:** 18 ghim tím "360° Ảnh n" trên cảnh, bấm mở đúng ảnh 360 trong tour. Ô camera phát video drone của tour (10/2025, ghi rõ "không trực tiếp"; cần mạng).

**Số liệu vận hành là GIẢ LẬP** (HUD có nhãn "GIẢ LẬP"), nhưng bám hiện trạng: chỉ 5 lô có nhà xưởng trên ảnh là "đang hoạt động", các lô còn lại "trống" và không tiêu thụ điện.

**Chưa có dữ liệu:** cổng, camera, bãi đỗ, đầu báo cháy. Các mục này hiện "Chưa có dữ liệu", không sinh cảnh báo cổng, camera hay khói.

**Công trình đặc biệt dựng bằng mô hình GLB:** 8 lô (TBA 110 kV HT-06 và HT-08, trạm XLNT HT-01 và HT-07, trạm cấp nước HT-02, văn phòng Amata CC-01, trạm bơm nước thô CX-14, nhà máy Tamagawa CN-XL-09) dùng file `.glb` trong `src/assets/models/songkhoai/`, thay bản vẽ tay theo ảnh VR360. Khai báo bằng trường `glb` của lô trong `src/assets/songkhoai-lo.json` (`file`, tuỳ chọn `at` lon/lat và `yaw` độ). GLB được co đều cho vừa lô (không bao giờ phóng to), thẻ lô ghi "Mô hình 3D" và tỉ lệ. File là file rời: `npm run build` chép sang `dist/models/songkhoai/`, cần phục vụ cùng thư mục với `index.html`. Mở bằng `file://` hoặc thiếu file thì lô tự về bản vẽ tay. Chi tiết nhỏ của GLB (cây, đèn, thiết bị) tự ẩn khi nhỏ hơn 4 px trên màn hình và hiện lại khi zoom gần (đổi ngưỡng bằng `tinymap.world.setGlbDetailPx(px)` trong DevTools, 0 là luôn hiện hết). Lô Tamagawa chưa xác nhận bằng dữ liệu (CN-XL-09 là ứng viên gần nhất). Kiểm thử: `npm run build && node test/songkhoai-glb-e2e.mjs`.

**Mã lô:** 108 lô không có ký hiệu trong CSDL được đặt mã có hậu tố `-S` (vd. `CD-S001` cây xanh chuyên dụng, `HT-S01` hạ tầng kỹ thuật). Sông, kênh, hồ không tính là lô.

**Sinh lại dữ liệu** khi CSDL đổi (chỉ đọc, mật khẩu qua biến môi trường, không ghi ra file):

```bash
pip install psycopg2-binary
SK_DB_PASSWORD=... python -X utf8 scripts/build_songkhoai_config.py   # src/assets/songkhoai-twin.json (lớp WMS)
SK_DB_PASSWORD=... python -X utf8 scripts/build_songkhoai_data.py     # songkhoai-sites.json, songkhoai-hatang.json
pip install numpy scipy pillow shapely
curl -o map.png https://khaosat.datvangvietnam.net/amata/media/map_F1B35F8C_EBBF_188B_41E8_5E35158585EE_en_0.png
python -X utf8 scripts/build_songkhoai_hientrang.py map.png kiem.png ob.json  # songkhoai-hientrang.json (ob.json: nhà Open Buildings, tuỳ chọn)
```

Ánh xạ bảng hạ tầng sang loại công trình và lý do bỏ từng bảng: `docs/twin-songkhoai-hatang-attrs.md`.

**Giới hạn:** tim đường trong CSDL không có độ rộng nên mọi đường dựng rộng 10 m; nhập lại Shapefile chỉ hỗ trợ Phú Hà.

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
  twin/                   digital twin KCN Phú Hà: sim, HUD, chỉnh tay, Tự chạy (xem mục riêng)
test/                     kiểm thử lõi (*.test.mjs) + twin-e2e.mjs trên Chromium
```

Giấy phép dữ liệu: © OpenStreetMap contributors (ODbL). Open Buildings: Google (CC BY 4.0), Microsoft (ODbL), bản gộp của VIDA. Hãy giữ dòng ghi nguồn trong app khi đăng lên mạng.

Lưu ý: các máy chủ Overpass/Nominatim miễn phí có giới hạn tần suất. App lưu kết quả của mỗi khu trong trình duyệt 3 ngày (IndexedDB) để không phải hỏi lại.
