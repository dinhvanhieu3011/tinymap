// Cắt hình phẳng theo vùng dựng `areaRing` lúc dựng tile (spec 5.1): trang sửa che phần ngoài bằng shader `uMask`, hệ ngoài
// không có shader đó nên phải cắt hình học. Thuần THREE + polygon-clipping, không I/O.
// Toạ độ: hình ở hệ cảnh (x Đông, y lên, z = −Bắc); `ring` ở mét cục bộ (x Đông, y Bắc) — điểm hình (x, z) ứng với (x, −z).
import * as THREE from 'three';
import polygonClipping from 'polygon-clipping';
import { pointInRing } from '../../src/geo.js';

/**
 * Vành cắt lùi vào trong ring CLIP_INSET mét: toạ độ đỉnh ghi Float32 (sai số nửa ulp ≈ 0,5 mm ở 8 km) — đỉnh nằm đúng trên ring
 * sau khi làm tròn có thể lòi ra ngoài; lùi 5 mm thì mọi đỉnh sau làm tròn vẫn trong ring.
 */
export const CLIP_INSET = 0.005;

/** Thành phần rời rạc (cờ, chỉ số) không nội suy: lấy giá trị của đỉnh nguồn có trọng số lớn nhất. */
const DISCRETE = { aRoad: [3], bIndex: [0] };

const JITTER = [[0, 0], [1.3e-4, 0.7e-4], [-0.9e-4, 1.7e-4], [2.1e-4, -1.9e-4]];
const VERTICAL_AREA = 1e-9; // m² (×2) — tam giác chiếu bằng (hông khối nền): không cắt được bằng đa giác
const VERTICAL_TOL = 0.01;  // m — tam giác đứng cách biên vành ≤ 1 cm vẫn giữ (sai số Float32 của đỉnh nằm đúng trên vành)

/** Bỏ điểm khép trùng điểm đầu, ép CCW. */
function openCCW(ring) {
  let r = ring.slice();
  if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
  let a = 0;
  for (let i = 0, n = r.length, j = n - 1; i < n; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  if (a < 0) r = r.reverse();
  return r;
}

/** Lùi vành CCW vào trong d mét: dời từng cạnh theo pháp tuyến trái, giao hai cạnh kề (miter). */
function insetRing(ring, d) {
  const n = ring.length, L = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l; // trái = vào trong (CCW)
    L.push({ p: [a[0] + nx * d, a[1] + ny * d], t: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] });
  }
  return ring.map((_, i) => {
    const A = L[(i + n - 1) % n], B = L[i], den = A.t[0] * B.t[1] - A.t[1] * B.t[0];
    if (Math.abs(den) < 1e-9) return B.p;
    const u = ((B.p[0] - A.p[0]) * B.t[1] - (B.p[1] - A.p[1]) * B.t[0]) / den;
    return [A.p[0] + A.t[0] * u, A.p[1] + A.t[1] * u];
  });
}

const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
function isConvex(ring) {
  for (let i = 0, n = ring.length; i < n; i++) if (cross(ring[i], ring[(i + 1) % n], ring[(i + 2) % n]) < 0) return false;
  return true;
}
function segsCross(p, q, a, b) {
  const d1 = cross(a, b, p), d2 = cross(a, b, q), d3 = cross(p, q, a), d4 = cross(p, q, b);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}
/** Điểm gần nhất trên biên vành. */
function nearestOnRing(p, ring) {
  let best = null, bd = Infinity;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    const q = [a[0] + dx * t, a[1] + dy * t], d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < bd) { bd = d; best = q; }
  }
  return { q: best, d: bd };
}

/**
 * Cắt hình phẳng theo vành `ring` ([[x, yBắc]…], mét cục bộ; chiều quay tuỳ ý, khép hoặc không).
 * Từng tam giác (có index hay không) chiếu xuống mặt (x, −z):
 * - nằm trọn trong vành → giữ nguyên;
 * - ngoài hộp bao vành → bỏ;
 * - cắt ngang biên → polygon-clipping lấy phần giao, tam giác hoá lại (THREE.ShapeUtils), mọi thuộc tính (kể cả y) nội suy
 *   tuyến tính theo toạ độ trọng tâm trong tam giác gốc; thành phần rời rạc (aRoad.w = cờ, bIndex) lấy của đỉnh gần nhất;
 *   giữ chiều quay của tam giác gốc;
 * - tam giác đứng (diện tích chiếu ≈ 0, ví dụ hông khối "Nền"): giữ khi trọng tâm nằm trong vành (hoặc cách biên ≤ 1 cm),
 *   đỉnh lòi ra ngoài được kéo về biên.
 * Cắt theo vành lùi vào CLIP_INSET (xem trên) → mọi đỉnh ra nằm trong `ring`. Trả BufferGeometry mới, không index, cùng tên thuộc
 * tính với hình vào (có thể 0 đỉnh). Hình vào không bị sửa. Đếm (tam giác gốc bị bỏ toàn bộ hoặc một phần):
 * - `userData.clipFailed`: polygon-clipping không cắt được tam giác (cả sau khi xê dịch) → bỏ cả tam giác;
 * - `userData.triFailed`: phần giao (đa giác diện tích > 1e-6 m²) tam giác hoá lại không được (ném lỗi hoặc ra 0 tam giác) → bỏ
 *   phần đó.
 * opts.triangulate (chỉ để kiểm thử): thay THREE.ShapeUtils.triangulateShape.
 */
export function clipToRing(geometry, ring, { inset = CLIP_INSET, triangulate = THREE.ShapeUtils.triangulateShape } = {}) {
  const outer = openCCW(ring);
  // làm tròn 0,1 mm: polygon-clipping hỏng ("Unable to complete output ring") với nhiễu dấu phẩy động của phép lùi
  const snap = v => Math.round(v * 1e4) / 1e4;
  const inner = (inset > 0 ? insetRing(outer, inset) : outer).map(p => p.map(snap));
  const closed = [...inner, inner[0]];
  const convex = isConvex(inner);
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (const [x, y] of outer) { bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); by0 = Math.min(by0, y); by1 = Math.max(by1, y); }
  const inside = p => pointInRing(p[0], p[1], inner);

  const pos = geometry.getAttribute('position');
  const index = geometry.index;
  const names = Object.keys(geometry.attributes);
  const attrs = names.map(n => geometry.getAttribute(n));
  const out = names.map(() => []);
  const get = ['getX', 'getY', 'getZ', 'getW'];
  const vert = i => [pos.getX(i), -pos.getZ(i)];

  const copyVertex = v => attrs.forEach((a, k) => { for (let c = 0; c < a.itemSize; c++) out[k].push(a[get[c]](v)); });
  /** Đỉnh mới tại điểm p (x, yBắc) trong tam giác (ia, ib, ic) có đỉnh chiếu A, B, C. */
  const lerpVertex = (p, ids, P, area2) => {
    const w = [cross(p, P[1], P[2]) / area2, cross(P[0], p, P[2]) / area2, cross(P[0], P[1], p) / area2];
    const top = w[0] >= w[1] && w[0] >= w[2] ? 0 : w[1] >= w[2] ? 1 : 2;
    attrs.forEach((a, k) => {
      const disc = DISCRETE[names[k]] || [];
      for (let c = 0; c < a.itemSize; c++) {
        if (names[k] === 'position' && c !== 1) { out[k].push(c === 0 ? p[0] : -p[1]); continue; }
        if (disc.includes(c)) { out[k].push(a[get[c]](ids[top])); continue; }
        out[k].push(w[0] * a[get[c]](ids[0]) + w[1] * a[get[c]](ids[1]) + w[2] * a[get[c]](ids[2]));
      }
    });
  };

  let failed = 0, triFailed = 0;
  const nTri = (index ? index.count : pos.count) / 3;
  for (let t = 0; t < nTri; t++) {
    const ids = [0, 1, 2].map(k => (index ? index.getX(t * 3 + k) : t * 3 + k));
    const P = ids.map(vert);
    const area2 = cross(P[0], P[1], P[2]);
    const tx0 = Math.min(P[0][0], P[1][0], P[2][0]), tx1 = Math.max(P[0][0], P[1][0], P[2][0]);
    const ty0 = Math.min(P[0][1], P[1][1], P[2][1]), ty1 = Math.max(P[0][1], P[1][1], P[2][1]);
    // nới hộp loại sớm VERTICAL_TOL: hông khối nền trên cạnh vành song song trục, đỉnh Float32 lệch vài µm ra ngoài hộp Float64,
    // phải tới được nhánh tam giác đứng dưới đây (cùng dung sai) thay vì bị bỏ ở đây
    if (tx1 < bx0 - VERTICAL_TOL || tx0 > bx1 + VERTICAL_TOL || ty1 < by0 - VERTICAL_TOL || ty0 > by1 + VERTICAL_TOL) continue;

    if (Math.abs(area2) < VERTICAL_AREA) {
      const c = [(P[0][0] + P[1][0] + P[2][0]) / 3, (P[0][1] + P[1][1] + P[2][1]) / 3];
      if (!pointInRing(c[0], c[1], outer) && nearestOnRing(c, outer).d > VERTICAL_TOL) continue;
      const kp = names.indexOf('position');
      ids.forEach((v, j) => {
        copyVertex(v);
        if (inside(P[j])) return;
        const { q } = nearestOnRing(P[j], inner); // giữ y + thuộc tính khác, chỉ dời (x, z) về biên
        const base = out[kp].length - 3;
        out[kp][base] = q[0]; out[kp][base + 2] = -q[1];
      });
      continue;
    }

    const allIn = P.every(inside);
    if (allIn && (convex || !inner.some((a, i) => { const b = inner[(i + 1) % inner.length]; return segsCross(P[0], P[1], a, b) || segsCross(P[1], P[2], a, b) || segsCross(P[2], P[0], a, b); }))) {
      ids.forEach(copyVertex);
      continue;
    }
    let mp;
    // polygon-clipping 0.15 hỏng ("Unable to complete output ring") khi cạnh tam giác đi đúng qua đỉnh vành: thử lại với tam giác
    // xê dịch ≤ 0,3 mm (đỉnh mới vẫn nội suy theo tam giác gốc); vẫn lỗi → bỏ tam giác, đếm vào userData.clipFailed
    for (const [dx, dy] of JITTER) {
      const S = P.map(p => [p[0] + dx, p[1] + dy]);
      try { mp = polygonClipping.intersection([[S[0], S[1], S[2], S[0]]], [closed]); break; } catch { mp = null; }
    }
    if (!mp) { failed++; continue; }
    for (const poly of mp) {
      const rings = poly.map(r => r.slice(0, -1));
      if (!rings[0] || rings[0].length < 3) continue;
      const v2 = p => new THREE.Vector2(p[0], p[1]);
      let tris;
      try { tris = triangulate(rings[0].map(v2), rings.slice(1).map(r => r.map(v2))); } catch { tris = null; }
      if (!tris?.length) {
        let a = 0;
        for (let i = 0, n = rings[0].length, j = n - 1; i < n; j = i++) a += rings[0][j][0] * rings[0][i][1] - rings[0][i][0] * rings[0][j][1];
        if (!tris || Math.abs(a / 2) > 1e-6) triFailed++;
        continue;
      }
      const all = rings.flat();
      for (const tri of tris) {
        let [a, b, c] = tri.map(i => all[i]);
        if (!a || !b || !c) continue;
        if (Math.sign(cross(a, b, c)) !== Math.sign(area2)) [b, c] = [c, b];
        for (const p of [a, b, c]) lerpVertex(p, ids, P, area2);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  attrs.forEach((a, k) => g.setAttribute(names[k], new THREE.Float32BufferAttribute(out[k], a.itemSize)));
  g.userData.clipFailed = failed;
  g.userData.triFailed = triFailed;
  return g;
}

/**
 * Lớp phẳng chồng nhau trong MỘT mesh (mảng xanh: cỏ 0,012 dưới sân 0,015…, buildGreens xếp theo mức rồi gộp) → phân hoạch phẳng
 * không chồng: mỗi tam giác trừ đi phần bị tam giác SAU nó phủ. Trang sửa vẽ cả mesh một lệnh, các mức cách vài mm nằm dưới độ
 * phân giải chiều sâu khi nhìn xa (24 bit, ~5 cm ở 900 m) → bằng nhau, LEQUAL để tam giác sau thắng. Tile mất thứ tự đó (meshopt
 * reorder đảo tam giác, mảng bị chia nhiều ô, trang xem sắp theo khoảng cách) → bộ dựng bỏ phần bị che để thứ tự vẽ không còn quan
 * trọng; ảnh = ảnh trang sửa. Tam giác sau cùng mức y và cùng thuộc tính (màu…) bị bỏ qua (vẽ ra như nhau).
 * Chỉ tam giác ngang (cả ba đỉnh cùng y); thuộc tính đỉnh mới nội suy theo tam giác gốc như clipToRing. Hình vào không đổi.
 * → BufferGeometry mới không index; `userData.flattenFailed` = số tam giác polygon-clipping không trừ được (giữ nguyên tam giác).
 */
export function flattenOverlaps(geometry, { cell = 50 } = {}) {
  const src = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = src.getAttribute('position');
  const names = Object.keys(src.attributes);
  const attrs = names.map(n => src.getAttribute(n));
  const get = ['getX', 'getY', 'getZ', 'getW'];
  const n = pos.count / 3;
  const T = [];
  for (let t = 0; t < n; t++) {
    const P = [0, 1, 2].map(k => [pos.getX(3 * t + k), -pos.getZ(3 * t + k)]);
    const y = pos.getY(3 * t);
    const sig = attrs.map((a, k) => (names[k] === 'position' ? '' : Array.from({ length: a.itemSize }, (_, c) => a[get[c]](3 * t)).join())).join('|');
    T.push({ P, y, sig, area2: cross(P[0], P[1], P[2]), x0: Math.min(P[0][0], P[1][0], P[2][0]), x1: Math.max(P[0][0], P[1][0], P[2][0]), y0: Math.min(P[0][1], P[1][1], P[2][1]), y1: Math.max(P[0][1], P[1][1], P[2][1]) });
  }
  const grid = new Map();
  const cells = (a, f) => { for (let i = Math.floor(a.x0 / cell); i <= Math.floor(a.x1 / cell); i++) for (let j = Math.floor(a.y0 / cell); j <= Math.floor(a.y1 / cell); j++) f(i + ',' + j); };
  T.forEach((a, t) => cells(a, k => { if (!grid.has(k)) grid.set(k, []); grid.get(k).push(t); }));
  const out = names.map(() => []);
  let failed = 0;
  const copy = t => attrs.forEach((a, k) => { for (let v = 3 * t; v < 3 * t + 3; v++) for (let c = 0; c < a.itemSize; c++) out[k].push(a[get[c]](v)); });
  const lerp = (p, t) => {
    const a = T[t], P = a.P, ids = [3 * t, 3 * t + 1, 3 * t + 2];
    const w = [cross(p, P[1], P[2]) / a.area2, cross(P[0], p, P[2]) / a.area2, cross(P[0], P[1], p) / a.area2];
    attrs.forEach((at, k) => {
      for (let c = 0; c < at.itemSize; c++) {
        if (names[k] === 'position') { out[k].push(c === 0 ? p[0] : c === 1 ? a.y : -p[1]); continue; }
        out[k].push(w[0] * at[get[c]](ids[0]) + w[1] * at[get[c]](ids[1]) + w[2] * at[get[c]](ids[2]));
      }
    });
  };
  for (let t = 0; t < n; t++) {
    const a = T[t];
    const flat = pos.getY(3 * t + 1) === a.y && pos.getY(3 * t + 2) === a.y;
    const over = new Set();
    if (flat && Math.abs(a.area2) >= VERTICAL_AREA) cells(a, k => {
      for (const u of grid.get(k)) {
        if (u <= t || over.has(u)) continue;
        const b = T[u];
        if (b.x0 >= a.x1 || b.x1 <= a.x0 || b.y0 >= a.y1 || b.y1 <= a.y0) continue;
        if (b.y === a.y && b.sig === a.sig) continue;
        if (Math.abs(b.area2) < VERTICAL_AREA) continue;
        over.add(u);
      }
    });
    if (!over.size) { copy(t); continue; }
    const ring = P => [[...P, P[0]]];
    let mp;
    try { mp = polygonClipping.difference(ring(a.P), ...[...over].sort((x, y) => x - y).map(u => ring(T[u].P))); } catch { mp = null; }
    if (!mp) { failed++; copy(t); continue; }
    for (const poly of mp) {
      const rings = poly.map(r => r.slice(0, -1));
      if (!rings[0] || rings[0].length < 3) continue;
      const v2 = p => new THREE.Vector2(p[0], p[1]);
      let tris;
      try { tris = THREE.ShapeUtils.triangulateShape(rings[0].map(v2), rings.slice(1).map(r => r.map(v2))); } catch { tris = null; }
      if (!tris) { failed++; continue; }
      const all = rings.flat();
      for (const tri of tris) {
        let [p, q, r] = tri.map(i => all[i]);
        if (!p || !q || !r) continue;
        if (Math.sign(cross(p, q, r)) !== Math.sign(a.area2)) [q, r] = [r, q];
        for (const v of [p, q, r]) lerp(v, t);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  attrs.forEach((a, k) => g.setAttribute(names[k], new THREE.Float32BufferAttribute(out[k], a.itemSize)));
  g.userData.flattenFailed = failed;
  return g;
}
