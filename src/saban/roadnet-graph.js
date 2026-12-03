// Mạng tim đường sạch cho sa bàn — module THUẦN (không THREE/DOM/fs), toạ độ mét cục bộ (x Đông, y Bắc).
// Vào: các tim đường thô (nhiều tim chồng nhau ở khúc cua, đầu hở 15–50 m). Ra: đồ thị nút–cạnh liền mạch.
// Thứ tự: (1) gộp tim song song  (2) cắt tại giao điểm / đầu mút chạm  (3) gộp nút sát nhau  (4) nối đầu hở.
import { distToSegment, polylineLength } from '../geo.js';

/** @typedef {{ id:string, x:number, y:number }} Node */
/** @typedef {{ id:string, tim:number, a:string, b:string, pts:number[][], logioi:number|null }} Edge */

const SNAP = 1.5;        // đầu mút / giao điểm trong ngưỡng này coi là một nút (như roadsFromLines)
const SAMPLE = 2;        // bước lấy mẫu khi so tim song song (m)
const MIN_PIECE = 2;     // phần tim còn lại ngắn hơn thế thì bỏ (m)

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function dedupe(pts) {
  const out = [];
  for (const p of pts) if (!out.length || dist(out[out.length - 1], p) > 1e-6) out.push([p[0], p[1]]);
  return out;
}

function cumLen(pts) {
  const c = [0];
  for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + dist(pts[i], pts[i - 1]));
  return c;
}

/** Điểm gần nhất trên polyline: { d, q, i (đoạn pts[i]→pts[i+1]), t, s (độ dài cung nếu có cum) }. */
function project(P, pts, cum) {
  let best = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((P[0] - a[0]) * dx + (P[1] - a[1]) * dy) / l2)) : 0;
    const q = [a[0] + dx * t, a[1] + dy * t], d = dist(q, P);
    if (!best || d < best.d) best = { d, q, i, t, s: cum ? cum[i] + t * (cum[i + 1] - cum[i]) : 0 };
  }
  return best;
}

function distToLine(P, pts) {
  let d = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) d = Math.min(d, distToSegment(P[0], P[1], pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]));
  return d;
}

function pointAt(pts, cum, s) {
  if (s <= 0) return [pts[0][0], pts[0][1]];
  const n = pts.length;
  if (s >= cum[n - 1]) return [pts[n - 1][0], pts[n - 1][1]];
  let i = 1;
  while (cum[i] < s) i++;
  const k = (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
  return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k];
}

/** Đoạn con của polyline theo độ dài cung [s0, s1]. */
function subLine(pts, cum, s0, s1) {
  const out = [pointAt(pts, cum, s0)];
  for (let i = 1; i < pts.length - 1; i++) if (cum[i] > s0 + 1e-6 && cum[i] < s1 - 1e-6) out.push([pts[i][0], pts[i][1]]);
  out.push(pointAt(pts, cum, s1));
  return out;
}

const bboxOf = pts => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  return [x0, y0, x1, y1];
};
const bboxHit = (a, b, m) => a[0] - m <= b[2] && b[0] - m <= a[2] && a[1] - m <= b[3] && b[1] - m <= a[3];

// ---------------------------------------------------------------- (1) gộp tim song song
/**
 * Cắt khỏi tim ngắn S các đoạn liên tục nằm ≤ mergeDist so với tim dài L và dài ≥ mergeLen.
 * Trả null nếu không có đoạn nào; ngược lại danh sách tim còn lại (đã nối đầu cắt vào L).
 */
function cutParallel(S, L, mergeDist, mergeLen) {
  const cum = S.cum, len = cum[cum.length - 1];
  const ss = [];
  for (let s = 0; s < len; s += SAMPLE) ss.push(s);
  ss.push(len);
  const near = ss.map(s => distToLine(pointAt(S.pts, cum, s), L.pts) <= mergeDist);
  const runs = [];
  for (let k = 0; k < ss.length;) {
    if (!near[k]) { k++; continue; }
    let e = k;
    while (e + 1 < ss.length && near[e + 1]) e++;
    if (ss[e] - ss[k] >= mergeLen) runs.push([ss[k], ss[e]]);
    k = e + 1;
  }
  if (!runs.length) return null;
  const spans = []; // [s0, s1, nốiĐầu, nốiCuối]
  let cur = 0, curConn = false;
  for (const [a, b] of runs) {
    if (a - cur >= MIN_PIECE) spans.push([cur, a, curConn, true]);
    cur = b; curConn = true;
  }
  if (len - cur >= MIN_PIECE) spans.push([cur, len, curConn, false]);
  return spans.map(([s0, s1, c0, c1]) => {
    const pts = subLine(S.pts, cum, s0, s1);
    if (c0) pts.unshift(project(pts[0], L.pts).q);
    if (c1) pts.push(project(pts[pts.length - 1], L.pts).q);
    return mkLine(S.tim, pts, S.logioi);
  });
}

function mkLine(tim, pts, logioi) {
  const p = dedupe(pts);
  return { tim, pts: p, logioi, cum: cumLen(p), bb: bboxOf(p) };
}

function mergeParallel(lines, o, stats) {
  const work = lines.map(l => mkLine(l.tim, l.pts, l.logioi ?? null)).filter(l => l.pts.length >= 2);
  let alive = work.slice();
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < alive.length; i++) for (let j = i + 1; j < alive.length; j++) {
      const A = alive[i], B = alive[j];
      if (!bboxHit(A.bb, B.bb, o.mergeDist)) continue;
      const [S, L] = A.cum.at(-1) < B.cum.at(-1) ? [A, B] : [B, A];
      const pieces = cutParallel(S, L, o.mergeDist, o.mergeLen);
      if (!pieces) continue;
      L.logioi = Math.max(L.logioi ?? -Infinity, S.logioi ?? -Infinity);
      if (!Number.isFinite(L.logioi)) L.logioi = null;
      alive = alive.filter(x => x !== S).concat(pieces.filter(p => p.pts.length >= 2));
      stats.merged++;
      changed = true;
      break outer;
    }
  }
  return alive;
}

// ---------------------------------------------------------------- (2) cắt tại giao điểm / đầu mút chạm
function segHit(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + r[0] * t, a[1] + r[1] * t] : null;
}

function splitLines(lines) {
  const cuts = lines.map(() => []);
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const A = lines[i], B = lines[j];
    if (!bboxHit(A.bb, B.bb, SNAP)) continue;
    for (let a = 1; a < A.pts.length; a++) for (let b = 1; b < B.pts.length; b++) {
      const q = segHit(A.pts[a - 1], A.pts[a], B.pts[b - 1], B.pts[b]);
      if (q) { cuts[i].push(q); cuts[j].push(q); }
    }
    for (const [P, Q, qi, pi] of [[A, B, j, i], [B, A, i, j]]) for (const e of [P.pts[0], P.pts.at(-1)]) {
      const pr = project(e, Q.pts);
      if (pr && pr.d < SNAP) { cuts[qi].push(pr.q); cuts[pi].push(pr.q); }
    }
  }
  const nodes = [];
  const nodeOf = q => {
    for (let k = 0; k < nodes.length; k++) if (dist(nodes[k], q) < SNAP) return k;
    nodes.push([q[0], q[1]]);
    return nodes.length - 1;
  };
  const edges = [];
  lines.forEach((ln, li) => {
    const L = ln.cum.at(-1);
    // điểm dừng { nút, độ dài cung }; vòng kín có hai dừng cùng nút ở s = 0 và s = L → cạnh a === b được giữ
    const arr = [];
    const addStop = (k, s) => { if (!arr.some(x => x.k === k && Math.abs(x.s - s) < SNAP)) arr.push({ k, s }); };
    for (const q of cuts[li]) addStop(nodeOf(q), project(q, ln.pts, ln.cum).s);
    for (const [e, s] of [[ln.pts[0], 0], [ln.pts.at(-1), L]]) {
      if (!arr.some(x => Math.abs(x.s - s) < SNAP)) addStop(nodeOf(e), s);
    }
    arr.sort((x, y) => x.s - y.s);
    for (let m = 1; m < arr.length; m++) {
      const s0 = arr[m - 1], s1 = arr[m];
      if (s1.s - s0.s < 1) continue;
      const pts = [nodes[s0.k].slice()];
      for (let i = 1; i < ln.pts.length - 1; i++) if (ln.cum[i] > s0.s + 0.5 && ln.cum[i] < s1.s - 0.5) pts.push(ln.pts[i]);
      pts.push(nodes[s1.k].slice());
      if (s0.k === s1.k && polylineLength(pts) < 3) continue;
      edges.push({ tim: ln.tim, logioi: ln.logioi, a: s0.k, b: s1.k, pts });
    }
  });
  return { nodes, edges };
}

// ---------------------------------------------------------------- (3) gộp nút
/**
 * Ngưỡng gộp nút theo lộ giới lớn nhất đi vào: max(nodeMin, 0,6 × lg) nhưng không quá nodeMax. Gộp kéo đầu cạnh về tâm
 * cụm — trục 103 m cho ngưỡng 62 m sẽ nuốt ba đường song song cắt trục cách nhau 45 m (Sông Khoai: tim 1/2, ĐT 338, tim 3/6)
 * và kéo lệch cả cạnh dài 900 m tới 46–58 m khỏi tim thô (lòng đường rơi xuống kênh). nodeMax = khoảng cách tối thiểu giữa
 * hai ngã giao (spec §8, 25 m): nút gần hơn vẫn gộp, xa hơn là ngã giao riêng.
 */
const mergeThr = (o, lg) => Math.max(o.nodeMin, Math.min(o.nodeMax, 0.6 * (lg || 0)));

function mergeNodes(g, o, stats) {
  const { nodes, edges } = g, n = nodes.length;
  const deg = new Array(n).fill(0), lg = new Array(n).fill(0);
  for (const e of edges) for (const k of [e.a, e.b]) { deg[k]++; lg[k] = Math.max(lg[k], e.logioi || 0); }
  const thr = lg.map(v => mergeThr(o, v));
  const parent = nodes.map((_, i) => i);
  const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (deg[i] < 2 || deg[j] < 2 || Math.max(deg[i], deg[j]) < 3) continue;
    if (dist(nodes[i], nodes[j]) < Math.max(thr[i], thr[j])) parent[find(i)] = find(j);
  }
  const sum = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(i), s = sum.get(r) || { x: 0, y: 0, c: 0 };
    s.x += nodes[i][0]; s.y += nodes[i][1]; s.c++;
    sum.set(r, s);
  }
  const idx = new Map(), out = [];
  for (const [r, s] of sum) { idx.set(r, out.length); out.push([s.x / s.c, s.y / s.c]); if (s.c > 1) stats.nodesMerged += s.c - 1; }
  const outEdges = [];
  for (const e of edges) {
    const ra = find(e.a), rb = find(e.b), a = idx.get(ra), b = idx.get(rb);
    if (a === b && e.a !== e.b) continue; // cạnh nối hai nút vừa gộp → co lại thành điểm, bỏ
    const pts = e.pts.map(p => [p[0], p[1]]);
    pts[0] = out[a].slice(); pts[pts.length - 1] = out[b].slice();
    outEdges.push({ tim: e.tim, logioi: e.logioi, a, b, pts });
  }
  return { nodes: out, edges: dedupeParallelEdges(outEdges, o) };
}

/** Hai cạnh cùng cặp nút, hình học trùng (≤ mergeDist) → giữ cạnh dài, lộ giới lấy max. */
function dedupeParallelEdges(edges, o) {
  const dead = new Set();
  for (let i = 0; i < edges.length; i++) for (let j = i + 1; j < edges.length; j++) {
    const A = edges[i], B = edges[j];
    if (dead.has(i) || dead.has(j) || A.a === A.b || B.a === B.b) continue;
    if (!((A.a === B.a && A.b === B.b) || (A.a === B.b && A.b === B.a))) continue;
    const [S, L, si] = polylineLength(A.pts) < polylineLength(B.pts) ? [A, B, i] : [B, A, j];
    const cum = cumLen(S.pts), len = cum.at(-1);
    let ok = true;
    for (let s = 0; s <= len + 1e-9 && ok; s += SAMPLE) ok = distToLine(pointAt(S.pts, cum, s), L.pts) <= o.mergeDist;
    if (!ok) continue;
    const m = Math.max(L.logioi ?? -Infinity, S.logioi ?? -Infinity);
    L.logioi = Number.isFinite(m) ? m : null;
    dead.add(si);
  }
  return edges.filter((_, i) => !dead.has(i));
}

// ---------------------------------------------------------------- (4) nối đầu hở
function ringDistance(P, ring) {
  let d = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    d = Math.min(d, distToSegment(P[0], P[1], a[0], a[1], b[0], b[1]));
  }
  return d;
}

function inRing(P, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > P[1]) !== (b[1] > P[1]) && P[0] < ((b[0] - a[0]) * (P[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

function closeGaps(g, o, stats) {
  const { nodes, edges } = g;
  const degOf = k => { let d = 0; for (const e of edges) { if (e.a === k) d++; if (e.b === k) d++; } return d; };
  const cosMax = Math.cos((o.gapAngle * Math.PI) / 180);
  const n0 = nodes.length;
  for (let k = 0; k < n0; k++) {
    if (degOf(k) !== 1) continue;
    const own = edges.find(e => e.a === k || e.b === k);
    const P = nodes[k];
    if (o.areaRing && o.areaRing.length >= 3 && (!inRing(P, o.areaRing) || ringDistance(P, o.areaRing) <= o.edgeMargin)) continue;
    // hướng đầu mút: từ điểm áp chót (đủ xa) ra đầu
    const op = own.a === k ? own.pts : own.pts.slice().reverse();
    let dir = null;
    for (let i = 1; i < op.length; i++) if (dist(op[i], P) > 0.5) { dir = [(P[0] - op[i][0]) / dist(op[i], P), (P[1] - op[i][1]) / dist(op[i], P)]; break; }
    if (!dir) continue;
    let best = null;
    for (const e of edges) {
      if (e === own) continue;
      const pr = project(P, e.pts);
      if (!pr || pr.d > o.gapMax) continue;
      if (pr.d > 1e-6) {
        const cos = ((pr.q[0] - P[0]) * dir[0] + (pr.q[1] - P[1]) * dir[1]) / pr.d;
        if (cos < cosMax) continue;
      }
      if (!best || pr.d < best.pr.d) best = { e, pr };
    }
    if (!best) {
      // không tim nào trong nón hướng: đầu hở sát một nút bậc ≥ 3 (≤ hubGap, lệch hướng ≤ hubAngle) → nối thẳng vào nút đó.
      // Tim quy hoạch hay dừng vài chục mét trước ngã giao mà nó thuộc về và uốn chéo vào (Sông Khoai: tim 1 dừng 26 m trước
      // ngã tim 5/13, lệch 46°).
      const cosHub = Math.cos((o.hubAngle * Math.PI) / 180);
      let hb = null;
      for (let h = 0; h < nodes.length; h++) {
        if (h === k || degOf(h) < 3 || own.a === h || own.b === h) continue;
        const d = dist(nodes[h], P);
        if (d > o.hubGap || d < 1e-6) continue;
        if (((nodes[h][0] - P[0]) * dir[0] + (nodes[h][1] - P[1]) * dir[1]) / d < cosHub) continue;
        if (!hb || d < hb.d) hb = { h, d };
      }
      if (hb) {
        edges.push({ tim: own.tim, logioi: own.logioi, a: k, b: hb.h, pts: [[P[0], P[1]], nodes[hb.h].slice()] });
        stats.gapsClosed++;
      }
      continue;
    }
    const { e, pr } = best;
    // điểm chiếu nằm trong ngưỡng gộp nút của một nút bậc ≥ 3 sẵn có → bám vào nút đó, không tạo nút giao sát bên
    let hub = null;
    for (let h = 0; h < nodes.length; h++) {
      if (degOf(h) < 3) continue;
      let lg = 0;
      for (const x of edges) if (x.a === h || x.b === h) lg = Math.max(lg, x.logioi || 0);
      const d = dist(nodes[h], pr.q);
      if (d < mergeThr(o, lg) && (!hub || d < hub.d)) hub = { h, d };
    }
    let target;
    if (hub) target = hub.h;
    else if (dist(nodes[e.a], pr.q) <= SNAP) target = e.a;
    else if (dist(nodes[e.b], pr.q) <= SNAP) target = e.b;
    else {
      target = nodes.length;
      nodes.push([pr.q[0], pr.q[1]]);
      const first = e.pts.slice(0, pr.i + 1).concat([[pr.q[0], pr.q[1]]]);
      const second = [[pr.q[0], pr.q[1]]].concat(e.pts.slice(pr.i + 1));
      const b0 = e.b;
      e.b = target; e.pts = first;
      edges.push({ tim: e.tim, logioi: e.logioi, a: target, b: b0, pts: second });
    }
    edges.push({ tim: own.tim, logioi: own.logioi, a: k, b: target, pts: [[P[0], P[1]], nodes[target].slice()] });
    stats.gapsClosed++;
  }
}

// ---------------------------------------------------------------- vào/ra
/**
 * @param {{ tim:number, pts:number[][], logioi:number|null }[]} lines
 * @param {{ areaRing?:number[][], mergeDist?:number, mergeLen?:number, nodeMin?:number, nodeMax?:number, gapMax?:number,
 *   gapAngle?:number, hubGap?:number, hubAngle?:number, edgeMargin?:number }} [opts]
 * @returns {{ nodes: Map<string, Node>, edges: Edge[], stats: { merged:number, nodesMerged:number, gapsClosed:number } }}
 */
export function cleanNetwork(lines, opts = {}) {
  const o = { areaRing: null, mergeDist: 8, mergeLen: 20, nodeMin: 12, nodeMax: 25, gapMax: 60, gapAngle: 35, hubGap: 30, hubAngle: 60, edgeMargin: 30, ...opts };
  const stats = { merged: 0, nodesMerged: 0, gapsClosed: 0 };
  const merged = mergeParallel(lines, o, stats);
  let g = splitLines(merged);
  g = mergeNodes(g, o, stats);
  closeGaps(g, o, stats);
  // đánh số lại n0.., e0.. theo thứ tự xuất hiện; bỏ nút không còn cạnh
  const nodes = new Map(), remap = new Map(), edges = [];
  const idOf = k => {
    if (!remap.has(k)) { const id = 'n' + remap.size; remap.set(k, id); nodes.set(id, { id, x: g.nodes[k][0], y: g.nodes[k][1] }); }
    return remap.get(k);
  };
  for (const e of g.edges) {
    const a = idOf(e.a), b = idOf(e.b);
    const pts = e.pts.map(p => [p[0], p[1]]);
    pts[0] = [nodes.get(a).x, nodes.get(a).y];
    pts[pts.length - 1] = [nodes.get(b).x, nodes.get(b).y];
    edges.push({ id: 'e' + edges.length, tim: e.tim, a, b, pts, logioi: e.logioi ?? null });
  }
  return { nodes, edges, stats };
}
