// Xử lý raster cho bản đồ quy hoạch:
//  - planZone: khép các khe đường giữa các lô (đóng hình thái học) để có vùng quy hoạch liền khối và đường bao của nó;
//  - planRoads: dò tim đường từ khe giữa các lô (làm mảnh / thinning), đo bề rộng bằng biến đổi khoảng cách.
import { Occupancy } from './infill.js';

// ---------- tiện ích raster ----------
/** Khoảng cách chamfer 3-4 (đơn vị: ô) tới ô gần nhất có mask[k] === target. */
function chamfer(mask, w, h, target) {
  const INF = 1e9, d = new Float32Array(w * h);
  for (let k = 0; k < d.length; k++) d[k] = mask[k] === target ? 0 : INF;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const k = j * w + i; let v = d[k];
    if (v === 0) continue;
    if (i > 0) v = Math.min(v, d[k - 1] + 3);
    if (j > 0) { v = Math.min(v, d[k - w] + 3); if (i > 0) v = Math.min(v, d[k - w - 1] + 4); if (i < w - 1) v = Math.min(v, d[k - w + 1] + 4); }
    d[k] = v;
  }
  for (let j = h - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) {
    const k = j * w + i; let v = d[k];
    if (v === 0) continue;
    if (i < w - 1) v = Math.min(v, d[k + 1] + 3);
    if (j < h - 1) { v = Math.min(v, d[k + w] + 3); if (i < w - 1) v = Math.min(v, d[k + w + 1] + 4); if (i > 0) v = Math.min(v, d[k + w - 1] + 4); }
    d[k] = v;
  }
  for (let k = 0; k < d.length; k++) d[k] /= 3;
  return d;
}

/** Tô loang từ biên trên các ô có mask[k] === v; trả mảng đánh dấu 1 = tới được. */
function floodFromBorder(mask, w, h, v) {
  const seen = new Uint8Array(w * h), st = [];
  const push = k => { if (!seen[k] && mask[k] === v) { seen[k] = 1; st.push(k); } };
  for (let i = 0; i < w; i++) { push(i); push((h - 1) * w + i); }
  for (let j = 0; j < h; j++) { push(j * w); push(j * w + w - 1); }
  while (st.length) {
    const k = st.pop(), i = k % w, j = (k / w) | 0;
    if (i > 0) push(k - 1); if (i < w - 1) push(k + 1); if (j > 0) push(k - w); if (j < h - 1) push(k + w);
  }
  return seen;
}

function largestComponent(mask, w, h) {
  const lab = new Int32Array(w * h);
  let best = 0, bestSize = 0, n = 0;
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || lab[s]) continue;
    n++; let size = 0;
    const st = [s]; lab[s] = n;
    while (st.length) {
      const k = st.pop(); size++;
      const i = k % w, j = (k / w) | 0;
      for (const q of [i > 0 ? k - 1 : -1, i < w - 1 ? k + 1 : -1, j > 0 ? k - w : -1, j < h - 1 ? k + w : -1]) {
        if (q >= 0 && mask[q] && !lab[q]) { lab[q] = n; st.push(q); }
      }
    }
    if (size > bestSize) { bestSize = size; best = n; }
  }
  const out = new Uint8Array(w * h);
  for (let k = 0; k < out.length; k++) out[k] = lab[k] === best ? 1 : 0;
  return out;
}

/** Dò biên ngoài (Moore) của một khối; trả danh sách tâm ô [i, j]. */
function traceBoundary(mask, w, h) {
  let start = -1;
  for (let k = 0; k < mask.length; k++) if (mask[k]) { start = k; break; }
  if (start < 0) return [];
  const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const on = (i, j) => i >= 0 && j >= 0 && i < w && j < h && mask[j * w + i];
  let ci = start % w, cj = (start / w) | 0, dir = 7;
  const pts = [[ci, cj]];
  const si = ci, sj = cj;
  for (let guard = 0; guard < w * h * 4; guard++) {
    let found = false;
    for (let t = 0; t < 8; t++) {
      const d = (dir + 6 + t) % 8; // bắt đầu từ hướng "trái" so với hướng cũ
      const ni = ci + dirs[d][0], nj = cj + dirs[d][1];
      if (on(ni, nj)) { ci = ni; cj = nj; dir = d; found = true; break; }
    }
    if (!found) break;
    if (ci === si && cj === sj) break;
    pts.push([ci, cj]);
  }
  return pts;
}

function chaikin(pts) {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop();
    let md = 0, mi = -1;
    const ax = pts[a][0], ay = pts[a][1], bx = pts[b][0], by = pts[b][1];
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1e-9;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / L;
      if (d > md) { md = d; mi = i; }
    }
    if (md > tol && mi > 0) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/**
 * Vùng quy hoạch liền khối từ các lô (toạ độ mét). D: nửa bề rộng khe cần khép (m).
 * Trả { occ (1 = trong vùng), parcels (1 = thuộc lô), ring (đường bao, mét) }.
 */
export function planZone(rings, bb, { D = 30, maxCells = 6e6, allRings = null } = {}) {
  const res = Math.max(2, Math.sqrt(((bb[2] - bb[0]) + 2 * D + 20) * ((bb[3] - bb[1]) + 2 * D + 20) / maxCells));
  const pad = [bb[0] - D - 10, bb[1] - D - 10, bb[2] + D + 10, bb[3] + D + 10];
  const par = new Occupancy(pad, res);
  par.a.fill(0);
  for (const rg of rings) par.fill(rg, 1);
  const { w, h } = par;
  const dIn = chamfer(par.a, w, h, 1);
  const dil = new Uint8Array(w * h);
  for (let k = 0; k < dil.length; k++) dil[k] = dIn[k] * res <= D ? 1 : 0;
  const outside = floodFromBorder(dil, w, h, 0);
  const dOut = chamfer(outside, w, h, 1);
  const zone = new Uint8Array(w * h);
  for (let k = 0; k < zone.length; k++) zone[k] = dOut[k] * res > D - res ? 1 : 0;
  const main = largestComponent(zone, w, h);
  const occ = new Occupancy(pad, res); occ.a = main;
  if (allRings) { par.a.fill(0); for (const rg of allRings) par.fill(rg, 1); } // khe = không thuộc lô nào (kể cả sông)
  const cells = traceBoundary(main, w, h);
  const ring = simplify(cells.map(([i, j]) => [par.x0 + (i + 0.5) * res, par.y0 + (j + 0.5) * res]), res * 1.5);
  return { occ, parcels: par, ring, res };
}

/**
 * Tim đường quy hoạch trong khe giữa các lô.
 * zone: kết quả planZone; inside(x, y): còn trong khu vẽ. Trả mảng đường dạng giống đường OSM.
 */
export function planRoads(zone, inside, { minWidth = 7, spur = 45 } = {}) {
  const { occ, parcels, res } = zone;
  const w = occ.w, h = occ.h;
  const gap = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const k = j * w + i;
    if (occ.a[k] && !parcels.a[k] && inside(occ.x0 + (i + 0.5) * res, occ.y0 + (j + 0.5) * res)) gap[k] = 1;
  }
  const dist = chamfer(gap, w, h, 0); // khoảng cách tới mép khe (ô)

  // làm mảnh Zhang–Suen
  const sk = gap.slice();
  const nb = k => [sk[k - w], sk[k - w + 1], sk[k + 1], sk[k + w + 1], sk[k + w], sk[k + w - 1], sk[k - 1], sk[k - w - 1]];
  let changed = true, iter = 0;
  while (changed && iter++ < 60) {
    changed = false;
    for (const step of [0, 1]) {
      const del = [];
      for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) {
        const k = j * w + i;
        if (!sk[k]) continue;
        const p = nb(k);
        const B = p.reduce((s, v) => s + v, 0);
        if (B < 2 || B > 6) continue;
        let A = 0; for (let t = 0; t < 8; t++) if (!p[t] && p[(t + 1) % 8]) A++;
        if (A !== 1) continue;
        if (step === 0 ? (p[0] * p[2] * p[4] || p[2] * p[4] * p[6]) : (p[0] * p[2] * p[6] || p[0] * p[4] * p[6])) continue;
        del.push(k);
      }
      if (del.length) { changed = true; for (const k of del) sk[k] = 0; }
    }
  }

  // đồ thị: nút = ô có số láng giềng != 2
  const N8 = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];
  const pdeg = k => { let c = 0; for (const o of N8) if (sk[k + o]) c++; return c; };
  const isNode = new Uint8Array(w * h);
  for (let k = w + 1; k < w * (h - 1) - 1; k++) if (sk[k] && pdeg(k) !== 2) isNode[k] = 1;
  // gom các ô nút sát nhau thành một nút
  const nodeId = new Int32Array(w * h).fill(-1);
  let nNodes = 0;
  for (let k = 0; k < isNode.length; k++) {
    if (!isNode[k] || nodeId[k] >= 0) continue;
    const st = [k]; nodeId[k] = nNodes;
    while (st.length) { const q = st.pop(); for (const o of N8) { const r = q + o; if (isNode[r] && nodeId[r] < 0) { nodeId[r] = nNodes; st.push(r); } } }
    nNodes++;
  }
  const visited = new Uint8Array(w * h);
  const edges = [];
  for (let k = 0; k < isNode.length; k++) {
    if (!isNode[k]) continue;
    for (const o of N8) {
      let cur = k + o;
      if (!sk[cur] || isNode[cur] || visited[cur]) continue;
      const path = [k, cur];
      visited[cur] = 1;
      let prev = k, end = -1;
      for (let guard = 0; guard < 100000; guard++) {
        let next = -1;
        for (const o2 of N8) {
          const r = cur + o2;
          if (r === prev || !sk[r]) continue;
          if (isNode[r] && nodeId[r] !== nodeId[k] || isNode[r] && path.length > 3) { next = r; break; }
          if (!isNode[r] && !visited[r]) { next = r; break; }
        }
        if (next < 0) break;
        if (isNode[next]) { path.push(next); end = next; break; }
        visited[next] = 1; path.push(next); prev = cur; cur = next;
      }
      if (end >= 0) edges.push({ a: nodeId[k], b: nodeId[end], path });
    }
  }
  // ---------- dọn đồ thị: nút giao gọn, đường liền ----------
  const toM = k => [occ.x0 + ((k % w) + 0.5) * res, occ.y0 + (((k / w) | 0) + 0.5) * res];
  const widthOf = path => { const ws = path.map(k => dist[k] * res * 2).sort((x, y) => x - y); return ws[Math.floor(ws.length / 2)] || 0; };
  // tâm từng cụm điểm nút
  const cx = new Float64Array(nNodes), cy = new Float64Array(nNodes), cn = new Float64Array(nNodes);
  for (let k = 0; k < nodeId.length; k++) if (nodeId[k] >= 0) { const [x, y] = toM(k); cx[nodeId[k]] += x; cy[nodeId[k]] += y; cn[nodeId[k]]++; }
  let E = edges.map(e => ({ a: e.a, b: e.b, path: e.path, w: widthOf(e.path), len: e.path.length * res }));

  // bỏ nhánh cụt ngắn và khe quá hẹp
  for (let pass = 0; pass < 4; pass++) {
    const nd = new Map();
    for (const e of E) if (!e.dead) { nd.set(e.a, (nd.get(e.a) || 0) + 1); nd.set(e.b, (nd.get(e.b) || 0) + 1); }
    for (const e of E) if (!e.dead && (nd.get(e.a) === 1 || nd.get(e.b) === 1) && e.len < spur) e.dead = true;
  }
  E = E.filter(e => !e.dead && e.w >= minWidth && !(e.a === e.b && e.len < 80));

  // gộp nút: nút nối bằng đoạn ngắn hơn bề rộng đường, hoặc nằm sát nhau
  const par = Array.from({ length: nNodes }, (_, i) => i);
  const find = x => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  // tâm cụm theo gốc; chỉ gộp khi hai cụm còn gần nhau (tránh gộp dây chuyền kéo nút đi xa, sinh đường chéo cắt ngang lô)
  const sx = Array.from({ length: nNodes }, (_, i) => cx[i] / (cn[i] || 1)), sy = Array.from({ length: nNodes }, (_, i) => cy[i] / (cn[i] || 1)), sn = new Float64Array(nNodes).fill(1);
  const union = (a, b, lim) => {
    a = find(a); b = find(b);
    if (a === b) return true;
    if (Math.hypot(sx[a] / sn[a] - sx[b] / sn[b], sy[a] / sn[a] - sy[b] / sn[b]) > lim) return false;
    par[b] = a; sx[a] += sx[b]; sy[a] += sy[b]; sn[a] += sn[b];
    return true;
  };
  const maxW = new Float64Array(nNodes);
  for (const e of E) { maxW[e.a] = Math.max(maxW[e.a], e.w); maxW[e.b] = Math.max(maxW[e.b], e.w); }
  for (const e of E) { const lim = Math.max(16, 0.85 * Math.max(maxW[e.a], maxW[e.b])); if (e.a !== e.b && e.len < lim && union(e.a, e.b, lim * 1.2)) e.dead = true; }
  const used = [...new Set(E.flatMap(e => [e.a, e.b]))];
  for (let x = 0; x < used.length; x++) for (let y = x + 1; y < used.length; y++) {
    const a = used[x], b = used[y];
    const d = Math.hypot(cx[a] / cn[a] - cx[b] / cn[b], cy[a] / cn[a] - cy[b] / cn[b]), lim = Math.max(12, 0.6 * Math.max(maxW[a], maxW[b]));
    if (d < lim) union(a, b, lim * 1.2);
  }
  // vị trí nút sau gộp = trung bình các cụm thành viên
  const gx = new Map();
  for (const n of used) { const r = find(n); const g = gx.get(r) || [0, 0, 0]; g[0] += cx[n] / cn[n]; g[1] += cy[n] / cn[n]; g[2]++; gx.set(r, g); }
  const pos = n => { const g = gx.get(find(n)); return [g[0] / g[2], g[1] / g[2]]; };
  E = E.filter(e => !e.dead).map(e => ({ ...e, a: find(e.a), b: find(e.b) })).filter(e => !(e.a === e.b && e.len < 120));

  // bậc nút và bán kính giao lộ (= nửa bề rộng đường lớn nhất đi vào)
  const hwOf = e => Math.max(6, Math.min(30, e.w * 0.72)) / 2;
  const deg = new Map(), rad = new Map();
  const bump = () => { deg.clear(); rad.clear(); for (const e of E) for (const n of [e.a, e.b]) { deg.set(n, (deg.get(n) || 0) + 1); rad.set(n, Math.max(rad.get(n) || 0, hwOf(e) + 0.6)); } };
  bump();

  // điểm của mỗi đoạn: bắt đầu/kết thúc đúng tâm giao lộ, bỏ phần raster nằm trong giao lộ
  for (const e of E) {
    const A = pos(e.a), B = pos(e.b), rA = rad.get(e.a), rB = rad.get(e.b);
    let P = e.path.map(toM);
    P = P.filter(p => Math.hypot(p[0] - A[0], p[1] - A[1]) > rA * 1.2 && Math.hypot(p[0] - B[0], p[1] - B[1]) > rB * 1.2);
    e.pts = [A, ...P, B];
  }
  // nối các đoạn gặp nhau ở nút chỉ có 2 nhánh
  for (let guard = 0; guard < 30; guard++) {
    bump();
    let merged = false;
    const at = new Map();
    for (const e of E) for (const n of [e.a, e.b]) { if (!at.has(n)) at.set(n, []); at.get(n).push(e); }
    for (const [n, list] of at) {
      if (list.length !== 2 || list[0] === list[1] || list[0].gone || list[1].gone) continue;
      const [e1, e2] = list;
      const p1 = e1.b === n ? e1.pts : e1.pts.slice().reverse();
      const p2 = e2.a === n ? e2.pts : e2.pts.slice().reverse();
      const na = e1.b === n ? e1.a : e1.b, nb = e2.a === n ? e2.b : e2.a;
      const L1 = e1.len, L2 = e2.len;
      e2.gone = true;
      Object.assign(e1, { a: na, b: nb, pts: p1.concat(p2.slice(1)), path: e1.path.concat(e2.path), len: L1 + L2, w: (e1.w * L1 + e2.w * L2) / (L1 + L2) });
      merged = true;
    }
    E = E.filter(e => !e.gone);
    if (!merged) break;
  }
  bump();

  const roads = [];
  const junctions = [];
  for (const [n, d] of deg) if (d >= 3) { const [x, y] = pos(n); junctions.push({ id: 'pn' + n, x, y, r: rad.get(n) }); }
  for (const e of E) {
    // làm mượt rồi nắn thẳng (đường quy hoạch phần lớn là thẳng), giữ nguyên 2 đầu ở tâm giao lộ
    let pts = simplify(e.pts, Math.max(2, res * 1.2));
    pts = simplify(chaikin(chaikin(pts)), Math.max(1.2, res * 0.6));
    if (pts.length < 2) continue;
    const width = hwOf(e) * 2;
    const kind = width >= 20 ? 'primary' : width >= 14 ? 'secondary' : width >= 9 ? 'tertiary' : 'residential';
    const nodes = pts.map(() => null);
    nodes[0] = 'pn' + e.a; nodes[nodes.length - 1] = 'pn' + e.b;
    roads.push({
      id: 'plan-road-' + roads.length, kind, pts, width, layer: 0, bridge: false, nodes, oneway: false, drivable: true, path: false, name: '', planned: true,
      trimStart: deg.get(e.a) >= 3 ? rad.get(e.a) : 0, trimEnd: deg.get(e.b) >= 3 ? rad.get(e.b) : 0,
    });
  }
  return { roads, junctions };
}

/** Nối đầu cụt của đường quy hoạch vào đường OSM gần nhất (≤ 35 m) để xe chạy liên thông. Trả bản sao, không sửa dữ liệu gốc. */
export function connectToOsm(osmRoads, planRoads, junctions) {
  const deg = new Map();
  for (const r of planRoads) for (const n of [r.nodes[0], r.nodes[r.nodes.length - 1]]) deg.set(n, (deg.get(n) || 0) + 1);
  const osm = osmRoads.map(r => r);
  const plan = planRoads.map(r => ({ ...r, pts: r.pts.slice(), nodes: r.nodes.slice() }));
  const junc = junctions.slice();
  let k = 0;
  for (const pr of plan) {
    for (const end of [0, 1]) {
      const n = end ? pr.nodes[pr.nodes.length - 1] : pr.nodes[0];
      if (deg.get(n) !== 1) continue;
      const P = end ? pr.pts[pr.pts.length - 1] : pr.pts[0];
      let best = null;
      osm.forEach((r, ri) => {
        if (!r.drivable || r.layer > 0) return;
        for (let i = 1; i < r.pts.length; i++) {
          const a = r.pts[i - 1], b = r.pts[i];
          const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
          const t = Math.max(0, Math.min(1, ((P[0] - a[0]) * dx + (P[1] - a[1]) * dy) / l2));
          const q = [a[0] + t * dx, a[1] + t * dy], d = Math.hypot(q[0] - P[0], q[1] - P[1]);
          if (d < 35 && (!best || d < best.d)) best = { d, ri, i, q };
        }
      });
      if (!best) continue;
      const id = 'link' + (k++);
      const r = osm[best.ri] = { ...osm[best.ri], pts: osm[best.ri].pts.slice(), nodes: osm[best.ri].nodes.slice() };
      r.pts.splice(best.i, 0, best.q); r.nodes.splice(best.i, 0, id);
      if (end) { pr.pts.push(best.q); pr.nodes[pr.nodes.length - 1] = null; pr.nodes.push(id); pr.trimEnd = 0; }
      else { pr.pts.unshift(best.q); pr.nodes[0] = null; pr.nodes.unshift(id); pr.trimStart = 0; }
      junc.push({ id, x: best.q[0], y: best.q[1], r: Math.max(pr.width, r.width) / 2 + 0.6, osm: true });
    }
  }
  return { osmRoads: osm, planRoads: plan, junctions: junc };
}
