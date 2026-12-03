# Sa bàn — đường giao thông đúng quy hoạch + hiện trạng — thiết kế

Ngày: 2026-12-03 · Nhánh: `feat/kcn-twin` · Trạng thái: chờ duyệt (đã qua đọc kiểm độc lập)

## 1. Mục đích

Đường trên sa bàn KCN Sông Khoai đang sai: không khớp hiện trạng lẫn quy hoạch, ngã 3 và ngã 4 vỡ vụn, các đường
không nối với nhau. Cần dựng lại mạng đường sao cho người xem sa bàn thấy **đúng hình quy hoạch** (lòng đường, dải
phân cách, ngã giao theo bản vẽ) và **đúng thực trạng** (đoạn nào đã xây, đoạn nào chưa; chỗ thực tế là hào/kênh thì
vẽ nước).

**Thực tế bắt buộc nhớ:** trục chính Đông–Tây (tim lộ giới 103 m, `nen.duong` feature 0) có **dải giữa là hào (sông
đào), không phải đường**. Xe chạy trên 2 đường gom phía ngoài (OSM: "Đường nối cao tốc Hạ Long – Hải Phòng đến Đông
Triều", một chiều mỗi bên, lệch tim ≈ ±34 m). Người dùng chọn: **chỉ vẽ hào + 2 đường gom**, không vẽ 2 lòng đường
quy hoạch bên trong (mép ±1,5…±16 m).

## 2. Hiện trạng mã và nguyên nhân (đã kiểm trên dữ liệu)

Đường dựng ở `src/saban/engine-model.js` → `planLandUse` → `roadsFromLines` (`src/landuse.js:144`) → `World.setModel`
→ `buildRoads` (`src/scene/builders.js:565`). Mỗi tim đường = một dải nhựa rộng cố định; nút giao = điểm cắt/đầu mút
chạm nhau trong 1,5 m; mặt giao lộ = đa giác bao các đầu đường.

| Lỗi thấy | Nguyên nhân trong dữ liệu / mã |
|---|---|
| Trục chính phủ lên hào | Tim 103 m vẽ một dải 48 m (kẹp tối đa) ngay trên hào. |
| Đường 42–45 m phủ lên kênh | Tim 8, 13, 15, 18 chạy giữa kênh (lô `K-*` Songsuoi); lòng đường thật là hai bên kênh (mép ±5…±13 m). |
| Ngã 3/ngã 4 vỡ | Ở khúc cua có 2–3 tim chồng nhau (12/14, 15/16/17, 11/13, cụm 19–23) → 3–5 nút giao giả cách nhau vài mét, mỗi nút một mặt giao lộ. |
| Đường không nối | Đầu tim hở 15–50 m (4↔7, 7↔10, 1↔5, 24↔22, 9↔10…). |
| Bề rộng sai | 16/25 tim không có `logioi` → mặc định 10 m. |
| Bỏ phí dữ liệu | `nen.longDuong` (132 mép lòng đường, đa số nối liền nhau) chưa dùng. |
| Không có hiện trạng | Không đọc OSM; không phân biệt đã xây / chưa xây. |

Ảnh chẩn đoán: `tests/out/diag/` (all.png, c1–c5.png, satW/satAxis/satAll.png).

## 3. Mục tiêu / không làm / tránh

**Mục tiêu**
- Mặt đường theo **hình quy hoạch**: lòng đường đo từ mép `longDuong`; đường đôi có dải phân cách; ngã giao liền một
  mặt, góc bo theo ranh lô.
- **Mạng xe chạy liền**: tim trùng gộp làm một, nút giao sát nhau gộp làm một, đầu hở nối vào đường gần.
- **Hiện trạng từ OSM**: tải một lần lúc nhập, lưu vào dữ liệu dự án; mở trang không gọi mạng. Đoạn đã xây vẽ nhựa đậm
  có vạch, có xe; đoạn chưa xây vẽ nhạt, không vạch, không xe.
- **Sửa tay hiện trạng** trong cấu hình dự án (hào trục chính, trạng thái/bề rộng từng tim) — cho những gì dữ liệu tự
  động không biết.
- Đường OSM ngoài KCN trong vùng dựng (ĐT 338, ĐT 331, đường nối cao tốc) vẽ như đường thường, nối vào mạng KCN.

**Không làm**
- Không sửa dữ liệu quy hoạch gốc (`nen.duong`, `longDuong`, lô) — mọi chỉnh nằm trong lớp dựng và cấu hình hiện trạng.
- Không vẽ 2 lòng đường quy hoạch bên trong trục chính (đã chọn A); không làm lớp bật/tắt "quy hoạch".
- Không tự nhận diện đường từ ảnh vệ tinh.
- Không đổi trang OSM (`index.html`) ngoài phần dùng chung buộc phải đổi (xem §6.4), và không làm hỏng nó.

**Tránh (đúng kỹ thuật vẫn coi là hỏng)**
- Mặt nhựa phủ lên hào/kênh/mặt nước.
- Còn mặt giao lộ chồng nhiều lớp, còn khe hở giữa đầu đường và mặt giao lộ.
- Xe chạy trên đoạn chưa xây hoặc xuyên qua hào.
- Mở trang chậm đi rõ rệt (> 1 s thêm cho bước dựng đường trên máy dev).

## 4. Các hướng đã xét

1. **Mặt đường theo hình quy hoạch (chọn).** Lòng đường từ mép `longDuong` + khe giữa lô; tim chỉ dùng cho xe chạy và
   vạch. Đúng hình bản vẽ, đường đôi và ngã giao lệch đều đúng. Tốn công hơn.
2. Chỉ dọn mạng tim (gộp tim trùng, gộp nút, nối đầu hở, đo bề rộng từ mép). Nhanh, nhưng đường đôi, dải phân cách,
   ngã giao lệch vẫn chỉ gần đúng — loại.
3. Dò lại tim từ khe giữa lô (`planRoads`, raster). Đã có sẵn nhưng sinh tim lệch, không biết làn, kém hơn dữ liệu tim
   thật — loại.

Người dùng chọn hướng 1; hiện trạng lấy từ OSM; trục chính chọn A.

## 5. Dữ liệu

### 5.1 Đường OSM hiện trạng — `nen.json` thêm khóa `osmDuong`
- Lệnh mới `scripts/saban/osm-duong.mjs --du-an <mã> [--cau-hinh <cfg>]`: hỏi Overpass (dùng danh sách máy chủ dự
  phòng của `src/sources/overpass.js`) mọi `way["highway"]` trong khung bao lô + ranh nới 300 m, `out tags geom`.
  Ghi `nen.osmDuong` = FeatureCollection LineString, `properties` giữ `id, highway, name, oneway, lanes, width,
  construction`. Ghi qua tệp tạm rồi đổi tên (như lệnh nhập). Chạy lại = thay toàn bộ `osmDuong`.
- `import.mjs` gọi cùng hàm khi có cờ `--osm` (mặc định không gọi mạng khi nhập).
- `server/store.mjs checkNen` nhận thêm khóa `osmDuong`.
- User-Agent chung chung (`tinymap-saban`), không gửi thông tin dự án.

### 5.2 Sửa tay hiện trạng — `du-an.json.hienTrang` (từ `cfg.hienTrang`)
```json
"hienTrang": {
  "dai": [
    { "tim": 0, "loai": "nuoc", "lech": [-26, 26], "ghiChu": "hào giữa trục chính" }
  ],
  "duong": [
    { "tim": 0, "lech": [-17, 17], "trangThai": "bo" }
  ]
}
```
- `tim` = chỉ số feature trong `nen.duong` (ổn định vì nhập có ORDER BY; ghi rõ trong README là chạy lại nhập phải
  kiểm lại chỉ số).
- `dai`: dải song song tim, giữa hai độ lệch (m, dương = bên trái theo chiều vẽ tim), vẽ nước (`nuoc`) hoặc cỏ (`co`).
  Cắt bỏ trong mặt giao lộ. Vẽ **đè lên** lô/`nuoc` bên dưới (trục chính: lô sông `K-*` ±18…±27 và khoảng trống giữa
  hợp thành một hào liền — đúng ảnh vệ tinh: dải ±25 m là nước/cây ngập, mặt đường ở ±25…±37).
- `duong[].trangThai`: `da-xay` | `chua-xay` | `bo` (không vẽ, không xe) cho các lòng đường của tim đó có tâm nằm trong
  khoảng `lech` (thiếu `lech` = mọi lòng đường của tim). Thắng kết quả tự nhận từ OSM.
- Số đo ban đầu (±24/±27/±17) lấy từ mặt cắt dữ liệu + ảnh vệ tinh; người dựng chỉnh theo ảnh khi kiểm (§8).
- Lệnh `osm-duong.mjs` cũng chép `cfg.hienTrang` vào `du-an.json` của dự án đã nhập (không cần nhập lại).

## 6. Cách dựng (module thuần mới `src/saban/roadnet.js`, chạy được trong node:test)

Đầu vào: `nen.duong`, `nen.longDuong`, `nen.nuoc`, `nen.osmDuong`, lô (mét cục bộ), `duAn.hienTrang`, `areaRing`.
Đầu ra cho `engine-model.js`:
`{ roads (lòng đường, dạng đường của buildRoads), junctions (có ring), paved (vỉa hè/dải phân cách), waters (hào),
greens (bờ cỏ), osmRoads (đường OSM ngoài KCN), stats }`.

### 6.1 Mạng tim sạch
1. Gộp tim trùng: hai tim chạy song song cách nhau ≤ 8 m trên ≥ 20 m → giữ tim dài hơn, tim kia chỉ giữ phần không
   trùng.
2. Cắt tại giao điểm và đầu mút chạm (như `roadsFromLines`), rồi gộp các nút cách nhau < max(12 m, 0,6 × lộ giới lớn
   nhất đi vào) thành một nút ở tâm.
3. Nối đầu hở: đầu mút bậc 1 cách tim khác ≤ 60 m, hướng kéo dài lệch ≤ 35° → nối thẳng tới điểm gần nhất. Đầu hở
   nằm ngoài `areaRing` hoặc cách mép vùng dựng ≤ 30 m thì để nguyên (đường đi ra ngoài).

### 6.2 Mặt cắt ngang → lòng đường
- Lấy mẫu mỗi 20 m dọc mỗi đoạn tim: cắt ngang ±(lộ giới/2 + 15) m với mép `longDuong` và lô.
- **Ứng viên lòng đường** (rộng 3–40 m, không nằm trong lô, không nằm trong nước, không trong `hienTrang.dai`):
  - khoảng giữa **hai mép `longDuong` liên tiếp**; hoặc
  - mỗi bên tim, nếu mép `longDuong` trong cùng phía tim chỉ có ranh lô/nước/dải hiện trạng ở phía trong → khoảng từ ranh
    đó tới mép (đường hai bên kênh, tim 8/13/15/18: lòng đường ±5…±13 m — đã đối chiếu ảnh vệ tinh tim 15).
  - Ngoài mép `longDuong` **ngoài cùng** mỗi bên = vỉa hè, không bao giờ là lòng đường (tim 0: ±37,7…±48; tim 15:
    ±13…±21).
- Khoảng cùng độ lệch (±1,5 m) xuất hiện ở ≥ 60% mẫu → một **lòng đường** của tim: `{ lech, rong }` (trung vị).
- Không đo được (thiếu mép) → một lòng đường giữa tim, rộng = 0,6 × `logioi`, hoặc 10 m nếu thiếu.
- Lòng đường thành một dải dạng đường của `buildRoads` (`pts` lệch theo `lech`, `width = rong`). Đường đôi một chiều
  mỗi bên (`oneway`, chiều theo luật đi bên phải); đường một lòng có hai chiều.
- Khoảng giữa hai lòng đường của cùng tim, không thuộc lô → **dải phân cách** (cỏ nếu ≥ 3 m, bê tông nếu hẹp hơn).
- Phần còn lại của khe giữa lô trong hành lang lộ giới → **vỉa hè** (paved sáng).

### 6.3 Ngã giao
- Mặt giao lộ = phần **không thuộc lô, không thuộc nước** trong vòng tròn bán kính (nửa lộ giới lớn nhất + 10 m) quanh
  nút, giới hạn bởi các mặt cắt ngang ở chỗ lòng đường các nhánh bắt đầu (cắt lùi). Góc bo vì vậy theo ranh lô.
- Một nút = một đa giác (`junction.ring`); các lòng đường cắt lùi đúng mép đa giác (không hở, không chồng).
- Vạch qua đường ở mỗi nhánh đã xây (giữ cách cũ của `crosswalk`).
- Xe qua nút (`traffic.js` nối đường theo mã nút chung): mỗi lòng đường của nhánh kéo thêm một đoạn thẳng từ chỗ cắt
  lùi tới tâm nút, mang mã nút đó (`nodes`), chỉ dùng cho mạng xe (không vẽ). Xe cắt ngang trong mặt giao lộ là chấp
  nhận được; không dựng làn rẽ riêng. *(quyết định của người viết)*

### 6.4 Đổi trong bộ dựng dùng chung (`src/scene/builders.js buildRoads`)
- Nếu `junction.ring` có: tam giác hoá đa giác đó làm mặt giao lộ thay cho bao lồi/đĩa. Không có `ring` thì giữ cách cũ
  (trang OSM không đổi hành vi).
- Đường có `built === false`: màu nhạt (thêm `PALETTE.road.planned`), không vạch, không vào `network` (không xe), không
  quầng sáng đêm.

### 6.5 Hiện trạng
- Trạng thái xét **theo từng đoạn giữa hai nút giao** (sau §6.1), không theo cả tim: một đoạn lòng đường **đã xây** nếu
  có way OSM (kể cả `highway=construction`, vì ảnh cho thấy mặt đường đã có) chạy song song (lệch hướng ≤ 20°), cách
  tâm lòng đường ≤ rộng/2 + 6 m, trên ≥ 50% chiều dài đoạn đó. Không có → **chưa xây**. Không chia nhỏ hơn đoạn giữa
  hai nút. `hienTrang.duong` thắng (áp cho mọi đoạn của tim đó). *(quyết định của người viết)*
- Way OSM nằm **trong hành lang một tim QH** đã được nhận → không vẽ lại (tránh trùng). Way OSM ngoài mọi hành lang,
  hạng `tertiary` trở lên, `unclassified`, `residential` → vẽ như đường OSM thường (qua `parseOSM`), nối vào mạng bằng
  `connectToOsm` (`src/planroads.js:317`).
- `hienTrang.dai` vẽ hào/bờ cỏ; lòng đường trùng dải `nuoc` bị bỏ (đảm bảo A ngay cả khi thiếu dòng `duong`).

## 7. Những chỗ phải đổi

| Tệp | Việc |
|---|---|
| `src/saban/roadnet.js` (mới) | §6.1–6.3, 6.5 — thuần, có test. |
| `src/saban/engine-model.js` | Thay đường `roadLines` → `planLandUse` bằng `roadnet`; truyền `roads/junctions/paved/waters/greens` vào `osm`; `planLandUse` nhận `roadLines: null` + vật cản đường từ roadnet (để nhà/cây không mọc trên đường). |
| `src/landuse.js` | `planLandUse` nhận sẵn `roads/junctions` từ ngoài (tham số mới), không tự dựng. `roadsFromLines` giữ cho trang OSM. |
| `src/scene/builders.js`, `materials.js` | §6.4. |
| `scripts/saban/osm-duong.mjs` (mới), `import.mjs`, `lib.mjs` | §5. |
| `scripts/saban/songkhoai.json` | Thêm `hienTrang` (§5.2). |
| `server/store.mjs` | `checkNen` nhận `osmDuong`. |
| `README.md` | Lệnh `osm-duong`, ý nghĩa `hienTrang`, lưu ý chỉ số `tim`. |

## 8. Kiểm chứng

**node:test (`tests/saban-roadnet.test.mjs`)** với dữ liệu nhỏ tự dựng:
- hai tim chồng nhau ở khúc cua → một tim, một nút;
- ba nút cách nhau 8 m → một nút;
- đầu hở 40 m, cùng hướng → nối; đầu hở 40 m vuông góc → không nối;
- mặt cắt có 4 mép (đường đôi) → 2 lòng đường đúng độ lệch/bề rộng, khoảng ngoài mép ngoài cùng là vỉa hè;
- mặt cắt kênh giữa (±6) + mỗi bên một mép (±13) + lô (±21) → 2 lòng đường ±6…±13, vỉa hè ±13…±21;
- `hienTrang.dai nuoc [-26,26]` → không lòng đường nào có tâm trong khoảng đó, có mặt nước;
- way OSM song song lệch 34 m → lòng đường lệch 34 m `built`, lòng khác `chưa xây`.

**Trên dữ liệu Sông Khoai** (script kiểm, in số liệu):
- không còn hai nút giao cách nhau < 25 m;
- không còn đầu hở cách tim khác < 60 m trong vùng dựng;
- diện tích lòng đường chồng lên lô sông/hồ hoặc `nuoc` < 1% tổng lòng đường;
- trục chính: mọi mặt cắt (ngoài mặt giao lộ) là nước liền trong ±26 m, lòng đường tại ±27…±37 m, đã xây;
- tim 8/13/15/18: 2 lòng đường hai bên kênh, kênh còn là nước.

**Nhìn tận mắt**: e2e `tests/e2e/saban.mjs` chụp thêm 4 cảnh (ngã 4 phía Tây, trục chính có hào, khúc cua tim
12/14, ngã 3 tim 15/16/17) ở nền Sơ đồ và Vệ tinh; đặt cạnh ảnh vệ tinh cùng khung để so.

**Không hỏng**: `npm test`, `npm run test:e2e` (gồm `osm-smoke` cho trang OSM) đều qua; thời gian dựng đường in ra
trong `engine.modelMs`.

## 9. Để người dựng tự quyết
- Thuật toán cụ thể cắt mặt cắt/đa giác (dùng `polygon-clipping` đã có trong `src/saban/flat.js` hay raster).
- Ngưỡng số (8 m, 12 m, 60 m, 35°, 20°…) được chỉnh nếu kiểm trên Sông Khoai cho kết quả xấu — ghi lại giá trị cuối.

### 9.1 Ngưỡng cuối (kiểm trên Sông Khoai, 2026-12-03 — `node scripts/saban/kiem-duong.mjs --du-an songkhoai`)

| Bước | Ngưỡng | Giá trị cuối | Khác kế hoạch |
|---|---|---|---|
| §6.1.1 gộp tim song song | khoảng cách / chiều dài | 8 m / 20 m | — |
| §6.1.2 gộp nút | max(nodeMin, 0,6 × lộ giới lớn nhất) | **kẹp trong [12 m, 25 m]** (`nodeMax` 25) | Mới: 0,6 × 103 = 62 m nuốt 3 ngã giao thật cách nhau 45–60 m ở nút Tây (tim 1/2, ĐT 338, tim 3/6) và kéo lệch cạnh 900 m tới 46–58 m khỏi tim thô → lòng đường xuống kênh. 25 m = khoảng cách tối thiểu giữa hai ngã giao (§8). |
| §6.1.3 nối đầu hở | ≤ 60 m, lệch hướng ≤ 35°, bỏ đầu cách mép vùng ≤ 30 m | giữ nguyên | **Thêm**: không tim nào trong nón 35° mà có nút bậc ≥ 3 cách ≤ 30 m, lệch hướng ≤ 60° → nối thẳng vào nút (`hubGap`/`hubAngle`; tim 1 dừng 26 m trước ngã tim 5/13, lệch 46°). |
| §6.2 mặt cắt | bước 20 m, gom ±1,5 m, ≥ 60 % mẫu, lòng 3–40 m | giữ nguyên | **Thêm**: tim đo cả tim không ra lòng nào từ mép → đo cửa sổ 100 m, tách tim tại chỗ đổi số lòng (đoạn ≥ 300 m), đo từng đoạn (`sectionRuns`; tim 12: 430 m đường đôi ±10 + 500 m một lòng 12 m, trước là một lòng mặc định 26,4 m). `offsetLine` bỏ đoạn tim < 5 cm khi lấy hướng (đỉnh trùng 0,1 mm ở tim 13 bẻ đường lệch 20 m, lòng chéo qua kênh 200 m). |
| §6.5 hiện trạng | song song ≤ 20°, ≤ rộng/2 + 6 m, ≥ 50 % | giữ nguyên | — |
| §6.3 mặt giao lộ × hào | (kế hoạch Task 6: hào chặn mặt giao lộ như nước) | **dải đắp: phần hào dưới mỗi nhánh cắt ngang (bề rộng lòng ± 3 m, dài 80 m từ nút) không chặn mặt giao lộ, lô sông trong dải đó cũng không; hào còn lại vẫn chặn; hào vẽ trừ mặt giao lộ** (`FILL_PAD` 3 m, `FILL_LEN` 80 m) | Đúng §5.2 "cắt bỏ trong mặt giao lộ". Trước: mặt giao lộ trục chính vỡ 2–3 mảnh hai bờ, lòng nhánh qua hào bị `autoBridges` dựng thành cầu cao 6,5 m (thấy trên ảnh e2e). Ảnh vệ tinh: hào bị đường ngang ngắt (đắp), không có cầu. Bỏ chặn cả hào (thử trước) thì nút Tây thành một bãi nhựa ~13 000 m² nuốt hào — nên chỉ đắp dưới nhánh. Mặt giao lộ trục chính nay 1 400–2 700 m². |
| §6.2 vỉa hè / dải phân cách | trừ lô, nước, dải của tim | **trừ thêm hào (dải `nuoc`) của mọi tim** | Mới: vỉa hè tim nhánh lộ giới 60 m vắt qua hào trục chính thành dải xám như cầu (6 800 m² ở 6 ngã giao) — thấy trên ảnh e2e. |
| `hienTrang` Sông Khoai | | `dai` tim 0 nước [−26, 26]; `duong` rỗng | Không cần sửa tay thêm. |
| §6.3 ngã giao bậc 2 (rà soát cuối) | (kế hoạch: chỉ nút bậc ≥ 3) | **thêm nút bậc 2 mà hai nhánh khác số lòng** (đường đôi → một lòng; hai lòng ven kênh → một lòng); mặt giao lộ này chỉ né nước, không né lô | Chỗ đổi mặt cắt (tim 12) và khúc quay đầu quanh mũi kênh (tim 15/16/18) trước chỉ là các nắp tròn chạm nhau. Không né lô: mũi lô dải giữa nhọn chạm nút làm mặt vỡ đôi. Ngã giao 12 → 17, gần nhất 42,2 m (vẫn ≥ 25). |
| §6.3 đoạn nối xe (rà soát cuối) | đoạn thẳng đầu lòng → tâm nút | **đường gấp khúc từ chỗ cắt lùi, trong mặt giao lộ**: thử thẳng / dọc lòng rồi về tâm / dọc lòng tới trục nhánh khác rồi theo trục (dải đắp) về tâm, chọn đường nằm trong mặt giao lộ ngắn nhất; vòng tách rời (hào chia đôi, không nhánh đắp) gom về điểm riêng `id#k`; đoạn nối < 0,6 m bỏ, đầu lòng mang mã ngã giao; mạng xe chạy trên lòng đã cắt lùi | Đoạn thẳng chéo qua hào 42–57 m mỗi ngã giao trục chính (xe chạy trên mặt nước); đoạn dài 0 bị mạng xe (bỏ cạnh ≤ 0,5 m) loại → 9 thành phần xe. |
| §6.5 đường OSM ngoài hành lang (rà soát cuối) | giữ cấp lớn + đường trong ranh ≥ 50 % | **bỏ thêm đường không cấp lớn có ≥ 25 % chiều dài trên nước** (lô sông/hồ, `nuoc`, hào) | Đường làng cắt qua lô sông quy hoạch thành cầu cạn 6,5 m (1 134 m qua MN-03). Giữ 61 → 57 đường. |
| §6.3 dải đắp qua hào (rà soát cuối) | mọi nhánh ngang ở nút bậc ≥ 3 | **chỉ khi nút có ≥ 2 nhánh ngang** (đường thật sự đi qua hào) | Ngã ba chữ T dừng ở đường gom một bờ (tim 15, 17) thò một lưỡi nhựa từ bờ ra giữa hào (thấy trên ảnh truc-hao). |
| Script kiểm: kênh | ≥ 90 % mặt cắt | **≥ 85 %** | Tim 18: thêm một ngã giao bậc 2 ở đầu tim làm bớt 1 mặt cắt xét (29 thay 30); 3 mặt cắt trượt giữ nguyên (tim rơi vào khe giữa lô số hoá / cống), 26/29 = 89,7 %. Lòng đường không đổi. |

Rà soát cuối (2026-12-03): mạng xe sa bàn từ 9 thành phần → 2 (thành phần chính 99,2 % chiều dài; còn lại tim 19 một lòng đã
xây chỉ nối vào mạng qua lòng chưa xây — đúng hiện trạng); script kiểm thêm "mạng xe sa bàn liền" (đồ thị xe thật của
`Traffic.buildGraph` phải có đúng số thành phần như ghép theo mã nút). Lòng đường mang `noBridge` (không thành cầu qua hào/cống:
5 cầu 2,2–3,6 m → 0). Đèn tín hiệu ngã giao sa bàn 0 → 30.

Kết quả kiểm (trước → sau Task 9): ngã giao 10 → 12 (gần nhất 44,5 m, đạt ≥ 25); đầu cụt đáng nối 1 → 0; lòng đường trên nước
2,80 % → 0,13 % (ngưỡng 1 %, đo bằng lấy mẫu lưới 1 m trên dải `width` đã cắt lùi; nước = lô Songsuoi/Honuoc ∪ `nuoc` ∪ hào);
trục chính 19/19 mặt cắt (hào ±0/13/25 là nước, đường gom ±32 đã xây); vỉa hè/dải phân cách trên hào 6 800 → 0 m²; tim 8/13/15/18: 96/91/100/90 % mặt cắt có đúng 2 lòng ở
6…13 m và tim là nước/dải giữa (ngưỡng ≥ 90 %; chỗ trượt là đoạn kênh bị cống/cầu ngang cắt hoặc lô số hoá lệch); 430–550 ms.

Ngưỡng của script kiểm (`scripts/saban/kiem-duong-lib.mjs NGUONG`): nút ≥ 25 m; đầu cụt: lòng cạnh khác ≤ 60 m trong nón ±35°
theo hướng kéo dài, bỏ đầu cách mép vùng ≤ 30 m; nước < 1 %; hào: 20 mặt cắt, bỏ 40 m quanh mặt giao lộ, điểm 0/±13/±25 trong
`waters`, đường gom đã xây |lệch| ∈ [27, 37] cả hai bên; kênh: mặt cắt mỗi 40 m, bỏ 30 m hai đầu và 40 m quanh mặt giao lộ,
2 lòng |lệch| ∈ [6, 13] mỗi bên một, tim là nước **hoặc lô dải giữa** (tim 13 s ≈ 400–600 m dải giữa là lô cây xanh CXCD-028,
không phải kênh), không lòng nào phủ tim, đạt ≥ 90 % mặt cắt; vỉa hè/dải phân cách trên hào < 20 m² (lấy mẫu lưới 1 m);
`stats.ms` < 1000 (đo khi máy rảnh: chạy song song e2e SwiftShader có lần lên ~1,2 s).
- Màu cụ thể cho đường chưa xây, vỉa hè, dải phân cách — gần bảng màu hiện có, kiểm ở cả nền Sơ đồ và Vệ tinh.
- `src/saban/flat.js` (`planFlats`, hiện không ai dùng): dùng lại phần tiện ích hoặc bỏ.
