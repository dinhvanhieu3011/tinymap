// Ngã giao (spec §6.3) — module THUẦN (không THREE/DOM/fs), toạ độ mét cục bộ (x Đông, y Bắc).
//
// Mỗi nút bậc ≥ 3 (đếm cạnh có ≥ 1 lòng đường và dài > 0; cạnh vòng a === b tính hai lần) → mặt giao lộ:
//   mặt = [ (đĩa r ∩ nửa mặt phẳng phía nút tại chỗ cắt lùi của từng nhánh ∩ bao lồi đầu lòng đường nới HULL_MARGIN)
//           ∪ (khúc lòng đường bị cắt lùi) ] − (lô ∪ nước) − (mặt giao lộ đã dựng trước đó)
//   rings = mọi thành phần liên thông của mặt chứa tâm nút hoặc đầu một lòng đường (kênh/hào chia đôi nút → nhiều vòng);
//   ring = rings[0] (thành phần chứa tâm, không có thì lớn nhất).
//   → góc bo theo ranh lô; khúc lòng đường bị cắt (0…cut) được hợp lại nên đầu đường đã cắt lùi luôn khít mép đa giác
//   (không hở), còn phần lòng đường sau chỗ cắt nằm ngoài nửa mặt phẳng (không chồng); bao lồi đầu lòng đường chặn
//   nền trống phía không có lô (ngã ba không lô không thành nửa đĩa nhựa). r chỉ tính theo nhánh có lòng đường.
// Cắt lùi một nhánh = khoảng dọc tim nhỏ nhất mà mọi lòng đường của nhánh đã ra khỏi mọi lòng đường của nhánh khác
// (lấy mẫu 1 m rồi chia đôi; khoảng cách mặt cắt lòng đường tới đường lệch `offsetLine` của lòng kia > rong/2),
// tối thiểu 3 m, tối đa r; cạnh ngắn: tổng cắt hai đầu không vượt chiều dài cạnh.
// Đoạn nối xe (`connectors`): mỗi lòng đường của nhánh → đoạn thẳng từ đầu lòng phía nút tới tâm nút (không vẽ).
import { unionAll, safeOp, polyOf } from './flat.js';
import { offsetLine } from './roadnet-section.js';
import { pointInPolygon, pointInRing, ringArea, cleanRing } from '../geo.js';

/** @typedef {{ id:string, x:number, y:number }} Node */
/** @typedef {{ id:string, tim:number, a:string, b:string, pts:number[][], logioi:number|null }} Edge */
/** @typedef {{ edge:string, lech:number, rong:number, mep?:boolean, support?:number }} Lane */
/** @typedef {{ id:string, x:number, y:number, r:number, ring:number[][], rings:number[][][] }} Junction */
/**
 * @typedef {{ pts:number[][], nodes:[string,string], width:number, oneway:false, drivable:true, connector:true,
 *   laneRef:{ edge:string, laneIndex:number } }} Connector
 */

const DISC_SEG = 64;      // số đỉnh đĩa
const STEP = 1;           // bước lấy mẫu cắt lùi (m)
const BISECT = 10;        // số lần chia đôi sau khi lấy mẫu
const MIN_CUT = 3;        // cắt lùi tối thiểu (m)
const DEF_LOGIOI = 20;    // lộ giới mặc định khi thiếu (m)
const PAD = 10;           // r = nửa lộ giới lớn nhất + PAD
const MIN_AREA = 1;       // mặt giao lộ nhỏ hơn (m²) coi là suy biến
const HULL_MARGIN = 0.75; // nới bao lồi đầu lòng đường (m); đỉnh bát giác nới xa tối đa HULL_MARGIN / cos(π/8) ≈ 0,81 m

const mm = v => Math.round(v * 1000) / 1000;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const closed = r => { const o = r.map(p => [p[0], p[1]]); const a = o[0], b = o[o.length - 1]; if (a[0] !== b[0] || a[1] !== b[1]) o.push([a[0], a[1]]); return o; };

// ---------------------------------------------------------------- hình học polyline
function cumOf(pts) {
  const c = [0];
  for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + dist(pts[i - 1], pts[i]));
  return c;
}

/** Điểm và hướng đơn vị tại khoảng s dọc polyline (kẹp trong [0, L]). */
function at(pts, cum, s) {
  const L = cum[cum.length - 1];
  s = Math.max(0, Math.min(L, s));
  let k = -1;
  for (let i = 1; i < pts.length; i++) {
    if (cum[i] - cum[i - 1] <= 1e-9) continue;
    k = i;
    if (cum[i] >= s) break;
  }
  if (k < 0) return { P: [pts[0][0], pts[0][1]], d: [1, 0] };
  const a = pts[k - 1], b = pts[k], l = cum[k] - cum[k - 1], t = Math.max(0, Math.min(1, (s - cum[k - 1]) / l));
  return { P: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], d: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] };
}

/** Khúc polyline từ 0 tới s. */
function headOf(pts, cum, s) {
  const out = [[pts[0][0], pts[0][1]]];
  for (let i = 1; i < pts.length && cum[i] < s; i++) out.push([pts[i][0], pts[i][1]]);
  const e = at(pts, cum, s).P;
  if (dist(out[out.length - 1], e) > 1e-9) out.push(e);
  return out;
}

function ptSegDist(p, a, b) {
  const vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy;
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L2)) : 0;
  return Math.hypot(p[0] - a[0] - vx * t, p[1] - a[1] - vy * t);
}
const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
/** Hai đoạn cắt nhau thật sự (cắt chéo bên trong, không tính chạm đầu mút). */
function properCross(a, b, c, d) {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  return ((d1 > 1e-12 && d2 < -1e-12) || (d1 < -1e-12 && d2 > 1e-12)) && ((d3 > 1e-12 && d4 < -1e-12) || (d3 < -1e-12 && d4 > 1e-12));
}
function segSegDist(a, b, c, d) {
  if (properCross(a, b, c, d)) return 0;
  return Math.min(ptSegDist(a, c, d), ptSegDist(b, c, d), ptSegDist(c, a, b), ptSegDist(d, a, b));
}

/** Đa giác lồi giữ phần (X − P)·d ≤ 0 (Sutherland–Hodgman). */
function clipHalf(poly, P, d) {
  const out = [], f = q => (q[0] - P[0]) * d[0] + (q[1] - P[1]) * d[1];
  for (let i = 0; i < poly.length; i++) {
    const A = poly[i], B = poly[(i + 1) % poly.length], fa = f(A), fb = f(B);
    if (fa <= 0) out.push(A);
    if ((fa < 0 && fb > 0) || (fa > 0 && fb < 0)) { const t = fa / (fa - fb); out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]); }
  }
  return out;
}

function disc(x, y, r) {
  const o = [];
  for (let k = 0; k < DISC_SEG; k++) { const a = ((k + 0.37) / DISC_SEG) * Math.PI * 2; o.push([x + r * Math.cos(a), y + r * Math.sin(a)]); }
  return o;
}

/** Dải giữa hai độ lệch lo < hi (dương = trái) dọc pts → mảng Polygon (một tứ giác mỗi đoạn). */
function bandPieces(pts, lo, hi) {
  const A = offsetLine(pts, lo), B = offsetLine(pts, hi), out = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const q = [A[i], A[i + 1], B[i + 1], B[i]].map(([x, y]) => [mm(x), mm(y)]);
    if (Math.abs(ringArea(q)) < 1e-4) continue;
    out.push([closed(q)]);
  }
  return out;
}

// ---------------------------------------------------------------- nối lỗ vào vòng ngoài (keyhole)
/**
 * Vòng ngoài CCW + các lỗ → một vòng duy nhất: mỗi lỗ nối vào vòng bằng một cầu (đoạn ngắn nhất không cắt cạnh nào,
 * trung điểm nằm trong miền). Vòng kết quả có hai cạnh cầu trùng nhau (earcut xử lý được). Không tìm được cầu → null.
 */
function bridgeHoles(outer, holes) {
  let ring = outer.slice();
  const hs = holes.map(h => cleanRing(h)).filter(h => h.length >= 3).map(h => (ringArea(h) > 0 ? h.slice().reverse() : h));
  hs.sort((p, q) => Math.max(...q.map(v => v[0])) - Math.max(...p.map(v => v[0])));
  for (let hi = 0; hi < hs.length; hi++) {
    const h = hs[hi], rest = hs.slice(hi + 1);
    const rings = [ring, h, ...rest];
    const pairs = [];
    for (let i = 0; i < h.length; i++) for (let j = 0; j < ring.length; j++) pairs.push([i, j, dist(h[i], ring[j])]);
    pairs.sort((p, q) => p[2] - q[2]);
    let pick = null;
    for (const [i, j] of pairs) {
      const A = h[i], B = ring[j];
      let ok = true;
      for (const R of rings) {
        for (let k = 0, n = R.length; k < n && ok; k++) if (properCross(A, B, R[k], R[(k + 1) % n])) ok = false;
        if (!ok) break;
      }
      if (!ok) continue;
      const M = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
      if (dist(A, B) > 1e-9 && (!pointInRing(M[0], M[1], ring) || rings.slice(1).some(R => pointInRing(M[0], M[1], R)))) continue;
      pick = [i, j];
      break;
    }
    if (!pick) return null;
    const [i, j] = pick;
    ring = [...ring.slice(0, j + 1), ...h.slice(i), ...h.slice(0, i + 1), ring[j], ...ring.slice(j + 1)];
  }
  return ring;
}

// ---------------------------------------------------------------- dựng ngã giao
/** Cạnh dùng được: ≥ 2 điểm và dài > 1 mm (cạnh dài 0 không tính bậc, không cắt mặt giao lộ, không đoạn nối). */
const okPts = e => Array.isArray(e.pts) && e.pts.length >= 2 && cumOf(e.pts).at(-1) > 1e-3;

/** Lòng đường hợp lệ của cạnh (lech hữu hạn, rong > 0) kèm chỉ số GỐC trong `lanesByEdge.get(e.id)`. */
function validLanes(lanesByEdge, e) {
  const l = lanesByEdge && lanesByEdge.get(e.id);
  if (!Array.isArray(l)) return [];
  const out = [];
  l.forEach((lane, i) => { if (lane && Number.isFinite(lane.lech) && Number.isFinite(lane.rong) && lane.rong > 0) out.push({ lane, i }); });
  return out;
}

const bboxOf = ring => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of ring) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
};

/**
 * Mặt giao lộ, cắt lùi và thống kê cho mọi nút bậc ≥ 3.
 * @param {Map<string, Node>} nodes
 * @param {Edge[]} edges
 * @param {Map<string, Lane[]>} lanesByEdge lòng đường mỗi cạnh (có thể rỗng — hào: không cắt lùi, không tính bậc,
 *   không góp vào bán kính r, không cắt mặt giao lộ; cạnh dài 0 cũng vậy)
 * @param {{ lotPolys?: number[][][][], waterPolys?: number[][][][] }} [ctx] lô và mặt nước (mét cục bộ), mỗi đa giác =
 *   [vòng ngoài, ...lỗ] (vòng mở hoặc khép). Lô ∪ nước là vật cản: mặt giao lộ không phủ lên.
 * @returns {{ junctions: Junction[], cut: Map<string, { start:number, end:number }>,
 *   stats: { skipped:number, dropped:number, failedOps:number, saturated:number, junctions:number } }}
 *   `cut` có mục cho MỌI cạnh: `start`/`end` = khoảng cắt lùi (m dọc tim) ở đầu `a`/`b`, 0 nếu nút không có mặt giao lộ.
 *   `rings` = một vòng mỗi thành phần liên thông của mặt giao lộ chứa tâm nút hoặc đầu (chỗ cắt lùi) một lòng đường;
 *   `ring` = `rings[0]` (chứa tâm nút, không có thì lớn nhất). Mỗi vòng: vòng ngoài CCW, mở (không lặp điểm đầu),
 *   ≥ 3 điểm; lỗ (lô nằm trọn trong nút) đã nối vào vòng bằng cầu (không nối được → bỏ thành phần đó).
 *   `stats.skipped` = `dropped` (nút suy biến bị bỏ, cắt lùi về 0) + `failedOps` (phép đa giác lỗi số học phải lùi về
 *   cách dự phòng, hoặc thành phần bị bỏ vì không nối được lỗ). `saturated` = số nhánh có cắt lùi chạm r.
 *   Không bao giờ ném.
 */
export function buildJunctions(nodes, edges, lanesByEdge, ctx = {}) {
  const cut = new Map();
  const stats = { skipped: 0, dropped: 0, failedOps: 0, saturated: 0, junctions: 0 };
  for (const e of edges) cut.set(e.id, { start: 0, end: 0 });
  const lanesOf = e => validLanes(lanesByEdge, e).map(x => x.lane);

  // nhánh tại mỗi nút
  const inc = new Map(); // nodeId → [{ edge, end }]
  for (const e of edges) {
    if (!okPts(e)) continue;
    for (const end of ['a', 'b']) {
      const id = e[end];
      if (!inc.has(id)) inc.set(id, []);
      inc.get(id).push({ edge: e, end });
    }
  }

  // ---- pha 1: cắt lùi thô của từng nhánh ở nút bậc ≥ 3
  const plans = []; // { node, r, branches }
  for (const [id, list] of inc) {
    const node = nodes.get(id);
    if (!node) continue;
    const withLanes = list.filter(b => lanesOf(b.edge).length);
    if (withLanes.length < 3) continue;
    // bán kính chỉ theo nhánh có lòng đường (cạnh 0 lòng — hào — không phình r)
    let lg = 0;
    for (const { edge } of withLanes) lg = Math.max(lg, Number.isFinite(edge.logioi) && edge.logioi > 0 ? edge.logioi : DEF_LOGIOI);
    const r = lg / 2 + PAD;
    const branches = withLanes.map(({ edge, end }) => {
      const pts = end === 'a' ? edge.pts.map(p => [p[0], p[1]]) : edge.pts.slice().reverse().map(p => [p[0], p[1]]);
      const cum = cumOf(pts);
      const lanes = lanesOf(edge).map(lane => ({ o: end === 'a' ? lane.lech : -lane.lech, h: lane.rong / 2 }));
      return { edge, end, pts, cum, L: cum[cum.length - 1], lanes, cut: 0 };
    });
    const maxW = Math.max(...branches.flatMap(b => b.lanes.map(l => Math.abs(l.o) + l.h)));
    // khúc đầu (phía nút) của mọi lòng đường mỗi nhánh, để đo khoảng cách
    for (const b of branches) {
      const head = headOf(b.pts, b.cum, Math.min(b.L, r + 2 * maxW + 5));
      b.near = b.lanes.map(l => {
        const line = offsetLine(head, l.o), segs = [];
        for (let i = 1; i < line.length; i++) segs.push([line[i - 1], line[i]]);
        return { h: l.h, segs };
      });
    }
    branches.forEach((b, bi) => {
      const others = branches.flatMap((o, oi) => (oi === bi ? [] : o.near));
      const blocked = s => {
        const { P, d } = at(b.pts, b.cum, s), n = [-d[1], d[0]];
        for (const l of b.lanes) {
          const q0 = [P[0] + n[0] * (l.o - l.h), P[1] + n[1] * (l.o - l.h)], q1 = [P[0] + n[0] * (l.o + l.h), P[1] + n[1] * (l.o + l.h)];
          for (const m of others) for (const [u, v] of m.segs) if (segSegDist(q0, q1, u, v) <= m.h) return true;
        }
        return false;
      };
      const sMax = Math.min(r, b.L);
      let last = -1;
      for (let k = 0; k * STEP <= sMax + 1e-9; k++) if (blocked(k * STEP)) last = k * STEP;
      let c;
      if (last < 0) c = 0;
      else if (last + STEP > sMax) c = sMax;
      else {
        let lo = last, hi = last + STEP;
        for (let it = 0; it < BISECT; it++) { const m = (lo + hi) / 2; if (blocked(m)) lo = m; else hi = m; }
        c = hi;
      }
      b.cut = Math.min(sMax, Math.max(MIN_CUT, c));
      if (b.cut >= r - 1e-6) stats.saturated++;
    });
    plans.push({ node, r, branches });
  }

  // ---- pha 2: kẹp theo chiều dài cạnh (tổng hai đầu ≤ L)
  const raw = new Map(); // edge.id → { start, end }
  for (const p of plans) for (const b of p.branches) {
    const c = raw.get(b.edge.id) || { start: 0, end: 0 };
    if (b.end === 'a') c.start = b.cut; else c.end = b.cut;
    raw.set(b.edge.id, c);
  }
  for (const e of edges) {
    const c = raw.get(e.id);
    if (!c) continue;
    const L = cumOf(e.pts).at(-1);
    const sum = c.start + c.end;
    const k = sum > L ? L / sum : 1;
    const fl = v => Math.floor(v * k * 1000) / 1000;
    cut.set(e.id, { start: fl(c.start), end: fl(c.end) });
  }

  // ---- pha 3: đa giác mặt giao lộ
  const obs = [...(ctx.lotPolys || []), ...(ctx.waterPolys || [])]
    .filter(p => Array.isArray(p) && p[0] && p[0].length >= 3)
    .map(p => ({ poly: polyOf(p), bb: bboxOf(p[0]) }));
  const junctions = [];
  for (const { node, r, branches } of plans) {
    for (const b of branches) { const c = cut.get(b.edge.id); b.cut = b.end === 'a' ? c.start : c.end; }
    let rings = null;
    try { rings = junctionRings(node, r, branches, obs, junctions, stats); } catch { stats.failedOps++; rings = null; }
    if (!rings) {
      stats.dropped++;
      for (const b of branches) { const c = cut.get(b.edge.id); if (b.end === 'a') c.start = 0; else c.end = 0; }
      continue;
    }
    junctions.push({ id: node.id, x: node.x, y: node.y, r, ring: rings[0], rings });
  }
  stats.junctions = junctions.length;
  stats.skipped = stats.dropped + stats.failedOps;
  return { junctions, cut, stats };
}

/** Bao lồi (Andrew), CCW, không lặp điểm đầu. */
function convexHull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 1e-12) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 1e-12) up.pop(); up.push(q); }
  lo.pop(); up.pop();
  return lo.concat(up);
}

/**
 * Bao lồi các mặt cắt đầu lòng đường (bốn góc… mỗi lòng ở chỗ cắt lùi) + tâm nút, nới HULL_MARGIN m (mỗi điểm thay
 * bằng bát giác ngoại tiếp vòng tròn bán kính HULL_MARGIN). Mặt giao lộ không ra ngoài vùng này → nền trống bên kia mép
 * ngoài lòng đường đi thẳng (phía không có lô của ngã ba) không bị trải nhựa.
 */
function laneHull(C, branches) {
  const pts = [], R = HULL_MARGIN / Math.cos(Math.PI / 8);
  const add = q => { for (let k = 0; k < 8; k++) { const a = ((k + 0.5) / 8) * Math.PI * 2; pts.push([q[0] + R * Math.cos(a), q[1] + R * Math.sin(a)]); } };
  add(C);
  for (const b of branches) {
    const { P, d } = at(b.pts, b.cum, b.cut), n = [-d[1], d[0]];
    for (const l of b.lanes) for (const o of [l.o - l.h, l.o + l.h]) add([P[0] + n[0] * o, P[1] + n[1] * o]);
  }
  return convexHull(pts);
}

/**
 * Điểm đầu lòng đường (mặt cắt ở chỗ cắt lùi, lùi 0,25 m vào phía nút; 5 điểm ngang lòng) của mỗi lòng mỗi nhánh.
 * Thành phần mặt giao lộ chứa ít nhất một điểm này là phần khép đầu một lòng đường → phải giữ.
 */
function laneHeads(branches) {
  const out = [];
  for (const b of branches) {
    const { P, d } = at(b.pts, b.cum, Math.max(0, b.cut - 0.25)), n = [-d[1], d[0]];
    for (const l of b.lanes) {
      const g = [];
      for (const t of [0, -0.4, 0.4, -0.8, 0.8]) { const o = l.o + t * l.h; g.push([P[0] + n[0] * o, P[1] + n[1] * o]); }
      out.push(g);
    }
  }
  return out;
}

/**
 * Một mặt giao lộ → các vòng ngoài CCW mở (một vòng mỗi thành phần liên thông chứa tâm nút hoặc đầu một lòng đường;
 * vòng chứa tâm nút, không có thì lớn nhất, đứng đầu), hoặc null nếu suy biến.
 */
function junctionRings(node, r, branches, obs, done, stats) {
  const C = [node.x, node.y];
  // đĩa ∩ nửa mặt phẳng phía nút ở chỗ cắt lùi mỗi nhánh ∩ bao lồi đầu lòng đường (nới)
  let hull = disc(C[0], C[1], r);
  for (const b of branches) {
    const { P, d } = at(b.pts, b.cum, b.cut);
    hull = clipHalf(hull, P, d);
    if (hull.length < 3) break;
  }
  const H = laneHull(C, branches);
  for (let i = 0; i < H.length && hull.length >= 3; i++) {
    const A = H[i], B = H[(i + 1) % H.length], L = dist(A, B);
    if (L < 1e-9) continue;
    hull = clipHalf(hull, A, [(B[1] - A[1]) / L, -(B[0] - A[0]) / L]); // pháp tuyến ngoài của cạnh CCW
  }
  const pieces = [];
  if (hull.length >= 3 && Math.abs(ringArea(hull)) > 1e-6) pieces.push([closed(hull.map(([x, y]) => [mm(x), mm(y)]))]);
  // khúc lòng đường bị cắt lùi (0…cut) → đầu đường khít mép đa giác
  for (const b of branches) {
    if (b.cut <= 1e-6) continue;
    const head = headOf(b.pts, b.cum, b.cut);
    for (const l of b.lanes) pieces.push(...bandPieces(head, l.o - l.h, l.o + l.h));
  }
  if (!pieces.length) return null;
  let mp = unionAll(pieces);
  stats.failedOps += unionAll.skipped;

  // trừ lô ∪ nước gần nút
  const reach = r + Math.max(0, ...branches.flatMap(b => b.lanes.map(l => Math.abs(l.o) + l.h))) + 1;
  const box = [C[0] - reach, C[1] - reach, C[0] + reach, C[1] + reach];
  const local = obs.filter(o => !(o.bb[2] < box[0] || o.bb[0] > box[2] || o.bb[3] < box[1] || o.bb[1] > box[3]));
  if (mp.length && local.length) {
    const O = unionAll(local.map(o => o.poly));
    stats.failedOps += unionAll.skipped;
    const res = safeOp('difference', mp, O);
    if (res !== mp) mp = res;
    else {
      // hỏng khi trừ cả khối → trừ từng vật cản; vật cản nào vẫn hỏng thì bỏ qua (đếm)
      stats.failedOps++;
      for (const o of local) {
        if (!mp.length) break;
        const r2 = safeOp('difference', mp, o.poly);
        if (r2 === mp) stats.failedOps++; else mp = r2;
      }
    }
  }
  // trừ mặt giao lộ đã dựng gần đó (không chồng hai lớp)
  for (const j of done) {
    if (!mp.length) break;
    if (dist(C, [j.x, j.y]) > r + j.r + 2 * reach) continue;
    for (const jr of j.rings) {
      if (!mp.length) break;
      const r2 = safeOp('difference', mp, [closed(jr)]);
      if (r2 === mp) stats.failedOps++; else mp = r2;
    }
  }
  if (!mp.length) return null;

  // giữ mọi thành phần chứa tâm nút hoặc đầu một lòng đường (nước/hào chia đôi mặt giao lộ → cả hai bên đều khép đầu đường)
  const heads = laneHeads(branches);
  const out = [];
  for (const comp of mp) {
    const hasC = pointInPolygon(C[0], C[1], comp);
    if (!hasC && !heads.some(g => g.some(([x, y]) => pointInPolygon(x, y, comp)))) continue;
    let outer = cleanRing(comp[0].map(([x, y]) => [mm(x), mm(y)]));
    if (ringArea(outer) < 0) outer.reverse();
    if (comp.length > 1) {
      const holes = comp.slice(1).map(h => h.map(([x, y]) => [mm(x), mm(y)]));
      const br = bridgeHoles(outer, holes);
      // không nối được lỗ → bỏ cả thành phần (không trả vòng phủ lên lô đảo)
      if (!br) { stats.failedOps++; continue; }
      outer = br;
    }
    outer = cleanRing(outer);
    if (outer.length < 3 || ringArea(outer) < MIN_AREA) continue;
    out.push({ outer, hasC, area: ringArea(outer) });
  }
  if (!out.length) return null;
  out.sort((p, q) => (q.hasC - p.hasC) || (q.area - p.area));
  return out.map(o => o.outer);
}

/**
 * Đoạn nối xe qua nút: mỗi lòng đường của mỗi nhánh → đoạn thẳng từ đầu lòng phía nút (điểm cuối
 * `offsetLine(edge.pts, lane.lech)` gần nút) tới tâm nút. Mạng xe dùng `pts` đầy đủ của lòng đường (không cắt lùi).
 * Mã nút đầu lòng = `'<edgeId>:<laneIndex>:<a|b>'` (Task 6 đặt cùng mã cho đầu lòng đường để hai đoạn nối nhau).
 * @param {Junction} junction @param {Edge[]} edges @param {Map<string, Lane[]>} lanesByEdge
 * @returns {Connector[]}
 */
export function connectors(junction, edges, lanesByEdge) {
  const out = [];
  for (const e of edges) {
    if (!okPts(e)) continue;
    const lanes = validLanes(lanesByEdge, e); // cùng bộ lọc với buildJunctions; laneIndex = chỉ số gốc
    if (!lanes.length) continue;
    for (const end of ['a', 'b']) {
      if (e[end] !== junction.id) continue;
      lanes.forEach(({ lane, i: laneIndex }) => {
        const line = offsetLine(e.pts, lane.lech);
        const p = end === 'a' ? line[0] : line[line.length - 1];
        out.push({
          pts: [[p[0], p[1]], [junction.x, junction.y]],
          nodes: [`${e.id}:${laneIndex}:${end}`, junction.id],
          width: lane.rong,
          oneway: false, drivable: true, connector: true,
          laneRef: { edge: e.id, laneIndex },
        });
      });
    }
  }
  return out;
}
