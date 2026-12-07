// Georef cho 3D Tiles — thuần, không phụ thuộc. Góc ở biên API là độ; mét cho độ cao.
// Cảnh sa bàn: (x Đông, y lên, z = −Bắc) quanh duAn.goc. Nội dung glTF là y-up; bộ nạp 3D Tiles tự xoay y-up→z-up
// trước `transform`, nên `transform` chỉ là ENU→ECEF thuần, không xoay thêm.

const A = 6378137;
const F = 1 / 298.257223563;
const E2 = F * (2 - F);
const D2R = Math.PI / 180;

/** Độ cao ellipsoid của sàn nền (m) = geoidN (có dấu) + sanNen. */
export function ellipsoidHeight(duAn) {
  return (duAn?.caoDo?.geoidN ?? 0) + (duAn?.caoDo?.sanNen ?? 0);
}

/** (lon°, lat°, h m) → ECEF [x, y, z] trên WGS84. */
export function geodeticToEcef(lon, lat, h) {
  const l = lon * D2R, p = lat * D2R;
  const sp = Math.sin(p), cp = Math.cos(p);
  const n = A / Math.sqrt(1 - E2 * sp * sp);
  return [
    (n + h) * cp * Math.cos(l),
    (n + h) * cp * Math.sin(l),
    (n * (1 - E2) + h) * sp,
  ];
}

/** Ma trận 4×4 cột-chính (định dạng `transform` 3D Tiles): cột 0 Đông, 1 Bắc, 2 Lên (ECEF), cột 3 = ECEF của (lon, lat, h). */
export function enuToEcef(lon, lat, h) {
  const l = lon * D2R, p = lat * D2R;
  const sl = Math.sin(l), cl = Math.cos(l), sp = Math.sin(p), cp = Math.cos(p);
  const [ox, oy, oz] = geodeticToEcef(lon, lat, h);
  return [
    -sl, cl, 0, 0,
    -sp * cl, -sp * sl, cp, 0,
    cp * cl, cp * sl, sp, 0,
    ox, oy, oz, 1,
  ];
}
