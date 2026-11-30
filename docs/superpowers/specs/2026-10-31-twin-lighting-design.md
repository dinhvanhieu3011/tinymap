# Ánh sáng & màu kiểu game cho cảnh 3D — thiết kế

Ngày: 2026-10-31 · Trạng thái: chờ duyệt

## 1. Bối cảnh

Người dùng muốn cảnh 3D trông "thực tế" như video Cities: Skylines (https://www.youtube.com/shorts/JKqEgzU9PWU). Việc này được chia làm 5 dự án con, làm lần lượt:

1. **Ánh sáng & màu kiểu game** (tài liệu này)
2. Mặt đường chi tiết: texture nhựa, vạch làn, mũi tên, vạch qua đường, vỉa hè, bó vỉa
3. Xe chạy theo làn: mẫu xe đẹp hơn, đi đúng làn, dừng đèn đỏ, rẽ theo cung (cần dự án 2)
4. Cây cỏ & chi tiết đô thị
5. Nhà cửa

**Quyết định của người dùng:** ưu tiên đẹp tối đa, **bỏ ràng buộc fps** của spec demo 2026-10-25 (mục "Thất bại nếu: giật, lag"). Không làm công tắc chất lượng.

## 2. Hiện trạng

- `World` (`src/scene/world.js`): canvas trong suốt, nền trời là gradient CSS trên `host`. Môi trường phản chiếu là `RoomEnvironment` cố định. Có `HemisphereLight`, nắng (`DirectionalLight`, `PCFShadowMap` 4096), trăng, `Fog`, ACES tone mapping. Chưa có hậu kỳ.
- `setTime` tính màu nắng, đèn bán cầu, gradient trời, sương theo độ cao mặt trời, mây, đêm.
- `setStyle`: `illustration` (filter CSS), `pixel` (tỉ lệ điểm ảnh 0,32), `isometric` (camera trực giao).
- `exportPNG` vẽ lại gradient CSS rồi chồng canvas lên.
- Ảnh xem trước mẫu nhà/cây được render vào render target riêng (`world.js` quanh dòng 737).

## 3. Mục tiêu

- Có bóng tiếp xúc (AO) ở chân tường, gầm xe, khe nhà. Bóng nắng mềm.
- Bầu trời vẽ trong cảnh, đổi theo giờ thật. Kính và kim loại phản chiếu đúng màu trời.
- Màu bão hoà, ấm, tương phản nhẹ, có vignette, gần với tông game city-builder.
- Ban đêm: đèn đường, cửa sổ sáng, đèn xe toả quầng (bloom).
- Ba phong cách hiện có, xuất PNG và ảnh xem trước mẫu vẫn chạy đúng.

**Không làm:** công tắc chất lượng, đổi sang WebGPU/TSL, thêm thư viện ngoài, thay đổi hình học đường/xe/cây/nhà (thuộc dự án 2–5).

## 4. Thiết kế

### 4.1 `src/scene/post.js` (mới)

Lớp `Post` bọc `EffectComposer` của three (`three/examples/jsm/postprocessing`):

```
RenderPass → GTAOPass → UnrealBloomPass → ShaderPass(GRADE) → OutputPass → SMAAPass
```

- `new Post(renderer, scene, camera)`
- `setCamera(cam)`: cập nhật camera cho `RenderPass` và `GTAOPass` khi đổi phối cảnh ↔ trực giao.
- `resize(w, h, dpr)`
- `setNight(n)`: n ∈ [0, 1]. Bloom `strength` nội suy giữa giá trị ngày và đêm, `threshold` giảm khi đêm.
- `setStyle(name)`: `pixel` tắt SMAA. Các phong cách khác giữ nguyên chuỗi.
- `render()`

Tone mapping chuyển từ `renderer` sang `OutputPass`, tức `renderer.toneMapping` vẫn là ACES và `OutputPass` áp dụng nó ở cuối chuỗi, đúng cách three khuyến nghị.

Hằng số chỉnh màu `GRADE` để trong `post.js`:

| Tham số | Giá trị khởi điểm |
|---|---|
| saturation | 1.18 |
| contrast | 1.06 |
| warmth vùng sáng (RGB nhân) | (1.04, 1.0, 0.95) |
| tint vùng tối (RGB nhân) | (0.96, 1.0, 1.05) |
| vignette | 0.22 |

Bloom khởi điểm: ngày `strength 0.25, threshold 0.92`; đêm `strength 0.9, threshold 0.6`; `radius 0.5`.

GTAO khởi điểm: `radius` theo mét, khoảng 4–6; `blendIntensity` 1. Tinh chỉnh bằng ảnh chụp.

### 4.2 `src/scene/sky.js` (mới)

- Dùng `Sky` (`three/examples/jsm/objects/Sky.js`), scale đủ lớn để bao cảnh, `fog: false`.
- Hàm thuần `skyParams({ altitude, night, low, cloud })` trả về `{ turbidity, rayleigh, mieCoefficient, mieDirectionalG, nightMix }` để test đơn vị được.
- `update({ dir, night, low, cloud })`: đặt `sunPosition`, tham số. Ban đêm, shader được pha về màu `#06113a`→`#123175` (giữ màu đêm hiện tại) qua uniform thêm vào bằng `onBeforeCompile`. Hàm trả về màu chân trời.
- Bản đồ môi trường: `PMREMGenerator.fromScene(skyScene)`. Sinh lại khi giờ hoặc mây đổi đủ lớn (|Δgiờ| ≥ 0,25 hoặc |Δmây| ≥ 0,1), giải phóng texture cũ. `scene.environment` dùng texture này thay `RoomEnvironment`.

### 4.3 Thay đổi trong `world.js`

- Renderer bỏ `alpha: true`. `setClearColor` lấy màu chân trời. Bỏ gán `host.style.background`.
- `shadowMap.type = PCFSoftShadowMap`, `sun.shadow.radius = 3`.
- `setTime`: gọi `sky.update(...)`. Màu sương lấy từ giá trị trả về. Gọi `post.setNight(night)`. Hệ số đèn bán cầu ban ngày giảm khoảng 15 % để AO và bóng rõ hơn.
- `frame()`: `this.post.render()` thay `renderer.render(...)`. `exportPNG` cũng gọi `post.render()` trước khi đọc.
- `setStyle`: gọi `post.setStyle(name)`, `post.setCamera(this.camera)`, `post.resize(...)` khi tỉ lệ điểm ảnh đổi.
- Chỗ resize hiện có gọi thêm `post.resize`.
- `exportPNG`: bỏ đoạn vẽ gradient, giữ áp filter CSS khi `illustration`.

### 4.4 Vật trong suốt

Mảng màu giao thông, quầng đèn, vùng tô quy hoạch, mưa đều dùng `depthWrite: false`. GTAO đọc độ sâu nên các vật này không tự tạo AO. Rủi ro là AO của mặt đường bên dưới sẽ hiện xuyên qua chúng. Nếu ảnh chụp cho thấy chúng bị bẩn hoặc tối, thì chuyển chúng sang một layer riêng và render ở lượt thứ hai sau GTAO. Nếu không bị thì giữ nguyên.

## 5. Lỗi và trường hợp biên

- Không tạo được composer hoặc shader lỗi (WebGL1, thiếu float render target): `Post` ghi `console.warn` và rơi về `renderer.render(scene, camera)`, để demo không bị màn trắng.
- `setTime` trước khi `sky` sẵn sàng thì bỏ qua phần trời.
- Giải phóng (`dispose`) composer, PMREM, render target khi dựng lại cảnh để không rò bộ nhớ GPU.

## 6. Kiểm thử

- Đơn vị (`test/*.test.mjs`): `skyParams` cho giữa trưa, hoàng hôn, nửa đêm, trời mưa (giá trị nằm trong khoảng hợp lệ, `nightMix` = 0 giữa trưa và = 1 nửa đêm). Ngưỡng sinh lại PMREM.
- E2E (`test/twin-e2e.mjs`): chạy qua, không có lỗi console. Thêm ảnh `twin-day.png`, `twin-dusk.png`, `twin-night.png` bằng cách tua giờ.
- So ảnh trước/sau bằng mắt. Điều kiện tiên quyết: có `src/assets/QH03_SDD_84.zip` để build (file đang thiếu trong repo).
