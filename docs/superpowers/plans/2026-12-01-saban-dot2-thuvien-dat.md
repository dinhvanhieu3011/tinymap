# Sa bàn KCN — Đợt 2: Thư viện GLB + đặt công trình — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nhập file GLB vào thư viện (tối ưu trên máy chủ), nạp 10 mẫu trong `models/`, đặt từng công trình/cây/đèn lên sa bàn (kéo thả, tay nắm, nhập số), tự biết nó nằm trên lô nào, bấm công trình xem thẻ — mọi thay đổi lưu lên máy chủ.

**Architecture:** Máy chủ Node thêm các route ghi (mô hình, công trình) trên `store.mjs` (JSON nguyên tử + `rev` chống ghi đè) và `server/models.mjs` (tối ưu bằng `@gltf-transform`, lưu theo băm). Trình duyệt thêm `placement` (đặt/chọn/biến đổi), nạp GLB bằng `GLTFLoader` + `MeshoptDecoder`, `lots.js` mở rộng (lô ↔ công trình, mật độ). Đợt 1 giữ nguyên.

**Tech Stack:** Node ≥ 22, three 0.186.1 (`GLTFLoader`, `TransformControls`, `MeshoptDecoder` có sẵn trong `three/examples/jsm`), `@gltf-transform/core|functions|extensions@4.5.1`, `meshoptimizer@1.3.0`, `node:test`, Playwright (e2e chạy tay).

**Spec:** [docs/superpowers/specs/2026-12-01-saban-lo-glb-design.md](../specs/2026-12-01-saban-lo-glb-design.md) — đợt 2 ở mục 6; chi tiết ở 5.4–5.7. Đợt 1: [plans/2026-12-01-saban-dot1-nen.md](2026-12-01-saban-dot1-nen.md).

## Global Constraints

- Luồng OSM cũ (`index.html`, `src/main.js`, `src/scene/world.js`, `src/geo.js`) **không đổi**; sa bàn dùng phép chiếu riêng `makeEllipsoidProjection` (`src/saban/proj.js`).
- Dữ liệu ghi trên đĩa theo spec 5.4: `data/mo-hinh/thu-vien.json` `{ rev, mh: Asset[] }`, `data/mo-hinh/<sha256>.glb|png`, `data/mo-hinh/goc/<sha256>.glb`, `data/du-an/<id>/cong-trinh.json` `{ rev, ct: Placement[] }`, `data/du-an/<id>/nhat-ky.jsonl`. `data/` git-ignored.
- Mọi lệnh ghi đi qua `store.writeJson` (nguyên tử) và bị tuần tự hoá **theo tệp**; ghi kèm `rev`: `rev` cũ hơn đĩa → HTTP 409 `{ loi, revHienTai }`.
- Toạ độ công trình lưu **kinh/vĩ độ**; `xoay` lưu theo chiều kim đồng hồ từ hướng Bắc (độ); glTF yaw → `xoayBac = (90 − yawGltf) mod 360`.
- GLB coi là mét, Y lên. Gốc mẫu: góc tây-nam lô, mặt tiền hướng nam. bbox > 2 km hoặc < 0,1 m → cảnh báo nghi sai đơn vị, cho chọn hệ số 0,001 / 0,01 / 1 (lưu vào Asset).
- Tối ưu GLB: `dedup`, `prune`, `weld`, nén lưới **meshopt**; **giữ nguyên tên node và `extras`**, không gộp mesh khác node. (Đã thử với 3 mẫu thật: 4,00→1,22 MB, 0,70→0,50 MB, 2,84→1,30 MB; số node, `extras` và tên node giữ nguyên.)
- Mã định danh dự án `/^[a-z0-9][a-z0-9-]{0,63}$/`; id mô hình/công trình do hệ sinh. Tên tệp công khai `^[0-9a-f]{64}\.(glb|png)$`.
- Giới hạn tải lên 200 MB (`SABAN_MAX_UPLOAD_MB` đổi được). Máy chủ bind `127.0.0.1` mặc định; không đăng nhập.
- Chữ giao diện tiếng Việt; mọi chuỗi từ dữ liệu vào DOM qua `textContent` (không `innerHTML`).
- Lô ↔ công trình: lô giao với đáy xoay của GLB, bỏ phần giao < 5% diện tích đáy; mật độ thực = tổng đáy lớp Công trình / diện tích lô, ghi "ước tính theo khối bao", quá chỉ tiêu thì cảnh báo, **không chặn**.
- Test trong `tests/` (không `test/`, `tools/`); e2e chạy tay `node tests/e2e/*.mjs`. Không commit `data/`, `tests/out/`, `models/`.

## Review Focus

1. **GLB hỏng / độc hại / quá khổ** (không phải glTF, header sai, kích thước > giới hạn, tham chiếu `uri` ra ngoài, node không có mesh): máy chủ trả 4xx rõ ràng, không treo, không ghi gì xuống thư viện — test ở Task 3, 4.
2. **Hai người/hai tab sửa cùng lúc** (`rev` cũ): 409 + giữ nguyên dữ liệu; trình duyệt tải lại và báo, không mất công trình đang đặt dở — test ở Task 2, 4, 8.
3. **Xoá mô hình đang được đặt / thay file giữ id**: 409 kèm số chỗ đặt (không xoá nhầm); thay file giữ mọi chỗ đặt — test ở Task 4.
4. **Công trình ngoài mọi lô / vắt qua nhiều lô / lô bị đổi sau này**: `lo: []` hợp lệ ("Ngoài lô"), vắt ranh gắn nhiều lô; trạng thái `cho-dat` ẩn khỏi cảnh nhưng hiện trong bảng lô — test ở Task 6.
5. **Cảnh nặng** (hàng trăm cây/đèn cùng mẫu, mẫu 1 MB × nhiều chỗ): cùng asset dùng chung hình học, cây/đèn `InstancedMesh`; không nạp GLB hai lần khi đặt cùng mẫu — test ở Task 7.

---

## File Structure

```
server/index.mjs          MODIFY: route ghi (POST/PATCH/PUT/DELETE), đọc body có giới hạn, 409, 413
server/store.mjs          MODIFY: ghi thư viện/công trình có rev + nhật ký; ghi nhị phân nguyên tử
server/models.mjs         CREATE: nhận GLB → kiểm → tối ưu (gltf-transform) → băm → lưu (gốc + bản tối ưu)
scripts/saban/seed-models.mjs  CREATE: nạp models/*.glb (10 mẫu) qua cùng đường nhập
src/saban/api.js          MODIFY: lệnh ghi (nhập GLB, đặt/dời/xoá công trình), xử lý 409
src/saban/glb.js          CREATE: nạp + cache GLB (GLTFLoader+Meshopt), bbox, ảnh xem trước, chụp 3D
src/saban/placement.js    CREATE: lớp công trình trên Stage: dựng, chọn, TransformControls, đặt bằng bấm, nhân bản
src/saban/lots.js         MODIFY: lô ↔ công trình (đáy xoay, giao), mật độ
src/saban/library.js      CREATE: bảng thư viện (lưới thẻ, lọc, nhập, đổi tên/loại, thay file, xoá)
src/saban/card.js         CREATE: thẻ công trình + bảng số (X/Y VN2000... xem Task 9) + thẻ lô mở rộng
src/saban/main.js, panel.js, scene.js, saban.css, saban.html  MODIFY: tích hợp
tests/…                   server-models, server-write, lots-placement, e2e saban-dat
package.json              MODIFY: dependencies @gltf-transform/*, meshoptimizer
```

---

### Task 1: Hạ tầng ghi trên máy chủ — `store` ghi có `rev`, nhật ký, route ghi + đọc body

**Files:**
- Modify: `server/store.mjs`, `server/index.mjs`
- Test: `tests/store-write.test.mjs`, `tests/server-write.test.mjs`

**Interfaces:**
- Produces (store): `readJsonSafe(relPath) → Promise<any|undefined>`; `updateDoc(relPath, mutate: (doc) => doc | void, { rev, defaults }) → Promise<{ doc, rev }>` — đọc (hoặc `defaults`), kiểm `rev` (nếu có và ≠ `doc.rev` → `StoreError('CONFLICT', …, { revHienTai })`), gọi `mutate`, đặt `doc.rev += 1`, ghi nguyên tử, tuần tự theo tệp; `appendLog(id, entry) → Promise<void>` ghi một dòng JSON vào `du-an/<id>/nhat-ky.jsonl` (`{ t: ISO, lenh, du_lieu }`); `writeBytes(relPath, Buffer) → Promise<void>` ghi nhị phân nguyên tử (tmp + rename, tuần tự theo tệp, từ chối `BAD_PATH`); `statPath(relPath) → Promise<Stats|null>`; `readBytes(relPath) → Promise<Buffer>`.
- Produces (server): `readBody(req, { limit }) → Promise<Buffer>` (đếm byte, vượt `limit` → `HttpError(413)` và huỷ luồng); `readJsonBody(req, { limit = 1 MB }) → Promise<any>` (`Content-Type` phải `application/json`, sai → 415, JSON hỏng → 400); `StoreError` mới `CONFLICT` → 409 `{ loi, revHienTai }`, `TOO_LARGE` → 413. Phương thức cho phép: GET, HEAD, POST, PATCH, PUT, DELETE (OPTIONS không hỗ trợ; vẫn 405 cho phương thức khác và `Allow` liệt kê đầy đủ).
- Quy ước chung cho route ghi: thân JSON, phản hồi JSON `{ ... , rev }`; mọi lệnh ghi thành công thêm một dòng `nhat-ky.jsonl` (cho lệnh theo dự án).

- [ ] **Step 1: Test `tests/store-write.test.mjs`** (trên thư mục tạm): `updateDoc` tạo tệp từ `defaults` với `rev` 1; `rev` khớp → thành công và `rev` tăng; `rev` cũ → `CONFLICT` kèm `revHienTai` và tệp không đổi; 20 lệnh `updateDoc` song song tăng một bộ đếm → kết quả cuối đúng 20 (tuần tự); `mutate` ném → tệp không đổi và không để lại `.tmp`; `writeBytes` ghi đúng byte, `BAD_PATH` với `..`; `appendLog` thêm dòng JSON hợp lệ, 10 lệnh song song không làm dòng bị xé.
- [ ] **Step 2: Test `tests/server-write.test.mjs`**: thân vượt `limit` → 413 và máy chủ vẫn trả lời yêu cầu kế; `Content-Type: text/plain` → 415; JSON hỏng → 400; phương thức `OPTIONS` → 405 với `Allow`; `GET` các route đọc cũ không đổi (chạy lại test đợt 1: `tests/server.test.mjs` phải vẫn qua nguyên vẹn).
- [ ] **Step 3:** Chạy → FAIL. Cài `updateDoc`, `appendLog`, `writeBytes`, `readBytes`, `statPath`, `StoreError` mới; `readBody`/`readJsonBody`, ánh xạ lỗi, mở phương thức ghi trong `route()`.
- [ ] **Step 4:** `npm test` → PASS (kể cả test đợt 1).
- [ ] **Step 5:** Commit `feat(server): hạ tầng ghi có rev, nhật ký, đọc thân yêu cầu có giới hạn`.

### Task 2: Mô-đun nhận và tối ưu GLB (`server/models.mjs`)

**Files:**
- Create: `server/models.mjs`
- Modify: `package.json` (`@gltf-transform/core`, `@gltf-transform/functions`, `@gltf-transform/extensions` **4.5.1**, `meshoptimizer` **1.3.0**, thêm vào `dependencies` vì máy chủ chạy bằng `npm start`)
- Test: `tests/models.test.mjs`, fixture `tests/fixtures/saban/glb/{tiny.glb,tiny-nodes.glb}` (GLB nhỏ do test dựng bằng `@gltf-transform/core`, ≤ 5 KB mỗi cái)

**Interfaces:**
- Produces: `inspectGlb(buf: Buffer) → { ok: true, doc } | throws ModelError` — kiểm magic `glTF`, version 2, độ dài khối khớp, JSON hợp lệ, **không có `uri` ngoài** (buffer/image `uri` không phải `data:` → từ chối), có ≥ 1 mesh; lỗi → `ModelError(code, loi)` với `code ∈ { 'BAD_GLB', 'EXTERNAL_URI', 'NO_MESH', 'TOO_LARGE' }`.
- `optimizeGlb(buf: Buffer) → Promise<{ buf: Buffer, sha: string, bbox: { x, y, z, min: [..], max: [..] }, nodes: number, tris: number, dungLuong: { goc, toiUu } }>` — `dedup(), prune(), weld(), meshopt({ encoder, level: 'medium' })` (đọc bằng `NodeIO` có đăng ký `KHRMeshQuantization`, `EXTMeshoptCompression`, `meshopt.encoder/decoder`); `sha` = SHA-256 hex của **bản tối ưu**; `bbox` tính trong hệ thế giới glTF (dựa `getBounds` của scene) đơn vị mét, `x`/`z` = bề rộng/chiều sâu, `y` = cao; số node, tên node và `extras` giữ nguyên (đo bằng cách đọc lại).
- `hintLoai(ten: string, extras) → 'cong-trinh'|'cay'|'den'|'khac'` — đoán từ tên tệp (`cay`, `tree` → cây; `den`, `lamp`, `light` → đèn; còn lại công trình).
- `saveModel({ store, buf, ten, loai, heSo = 1 }) → Promise<Asset>` — `inspectGlb` → `optimizeGlb`; ghi `mo-hinh/goc/<shaGoc>.glb`, `mo-hinh/<sha>.glb`; thêm `Asset` vào `thu-vien.json` bằng `updateDoc` (cùng `sha` đã có → trả Asset cũ, không nhân đôi); `Asset = { id, ten, loai, file: '<sha>.glb', anh: null, bbox, heSo, dungLuong, nodes, tris, ngayNhap, ghiChu: '' }`; `id = 'mh-' + 8 ký tự đầu của sha`; cờ `canhBao: ['nghi-sai-don-vi']` trong phản hồi (không lưu) khi bbox > 2000 m hoặc < 0,1 m.

- [ ] **Step 1: Test `tests/models.test.mjs`**: GLB hợp lệ nhỏ → tối ưu giữ tên node và `extras` (đọc lại bằng `NodeIO` và so tên node theo thứ tự + `extras` bằng `deepEqual`); bản tối ưu có `EXT_meshopt_compression`; `sha` ổn định giữa hai lần chạy cùng đầu vào; `inspectGlb` từ chối: byte rác, `glTF` nhưng version 1, độ dài khối sai, `buffers[0].uri = 'http://x/y.bin'`, GLB không mesh; `hintLoai('cay_phuong.glb') === 'cay'`, `'street_lamp.glb' === 'den'`, `'factory_M.glb' === 'cong-trinh'`; `saveModel` hai lần cùng file → một Asset duy nhất; bbox một hộp 10×4×20 m cho `{x:10,y:4,z:20}`; hộp 3000 m → `canhBao` có `nghi-sai-don-vi`.
- [ ] **Step 2:** Chạy → FAIL. `npm i @gltf-transform/core@4.5.1 @gltf-transform/functions@4.5.1 @gltf-transform/extensions@4.5.1 meshoptimizer@1.3.0`; cài đặt `models.mjs`. Ghi chú: `MeshoptEncoder.ready` phải `await` một lần.
- [ ] **Step 3:** Kiểm thật trên 3 mẫu trong `models/` (script một lần, in ra kích thước trước/sau và so tên node; không commit): kết quả phải gần mức đã đo (4,00→~1,2 MB).
- [ ] **Step 4:** `npm test` → PASS. Commit `feat(server): nhận và tối ưu GLB, lưu theo băm`.

### Task 3: API thư viện mô hình (nhập, đổi tên, thay file, xoá) + nạp 10 mẫu

**Files:**
- Modify: `server/index.mjs`, `server/store.mjs`
- Create: `scripts/saban/seed-models.mjs`
- Test: `tests/server-models.test.mjs`

**Interfaces:**
- Consumes: `saveModel`, `readBody` (Task 1, 2), `updateDoc`.
- Produces (HTTP):
  - `POST /api/mo-hinh?ten=<tên>&loai=<loại>&heSo=<số>` — thân = byte GLB (`Content-Type: model/gltf-binary` hoặc `application/octet-stream`), giới hạn `SABAN_MAX_UPLOAD_MB` (mặc định 200) → `201 { mh: Asset, canhBao: [] }`; lỗi GLB → `422 { loi, ma }`; thiếu/sai `loai` → mặc định theo `hintLoai`; `loai` ngoài `cong-trinh|cay|den|khac` → 400.
  - `PATCH /api/mo-hinh/:id` thân `{ ten?, loai?, ghiChu?, rev }` → `200 { mh, rev }`; `409` khi `rev` cũ.
  - `PUT /api/mo-hinh/:id/file` (thân GLB; giữ `id`, đổi `file`/`bbox`/`dungLuong`/`nodes`/`tris`) → `200 { mh, canhBao }`; mọi chỗ đặt dùng file mới vì chúng chỉ tham chiếu `moHinh = id`.
  - `PUT /api/mo-hinh/:id/anh` thân PNG (≤ 2 MB, kiểm magic PNG) → ghi `mo-hinh/<sha>.png` (sha của chính PNG), cập nhật `mh.anh`.
  - `DELETE /api/mo-hinh/:id` → `409 { loi, soCho, duAn: [{id, soCho}] }` nếu còn chỗ đặt ở bất kỳ dự án nào; `?ca-cho-dat=1` xoá cả các chỗ đặt rồi xoá; thành công `204`.
  - `GET /api/mo-hinh` → `{ mh: Asset[], rev }`.
  - Các tệp `<sha>.glb`/`.png` đã có route đọc đợt 1 (`/files/mo-hinh/<sha>.<ext>`).
- `scripts/saban/seed-models.mjs`: `node scripts/saban/seed-models.mjs [--thu-muc models] [--ghi-de]` đọc đúng 10 tệp mẫu (danh sách cố định trong script, **không** `kcn_song_khoai_full/masterplan`), tên hiển thị tiếng Việt cho từng tệp (vd. `factory_template_M` → "Xưởng mẫu M (150×200 m)"; lấy kích thước từ `extras.lot_size_m` khi có), loại `cong-trinh` cho cả 10, gọi `saveModel` trực tiếp (không qua HTTP) trên `SABAN_DATA`; tệp thiếu → cảnh báo, bỏ qua; chạy lại không nhân đôi (cùng `sha`).

- [ ] **Step 1: Test `tests/server-models.test.mjs`** (máy chủ cổng 0, dataRoot tạm): nhập GLB tiny → 201, tệp `.glb` và bản gốc tồn tại, `GET /api/mo-hinh` có đúng một mục; nhập lần hai cùng byte → vẫn một mục; GLB rác → 422 và thư viện không đổi, không file lạ trong `mo-hinh/`; vượt giới hạn (đặt `SABAN_MAX_UPLOAD_MB=1`, gửi 2 MB) → 413 và máy chủ còn sống; `PATCH` đổi tên với `rev` đúng → 200; `rev` cũ → 409 và tên không đổi; `loai` sai → 400; `PUT /file` giữ `id`; `DELETE` khi có chỗ đặt (dựng sẵn `cong-trinh.json`) → 409 kèm `soCho`, tệp còn nguyên; `?ca-cho-dat=1` → 204 và chỗ đặt biến mất; `PUT /anh` với PNG hợp lệ → `anh` set, byte rác → 422; seed: chạy script trên thư mục mẫu 3 tệp tạm → 3 Asset, chạy lại vẫn 3.
- [ ] **Step 2:** Chạy → FAIL. Cài đặt route, `seed-models.mjs`, tên hiển thị cho 10 mẫu.
- [ ] **Step 3:** Chạy thật: `node scripts/saban/seed-models.mjs` trên `models/` → in 10 mục, tổng dung lượng trước/sau; `GET /api/mo-hinh` qua `npm start` liệt kê đủ 10.
- [ ] **Step 4:** `npm test` → PASS. Commit `feat(server): API thư viện mô hình và nạp 10 mẫu`.

### Task 4: API công trình (đặt, dời, xoá) theo dự án

**Files:**
- Modify: `server/index.mjs`, `server/store.mjs`
- Test: `tests/server-ct.test.mjs`

**Interfaces:**
- Placement (theo spec 5.4): `{ id, moHinh, ten, trangThai: 'da-dat'|'cho-dat', lon, lat, z, xoay, tiLe, lo: [lotId], thuocTinh: {}, ngayTao, ngaySua }`.
- Produces (HTTP):
  - `POST /api/du-an/:id/cong-trinh` thân `{ moHinh, ten?, lon, lat, z = 0, xoay = 0, tiLe = 1, lo = [], thuocTinh = {}, rev }` → `201 { ct, rev }`. Kiểm: `moHinh` tồn tại (404 nếu không), `lon ∈ [-180,180]`, `lat ∈ [-90,90]`, số hữu hạn, `tiLe ∈ [0.01, 100]`, `xoay` đưa về `[0,360)`, `thuocTinh` là object phẳng ≤ 4 KB, `lo` là mảng id lô hiện có của dự án (id không tồn tại → bỏ). `id = 'ct-' + 8 hex ngẫu nhiên` (kiểm không trùng).
  - `PATCH /api/du-an/:id/cong-trinh/:ct` thân `{ …trường đổi, rev }` (cho phép `ten, lon, lat, z, xoay, tiLe, lo, thuocTinh, trangThai`); mỗi lần `ngaySua` cập nhật.
  - `DELETE /api/du-an/:id/cong-trinh/:ct?rev=` → `204`; id không có → 404.
  - `POST /api/du-an/:id/cong-trinh/lo-loat` thân `{ viec: [{ op:'them'|'sua'|'xoa', … }], rev }` — **một lệnh nguyên tử** cho nhiều thay đổi (dùng cho nhân bản/đặt hàng loạt khi cần; đợt 4 dùng cho ghép/chia). Một việc hỏng → cả lô không áp, `422 { loi, viec: <chỉ số> }`.
  - Mọi lệnh thành công: `appendLog(id, { lenh: 'ct.them'|'ct.sua'|'ct.xoa'|'ct.loat', du_lieu })`.
  - `GET /canh` đã trả `congTrinh` (đợt 1) — giữ nguyên, thêm `revCongTrinh` và `revThuVien` vào gói (`{ …, revCongTrinh, revThuVien }`; thiếu tệp → `rev: 0`). `readCanh` đọc thêm `rev` của `cong-trinh.json` và `thu-vien.json` (hiện chỉ lấy `ct`/`mh`); cập nhật `tests/store.test.mjs` đợt 1 nếu hình dạng trả về đổi.

- [ ] **Step 1: Test `tests/server-ct.test.mjs`** (dùng thư mục chép từ fixture `mau` + một mô hình dựng sẵn): đặt hợp lệ → 201, `cong-trinh.json` có một mục, `nhat-ky.jsonl` có một dòng `ct.them`; `moHinh` không tồn tại → 404 và tệp không đổi; `lon = 'abc'`, `lat = 91`, `tiLe = 0` → 400; `xoay = -90` lưu thành 270; `lo` chứa id lạ → loại bỏ; `rev` cũ → 409 kèm `revHienTai` và dữ liệu không đổi; hai `POST` song song với cùng `rev` → đúng một 201 và một 409; `PATCH` đổi vị trí giữ nguyên `id`/`moHinh`; `PATCH` trường lạ (`id`, `moHinh`) bị bỏ qua; `DELETE` → 204, lần hai → 404; `lo-loat` một việc hỏng → không việc nào áp (đọc lại tệp); dự án không có → 404; `GET /canh` trả `congTrinh` + `revCongTrinh`.
- [ ] **Step 2:** Chạy → FAIL. Cài đặt route + kiểm đầu vào (hàm thuần `validatePlacement(input, ctx)` đặt trong `server/placements.mjs`, test trực tiếp).
- [ ] **Step 3:** `npm test` → PASS. Commit `feat(server): API đặt, dời, xoá công trình`.

### Task 5: Nạp và đệm GLB phía trình duyệt (`src/saban/glb.js`) + API client

**Files:**
- Create: `src/saban/glb.js`
- Modify: `src/saban/api.js`
- Test: `tests/glb-util.test.mjs` (chỉ phần thuần); phần WebGL kiểm bằng e2e ở Task 10

**Interfaces:**
- `api.js` thêm (mọi hàm ném `Error(loi)`; lỗi 409 ném `ApiConflict extends Error` có `.revHienTai`): `listModels() → {mh, rev}`, `uploadModel(file: File, { ten, loai, heSo }) → { mh, canhBao }`, `patchModel(id, patch)`, `replaceModelFile(id, file)`, `uploadPreview(id, blob)`, `deleteModel(id, { caCho })`, `addPlacement(duAnId, body)`, `patchPlacement(duAnId, ctId, patch)`, `deletePlacement(duAnId, ctId, rev)`, `batchPlacements(duAnId, viec, rev)`. Mỗi hàm ghi tự thêm `rev` hiện thời (giữ trong biến mô-đun `revs = { congTrinh, thuVien }` do `main.js` đặt qua `setRevs`) và cập nhật `revs` từ phản hồi.
- `glb.js` (cần `three`): `createGlbCache({ url = id => '/files/mo-hinh/' + id }) → { load(asset): Promise<{ scene: Object3D, bbox: Box3 }>, instantiate(asset): Promise<Object3D>, dispose() }` — `GLTFLoader` có `setMeshoptDecoder(MeshoptDecoder)`; **một lần tải mỗi `file` (sha)** dù gọi đồng thời nhiều lần (cache theo promise); `instantiate` trả bản sao `clone(true)` dùng chung hình học/vật liệu; lỗi tải → `Error('Không tải được mô hình <ten>')` (không làm hỏng cache: lần sau thử lại).
- `renderPreview(scene: Object3D, { size = 256 }) → Promise<Blob>` — dựng cảnh riêng (đèn + `WebGLRenderTarget`/canvas ngoài màn hình), camera ba phần tư theo bbox, nền trong suốt, trả PNG.
- Phần thuần (test được ở Node): `fitCamera(bbox: {min,max}) → { position:[x,y,z], target:[x,y,z], near, far }`, `groundOffset(bbox) → number` (nâng để đáy chạm `y = 0`), `baseFootprint(bbox, scale) → { w, d }` (kích thước đáy theo trục x/z sau tỉ lệ).

- [ ] **Step 1: Test `tests/glb-util.test.mjs`**: `fitCamera` cho hộp 100×20×200 đặt camera cách đủ xa để toàn hộp trong khung (kiểm `position` cách `target` ≥ nửa đường chéo); `groundOffset` cho bbox có `min.y = -5` trả 5; `baseFootprint` nhân tỉ lệ 2 → gấp đôi; test `api.js` với `fetch` giả: 409 → ném `ApiConflict` có `revHienTai`; `addPlacement` gửi kèm `rev` hiện thời và cập nhật `revs` từ phản hồi; `uploadModel` gửi thân là `File` và `Content-Type: model/gltf-binary`.
- [ ] **Step 2:** Chạy → FAIL. Cài đặt `glb.js` (phần WebGL không test đơn vị) và mở rộng `api.js`.
- [ ] **Step 3:** `npm test` → PASS. Commit `feat(saban): nạp GLB có đệm, tạo ảnh xem trước, API ghi ở trình duyệt`.

### Task 6: Lô ↔ công trình và mật độ (hàm thuần trong `lots.js`)

**Files:**
- Modify: `src/saban/lots.js`
- Test: `tests/lots-placement.test.mjs`

**Interfaces:**
- Consumes: `lotToLocal(lot, proj)` → `{ id, rings: [[ring…]…] (mỗi phần: vòng ngoài + lỗ), center, size, bbox }` (đã có), `proj.toXY`, `ringAreaM2`.
- Produces:
  - `footprintRing(ct: { lon, lat, xoay, tiLe }, bboxMo: { x, z, minX, minZ }, proj) → [x,y][]` — hình chữ nhật đáy (4 điểm, theo mét cục bộ, x Đông, y Bắc) của mô hình quanh gốc mẫu: lấy hộp `[minX, minX + x] × [minZ, minZ + z]` của glTF (mặt phẳng XZ, glTF −Z = Bắc nên `y = −z`), nhân `tiLe`, quay `xoay` độ theo chiều kim đồng hồ từ Bắc quanh điểm đặt (gốc mẫu), tịnh tiến tới `proj.toXY(lon, lat)`.
  - `lotsOfFootprint(ring, localLots, { minShare = 0.05 }) → [{ id, share, area }]` — các lô giao với ring; `share = diện tích giao / diện tích ring`; chỉ lấy `share ≥ minShare`; sắp theo `share` giảm; xử lý MultiPolygon và lỗ; ring không hợp lệ (< 3 điểm, diện tích ≈ 0) → `[]`.
  - `ringIntersectionArea(a, b) → number` (m²; cắt đa giác lồi/không lồi dùng `polygon-clipping`; thêm vào `dependencies`, `polygon-clipping@0.15.7`).
  - `densityOf(lotId, cts, localLots, bboxOf) → { dienTichDay, matDo, vuot: boolean|null }` — tổng diện tích đáy (phần nằm trong lô) của công trình loại `cong-trinh`, `trangThai === 'da-dat'`, chia diện tích lô; `vuot = matDo > chiTieu.matDo/100` (null khi lô thiếu chỉ tiêu); công trình vắt ranh chỉ tính phần giao với lô đó.
  - `placementsByLot(cts, assets) → Map<lotId|'ngoai', Placement[]>` và `choDat(cts) → Placement[]`.
  - `snapAngleToLot(point: [x,y], localLots) → độ|null` — góc (theo Bắc, chiều kim đồng hồ) của cạnh lô gần nhất trong 30 m, dùng cho "xoay song song cạnh lô"; ngoài 30 m → null.

- [ ] **Step 1: Test `tests/lots-placement.test.mjs`** (lô dựng tay trong mét + `proj` giả đồng dạng): hình chữ nhật đáy 40×20 m xoay 0° có diện tích 800 và bốn góc đúng thứ tự/hướng; xoay 90° đổi hướng dài từ Đông sang Nam (kiểm toạ độ); `tiLe: 2` → 3200; `lotsOfFootprint` cho đáy nằm gọn trong lô A → `[{A, share:1}]`; đáy vắt qua hai lô 70/30 → hai mục `share` 0,7 / 0,3; đáy chỉ chạm lô B 3% → bị loại; đáy rơi trong **lỗ** của lô → `[]`; đáy ngoài mọi lô → `[]`; lô MultiPolygon: đáy chạm phần thứ hai vẫn nhận; `ringIntersectionArea` hai hình vuông chồng 50% → 50%; `densityOf`: lô 10 000 m² chứa hai đáy 2 000 + 1 000 → 0,3, `vuot` với `matDo: 25` → true, với `matDo: 70` → false, thiếu chỉ tiêu → null; công trình loại `cay` không tính; `cho-dat` không tính; công trình vắt ranh chỉ tính phần trong lô; `snapAngleToLot` cho điểm cách cạnh Bắc–Nam 5 m → 0° hoặc 180° (theo hướng cạnh), xa 100 m → null.
- [ ] **Step 2:** Chạy → FAIL. `npm i polygon-clipping@0.15.7`; cài đặt các hàm (thuần, không THREE/DOM).
- [ ] **Step 3:** `npm test` → PASS (kể cả `tests/lots.test.mjs` đợt 1). Commit `feat(saban): lô ↔ công trình theo đáy xoay, mật độ xây dựng`.

### Task 7: Lớp công trình trên cảnh (`placement.js`): dựng, chọn, biến đổi, đặt bằng bấm

**Files:**
- Create: `src/saban/placement.js`
- Modify: `src/saban/scene.js` (trả thêm `stage`-tiện ích: `built.layers`; không đổi hợp đồng đợt 1), `src/saban/main.js`
- Test: kiểm bằng e2e ở Task 10 (WebGL); phần thuần test ở Task 6

**Interfaces:**
- `createPlacementLayer({ stage, proj, glb, getAsset(id) → Asset, onChange(ev) }) → layer` với:
  - `layer.setPlacements(cts: Placement[])` — dựng mới/cập nhật/xoá theo `id` (không dựng lại cái không đổi); `trangThai === 'cho-dat'` không hiển thị; công trình lớp `cay`/`den`: **cùng `moHinh` dùng `InstancedMesh`** khi một mô hình có ≥ 20 chỗ đặt (nhóm theo mô hình; chọn một chỗ → chuyển riêng chỗ đó thành đối tượng đơn để gắn tay nắm, trả về nhóm khi bỏ chọn); dưới 20 dùng bản sao `clone`.
  - `layer.setVisibility({ 'cong-trinh': bool, cay: bool, den: bool, khac: bool })`, `layer.setLocked({ … })` (lớp khoá: không chọn, không kéo; vẫn hiển thị).
  - `layer.select(ctId|null)`; phát `onChange({ kieu: 'chon', id })`.
  - `layer.beginPlacing(asset)` / `layer.endPlacing()` — chế độ đặt: rê chuột thấy bóng mờ của mẫu bám mặt đất (`stage.groundAt`), bấm một lần = một chỗ đặt (`onChange({ kieu: 'dat', moHinh, lon, lat, xoay })`), **giữ chế độ** cho tới `Esc`/`endPlacing()`; bấm lệch > 4 px hoặc chuột phải/giữa không đặt.
  - Tay nắm: `TransformControls` (`three/examples/jsm/controls/TransformControls.js`); chế độ `translate` (khoá trục y mặc định, phím `Shift` mở y) hoặc `rotate` (chỉ trục y); phím `G` dời, `R` xoay, `Del` xoá (phát `onChange({ kieu: 'xoa', id })` — hộp thoại xác nhận do `main`/`card` lo), `Esc` bỏ chọn; khi đang kéo tay nắm **tắt `stage.controls`**, thả → bật lại; mỗi lần thả phát `onChange({ kieu: 'sua', id, lon, lat, z, xoay, tiLe })` (đổi từ mét cục bộ về kinh/vĩ qua `proj.toLL`; `xoayBac = (90 − yawGltf) mod 360`).
  - `layer.duplicate(ctId) → body` (ghi `onChange({ kieu: 'nhan-ban', … })` với lệch 10 m về Đông), phím `Ctrl+D`.
  - `layer.update(ctId, patch)` — áp thay đổi từ bảng số (không phát lại `sua`).
  - `layer.focus(ctId)` — bay camera tới (dùng `stage.flyTo`), `layer.pickAt(clientX, clientY) → ctId|null` (raycast mọi đối tượng hiển thị và không khoá), `layer.dispose()`.
- Quy ước: vị trí `(lon, lat)` là **gốc mẫu** (góc tây-nam lô, `bbox.min` trong mặt phẳng XZ); đáy mô hình nâng `groundOffset(bbox)` để chạm `y = 0 + z`.
- Va chạm với đợt 1: nhấp trên cảnh hiện chỉ chọn lô — `main.js` đổi thành: `layer.pickAt` trước, trúng công trình thì chọn công trình, không thì `lotAt` như cũ; `Esc` thoát chế độ đặt trước, rồi bỏ chọn.

- [ ] **Step 1: Test phần thuần bổ sung vào `tests/lots-placement.test.mjs`**: hàm `toPlacementPatch(object3D-giả {position:{x,y,z}, rotation:{y}}, proj) → { lon, lat, z, xoay }` và ngược lại `fromPlacement(ct, proj, bbox) → { x, y, z, rotY }` — vòng hai chiều cho 100 điểm ngẫu nhiên trong ranh dự án mẫu, sai số < 1 cm và < 0,01°; `xoayBac`/`yaw` quy đổi đúng với các giá trị 2,8° → 87,2°, 90° → 0°, −45° → 135°.
- [ ] **Step 2:** Chạy → FAIL. Cài đặt `placement.js` (hai hàm thuần xuất riêng để test; phần còn lại dùng THREE).
- [ ] **Step 3:** Ghi nhanh một kịch bản thử tay (không commit): nạp mẫu `factory_template_M` vào `window.saban`, đặt một cái ở tâm lô `CN-M-…`, xem bóng mờ, kéo tay nắm, xoay, xoá — dán kết quả vào báo cáo task.
- [ ] **Step 4:** `npm test` → PASS. Commit `feat(saban): lớp công trình — đặt, chọn, dời, xoay, xoá`.

### Task 8: Thư viện GLB trên giao diện (`library.js`) + nhập, ảnh xem trước

**Files:**
- Create: `src/saban/library.js`
- Modify: `src/saban/main.js`, `src/saban/saban.css`, `saban.html`
- Test: e2e ở Task 10

**Interfaces:**
- `mountLibrary(el, { assets, placedCounts: Map<assetId, number>, api, glb, onUse(asset), onChanged }) → { setAssets(list), setCounts(map) }`.
  - Lưới thẻ: ảnh (`/files/mo-hinh/<sha>.png`, thiếu → chữ cái đầu), tên, loại (nhãn), dung lượng "gốc → tối ưu" (`dungLuong`), số chỗ đã đặt; lọc theo loại (4 nút) + ô tìm theo tên (không dấu, như `filterLots`); bấm thẻ = `onUse(asset)` (vào chế độ đặt, đánh dấu thẻ đang dùng); thẻ có menu: Đổi tên/loại, Thay file, Xoá.
  - Nhập: vùng kéo thả + nút chọn nhiều `.glb`; mỗi tệp một dòng tiến độ ("đang tải → đang tối ưu → xong / lỗi: <loi>"); sau khi nhập: dựng ảnh xem trước bằng `renderPreview` rồi `uploadPreview`; cảnh báo `nghi-sai-don-vi` hiện hộp chọn hệ số 0,001 / 0,01 / 1 → `PUT /file` hoặc nhập lại với `heSo` (chọn cách đơn giản hơn: nhập lại với `heSo` mới thay cho bản vừa nhập, giữ `id`).
  - Xoá: `409` → hộp thoại "Đang đặt ở N chỗ — xoá cả các chỗ đặt?" (xác nhận → `?ca-cho-dat=1`).
  - Mọi chuỗi qua `textContent`; thẻ có `role="button"`, tabindex lăn (một thẻ `0`), `Enter`/`Space` dùng mẫu; vùng kéo thả có nhãn tiếp cận.
- Bố cục: tab "Lô | Thư viện" trong bảng bên (giữ `panel.js` đợt 1 là tab Lô).
- **Thanh lớp** (cuối tab Thư viện): bốn hàng Công trình / Cây / Đèn / Khác, mỗi hàng có công tắc **hiện** và **khoá** (gọi `layer.setVisibility` / `layer.setLocked`), kèm số đối tượng; trạng thái nhớ trong `sessionStorage` (bọc try/catch). Test phần thuần: `layerCounts(cts, assets) → { 'cong-trinh': n, cay: n, den: n, khac: n }` (chỉ đếm `da-dat`; mô hình đã bị xoá → `khac`).

- [ ] **Step 1:** (Phần thuần, test được) hàm `filterAssets(assets, { loai, tim }) → Asset[]` và `fmtSize(bytes) → '1,22 MB'` (vi-VN) trong `library.js` hoặc `lots.js`-cạnh; test trong `tests/lots-placement.test.mjs`: lọc theo loại, tìm không dấu ("xuong" thấy "Xưởng mẫu M"), `fmtSize(1_220_000) === '1,22 MB'`, `fmtSize(512) === '512 B'`.
- [ ] **Step 2:** Chạy → FAIL. Cài đặt thư viện giao diện + tích hợp tab.
- [ ] **Step 3:** Thử tay: nhập một tệp GLB rác (phải báo lỗi 422 bằng tiếng Việt, không thêm thẻ), nhập `factory_template_S.glb` (thẻ xuất hiện có ảnh), đổi tên, xoá — ghi kết quả vào báo cáo.
- [ ] **Step 4:** `npm test` → PASS. Commit `feat(saban): bảng thư viện GLB — nhập, lọc, đổi tên, thay file, xoá`.

### Task 9: Thẻ công trình, bảng số và bảng lô mở rộng (`card.js`)

**Files:**
- Create: `src/saban/card.js`
- Modify: `src/saban/panel.js`, `src/saban/main.js`, `src/saban/saban.css`
- Test: `tests/lots-placement.test.mjs` (hàm thuần), e2e Task 10

**Interfaces:**
- `mountPlacementCard(el, { getAsset, loTitle(lotId) → string, onPatch(id, patch), onDelete(id), onDuplicate(id), onOpenDetail(id), snap }) → { show(ct|null) }` — thẻ: ảnh, tên (sửa được), loại, file (`<sha>.glb` rút gọn), lô ("CN-M-04, CN-M-05" hoặc "Ngoài lô"), thuộc tính tự do (cặp khoá/giá trị sửa được; `thuocTinh`); **bảng số**: `x`, `y` (VN2000 *giả định* KTT 107°45' múi 3° — nhãn "VN2000 (giả định)" — kèm `lon`/`lat` để sửa trực tiếp), cao độ `z` (m), góc xoay (độ, chiều kim đồng hồ từ Bắc), tỉ lệ; ô nhập hợp lệ mới áp (số hữu hạn, `tiLe ∈ [0.01, 100]`); nút: **Xem chi tiết** (mở `chitiet.html?du-an=<id>&ct=<id>` tab mới — hiện là trang tạm đợt 3; vẫn mở được), **Nhân bản** (Ctrl+D), **Xoá** (xác nhận), "Xoay song song cạnh lô" (dùng `snapAngleToLot`).
- `src/saban/vn2000.js` (thuần): `lonLatToVn2000(lon, lat, { lon0 = 107.75, k0 = 0.9999, falseE = 500000, falseN = 0 }) → { x, y }` — **cần xác nhận hệ toạ độ thật**; hiện dùng tham số giả định ghi trong spec (kinh tuyến trục 107°45' = 107,75°, múi 3°, k0 = 0,9999, false easting 500 000 m) và `vn2000ToLonLat` ngược lại; hằng số `VN2000_GIA_DINH` xuất riêng. (Công thức Krüger trên WGS84 như `scripts/saban` đã chọn cho UTM; không thêm thư viện.)
- Bảng lô mở rộng (`panel.js`): thêm hai mục vào thẻ lô đợt 1 — **"Công trình" (N)**: danh sách (bấm = chọn trên cảnh), nhóm "Ngoài lô" ở thẻ riêng của dự án; **"Mật độ xây dựng"**: `matDo thực / chỉ tiêu` kèm "ước tính theo khối bao", viền đỏ + chữ cảnh báo khi `vuot`; **"Chờ đặt lại (N)"** (rỗng đợt này; có sẵn chỗ cho đợt 4). Thay dòng "Công trình: 0 (đợt 2)".

- [ ] **Step 1: Test** (`tests/lots-placement.test.mjs`): `lonLatToVn2000` → `vn2000ToLonLat` vòng hai chiều cho 50 điểm trong ranh Sông Khoai, sai số < 1 mm; điểm tại kinh tuyến trục có `x` ≈ 500 000 (thêm false easting) — dùng đúng giá trị tham số đã chọn và ghi trong test; hàm `parseNum('12,5') === 12.5` và `parseNum('abc') === null`, `validateCardInput({ tiLe: '0' })` từ chối.
- [ ] **Step 2:** Chạy → FAIL. Cài đặt `vn2000.js`, `card.js`, mở rộng `panel.js`.
- [ ] **Step 3:** `npm test` → PASS. Commit `feat(saban): thẻ công trình, bảng số VN2000 (giả định), mật độ trong thẻ lô`.

### Task 10: Tích hợp end-to-end + sửa lỗi `rev` + README/spec

**Files:**
- Modify: `src/saban/main.js` (nối mọi phần), `src/saban/api.js` (xử lý 409 trên giao diện), `README.md`, `docs/superpowers/specs/2026-12-01-saban-lo-glb-design.md` (cập nhật phần đã thành hiện thực: API, cờ `rev`, VN2000 giả định, nhật ký)
- Create: `tests/e2e/saban-dat.mjs`

**Interfaces:**
- `main.js`: nhận `canh` → `setRevs({ congTrinh: canh.revCongTrinh, thuVien: canh.revThuVien })`; tạo `glb`, `layer`, `library`, `card`; mọi `onChange` từ `layer` → gọi API tương ứng rồi cập nhật `canh.congTrinh` cục bộ và `card`; **lỗi 409** → hiện băng "Có người vừa sửa — đã tải lại dữ liệu" và gọi `getCanh` rồi dựng lại, giữ nguyên chọn lô/công trình nếu còn; mọi lệnh ghi thất bại (mạng/5xx) → băng lỗi, **đặt lại vị trí cũ** của đối tượng vừa kéo (không để hình lệch với dữ liệu).
- `window.saban` thêm: `layer`, `library`, `place(assetId, lon, lat, xoay?) → Promise<ctId>` (hàm kiểm thử), `placements()`.
- e2e `tests/e2e/saban-dat.mjs` (Playwright, tự dựng máy chủ cổng 0 với `dataRoot` = bản chép của `tests/fixtures/saban` + thư viện nạp bằng `saveModel` từ GLB nhỏ do test dựng; không phụ thuộc `models/` hay `data/`): mở `?du-an=mau`; thư viện hiện đủ thẻ; chọn thẻ → chế độ đặt; bấm tâm lô `CN-01` → có `ct` mới ở `GET /api/du-an/mau/canh`, thẻ công trình hiện lô "CN-01"; kéo tay nắm (dùng `layer` API giả lập sự kiện hoặc phím `G` + chuột) sang lô `CN-02` → `lo` đổi trên máy chủ; gõ `x`/`y` trong bảng số → vị trí đổi đúng; xoá bằng `Del` có xác nhận; **tải lại trang → công trình còn nguyên**; nhập một GLB qua ô chọn tệp (`setInputFiles`) → thẻ mới; nhập tệp rác → báo lỗi; hai tab: tab A đặt, tab B (cũ) đặt tiếp → B thấy băng "Có người vừa sửa" và dữ liệu hợp nhất; không `pageerror`/`console.error`; chụp `tests/out/saban-dat.png` rồi mô tả ảnh trong báo cáo.
- Chạy thật với dữ liệu Sông Khoai: `node scripts/saban/seed-models.mjs`, `npm start`, đặt `factory_template_M` vào một lô `CN-M-*` và kiểm mật độ; ghi ảnh + số liệu.

- [ ] **Step 1:** Viết e2e (RED với trang chưa nối), nối `main.js`, chạy `node tests/e2e/saban-dat.mjs` → thoát 0; đọc ảnh chụp, sửa nếu thấy bất thường (mô hình lật, lệch lô, chìm đất, thẻ che bản đồ…).
- [ ] **Step 2:** Chạy lại `node tests/e2e/saban.mjs` (đợt 1) và `node tests/e2e/osm-smoke.mjs` → vẫn thoát 0.
- [ ] **Step 3:** Cập nhật README (mục "Sa bàn KCN theo lô": nhập GLB, nạp 10 mẫu bằng `seed-models.mjs`, đặt công trình, phím tắt, "Chưa có" còn: ghép/chia lô, trang chi tiết, VN2000 chính thức) và spec (mục 5.5/5.6/5.7 khớp thực tế).
- [ ] **Step 4:** `npm test` hai lần → PASS; quét bí mật; `git status` chỉ còn `models/`. Commit `feat(saban): nối thư viện + đặt công trình, e2e, tài liệu`.
