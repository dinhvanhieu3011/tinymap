// Đường nội bộ trong lô nhà xưởng (đường vòng quanh nhà, bên trong hàng rào) — THUẦN (không THREE, không DOM): dùng chung cho
// bước khớp mẫu GLB (scripts/saban/fit-template*.mjs → nút site/internal_road) và cho lô có khảo sát (src/saban/scene.js, nền
// Sơ đồ). Test: tests/duong-noi-bo.test.mjs.
//
// Quy tắc (chủ dự án 04/12/2026: "nhà xưởng thường có đường bao quanh, không chỉ là cây"):
//   - mép ngoài đường = ranh lô co 3 m (dải cỏ 3 m trồng cây, rào trên ranh); góc bo ≈ 5 m (mở hình: co 3 + 5 rồi nới 5);
//   - bề rộng theo hạng: CN-S 6, CN-M 7, CN-L 8, CN-XL 9, CC 6 m; cách mọi đáy nhà ≥ 3 m;
//   - nhà gần nhau thành một cụm (khe < rộng + 6 m — đóng hình); cụm cách nhau đủ rộng → thêm đường xuyên khe (cây khung nhỏ nhất);
//   - lùi dần: (a) vòng kín đủ rộng; (b) vòng kín hẹp hơn (≥ 4 m); (c) chữ U/L ở các phía đủ chỗ; (d) chỉ đường vào từ cổng;
//   - đường vào: từ cổng (mặt tiền) xuyên dải cỏ tới vòng, rộng = rộng vòng (tối đa 8 m).
// Hình học: polygon-clipping (MultiPolygon, vòng khép kín), mét cục bộ (x Đông, y Bắc). Co/nới = trừ/hợp dải viền (ribbonPieces).
import { unionAll, safeOp, mpArea } from './flat.js';
import { ringArea, cleanRing, pointInPolygon, distToSegment } from '../geo.js';

export const NOI_BO = {
  verge: 3,          // dải cỏ giữa ranh lô và mép ngoài đường (m)
  clearance: 3,      // khoảng hở tối thiểu đường ↔ đáy nhà (m)
  cornerR: 5,        // bán kính bo góc mép ngoài (m)
  minWidth: 4,       // bề rộng tối thiểu khi thu hẹp vòng (m)
  gateMax: 8,        // đường vào rộng tối đa (m)
  overlapTol: 0.5,   // đường ∩ nhà < 0,5 m²
  gateSlide: 3,      // cổng cho sẵn bị chắn: trượt tối đa (m)
  notchShare: 0.25,
  maxNotches: 4,     // tối đa số vật nhỏ được lượn quanh  // cụm vật cản ≤ 25 % cụm lớn nhất chạm dải đường → vòng lượn vào trong (khía), không phá vòng
  discSeg: 16,       // số cạnh đĩa bo
};
/** Bề rộng đường vòng theo hạng lô. */
export const RING_WIDTH = { S: 6, M: 7, L: 8, XL: 9, CC: 6 };
/** Mã lô → bề rộng (m); không phải CN/CC → 0. */
export function ringWidthOf(ma) {
  const s = String(ma || '');
  const m = /^CN-(S|M|L|XL)-/.exec(s);
  if (m) return RING_WIDTH[m[1]];
  if (/^CN-/.test(s)) return RING_WIDTH.M;
  if (/^CC-/.test(s)) return RING_WIDTH.CC;
  return 0;
}

const r3 = v => Math.round(v * 1000) / 1000;
const closed = r => { const o = r.map(p => [r3(p[0]), r3(p[1])]); const a = o[0], b = o[o.length - 1]; if (a[0] !== b[0] || a[1] !== b[1]) o.push([a[0], a[1]]); return o; };
const openR = r => (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r);
const ccw = r => (ringArea(r) < 0 ? r.slice().reverse() : r);
const EMPTY = [];

/**
 * Dải viền nửa rộng d dọc mọi vành của MultiPolygon: chữ nhật mỗi cạnh + đĩa mỗi đỉnh. `outer` = đĩa ngoại tiếp (bán kính
 * d / cos(π/seg)) — dùng khi CO (co ít nhất d); không thì đĩa nội tiếp (đỉnh ở d) — dùng khi NỚI (nới nhiều nhất d). Đỉnh đĩa lệch
 * pha 0,37 bước (polygon-clipping dễ hỏng ở điểm trùng khít).
 */
function borderBand(mp, d, seg, outer) {
  const pieces = [], R = outer ? d / Math.cos(Math.PI / seg) + 0.002 : d;
  for (const poly of mp) for (const r0 of poly) {
    const r = openR(r0);
    if (r.length < 3) continue;
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L > 1e-6) {
        const nx = (-(b[1] - a[1]) / L) * d, ny = ((b[0] - a[0]) / L) * d;
        pieces.push([closed([[a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]])]);
      }
      const c = [];
      for (let k = 0; k < seg; k++) { const t = ((k + 0.37) / seg) * Math.PI * 2; c.push([a[0] + R * Math.cos(t), a[1] + R * Math.sin(t)]); }
      pieces.push([closed(c)]);
    }
  }
  return pieces.length ? unionAll(pieces) : EMPTY;
}
/** Co MultiPolygon vào trong d m (góc lõm bo tròn). */
export function insetMp(mp, d, seg = NOI_BO.discSeg) {
  if (!mp.length || !(d > 0)) return mp;
  const b = borderBand(mp, d, seg, true);
  return b.length ? safeOp('difference', mp, b) : mp;
}
/** Nới MultiPolygon ra ngoài d m (góc lồi bo tròn). */
export function outsetMp(mp, d, seg = NOI_BO.discSeg) {
  if (!mp.length || !(d > 0)) return mp;
  const b = borderBand(mp, d, seg, false);
  return b.length ? safeOp('union', mp, b) : mp;
}
/** Bao lồi (vành CCW mở). */
function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o2, a, b) => (a[0] - o2[0]) * (b[1] - o2[1]) - (a[1] - o2[1]) * (b[0] - o2[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
/**
 * Nới vành d m theo bao lồi (tổng Minkowski bao lồi ⊕ đĩa ngoại tiếp seg cạnh) — không cần phép cắt đa giác, nhanh; vành lõm
 * được nới theo bao lồi (thận trọng: vật cản to hơn chút). → Polygon (polygon-clipping).
 */
export function bufferConvex(ring, d, seg = 24) {
  const R = d / Math.cos(Math.PI / seg) + 0.002, pts = [];
  for (const [x, y] of ring) for (let k = 0; k < seg; k++) { const t = ((k + 0.37) / seg) * Math.PI * 2; pts.push([x + R * Math.cos(t), y + R * Math.sin(t)]); }
  return [closed(hull(d > 0 ? pts : ring))];
}
const inter = (a, b) => (a.length && b.length ? safeOp('intersection', a, b) : EMPTY);
const diff = (a, b) => (a.length && b.length ? safeOp('difference', a, b) : a);
const uni = (a, b) => (!a.length ? b : !b.length ? a : safeOp('union', a, b));
export { mpArea };

/** Điểm trong MultiPolygon? */
export function inMp(x, y, mp) {
  for (const poly of mp) if (pointInPolygon(x, y, poly)) return true;
  return false;
}

/** Lô (mảng phần [ngoài, ...lỗ] hoặc một phần) → phần lớn nhất { outer (CCW, mở), holes }. */
export function mainPart(lotRings) {
  const parts = Array.isArray(lotRings?.[0]?.[0]?.[0]) ? lotRings : [lotRings];
  let best = null;
  for (const part of parts) {
    if (!part?.[0] || part[0].length < 3) continue;
    const outer = ccw(cleanRing(openR(part[0])));
    const a = Math.abs(ringArea(outer));
    if (!best || a > best.a) best = { a, outer, holes: part.slice(1).map(h => cleanRing(openR(h))).filter(h => h.length >= 3) };
  }
  return best;
}

/** Khoảng cách TRUNG BÌNH (5 điểm) đoạn [a, b] tới mép đường gần nhất. roads: [{ pts, width }]. */
function edgeRoadDist(a, b, roads, radius = 200) {
  let sum = 0;
  for (let k = 0; k <= 4; k++) {
    const p = [a[0] + ((b[0] - a[0]) * k) / 4, a[1] + ((b[1] - a[1]) * k) / 4];
    let best = radius;
    for (const r of roads || []) for (let i = 1; i < (r.pts?.length || 0); i++) {
      const q0 = r.pts[i - 1], q1 = r.pts[i];
      if (Math.min(q0[0], q1[0]) > p[0] + radius || Math.max(q0[0], q1[0]) < p[0] - radius || Math.min(q0[1], q1[1]) > p[1] + radius || Math.max(q0[1], q1[1]) < p[1] - radius) continue;
      const d = distToSegment(p[0], p[1], q0[0], q0[1], q1[0], q1[1]) - (r.width || 0) / 2;
      if (d < best) best = d;
    }
    sum += best;
  }
  return sum / 5;
}

/**
 * Cạnh mặt tiền (cạnh vành ngoài, dài ≥ minLen, gần mép đường nhất) → { a, b, mid, n (pháp tuyến VÀO lô), t, len }.
 * Không có đường → cạnh dài nhất.
 */
export function frontEdge(outer, roads, minLen = 20) {
  const r = ccw(outer), out = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) continue;
    const t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    out.push({ i, a, b, len: L, t, n: [-t[1], t[0]], mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d: roads?.length ? edgeRoadDist(a, b, roads) : 0 });
  }
  const ok = out.filter(e => e.len >= minLen);
  const pool = ok.length ? ok : out;
  pool.sort((p, q) => (Math.round(p.d / 5) - Math.round(q.d / 5)) || (q.len - p.len) || (p.i - q.i));
  return pool[0] || null;
}

/** Hình chữ nhật đường vào: từ p (trên ranh) theo hướng vào n, dài L, rộng w. */
function gateRect(p, n, w, L, back = 0.5) {
  const t = [n[1], -n[0]], h = w / 2;
  const q = (s, u) => [p[0] + n[0] * s + t[0] * u, p[1] + n[1] * s + t[1] * u];
  return [[closed([q(-back, -h), q(-back, h), q(L, h), q(L, -h)])]];
}


/** Điểm gần nhất giữa hai MultiPolygon (đỉnh–cạnh, thô) → { d, p, q }. */
function closestPair(A, B) {
  let best = { d: Infinity, p: null, q: null };
  const segs = mp => mp.flatMap(poly => poly.flatMap(r => r.slice(1).map((b, i) => [r[i], b])));
  const sa = segs(A), sb = segs(B);
  const test = (pts, segsO, flip) => {
    for (const [x, y] of pts) for (const [a, b] of segsO) {
      const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2));
      const q = [a[0] + dx * t, a[1] + dy * t], d = Math.hypot(q[0] - x, q[1] - y);
      if (d < best.d) best = flip ? { d, p: q, q: [x, y] } : { d, p: [x, y], q };
    }
  };
  test(A.flatMap(poly => poly.flat()), sb, false);
  test(B.flatMap(poly => poly.flat()), sa, true);
  return best;
}

/**
 * Đường nội bộ một lô.
 * @param lot        { rings: [vành ngoài, ...lỗ] } hoặc mảng phần (MultiPolygon cục bộ) — lấy phần lớn nhất, lỗ coi là vật cản
 * @param obstacles  [{ ring, clear? }] — đáy nhà (clear mặc định 3 m), vật sân khác (clear nhỏ hơn)
 * @param width      bề rộng vòng theo hạng (m)
 * @param gate       { p: [x, y] (trên/gần ranh), n: [dx, dy] (hướng vào lô) } | null → chọn theo `roads`
 * @param roads      [{ pts, width }] tim đường (chọn cạnh mặt tiền khi không có gate)
 * → { kieu: 'vong' | 'chu-U' | 'cong' | null, giam (vòng hẹp hơn hạng), rong_m, road (MultiPolygon: vòng + nhánh + đường vào),
 *     ring (MultiPolygon: phần vòng / chữ U), gate { p, n, w }, links (số đường xuyên khe), blocked (MultiPolygon vật cản đã nới),
 *     inner (MultiPolygon phía trong vòng), lyDo (khi lùi bậc) }.
 */
export function planInternalRoad({ lot, obstacles = [], width, gate = null, roads = [], opts = {} }) {
  const o = { ...NOI_BO, ...opts };
  const part = mainPart(lot?.rings ?? lot);
  if (!part) return { kieu: null, rong_m: 0, road: EMPTY, ring: EMPTY, lyDo: 'lô suy biến' };
  const P = [[closed(part.outer)]];
  // vật cản: đáy nhà nới clear (bo tròn), lỗ của lô nới dải cỏ
  // obs[k] = vật cản đã nới (Polygon); base[k] = { ring, d } để nới thêm khi gom cụm
  const obs = [], obsA = [], base = [];
  for (const ob of obstacles) {
    const r = ob?.ring ?? ob;
    if (!r || r.length < 3) continue;
    const c = cleanRing(openR(r));
    if (c.length < 3 || Math.abs(ringArea(c)) < 1e-3) continue;
    const d = ob.clear ?? o.clearance;
    obs.push([bufferConvex(c, d)]); obsA.push(Math.abs(ringArea(c))); base.push({ ring: c, d });
  }
  for (const h of part.holes) { const m = outsetMp([[closed(ccw(h))]], o.verge, 12); obs.push(m); obsA.push(Infinity); base.push({ mp: m }); }
  const K = obs.length ? unionAll(obs.flat().map(p => p)) : EMPTY;
  // mép ngoài: lô co (dải cỏ + bo) rồi nới bo
  const A = outsetMp(insetMp(P, o.verge + o.cornerR), o.cornerR);
  const res = { kieu: null, giam: false, rong_m: 0, road: EMPTY, ring: EMPTY, links: 0, gate: null, blocked: K, inner: EMPTY, lyDo: '' };
  if (!A.length || mpArea(A) < 50) { res.lyDo = 'lô quá hẹp cho dải cỏ + đường'; return withGate(res, 0); }
  // cụm nhà: vật cản nới thêm w/2 chạm nhau (khe giữa vùng đã nới < w — tức khe nhà < w + 2·clear) → cùng cụm.
  // → mảng cụm, mỗi cụm = MultiPolygon hợp các vật cản (đã nới clear) của cụm, thứ tự theo chỉ số vật cản nhỏ nhất.
  const clustersOf = (idx, w) => {
    if (!idx.length) return [];
    const big = idx.map(k => (base[k].mp ? outsetMp(base[k].mp, w / 2, 12) : [bufferConvex(base[k].ring, base[k].d + w / 2)]));
    const bb = big.map(m => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const poly of m) for (const [x, y] of poly[0]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return [x0, y0, x1, y1]; });
    const root = idx.map((_, i) => i), find = i => (root[i] === i ? i : (root[i] = find(root[i])));
    for (let i = 0; i < idx.length; i++) for (let j = i + 1; j < idx.length; j++) {
      if (find(i) === find(j) || bb[i][0] > bb[j][2] || bb[j][0] > bb[i][2] || bb[i][1] > bb[j][3] || bb[j][1] > bb[i][3]) continue;
      if (mpArea(inter(big[i], big[j])) > 1e-4) root[find(i)] = find(j);
    }
    const groups = new Map();
    idx.forEach((k, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(k); });
    return [...groups.values()].map(g => (g.length === 1 ? obs[g[0]] : unionAll(g.map(k => obs[k]).flat().map(p => p))));
  };
  const allIdx = obs.map((_, k) => k);
  const tryLoop = w => {
    const inner = insetMp(A, w);
    if (!inner.length || mpArea(inner) < 25) return null;
    // vòng kín: mọi vật cản (đã nới) nằm trọn trong phần trong vòng
    if (!K.length || mpArea(diff(K, inner)) < o.overlapTol) return { ring: diff(A, inner), inner, idx: allIdx, notches: 0, A };
    // vật cản NHỎ (từng cái, đáy ≤ notchShare × đáy lớn nhất — nhà bảo vệ, bãi kỹ thuật) chạm dải đường: vòng lượn vào phía trong,
    // vật cản nằm giữa vòng và rào ("khía": A trừ vật cản, mở hình w/2 bỏ vụn hẹp, giữ mảnh lớn nhất). Vật lớn chạm dải → không khép.
    const big = Math.max(...obsA.filter(Number.isFinite), 0);
    const small = [], rest = [];
    obs.forEach((m, k) => (Number.isFinite(obsA[k]) && obsA[k] <= o.notchShare * big && mpArea(diff(m, inner)) >= o.overlapTol ? small : rest).push(k));
    if (!small.length || small.length > o.maxNotches) return null; // nhiều vật nhỏ sát rào: lô chật — không lượn (chữ U)
    const N = unionAll(small.flatMap(k => obs[k]));
    // phần vật cản còn lại ra ngoài vùng trong (xét từng cái — hợp ~100 nhà mỗi bậc rộng rất chậm)
    const outside = inn => rest.reduce((t, k) => t + mpArea(diff(obs[k], inn)), 0);
    if (outside(inner) >= o.overlapTol) return null; // vật lớn chạm dải
    const h = w / 2;
    // mở hình w/2 (bỏ vụn hẹp giữa vật nhỏ và rào) CHỈ trong hộp quanh vật nhỏ; xa vật nhỏ giữ nguyên A (nhanh)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const poly of N) for (const [x, y] of poly[0]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const m = 3 * w, box = [[closed([[x0 - m, y0 - m], [x1 + m, y0 - m], [x1 + m, y1 + m], [x0 - m, y1 + m]])]];
    const loc = inter(A, box);
    const far = diff(loc, unionAll(small.map(k => bufferConvex(base[k].ring, base[k].d + 2 * w))));
    const opened = inter(outsetMp(insetMp(diff(loc, N), h, 12), h, 12), loc);
    let a2 = uni(diff(A, box), uni(opened, far));
    a2 = diff(a2, N);
    if (!a2.length) return null;
    a2 = [a2.reduce((mx, poly) => (Math.abs(ringArea(poly[0])) > Math.abs(ringArea(mx[0])) ? poly : mx))];
    // co a2 bề rộng w = co A bề rộng w trừ (vật nhỏ nới thêm w) — không co lại hình phức tạp
    let in2 = diff(inner, unionAll(small.map(k => bufferConvex(base[k].ring, base[k].d + w))));
    in2 = inter(in2, a2);
    if (!in2.length) return null;
    in2 = [in2.reduce((mx, poly) => (Math.abs(ringArea(poly[0])) > Math.abs(ringArea(mx[0])) ? poly : mx))];
    if (outside(in2) >= o.overlapTol) return null;
    const ring2 = diff(a2, in2);
    if (mpArea(inter(ring2, N)) >= o.overlapTol) return null;
    return { ring: ring2, inner: in2, idx: rest, notches: small.length, A: a2 };
  };
  const steps = [];
  for (let w = width; w >= o.minWidth - 1e-9; w = Math.round((w - 1) * 10) / 10) steps.push(w);
  if (steps[steps.length - 1] > o.minWidth) steps.push(o.minWidth);
  for (const w of steps) {
    const L = tryLoop(w);
    if (!L) continue;
    res.kieu = 'vong'; res.giam = w < width; res.rong_m = w; res.ring = L.ring; res.inner = L.inner; res.khia = L.notches;
    if (res.giam) res.lyDo = `vòng ${width} m không lọt, thu còn ${w} m`;
    // đường xuyên khe giữa các cụm (cây khung nhỏ nhất theo khe)
    const comps = clustersOf(L.idx, w);
    const KI = L.idx.length === obs.length ? K : L.idx.length ? unionAll(L.idx.flatMap(k => obs[k])) : EMPTY;
    let road = L.ring;
    if (comps.length > 1) {
      const edges = [];
      for (let i = 0; i < comps.length; i++) for (let j = i + 1; j < comps.length; j++) edges.push({ i, j, ...closestPair(comps[i], comps[j]) });
      edges.sort((p, q) => p.d - q.d || p.i - q.i || p.j - q.j);
      const root = comps.map((_, i) => i), find = i => (root[i] === i ? i : (root[i] = find(root[i])));
      for (const e of edges) {
        const a = find(e.i), b = find(e.j);
        if (a === b) continue;
        root[a] = b;
        if (!(e.d >= w - 0.05)) continue;
        const m = [(e.p[0] + e.q[0]) / 2, (e.p[1] + e.q[1]) / 2], g = [e.q[0] - e.p[0], e.q[1] - e.p[1]], gl = Math.hypot(g[0], g[1]) || 1;
        const dir = [-g[1] / gl, g[0] / gl], big = 2000;
        const strip = gateRect([m[0] - dir[0] * big, m[1] - dir[1] * big], dir, w, 2 * big, 0);
        const cut = diff(inter(strip, L.A), KI);
        const piece = cut.find(poly => pointInPolygon(m[0], m[1], poly));
        if (!piece) continue;
        const pm = [piece];
        if (mpArea(inter(pm, L.ring)) < 1) continue; // phải chạm vòng
        road = uni(road, pm); res.links++;
      }
    }
    res.road = road;
    return withGate(res, w);
  }
  // (c) chữ U / L: dải mép ngoài rộng `width` trừ vật cản, bỏ vụn hẹp
  const I0 = K;
  for (const w of [width, o.minWidth]) {
    const band = diff(A, insetMp(A, w));
    let cut = I0.length ? diff(band, I0) : band;
    const h = w * 0.45;
    cut = inter(outsetMp(insetMp(cut, h, 12), h, 12), cut);
    const keep = cut.filter(poly => Math.abs(ringArea(poly[0])) >= w * 15);
    if (keep.length) {
      res.kieu = 'chu-U'; res.rong_m = w; res.giam = w < width; res.ring = keep; res.road = keep; res.inner = diff(diff(A, band), I0);
      res.lyDo = 'vòng không khép được (nhà sát dải cỏ) — đường chữ U/L ở các phía đủ chỗ';
      return withGate(res, w);
    }
  }
  res.lyDo = 'không đủ chỗ cho vòng hay chữ U — chỉ đường vào từ cổng';
  return withGate(res, Math.min(width, o.gateMax));

  /** Đường vào từ cổng: dài dải cỏ + rộng vòng (+1), trừ vật cản; chọn điểm cổng trượt dọc cạnh mặt tiền khi bị chắn. */
  function withGate(r, w) {
    const gw = Math.max(o.minWidth, Math.min(w || width, o.gateMax));
    const depth = o.verge + (r.kieu ? r.rong_m : Math.min(width, 12)) + 1;
    let g = gate && gate.p && gate.n ? { p: gate.p, n: norm(gate.n) } : null;
    const cands = [];
    if (g) {
      cands.push(g.p);
      // cổng cho sẵn bị chắn (nhà bảo vệ giữa cổng): trượt dọc cạnh lô gần nhất, tối đa gateSlide m (khe rào cổng 14 m → 3 m)
      const r0 = part.outer; let e = null;
      for (let i = 0; i < r0.length; i++) { const a = r0[i], b = r0[(i + 1) % r0.length], d = distToSegment(g.p[0], g.p[1], a[0], a[1], b[0], b[1]); if (!e || d < e.d) e = { d, a, b }; }
      const L = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]) || 1, t = [(e.b[0] - e.a[0]) / L, (e.b[1] - e.a[1]) / L];
      for (let k = 1; k <= 8; k++) { const sgn = k % 2 ? 1 : -1, sv = sgn * Math.ceil(k / 2) * o.gateSlide / 4; cands.push([g.p[0] + t[0] * sv, g.p[1] + t[1] * sv]); }
    }
    const fe = g ? null : frontEdge(part.outer, roads, gw + 10);
    if (fe) { g = { p: fe.mid, n: fe.n }; for (let k = 0; k <= 16; k++) { const s = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 5; if (Math.abs(s) <= fe.len / 2 - gw / 2 - 2) cands.push([fe.mid[0] + fe.t[0] * s, fe.mid[1] + fe.t[1] * s]); } }
    if (!g) { r.road = r.road || EMPTY; return r; }
    let best = null;
    for (const p of cands) {
      const rect = inter(gateRect(p, g.n, gw, depth), P);
      const blocked = K.length ? mpArea(inter(rect, K)) : 0;
      const touch = r.road.length ? mpArea(inter(rect, r.road)) : 1;
      const score = (blocked >= o.overlapTol ? 2 : 0) + (touch < 1 ? 1 : 0);
      if (!best || score < best.score) best = { p, rect, score };
      if (score === 0) break;
    }
    let rect = best.rect;
    if (K.length) {
      rect = diff(rect, K);
      // giữ mảnh chạm ranh (cổng)
      const near = rect.filter(poly => poly[0].some(q => Math.hypot(q[0] - best.p[0], q[1] - best.p[1]) < gw));
      rect = near.length ? near : rect;
    }
    r.gate = { p: best.p, n: g.n, w: gw };
    if (!r.kieu && rect.length && mpArea(rect) > 5) { r.kieu = 'cong'; r.rong_m = gw; }
    r.road = uni(r.road, rect);
    return r;
  }
}
const norm = v => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };

/**
 * Cây trên dải cỏ: một hàng giữa dải (ranh co verge/2), mỗi `spacing` m; bỏ chỗ cổng, trên đường, trong/sát vật cản, ngoài lô.
 * → [[x, y]…] (làm tròn cm).
 */
export function vergeTrees(lot, plan, { spacing = 10, verge = NOI_BO.verge, gatePad = 3 } = {}) {
  const part = mainPart(lot?.rings ?? lot);
  if (!part) return [];
  const P = [[closed(part.outer)]];
  const mid = insetMp(P, verge / 2, 12);
  const out = [];
  const g = plan?.gate;
  for (const poly of mid) {
    const r = poly[0];
    let carry = spacing / 2;
    for (let i = 1; i < r.length; i++) {
      const a = r[i - 1], b = r[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      let s = carry;
      for (; s <= L; s += spacing) {
        const x = a[0] + ((b[0] - a[0]) * s) / L, y = a[1] + ((b[1] - a[1]) * s) / L;
        if (g && Math.hypot(x - g.p[0], y - g.p[1]) < g.w / 2 + gatePad + verge) continue;
        if (!inMp(x, y, P) || inMp(x, y, plan?.road || EMPTY) || inMp(x, y, plan?.blocked || EMPTY)) continue;
        out.push([Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
      }
      carry = s - L;
    }
  }
  return out;
}

/** Cây sân: lưới `spacing` m trong phần trong vòng, cách đường/vật cản ≥ pad m, tránh `avoid` (MultiPolygon, vd. sân bê tông). */
export function yardTrees(plan, { spacing = 18, pad = 3, avoid = EMPTY, max = 80 } = {}) {
  if (!plan?.inner?.length) return [];
  let free = insetMp(plan.inner, pad, 12);
  if (plan.blocked?.length) free = diff(free, outsetMp(plan.blocked, pad, 12));
  if (plan.road?.length) free = diff(free, outsetMp(plan.road, pad, 8));
  if (avoid.length) free = diff(free, avoid);
  const out = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const poly of free) for (const [x, y] of poly[0]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  for (let y = Math.ceil(y0 / spacing) * spacing; y <= y1 && out.length < max; y += spacing)
    for (let x = Math.ceil(x0 / spacing) * spacing; x <= x1 && out.length < max; x += spacing)
      if (inMp(x, y, free)) out.push([x, y]);
  return out;
}

/** Diện tích chung (m²) của MultiPolygon với các vành (đáy nhà). */
export function overlapWithRings(mp, rings) {
  let s = 0;
  for (const r of rings) { const c = cleanRing(openR(r)); if (c.length >= 3) s += mpArea(inter(mp, [[closed(ccw(c))]])); }
  return s;
}

/**
 * Đường nội bộ cho các lô CÓ khảo sát (nhà khoanh từ ảnh, bộ dựng cảnh vẽ): mỗi lô CN-* / CC-* có ≥ 1 nhà khảo sát (tâm trong lô)
 * → kế hoạch đường; mặt đất khảo sát kiểu mặt nước / sân thể thao là vật cản (cách 1 m), bãi đỗ / sân bê tông thì không.
 * localLots: lotToLocal(...) (có id, rings: phần → [ngoài, ...lỗ]); lots: lô gốc (id, ma); buildings: [{ rings, c, source }];
 * grounds: [{ rings }] vật cản mặt đất; roads: [{ pts, width }] tim đường (chọn mặt tiền).
 * → [{ id, ma, plan }] (thứ tự theo mã lô — tất định).
 */
export function surveyedLotRoads({ localLots, lots, buildings, grounds = [], roads = [], only = null }) {
  const maOf = new Map(lots.map(l => [l.id, String(l.ma ?? '')]));
  const out = [];
  for (const ll of localLots) {
    const ma = maOf.get(ll.id) || '';
    const w = ringWidthOf(ma);
    if (!w || (only && !only.has(ma)) || !ll.rings?.length) continue;
    const part = mainPart(ll.rings);
    if (!part) continue;
    const inLot = (x, y) => pointInPolygon(x, y, [part.outer, ...part.holes]);
    const mine = buildings.filter(b => b.source === 'survey' && inLot(b.c[0], b.c[1]));
    if (!mine.length) continue;
    // vật cản: mọi nhà (khảo sát hay không) chạm lô — đỉnh nhà trong lô, hoặc đỉnh lô trong nhà
    const touches = r => r.some(p => inLot(p[0], p[1])) || part.outer.some(p => pointInPolygon(p[0], p[1], [r]));
    const obstacles = buildings.filter(b => b.rings?.[0]?.length >= 3 && (mine.includes(b) || touches(b.rings[0]))).map(b => ({ ring: b.rings[0] }));
    for (const g of grounds) { const r = g.rings?.[0]; if (r && r.some(p => inLot(p[0], p[1]))) obstacles.push({ ring: r, clear: 1 }); }
    const near = roads.filter(r => r.pts?.some(p => Math.abs(p[0] - part.outer[0][0]) < 1500 && Math.abs(p[1] - part.outer[0][1]) < 1500));
    out.push({ id: ll.id, ma, plan: planInternalRoad({ lot: [[part.outer, ...part.holes]], obstacles, width: w, roads: near }) });
  }
  return out.sort((a, b) => (a.ma < b.ma ? -1 : a.ma > b.ma ? 1 : 0));
}
