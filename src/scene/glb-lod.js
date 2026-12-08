// Ẩn chi tiết nhỏ của mô hình GLB theo kích thước trên màn hình, giống min/max scale trong SLD của GeoServer:
// chi tiết nhỏ hơn ngưỡng (px) thì không vẽ, zoom gần mới hiện. Lọc theo khung nhìn đã do three.js làm (frustumCulled).
import * as THREE from 'three';

export const DEFAULT_PX_MIN = 4;

/** Số px trên màn hình của 1 mét ở khoảng cách dist (phối cảnh) hoặc theo zoom (trực giao). viewH: chiều cao khung vẽ, px. */
export function pxPerMetre(cam, viewH, dist) {
  if (cam.isOrthographicCamera) return viewH * cam.zoom / (cam.top - cam.bottom);
  return viewH / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)) / Math.max(dist, 1e-6);
}

/**
 * Gom các mesh có userData.partR (bán kính chi tiết lớn nhất trong mesh, từ prepareGlb) của các nhóm đã đặt.
 * Mỗi mục: { mesh, c (tâm khối bao, thế giới), r (bán kính khối bao), partR (đã nhân tỉ lệ đặt) }.
 * Mesh không có partR không bao giờ bị ẩn.
 */
export function collectLodItems(groups) {
  const items = [], sc = new THREE.Vector3(), sp = new THREE.Sphere();
  for (const g of groups) {
    g.updateMatrixWorld(true);
    g.traverse(o => {
      if (!o.isMesh || !(o.userData.partR > 0)) return;
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      sp.copy(o.geometry.boundingSphere).applyMatrix4(o.matrixWorld);
      o.matrixWorld.decompose(new THREE.Vector3(), new THREE.Quaternion(), sc);
      items.push({ mesh: o, c: sp.center.clone(), r: sp.radius, partR: o.userData.partR * Math.max(sc.x, sc.y, sc.z) });
    });
  }
  return items;
}

/**
 * Đặt mesh.visible theo cỡ trên màn hình: hiện khi partR × px/m (tại điểm gần camera nhất của khối bao) >= pxMin.
 * pxMin <= 0: hiện hết. Trả { shown, total }.
 */
export function updateGlbLod(items, cam, viewH, pxMin) {
  let shown = 0;
  for (const it of items) {
    const vis = !(pxMin > 0) || it.partR * pxPerMetre(cam, viewH, Math.max(0, it.c.distanceTo(cam.position) - it.r)) >= pxMin;
    it.mesh.visible = vis;
    if (vis) shown++;
  }
  return { shown, total: items.length };
}
