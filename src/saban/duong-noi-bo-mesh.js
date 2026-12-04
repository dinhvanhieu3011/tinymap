// Đường nội bộ của lô CÓ khảo sát trên trang sa bàn — MỘT lưới phẳng gộp tên 'Đường nội bộ' (một lệnh vẽ). Hình học: duong-noi-bo.js
// (thuần, dùng chung với bước khớp mẫu GLB). Chỉ vẽ ở nền Sơ đồ: ở nền Vệ tinh ảnh thật đã có đường trong lô.
// Tính LƯỜI (lần đầu bật Sơ đồ) — ~5 s cho 11 lô Sông Khoai; trang mặc định Vệ tinh không tốn gì.
import * as THREE from 'three';
import { surveyedLotRoads } from './duong-noi-bo.js';
import { surveyedToLocal } from '../landuse.js';

export const NOI_BO_Y = 0.03;      // trên mảng xanh/sân khảo sát (0,012–0,024), dưới đường bộ dựng (≥ 0,035) và viền lô (0,22)
export const NOI_BO_COLOR = '#606264';

/** Tam giác hoá MultiPolygon (polygon-clipping) ở cao y → mảng toạ độ three.js (x, y, −yBắc). */
export function triangulateMp(mp, y, pos = []) {
  for (const poly of mp) {
    const rings = poly.map(r => r.slice(0, -1));
    if (!rings[0] || rings[0].length < 3) continue;
    const v2 = p => new THREE.Vector2(p[0], p[1]);
    let tris;
    try { tris = THREE.ShapeUtils.triangulateShape(rings[0].map(v2), rings.slice(1).map(r => r.map(v2))); } catch { continue; }
    const all = rings.flat();
    for (const t of tris) {
      let [a, b, c] = t.map(i => all[i]);
      if (!a || !b || !c) continue;
      if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0) [b, c] = [c, b];
      pos.push(a[0], y, -a[1], b[0], y, -b[1], c[0], y, -c[1]);
    }
  }
  return pos;
}

/**
 * Lưới đường nội bộ lô khảo sát. M = buildEngineModel(...); surveyed = GeoJSON features khảo sát.
 * → { mesh: THREE.Mesh | null, plans: [{ id, ma, plan }], ms }.
 */
export function buildSurveyedLotRoads({ M, canh, localLots, surveyed }) {
  const t0 = performance.now();
  const S = surveyed?.length ? surveyedToLocal(surveyed, M.proj) : { waters: [], greens: [] };
  const grounds = S.waters.concat(S.greens.filter(g => g.kind === 'pitch'));
  const plans = surveyedLotRoads({ localLots, lots: canh.lo || [], buildings: M.buildings, grounds, roads: (M.osm?.roads || []).filter(r => !r.connector) });
  const pos = [];
  for (const p of plans) triangulateMp(p.plan.road, NOI_BO_Y, pos);
  let mesh = null;
  if (pos.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ color: NOI_BO_COLOR, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    mesh = new THREE.Mesh(g, m);
    mesh.name = 'Đường nội bộ';
    mesh.receiveShadow = true;
    mesh.userData.lots = plans.map(p => ({ ma: p.ma, kieu: p.plan.kieu, rong_m: p.plan.rong_m, giam: !!p.plan.giam, lyDo: p.plan.lyDo || '' }));
  }
  return { mesh, plans, ms: Math.round(performance.now() - t0) };
}
