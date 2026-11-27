# Bản sao 3D chi tiết KCN Sông Khoai: thiết kế

Ngày: 2026-11-28. Trạng thái: đã duyệt (sửa mục 7, 8, 10 theo góp ý ngày 2026-11-28).

Thay thế phần "dựng theo hiện trạng ảnh VR360" trong `2026-11-27-twin-songkhoai-design.md` (commit `d12c498`, `443fa4f`). Ghim VR360 giữ nguyên. Twin không nằm trong phạm vi (mục 8).

## 1. Mục tiêu

Một bản sao 3D chi tiết (sa bàn số) của KCN Sông Khoai, chạy trong trình duyệt.

- **Quy hoạch sử dụng đất là nền.** Mọi lô (245) được dựng theo ranh lô, loại đất và chỉ tiêu quy hoạch.
- **Hiện trạng quyết định lô nào "đã xây".** Ảnh vệ tinh, ảnh 360, video và ảnh drone chỉ dùng để biết từng lô đã có công trình gì.
- **Lô đã xây và lô chưa xây dựng bằng cùng một bộ mẫu chi tiết.** Lô chưa xây hiển thị màu trắng sa bàn kèm nhãn "Demo".

Ngoài phạm vi: phân theo giai đoạn, nhãn tên doanh nghiệp, nhà dân hiện trạng, dựng 3D tự động từ ảnh (photogrammetry).

## 2. Nguồn dữ liệu và thứ tự ưu tiên

| Nguồn | Dùng cho | Có |
|---|---|---|
| CSDL `kcnsongkhoai` (quy hoạch phân khu) | Ranh lô, loại đất, mật độ xây dựng, tầng cao, mặt nước, đường, hạ tầng ngầm | Có (`src/assets/songkhoai-sites.json`, `songkhoai-hatang.json`) |
| QĐ quy hoạch chi tiết 1/500 (amatavn.com) | Chức năng từng lô HT: HT-01, HT-04, HT-07 là trạm XLNT; HT-02, HT-03, HT-05 là trạm cấp nước; HT-06 là TBA 110 kV Amata 2; HT-08 là TBA 110 kV; 04 trạm bơm thoát nước mưa | Có |
| GPXD TBA 110 kV Amata 2 (amatavn.com) | Kích thước 6 hạng mục của lô HT-06 | Có |
| Ảnh bản đồ tour VR360 (10/2025), đã căn vào ranh giới | Vị trí, kích thước khối nhà xưởng đã xây | Có (`songkhoai-hientrang.json`, 21 khối) |
| Ảnh 360, video tour VR360 (10/2025); ảnh drone amatavn.com (05/2026) | Quyết định lô nào đã xây, kiểu công trình, mật độ cây | Có |
| Dữ liệu xin chủ đầu tư (`docs/songkhoai-du-lieu-can-xin.md`) | Thay dần nguồn tạm | Chưa có |

Khi hai nguồn mâu thuẫn, nguồn mới hơn và gần hơn thắng: hồ sơ chủ đầu tư > GPXD > ảnh drone 05/2026 > VR360 10/2025 > ảnh vệ tinh > quy hoạch.

## 3. Bảng hiện trạng lô

Một file JSON duy nhất là chỗ sửa khi có thông tin mới: `src/assets/songkhoai-lo.json`.

```json
{
  "CN-XL-09": {
    "state": "built",
    "kind": "factory",
    "evidence": ["vr360:Ảnh 5", "drone:2026-05", "map:roof#3"],
    "note": ""
  },
  "HT-06": {
    "state": "built",
    "kind": "tba110",
    "evidence": ["gpxd:Amata-2-GPXD.pdf", "drone:2026-05"],
    "spec": "tba110-amata2"
  }
}
```

- `state`: `built` (đã xây) hoặc `demo` (chưa xây). Lô không có trong file mặc định là `demo`.
- `kind`: mẫu công trình dùng cho lô (mục 4). Mặc định suy từ loại đất và chức năng QĐ 1/500.
- `evidence`: nguồn đã dùng để quyết định. Hiện trong thẻ lô.
- `spec` (tuỳ chọn): tên bộ kích thước cụ thể, ví dụ lấy từ giấy phép xây dựng.

Bảng này lập bằng tay, có hỗ trợ của script: script gợi ý `built` cho lô có khối mái trên ảnh bản đồ (đã có ở `scripts/build_songkhoai_hientrang.py`). Người lập kiểm lại bằng ảnh 360, video, ảnh drone và sửa.

## 4. Bộ mẫu công trình

Mỗi mẫu là một hàm sinh khối 3D từ ranh lô và tham số. Cùng mẫu cho lô `built` và lô `demo`.

| `kind` | Lô áp dụng mặc định | Thành phần | Mức chi tiết |
|---|---|---|---|
| `factory` | CN-* | Nhà xưởng mái trắng (răng cưa hoặc dốc nhẹ), khối văn phòng 2–3 tầng phía trước, khối kỹ thuật (bồn, tháp giải nhiệt), bãi xe có mái, cổng, nhà bảo vệ, dải cây viền | Trung bình |
| `xlnt` | HT-01, HT-04, HT-07 | Bể lắng tròn có cầu gạt, bể hiếu khí chữ nhật, bể chứa, nhà điều hành mái xanh, nhà hoá chất, đường nội bộ, hàng rào | Cao |
| `capnuoc` | HT-02, HT-03, HT-05 | Bể lọc, bể chứa nước sạch, đài nước, nhà bơm, nhà điều hành | Cao |
| `tba110` | HT-06, HT-08 | Sân thiết bị (khung giàn, trụ đỡ, máy biến áp), nhà điều hành 2 tầng, nhà xe, nhà bảo vệ, nhà bơm, hàng rào. HT-06 dùng kích thước GPXD (mục 5). | Cao |
| `trambom` | Vị trí trạm bơm trong CSDL hạ tầng | Nhà trạm bơm, cửa xả, cửa phai | Cao |
| `vanphong` | Lô của Văn phòng Amata (xác định khi lập bảng hiện trạng) | Toà văn phòng nhiều tầng, sảnh, bãi xe, cảnh quan | Cao |
| `dichvu` | CC-* | Nhà dịch vụ nhiều tầng, bãi xe | Trung bình |
| `cayxanh` | CX-*, CD-* | Thảm cỏ và cây. Mật độ theo bảng hiện trạng: `thua` (thảm cỏ, vài cây) hoặc `kin` (dải cây kín). Mặc định `thua`. | Trung bình |

Mặt nước, đường, bó vỉa, đường sắt, hạ tầng ngầm: giữ như hiện nay.

### Kích thước

- Lô `demo`: theo chỉ tiêu quy hoạch. Diện tích xây dựng = mật độ xây dựng (70%) × diện tích lô, đặt trong khoảng lùi 6 m. Chiều cao xưởng lấy cận dưới tầng cao quy hoạch (10 m).
- Lô `built` có khối mái trên ảnh: thân nhà xưởng đúng vị trí và kích thước khối mái; các thành phần phụ (văn phòng, kỹ thuật, bãi xe) đặt trong phần còn lại của lô.
- Lô `built` có `spec`: theo bộ kích thước đó.
- Mọi kích thước không có nguồn đều ghi là "ước lượng" trong thẻ lô.

## 5. Bộ kích thước TBA 110 kV Amata 2 (lô HT-06)

Theo GPXD TBA 110 kV Amata 2 – Giai đoạn 1. Diện tích dự án 17.150,6 m², mật độ xây dựng 32,9%.

| Hạng mục | Diện tích xây dựng | Chiều cao | Số tầng |
|---|---|---|---|
| Nhà điều hành | 408,2 m² (sàn 760 m²) | 9,25 m | 2 |
| Nhà để xe (2 nhà) | 132 m²/nhà | 3,3 m | 1 |
| Nhà bảo vệ | 32 m² | 4,5 m | 1 |
| Nhà bơm | 24,3 m² | 4,1 m | 1 |
| Khu đặt trạm biến áp 1 | 2.557,8 m² | 16 m | |
| Khu đặt trạm biến áp 2 | 2.019,1 m² | 27 m | |

Giấy phép không có mặt bằng bố trí. Vị trí từng hạng mục trong lô là ước lượng, đối chiếu ảnh drone.

## 6. Hiển thị

| | Đã xây (`built`) | Chưa xây (`demo`) |
|---|---|---|
| Màu | Màu thật của mẫu | Trắng sa bàn (một màu, không texture) |
| Nhãn | Không | "Demo" trên lô khi phóng gần |
| Thẻ lô | "Đã xây", nguồn bằng chứng | "Demo theo quy hoạch" |

Nút bật/tắt "Hiện màu thật cho lô Demo" để xem trước khi lô đó xây xong.

## 7. Sa bàn là màn hình mặc định

Không có chế độ riêng, không có nút chuyển. Bấm **KCN Sông Khoai** (hoặc mở trang với `?saban`) là vào thẳng sa bàn:

- Không có HUD twin.
- Đế mô hình (khối nền dày quanh ranh giới khu).
- Chú giải góc màn hình: "Đã xây" và "Demo", số lô mỗi loại; nút "Hiện màu thật cho lô Demo".
- Bấm lô: thẻ thông tin gồm mã lô, loại đất, diện tích, mật độ, tầng cao, trạng thái, mẫu công trình, nguồn bằng chứng, link ảnh 360 gần nhất.
- Ghim VR360 vẫn hiện.

Nút "Twin Sông Khoai" không tự bật sau khi dựng. Twin vẫn còn trong code nhưng không đổi.

## 8. Twin: ngoài phạm vi

Không nối bảng hiện trạng vào sim twin trong bản này. Khi cần sẽ làm sau.

Cảnh 3D thay đổi (áp cho cả khi vào twin vì dùng chung cảnh):
- Bỏ nhà dân (Open Buildings).
- Bỏ nền lô tô theo màu ảnh vệ tinh. Nền lô theo loại đất.

## 9. Kiến trúc code

```
src/sabandata.js           đọc songkhoai-lo.json, gộp với quy hoạch: mỗi lô -> { key, state, kind, spec, evidence, params }
src/scene/models/          mỗi mẫu một file, hàm thuần trả khối (theo định dạng buildings/tanks/greens của scene)
  factory.js  xlnt.js  capnuoc.js  tba110.js  trambom.js  vanphong.js  dichvu.js  cayxanh.js
src/scene/models/index.js  chọn mẫu theo kind; áp màu "demo"
src/saban.js               màn hình sa bàn: đế, chú giải, thẻ lô, nút màu thật
src/assets/songkhoai-lo.json        bảng hiện trạng lô (lập tay, mục 3)
src/assets/songkhoai-specs.json     bộ kích thước có nguồn (mục 5)
```

`src/hientrang.js` hiện có được thay bằng `sabandata.js` + `models/`. Script `build_songkhoai_hientrang.py` giữ lại làm công cụ gợi ý khi lập bảng hiện trạng.

Mẫu dùng lại các khối dựng đã có trong `src/scene/builders.js`: `buildBuildings` (có mái răng cưa, mái dốc), `buildTanks` (bể tròn), `buildGreens`, `buildBarriers` (hàng rào).

## 10. Thứ tự làm

Mỗi đợt chạy được và xem được ngay.

1. **Đợt A: khung sa bàn.** Bảng hiện trạng lô ban đầu (từ khối mái + soi ảnh), `sabandata.js`, giao diện mẫu (`models/index.js`), mẫu `factory` và `cayxanh`, màu "demo", màn hình sa bàn, bỏ nhà dân.
2. **Đợt B: công trình hạ tầng chi tiết cao.** Mẫu `tba110` (HT-06 theo GPXD), `xlnt` (đối chiếu ảnh drone trạm XLNT số 1), `capnuoc`, `trambom`, `vanphong`.
3. **Đợt C: hoàn thiện nhà xưởng đã xây.** Đối chiếu từng lô `built` với ảnh 360, video, ảnh drone: kiểu mái, khối kỹ thuật, bãi xe.

### Làm song song A và B

Được, nếu chốt trước **giao diện mẫu** (hợp đồng giữa A và B):

```js
// src/scene/models/index.js
// Mỗi mẫu: (lot, ctx) => { buildings: [], tanks: [], greens: [], barriers: [] }
//   lot: { key, kind, state, ring /* mét cục bộ, CCW */, areaM2, params, spec }
//   ctx: { seed, demo /* true: tô trắng sa bàn */ }
export const MODELS = { factory, cayxanh, xlnt, capnuoc, tba110, trambom, vanphong, dichvu };
```

Mỗi mẫu đợt B là một file riêng trong `src/scene/models/`, hàm thuần, test được độc lập với lô giả. Đợt A làm giao diện này đầu tiên (bước 1 của kế hoạch). Sau đó B làm mẫu trong file riêng, không đụng file của A. Trong lúc B chưa xong, `models/index.js` dùng tạm mẫu `factory` cho lô HT, đổi sang mẫu B khi mẫu đó xong. Hai đợt chỉ cùng sửa một dòng đăng ký trong `MODELS`.

## 11. Kiểm thử

- **Unit:**
  - mọi lô đều có `kind`
  - lô HT dùng đúng mẫu theo QĐ 1/500
  - kích thước HT-06 khớp GPXD
  - diện tích xây dựng lô demo ≤ 70% diện tích lô
  - khối không vượt ranh lô
  - lô `demo` không có màu thật
- **E2E:** bấm KCN Sông Khoai là vào sa bàn (không có HUD twin), bấm một lô `built` và một lô `demo` để kiểm thẻ lô, kiểm chú giải đếm đúng.
- **Xem bằng mắt:** ảnh chụp cụm phía Tây và các trạm hạ tầng, đặt cạnh ảnh drone tương ứng.

## 12. Rủi ro

- **Bảng hiện trạng lập bằng tay:** sai sót khi đối chiếu ảnh. Giảm bằng cột `evidence` trong thẻ lô và thay bằng danh sách của chủ đầu tư (mục 1 trong danh mục xin dữ liệu) khi có.
- **Vị trí văn phòng Amata, trạm bơm và các trạm XLNT, cấp nước chưa có kích thước:** dựng theo ảnh và ước lượng, ghi rõ trong thẻ lô.
- **Hiệu năng:** 88 lô công nghiệp × nhiều khối mỗi lô. Dùng chung vật liệu và gộp hình học như các khối dựng hiện có.
- **Ảnh vệ tinh (10/2025) cũ hơn ảnh drone (05/2026):** lô mới xây sau 10/2025 có thể có ảnh drone nhưng không có khối mái. Những lô này dùng mẫu theo quy hoạch, ghi "vị trí ước lượng".
