# Twin KCN Phú Hà: module Tài sản (trạm XLNT) — thiết kế

Ngày: 2026-11-27 · Trạng thái: chờ duyệt

## 1. Mục đích

Thêm vào demo twin KCN Phú Hà một câu chuyện "dữ liệu xuống tới thiết bị". Câu chuyện đi qua đúng ba lớp của Hướng dẫn BIM 1986/QĐ-BXD:

1. **BIM** (mục 3.3.7, LOIN): mô hình công trình có cấu kiện kèm thuộc tính. Cấu kiện nào thiếu thông tin thì nhìn thấy ngay.
2. **Tài sản, bảo trì** (mục 3.8, 4.2.3): danh mục tài sản theo cấp, lịch bảo trì định kỳ, việc quá hạn.
3. **Cảm biến** (mục 3.8.4, 4.2.3, mức "bảo trì mô tả"): số liệu trực tiếp của thiết bị, vượt ngưỡng thì có cảnh báo.

Công trình: **trạm xử lý nước thải tập trung trên lô HTKT-01**. Dữ liệu hạ tầng Phú Hà đã có điểm "Trạm xử lý nước thải" nằm trong lô này (`phuha-hatang.json`, `t: 'xlnt'`). Sim cũng đã sinh số liệu COD/BOD/TSS/pH cho trạm.

Thông điệp khi demo: **máy thổi khí MTK-02 quá hạn bảo trì, độ rung tăng dần, twin phát hiện và chỉ đúng chỗ.**

Mọi số liệu là **giả lập**, sinh theo hạt giống như sim hiện có.

## 2. Mục tiêu / Không làm / Thất bại nếu

**Mục tiêu**
1. Có mô hình chi tiết trạm XLNT trong cảnh 3D. Bấm được từng cấu kiện.
2. Bảng 3 tab BIM / Tài sản / Cảm biến cho cấu kiện đang chọn.
3. Tô màu cấu kiện theo mức đủ thông tin LOIN.
4. Cảnh báo thiết bị chạy chung dải cảnh báo, tua 24 giờ và tour tự chạy đang có.

**Không làm**
- Đọc tệp IFC thật, thêm thư viện (web-ifc...).
- Sửa cấu kiện, thuộc tính, lịch bảo trì trên giao diện.
- Công trình thứ hai ngoài trạm XLNT.
- Lưu lệnh công việc vào IndexedDB hay xuất/nhập JSON.

**Thất bại nếu**
- Người trong ngành thấy vô lý. Ví dụ: máy thổi khí nằm trong bể; DO âm; bể lắng vuông khi nói là bể tròn; ngưỡng rung không theo thang ISO thường dùng.
- Mô hình chồng lên các khối nhà ước tính cũ hoặc lên cây.
- Fps tụt rõ khi mở module.
- `dist/index.html` vượt 3 MB.

## 3. Ràng buộc

- Giữ kiến trúc hiện có: chạy trên trình duyệt, không máy chủ, JS thuần + three.js, tiếng Việt.
- Tất định: cùng seed và cùng thời điểm `t` thì ra cùng số. Thao tác người dùng **không đổi số liệu sim**, để tua lại vẫn đúng. Thao tác chỉ đổi trạng thái sự kiện hoặc lệnh công việc trong phiên, như hiện nay.
- `sim.snapshot(t)` bị gọi hàng trăm lần mỗi lần tua (`eventCache` chạy theo phút). Phần tài sản thêm vào snapshot phải rẻ: không cấp phát lớn, không vòng lặp theo lịch sử.

## 4. Dữ liệu giả: `src/assets/phuha-xlnt.json`

```jsonc
{
  "lot": "HTKT-01",
  "anchor": [105.8690132, 20.8143338],   // tâm lô HTKT-01 (điểm xlnt của phuha-hatang.json nằm sát mép Đông nên không dùng làm gốc)
  "capacityM3d": 12000,
  "breakdown": ["KCN Phú Hà", "HTKT-01", "Trạm XLNT tập trung"],
  "systems": { "thu-gom": "Thu gom, điều hoà", "sinh-hoc": "Xử lý sinh học", "cap-khi": "Cấp khí", "lang": "Lắng, khử trùng", "bun": "Xử lý bùn", "dien": "Điện, điều khiển" },
  "elements": [
    {
      "id": "MTK-02",                      // mã thẻ thiết bị, hiện trên giao diện
      "asset": "PH-HTKT01-XLNT-MTK-02",    // mã tài sản (mục 3.8.2)
      "name": "Máy thổi khí số 2",
      "ifc": "IfcFlowMovingDevice",        // lớp IFC tương ứng (chỉ là nhãn)
      "system": "cap-khi",
      "lodG": 200,
      "shape": { "kind": "box", "at": [x, y, z], "size": [w, d, h] },   // mét, theo anchor
      "props": { "Nhà sản xuất": "…", "Model": "…", "Công suất (kW)": 37, "Vật liệu vỏ": "Gang", "Năm lắp đặt": 2023 },
      "docs": ["Hướng dẫn vận hành MTK.pdf", "Chứng chỉ xuất xưởng.pdf"],   // chỉ tên, không có tệp
      "maint": { "task": "Thay dầu, kiểm tra ổ bi", "periodDays": 90, "lastDoneDaysAgo": 102 },
      "sensors": ["vib", "amp"]
    }
  ],
  "pipes": [ { "from": "T-01", "to": "T-02", "d": 0.4 } ]
}
```

**19 cấu kiện**, chia theo hệ thống:

| Hệ thống | Cấu kiện (mã thẻ) | Hình |
|---|---|---|
| Thu gom, điều hoà | T-01 bể thu gom + song chắn rác, T-02 bể điều hoà, P-01 / P-02 bơm nước thải, MX-01 máy khuấy | Bể hộp, nổi 1,2 m; bơm trụ nhỏ trên nắp bể |
| Xử lý sinh học | T-03 bể thiếu khí, T-04A / T-04B bể hiếu khí | Bể hộp có mặt nước |
| Cấp khí | NMK nhà đặt máy thổi khí, MTK-01 / MTK-02 máy thổi khí | Nhà khung 1 tầng, máy đặt **trong nhà** |
| Lắng, khử trùng | T-05 bể lắng tròn, T-06 bể khử trùng, FIT-01 đồng hồ lưu lượng đầu ra | Bể **tròn** có cầu gạt |
| Xử lý bùn | T-07 bể chứa bùn, P-03 bơm bùn, MEB máy ép bùn | Bể hộp, máy hộp |
| Điện, điều khiển | NDH nhà điều hành, MCC-01 tủ điện | Nhà 2 tầng, tủ hộp |

Ống nối giữa các bể theo thứ tự xử lý: T-01 → T-02 → T-03 → T-04A/B → T-05 → T-06 → cửa xả; T-05 → T-07 (bùn).

**Ba cấu kiện thiếu thông tin có chủ ý** để demo phần kiểm LOIN:

| Cấu kiện | Thiếu |
|---|---|
| MX-01 | Vật liệu |
| P-03 | Mã tài sản |
| T-07 | Tài liệu O&M |

**Bảo trì:** mỗi thiết bị có `periodDays` và `lastDoneDaysAgo`. `lastDoneDaysAgo` tính lùi từ **ngày VN của `t`**, nên số ngày quá hạn không đổi theo ngày demo. MTK-02 đặt chu kỳ 90 ngày, làm lần cuối 102 ngày trước, nên lúc nào cũng **quá hạn 12 ngày**. Hai thiết bị khác đặt sắp đến hạn, trong 7 ngày tới.

## 5. Cảm biến và kịch bản

Thuần logic, trong `src/twin/asset/sensors.js`. Nhiễu dùng chung kiểu `noise(seed, key, t, stepMin)` của sim.

| Mã | Gắn với | Đơn vị | Bình thường | Ngưỡng |
|---|---|---|---|---|
| `vib` | MTK-01, MTK-02 | mm/s RMS | 1,8–2,8 | cam ≥ 4,5 · đỏ ≥ 7,1 (thang ISO 10816 máy nhóm II) |
| `amp` | MTK-01, MTK-02, P-01, P-02 | A | theo tải | không (chỉ hiển thị) |
| `do` | T-04A, T-04B | mg/L | 1,5–3,0 | cam < 1,0 |
| `level` | T-02 | % | 40–80 | cam ≥ 90 |
| `flow` | FIT-01 | m³/h | = lưu lượng XLNT của sim | không |

**Kịch bản MTK-02 lặp theo chu kỳ 6 giờ.** Lệch pha theo seed. Vì cửa sổ cảnh báo của twin là 6 giờ, lúc nào mở demo cũng thấy ít nhất một lần sự cố.

| Phút trong chu kỳ | Pha | Rung MTK-02 |
|---|---|---|
| 0–180 | Bình thường | 1,8–2,8 |
| 180–300 | Tăng dần | lên khoảng 6,5; qua 4,5 thì có cảnh báo **cam** |
| 300–320 | Nguy hiểm | trên 7,1, cảnh báo **đỏ** |
| 320–360 | Dừng bảo vệ | 0 |

Ở pha dừng bảo vệ:
- MTK-02 có dòng điện về 0, trạng thái "Dừng".
- **MTK-01 dự phòng chạy thay**, có rung bình thường và dòng điện.
- Hết pha, MTK-02 chạy lại, MTK-01 về chờ.

DO của bể hiếu khí giảm nhẹ trong lúc chuyển máy. Đây là điểm khớp, không sinh cảnh báo riêng.

Ngoài pha dừng bảo vệ, MTK-01 ở chế độ chờ: rung và dòng điện bằng 0.

**Snapshot:** `sim.snapshot(t)` có thêm `assets: { [id]: { state: 'run'|'standby'|'trip', vib?, amp?, do?, level?, flow? } }`.

## 6. Kiểm LOIN: `src/twin/asset/loin.js`

Bảng yêu cầu theo lớp IFC, kiểu IDS rút gọn:

| Lớp | Bắt buộc |
|---|---|
| Mọi cấu kiện | `asset` (mã tài sản), `ifc`, `system`, `shape`, `props["Vật liệu"]` hoặc `props["Vật liệu vỏ"]` |
| Thiết bị: mọi lớp khác `IfcTank` và `IfcBuilding` (vd. `IfcPump`, `IfcFlowMovingDevice`, `IfcFlowMeter`, `IfcElectricDistributionBoard`) | + Nhà sản xuất, Model, Công suất (kW), Năm lắp đặt, ít nhất 1 tài liệu O&M |
| Bể: `IfcTank` | + Dung tích (m³), ít nhất 1 tài liệu O&M |
| Nhà: `IfcBuilding` | + Số tầng, Diện tích sàn (m²) |

`checkLoin(element)` trả danh sách mục thiếu. `[]` nghĩa là đạt. Thuần logic, không DOM.

## 7. Bảo trì: `src/twin/asset/maint.js`

- `dueInfo(element, t)` → `{ lastDone, nextDue, daysLeft, overdue }`, tính theo ngày VN.
- `workOrders(element, t, seed)` → 3–5 lệnh công việc đã làm, lùi theo chu kỳ, lệch ±3 ngày theo seed. Mỗi lệnh có ngày, nội dung, người thực hiện (tên mẫu), kết quả.
- **Lệnh công việc sự cố:** khi có cảnh báo đỏ MTK-02 trong cửa sổ đang xem, thêm một lệnh "Kiểm tra rung bất thường".
  - Trạng thái lấy theo sự kiện tương ứng: Mới → Đã tiếp nhận → Đã xử lý.
  - Bấm "Đã xử lý" trên thẻ sự kiện thì lệnh đổi theo, giữ trong phiên.

## 8. Mô hình 3D: `src/twin/asset/model.js`

- Dựng từ JSON:
  - bể hộp và bể tròn có thành bê tông và mặt nước, dùng lại vật liệu nước của cảnh;
  - nhà là khối có mái;
  - thiết bị là hộp hoặc trụ màu kim loại;
  - ống là `TubeGeometry` nổi trên mặt đất 0,5 m.
- Mỗi cấu kiện là một `Mesh` riêng, có `userData.elementId`. 19 mesh cộng ống, nhẹ nên không cần gộp.
- API:
  - `buildPlant(json, proj)` → `{ group, meshes, select(id), tint(map|null), dispose() }`;
  - `select` làm viền sáng (emissive);
  - `tint` tô màu theo LOIN.
- **Gắn vào cảnh:**
  - Mô hình hiện mỗi khi nạp quy hoạch Phú Hà, kể cả ngoài twin.
  - Ngoài twin, bấm vào trạm hiện tooltip "Trạm XLNT tập trung (mô hình giả lập) · <tên cấu kiện>".
  - Trong twin, bấm vào cấu kiện thì chọn cấu kiện đó.
- **Không chồng hình:**
  - `planLandUse` nhận thêm `skipLots` (tập mã lô), nên lô HTKT-01 không sinh khối nhà ước tính.
  - Cây không mọc trong ranh lô này.
  - Điểm `xlnt` và ghim "XLNT" vẫn giữ.

## 9. Giao diện

**Module "Tài sản"**, thêm cuối menu module.

Chọn module này thì:
- Camera bay tới trạm, `dist` khoảng 180, góc nghiêng 50°.
- Mặc định chọn MTK-02.

**Cột trái: "Trạm XLNT 12.000 m³/ngđ"**
Ba bảng (giới hạn 3 bảng một cột của HUD):
- **Trạm XLNT 12.000 m³/ngđ:** lưu lượng hiện tại, LOIN đạt x/19.
- **Bảo trì:** số việc quá hạn, số việc đến hạn trong 7 ngày.
- **Thiếu thông tin (LOIN):** danh sách cấu kiện thiếu và mục thiếu.

Thiết bị đang cảnh báo đã hiện trên dải cảnh báo chung, không lặp lại ở cột trái.

**Cột phải: thẻ cấu kiện đang chọn**
- Đầu thẻ: mã thẻ, tên, trạng thái chạy.
- Đường dẫn theo cấp: KCN Phú Hà › HTKT-01 › Trạm XLNT › hệ thống › thiết bị. Bấm từng cấp để bay tới cấp đó.
- Ba tab:

| Tab | Nội dung |
|---|---|
| **BIM** | Lớp IFC, LOD-G, mã tài sản, bảng thuộc tính (mục thiếu hiện đỏ "Thiếu"), danh sách tài liệu (tên tệp, không mở được, ghi "giả lập"), công tắc "Tô theo LOIN" |
| **Tài sản** | Công việc bảo trì, chu kỳ, lần cuối, hạn tới (quá hạn hiện đỏ), danh sách lệnh công việc |
| **Cảm biến** | Mỗi cảm biến một dòng: giá trị hiện tại, ngưỡng, biểu đồ 12 giờ (dùng `charts.spark`). Không có cảm biến thì ghi "Không gắn cảm biến" |

**Cách kích hoạt khác**
- Thẻ lô HTKT-01 có nút "Mở mô hình công trình", chuyển sang module Tài sản.
- Bấm cảnh báo thiết bị (loại `asset`) thì:
  - chuyển sang module Tài sản;
  - chọn thiết bị đó, mở tab Cảm biến;
  - camera bay sát, `dist` khoảng 60;
  - ô camera giữ cách chọn camera gần nhất như hiện nay.

**Tô màu LOIN:** đạt thì xanh, thiếu thì đỏ, các phần khác của cảnh giữ nguyên. Tắt khi rời module.

**Tour tự chạy:** thêm 2 điểm dừng sau điểm "An ninh":
1. Module Tài sản, chọn MTK-02, tab BIM, bật tô LOIN.
2. Tab Cảm biến của MTK-02.

## 10. Cảnh báo (`events.js`)

Thêm loại `asset`, `at: { site: <mã thẻ> }`:

| Mức | Điều kiện | Chữ |
|---|---|---|
| cam | `vib ≥ 4,5` | MTK-02 rung 5,1 mm/s, vượt ngưỡng cảnh báo |
| đỏ | `vib ≥ 7,1` | MTK-02 rung 7,4 mm/s, nguy hiểm |
| cam | MTK-02 chuyển sang dừng | MTK-02 dừng bảo vệ, MTK-01 chạy thay |
| cam | DO < 1,0, mực nước ≥ 90% | theo mẫu trên |
| cam | quá hạn bảo trì (loại riêng `asset-due`, để không gộp với cảnh báo rung cùng phút) | MTK-02 quá hạn bảo trì 12 ngày |

Cảnh báo quá hạn là điều kiện đứng yên, nên thuộc loại "đang vượt từ trước" (seed) giống các điều kiện hiện có.

`siteAt` của twin thêm toạ độ từng thiết bị, tính từ `anchor` và `shape.at`. Nhờ vậy ghim, bay camera và camera gần nhất dùng được ngay.

## 11. Kiểm thử

**`node --test`, file mới `test/asset.test.mjs`**
- `checkLoin`:
  - đúng 3 cấu kiện thiếu, đúng mục thiếu;
  - cấu kiện đủ thông tin thì trả `[]`.
- `dueInfo`:
  - MTK-02 quá hạn 12 ngày ở mọi ngày;
  - 2 thiết bị đến hạn trong 7 ngày;
  - ngày lần cuối và ngày đến hạn đổi đúng khi qua nửa đêm giờ VN (không theo nửa đêm UTC).
- `sensors`:
  - cùng seed và cùng `t` ra cùng số;
  - trong một chu kỳ 6 giờ có đủ các pha bình thường, cam, đỏ, dừng;
  - lúc MTK-02 dừng thì MTK-01 chạy;
  - DO không âm.
- `diffEvents`: sinh đúng cảnh báo `asset` cam rồi đỏ khi đi qua một chu kỳ.
- `sim.snapshot`: thời gian chạy không tăng quá 30% so với trước (đo 200 lần gọi, lấy lần nhanh nhất của 2 lượt).

**`test/twin-e2e.mjs`**
- Mở module Tài sản: bảng hiện, có MTK-02.
- Bấm một mesh cấu kiện: thẻ đổi.
- Chuyển 3 tab.
- Bật tô LOIN.
- Bấm cảnh báo MTK-02 trên dải: module Tài sản, tab Cảm biến.
- Chụp ảnh vào `test/out/`.
- Fps vẫn đo như hiện nay.
- Kích thước build dưới 3 MB.

## 12. Tệp thay đổi

**Mới**
- `src/assets/phuha-xlnt.json`
- `src/twin/asset/model.js`
- `src/twin/asset/loin.js`
- `src/twin/asset/maint.js`
- `src/twin/asset/sensors.js`
- `src/twin/asset/panel.js`
- `test/asset.test.mjs`

**Sửa**

| Tệp | Thay đổi |
|---|---|
| `src/twin/sim.js` | `assets` trong snapshot, nhận `plant` |
| `src/twin/events.js` | Loại `asset` |
| `src/twin/index.js` | Module, `siteAt`, chọn cấu kiện, focusEvent cho `asset` |
| `src/twin/hud.js` | Mục menu, chỗ đặt panel |
| `src/twin/tour.js` | 2 điểm dừng |
| `src/twin/editor.js` | Nút trên thẻ lô HTKT-01 |
| `src/scene/world.js` | Nhóm mô hình trạm, chọn cấu kiện, tooltip |
| `src/landuse.js` | `skipLots` |
| `src/main.js` | Nạp JSON, truyền vào world và twin |
| `test/twin-e2e.mjs` | Các bước kiểm thử mới |
| `README.md` | Mục mô tả module Tài sản, ghi rõ giả lập |
