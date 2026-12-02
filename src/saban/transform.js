// Đổi giữa công trình đặt (lon, lat, z, xoay) và toạ độ cảnh sa bàn — thuần (không THREE), chạy được trong node:test.
//
// Cảnh (scene.js đẩy điểm là (x, y_cao, −y)): scene x = Đông, scene y = lên, scene z = −Bắc.
// Mô hình glTF ở rotY = 0 có −Z hướng Bắc (xem footprintRing trong lots.js).
// three.js quay quanh +Y một góc φ: x' = x·cosφ + z·sinφ, z' = −x·sinφ + z·cosφ.
// Điểm cách gốc 1 m về Bắc trong mô hình: (0, 0, −1) → (−sinφ, 0, −cosφ).
// La bàn xoayBac θ (chiều kim đồng hồ từ Bắc) cần Bắc → (sinθ, 0, −cosθ) ⇒ −sinφ = sinθ ⇒ φ = −θ.
//   rotY = −xoayBac · π / 180      xoayBac = (−rotY · 180 / π) mod 360
// Kiểm bằng số trong tests/lots-placement.test.mjs (xoay 90 → điểm Bắc đổi thành scene (1, 0, 0) = Đông).
const D2R = Math.PI / 180;

/** Công trình → { x, y, z, rotY } của đối tượng three (gốc mẫu tại điểm đặt; bbox chỉ để tương thích chữ ký, không dùng). */
export function placementToObject(ct, proj, _bbox) {
  const [x, north] = proj.toXY(ct.lon, ct.lat);
  return { x, y: ct.z || 0, z: -north, rotY: -(ct.xoay || 0) * D2R };
}

/** Đối tượng three → { lon, lat, z, xoay } (xoay chuẩn hoá [0, 360), làm tròn 1e-6° để không gửi nhiễu số; không −0). */
export function objectToPlacementPatch({ x, y, z, rotY }, proj) {
  const [lon, lat] = proj.toLL(x, -z);
  let xoay = (-rotY / D2R) % 360;
  if (xoay < 0) xoay += 360;
  xoay = Math.round(xoay * 1e6) / 1e6; // sau khi chuẩn hoá: kết quả là bội 1e-6 gần nhất, không cộng thêm gì
  if (xoay >= 360) xoay = 0;
  return { lon, lat, z: y, xoay: xoay + 0 }; // + 0: −0 → 0
}
