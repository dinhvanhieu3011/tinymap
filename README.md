# Tiny Map

Vẽ một khu trên bản đồ, bấm **Dựng khu này**, trình duyệt tự tải dữ liệu miễn phí và dựng thành mô hình 3D: nhà, đường, cầu vượt, sông hồ, công viên, cây, xe chạy, đèn đường, ngày/đêm theo vị trí mặt trời thật.

Không có máy chủ riêng. Mọi yêu cầu đi thẳng từ trình duyệt tới các nguồn công khai.

## Chạy thử

Cách nhanh nhất: mở `dist/index.html` bằng Chrome/Edge/Firefox (bấm đúp là được, file đã gói sẵn mọi thứ).

Nếu muốn sửa mã:

```bash
npm install
npm run dev      # http://localhost:5173, tự đóng gói lại mỗi lần tải trang
npm run build    # xuất 4 trang vào dist/: index.html (app OSM, ~1,7 MB), saban.html, chitiet.html, xem.html — mỗi trang một file
                 # + bộ dựng 3D Tiles đã bó: dist/tiles-worker.mjs (~370 KB), dist/tiles-kiem.mjs (xem mục 3D Tiles)
```

Kiểm thử:

```bash
npm test           # kiểm thử lõi, nhanh, không cần trình duyệt (node --test "tests/**/*.test.mjs")
npm run test:e2e   # kiểm thử trình duyệt (Playwright): chạy tay trước khi merge; in bảng tóm tắt, thoát ≠ 0 nếu có script hỏng
```

`npm run test:e2e` chạy lần lượt sáu script trong `tests/e2e/` (`saban`, `saban-dat`, `placement-smoke`, `library-smoke`,
`card-smoke`, `osm-smoke fix`), mỗi script tự dựng máy chủ trên thư mục tạm (không đụng `data/`), ảnh chụp ra `tests/out/`.
Cần cài trình duyệt một lần: `npx playwright install chromium`.

Đưa lên mạng: chép `dist/index.html` lên GitHub Pages, Netlify, Cloudflare Pages hay bất kỳ hosting tĩnh nào.

## Sa bàn KCN theo lô (hệ riêng)

Hệ riêng, tách khỏi nền tảng quy hoạch: lô lấy từ Shapefile hoặc PostGIS, **nhập một lần** vào thư mục `data/`, sau đó trang chỉ đọc lô từ đó, không hỏi lại cơ sở dữ liệu. Thư viện GLB và công trình đặt trên lô cũng lưu trong `data/`. Khác app OSM (`dist/index.html`, mở bằng file được), sa bàn cần máy chủ Node.

**Nhập lô** (chạy một lần cho mỗi dự án; cần `npm install`):

```bash
# Từ PostGIS. PGURL là chuỗi kết nối: dùng tài khoản CHỈ ĐỌC, không ghi vào file hay lệnh đem chia sẻ.
PGURL='postgres://…' node scripts/saban/import.mjs --du-an songkhoai --cau-hinh scripts/saban/songkhoai.json

# Hoặc từ thư mục Shapefile (.shp + .dbf + .prj, hoặc .geojson / .zip; tên file theo "tepShp" trong cấu hình)
node scripts/saban/import.mjs --du-an songkhoai --cau-hinh scripts/saban/songkhoai.json --shp <thư mục>
```

- `--du-an`: mã dự án (a-z, 0-9, gạch ngang). Kết quả nằm ở `data/du-an/<mã>/`.
- Lớp `lo` và `ranh` là bắt buộc; thiếu một trong hai thì lệnh dừng.
- Nhập lại dự án đã có sẽ bị từ chối. Thêm `--ghi-de` để thay: thư mục cũ được đổi tên thành `<mã>.bak-<ngày-giờ>`. Ghi qua thư mục tạm nên lỗi giữa chừng không làm hỏng dự án cũ.
- `--ghi-de` **giữ công trình đã đặt**: `cong-trinh.json` và `nhat-ky.jsonl` được chép nguyên vẹn sang bản mới (in *"Giữ lại N công
  trình đặt sẵn"*; nhật ký thêm dòng `nhap-lai`). Mã lô không còn trong lớp mới thì được máy chủ bỏ khỏi `lo` ở lần ghi sau;
  công trình vẫn còn, có thể nằm ngoài lô. Muốn bỏ hết công trình: thêm `--bo-cong-trinh` (bản cũ vẫn còn trong `.bak`).
- **Trước khi chạy `--ghi-de` trên Windows: dừng máy chủ và đóng các tab trình duyệt đang mở sa bàn.** Đổi tên thư mục dự án sẽ lỗi `EPERM` nếu còn tiến trình giữ tệp trong đó.

**Chạy**:

```bash
npm start          # đóng gói rồi mở máy chủ: http://127.0.0.1:8080/saban.html?du-an=songkhoai
npm run saban:dev  # chỉ mở máy chủ, đóng gói lại mỗi lần tải trang
```

- Biến môi trường: `PORT` (mặc định 8080; `0` = cổng bất kỳ), `HOST` (mặc định `127.0.0.1`, chỉ máy này truy cập), `SABAN_DATA` (thư mục dữ liệu, mặc định `data`; dùng cho cả máy chủ, lệnh nhập và `saban:seed`), `SABAN_MAX_UPLOAD_MB` (giới hạn một tệp GLB tải lên, mặc định 200), `SABAN_ALLOWED_HOSTS` (xem dưới).
- **Chặn trang lạ**: máy chủ chỉ trả lời khi tiêu đề `Host` là `localhost`, `127.0.0.1`, `[::1]` (cổng nào cũng được), giá trị
  `HOST` (nếu không phải `0.0.0.0`/`::`) hoặc một tên trong `SABAN_ALLOWED_HOSTS` (phân cách dấu phẩy, ví dụ
  `SABAN_ALLOWED_HOSTS=192.168.1.20,saban.lan`); Host khác hoặc thiếu → 403. Lệnh ghi (POST/PUT/PATCH/DELETE) còn bị từ chối khi
  `Origin` thuộc tên khác hoặc `Sec-Fetch-Site: cross-site`. Việc này chặn trang web lạ (DNS rebinding) gọi API của máy chủ
  đang chạy trên máy bạn.
- **`HOST=0.0.0.0` mở cho cả mạng LAN mà CHƯA có đăng nhập: ai vào được địa chỉ đó đều sửa/xoá được thư viện và công trình**,
  trừ khi tường lửa chặn. Máy khác trong LAN phải mở bằng tên/IP đã khai trong `SABAN_ALLOWED_HOSTS` (máy chủ in cảnh báo này
  khi khởi động).
- Tối ưu một GLB tải lên chạy trên luồng chính của máy chủ: tệp rất lớn làm các yêu cầu khác chờ vài giây trong lúc tối ưu.
  GLB có cấu trúc bất thường (accessor khổng lồ, buffer cụt, quá nhiều node/mesh/ảnh…) bị từ chối ngay trước khi tối ưu.
- **Không mở `dist/saban.html` bằng `file://`**: trang gọi API (`/api/du-an/…`) nên phải mở qua máy chủ. Địa chỉ `/` tự chuyển sang `saban.html`.
- **Sao lưu** = chép cả thư mục `data/` (git bỏ qua thư mục này).

**Nạp mẫu GLB khởi đầu** (một lần; chạy lại không nhân đôi):

```bash
npm run saban:seed   # = node scripts/saban/seed-models.mjs — nạp 13 mẫu trong models/ vào data/mo-hinh/
```

**Chạy `npm run saban:seed` khi máy chủ đang dừng** (script và máy chủ ghi thư viện độc lập, chạy song song sẽ đè nhau). Script
tự dò `http://127.0.0.1:<PORT|8080>/api/du-an`: thấy máy chủ trả lời thì báo và thoát mã 2; thêm `--ca-khi-may-chu-chay` để vẫn chạy.

Danh sách cố định trong script (xưởng mẫu S/M/L/XL, Tamagawa, nhà điều hành Amata, sân bóng 7 người, trạm bơm, trạm cấp nước,
2 trạm biến áp 110 kV, 2 trạm xử lý nước thải); **không** nạp `kcn_song_khoai_full.glb` và `kcn_song_khoai_masterplan.glb`
(bản toàn khu, không phải mẫu). Thêm `--thu-muc <dir>` để đọc thư mục khác, `--ghi-de` để đặt lại tên hiển thị chuẩn.
Ảnh xem trước của các mẫu do trình duyệt tự dựng ở nền lần đầu mở tab **Thư viện**.

**Dùng trang sa bàn**:

- **Bảng bên** có hai tab: **Lô** (tìm mã lô, công tắc **Chỉ lô xây dựng**, danh sách lô, mục **Ngoài lô** gập được) và
  **Thư viện** (mẫu GLB + thanh lớp Công trình / Cây / Đèn / Khác: hiện/ẩn, khoá).
- **Nhập GLB**: tab Thư viện → kéo thả hoặc **Chọn tệp .glb** (nhiều tệp một lần). Máy chủ tối ưu (meshopt, giữ tên node và
  `extras`), lưu theo băm. Mẫu nghi sai đơn vị (bbox > 2 km hoặc < 0,1 m) có nút chọn hệ số 0,001 / 0,01 / 1.
  Menu `⋯` của mỗi thẻ: đổi tên/loại, thay file (giữ mọi chỗ đặt), xoá (hỏi lại nếu đang được đặt).
- **Đặt công trình**: bấm một thẻ mẫu → chế độ đặt (thanh **Đặt mẫu: …** trên cảnh); mỗi lần bấm xuống sa bàn đặt một cái,
  **gốc mẫu** (góc tây-nam, mặt tiền hướng nam) nằm đúng điểm bấm. **Esc** hoặc ✕ thoát chế độ đặt.
- **Sửa**: bấm công trình để chọn → tay nắm. **G** dời, **R** xoay (hoặc nút **Dời (G)** / **Xoay (R)**), giữ **Shift** để nâng hạ,
  **Delete** mở hỏi xoá trong thẻ, **Ctrl+D** nhân bản (lệch 10 m về Đông), **Esc** bỏ chọn. Phím tắt không có tác dụng khi
  tiêu điểm đang ở bảng bên hoặc trong thẻ.
- **Thẻ công trình**: tên, ảnh, loại, file, lô; bảng số **VN2000 (giả định**: KTT 107°45′, múi 3° — chưa đối chiếu hệ chính
  thức của dự án) Đông/Bắc, kinh/vĩ độ, cao độ, góc xoay, tỉ lệ; nút xoay song song cạnh lô gần nhất; thuộc tính tự do;
  **Xem chi tiết** (mở `chitiet.html`, hiện là trang chờ đợt 3), **Nhân bản**, **Xoá**.
- **Thẻ lô**: chỉ tiêu, danh sách công trình, **mật độ xây dựng** (tổng đáy lớp Công trình / diện tích lô, ước tính theo khối
  bao; quá chỉ tiêu thì cảnh báo, không chặn), mục **Chờ đặt lại**.
- Công trình tự biết nằm trên lô nào (đáy xoay giao lô ≥ 5 % diện tích đáy), tính lại mỗi khi dời/xoay.
- **Hai người cùng sửa**: mỗi lệnh ghi kèm `rev`; ai ghi sau trên dữ liệu cũ sẽ thấy băng *"Có người vừa sửa — đã tải lại
  dữ liệu"*, trang nạp lại (giữ lô/công trình đang chọn nếu còn); thao tác vừa bị từ chối không được ghi, cần làm lại.
  Ghi lỗi vì mạng/máy chủ → băng *"Không lưu được: …"* và công trình về lại chỗ đã lưu.
- Ghi tệp JSON trên đĩa là nguyên tử (tệp tạm + đổi tên); trên Windows, khi tệp đang bị đọc (`EPERM`/`EBUSY`) máy chủ tự thử
  lại vài lần. Mọi lệnh ghi công trình được ghi thêm vào `data/du-an/<mã>/nhat-ky.jsonl`.

**Chưa có**: ghép/chia/khôi phục lô (đợt 4), trang chi tiết công trình (đợt 3), hệ VN2000 chính thức của dự án (hiện là
giả định), xuất CityJSON; đăng nhập.

### Trang demo (tự điền, đợt 3: kiểu nhìn trang Phú Hà + mẫu khớp lô)

Trang sa bàn dựng cảnh bằng **chính bộ dựng của trang OSM** (`World`: `src/scene/world.js` + `builders.js` + `materials.js`,
`planLandUse`) — nền sáng, xưởng mái dốc xanh/xám theo lô, đường có vạch kẻ + vỉa hè + nút giao, kênh xanh, cây dày dọc đường,
cột đèn, xe chạy, xe đỗ, dựng dần theo ô (`src/saban/engine-model.js` chuyển gói `/canh` thành đầu vào của bộ dựng):

- lô CN **có dữ liệu khảo sát** (công trình khoanh từ ảnh, `src/assets/songkhoai.json` → `congtrinh`: CN-XL-05/06/09/10/11,
  CN-M-04/06/08, CN-S-04/14/15 + vài lô HT) → dựng **đúng hiện trạng** (`surveyedToLocal`: mái theo `mau_mai`, cao theo
  `cao_uoc_m`; vd. CN-XL-11 có 20 nhà), không đặt GLB;
- lô **có mô hình GLB đặt sẵn** (chỗ đặt mẫu `cong-trinh`) → bộ dựng chỉ trải nền (không sinh xưởng ước tính, bỏ nhà khảo sát);
- lô còn lại → xưởng ước tính của `planLandUse` (như trang OSM).
- Lô vẫn chọn được (bấm, danh sách), có viền mảnh + lô chọn viền cam; nhãn mã lô; thẻ lô tính mật độ gồm cả nhà của bộ dựng.
- **Nền: Vệ tinh** (mặc định từ đợt 4) = ẢNH VỆ TINH THẬT (Esri World Imagery) là mặt đất cả khu và vùng quanh: đục hoàn toàn,
  nhiều tầng (`src/saban/imagery.js`, kế hoạch ô thuần `imagery-plan.js`: z13/z15 tĩnh quanh khu, z16–z18 quanh điểm nhìn —
  z18 là mức cao nhất Esri có ở Sông Khoai, z19 là ô giữ chỗ). Bộ dựng KHÔNG vẽ khối nền sáng, cỏ, sân ước tính trên ảnh; vẫn vẽ
  đường + mặt nước (SHP), nhà, cây, đèn; viền lô trắng mờ. **Sơ đồ** (`?nen=so-do`) = cảnh như trang Phú Hà không ảnh.
- **Màu mái khảo sát lấy từ ảnh**: `node scripts/saban/mau-mai-tu-anh.mjs` (ô z18 đệm ở `tools/cache/esri/`, giải mã JPEG bằng
  Chromium của Playwright) ghi `mau_mai` = trung vị điểm ảnh trong mái (đáy co 1,5 m), giữ `mau_mai_cu`, ghi `nguon_mau`.
  `--debug "<tên>"` vẽ đáy lên ảnh để kiểm phép chiếu.
- **Phơi sáng** (`src/saban/exposure.js`): đo bức xạ mặt ngang dưới đèn hiện tại, tone map tuyến tính sao cho mặt ngang trong nắng
  = đúng albedo — ảnh vệ tinh và mái lấy màu từ ảnh hiện đúng màu gốc, mái trắng không cháy, mái dốc khuất nắng tối hơn.
- Chỗ đặt đơn đã nạp được **gộp lệnh vẽ** theo vật liệu (4 giỏ, `placement.js`): 85 mẫu khớp lô ≈ 300 lệnh vẽ thay vì ~3 000.

```bash
npm start                                                             # 1. máy chủ (giữ chạy)
node scripts/saban/auto-fill.mjs --du-an songkhoai --don-thu-vien     # 2. tự điền (= npm run saban:demo), ~50 s
# 3. mở http://127.0.0.1:8080/saban.html?du-an=songkhoai
```

**Mẫu khớp lô** (`scripts/saban/fit-template.mjs`, phần thuần `fit-template-lib.mjs`): mẫu "cả lô" của chủ dự án →
một GLB MỚI cho từng lô:

- **Lõi giữ nguyên** (cây con `buildings` / `process_units` và khối công trình cùng cấp như `switchyard_110kv`,
  `treatment_train_*`): hình học, tên nút, extras, vật liệu chép nguyên. Khối phụ ra ngoài lô hoặc đè khối khác bị bỏ ("nhà thừa").
- **Hướng**: mặt tiền mẫu (phía Nam, +z glTF) quay ra **tim đường gần nhất** — thử 4 cạnh của hình chữ nhật bao nhỏ nhất của
  lô; chọn: không thu nhỏ → mặt tiền gần mép đường nhất → ít bỏ khối → trục dài theo cạnh dài lô.
- **Kích thước**: lõi + lùi 6 m phải lọt lô; chỉ khi lõi chính không lọt mới **thu nhỏ đều** cả mẫu (sàn 0,6; dưới → bỏ qua có
  lý do). Mẫu xưởng: thử hạng của lô (CN-S/M/L/XL) rồi các hạng nhỏ hơn ở tỉ lệ 1, chỉ mẫu nhỏ nhất được thu nhỏ.
- **Sân dựng lại theo lô**: `ground` = lô co 0,5 m; `paving` = sân quanh lõi (6 m) trong lô co 3 m + đường vào từ cổng; `fence`
  dọc ranh lô (cách 0,3 m) chừa cổng 14 m ở chỗ cổng của mẫu; cây mẫu ngoài lô / đè nhà / đè sân bỏ, thêm cây dọc rào (3 m vào
  trong) theo khoảng cách cây của mẫu. Vật sân khác (cột cờ, cột đèn, bãi sỏi) giữ nếu trong lô. Trạm bơm trên hồ: chỉ bỏ nền +
  mặt hồ của mẫu (hồ thật do sa bàn vẽ). Nền và sân dựng lại dùng vật liệu RIÊNG (`khop_lo_co` #6f9a4f, `khop_lo_san_be_tong`
  #9a9a96, không vân) — vật liệu của mẫu (lõi) không đổi; mái trắng của mẫu nổi rõ trên sân xám và ảnh vệ tinh.
- **Đường nội bộ** (đợt 6, chủ dự án 04/12/2026: "nhà xưởng thường có đường bao quanh"; hình học thuần dùng chung
  `src/saban/duong-noi-bo.js`): lô CN-* (mẫu xưởng) và CC-* có nút `site/internal_road` (nhựa `khop_lo_duong_noi_bo` #606264,
  cao 0,13 m — trên sân 0,1, nền 0,05; extras `{ rong_m, kieu: 'vong' | 'chu-U' | 'cong', lyDo? }`). Mép ngoài = ranh lô co 3 m
  (dải cỏ trồng một hàng cây 8–12 m; rào vẫn ở ranh), góc bo 5 m; rộng CN-S 6, CN-M 7, CN-L 8, CN-XL 9, CC 6 m; cách mọi khối
  lõi ≥ 3 m (vật sân ≥ 1 m). Nhà sát nhau gom thành cụm, cụm cách nhau ≥ rộng thì thêm đường xuyên khe; vật nhỏ (nhà bảo vệ)
  chạm dải thì vòng lượn vào trong. Lùi dần: vòng kín → vòng hẹp hơn (≥ 4 m) → chữ U/L → chỉ đường vào từ cổng (ghi `lyDo`).
  Đường vào từ cổng mẫu (khe rào 14 m) xuyên dải cỏ tới ranh, rộng = rộng vòng (≤ 8 m). Sân bê tông trừ phần đường; đáy mật độ
  (`thuocTinh.day`) chỉ gồm khối lõi — đường không tính. Trạm HT/HC, sân bóng: không có. Lô CN CÓ khảo sát: trang vẽ đường nội bộ
  từ lô − (nhà khảo sát + 3 m) ở nền **Sơ đồ** (một lưới `Đường nội bộ`, dựng lười lần đầu bật Sơ đồ, ~5 s/11 lô trên máy dev);
  nền **Vệ tinh** không vẽ (ảnh thật đã có đường).
- Hướng + tỉ lệ nướng vào nút gốc; gốc GLB = tâm lô ⇒ chỗ đặt `xoay 0`, `tiLe 1`. Extras gốc: `khop_lo { lo, mau_goc, xoay,
  tiLe, bo: { nha, tuong, khac, cay }, cay_moi, duong_noi_bo?, nguon: 'khop-lo-tu-dong' }`.
- Thử một lô: `node scripts/saban/fit-template.mjs --mau models/factory_template_M.glb --canh canh.json --lo CN-M-05 --ra out.glb`.

**auto-fill.mjs** (chỉ qua HTTP của máy chủ đang chạy: kiểm hợp lệ, `rev`, nhật ký, chặn Host vẫn áp dụng):

1. gỡ mọi chỗ đặt `thuocTinh.nguon = "demo-tu-dong"` (công trình đặt tay không bị đụng);
2. `--don-thu-vien`: xoá mẫu do script tạo (`… (demo)`, `… — <mã lô>`) **không được chỗ đặt không nhãn nào** (mọi dự án) dùng;
   mẫu gốc của chủ dự án không bao giờ bị chọn;
3. lô đặc biệt (CC-01 nhà điều hành Amata, HT-08/HT-06 trạm 110 kV, HT-04/HT-01 xử lý nước thải, HT-02 cấp nước, HC-02 trạm bơm
   nước thô) + mọi lô CN **không** có khảo sát (lô có công trình đặt tay: bỏ qua) + sân bóng ở lô cây xanh công cộng lớn nhất vừa
   sân → GLB khớp lô, tải lên thư viện `<tên mẫu> — <mã lô>`, **một** chỗ đặt ở tâm lô (`thuocTinh`: `quyTac`, `thayLo`, `lo`,
   `mau_goc`, `xoay_mau`, `tiLe_mau`, `bo_nha`, `bo_cay`, `cay_moi`, `day` = đáy các khối lõi để tính mật độ);
4. không đặt cây/đèn GLB (bộ dựng tự vẽ). Tất định: chạy lại → GLB cùng byte → cùng mẫu, cùng chỗ đặt.
- Nhà máy Tamagawa: bản dựng tổng (`kcn_song_khoai_full.glb`, chỉ tham khảo) không đặt nó ở lô nào → không dùng.
- Tóm tắt cuối lần chạy: mỗi lô — mẫu, xoay, tỉ lệ, khối/tường/cây bị bỏ, cây rào mới; lô bỏ qua kèm lý do; thư viện trước/sau.
- `--xoa`: chỉ gỡ chỗ đặt nhãn demo (kèm `--don-thu-vien` thì dọn cả mẫu do script tạo).
- Kiểm thử trên bản chép dữ liệu thật: `node tests/e2e/demo-fill.mjs` (không có `data/` thì bỏ qua) → `tests/out/demo3-*.png`.

### Đường giao thông sa bàn

Đường dựng theo **hình quy hoạch** + **hiện trạng** (`src/saban/roadnet*.js`, `buildRoadNet`; thiết kế:
`docs/superpowers/specs/2026-12-03-saban-duong-giao-thong-design.md`):

- **Nguồn**: tim đường `nen.duong` (mạng xe, ngã giao, lộ giới `logioi`), mép lòng đường `nen.longDuong` (bề rộng và vị trí
  từng lòng đường, đường đôi có dải phân cách), mặt nước `nen.nuoc` + lô sông/hồ (không trải nhựa lên nước), đường OSM hiện
  trạng `nen.osmDuong` (đoạn nào đã xây). Tim chồng nhau được gộp, nút sát nhau (< 12–25 m) gộp một, đầu hở chĩa vào đường
  gần (≤ 60 m) được nối; tim đổi mặt cắt giữa chừng (vd. đường đôi thành một lòng) được đo theo từng đoạn.
- **Đã xây / chưa xây** (theo từng đoạn giữa hai nút): có way OSM chạy song song trên ≥ 50 % đoạn → **đã xây**: nhựa đậm, vạch
  kẻ, có xe, đèn đêm. Không có → **chưa xây**: nhựa nhạt, không vạch, không xe. Đường OSM ngoài hành lang tim (ĐT 338…) vẽ như
  đường thường; đường làng ngoài ranh khu, hoặc ≥ 25 % chiều dài nằm trên nước (lô sông/hồ, hào), bị bỏ.
- **Trục chính Sông Khoai**: dải giữa tim (lộ giới 103 m) là **hào/sông đào**, không phải đường — vẽ nước ±26 m; xe chạy trên
  hai đường gom một chiều ở ±27…±37 m. Đường 42–45 m (tim 8, 13, 15, 18) có kênh giữa, hai lòng đường hai bên.

**Tải đường OSM** (một lần, mở trang không gọi mạng; chỉ gửi khung bao tới Overpass). **Trên Windows dừng máy chủ trước** (lệnh
ghi đè `nen.json` / `du-an.json`):

```bash
node scripts/saban/osm-duong.mjs --du-an songkhoai --cau-hinh scripts/saban/songkhoai.json
```

Hoặc tải ngay lúc nhập: thêm cờ `--osm` vào `scripts/saban/import.mjs` (mặc định lệnh nhập **không** gọi mạng).

**Sửa tay hiện trạng** — `hienTrang` trong cấu hình (`scripts/saban/songkhoai.json`), lệnh trên chép sang `du-an.json`:

```json
"hienTrang": {
  "dai":   [{ "tim": 0, "loai": "nuoc", "lech": [-26, 26], "ghiChu": "hào giữa trục chính" }],
  "duong": [{ "tim": 5, "lech": [-5, 5], "trangThai": "chua-xay" }]
}
```

- `tim` = **chỉ số feature trong `nen.duong`** (thứ tự lúc nhập). **Nhập lại lô/tim thì phải kiểm lại các chỉ số này.**
- `lech` = độ lệch (m) so với tim, dương = bên trái theo chiều vẽ tim. `dai.loai`: `nuoc` (vẽ nước, bỏ lòng đường trong dải)
  hoặc `co` (bờ cỏ). `duong.trangThai`: `da-xay` | `chua-xay` | `bo` (không vẽ, không xe) cho các lòng đường có tâm trong
  `lech` (thiếu `lech` = mọi lòng của tim); thắng kết quả tự nhận từ OSM.

**Kiểm mạng đường** (chỉ đọc; thoát mã 1 nếu trượt):

```bash
node scripts/saban/kiem-duong.mjs --du-an songkhoai [--chi-tiet]
```

In bảng: ngã giao không cách nhau < 25 m; không đầu cụt chĩa vào đường khác < 60 m; lòng đường trên nước < 1 %; trục chính có hào
và đường gom đã xây hai bên, không vỉa hè vắt qua hào; tim 8/13/15/18 có 2 lòng hai bên kênh; thời gian dựng < 1 s. Ảnh e2e:
`tests/out/saban-duong-*-{sodo,ve-tinh}.png` (`node tests/e2e/saban.mjs`).

## 3D Tiles (bản xem công khai của sa bàn)

Máy chủ sa bàn dựng mỗi dự án thành **3D Tiles 1.1** (nội dung GLB, meshopt) để trang xem `xem.html` và hệ ngoài (CesiumJS,
3DTilesRendererJS…) đọc được. Thiết kế: `docs/superpowers/specs/2026-12-07-may-chu-3d-tiles-design.md`; số đo nghiệm thu:
`docs/superpowers/specs/2026-12-07-may-chu-3d-tiles-ket-qua-do.md`.

**Địa chỉ** (đọc bằng GET/HEAD; `OPTIONS /3d/…` trả 204 cho preflight CORS; CORS `*`; mọi lỗi quyền và "không có" trả cùng
một **404**). Sau nginx `limit_except GET` của VPS thì OPTIONS bị chặn — xem bước nginx ở runbook:

| URL | Trả về |
|---|---|
| `/3d/` | danh mục dự án đọc được (JSON) |
| `/3d/<duAn>/` (`?f=html` cho người đọc) | danh mục lớp: mô tả, vùng bao, `rev`, ngày dựng, `dangDung`, `loi`, URL. **404 trước lần công bố đầu tiên** |
| `/3d/<duAn>/<lop>/tileset.json` | tileset nhỏ trỏ `../v<rev>/<lop>/tileset.json` của bản hiện hành (`no-cache`) — URL cố định để đưa cho hệ ngoài |
| `/3d/<duAn>/v<rev>/<lop>/…` | tệp tile bất biến (`public, max-age=31536000, immutable`) |
| `/3d/<duAn>/meta.json`, `/3d/<duAn>/mang-duong.json` | của bản hiện hành |
| `/3d/k/<khóa>/<duAn>/…` | như trên cho người có khóa; đường dẫn tương đối trong tileset giữ tiền tố nên mọi tệp con tự mang khóa |
| `/xem.html?du-an=<id>[&khoa=<khóa>][&nen=ve-tinh\|so-do]` | trang xem chỉ đọc (không gọi `/api/…`) |
| `/api/du-an/<id>/ban-xem` | `{ rev, ngayDung, dangDung, loi, chuaCoBan }` cho dòng trạng thái ở trang sửa (không cần quyền 3D) |

Mã dự án `k` bị chiếm làm tiền tố khóa (dự án tên `k` không công bố được).

**Lớp** (`v<rev>/<lop>/tileset.json`; gốc mỗi lớp có `transform` ENU→ECEF):

| Lớp | Nội dung | Trong `tat-ca` |
|---|---|---|
| `duong-nuoc` | đường, cầu, trụ cầu, đèn tín hiệu, mặt nước, tường rào | có |
| `nha` | nhà của bộ dựng (khối, chi tiết, bồn) + thuộc tính `EXT_structural_metadata` | có |
| `cay-den` | cây, đèn, xe đỗ, pin mặt trời (`EXT_mesh_gpu_instancing`) | có |
| `cong-trinh` | mọi GLB đặt từ thư viện (cả loại cây/đèn/khác), `refine: REPLACE`, ô thô là khối thân công trình tô màu | có |
| `mat-phang` | khối nền, mảng xanh, sân, bãi đỗ, vỉa hè, dải phân cách, đường nội bộ — trang xem chỉ tải ở nền Sơ đồ | **không** |
| `lo` | mặt lô kèm thuộc tính (mã, chỉ tiêu) — viền lô và bấm chọn lô | **không** |
| `tat-ca` | tileset gộp, chỉ tham chiếu 4 lớp trên (tileset ngoài), không có `transform` riêng | — |

**Quyền** — `data/3d-quyen.json` (đọc lại khi tệp đổi; **không có tệp = không công khai gì, không khóa nào**; tệp hỏng → giữ cấu
hình tốt gần nhất và ghi log, không bao giờ mở toang):

```json
{
  "congKhai": { "songkhoai": ["duong-nuoc", "nha", "cay-den", "cong-trinh", "mat-phang", "lo", "tat-ca"] },
  "khoa": {
    "<khóa ≥ 32 ký tự ngẫu nhiên>": { "donVi": "Sở XD", "lop": { "songkhoai": ["*"] }, "hetHan": null }
  }
}
```

- Sinh khóa: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` (43 ký tự). Khóa < 32 ký tự bị bỏ.
- `"*"` = mọi lớp. Có khóa thì chỉ xét quyền của khóa (không cộng quyền công khai). `hetHan`: `null` hoặc ngày ISO (vd.
  `"2027-06-30T00:00:00Z"`); hết hạn → 404. Quyền `tat-ca` kéo theo quyền đọc tệp của 4 lớp thành viên.
- **Khóa trùng trong JSON: bản viết sau thắng, im lặng** (mục hết hạn viết sau một mục còn hạn làm khóa mất hiệu lực, và ngược lại).
- Thu hồi khóa (xóa khỏi tệp) có hiệu lực ngay với yêu cầu mới, **nhưng** tệp tile đã phát với `immutable` vẫn nằm trong bộ đệm
  trình duyệt/proxy tới một năm, và lịch sử trình duyệt giữ nguyên URL `xem.html?khoa=…` lần mở đầu. Muốn chặn hẳn: đổi khóa.
- Khóa nằm trong URL nên **xuất hiện trong log truy cập nginx** (`/xem.html?khoa=…`, `/3d/k/<khóa>/…`) — xem đoạn nginx ở runbook.

**Lệnh**:

```bash
npm run tiles:build -- --du-an songkhoai          # dựng + kiểm + công bố một lần (= node server/tiles/worker.mjs; --data <dir>)
node dist/tiles-worker.mjs --du-an songkhoai --data data   # bản đã bó (máy chủ triển khai không có src/)
npm run saban:seed-khao-sat                       # nạp nhà khảo sát vào data/du-an/songkhoai/khao-sat.json — BẮT BUỘC, xem dưới
```

Lệnh dựng in một dòng tóm tắt (`songkhoai: v4 — 11.5 s, RSS đỉnh 386 MB; …`), thoát 0 khi công bố được, 1 khi lỗi; nhật ký dựng ra
stderr. Hai lệnh dựng cùng lúc cho một dự án: lệnh sau báo `đang dựng` và thoát 1.

**`npm run saban:seed-khao-sat` bắt buộc ở mọi môi trường có dự án `songkhoai`** (máy dev, VPS): trang sửa không còn nhúng
`songkhoai.json`, nên thiếu `khao-sat.json` thì các nhà khảo sát (CN-XL-05/06/09/10/11, CN-M-04/06/08…) biến mất ở cả trang sửa
lẫn tile. Script đọc `src/assets/songkhoai.json` nên chạy ở máy có mã nguồn rồi chép tệp kết quả lên máy chủ.

**Dựng tự động** (máy chủ chạy với `SABAN_TILES=1`; mặc định tắt):

- Mỗi lần máy chủ ghi `du-an/<id>/*.json` hoặc `mo-hinh/thu-vien.json` → đặt lịch dựng dự án sau **90 s yên tĩnh** (ghi mới đẩy
  lùi; sửa liên tục quá 15 phút thì vẫn dựng). Sửa thư viện mô hình → mọi dự án.
- Khi khởi động và mỗi **5 phút**: so `mtime` các tệp đầu vào (`du-an.json`, `nen.json`, `lo.json`, `cong-trinh.json`,
  `khao-sat.json`, `mo-hinh/thu-vien.json`) với `meta.json.dauVao` của bản hiện hành; khác → đặt lịch (bắt được sửa bằng script /
  giải nén đè khi deploy). Không dùng `fs.watch`. Thay tệp GLB trong `mo-hinh/` mà giữ tên **không** kích hoạt dựng lại.
- **Một tiến trình con trên toàn máy chủ** (`child_process.fork`, `--max-old-space-size=1024`, ưu tiên thấp như `nice 10`, trần 20
  phút rồi SIGKILL); có thay đổi trong lúc dựng thì dựng thêm một lần sau. Worker: `dist/tiles-worker.mjs` nếu có (cạnh trang
  đã build), không thì `server/tiles/worker.mjs`. Validator chạy trong một tiến trình con nữa (`kiem.mjs` / `dist/tiles-kiem.mjs`,
  trần 10 phút; không bị trần heap 1 GB).
- Dựng vào `data/tiles/<id>/.tmp-<rev>/` → kiểm bằng `3d-tiles-validator` (có lỗi → không công bố) → đổi tên `v<rev>/` → đổi con
  trỏ `hien-hanh.json` → xóa bản cũ, **giữ 3 bản**. Trong lúc dựng, trang xem vẫn đọc bản cũ.

**Biến môi trường**: `SABAN_TILES=1` (bật dựng tự động), `SABAN_DATA` (thư mục dữ liệu, cả máy chủ và lệnh dựng; rỗng = `data`),
cùng `PORT`, `HOST`, `SABAN_ALLOWED_HOSTS` như trên. Tệp quyền luôn là `<SABAN_DATA>/3d-quyen.json`.

**Tệp trạng thái** trong `data/tiles/<id>/`:

- `hien-hanh.json` = `{ rev, ngayDung }` — bản đang công bố. `v<rev>/` = `meta.json` (lớp, byte/tệp/ô, vùng bao, `caoDo`,
  `dauVao`, `canhBao`, `stats`), `mang-duong.json` (mạng xe cho trang xem), thư mục từng lớp.
- `trang-thai.json` = `{ dangDung, batDau }` / `{ dangDung: false, loi, rev, ketThuc }` (+ `chuaCoBan: true` khi chưa có bản nào).
  `loi` đã làm sạch (không đường dẫn máy chủ, ≤ 300 ký tự) vì danh mục công khai nó.
- `nhat-ky-dung.jsonl` — mỗi lần dựng một dòng: `{ thoiGian, rev, ok, thoiGianMs, layers, stats, boQua }` hoặc
  `{ thoiGian, rev, loi, loiKiem? }` (thông điệp đầy đủ, 20 lỗi validator đầu).
- `.khoa` — khóa dựng `{ pid, batDau, token }`.

**Cao độ — trường `caoDo` trong `du-an.json`**: `{ "geoidN": -25.19, "sanNen": 0, "nguon": "…" }`. Gốc tileset đặt ở độ cao
ellipsoid `h = geoidN + sanNen` (`geoidN` **có dấu**: ellipsoid − geoid, EGM2008 tại `goc`; Sông Khoai −25,19 m). `sanNen` của
Sông Khoai đang là **0 — "tạm, chờ số liệu thiết kế"**: có cao độ san nền thật (m, hệ cao độ quốc gia) thì sửa số này, lần poll sau
tự dựng lại. Thiếu `caoDo` → `geoidN 0, sanNen 0` (tile nằm trên mặt ellipsoid). Hiện chưa có script ghi `caoDo` — sửa tay
`du-an.json` (máy chủ kiểm `{ geoidN: số, sanNen: số, nguon: chuỗi }`, sai thì báo hỏng dự án).

**Hệ tọa độ và giới hạn đã biết**:

- Hình glTF là tọa độ cảnh (x Đông, y lên, z = −Bắc) quanh `goc`; viewer xoay y-up → z-up thành ENU, `root.transform` = ENU→ECEF
  tại (`goc`, h). Hộp `boundingVolume` theo ENU z-up. Đây là mặt phẳng tiếp tuyến: sai số ngang tăng theo bình phương khoảng cách
  tới `goc`, ≈ 0,034 m/km² — 0,044 m ở 1,12 km, **0,39 m ở 3,35 km**, 1,07 m ở 5,59 km (số đo của test georef), tức **vượt 1 m từ
  khoảng 5,4 km**; dọc ≈ d²/2R (tile cao hơn mặt ellipsoid 0,9 m ở 3,4 km). Sông Khoai: góc xa nhất 3,39 km → ngang đo được 0,38 m.
- Với globe ellipsoid mặc định (không địa hình) tile Sông Khoai nằm **thấp hơn mặt globe 25 m** (geoid thấp hơn ellipsoid): hệ
  ngoài bật kiểm sâu với mặt đất (`depthTestAgainstTerrain` của Cesium) sẽ không thấy tile. Đúng thiết kế; đúng chỗ khi có địa
  hình thật + `sanNen` thật.
- **`EXT_mesh_gpu_instancing`** (bắt buộc ở lớp `cay-den`): viewer không hỗ trợ sẽ **mất cây, đèn, xe đỗ, pin mặt trời** (`meta.json`
  ghi cảnh báo `EXT_mesh_gpu_instancing`). CesiumJS ≥ 1.97 và 3DTilesRendererJS (với plugin) có hỗ trợ.
- Validator báo ~110 cảnh báo "tangent space" ở `cong-trinh` (mô hình thư viện có normal map, không có TANGENT) — không chặn.
- Tệp `.tmp-*` sót (tiến trình dựng bị giết) được lần dựng sau tự xóa.
- **Lệnh dựng báo `đang dựng` mãi**: khóa `data/tiles/<id>/.khoa` mồ côi (pid trong khóa đã bị tiến trình khác dùng lại). Khóa
  quá 2 giờ tự bị cướp; muốn gỡ ngay: chắc chắn không có `tiles-worker`/`worker.mjs` nào đang chạy rồi xóa `data/tiles/<id>/.khoa`.
- pm2 restart giữa lúc dựng: worker cũ có thể chạy nốt song song với worker mới của máy chủ mới — khóa chặn hai lần dựng cùng dự án.
- Danh mục `/3d/<duAn>/` 404 trước lần công bố đầu (và khi không có quyền); trang sửa dùng `/api/du-an/<id>/ban-xem` thay thế.
- **Máy dev**: sau `npm run build` có `dist/tiles-worker.mjs`, máy chủ chạy với `SABAN_TILES=1` dùng bản bó đó — sửa
  `server/tiles/*` (hay `src/` mà bộ dựng dùng) **không có tác dụng** với dựng tự động cho tới lần build sau (lệnh
  `npm run tiles:build` thì luôn chạy mã nguồn).

**Node**: máy chủ + bộ dựng chạy được trên **Node ≥ 20.9** (đã chạy toàn bộ test 3D Tiles + bộ dựng đã bó trên Node 20.20.2; mốc
20.9 do `sharp` 0.35 đòi). `package.json` vẫn ghi `engines.node >=22` → `npm ci` trên Node 20 in cảnh báo `EBADENGINE` (không chặn
vì `engine-strict` tắt). `@cesium/*` (kéo theo validator) đòi Node ≥ 22.17 trong `engines` nhưng chỉ cảnh báo; validator chạy được
trên Node 20.20.2. Lưu ý: **Node 20 đã hết hỗ trợ (end-of-life) ngày 30/04/2026** — nên lên kế hoạch nâng Node của VPS; mã chỉ
cần ≥ 20.9.

**Phụ thuộc validator**: `3d-tiles-validator` nằm trong `dependencies` (bộ dựng không công bố khi chưa kiểm). Nó kéo
`3d-tiles-tools`, `cesium`, `better-sqlite3` và **`sharp` 0.32 lồng nhau** (tải libvips riêng lúc cài) bên cạnh `sharp` 0.35 của
dự án. `npm ci --omit=dev` sạch (máy dev, npm 11.19, có mạng): ~34 s, `node_modules` **415 MB** (bỏ validator chỉ còn ~65 MB). npm
11 báo "install scripts not yet covered by allowScripts" cho `sharp@0.32.6`/`better-sqlite3` nhưng các tệp nhị phân vẫn có (gói
dựng sẵn). **Cài sạch mới chỉ thử trên Windows**; trên Linux (VPS) `sharp` 0.32 tải libvips qua mạng lúc cài — đường này
**chưa thử**, VPS cần ra được Internet (GitHub/npm) khi `npm ci`. Thiếu gói validator (cài hỏng / bị bỏ) → **đóng khi lỗi**: lần dựng không công bố gì, `nhat-ky-dung.jsonl` và
`trang-thai.json` ghi `kiểm tile: validator hỏng (… Cannot find module '3d-tiles-validator' …)`, bản đang công bố giữ nguyên (có
test `tests/tiles-bundle.test.mjs`). Khuyến nghị: giữ trong `dependencies`; nếu VPS không cài được thì dựng ở máy khác rồi chép
`data/tiles/<id>/` lên (không chuyển sang `optionalDependencies`: khi đó cài thiếu sẽ im lặng và bản xem ngừng cập nhật).

### Runbook triển khai lên VPS (CHƯA CHẠY — cần người dùng xác nhận trước khi chạm máy chủ)

Máy `ebill-admin` (dùng chung, không đụng app khác), app `/opt/saban-songkhoai`, pm2 `saban-songkhoai`, nginx chỉ cho GET.
pm2 **phải** chạy dạng chuỗi lệnh `pm2 start "node server/index.mjs" --cwd /opt/saban-songkhoai` (không bao giờ
`pm2 start server/index.mjs` — máy chủ không mở cổng, nginx trả 502). Env hiện có: `PORT=8090 SABAN_ALLOWED_HOSTS=sabanso.tetdy.top`.
Thay `<tmp>` bằng thư mục tạm trên máy dev, `<ngày>` bằng ngày deploy (vd. `2026-12-08`). **Chưa xác nhận** VPS chạy pm2 bằng
user nào và ai sở hữu `/opt/saban-songkhoai` — bước 4 kiểm; mọi lệnh `pm2 …` dưới đây phải chạy bằng đúng user đó (mỗi user có
PM2 riêng). Đường dẫn vhost `/etc/nginx/sites-available/sabanso` lấy từ ghi chú deploy cũ — bước 8 xác nhận lại.

1. **Máy dev — chuẩn bị dữ liệu**: `npm run saban:seed-khao-sat` (tạo `data/du-an/songkhoai/khao-sat.json`); kiểm
   `data/du-an/songkhoai/du-an.json` có khối `caoDo`; tạo `data/3d-quyen.json` (mẫu ở trên; khóa sinh bằng lệnh `crypto`).
   **Chưa gửi khóa cho ai** — gửi ở bước 12, sau khi log nginx đã không ghi khóa.
2. **Build**: `node build.mjs --out <tmp>/app/dist` — kiểm có `dist/tiles-worker.mjs` và `dist/tiles-kiem.mjs` cạnh 4 trang HTML.
3. **Đóng gói** `<tmp>/app/`: `dist/`, `server/`, `package.json`, `package-lock.json`, `data/du-an/songkhoai/*.json` (gồm
   `khao-sat.json`; bỏ `*.bak`), `data/mo-hinh/` phẳng (bỏ `goc/`), `data/3d-quyen.json` (chứa khóa: `chmod 600`; trên Windows
   chmod không có tác dụng với tar, nên bước 6 đặt lại trên VPS). **Không** gói `src/`, `data/tiles/`.
4. **VPS — kiểm user và quyền** (chỉ đọc): `stat -c '%U:%G %a' /opt/saban-songkhoai /opt/saban-songkhoai/data`;
   `ps -eo user,pid,cmd | grep -E 'PM2|node server/index.mjs' | grep -v grep` (user chạy PM2 và máy chủ); với user đó
   `pm2 jlist | head -c 300` hoặc `pm2 describe saban-songkhoai` (thấy tiến trình = đúng user). Ghi lại `<user>:<group>` để dùng ở
   bước 6. Không rõ thì dừng và hỏi.
5. **VPS — sao lưu trước khi đè** (gói giải nén đè `server/`, `dist/`, `data/du-an/songkhoai/*.json`, `data/mo-hinh/thu-vien.json`,
   `data/3d-quyen.json`; `npm ci` xóa rồi cài lại `node_modules`): `du -sh /opt/saban-songkhoai` và `df -h /opt` — cần trống
   **≥ cỡ thư mục + 1 GB** (bản sao + `node_modules` mới ~415 MB + `data/tiles/` ~75 MB với 3 bản), rồi chép NGUYÊN thư mục,
   **kể cả `node_modules`**: `cp -a /opt/saban-songkhoai /opt/saban-songkhoai.bak-<ngày>`. Không đủ chỗ / chép hỏng thì dừng.
   (Bước 14 khôi phục bằng `mv` nên không cần bản sao thứ ba.)
6. **VPS — cài**: `cd /opt/saban-songkhoai && tar --no-same-owner -xzf /tmp/saban-songkhoai.tgz`; nếu người giải nén khác user
   ở bước 4 thì `chown -R <user>:<group> /opt/saban-songkhoai`; `chmod 600 data/3d-quyen.json` (chủ tệp phải là user chạy máy
   chủ, nếu không máy chủ không đọc được quyền → mọi `/3d/` 404); rồi `npm ci --omit=dev` (Node ≥ 20.9; cảnh báo `EBADENGINE` là
   bình thường). Máy chủ đang chạy đã nạp sẵn lúc khởi động mọi module nó import (`@gltf-transform/*`, `meshoptimizer`, `sharp` 0.35
   kéo theo) nên thường vẫn phục vụ trang/API đọc trong lúc `node_modules` bị thay (chưa kiểm trên VPS); nginx chỉ cho GET nên không
   ai tải GLB lên trong lúc đó. Nếu `npm ci` hỏng (`sharp@0.32`/`better-sqlite3`, mạng/libvips): **DỪNG**, đừng sửa tay
   `node_modules`, sang **bước 14** (khôi phục), rồi xem mục "Phụ thuộc validator".
7. **Dựng lần đầu tay** (thấy lỗi ngay, ~15–20 s), bằng user ở bước 4: `node --max-old-space-size=1024 dist/tiles-worker.mjs
   --du-an songkhoai --data data` → dòng `songkhoai: v1 — …`. Chạy tay không có `nice` và trần thời gian của bộ dựng tự động (một lần
   thì không sao; thêm `nice -n 10` ở đầu nếu muốn). **Lỗi thì DỪNG**: đọc `data/tiles/songkhoai/nhat-ky-dung.jsonl`, rồi sang
   **bước 14** (hoặc sửa và chạy lại nếu lỗi rõ ràng là dữ liệu). Máy chủ cũ vẫn chạy, chưa đổi gì ở nginx/pm2.
8. **nginx — TRƯỚC khi khởi động lại pm2** (bước 9 làm nginx trả 502 vài giây, và mỗi 502 ghi dòng yêu cầu — có thể chứa khóa —
   vào error log ở mức `error`). Mọi đoạn dưới đây **chưa thử trên nginx 1.24 của VPS**: chạy `nginx -t` trước mỗi lần
   `systemctl reload nginx`, xem vài dòng log sau khi nạp lại.

   a. **Xác nhận và sao lưu vhost**: `nginx -T 2>/dev/null | grep -n 'server_name.*sabanso'` và
   `grep -rln sabanso /etc/nginx/sites-enabled/ /etc/nginx/conf.d/` (vhost thật nằm đâu; dưới đây giả định
   `/etc/nginx/sites-available/sabanso`, đổi theo kết quả). Ghi lại các dòng `access_log`/`error_log` hiện có:
   `grep -n 'access_log\|error_log' /etc/nginx/sites-available/sabanso /etc/nginx/nginx.conf`. Sao lưu ra NGOÀI `sites-enabled`:
   `cp -a /etc/nginx/sites-available/sabanso /root/sabanso.nginx.bak-<ngày>`.

   b. **Log truy cập không chứa khóa** — đặt `map` + `log_format` ở mức `http { }` (vd. `/etc/nginx/conf.d/saban-log.conf`), và trong
   `server { }` của `sabanso` **THAY** (không thêm) mọi dòng `access_log` sẵn có bằng dòng dưới — còn sót một `access_log …`
   (hoặc dòng `access_log` ở mức `http { }` mà server kế thừa khi nó không có dòng nào) thì khóa vẫn bị ghi:

   ```nginx
   map $request_uri $saban_uri_an {
       ~^/3d/k/[^/]+(?<rest>/.*)?$  /3d/k/<an>$rest;
       ~^(?<p>[^?]*)\?              $p?<an>;
       default                      $request_uri;
   }
   log_format saban_an '$remote_addr - [$time_local] "$request_method $saban_uri_an" $status $body_bytes_sent "$http_user_agent"';
   # trong server { } của sabanso — thay MỌI access_log cũ của server này:
   access_log /var/log/nginx/sabanso.access.log saban_an;
   ```

   Cách đơn giản hơn: `access_log off;` trong `location /3d/k/ { … }` và `location = /xem.html { … }` (mất log của các trang đó).

   c. **`error_log` không định dạng lại được** — nginx luôn ghi `request: "GET /3d/k/<khóa>/… HTTP/1.1"` (và `?khoa=…`) cho lỗi
   upstream (502 khi máy chủ Node khởi động lại, hết giờ…). Cách duy nhất: hạ mức ghi của server `sabanso` xuống `crit` (lỗi upstream
   là mức `error` nên không bị ghi; mất luôn chẩn đoán 502 của server này):

   ```nginx
   # trong server { } của sabanso (dòng error_log cũ đã ghi lại ở 8a)
   error_log /var/log/nginx/sabanso.error.log crit;
   ```

   Nếu không muốn để `crit` thường trực: đặt dòng trên **trước bước 9**, `nginx -t && systemctl reload nginx`, làm bước 9–10, rồi
   trả dòng `error_log` cũ và nạp lại — và đặt lại `crit` trước mỗi lần khởi động lại máy chủ sau này (kể cả bước 14). Không đặt
   thì **một 502 khi khởi động lại SẼ ghi khóa** của ai đang mở trang xem có khóa lúc đó (lần đầu deploy chưa ai có khóa — bước 12).

   d. **CORS preflight**: `limit_except GET { deny all; }` (cho phép GET và HEAD) cũng chặn `OPTIONS`, nên hệ ngoài gửi preflight
   (header tùy biến, vd. một số viewer gửi `Range`/`If-None-Match` theo kiểu cần preflight) nhận 403 ở nginx. Nếu cần (`^~` để một
   `location ~ …` có sẵn trên VPS không giành mất đường dẫn `/3d/`):

   ```nginx
   location ^~ /3d/ {
       limit_except GET OPTIONS { deny all; }
       proxy_pass http://127.0.0.1:8090;
       # giữ các proxy_set_header … giống location / hiện có
   }
   ```
9. **Bật dựng tự động** (user ở bước 4): xóa tiến trình pm2 cũ rồi tạo lại với env mới (pm2 giữ env cũ khi `restart`):
   `pm2 delete saban-songkhoai`, rồi `PORT=8090 SABAN_ALLOWED_HOSTS=sabanso.tetdy.top SABAN_TILES=1 pm2 start "node
   server/index.mjs" --name saban-songkhoai --cwd /opt/saban-songkhoai`, `pm2 save`. Log (`pm2 logs saban-songkhoai`) phải có
   `Dựng tile tự động: bật`. Máy chủ không lên → **bước 14**.
10. **Kiểm từ ngoài**:

    ```bash
    curl -sI https://sabanso.tetdy.top/3d/songkhoai/ | head -1                         # 200 (404 nếu chưa công bố / không công khai)
    curl -s  https://sabanso.tetdy.top/3d/songkhoai/ | head -c 300                     # rev, ngayDung, dangDung:false, loi:null
    curl -sI https://sabanso.tetdy.top/3d/songkhoai/tat-ca/tileset.json | grep -i -E '^(HTTP|cache-control|access-control)'
    curl -sI https://sabanso.tetdy.top/3d/k/khong-phai-khoa-that-xxxxxxxxxxxxxxxxxxxxxxx/songkhoai/ | head -1   # 404
    curl -s  https://sabanso.tetdy.top/api/du-an/songkhoai/ban-xem                    # { rev, …, chuaCoBan:false }
    curl -sI https://sabanso.tetdy.top/saban.html?du-an=songkhoai | head -1            # 200: trang sửa vẫn chạy
    ```

    Rồi mở `https://sabanso.tetdy.top/xem.html?du-an=songkhoai`. Thử một khóa (nếu có) bằng trình duyệt rồi xem
    `tail -3 /var/log/nginx/sabanso.access.log`: phải thấy `/3d/k/<an>/…`, `?<an>`, không thấy khóa.
11. **Kiểm log có khóa không** (làm hết sức, không bảo đảm). Chỉ đếm dòng có dạng yêu cầu của app này với chuỗi ≥ 32 ký tự (khóa
    thật); dòng đã che (`/3d/k/<an>/…`, `?<an>`) và `?khoa=` ngắn của app khác không khớp. Error log chỉ xét dòng có
    `host: "sabanso.tetdy.top"`; access log `combined` dùng chung (nơi `sabanso` ghi TRƯỚC bước 8b, nếu nó không có `access_log`
    riêng) không có tên máy nên lọc theo đường dẫn:

    ```bash
    KEY='(/3d/k/[A-Za-z0-9_-]{32,}|/xem\.html\?[^ "]*khoa=[A-Za-z0-9_-]{32,})'
    for f in /var/log/nginx/error.log /var/log/nginx/sabanso.error.log; do [ -f "$f" ] && echo "$f: $(grep -F 'host: "sabanso.tetdy.top"' "$f" | grep -cE "$KEY")"; done
    for f in /var/log/nginx/access.log /var/log/nginx/sabanso.access.log; do [ -f "$f" ] && echo "$f: $(grep -cE "\"[A-Z]+ $KEY" "$f")"; done
    for f in /var/log/nginx/*.log.1; do [ -f "$f" ] && echo "$f: $(grep -cE "$KEY" "$f")"; done
    for f in /var/log/nginx/*.gz; do [ -f "$f" ] && echo "$f: $(zgrep -cE "$KEY" "$f")"; done
    ```

    (Biểu thức giả định khóa sinh theo mẫu ở trên — base64url, chỉ `A-Za-z0-9_-`; khóa có ký tự khác thì sửa lớp ký tự. Tệp xoay
    vòng `.log.1`/`.gz` đếm thô theo dạng đường dẫn — có số > 0 thì mở xem tay xem có phải `sabanso` không.)

    **Chỉ khi cần** (có dòng chứa khóa thật của `sabanso`): sao bản gốc vào chỗ chỉ root đọc được TRƯỚC, xóa đúng các dòng đó, so số
    dòng, nạp lại nginx, rồi **xóa bản sao** (nó chứa khóa). Dưới đây cho `error.log`/`access.log` dùng chung; tệp `sabanso.*.log`
    nào ở trên có số > 0 thì làm tương tự (lệnh `sed` kiểu error cho `*.error.log`, kiểu access cho `*.access.log`):

    ```bash
    install -d -m 700 /root/log-truoc-xoa-<ngày>
    cp -a /var/log/nginx/error.log /var/log/nginx/access.log /root/log-truoc-xoa-<ngày>/
    sed -i -E '/host: "sabanso\.tetdy\.top"/{/(\/3d\/k\/[A-Za-z0-9_-]{32,}|\/xem\.html\?[^ "]*khoa=[A-Za-z0-9_-]{32,})/d}' /var/log/nginx/error.log
    sed -i -E '/"[A-Z]+ (\/3d\/k\/[A-Za-z0-9_-]{32,}|\/xem\.html\?[^ "]*khoa=[A-Za-z0-9_-]{32,})/d' /var/log/nginx/access.log
    wc -l /root/log-truoc-xoa-<ngày>/*.log /var/log/nginx/error.log /var/log/nginx/access.log   # chỉ bớt đúng số dòng đã đếm
    ls -l /var/log/nginx/error.log /var/log/nginx/access.log                                      # chủ/quyền như cũ
    nginx -t && systemctl reload nginx                                                             # nginx mở lại tệp log
    rm -rf /root/log-truoc-xoa-<ngày>
    ```

    Tệp `.gz` không sửa tại chỗ được: giải nén, lọc bằng cùng biểu thức, nén lại — làm tay, chỉ khi cần. **Khóa nào đã từng vào log
    thì coi như lộ: đổi khóa** (sinh khóa mới, thay trong `data/3d-quyen.json`).
12. **Gửi khóa cho đơn vị** — chỉ sau bước 10–11 (log truy cập đã che khóa; error log của `sabanso` ở `crit`, hoặc chấp nhận
    rằng 502 sau này sẽ ghi khóa — bước 8c): gửi qua kênh riêng, **không** dán vào ticket/chat chung.
13. **Quay lui một phần** (giữ bản app mới): tắt dựng tự động = tạo lại tiến trình pm2 như bước 9 nhưng **không** có
    `SABAN_TILES=1`; gỡ bản xem = xóa `songkhoai` khỏi `congKhai` trong `data/3d-quyen.json` (có hiệu lực ngay) hoặc xóa
    `data/tiles/songkhoai/`. Trang sửa không phụ thuộc tile (chỉ dòng trạng thái báo "chưa có bản").
14. **Khôi phục bản trước** (`npm ci` hỏng, dựng lần đầu hỏng, máy chủ mới không lên, …) từ bản sao bước 5, bằng `mv` (tức thì,
    không cần thêm chỗ; sau đó không còn bản sao — muốn giữ thì `cp -a` lại). Khởi động lại sinh 502 vài giây: nếu đã có khóa đang
    dùng, kiểm error log của `sabanso` đang ở `crit` (bước 8c) TRƯỚC khi chạy, nếu không thì các 502 đó ghi dòng yêu cầu — làm lại
    bước 11 sau đó. Chạy bằng user ở bước 4:

    ```bash
    pm2 delete saban-songkhoai
    mv /opt/saban-songkhoai /opt/saban-songkhoai.hong-<ngày>          # giữ lại để xem lỗi; xóa sau
    mv /opt/saban-songkhoai.bak-<ngày> /opt/saban-songkhoai
    PORT=8090 SABAN_ALLOWED_HOSTS=sabanso.tetdy.top pm2 start "node server/index.mjs" --name saban-songkhoai --cwd /opt/saban-songkhoai
    pm2 save
    curl -sI https://sabanso.tetdy.top/saban.html?du-an=songkhoai | head -1            # 200
    ```

    Env giống hệt bản trước (không có `SABAN_TILES`). Dữ liệu sửa trên trang trong khoảng giữa bước 6 và lúc khôi phục nằm ở
    `/opt/saban-songkhoai.hong-<ngày>/data/du-an/` — chép tay `cong-trinh.json`/`nhat-ky.jsonl` về nếu cần. nginx: các đoạn ở bước 8
    không phụ thuộc phiên bản app nên có thể giữ; muốn trả cấu hình cũ: `cp -a /root/sabanso.nginx.bak-<ngày>
    /etc/nginx/sites-available/sabanso`, rồi (tùy chọn) xóa `/etc/nginx/conf.d/saban-log.conf` — **sau** khi vhost cũ đã về, vì vhost
    mới tham chiếu `saban_an` — rồi `nginx -t && systemctl reload nginx`.

Danh sách lệnh (chưa chạy — cần người dùng xác nhận). Khối **máy dev**: lưu thành tệp (vd. `<tmp>/dong-goi.sh`) rồi chạy
`bash <tmp>/dong-goi.sh` từ gốc repo — có `set -euo pipefail` nên dừng ở lỗi đầu tiên (đừng dán thẳng vào terminal: `exit` sẽ đóng
terminal). Khối **VPS**: gõ từng dòng bằng user ở bước 4, đọc kết quả rồi mới sang dòng sau; bước 4, 8, 11 làm tay:

```bash
# máy dev
set -euo pipefail
npm run saban:seed-khao-sat
test -f data/3d-quyen.json || { echo "THIẾU data/3d-quyen.json — tạo theo mẫu trong README trước"; exit 1; }
node -e "const d=require('./data/du-an/songkhoai/du-an.json'); if(!d.caoDo||!Number.isFinite(d.caoDo.geoidN)||!Number.isFinite(d.caoDo.sanNen)){console.error('THIẾU khối caoDo { geoidN, sanNen, nguon } trong data/du-an/songkhoai/du-an.json');process.exit(1)}"
test -f data/du-an/songkhoai/khao-sat.json || { echo "THIẾU data/du-an/songkhoai/khao-sat.json"; exit 1; }
rm -rf /tmp/saban-deploy && mkdir -p /tmp/saban-deploy/app/data/du-an/songkhoai /tmp/saban-deploy/app/data/mo-hinh
node build.mjs --out /tmp/saban-deploy/app/dist
test -f /tmp/saban-deploy/app/dist/tiles-worker.mjs || { echo "THIẾU dist/tiles-worker.mjs sau build"; exit 1; }
test -f /tmp/saban-deploy/app/dist/tiles-kiem.mjs || { echo "THIẾU dist/tiles-kiem.mjs sau build"; exit 1; }
cp -r server package.json package-lock.json /tmp/saban-deploy/app/
cp data/du-an/songkhoai/*.json /tmp/saban-deploy/app/data/du-an/songkhoai/
find data/mo-hinh -maxdepth 1 -type f -exec cp {} /tmp/saban-deploy/app/data/mo-hinh/ \;
cp data/3d-quyen.json /tmp/saban-deploy/app/data/ && chmod 600 /tmp/saban-deploy/app/data/3d-quyen.json
tar -C /tmp/saban-deploy/app -czf /tmp/saban-deploy/saban-songkhoai.tgz .
scp /tmp/saban-deploy/saban-songkhoai.tgz ebill-admin:/tmp/
# gói chứa khóa: xóa /tmp/saban-deploy sau khi deploy xong

# VPS (ssh ebill-admin) — <ngày>, <user>:<group> thay theo bước 4
du -sh /opt/saban-songkhoai; df -h /opt                                                  # trống ≥ cỡ thư mục + 1 GB
cp -a /opt/saban-songkhoai /opt/saban-songkhoai.bak-<ngày>
cd /opt/saban-songkhoai && tar --no-same-owner -xzf /tmp/saban-songkhoai.tgz
chown -R <user>:<group> /opt/saban-songkhoai                                             # chỉ khi người giải nén khác <user>
chmod 600 data/3d-quyen.json
npm ci --omit=dev                                                                         # hỏng → DỪNG, bước 14
node --max-old-space-size=1024 dist/tiles-worker.mjs --du-an songkhoai --data data       # hỏng → DỪNG, bước 14
# bước 8 (nginx) làm tay ở đây, TRƯỚC khi đổi pm2
pm2 delete saban-songkhoai
PORT=8090 SABAN_ALLOWED_HOSTS=sabanso.tetdy.top SABAN_TILES=1 pm2 start "node server/index.mjs" --name saban-songkhoai --cwd /opt/saban-songkhoai
pm2 save
rm -f /tmp/saban-songkhoai.tgz                                                            # gói chứa khóa
# bước 10 (curl), bước 11 (kiểm log), rồi bước 12 (gửi khóa)
```

## Sa bàn số KCN Sông Khoai (bản demo trong app OSM)

Mở trang là tự dựng cụm GĐ1 phía tây KCN Sông Khoai (Quảng Yên, Quảng Ninh). Nút **KCN Sông Khoai** ở thanh trên dựng lại. Thêm `?noauto` vào địa chỉ để mở trang trống.

- **Lô**: 199 lô từ bản vẽ QH04 (điều chỉnh QHCT 1/500, ACUD), kèm mã lô, chiều cao cho phép, mật độ tối đa. Tim đường lấy từ QH06A.
- **Công trình hiện trạng**: 100 công trình (nhà, sân bóng, công viên, hồ, bãi) khoanh từ ảnh vệ tinh Esri chụp 8/1/2026. AI (Claude) khoanh, **chưa duyệt**. Chiều cao là **ước lượng**: chưa có BIM/IFC.
- Lô có công trình khoanh: dựng đúng các công trình đó. Lô chưa khoanh: vẫn dựng khối ước tính theo loại đất.
- Hệ toạ độ DWG giả định là VN2000 kinh tuyến trục 107°45' (chồng lên ảnh vệ tinh khớp, ACUD chưa xác nhận).

Dữ liệu nằm trong `src/assets/songkhoai.json`, tạo bằng các script ở `tools/songkhoai/` (xem đầu mỗi file):

```
extract_lots.py   DWG QH04 (đã đổi sang DXF bằng ODA File Converter) -> lô GeoJSON WGS84
dwg_layers.py     xuất layer DWG chọn lọc (chỉ giới xây dựng, chỉ giới đường đỏ...) làm ngữ cảnh khoanh
overlay.py        tải ảnh Esri, chồng ranh lô để kiểm
ai_tile.py        cắt ô ảnh có lưới + ranh lô + chỉ giới; đổi bản khoanh (toạ độ điểm ảnh) ra GeoJSON
ai_check.py       vẽ bản khoanh lên ảnh để soát
make_asset.py     gói lô + đường + công trình -> src/assets/songkhoai.json (gỡ chồng lấn: nhà thấp bị cắt phần đè lên nhà cao)
```

## Nguồn dữ liệu

| Nguồn | Lấy gì | Ghi chú |
|---|---|---|
| OpenStreetMap qua **Overpass API** | Nhà vẽ tay (số tầng, chiều cao, màu, kiểu mái nếu có), đường, đường sắt, sông, hồ, công viên, đình chùa, di tích, tường rào | Hỏi `overpass-api.de` trước. Quá 7 giây chưa trả lời (hoặc lỗi) thì hỏi thêm `overpass.private.coffee` và `maps.mail.ru`, máy nào trả trước thì dùng, các yêu cầu còn lại bị huỷ. |
| **Open Buildings** (Google + Microsoft, bản gộp của VIDA) trên `data.source.coop` | Đường viền nhà dò từ ảnh vệ tinh, kèm độ tin cậy | File GeoParquet chia theo nước và theo ô S2 cấp 6, mỗi file tới vài GB. App chỉ đọc phần chân file và đúng những nhóm dòng / trang có `bbox` giao với khu đã vẽ (yêu cầu HTTP Range, thư viện hyparquet). |
| **Nominatim** | Tên khu (vd. “Hiệp Hoà, Quảng Ninh”) và mã nước để biết đọc thư mục Open Buildings nào | Cũng dùng cho ô tìm địa điểm. |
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
  scene/stage.js          khung cảnh dùng chung (renderer, camera, đèn, nền) cho app OSM và sa bàn
  saban/                  trang sa bàn KCN theo lô (nền, lô, thư viện GLB, đặt công trình, thẻ, gọi API)
  chitiet/                trang chi tiết công trình (hiện là trang chờ đợt 3)
  assets/songkhoai.json   dữ liệu KCN Sông Khoai (lô, đường, công trình hiện trạng)
tests/                    kiểm thử lõi (*.test.mjs); tests/e2e/ kiểm thử trình duyệt (Playwright, npm run test:e2e)
server/                   máy chủ Node cho sa bàn: trang tĩnh, API dự án, thư viện mô hình, công trình
scripts/saban/            nhập lớp quy hoạch (PostGIS/Shapefile) vào data/; seed-models.mjs nạp mẫu GLB
data/                     dữ liệu sa bàn khi chạy (git bỏ qua; sao lưu = chép thư mục này)
models/                   GLB mẫu do người dùng làm (nạp bằng npm run saban:seed)
tools/songkhoai/          script Python tạo dữ liệu Sông Khoai từ DWG + ảnh vệ tinh
```

Giấy phép dữ liệu: © OpenStreetMap contributors (ODbL). Open Buildings: Google (CC BY 4.0), Microsoft (ODbL), bản gộp của VIDA. Hãy giữ dòng ghi nguồn trong app khi đăng lên mạng.

Lưu ý: các máy chủ Overpass/Nominatim miễn phí có giới hạn tần suất. App lưu kết quả của mỗi khu trong trình duyệt 3 ngày (IndexedDB) để không phải hỏi lại.
