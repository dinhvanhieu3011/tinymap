# Công trình GLB trong cảnh KCN Sông Khoai: thiết kế

Ngày: 2026-12-08. Trạng thái: đã duyệt và đã làm xong (mục 13 ghi những chỗ khác bản thiết kế đầu và số đo thực tế).

Bổ sung cho `2026-11-28-banso3d-songkhoai-design.md`: thêm một nguồn dựng thứ ba cho lô đã xây (mô hình GLB), cạnh mẫu theo loại (`kind`) và bản vẽ tay từ ảnh (`traced`).

## 1. Mục tiêu

Tám công trình đặc biệt của KCN Sông Khoai dựng bằng mô hình GLB chi tiết (bộ `kcn_song_khoai_viewer/models`) thay cho bản vẽ tay `traced` ở lô tương ứng. Nhà xưởng, lô còn lại và mọi lô `demo` giữ nguyên.

Ngoài phạm vi:
- Xưởng mẫu S/M/L/XL cho lô `demo` (cần instancing và lọc khung nhìn, làm đợt sau).
- Sân bóng, `kcn_song_khoai_full.glb`, `kcn_song_khoai_masterplan.glb`.
- Nén meshopt/Draco, nhúng GLB vào `index.html`.
- Gắn GLB vào mô phỏng twin (đổi màu theo trạng thái, đèn đêm).

## 2. Ghép lô với GLB

| Lô | GLB | Lô (ước, m) | Thu nhỏ (ước) |
|---|---|---|---|
| HT-06 | `substation_110kv_02` (2×63 MVA, khớp TBA "Amata 2") | 239×75 | ~0,69 |
| HT-08 | `substation_110kv` (3×63 MVA) | 129×107 | ~0,98 |
| HT-01 | `wastewater_treatment_plant` (3 dây chuyền) | 144×108 | ~0,70 |
| HT-07 | `wastewater_treatment_plant_02` (1 dây chuyền) | 143×103 | 1,0 |
| HT-02 | `water_supply_plant` | 163×105 | ~0,80 |
| CC-01 | `amata_operations_office` | 191×152 | 1,0 |
| CX-14 | `raw_water_intake_pump_station` | dải hẹp 421×173 | 1,0 (đặt theo `at`) |
| CN-XL-09 | `factory_tamagawa` | 303×270 | ~0,97 |

Tỉ lệ thu nhỏ ở bảng chỉ để ước lượng; giá trị thật do hàm đặt vị trí (mục 4) tính từ đa giác lô.

Lô của Tamagawa chưa được xác nhận bằng dữ liệu. CN-XL-09 là ứng viên gần nhất (xưởng lớn mái trắng, bãi xe bao quanh, trích Ảnh 1 và Ảnh 8). Khi xác nhận lô khác, chỉ sửa một dòng trong `songkhoai-lo.json`.

## 3. Khai báo trong bảng hiện trạng

Thêm trường `glb` vào lô trong `src/assets/songkhoai-lo.json`:

```json
"HT-06": {
  "state": "built", "kind": "tba110", "spec": "tba110-amata2",
  "glb": { "file": "substation_110kv_02" },
  "traced": [ ... giữ nguyên ... ]
},
"CX-14": {
  "glb": { "file": "raw_water_intake_pump_station", "at": [106.80, 20.98], "yaw": 35 }
}
```

- `file`: tên file không đuôi, nằm trong `models/songkhoai/`. Bắt buộc.
- `at` (tuỳ chọn): điểm đặt tâm GLB, lon/lat. Mặc định là tâm hình chữ nhật nhỏ nhất bao lô. CX-14 là dải hẹp hình chữ L nên bắt buộc có `at`, lấy từ vị trí trạm bơm trong bản vẽ tay hiện có.
- `yaw` (tuỳ chọn): góc xoay độ. Mặc định theo trục chính của lô.
- `traced`, `kind`, `spec`: giữ nguyên trong JSON. Có GLB tải được thì `traced` bị bỏ qua khi dựng; không có thì `traced` dựng như trước. Không mất công đã vẽ.

## 4. Đặt GLB vào lô

Hàm thuần `fitGlb(footprint, lotRing, opts)` trong `src/scene/glb-fit.js`. Không dùng THREE, test độc lập.

- Vào: footprint của GLB (hình chữ nhật dài × rộng, mét, sau khi bỏ `site/ground`), vòng lô (mét cục bộ, CCW), `at`, `yaw`.
- Ra: `{ x, y, yaw, scale }`.
- Quy tắc:
  1. `yaw` lấy từ tuỳ chọn. Mặc định thử 4 hướng (trục dài lô, vuông góc, cạnh dài nhất, vuông góc).
  2. Tâm đặt tại `at`. Mặc định thử lưới 21×21 vị trí trong khung bao lô và chọn tổ hợp (hướng, vị trí) cho hệ số co lớn nhất; hoà thì ưu tiên hướng đứng trước, rồi vị trí gần tâm.
  3. `scale` = 1 nếu chu vi footprint (bốn góc và ba điểm chia mỗi cạnh) nằm trong lô. Nếu không, thu nhỏ đều từng bước 2%. Không bao giờ lớn hơn 1. Sàn 0,5: thấp hơn thì dùng 0,5, `fits = false`, ghi cảnh báo.
  4. Có `at` thì không co (người lập đã đặt chủ ý); `fits = false` chỉ hiện trong thẻ lô.
- Không cắt theo ranh lô.
- Lô nhiều mảnh: dùng mảnh lớn nhất.

## 5. Dựng cảnh

Dựng cảnh GLB cần `GLTFLoader` và async, trong khi `buildScene` đồng bộ. Tải trước:

- `src/scene/glb-models.js`: `loadGlbModels(table)` tải mọi `glb.file` có trong bảng, song song, một lần mỗi file, trả `Map<file, { scene, footprint }>`. File lỗi: ghi `console.warn`, bỏ khỏi `Map`.
- `main.js`: `build()` gọi `ensureGlbModels()` trước `buildScene` (điểm chung của mọi đường vào Sông Khoai). Kết quả lưu trong `glbModels`, dùng lại khi `buildScene` chạy lại (kéo thanh chỉnh); file thiếu thì lần build sau thử lại.
- `sabanLots` (`sabandata.js`): lô nào có `glb` và file đó đã tải được thì gắn `lot.glbLoaded = true`.
- `buildLot` (`models/index.js`, vẫn hàm thuần, không đụng THREE): nếu `lot.glbLoaded` thì không gọi `traced` hay mẫu theo `kind`; chỉ trả phần đất nền và viền "đã xây" của lô. Lô `demo` không bị ảnh hưởng.
- `world.addGlbModels(placed)` (mới, trong `world.js`): sau mỗi lần `world.setModel` (vì `setModel` gọi `clear()` xoá mọi con của `world.model`), `main.js` đặt từng GLB bằng `fitGlb` rồi gọi hàm này. Hàm clone cảnh GLB đã tải (giữ bản gốc trong `state.saban.glb` để dựng lại không phải tải lại), áp `{ x, y, yaw, scale }`, thêm vào `world.model`.
- `prepareGlb` (`src/scene/glb-prepare.js`) bỏ nền riêng (`ground*`) và hồ riêng (`lake_water`) của GLB, giữ đường, hàng rào, cây, đèn; nâng mặt nước và máy sục của hồ chìm lên sát mặt đất, bỏ đáy hồ; đo footprint; gộp mesh theo vật liệu (`mergeGeometries`).
- `clear()` dọn geometry của GLB cùng cảnh. Vật liệu và texture dùng chung giữa các bản clone nên chỉ `dispose` khi GLB bị bỏ khỏi `state.saban.glb` (đổi khu khác).
- Mã lô gắn vào `userData.lot` của mọi mesh GLB.

## 6. Chọn lô bằng chuột

Raycast hiện chỉ xét `buildingMeshes`. Thêm: nếu raycast trúng mesh GLB có `userData.lot` thì gọi `onLotPick(lot)`. Thẻ lô thêm dòng "Mô hình 3D: tên file, thu nhỏ N%" và có ghi chú khi lô dùng bản thay thế.

## 7. Đóng gói

- File nằm ở `src/assets/models/songkhoai/*.glb`, chép sang `dist/models/songkhoai/` khi build. Chế độ `--serve` phục vụ đường `/models/songkhoai/`.
- `index.html` vẫn khoảng 2,5 MB. Khi mở bằng `file://` hoặc thiếu file, mọi lô tự về bản vẽ tay.
- Thêm khoảng 14 MB nhị phân vào repo (8 file).
- `.gitignore` không đổi.

## 8. Hiệu năng

Mỗi GLB chỉ đặt một lần, chưa cần instancing hay lọc khung nhìn. Gộp mesh theo vật liệu lúc tải. Số đo thực tế ở mục 13.

## 9. Giới hạn

- 8 lô này không đổi màu theo trạng thái twin (chỉ nhà dựng bằng code được pha màu). Ghim, nhãn, chọn lô vẫn hoạt động.
- Ban đêm GLB được chiếu sáng như vật thể thường, không có cửa sổ phát sáng.
- HT-06 hết dùng bộ kích thước GPXD để dựng 3D; số liệu GPXD vẫn nằm trong `songkhoai-specs.json` và thẻ lô.
- Footprint do GLB quyết định. Thu nhỏ khi lô hẹp làm công trình nhỏ hơn thực tế; thẻ lô ghi tỉ lệ để người xem biết.

## 10. Kiểm thử

- **Unit** (`test/glb-fit.test.mjs`):
  - lô xoay 30°: yaw theo trục chính, footprint nằm trong lô;
  - `scale` không bao giờ lớn hơn 1;
  - lô nhỏ hơn footprint: thu nhỏ đến khi nằm trong lô, không dưới sàn 0,5;
  - `at` và `yaw` tuỳ chọn được tôn trọng.
- **Unit dữ liệu:** mọi `glb.file` trong `songkhoai-lo.json` có file tương ứng trong `src/assets/models/songkhoai/`; mỗi lô trong bảng mục 2 có đúng một `glb`.
- **E2E** (`test/songkhoai-glb-e2e.mjs`, file mới; `test/songkhoai-e2e.mjs` giữ nguyên vì đang chờ HUD twin sau khi bấm nút, trong khi sa bàn không tự vào twin):
  - 8 lô dựng bằng GLB;
  - chặn một file GLB: lô đó dựng lại bằng `traced`, không lỗi console;
  - bấm vào GLB mở đúng thẻ lô.
- **Xem bằng mắt:** ảnh chụp từng lô, đặt cạnh ảnh bản vẽ tay cũ.
- **Hiệu năng:** số draw call và ms/khung trước/sau, ghi vào mô tả commit.

## 11. Thứ tự làm

1. `fitGlb` + test.
2. Chép GLB, khai báo `glb` trong bảng, test dữ liệu.
3. `loadGlbModels`, nối vào `buildLot` và `main.js`, chế độ dev.
4. Chọn lô bằng chuột, thẻ lô.
5. E2E, ảnh chụp, đo hiệu năng.

## 12. Rủi ro

- **Footprint GLB không đo được chính xác** khi GLB có node xoay hoặc scale: dùng hộp bao thế giới sau `updateMatrixWorld`, không dùng min/max của accessor.
- **Mô hình trạm xử lý nước thải có thể không khớp vị trí thật** (GLB đặt giữa lô, bản vẽ tay bám ảnh). Thẻ lô ghi "mô hình mẫu"; bản vẽ tay vẫn còn trong JSON nên đổi lại được.
- **CX-14**: lô hẹp, nếu `at` sai thì trạm bơm đặt ngoài lô. Kiểm bằng ảnh chụp.
- **Lô Tamagawa chưa xác nhận.**

## 13. Kết quả triển khai

Khác bản thiết kế đầu (phát hiện khi đo 8 GLB và dựng thử):

- **Footprint đo sau khi bỏ nền GLB**, nhỏ hơn số ước ở mục 2: TBA 81×89 m, XLNT 1 155×163 m, XLNT 2 63×139 m, cấp nước 123×174 m, văn phòng 140×102 m, Tamagawa 170×315 m. Hàm đo lúc chạy, không ghi cứng.
- **`fitGlb` tìm chỗ đặt**, không chỉ đặt giữa lô (mục 4). Hệ số co thực tế: HT-07 1,0; HT-06 0,92; CC-01 0,90; HT-08 0,86; CN-XL-09 0,84; HT-02 0,70; HT-01 0,62. Đặt giữa lô thì HT-08 chỉ co được 0,5 và không vừa.
- **Hồ chìm của trạm XLNT** (đáy -4 m) bị nền tinymap che mất khi bỏ nền GLB: nâng mặt nước lên +0,08 m, bỏ đáy hồ.
- **`lake_water` của trạm bơm nước thô** chồng lên hồ thật của CSDL thành một tấm nước mờ: bỏ node này.
- **Nâng cả công trình 0,15 m** để mặt đường/sân của GLB không chập chờn với mảng cỏ của lô.
- **CX-14**: `at` = `[106.816932, 20.979363]`, `yaw` = 81°, tính từ vị trí nhà bơm vẽ tay và hướng ra mép hồ gần nhất (17,9 m về phía 142°).
- Twin vẫn vào được khi cảnh có GLB (8 nhóm GLB vẫn hiện trong twin).

Đo trên GPU thật (RTX 3050, Chromium, 1500×900), cùng góc nhìn toàn cảnh:

| | Không GLB (bản vẽ tay) | Có GLB |
|---|---|---|
| Thời gian dựng (bấm nút tới khi hiện sa bàn, file đọc local) | 3,5 s | 5,6 s |
| Toàn cảnh: draw call / tam giác | 161 / 531k | 329 / 668k |
| Toàn cảnh: ms mỗi khung (có chờ GPU) | 7,0 | 12,2 |
| Zoom sát: ms mỗi khung | 5,4 | 6,8 |
| Geometry / texture | 164 / 3 | 330 / 71 |

Draw call tăng khoảng 170, nhiều hơn ước tính 100 ở bản thiết kế đầu. Nếu cần giảm: gộp mesh xuyên GLB, hoặc gộp texture của các công trình.

## 14. Ẩn chi tiết nhỏ theo cỡ trên màn hình (kiểu min/max scale của GeoServer)

Thêm sau khi đo mục 13 (draw call tăng 161 → 329). Áp kỹ thuật "lọc khung nhìn + ẩn chi tiết nhỏ" của trang thử tải nhiều GLB:

- `prepareGlb` gộp mesh theo (vật liệu, dải cỡ chi tiết: bán kính < 1,5 / 4 / 12 / 40 m) thay vì chỉ theo vật liệu, nên mỗi mesh có một cỡ rõ ràng (`userData.partR`). Số mesh GLB tăng từ 199 lên 341.
- `src/scene/glb-lod.js` (`collectLodItems`, `updateGlbLod`, `pxPerMetre`): mỗi mesh chỉ hiện khi `partR × px-trên-mét ≥ ngưỡng`. Mặc định 4 px; 0 là tắt. Camera phối cảnh tính theo khoảng cách tới điểm gần nhất của khối bao, camera trực giao theo zoom.
- `world.js`: `_updateGlbLod()` chạy trong `frame()`, chỉ tính lại khi camera hoặc ngưỡng đổi; `setGlbDetailPx(px)` đổi ngưỡng. `exportGLB()` bật lại mọi mesh (xuất đủ chi tiết).
- **Phần "chỉ vẽ bản trong khung nhìn" đã có sẵn:** mỗi công trình đặt một bản, three.js tự bỏ mesh ngoài khung nhìn (`frustumCulled`). Lọc từng bản (như trang thử) chỉ cần khi nhân nhiều bản của cùng một GLB.
- Chưa có giao diện chỉnh ngưỡng (YAGNI); gọi `window.tinymap.world.setGlbDetailPx(n)` trong DevTools để thử.

Đo trên GPU thật (RTX 3050, 1500×900), cùng góc nhìn, cùng cảnh Sông Khoai (8 GLB):

| Khoảng cách camera | Ngưỡng 0 (không ẩn): mesh GLB / draw call / tam giác | Ngưỡng 4 px | Ngưỡng 8 px |
|---|---|---|---|
| 5.769 m (toàn cảnh) | 341 / 459 / 659k | 90 / 237 / 561k | 40 / 199 / 541k |
| 2.019 m | 341 / 124 / 312k | 187 / 110 / 282k | 133 / 102 / 277k |
| 692 m | 341 / 68 / 187k | 209 / 68 / 187k | 160 / 68 / 187k |

Draw call toàn cảnh giảm 48% (459 → 237). Thời gian mỗi khung ở GPU này đã thấp (3–6 ms) nên chênh lệch nằm trong nhiễu đo; lợi ích chủ yếu cho máy yếu và khi tăng số công trình GLB. Tam giác giảm ít (15%) vì phần lớn tam giác nằm ở các khối lớn, không bị ẩn. Hình ảnh: chỉ khác ở vài hàng cây và thiết bị nhỏ khi nhìn xa.
