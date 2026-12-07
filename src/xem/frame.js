// Hệ toạ độ của trang xem: đặt tile 3D Tiles (ECEF) về hệ cục bộ của cảnh Stage — thuần THREE, không DOM.
//
// Cảnh sa bàn: (x Đông, y lên, z = −Bắc) quanh duAn.goc. Bộ dựng tile ghi glTF đúng toạ độ cảnh đó; mỗi lớp có
// root.transform T = ENU→ECEF tại (goc, h = geoidN + sanNen) (server/tiles/georef.mjs). TilesRenderer 0.5.4 đặt nội dung tile:
//   điểm trong nhóm tiles.group = T · R · p_glTF,  R = quay X +90° (gltfUpAxis 'y' → z-up, TilesRenderer.js parseTile)
// R biến (E, U, −N) thành (E, N, U) — đúng ENU. Muốn nhóm trả lại toạ độ cảnh: G · T · R = I  ⇒  G = R⁻¹ · T⁻¹.
// T⁻¹ gồm cả độ cao h trong phần tịnh tiến, nên mặt đất của tile (y = 0 trong glTF) về lại y = 0 của cảnh; trang xem
// KHÔNG trừ thêm geoidN. Nhân ma trận làm bằng số thực 64 bit trên CPU (matrixWorld), phần tịnh tiến ~6·10⁶ m triệt tiêu ở đó.
import * as THREE from 'three';

const A = 6378137;
const F = 1 / 298.257223563;
const E2 = F * (2 - F);
const D2R = Math.PI / 180;

/** Quay y-up (glTF) → z-up (3D Tiles) mà TilesRenderer áp cho nội dung GLB: quay X +90°. */
export const UP_ROTATION = Object.freeze(new THREE.Matrix4().makeRotationX(Math.PI / 2));

/** Độ cao ellipsoid của gốc = caoDo.geoidN + caoDo.sanNen (thiếu → 0), như ellipsoidHeight của bộ dựng. */
export function heightOf(caoDo) {
  return (caoDo?.geoidN ?? 0) + (caoDo?.sanNen ?? 0);
}

/** Ma trận ENU→ECEF tại (lon°, lat°, h m) trên WGS84 — cùng công thức georef.mjs enuToEcef. */
export function enuToEcefMatrix(lon, lat, h) {
  const l = lon * D2R, p = lat * D2R;
  const sl = Math.sin(l), cl = Math.cos(l), sp = Math.sin(p), cp = Math.cos(p);
  const n = A / Math.sqrt(1 - E2 * sp * sp);
  const ox = (n + h) * cp * cl, oy = (n + h) * cp * sl, oz = (n * (1 - E2) + h) * sp;
  return new THREE.Matrix4().fromArray([
    -sl, cl, 0, 0,
    -sp * cl, -sp * sl, cp, 0,
    cp * cl, cp * sl, sp, 0,
    ox, oy, oz, 1,
  ]);
}

/**
 * Ma trận cho tiles.group: ECEF → cảnh (x Đông, y lên, z = −Bắc). `transform`: root.transform của lớp (mảng 16 số cột-chính
 * hoặc Matrix4). = R⁻¹ · T⁻¹.
 */
export function sceneFromEcef(transform) {
  const T = transform?.isMatrix4 ? transform.clone() : new THREE.Matrix4().fromArray(transform);
  const inv = T.invert();
  return new THREE.Matrix4().copy(UP_ROTATION).invert().multiply(inv);
}

/** Như sceneFromEcef, dựng từ gốc dự án { lon, lat } và độ cao ellipsoid h (heightOf(meta.caoDo)). */
export function sceneFromGoc(goc, h) {
  return sceneFromEcef(enuToEcefMatrix(goc.lon, goc.lat, h));
}

/** Áp ma trận lên nhóm (position/quaternion/scale, vì TilesGroup cập nhật matrix từ chúng mỗi khung). */
export function placeGroup(group, m) {
  m.decompose(group.position, group.quaternion, group.scale);
  group.updateMatrixWorld(true);
}
