// Chuẩn bị và đặt mô hình GLB công trình vào cảnh sa bàn.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const GROUND = /^(ground|lake_water$)/; // nền riêng của GLB ('ground', 'ground_and_embankment') và hồ riêng ('lake_water'): dùng nền lô và mặt nước CSDL của tinymap
const LIFT_TO = 0.08;              // m: mặt nước hồ chìm nâng lên sát mặt đất tinymap
export const GLB_LIFT = 0.15;      // m: nâng cả công trình, tránh chập chờn mặt đường/sân với mảng cỏ của lô

// dải cỡ chi tiết (bán kính, m): mesh khác dải không gộp chung, để chi tiết nhỏ (cây, đèn, thiết bị) ẩn riêng được (glb-lod.js)
const SIZE_BANDS = [1.5, 4, 12, 40, Infinity];
const band = r => SIZE_BANDS.findIndex(b => r < b);

const sig = g => Object.keys(g.attributes).sort().map(k => { const a = g.attributes[k]; return `${k}:${a.array.constructor.name}:${a.itemSize}:${a.normalized}`; }).join('|') + (g.index ? '|idx' : '');

/**
 * Gỡ nền riêng của GLB, nâng hồ chìm lên mặt đất, đo footprint, gộp mesh theo (vật liệu, dải cỡ chi tiết).
 * scene: gltf.scene (bị sửa tại chỗ). Trả { root, w, d, cx, cz }: root là nhóm mesh đã gộp (hình đã nướng ma trận),
 * w, d, cx, cz là kích thước và tâm footprint theo trục x, z của GLB. Mỗi mesh trong root mang userData.partR: bán kính lớn nhất của
 * các chi tiết đã gộp vào mesh (m, theo cỡ GLB gốc), dùng cho glb-lod.js.
 */
export function prepareGlb(scene) {
  const drop = [];
  scene.traverse(o => { if (GROUND.test(o.name) && o.parent) drop.push(o); });
  for (const o of drop) o.parent.remove(o);

  // hồ chìm (đáy dưới mặt đất): bỏ nền GLB thì mặt đất tinymap che mất hồ, nên nâng nước và máy sục lên, bỏ đáy
  scene.updateMatrixWorld(true);
  const ponds = [];
  scene.traverse(o => { if (/_water$/.test(o.name) && o.parent && new THREE.Box3().setFromObject(o).max.y < 0) ponds.push(o); });
  const done = new Set();
  for (const w of ponds) {
    if (done.has(w.parent)) continue;
    done.add(w.parent);
    const delta = LIFT_TO - new THREE.Box3().setFromObject(w).max.y;
    for (const s of [...w.parent.children]) {
      if (/_liner$/.test(s.name)) w.parent.remove(s);
      else if (/_(water|aerators)$/.test(s.name)) s.position.y += delta;
    }
  }

  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());

  const groups = new Map(), root = new THREE.Group();
  root.name = 'GLB';
  scene.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    g.computeBoundingSphere();
    const r = g.boundingSphere.radius;
    if (Array.isArray(o.material)) { const m = new THREE.Mesh(g, o.material); m.userData.partR = r; root.add(m); return; }
    const k = o.material.uuid + '#' + sig(g) + '#' + band(r);
    (groups.get(k) || groups.set(k, { material: o.material, geos: [], partR: 0 }).get(k)).geos.push(g);
    groups.get(k).partR = Math.max(groups.get(k).partR, r);
  });
  for (const { material, geos, partR } of groups.values()) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    const add = (g, m = material) => { const mesh = new THREE.Mesh(g, m); mesh.userData.partR = partR; root.add(mesh); };
    if (merged) add(merged);
    else geos.forEach(g => add(g));   // không gộp được: giữ rời
  }
  return { root, w: size.x, d: size.z, cx: c.x, cz: c.z };
}

/**
 * Đặt một bản của GLB đã chuẩn bị. placement: { x, y, yaw, scale } từ fitGlb (x, y mặt bằng mét; yaw rad).
 * Dùng chung geometry và vật liệu với bản gốc; mọi mesh mang userData.lot để chọn lô bằng chuột.
 */
export function placeGlb(prep, placement, lotKey) {
  const inner = prep.root.clone();
  inner.position.set(-prep.cx, 0, -prep.cz);
  const g = new THREE.Group();
  g.name = 'GLB ' + lotKey;
  g.add(inner);
  g.position.set(placement.x, GLB_LIFT, -placement.y);
  g.rotation.y = placement.yaw;
  g.scale.setScalar(placement.scale);
  g.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.userData.lot = lotKey; } });
  return g;
}
