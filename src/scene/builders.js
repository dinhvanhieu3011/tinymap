// Dựng hình học 3D từ các lớp dữ liệu. Toạ độ cục bộ (x Đông, y Bắc) -> three.js (x, cao, -y).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Grid, bboxOf, distToSegment, orientedRect, pointInPolygon, rng, hashSeed } from '../geo.js';
import { DRIVABLE } from '../osm.js';

const col = new THREE.Color();
function pushColor(arr, hex, n = 1, mul = 1) {
  col.set(hex);
  for (let i = 0; i < n; i++) arr.push(col.r * mul, col.g * mul, col.b * mul);
}

export const PALETTE = {
  ground: '#e7dcc4', slabSide: '#5d4a3b', slabTop: '#cdbf9f',
  walls: ['#f4efe4', '#f3d9c4', '#f6c9c3', '#d9e4f2', '#e3d5ee', '#f7e6a8', '#cfe6d6', '#ffffff', '#e9cfa8', '#c8dde0', '#f2c48f', '#d6d0c4', '#bcd3ea', '#f0b8a0', '#f9f4d0', '#e8e2f7'],
  flatRoofs: ['#bdb6aa', '#97a1a8', '#c9764f', '#6f9470', '#aba59c', '#d4cdc0', '#6683a3', '#cfcac2', '#8fb3c9'],
  tileRoofs: ['#b8432f', '#c4563a', '#a53c2c', '#c76a3e'],
  towers: ['#6f93b8', '#7ea7ae', '#5f7f9f', '#a3b8c8', '#8aa3b8', '#4f6f8f'],
  worshipWall: '#e9d3a3', worshipRoof: '#a8452e',
  road: { motorway: '#3b3e46', trunk: '#3d4048', primary: '#40434b', secondary: '#43464e', tertiary: '#474a51', residential: '#4c4f55', default: '#4f5257', service: '#5a5c60', path: '#d9cdb1', footway: '#d6cab0', pedestrian: '#d8d0c0', deck: '#55585f', rail: '#5e5a56', planned: '#8d8f93' },
  water: '#4d92d4',
  green: { park: '#9fcf78', wood: '#6ea85a', pitch: '#7fc06a', cemetery: '#a6b98c', farm: '#c9cf8a', sand: '#eadcae', wetland: '#8fbf98', plaza: '#ddd4c2' },
  barrier: '#cbc2b0', pier: '#9b9a96',
  trees: ['#4f9a3f', '#5fae48', '#3f8a3a', '#6cba52', '#7fc257', '#3a7d3a', '#5a9e46'],
  blossom: ['#d9442e', '#9b6cc9', '#e7b733'],
};

// ===================== Nền đất (khối "đĩa" mô hình) =====================
export function buildGround(ring, depth = 14, topColor = null) {
  const pos = [], colr = [];
  const contour = ring.map(p => new THREE.Vector2(p[0], p[1]));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  for (const t of tris) {
    const [a, b, c] = t.map(i => ring[i]);
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const tri = cross > 0 ? [a, b, c] : [a, c, b];
    for (const p of tri) pos.push(p[0], 0, -p[1]);
    pushColor(colr, topColor || PALETTE.ground, 3);
  }
  // hông khối: hai lớp màu (đất + mép sáng)
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    const band = [[0, -0.8, PALETTE.slabTop], [-0.8, -depth, PALETTE.slabSide]];
    for (const [y0, y1, hex] of band) {
      // ring CCW: cạnh nhìn từ ngoài là a -> b
      pos.push(a[0], y1, -a[1], b[0], y1, -b[1], b[0], y0, -b[1]);
      pos.push(a[0], y1, -a[1], b[0], y0, -b[1], a[0], y0, -a[1]);
      pushColor(colr, hex, 6);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  g.computeVertexNormals();
  return g;
}

// ===================== Nhà =====================
export function buildBuildings(buildings) {
  const pos = [], colr = [], info = [], bidx = [];
  const near = { pos: [], colr: [], info: [], bidx: [] }; // chi tiết nhỏ, chỉ hiện khi nhìn gần
  const tanks = []; // bồn nước inox trên mái nhà phố

  buildings.forEach((b, index) => {
    const r = rng(b.seed);
    const seed01 = (b.seed % 1000) / 1000;
    const tall = b.height > 38;
    let wall = b.color || (b.worship ? PALETTE.worshipWall : tall ? pick(PALETTE.towers, r) : pick(PALETTE.walls, r));
    const factory = b.plain && b.levels === 1 && b.area > 300 && b.height >= 6;
    const kind = factory ? 3 : b.plain || b.height - b.minHeight < 3.6 ? 0 : tall && !b.color ? 2 : 1;
    const H = b.height, H0 = b.minHeight;

    // mái: dốc nếu OSM ghi, hoặc nhà nhỏ gần chữ nhật (khoảng 1/4 số nhà), còn lại mái bằng
    let roofShape = b.roofShape;
    const obb = b.rings.length === 1 ? orientedRect(b.rings[0]) : null;
    if (!roofShape && obb && obb.fill > 0.86 && !tall && b.area < 450 && b.area > 30 && r() < (b.levels <= 2 ? 0.55 : 0.18)) roofShape = r() < 0.6 ? 'hipped' : 'gabled';
    const sloped = (roofShape === 'hipped' || roofShape === 'gabled' || roofShape === 'pyramidal') && obb && obb.fill > 0.75;
    const saw = roofShape === 'sawtooth' && obb;
    const roofCol = b.roofColor || (b.worship ? PALETTE.worshipRoof : sloped ? pick(PALETTE.tileRoofs, r) : tall ? shade(wall, 0.82) : pick(PALETTE.flatRoofs, r));
    const D = detailer({ pos, colr, info, bidx }, index, seed01), N = detailer(near, index, seed01);

    // khối đế + thân tháp giật cấp (cao ốc gần chữ nhật)
    let tiers = [{ rings: b.rings, h0: H0, h1: H, kind }];
    if (tall && kind && b.rings.length === 1 && obb?.fill > 0.8 && b.area > 500 && H - H0 > 45) {
      const ph = H0 + 3.6 * (3 + Math.floor(r() * 3)), mid = H0 + (H - H0) * (0.62 + r() * 0.2);
      const sh = k => [b.rings[0].map(p => [b.c[0] + (p[0] - b.c[0]) * k, b.c[1] + (p[1] - b.c[1]) * k])];
      tiers = [{ rings: b.rings, h0: H0, h1: ph, kind: 1 }, { rings: sh(0.74), h0: ph, h1: mid, kind }, { rings: sh(0.62), h0: mid, h1: H, kind }];
    }

    // tường
    for (const t of tiers) for (const ring of t.rings) {
      let u = 0;
      for (let i = 0, n = ring.length; i < n; i++) {
        const a = ring[i], c = ring[(i + 1) % n];
        const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (len < 0.05) continue;
        const { h0, h1, kind: k } = t;
        pos.push(a[0], h0, -a[1], c[0], h0, -c[1], c[0], h1, -c[1], a[0], h0, -a[1], c[0], h1, -c[1], a[0], h1, -a[1]);
        info.push(u, h0, k, seed01, u + len, h0, k, seed01, u + len, h1, k, seed01, u, h0, k, seed01, u + len, h1, k, seed01, u, h1, k, seed01);
        pushColor(colr, wall, 6);
        for (let q = 0; q < 6; q++) bidx.push(index);
        u += len;
      }
    }

    if (sloped) {
      const rh = b.roofHeight || Math.min(Math.min(obb.lenU, obb.lenV) * (b.worship ? 0.45 : 0.32), 4.5);
      const i0 = info.length;
      addSlopedRoof(obb, H, rh, roofShape, roofCol, wall, pos, colr, info, bidx, index, seed01);
      // mái tôn xưởng: kind 4 + toạ độ (x, z) thế giới để shader vẽ sóng tôn, sườn ngang theo hướng nóc
      if (factory) {
        const [c0, c1] = obb.corners, A = [c1[0] - c0[0], c1[1] - c0[1]], la = Math.hypot(...A) || 1, ang = Math.atan2(A[1], A[0]) + (obb.lenU >= obb.lenV ? 0 : Math.PI / 2);
        for (let k = i0, vi = i0 / 4 * 3; k < info.length; k += 4, vi += 3) {
          const x = pos[vi], y = -pos[vi + 2];
          info[k] = x * Math.cos(ang) + y * Math.sin(ang); info[k + 1] = -x * Math.sin(ang) + y * Math.cos(ang); info[k + 2] = 4;
        }
      }
      // nhà xưởng mái dốc: mái lấy sáng + thông gió chạy dọc nóc
      if (factory && roofShape === 'gabled') {
        const [c0, c1, , c3] = obb.corners, A = [c1[0] - c0[0], c1[1] - c0[1]], B = [c3[0] - c0[0], c3[1] - c0[1]];
        const [lg, sh] = Math.hypot(...A) >= Math.hypot(...B) ? [A, B] : [B, A], L = Math.hypot(...lg);
        const mid = [c0[0] + (A[0] + B[0]) / 2, c0[1] + (A[1] + B[1]) / 2];
        D.box(mid, [lg[0] / L, lg[1] / L], L * 0.42, Math.min(1.6, Math.hypot(...sh) * 0.06), H + rh - 0.4, H + rh + 0.9, '#d4e2e8');
      }
    } else if (saw) {
      D.sawtooth(obb, H, b.roofHeight || 2.6, roofCol);
    } else {
      // mái bằng từng tầng khối + tường chắn mái
      const top = tiers[tiers.length - 1];
      for (const t of tiers) {
        flatRoof(t.rings, t.h1, roofCol, pos, colr, info, bidx, index, seed01);
        if (!b.plain && t.kind) D.parapet(t.rings[0], t.h1, tall ? 1.3 : 0.9, wall);
      }
      if (b.mark === 'cross') D.cross(b.c, obb, H, b.rings);
      else if (tall && kind) D.prism([top.rings[0].map(p => [b.c[0] + (p[0] - b.c[0]) * 0.4, b.c[1] + (p[1] - b.c[1]) * 0.4])], H, H + 4.5, shade(wall, 0.72));
      else if (!b.plain && kind) {
        // tum thang + cục nóng điều hoà
        if (b.levels >= 3 && b.area > 50 && obb) N.onRoof(obb, b.rings, r, 1, 1.6, 1.9, H, 2.8, shade(wall, 0.95));
        if (b.area > 40 && obb) N.onRoof(obb, b.rings, r, Math.min(5, Math.floor(b.area / 60 * r()) + 1), 0.45, 0.35, H, 0.7, '#e3e5e7');
      }
      // bồn nước inox trên mái nhà phố (chi tiết rất "Việt Nam")
      if (!tall && !b.plain && b.area > 25 && b.area < 400 && r() < 0.45) {
        tanks.push({ x: b.c[0], y: b.c[1], h: H, s: 0.8 + r() * 0.5, rot: r() * Math.PI });
      }
    }

    // nhà xưởng: mái che bốc dỡ hàng trên cạnh dài
    if (factory && b.rings.length === 1) {
      const e = frontEdge(b.rings[0], null, r);
      if (e) D.ledge(e, Math.min(5.4, H - 1), 0.25, 4.5, e.len * (0.35 + 0.3 * r()), roofCol);
    }
    // ban công từng tầng + mái hiên tầng trệt ở mặt tiền
    if (kind === 1 && !b.mark && !b.worship && b.area < 400 && H - H0 >= 6 && b.rings.length === 1) {
      const e = frontEdge(b.rings[0], obb, r);
      if (e) {
        const floors = Math.floor((H - H0) / 3.2);
        if (r() < 0.75) for (let f = 1; f < floors; f++) N.ledge(e, H0 + f * 3.2 - 0.15, 1.1, 1.0, Math.min(e.len * 0.7, 4.5), shade(wall, 0.93));
        if (floors <= 6 && r() < 0.7) N.ledge(e, H0 + 3.0, 0.12, 1.3, e.len * 0.9, pick(AWNINGS, r));
      }
    }
  });

  const mk = a => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(a.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(a.colr, 3));
    g.setAttribute('aInfo', new THREE.Float32BufferAttribute(a.info, 4));
    g.setAttribute('bIndex', new THREE.Float32BufferAttribute(a.bidx, 1));
    g.computeVertexNormals();
    return g;
  };
  return { geometry: mk({ pos, colr, info, bidx }), detail: near.pos.length ? mk(near) : null, tanks };
}

const AWNINGS = ['#c0392b', '#2e7d5b', '#1f5f99', '#d98c2b', '#7a7f87'];

function flatRoof(rings, H, hex, pos, colr, info, bidx, index, seed01) {
  const v2 = p => new THREE.Vector2(p[0], p[1]);
  const contour = rings[0].map(v2), holes = rings.slice(1).map(h => h.map(v2));
  const all = rings.flat();
  let tris;
  try { tris = THREE.ShapeUtils.triangulateShape(contour, holes); } catch { tris = []; }
  for (const t of tris) {
    let [a, c, d] = t.map(i => all[i]);
    if ((c[0] - a[0]) * (d[1] - a[1]) - (c[1] - a[1]) * (d[0] - a[0]) < 0) [c, d] = [d, c];
    pos.push(a[0], H, -a[1], c[0], H, -c[1], d[0], H, -d[1]);
    for (let k = 0; k < 3; k++) { info.push(0, H, 0, seed01); bidx.push(index); }
    pushColor(colr, hex, 3);
  }
}

/** Mặt tiền: cạnh ngắn với nhà phố dài hẹp, cạnh dài với nhà vuông vức. Trả { u, n (pháp tuyến ra ngoài), len, mid }. */
function frontEdge(ring, obb, r) {
  const E = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], c = ring[(i + 1) % ring.length], len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (len > 2.5) E.push({ a, c, len });
  }
  if (!E.length) return null;
  E.sort((p, q) => q.len - p.len);
  const narrow = obb && Math.max(obb.lenU, obb.lenV) / Math.min(obb.lenU, obb.lenV) > 1.5;
  const C = narrow ? E.filter(e => e.len < E[0].len * 0.75) : E;
  const e = (C.length ? C : E)[Math.floor(r() * Math.min(2, (C.length ? C : E).length))];
  const u = [(e.c[0] - e.a[0]) / e.len, (e.c[1] - e.a[1]) / e.len];
  return { u, n: [u[1], -u[0]], len: e.len, mid: [(e.a[0] + e.c[0]) / 2, (e.a[1] + e.c[1]) / 2] };
}

/** Vẽ chi tiết nhỏ (hộp, tường chắn mái, mái răng cưa…) vào mảng đỉnh chung của nhà; không có cửa sổ (kind 0). Điểm dạng [x, cao, y]. */
function detailer(acc, index, seed01) {
  const put = (pts, hex) => {
    for (const p of pts) { acc.pos.push(p[0], p[1], -p[2]); acc.info.push(0, p[1], 0, seed01); acc.bidx.push(index); }
    pushColor(acc.colr, hex, pts.length);
  };
  const wall = (a, c, h0, h1, hex) => put([[a[0], h0, a[1]], [c[0], h0, c[1]], [c[0], h1, c[1]], [a[0], h0, a[1]], [c[0], h1, c[1]], [a[0], h1, a[1]]], hex);
  const tri2 = (a, b, c, hex) => put([a, b, c, a, c, b], hex); // hai mặt
  const box = (c, u, hw, hd, h0, h1, hex, bottom = false) => {
    const v = [-u[1], u[0]];
    const P = (su, sv) => [c[0] + u[0] * hw * su + v[0] * hd * sv, c[1] + u[1] * hw * su + v[1] * hd * sv];
    const q = [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1)]; // CCW
    for (let i = 0; i < 4; i++) wall(q[i], q[(i + 1) % 4], h0, h1, hex);
    const at = (p, h) => [p[0], h, p[1]];
    put([at(q[0], h1), at(q[1], h1), at(q[2], h1), at(q[0], h1), at(q[2], h1), at(q[3], h1)], hex);
    if (bottom) put([at(q[0], h0), at(q[2], h0), at(q[1], h0), at(q[0], h0), at(q[3], h0), at(q[2], h0)], shade(hex, 0.7));
  };
  const axisU = obb => { const [c0, c1] = obb.corners, l = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]) || 1; return [(c1[0] - c0[0]) / l, (c1[1] - c0[1]) / l]; };
  return {
    box,
    prism(rings, h0, h1, hex) {
      const ring = rings[0];
      for (let i = 0; i < ring.length; i++) wall(ring[i], ring[(i + 1) % ring.length], h0, h1, hex);
      flatRoof(rings, h1, hex, acc.pos, acc.colr, acc.info, acc.bidx, index, seed01);
    },
    /** Tường chắn mái mỏng (hai mặt) quanh mép mái. */
    parapet(ring, H, h, hex) {
      for (let i = 0; i < ring.length; i++) { const a = ring[i], c = ring[(i + 1) % ring.length]; wall(a, c, H, H + h, hex); wall(c, a, H, H + h, shade(hex, 0.85)); }
    },
    /** n hộp đặt ngẫu nhiên trên mái (trong đa giác nhà). */
    onRoof(obb, rings, r, n, hw, hd, H, h, hex) {
      const [c0, c1, , c3] = obb.corners, u = axisU(obb);
      for (let k = 0; k < n; k++) {
        const s = 0.15 + 0.7 * r(), t = 0.15 + 0.7 * r();
        const p = [c0[0] + (c1[0] - c0[0]) * s + (c3[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * s + (c3[1] - c0[1]) * t];
        if (pointInPolygon(p[0], p[1], rings)) box(p, u, hw, hd, H, H + h, hex);
      }
    },
    /** Tấm nhô ra khỏi mặt tiền: ban công, mái hiên. */
    ledge(e, y, thick, depth, width, hex) {
      box([e.mid[0] + e.n[0] * depth / 2, e.mid[1] + e.n[1] * depth / 2], e.u, width / 2, depth / 2, y, y + thick, hex, true);
    },
    /** Chữ thập đỏ trên nền trắng (bệnh viện). */
    cross(c, obb, H) {
      const u = obb ? axisU(obb) : [1, 0], s = obb ? Math.min(4, Math.min(obb.lenU, obb.lenV) * 0.3) : 3;
      box(c, u, s, s, H, H + 0.06, '#f4f4f2');
      box(c, u, s * 0.75, s * 0.22, H, H + 0.12, '#d62d2d');
      box(c, u, s * 0.22, s * 0.75, H, H + 0.12, '#d62d2d');
    },
    /** Mái răng cưa nhà xưởng: mặt dốc lợp tôn + mặt đứng kính lấy sáng. */
    sawtooth(obb, H, rh, hex) {
      let [c0, c1, , c3] = obb.corners;
      if (Math.hypot(c1[0] - c0[0], c1[1] - c0[1]) < Math.hypot(c3[0] - c0[0], c3[1] - c0[1])) [c1, c3] = [c3, c1];
      const L = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]), n = Math.max(1, Math.round(L / 9));
      const V = [c3[0] - c0[0], c3[1] - c0[1]];
      const at = (k, side, h) => { const x = c0[0] + (c1[0] - c0[0]) * k / n + V[0] * side, y = c0[1] + (c1[1] - c0[1]) * k / n + V[1] * side; return [x, h, y]; };
      const end = shade(hex, 0.8);
      for (let i = 0; i < n; i++) {
        const p0 = at(i, 0, H), q0 = at(i, 1, H), p1 = at(i + 1, 0, H), q1 = at(i + 1, 1, H), P1 = at(i + 1, 0, H + rh), Q1 = at(i + 1, 1, H + rh);
        tri2(p0, q0, Q1, hex); tri2(p0, Q1, P1, hex);
        tri2(p1, q1, Q1, '#9fc3d6'); tri2(p1, Q1, P1, '#9fc3d6');
        tri2(p0, p1, P1, end); tri2(q0, q1, Q1, end);
      }
    },
  };
}

function addSlopedRoof(obb, H, rh, shape, roofCol, wallCol, pos, colr, info, bidx, index, seed01) {
  // góc OBB CCW; mở rộng mái hiên 0.35 m
  let [c0, c1, c2, c3] = obb.corners;
  const cx = (c0[0] + c2[0]) / 2, cy = (c0[1] + c2[1]) / 2;
  const grow = p => { const dx = p[0] - cx, dy = p[1] - cy, l = Math.hypot(dx, dy) || 1; return [p[0] + dx / l * 0.45, p[1] + dy / l * 0.45]; };
  [c0, c1, c2, c3] = [c0, c1, c2, c3].map(grow);
  // đảm bảo cạnh c0->c1 là cạnh dài
  if (Math.hypot(c1[0] - c0[0], c1[1] - c0[1]) < Math.hypot(c2[0] - c1[0], c2[1] - c1[1])) [c0, c1, c2, c3] = [c1, c2, c3, c0];
  const L = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]), S = Math.hypot(c2[0] - c1[0], c2[1] - c1[1]);
  const ux = (c1[0] - c0[0]) / L, uy = (c1[1] - c0[1]) / L;
  const m03 = [(c0[0] + c3[0]) / 2, (c0[1] + c3[1]) / 2], m12 = [(c1[0] + c2[0]) / 2, (c1[1] + c2[1]) / 2];
  let r0, r1;
  if (shape === 'pyramidal' || L - S < 0.5 && shape !== 'gabled') { r0 = r1 = [cx, cy]; }
  else if (shape === 'gabled') { r0 = m03; r1 = m12; }
  else { r0 = [m03[0] + ux * S / 2, m03[1] + uy * S / 2]; r1 = [m12[0] - ux * S / 2, m12[1] - uy * S / 2]; }
  const T = H + rh;
  const tri = (a, ah, b, bh, c, ch, hex, wallKind) => {
    pos.push(a[0], ah, -a[1], b[0], bh, -b[1], c[0], ch, -c[1]);
    pushColor(colr, hex, 3);
    for (let k = 0; k < 3; k++) { info.push(0, 0, wallKind, seed01); bidx.push(index); }
  };
  // mái hai bên dài
  tri(c0, H, c1, H, r1, T, roofCol, 0); tri(c0, H, r1, T, r0, T, roofCol, 0);
  tri(c2, H, c3, H, r0, T, roofCol, 0); tri(c2, H, r0, T, r1, T, roofCol, 0);
  // hai đầu: hông mái (hipped) hoặc đầu hồi (gabled, màu tường)
  const endCol = shape === 'gabled' ? wallCol : roofCol;
  tri(c1, H, c2, H, r1, T, endCol, 0);
  tri(c3, H, c0, H, r0, T, endCol, 0);
  // mặt dưới mái hiên
  tri(c0, H - 0.05, r0, H - 0.05, c1, H - 0.05, shade(roofCol, 0.5), 0);
  tri(c1, H - 0.05, r0, H - 0.05, c2, H - 0.05, shade(roofCol, 0.5), 0);
  tri(c2, H - 0.05, r0, H - 0.05, c3, H - 0.05, shade(roofCol, 0.5), 0);
  tri(c3, H - 0.05, r0, H - 0.05, c0, H - 0.05, shade(roofCol, 0.5), 0);
}

function pick(arr, r) { return arr[Math.floor(r() * arr.length) % arr.length]; }
function shade(hex, k) { col.set(hex).multiplyScalar(k); return '#' + col.getHexString(); }

export function buildTanks(tanks) {
  if (tanks.length > 2500) tanks = tanks.filter((_, i) => i % Math.ceil(tanks.length / 2500) === 0);
  const geo = new THREE.CylinderGeometry(0.55, 0.55, 1.6, 8);
  geo.rotateZ(Math.PI / 2);
  geo.translate(0, 0.95, 0);
  const mat = new THREE.MeshStandardMaterial({ color: 0xd9dde2, metalness: 0.7, roughness: 0.3 });
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, tanks.length));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  tanks.forEach((t, i) => {
    q.setFromAxisAngle(up, t.rot); s.setScalar(t.s); p.set(t.x, t.h, -t.y);
    mesh.setMatrixAt(i, m.compose(p, q, s));
  });
  mesh.count = tanks.length;
  mesh.castShadow = true;
  return mesh;
}

// ===================== Dải băng (đường, sông dạng đường, ray) =====================
/**
 * Tạo dải băng theo polyline. ys: cao độ từng điểm. Thêm đĩa tròn ở khớp gấp/đầu mút để giao lộ liền mạch.
 * Trả mảng position/aRoad/color/index để gộp.
 */
function ribbon(acc, pts, ys, hw, hex, flags, opts = {}) {
  const n = pts.length;
  if (n < 2) return;
  const base = acc.pos.length / 3;
  const cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const s0 = opts.s0 || 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let d1x = p[0] - a[0], d1y = p[1] - a[1], d2x = b[0] - p[0], d2y = b[1] - p[1];
    const l1 = Math.hypot(d1x, d1y) || 1, l2 = Math.hypot(d2x, d2y) || 1;
    d1x /= l1; d1y /= l1; d2x /= l2; d2y /= l2;
    if (i === 0) { d1x = d2x; d1y = d2y; }
    if (i === n - 1) { d2x = d1x; d2y = d1y; }
    // pháp tuyến bên trái
    const n1x = -d1y, n1y = d1x, n2x = -d2y, n2y = d2x;
    let mx = n1x + n2x, my = n1y + n2y;
    const ml = Math.hypot(mx, my) || 1; mx /= ml; my /= ml;
    let k = 1 / Math.max(0.35, mx * n1x + my * n1y);
    k = Math.min(k, 2.2);
    const off = opts.offset || 0;
    const y = ys[i] + (opts.dy || 0);
    for (const side of [1, -1]) {
      const w = side * hw + off;
      acc.pos.push(p[0] + mx * w * k, y, -(p[1] + my * w * k));
      acc.road.push(s0 + cum[i], side * hw, hw, flags);
      pushColor(acc.col, hex);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    const a = base + i * 2;
    // bên trái (side=1) là a, bên phải là a+1; mặt nhìn lên
    acc.idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
  }
  // đĩa nối
  if (opts.discs) {
    for (let i = 0; i < n; i++) {
      const isEnd = i === 0 || i === n - 1;
      if (isEnd && opts.noEndDisc && opts.noEndDisc[i === 0 ? 0 : 1]) continue; // đầu đã cắt lùi trước giao lộ
      if (!isEnd) {
        const a = pts[i - 1], p = pts[i], b = pts[i + 1];
        const ang = Math.abs(Math.atan2((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]), (p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1])));
        if (ang < 0.25) continue;
      }
      disc(acc, pts[i], ys[i] + (opts.dy || 0) - 0.004, hw, hex, flags | 1 | (isEnd ? 0 : 16), s0 + cum[i]);
    }
  }
  return cum[n - 1];
}

function disc(acc, p, y, r, hex, flags, s) {
  const seg = 14, base = acc.pos.length / 3;
  acc.pos.push(p[0], y, -p[1]); acc.road.push(s, 0, r, flags); pushColor(acc.col, hex);
  for (let j = 0; j <= seg; j++) {
    const t = (j / seg) * Math.PI * 2;
    acc.pos.push(p[0] + Math.cos(t) * r, y, -(p[1] + Math.sin(t) * r));
    acc.road.push(s, r, r, flags); pushColor(acc.col, hex);
  }
  for (let j = 0; j < seg; j++) acc.idx.push(base, base + 1 + j, base + 2 + j);
}

function newAcc() { return { pos: [], road: [], col: [], idx: [] }; }
function accGeometry(acc, upFacing = true) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  g.setAttribute('aRoad', new THREE.Float32BufferAttribute(acc.road, 4));
  g.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 3));
  g.setIndex(acc.idx);
  if (upFacing) fixUpFacing(g);
  g.computeVertexNormals();
  return g;
}

/** Đảo các tam giác đang quay xuống để mặt ngang luôn nhìn lên. */
function fixUpFacing(g) {
  const idx = g.index.array, p = g.attributes.position.array;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = p[b] - p[a], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vz = p[c + 2] - p[a + 2];
    const ny = uz * vx - ux * vz;
    if (ny < 0) { const tmp = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = tmp; }
  }
}

// ---------- Cao độ cầu: dốc lên/xuống ở đầu nối với đường mặt đất ----------
function elevationProfile(item, perLayer, nodeLayers) {
  const pts = item.pts, n = pts.length;
  const ys = new Array(n).fill(0);
  if (!item.layer || item.layer <= 0) return { ys, H: 0, cum: null };
  const H = item.deckH ?? item.layer * perLayer;
  const cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const L = cum[n - 1];
  const groundAt = node => {
    if (node == null) return true;
    const ls = nodeLayers.get(node);
    if (!ls) return true;
    // nối với đường cùng tầng (đoạn cầu kế tiếp) thì không dốc
    let ground = false, same = false;
    for (const [id, layer] of ls) { if (id === item.id) continue; if (layer >= item.layer) same = true; else ground = true; }
    return ground && !same;
  };
  const rs = groundAt(item.nodes[0]), re = groundAt(item.nodes[n - 1]);
  const R = Math.min(item.ramp ?? 90, L * 0.42);
  const sm =t => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
  for (let i = 0; i < n; i++) {
    let f = 1;
    if (rs) f = Math.min(f, sm(cum[i] / R));
    if (re) f = Math.min(f, sm((L - cum[i]) / R));
    ys[i] = H * f;
  }
  return { ys, H, cum };
}

/**
 * Đoạn đường mặt đất băng qua sông/suối/hồ -> tách thành cầu (suối: cầu thấp, sông: cầu cao),
 * dốc lên xuống nằm trên bờ để mặt cầu phẳng trên mặt nước.
 */
export function autoBridges(roads, waterAreas = [], waterLines = []) {
  const grid = new Grid(60);
  for (const w of waterAreas) if (!w.pool) { const bb = bboxOf(w.rings[0]); grid.insert({ area: w.rings, bb }, bb); }
  for (const l of waterLines) for (let i = 1; i < l.pts.length; i++) {
    const a = l.pts[i - 1], b = l.pts[i], hw = l.width / 2;
    const bb = [Math.min(a[0], b[0]) - hw, Math.min(a[1], b[1]) - hw, Math.max(a[0], b[0]) + hw, Math.max(a[1], b[1]) + hw];
    grid.insert({ a, b, hw, bb }, bb);
  }
  const wet = (x, y) => {
    for (const it of grid.query([x, y, x, y])) {
      if (x < it.bb[0] || x > it.bb[2] || y < it.bb[1] || y > it.bb[3]) continue;
      if (it.area ? pointInPolygon(x, y, it.area) : distToSegment(x, y, it.a[0], it.a[1], it.b[0], it.b[1]) < it.hw) return true;
    }
    return false;
  };
  const out = [];
  for (const r of roads) {
    // đoạn nối ẩn qua ngã giao (sa bàn) không tách cầu: giữ một đoạn, tầng 0; lòng đường sa bàn (noBridge) đã đo né nước —
    // chỗ chạm nước là nền đắp/cống, không phải cầu
    if (r.connector === true || r.noBridge === true || r.layer || r.pts.length < 2) { out.push(r); continue; }
    const cum = [0];
    for (let i = 1; i < r.pts.length; i++) cum.push(cum[i - 1] + Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][1] - r.pts[i - 1][1]));
    const L = cum[cum.length - 1];
    const at = s => { let i = 1; while (i < r.pts.length - 1 && cum[i] < s) i++; const t = (s - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1]); return [r.pts[i - 1][0] + (r.pts[i][0] - r.pts[i - 1][0]) * t, r.pts[i - 1][1] + (r.pts[i][1] - r.pts[i - 1][1]) * t]; };
    // đoạn ướt, lấy mẫu mỗi 2 m
    const wetRuns = [];
    let s0 = null;
    for (let s = 0; s <= L + 1.99; s += 2) { const ss = Math.min(s, L), p = at(ss), w = wet(p[0], p[1]); if (w && s0 == null) s0 = ss; if ((!w || ss >= L) && s0 != null) { wetRuns.push([s0, ss]); s0 = null; } }
    if (!wetRuns.length) { out.push(r); continue; }
    // nới ra hai bờ để chứa dốc cầu, gộp đoạn chồng nhau
    const runs = [];
    for (const [a, b] of wetRuns) {
      const span = b - a + 2, deckH = r.path ? 1.2 : span > 25 ? 6.5 : span > 8 ? 3.6 : 2.2;
      const ramp = Math.max(6, Math.min(40, deckH * 6));
      const A = Math.max(0, a - 1 - ramp), B = Math.min(L, b + 1 + ramp), last = runs[runs.length - 1];
      if (last && A <= last.b) { last.b = B; last.deckH = Math.max(last.deckH, deckH); last.ramp = Math.max(last.ramp, ramp); }
      else runs.push({ a: A, b: B, deckH, ramp });
    }
    const nodeAt = s => { for (let i = 0; i < cum.length; i++) if (Math.abs(cum[i] - s) < 0.01) return r.nodes[i]; return `${r.id}@${s.toFixed(2)}`; };
    const piece = (a, b, k, extra) => {
      if (b - a < 0.5) return;
      const pts = [at(a)], nodes = [nodeAt(a)];
      for (let i = 1; i < cum.length - 1; i++) if (cum[i] > a + 0.01 && cum[i] < b - 0.01) { pts.push(r.pts[i]); nodes.push(r.nodes[i]); }
      pts.push(at(b)); nodes.push(nodeAt(b));
      out.push({ ...r, ...extra, id: `${r.id}~${k}`, pts, nodes, trimStart: a === 0 ? r.trimStart : 0, trimEnd: b === L ? r.trimEnd : 0 });
    };
    let s = 0, k = 0;
    for (const run of runs) {
      piece(s, run.a, k++, {});
      piece(run.a, run.b, k++, { layer: 1, bridge: true, deckH: run.deckH, ramp: run.ramp });
      s = run.b;
    }
    piece(s, L, k, {});
  }
  return out;
}

/** Chia nhỏ đoạn dài để dốc cầu mượt. */
function densify(item, maxSeg = 8) {
  const pts = [], nodes = [];
  for (let i = 0; i < item.pts.length; i++) {
    if (i > 0) {
      const a = item.pts[i - 1], b = item.pts[i];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const k = Math.floor(L / maxSeg);
      for (let j = 1; j <= k; j++) { const t = j / (k + 1); pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); nodes.push(null); }
    }
    pts.push(item.pts[i]); nodes.push(item.nodes[i]);
  }
  return { ...item, pts, nodes };
}

const RANK = { motorway: 12, trunk: 11, primary: 10, secondary: 9, tertiary: 8, motorway_link: 7, trunk_link: 7, primary_link: 7, secondary_link: 6, tertiary_link: 6, residential: 5, unclassified: 5, living_street: 4, road: 4, busway: 4, service: 3, pedestrian: 2, footway: 1, path: 1, cycleway: 1, steps: 1, track: 1 };

function convexHull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

/** Cắt bớt `a` mét đầu và `b` mét cuối của polyline; trả null nếu không còn gì. */
function trimPolyline(pts, a, b) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const L = cum[cum.length - 1];
  if (L - a - b < 1) return null;
  const at = s => { let i = 1; while (i < pts.length - 1 && cum[i] < s) i++; const t = (s - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1]); return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]; };
  const out = [at(a)];
  for (let i = 1; i < pts.length - 1; i++) if (cum[i] > a && cum[i] < L - b) out.push(pts[i]);
  out.push(at(L - b));
  return out;
}

/** Vạch qua đường (vằn ngựa) ngay trước giao lộ: hình chữ nhật ngang đường ở đầu p0 theo hướng p0->p1. */
function crosswalk(acc, p0, p1, hw, y) {
  const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  if (L < 4) return;
  const ux = (p1[0] - p0[0]) / L, uy = (p1[1] - p0[1]) / L, nx = -uy, ny = ux;
  const sw = hw >= 7 ? 1.9 : hw >= 5.5 ? 1.2 : 0;
  const half = hw - sw, d0 = 0.8, d1 = 3.6;
  const base = acc.pos.length / 3;
  for (const [d, side] of [[d0, 1], [d0, -1], [d1, -1], [d1, 1]]) {
    acc.pos.push(p0[0] + ux * d + nx * half * side, y, -(p0[1] + uy * d + ny * half * side));
    acc.road.push(0, half * side, hw, 1 | 64);
    pushColor(acc.col, '#45484f');
  }
  acc.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/**
 * Mặt giao lộ theo một vòng đa giác (vòng ngoài, mở, CCW; vòng lỗ khóa có hai cạnh cầu trùng nhau).
 * Bỏ điểm trùng liên tiếp; tam giác hóa hỏng/không ra tam giác -> bỏ vòng này.
 */
function junctionPlate(acc, ring, y, hex) {
  if (!Array.isArray(ring)) return;
  const pts = [];
  for (const p of ring) {
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    const q = pts[pts.length - 1];
    if (q && Math.abs(q[0] - p[0]) < 1e-9 && Math.abs(q[1] - p[1]) < 1e-9) continue;
    pts.push(p);
  }
  while (pts.length > 1 && Math.abs(pts[0][0] - pts[pts.length - 1][0]) < 1e-9 && Math.abs(pts[0][1] - pts[pts.length - 1][1]) < 1e-9) pts.pop();
  if (pts.length < 3) return;
  let tris;
  try { tris = THREE.ShapeUtils.triangulateShape(pts.map(p => new THREE.Vector2(p[0], p[1])), []); } catch { return; }
  if (!tris || !tris.length) return;
  const base = acc.pos.length / 3;
  for (const p of pts) { acc.pos.push(p[0], y, -p[1]); acc.road.push(0, 0, 1, 1 | 16); pushColor(acc.col, hex); }
  for (const t of tris) acc.idx.push(base + t[0], base + t[1], base + t[2]);
}

export function buildRoads(roads, rails, areaRing, junctions = []) {
  // tầng của đường tại mỗi node -> để biết đầu cầu nối đất hay nối cầu
  const nodeLayers = new Map();
  for (const r of [...roads, ...rails]) {
    if (r.connector === true) continue; // đoạn nối ẩn không quyết định dốc cầu
    for (const nd of [r.nodes[0], r.nodes[r.nodes.length - 1]]) {
      if (nd == null) continue;
      if (!nodeLayers.has(nd)) nodeLayers.set(nd, []);
      nodeLayers.get(nd).push([r.id, r.layer || 0]);
    }
    for (let i = 1; i < r.nodes.length - 1; i++) {
      const nd = r.nodes[i];
      if (nd == null) continue;
      if (!nodeLayers.has(nd)) nodeLayers.set(nd, []);
      nodeLayers.get(nd).push([r.id, r.layer || 0]);
    }
  }

  const surf = newAcc(), glow = newAcc(), traffic = newAcc(), sides = [];
  const piers = [];
  const network = []; // cho xe chạy
  const trafficSpans = []; // đoạn chỉ số đỉnh của lớp giao thông theo từng đường
  const sorted = roads.slice().sort((a, b) => (RANK[a.kind] || 0) - (RANK[b.kind] || 0));
  const jEnds = new Map();
  // sa bàn: đầu lòng đường tại ngã giao mang mã riêng, đoạn nối (connector) dẫn mã đó tới ngã giao (`junction`, thiếu thì
  // mã nút cuối) → ghi đầu đường theo mã ngã giao (trang OSM không có connector: alias rỗng, mã giữ nguyên)
  const alias = new Map();
  for (const r of roads) if (r.connector === true && r.nodes && r.nodes.length >= 2 && r.nodes[0] != null) alias.set(r.nodes[0], r.junction ?? r.nodes[r.nodes.length - 1]);

  for (const r0 of sorted) {
    // đoạn nối ẩn (sa bàn): không vẽ gì, chỉ cho xe chạy qua — cao độ phẳng như mặt đường
    if (r0.connector === true) {
      if (r0.drivable) {
        const yc = (r0.path ? 0.035 : 0.05 + (RANK[r0.kind] || 3) * 0.0035) + 0.02;
        network.push({ ...r0, ys: r0.pts.map(() => yc) });
      }
      continue;
    }
    const r = r0.layer > 0 ? densify(r0) : r0;
    const built = r.built !== false; // undefined = đã xây (trang OSM)
    const { ys, H } = elevationProfile(r, 6.5, nodeLayers);
    const rank = RANK[r.kind] || 3;
    const baseY = r.path ? 0.035 : 0.05 + rank * 0.0035;
    const y = ys.map(v => v + baseY + (v > 0 ? 0.6 : 0));
    const hw = r.width / 2;
    const hex = !built ? PALETTE.road.planned : r.path ? (PALETTE.road[r.kind] || PALETTE.road.path) : (H > 0 ? PALETTE.road.deck : PALETTE.road[r.kind] || PALETTE.road.default);
    // chưa xây: cờ 1 = không vạch kẻ (spec sa bàn §6.4); trang OSM không có `built` → như cũ
    const flags = (r.path ? 4 : 0) | (built ? 0 : 1);
    // đường quy hoạch: cắt lùi trước giao lộ (mặt giao lộ vẽ riêng), thêm vạch qua đường (trừ đường chưa xây)
    const tS = r.trimStart || 0, tE = r.trimEnd || 0;
    let sp = r.pts, sy = y;
    if (tS || tE) {
      sp = trimPolyline(r.pts, tS, tE);
      sy = sp ? sp.map(() => y[0]) : null;
      if (built && sp && tS) crosswalk(surf, sp[0], sp[1], hw, y[0] + 0.012);
      if (built && sp && tE) crosswalk(surf, sp[sp.length - 1], sp[sp.length - 2], hw, y[0] + 0.012);
    }
    if (sp) ribbon(surf, sp, sy, hw, hex, flags, { discs: !r.path || hw > 1.2, noEndDisc: [tS > 0, tE > 0] });
    // ghi lại mép đầu đường đi vào giao lộ để dựng mặt giao lộ khít
    if (sp) {
      const note = (node0, p, q) => {
        if (node0 == null) return;
        const node = alias.get(node0) ?? node0;
        if (!jEnds.has(node)) jEnds.set(node, []);
        jEnds.get(node).push({ p, q, hw, hex, rank, built });
      };
      if (tS) note(r.nodes[0], sp[0], sp[1]);
      if (tE) note(r.nodes[r.nodes.length - 1], sp[sp.length - 1], sp[sp.length - 2]);
    }
    if (H > 0) bridgeSides(sides, r.pts, y, hw, piers, areaRing);
    // đường chưa xây: không quầng sáng, không lớp giao thông, không xe
    if (!built) continue;

    if (r.drivable && hw >= 2.4 && r.kind !== 'service') {
      if (sp) ribbon(glow, sp, sy.map(v => v + 0.03), hw + 7, '#ffffff', 0, {});
    }
    if (r.drivable && hw >= 2.4 && r.kind !== 'service') {
      const start = traffic.pos.length / 3;
      if (!sp) { /* đoạn nằm trọn trong giao lộ */ }
      else if (r.oneway) ribbon(traffic, sp, sy.map(v => v + 0.06), 0.9, '#3ad17a', 0, {});
      else {
        ribbon(traffic, sp, sy.map(v => v + 0.06), 0.75, '#3ad17a', 0, { offset: hw * 0.42 });
        ribbon(traffic, sp, sy.map(v => v + 0.06), 0.75, '#3ad17a', 0, { offset: -hw * 0.42 });
      }
      trafficSpans.push({ road: r0, start, end: traffic.pos.length / 3 });
    }
    if (r.drivable) {
      if (r.netTrim === true && (tS || tE)) {
        // sa bàn: xe chạy trên lòng đã cắt lùi, đầu mút mang mã nút của lòng (đoạn nối bắt đầu đúng chỗ cắt)
        if (sp) network.push({ ...r, pts: sp, ys: sy.map(v => v + 0.02), nodes: sp.map((_, i) => (i === 0 ? r.nodes[0] : i === sp.length - 1 ? r.nodes[r.nodes.length - 1] : null)), trimStart: 0, trimEnd: 0 });
      } else network.push({ ...r, ys: y.map(v => v + 0.02) });
    }
  }

  // mặt giao lộ: một đĩa nhựa phẳng, không vạch kẻ, phủ lên các đầu đường
  const seenJ = new Set(), jSignals = [];
  for (const j of junctions) {
    if (seenJ.has(j.id)) continue; seenJ.add(j.id);
    // sa bàn: vòng tách rời của cùng ngã giao gom về mã riêng (`hubs`) — đầu đường ở đó cũng là của ngã giao này
    const ends = (jEnds.get(j.id) || []).concat(...(Array.isArray(j.hubs) ? j.hubs.map(h => jEnds.get(h) || []) : []));
    const yJ = 0.05 + 12.5 * 0.0035;
    // mọi nhánh vào giao lộ đều chưa xây -> mặt nhạt, không quầng sáng
    const unbuilt = ends.length > 0 && ends.every(e => e.built === false);
    // đèn tín hiệu: chỉ đếm/đặt ở nhánh đã xây (trang OSM: built undefined = đã xây)
    const builtEnds = ends.filter(e => e.built !== false);
    const rings = j.rings && j.rings.length ? j.rings : j.ring ? [j.ring] : null;
    if (rings) {
      // sa bàn: mặt giao lộ là đa giác dựng sẵn (mỗi vòng một mặt), màu nhánh hạng cao nhất
      let hex = PALETTE.road.secondary, best = -1;
      for (const e of ends) if (e.built !== false && e.rank > best) { best = e.rank; hex = e.hex; }
      if (unbuilt) hex = PALETTE.road.planned;
      for (const ring of rings) junctionPlate(surf, ring, yJ, hex);
      if (builtEnds.length >= 3) for (const e of builtEnds) {
        if (e.hw < 5) continue;
        const L = Math.hypot(e.q[0] - e.p[0], e.q[1] - e.p[1]) || 1, u = [(e.q[0] - e.p[0]) / L, (e.q[1] - e.p[1]) / L];
        jSignals.push({ x: e.p[0] + u[1] * (e.hw + 1), y: e.p[1] - u[0] * (e.hw + 1), yaw: Math.atan2(u[1], u[0]) });
      }
    } else if (ends.length >= 2) {
      // đa giác bao các góc mép đường tại chỗ cắt lùi (+ tâm) -> mặt giao lộ khít với các đầu đường
      const pts = [[j.x, j.y]];
      let hex = ends[0].hex, best = -1;
      for (const e of ends) {
        const L = Math.hypot(e.q[0] - e.p[0], e.q[1] - e.p[1]) || 1;
        const nx = -(e.q[1] - e.p[1]) / L, ny = (e.q[0] - e.p[0]) / L;
        pts.push([e.p[0] + nx * e.hw, e.p[1] + ny * e.hw], [e.p[0] - nx * e.hw, e.p[1] - ny * e.hw]);
        // màu nhánh hạng cao nhất trong các nhánh đã xây (trang OSM: mọi nhánh built undefined = đã xây)
        if (e.rank > best && (e.built !== false || unbuilt)) { best = e.rank; hex = e.hex; }
      }
      const hull = convexHull(pts);
      const cx = hull.reduce((s, p) => s + p[0], 0) / hull.length, cy = hull.reduce((s, p) => s + p[1], 0) / hull.length;
      const base = surf.pos.length / 3;
      surf.pos.push(cx, yJ, -cy); surf.road.push(0, 0, 1, 1 | 16); pushColor(surf.col, hex);
      for (const p of hull) { surf.pos.push(p[0], yJ, -p[1]); surf.road.push(0, 0, 1, 1 | 16); pushColor(surf.col, hex); }
      for (let k = 0; k < hull.length; k++) surf.idx.push(base, base + 1 + k, base + 1 + ((k + 1) % hull.length));
      if (builtEnds.length >= 3) for (const e of builtEnds) {
        if (e.hw < 5) continue;
        const L = Math.hypot(e.q[0] - e.p[0], e.q[1] - e.p[1]) || 1, u = [(e.q[0] - e.p[0]) / L, (e.q[1] - e.p[1]) / L];
        jSignals.push({ x: e.p[0] + u[1] * (e.hw + 1), y: e.p[1] - u[0] * (e.hw + 1), yaw: Math.atan2(u[1], u[0]) });
      }
    } else disc(surf, [j.x, j.y], yJ, j.r, unbuilt ? PALETTE.road.planned : PALETTE.road.secondary, 1 | 16, 0);
    if (!unbuilt) disc(glow, [j.x, j.y], 0.05 + 12.5 * 0.0035 + 0.03, j.r + 7, '#ffffff', 0, 0);
  }

  // giao lộ đường OSM: vạch qua đường trên từng nhánh, đèn tín hiệu ở giao lộ đường lớn
  const signals = jSignals;
  const arms = new Map();
  for (const r of roads) {
    if (r.planned || r.connector === true || r.built === false || r.layer || r.path || !r.drivable || r.width < 5) continue;
    r.nodes.forEach((nd, i) => {
      if (nd == null) return;
      if (!arms.has(nd)) arms.set(nd, []);
      const p = r.pts[i];
      for (const j of [i - 1, i + 1]) if (j >= 0 && j < r.pts.length) arms.get(nd).push({ p, q: r.pts[j], hw: r.width / 2, rank: RANK[r.kind] || 3 });
    });
  }
  for (const list of arms.values()) {
    if (list.length < 3) continue;
    const off = Math.max(...list.map(a => a.hw)) + 1.2;
    const major = list.filter(a => a.rank >= 8).length >= 2;
    for (const a of list) {
      const L = Math.hypot(a.q[0] - a.p[0], a.q[1] - a.p[1]);
      if (L < off + 8) continue;
      const u = [(a.q[0] - a.p[0]) / L, (a.q[1] - a.p[1]) / L];
      const p0 = [a.p[0] + u[0] * off, a.p[1] + u[1] * off];
      crosswalk(surf, p0, [p0[0] + u[0] * 10, p0[1] + u[1] * 10], a.hw, 0.05 + a.rank * 0.0035 + 0.012);
      // đèn ở góc phải (giao thông bên phải), quay về phía xe tới
      if (major) signals.push({ x: p0[0] + u[1] * (a.hw + 1), y: p0[1] - u[0] * (a.hw + 1), yaw: Math.atan2(u[1], u[0]) });
    }
  }

  // đường sắt (metro trên cao)
  for (const rl0 of rails) {
    const rl = rl0.layer > 0 ? densify(rl0) : rl0;
    const { ys, H } = elevationProfile(rl, 9, nodeLayers);
    const y = ys.map(v => v + 0.07 + (v > 0 ? 1.0 : 0));
    ribbon(surf, rl.pts, y, rl.width / 2, H > 0 ? PALETTE.road.deck : PALETTE.road.rail, 2, { discs: false });
    if (H > 0) bridgeSides(sides, rl.pts, y, rl.width / 2, piers, areaRing, 1.4);
  }

  const out = {
    surface: accGeometry(surf),
    glow: glow.pos.length ? accGeometry(glow) : null,
    traffic: traffic.pos.length ? accGeometry(traffic) : null,
    sides: sides.length ? mergeGeometries(sides) : null,
    piers, network, trafficSpans, signals,
  };
  return out;
}

/** Cột đèn giao thông: trụ + cần vươn ra lòng đường + hộp đèn 3 màu. */
export function buildSignals(signals) {
  const parts = [
    [new THREE.CylinderGeometry(0.12, 0.14, 5.6, 6).translate(0, 2.8, 0), '#3c4046'],
    [new THREE.BoxGeometry(0.16, 0.16, 3.2).translate(0, 5.4, -1.6), '#3c4046'],
    [new THREE.BoxGeometry(0.42, 1.1, 0.36).translate(0, 4.75, -2.9), '#1d1f23'],
    [new THREE.SphereGeometry(0.13, 8, 6).translate(0, 5.08, -2.9 + 0.2), '#ff3b30'],
    [new THREE.SphereGeometry(0.13, 8, 6).translate(0, 4.75, -2.9 + 0.2), '#ffcc00'],
    [new THREE.SphereGeometry(0.13, 8, 6).translate(0, 4.42, -2.9 + 0.2), '#34c759'],
  ];
  const g = new THREE.Group();
  g.name = 'Đèn giao thông';
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
  for (const [geo, hex] of parts) {
    const lit = hex !== '#3c4046' && hex !== '#1d1f23';
    const sigMat = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.6, emissive: lit ? hex : 0x000000, emissiveIntensity: lit ? 0.6 : 0 });
    sigMat.name = 'tin-hieu';
    const mesh = new THREE.InstancedMesh(geo, sigMat, signals.length);
    // hộp đèn hướng +z cục bộ về phía xe tới: cần vươn theo -z (ra lòng đường, bên trái trụ)
    signals.forEach((s, i) => { q.setFromAxisAngle(up, s.yaw - Math.PI / 2); mesh.setMatrixAt(i, m.compose(p.set(s.x, 0, -s.y), q, one)); });
    mesh.castShadow = !lit;
    g.add(mesh);
  }
  return g;
}

/** Hông + mặt dưới cầu, và trụ cầu mỗi ~30 m. */
function bridgeSides(list, pts, ys, hw, piers, areaRing, thick = 1.1) {
  const pos = [], colr = [], road = [];
  const n = pts.length;
  const cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  for (let i = 0; i < n - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
    const nx = -dy / L * hw, ny = dx / L * hw;
    const ya = ys[i], yb = ys[i + 1];
    if (ya < 0.9 && yb < 0.9) continue;
    const quads = [
      // bên trái (nhìn ra ngoài), bên phải, mặt dưới
      [[a[0] + nx, a[1] + ny, ya + 0.5], [a[0] + nx, a[1] + ny, ya - thick], [b[0] + nx, b[1] + ny, yb - thick], [b[0] + nx, b[1] + ny, yb + 0.5]],
      [[b[0] - nx, b[1] - ny, yb + 0.5], [b[0] - nx, b[1] - ny, yb - thick], [a[0] - nx, a[1] - ny, ya - thick], [a[0] - nx, a[1] - ny, ya + 0.5]],
      [[a[0] + nx, a[1] + ny, ya - thick], [a[0] - nx, a[1] - ny, ya - thick], [b[0] - nx, b[1] - ny, yb - thick], [b[0] + nx, b[1] + ny, yb - thick]],
    ];
    for (const q of quads) {
      for (const k of [0, 1, 2, 0, 2, 3]) { pos.push(q[k][0], q[k][2], -q[k][1]); road.push(0, 0, 1, 8); }
      pushColor(colr, '#8d8c88', 6);
    }
  }
  // trụ
  for (let s = 15; s < cum[n - 1] - 5; s += 30) {
    let i = 1; while (i < n - 1 && cum[i] < s) i++;
    const t = (s - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1]);
    const x = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, y = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t;
    const h = ys[i - 1] + (ys[i] - ys[i - 1]) * t - thick;
    if (h > 2.2 && pointInPolygon(x, y, [areaRing])) piers.push({ x, y, h, r: Math.min(1.1, hw * 0.25) });
  }
  if (!pos.length) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aRoad', new THREE.Float32BufferAttribute(road, 4));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  g.computeVertexNormals();
  list.push(g);
}

export function buildPiers(piers) {
  const geo = new THREE.CylinderGeometry(1, 1, 1, 10);
  geo.translate(0, 0.5, 0);
  const pierMat = new THREE.MeshStandardMaterial({ color: PALETTE.pier, roughness: 0.85 });
  pierMat.name = 'tru-cau';
  const mesh = new THREE.InstancedMesh(geo, pierMat, Math.max(1, piers.length));
  const m = new THREE.Matrix4();
  piers.forEach((p, i) => { m.makeScale(p.r, p.h, p.r); m.setPosition(p.x, 0, -p.y); mesh.setMatrixAt(i, m); });
  mesh.count = piers.length;
  mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}

/** Cập nhật màu lớp giao thông theo mức ùn của từng đường. */
export function paintTraffic(geometry, spans, levelOf) {
  const c = geometry.attributes.color;
  const green = new THREE.Color('#33d17a'), orange = new THREE.Color('#ffae2b'), red = new THREE.Color('#ff4b3e');
  let jammed = 0;
  for (const sp of spans) {
    const lv = levelOf(sp.road); // 0..1
    const cc = lv < 0.45 ? green : lv < 0.75 ? orange : red;
    if (lv >= 0.45) jammed++;
    for (let i = sp.start; i < sp.end; i++) c.setXYZ(i, cc.r, cc.g, cc.b);
  }
  c.needsUpdate = true;
  return jammed;
}

// ===================== Nước =====================
export function buildWater(waterAreas, waterLines) {
  const geos = [];
  for (const w of waterAreas) {
    const g = polygonGeometry(w.rings, w.pool ? 0.15 : 0.03);
    if (g) geos.push(g);
  }
  const acc = newAcc();
  for (const l of waterLines) ribbon(acc, l.pts, l.pts.map(() => 0.032), l.width / 2, PALETTE.water, 0, { discs: true });
  if (acc.pos.length) {
    const g = accGeometry(acc);
    g.deleteAttribute('aRoad'); g.deleteAttribute('color');
    geos.push(g);
  }
  if (!geos.length) return null;
  const merged = mergeGeometries(geos.map(g => { const k = g.index ? g.toNonIndexed() : g; for (const n of Object.keys(k.attributes)) if (n !== 'position' && n !== 'normal') k.deleteAttribute(n); return k; }));
  return merged;
}

function polygonGeometry(rings, y, hex) {
  const v2 = p => new THREE.Vector2(p[0], p[1]);
  let tris;
  try { tris = THREE.ShapeUtils.triangulateShape(rings[0].map(v2), rings.slice(1).map(r => r.map(v2))); } catch { return null; }
  if (!tris.length) return null;
  const all = rings.flat();
  const pos = [], colr = [];
  for (const t of tris) {
    let [a, b, c] = t.map(i => all[i]);
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0) [b, c] = [c, b];
    pos.push(a[0], y, -a[1], b[0], y, -b[1], c[0], y, -c[1]);
    if (hex) pushColor(colr, hex, 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (hex) g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  g.computeVertexNormals();
  return g;
}

// ===================== Mảng xanh =====================
export function buildGreens(greens) {
  const geos = [];
  const order = { paved: 0, farm: 0, sand: 0, wetland: 1, cemetery: 1, lawn: 1, park: 2, pad: 2, wood: 3, plaza: 3, pitch: 4 };
  for (const gr of greens.slice().sort((a, b) => (order[a.kind] || 0) - (order[b.kind] || 0))) {
    const g = polygonGeometry(gr.rings, 0.012 + (order[gr.kind] || 0) * 0.003, gr.color || PALETTE.green[gr.kind] || PALETTE.green.park);
    if (g) geos.push(g);
  }
  return geos.length ? mergeGeometries(geos) : null;
}

// ===================== Tường rào =====================
export function buildBarriers(barriers, areaRing) {
  const pos = [];
  const poly = [areaRing];
  for (const b of barriers) {
    const h = Math.min(b.height, 4), t = b.kind === 'fence' ? 0.08 : 0.22;
    for (let i = 1; i < b.pts.length; i++) {
      const a = b.pts[i - 1], c = b.pts[i];
      if (!pointInPolygon((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, poly)) continue;
      const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (L < 0.1) continue;
      const nx = -(c[1] - a[1]) / L * t, ny = (c[0] - a[0]) / L * t;
      const A = [a[0] + nx, a[1] + ny], B = [c[0] + nx, c[1] + ny], C = [c[0] - nx, c[1] - ny], D = [a[0] - nx, a[1] - ny];
      const quad = (p, q, hp, hq) => pos.push(p[0], hp, -p[1], q[0], hp, -q[1], q[0], hq, -q[1], p[0], hp, -p[1], q[0], hq, -q[1], p[0], hq, -p[1]);
      quad(D, C, 0, h); quad(B, A, 0, h);
      // nắp
      pos.push(A[0], h, -A[1], D[0], h, -D[1], C[0], h, -C[1], A[0], h, -A[1], C[0], h, -C[1], B[0], h, -B[1]);
    }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// ===================== Cây =====================
/** density 0..1: độ dày cây (vỉa hè, ven sông, công viên, sân trong khu). */
export function placeTrees({ osm, buildings, areaRing, seed, density = 0.7, yardOk = null, max = 24000 }) {
  const jGrid = new Grid(40);
  for (const j of osm.junctions || []) jGrid.insert(j, [j.x - j.r, j.y - j.r, j.x + j.r, j.y + j.r]);
  const r = rng(seed);
  const poly = [areaRing];
  const bGrid = new Grid(30);
  buildings.forEach((b, i) => bGrid.insert(i, b.bbox));
  const roadGrid = new Grid(30);
  for (const rd of osm.roads) {
    if (rd.layer > 0) continue;
    const hw = rd.width / 2;
    for (let i = 1; i < rd.pts.length; i++) {
      const a = rd.pts[i - 1], b = rd.pts[i];
      roadGrid.insert({ a, b, hw }, [Math.min(a[0], b[0]) - hw, Math.min(a[1], b[1]) - hw, Math.max(a[0], b[0]) + hw, Math.max(a[1], b[1]) + hw]);
    }
  }
  for (const rl of osm.rails) {
    const hw = rl.width / 2 + 1;
    for (let i = 1; i < rl.pts.length; i++) {
      const a = rl.pts[i - 1], b = rl.pts[i];
      roadGrid.insert({ a, b, hw }, [Math.min(a[0], b[0]) - hw, Math.min(a[1], b[1]) - hw, Math.max(a[0], b[0]) + hw, Math.max(a[1], b[1]) + hw]);
    }
  }
  const waterGrid = new Grid(50);
  for (const w of osm.waterAreas) waterGrid.insert({ poly: w.rings }, bboxOf(w.rings[0]));
  for (const l of osm.waterLines) for (let i = 1; i < l.pts.length; i++) {
    const a = l.pts[i - 1], b = l.pts[i], hw = l.width / 2;
    waterGrid.insert({ seg: { a, b, hw } }, [Math.min(a[0], b[0]) - hw, Math.min(a[1], b[1]) - hw, Math.max(a[0], b[0]) + hw, Math.max(a[1], b[1]) + hw]);
  }
  const pitchGrid = new Grid(50);
  for (const g of osm.greens) if (g.kind === 'pitch') pitchGrid.insert(g.rings, bboxOf(g.rings[0]));
  const occ = new Grid(6); // tránh cây chồng nhau
  const trees = [];
  const MAX = max;
  const ok = (x, y, sidewalk = false, gap = 3.0) => {
    if (!pointInPolygon(x, y, poly)) return false;
    const bb = [x - 1.2, y - 1.2, x + 1.2, y + 1.2];
    for (const i of bGrid.query(bb)) {
      const b = buildings[i];
      if (pointInPolygon(x, y, b.rings)) return false;
      const ring = b.rings[0];
      for (let k = 0; k < ring.length; k++) {
        const p = ring[k], q = ring[(k + 1) % ring.length];
        if (distToSegment(x, y, p[0], p[1], q[0], q[1]) < (sidewalk ? 0.9 : 1.2)) return false;
      }
    }
    for (const s of roadGrid.query(bb)) {
      const d = distToSegment(x, y, s.a[0], s.a[1], s.b[0], s.b[1]);
      if (d < s.hw - (sidewalk && s.hw >= 2.75 ? 1.5 : -0.4)) return false;
    }
    for (const w of waterGrid.query(bb)) {
      if (w.poly ? pointInPolygon(x, y, w.poly) : distToSegment(x, y, w.seg.a[0], w.seg.a[1], w.seg.b[0], w.seg.b[1]) < w.seg.hw + 0.8) return false;
    }
    for (const g of pitchGrid.query(bb)) if (pointInPolygon(x, y, g)) return false;
    for (const j of jGrid.query(bb)) if (Math.hypot(x - j.x, y - j.y) < j.r + 1.2) return false;
    for (const t of occ.query([x - gap, y - gap, x + gap, y + gap])) if (Math.hypot(t.x - x, t.y - y) < gap) return false;
    return true;
  };
  const add = (x, y, s, kind) => { const t = { x, y, s, kind }; trees.push(t); occ.insert(t, [x, y, x, y]); };
  const D = Math.max(0, Math.min(1, density));
  if (D <= 0.01) return osm.trees.filter(t => ok(t.x, t.y)).map(t => ({ x: t.x, y: t.y, s: 1, kind: 'osm' }));

  for (const t of osm.trees) if (ok(t.x, t.y)) add(t.x, t.y, t.h ? Math.min(2, t.h / 8) : 0.9 + r() * 0.5, 'osm');

  // cây vỉa hè dọc đường (đường to: trên vỉa hè; đường nhỏ: sát mép)
  const pStreet = 0.25 + 0.7 * D;
  for (const rd of osm.roads) {
    if (rd.layer > 0 || rd.width < 3.4 || rd.kind === 'motorway' || rd.path && rd.kind !== 'pedestrian') continue;
    const hw = rd.width / 2;
    const off = hw >= 2.75 ? hw - 0.75 : hw + 0.9;
    const spacing = (rd.drivable && hw >= 2.75 ? 7 : 10) + (1 - D) * 6;
    for (let i = 1; i < rd.pts.length && trees.length < MAX; i++) {
      const a = rd.pts[i - 1], b = rd.pts[i];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 3) continue;
      const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
      for (let s = 3 + r() * 4; s < L - 3; s += spacing + r() * 3) {
        for (const side of [1, -1]) {
          if (r() > pStreet) continue;
          const x = a[0] + (b[0] - a[0]) * s / L + nx * off * side, y = a[1] + (b[1] - a[1]) * s / L + ny * off * side;
          if (ok(x, y, true, 3.2)) add(x, y, (hw >= 4 ? 0.95 : 0.75) + r() * 0.4, 'street');
        }
      }
    }
  }
  // dọc bờ sông/kênh/hồ
  const pShore = 0.45 + 0.5 * D;
  const shore = (pts, off, closed) => {
    const n = pts.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1) continue;
      const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
      for (let s = r() * 6; s < L; s += 5.5 + r() * 4) {
        for (const side of closed ? [-1] : [1, -1]) {
          if (r() > pShore) continue;
          for (const extra of [0, 3.2]) {
            const x = a[0] + (b[0] - a[0]) * s / L + nx * (off + extra) * side, y = a[1] + (b[1] - a[1]) * s / L + ny * (off + extra) * side;
            if (ok(x, y)) add(x, y, 0.85 + r() * 0.6, 'shore');
          }
        }
      }
    }
  };
  for (const l of osm.waterLines) shore(l.pts, l.width / 2 + 2.2, false);
  for (const w of osm.waterAreas) if (!w.pool) shore(w.rings[0], 2.6, true);

  // trong công viên, rừng
  for (const g of osm.greens) {
    const base = { park: 0.6, wood: 0.95, cemetery: 0.3, plaza: 0.15, wetland: 0.2, farm: 0.04 }[g.kind] ?? 0;
    const dens = Math.min(1, base * (0.45 + 0.8 * D));
    if (!dens) continue;
    const [x0, y0, x1, y1] = bboxOf(g.rings[0]);
    const step = g.kind === 'wood' ? 5 : 6.5;
    let count = 0;
    for (let x = x0; x < x1; x += step) for (let y = y0; y < y1; y += step) {
      if (r() > dens || count > 6000 * Math.max(1, MAX / 24000) || trees.length >= MAX) continue;
      const px = x + r() * step, py = y + r() * step;
      if (pointInPolygon(px, py, g.rings) && ok(px, py, false, 3.4)) { add(px, py, 0.8 + r() * 0.8, g.kind); count++; }
    }
  }

  // cây trong sân, khoảng trống giữa các nhà
  const pYard = 0.5 * D;
  if (pYard > 0) {
    const [x0, y0, x1, y1] = bboxOf(areaRing);
    const step = 7;
    for (let x = x0; x < x1 && trees.length < MAX; x += step) for (let y = y0; y < y1; y += step) {
      if (r() > pYard) continue;
      const px = x + r() * step, py = y + r() * step;
      if (yardOk && !yardOk(px, py)) continue;
      if (ok(px, py, false, 3.6)) add(px, py, 0.7 + r() * 0.6, 'yard');
    }
  }
  return trees;
}

/** Ba dáng tán: tròn, hai tầng, cao thon. */
export function buildTrees(trees, seed, lite = trees.length > 30000) {
  const r = rng(seed ^ 0x9e3779b9);
  const big = lite; // khu lớn: tán ít đa giác, thân cây đơn giản, không đổ bóng thân
  const round = new THREE.IcosahedronGeometry(2.4, big ? 0 : 1);
  round.translate(0, 4.7, 0);
  const c1 = new THREE.IcosahedronGeometry(2.3, 0); c1.translate(0, 4.6, 0);
  const c2 = new THREE.IcosahedronGeometry(1.6, 0); c2.translate(0.9, 5.9, 0.4);
  const double = big ? c1 : mergeGeometries([c1, c2]);
  const tall = new THREE.IcosahedronGeometry(1.7, 0); tall.scale(1, 2.0, 1); tall.translate(0, 6.2, 0);
  const shapes = [round, double, tall];
  const trunk = big ? new THREE.CylinderGeometry(0.18, 0.24, 3, 3, 1, true) : new THREE.CylinderGeometry(0.16, 0.24, 3, 5);
  trunk.translate(0, 1.5, 0);

  const groups = shapes.map(() => []), rnd = new Map();
  for (const t of trees) {
    const v = Array.from({ length: 9 }, () => r());
    const k = t.kind === 'street' ? (v[0] < 0.6 ? 0 : 1) : t.kind === 'wood' ? (v[0] < 0.45 ? 2 : v[1] < 0.5 ? 0 : 1) : Math.floor(v[0] * 3);
    groups[k].push(t); rnd.set(t, v);
  }
  const crownMat = new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true });
  crownMat.name = 'cay';
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4a33, roughness: 0.9 });
  trunkMat.name = 'cay';
  const trunkMesh = new THREE.InstancedMesh(trunk, trunkMat, Math.max(1, trees.length));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const c = new THREE.Color();
  const meshes = [];
  let ti = 0;
  groups.forEach((list, k) => {
    const mesh = new THREE.InstancedMesh(shapes[k], crownMat, Math.max(1, list.length));
    list.forEach((t, i) => {
      const v = rnd.get(t);
      q.setFromAxisAngle(up, v[2] * Math.PI * 2);
      const sc = t.s;
      s.set(sc * (0.9 + v[3] * 0.2), sc * (0.85 + v[4] * 0.35), sc * (0.9 + v[5] * 0.2));
      p.set(t.x, 0, -t.y);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m); trunkMesh.setMatrixAt(ti++, m);
      const blossom = (t.kind === 'street' || t.kind === 'shore') && v[6] < 0.06;
      c.set(blossom ? PALETTE.blossom[Math.floor(v[7] * PALETTE.blossom.length)] : PALETTE.trees[Math.floor(v[7] * PALETTE.trees.length)]);
      c.offsetHSL(0, 0, (v[8] - 0.5) * 0.06);
      mesh.setColorAt(i, c);
    });
    mesh.count = list.length;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = true; mesh.receiveShadow = true;
    meshes.push(mesh);
  });
  trunkMesh.count = trees.length;
  trunkMesh.castShadow = !big;
  return [...meshes, trunkMesh];
}

// ===================== Cột đèn đường =====================
/** Cột đèn dọc đường (cả trên cầu) và lối đi bộ. network: đường xe chạy có cao độ ys. */
export function placeLamps({ network, paths, areaRing, seed, max = 4000 }) {
  const r = rng(seed ^ 0x2545f491);
  const poly = [areaRing];
  const lamps = [];
  const put = (rd, ys, spacing, both, tall) => {
    const hw = rd.width / 2;
    const off = hw >= 2.75 ? hw - 0.45 : hw + 0.35;
    let cum = 0, sideFlip = 1, next = r() * spacing;
    let total = 0; for (let i = 1; i < rd.pts.length; i++) total += Math.hypot(rd.pts[i][0] - rd.pts[i - 1][0], rd.pts[i][1] - rd.pts[i - 1][1]);
    const t0 = (rd.trimStart || 0) + 3, t1 = total - (rd.trimEnd || 0) - 3;
    for (let i = 1; i < rd.pts.length; i++) {
      const a = rd.pts[i - 1], b = rd.pts[i];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 0.01) continue;
      const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
      while (next <= cum + L) {
        const t = (next - cum) / L;
        const bx = a[0] + (b[0] - a[0]) * t, by = a[1] + (b[1] - a[1]) * t;
        const base = ys ? ys[i - 1] + (ys[i] - ys[i - 1]) * t : 0.05;
        const sides = next < t0 || next > t1 ? [] : both ? [1, -1] : [sideFlip];
        for (const side of sides) {
          const x = bx + nx * off * side, y = by + ny * off * side;
          if (!pointInPolygon(x, y, poly)) continue;
          lamps.push({ x, y, base, yaw: Math.atan2(-ny * side, -nx * side), tall, reach: Math.min(1.6, hw * 0.45 + 0.4) });
        }
        sideFlip = -sideFlip;
        next += spacing * (both ? 1 : 1) * (0.92 + r() * 0.16);
      }
      cum += L;
    }
  };
  for (const rd of network) {
    const hw = rd.width / 2;
    if (hw < 1.7) continue;
    if (hw >= 5) put(rd, rd.ys, 27, true, true);
    else if (hw >= 2.75) put(rd, rd.ys, 30, false, true);
    else put(rd, rd.ys, 36, false, true);
  }
  for (const rd of paths) if (rd.width >= 1.5) put(rd, null, 26, false, false);
  return lamps.slice(0, max);
}

function lampGeometry(H, reach) {
  const parts = [];
  const mk = (geo, x, y, z, hex, lamp) => {
    geo.translate(x, y, z);
    const n = geo.attributes.position.count;
    const cc = new THREE.Color(hex);
    geo.setAttribute('color', new THREE.Float32BufferAttribute(new Array(n).fill(0).flatMap(() => [cc.r, cc.g, cc.b]), 3));
    geo.setAttribute('aLamp', new THREE.Float32BufferAttribute(new Array(n).fill(lamp), 1));
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'color', 'aLamp'].includes(k)) geo.deleteAttribute(k);
    parts.push(geo.index ? geo.toNonIndexed() : geo);
  };
  mk(new THREE.CylinderGeometry(0.07, 0.11, H, 6), 0, H / 2, 0, '#5d636b', 0);
  mk(new THREE.BoxGeometry(reach, 0.08, 0.08), reach / 2, H - 0.05, 0, '#5d636b', 0);
  mk(new THREE.BoxGeometry(0.62, 0.16, 0.3), reach, H - 0.16, 0, '#e8e2d0', 1);
  return mergeGeometries(parts);
}

export function buildLamps(lamps, lampMat, poolMat) {
  const group = new THREE.Group();
  if (!lamps.length) return group;
  const tall = lamps.filter(l => l.tall), short = lamps.filter(l => !l.tall);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
  for (const [list, H, R] of [[tall, 7.5, 10], [short, 3.8, 5.5]]) {
    if (!list.length) continue;
    const reach = list === tall ? 1.4 : 0.5;
    const posts = new THREE.InstancedMesh(lampGeometry(H, reach), lampMat, list.length);
    const pool = new THREE.PlaneGeometry(1, 1);
    pool.rotateX(-Math.PI / 2);
    pool.setAttribute('aQuad', pool.attributes.uv.clone());
    const pools = new THREE.InstancedMesh(pool, poolMat, list.length);
    const s = new THREE.Vector3(R * 2, 1, R * 2);
    list.forEach((l, i) => {
      q.setFromAxisAngle(up, l.yaw);
      p.set(l.x, l.base, -l.y);
      posts.setMatrixAt(i, m.compose(p, q, one));
      const hx = l.x + Math.cos(l.yaw) * reach, hy = l.y + Math.sin(l.yaw) * reach;
      p.set(hx, l.base + 0.14, -hy);
      pools.setMatrixAt(i, m.compose(p, q, s));
    });
    posts.castShadow = true;
    pools.renderOrder = 2; pools.frustumCulled = false;
    posts.name = 'Cột đèn';
    pools.name = '_lampPool';
    group.add(posts, pools);
  }
  return group;
}

// ===================== Pin mặt trời, xe đỗ (từ bản đồ quy hoạch) =====================
export function buildSolar(list) {
  const panel = new THREE.BoxGeometry(1, 0.08, 1);
  panel.rotateX(0.32); // nghiêng ~18°, mặt hướng Nam
  panel.translate(0, 1.3, 0);
  const panelMat = new THREE.MeshStandardMaterial({ color: 0x1f3557, metalness: 0.55, roughness: 0.28 });
  panelMat.name = 'pin';
  const mesh = new THREE.InstancedMesh(panel, panelMat, Math.max(1, list.length));
  const m = new THREE.Matrix4();
  list.forEach((p, i) => { m.makeScale(p.len, 1, p.depth); m.setPosition(p.x, 0, -p.y); mesh.setMatrixAt(i, m); });
  mesh.count = list.length;
  mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}

export function buildParked(list, carGeo, mat) {
  const mesh = new THREE.InstancedMesh(carGeo, mat, Math.max(1, list.length));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
  const c = new THREE.Color();
  const cols = ['#f2f2f0', '#c9ccd1', '#2b2d31', '#b8322b', '#2f5f9e', '#7b8088'];
  list.forEach((v, i) => {
    q.setFromAxisAngle(up, v.yaw); p.set(v.x, 0.02, -v.y);
    mesh.setMatrixAt(i, m.compose(p, q, one));
    c.set(cols[i % cols.length]); mesh.setColorAt(i, c);
  });
  mesh.count = list.length;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

export { DRIVABLE, hashSeed };
