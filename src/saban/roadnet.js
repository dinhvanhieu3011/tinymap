// Mạng đường sa bàn theo quy hoạch + hiện trạng (spec §6) — module THUẦN (không THREE/DOM/fs), chạy được trong node:test.
// Ghép các bước: (1) tim sạch `cleanNetwork` → (2) lòng đường `measureLanes` (đo trên tim THÔ, gán cho từng cạnh sạch
// cùng tim) → (3) hiện trạng `markBuilt` → (4) ngã giao `buildJunctions` + `connectors` → (5) dải phân cách / vỉa hè
// `corridorPieces`, dải hiện trạng `daiPolys` → (6) đường OSM ngoài khu `osmOutside` + `parseOSM`.
// Toạ độ ra: mét cục bộ (x Đông, y Bắc) theo `proj.toXY`.
import { cleanNetwork } from './roadnet-graph.js';
import { makeIndex, offsetLine, measureLanes, corridorPieces, daiPolys, sectionRuns } from './roadnet-section.js';
import { buildJunctions, connectors } from './roadnet-junction.js';
import { markBuilt, osmOutside } from './roadnet-osm.js';
import { safeOp } from './flat.js';
import { parseOSM } from '../osm.js';
import { cleanRing } from '../geo.js';

const SIDEWALK = '#cfccc4';   // vỉa hè
const MEDIAN_PAVED = '#b9b6ae'; // dải phân cách hẹp (bê tông)
const MEDIAN_LAWN = 3;        // dải phân cách rộng từ chừng này (m) trở lên là cỏ
const MIN_LEN = 1e-3;         // cạnh ngắn hơn coi như dài 0 (như roadnet-junction)
const FILL_PAD = 3;           // dải đắp qua hào: nới ngoài mép lòng đường nhánh (m)
const FILL_LEN = 80;          // dải đắp qua hào: dài từ nút ra (m) — ≥ nửa lộ giới trục chính + PAD ngã giao
const CONN_MIN = 0.6;         // đoạn nối ngắn hơn (m) bỏ, đầu lòng mang mã ngã giao (traffic.js bỏ cạnh ≤ 0,5 m)
const SHORT_LANE = 1;         // lòng còn lại sau cắt lùi ngắn hơn (m) không vẽ / không vào mạng xe (trimPolyline < 1)

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const kindOf = w => (w >= 24 ? 'primary' : w >= 14 ? 'secondary' : w >= 9 ? 'tertiary' : 'residential');
const featuresOf = x => (Array.isArray(x) ? x : x && Array.isArray(x.features) ? x.features : []);
const closed = r => { const o = r.map(p => [p[0], p[1]]); const a = o[0], b = o[o.length - 1]; if (a[0] !== b[0] || a[1] !== b[1]) o.push([a[0], a[1]]); return o; };
const lenOf = pts => { let s = 0; for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]); return s; };

function dedupe(pts) {
  const out = [];
  for (const p of pts) if (p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && (!out.length || dist(out[out.length - 1], p) > 1e-6)) out.push(p);
  return out;
}

/** Khúc đầu dài `len` m của polyline (từ pts[0]). */
function headPts(pts, len) {
  const out = [pts[0]];
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = dist(pts[i - 1], pts[i]);
    if (s + l >= len) {
      const t = l > 0 ? (len - s) / l : 0;
      out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]);
      return out;
    }
    s += l;
    out.push(pts[i]);
  }
  return out;
}

/** Các phần đường (mảng toạ độ lon/lat) của LineString / MultiLineString. */
function lineParts(geom) {
  if (!geom) return [];
  if (geom.type === 'LineString') return [geom.coordinates || []];
  if (geom.type === 'MultiLineString') return geom.coordinates || [];
  return [];
}

/** Các đa giác ([vòng ngoài, ...lỗ] lon/lat) của Polygon / MultiPolygon. */
function polyParts(geom) {
  if (!geom) return [];
  if (geom.type === 'Polygon') return [geom.coordinates || []];
  if (geom.type === 'MultiPolygon') return geom.coordinates || [];
  return [];
}

/** MultiPolygon (polygon-clipping) → mục `{ rings }` (vòng mở), bỏ vòng suy biến. */
function itemsOf(mp, extra = {}) {
  const out = [];
  for (const poly of mp || []) {
    const rings = poly.map(r => cleanRing(r.map(p => [p[0], p[1]]))).filter(r => r.length >= 3);
    if (rings.length && poly[0] && cleanRing(poly[0]).length >= 3) out.push({ ...extra, rings });
  }
  return out;
}

const bboxOf = pts => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
};

/** Điểm gần nhất trên polyline: { d, i (đoạn), lech có dấu (dương = trái theo chiều vẽ) }. */
function nearest(P, pts) {
  let best = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    if (l2 < 1e-12) continue;
    const t = Math.max(0, Math.min(1, ((P[0] - a[0]) * dx + (P[1] - a[1]) * dy) / l2));
    const qx = a[0] + dx * t, qy = a[1] + dy * t, d = Math.hypot(P[0] - qx, P[1] - qy);
    if (!best || d < best.d) best = { d, i, lech: Math.sign(dx * (P[1] - a[1]) - dy * (P[0] - a[0])) * d, u: [dx / Math.sqrt(l2), dy / Math.sqrt(l2)] };
  }
  return best;
}

/** Mẫu dọc polyline ở các tỉ lệ chiều dài cho trước: { P, u (hướng đơn vị đoạn chứa mẫu) }. */
function samplesAt(pts, fracs) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  const L = cum[cum.length - 1], out = [];
  if (L < 1e-9) return out;
  for (const f of fracs) {
    const s = f * L;
    let i = 1;
    while (i < pts.length - 1 && (cum[i] < s || cum[i] - cum[i - 1] < 1e-9)) i++;
    const a = pts[i - 1], b = pts[i], l = cum[i] - cum[i - 1];
    if (l < 1e-9) continue;
    const t = Math.max(0, Math.min(1, (s - cum[i - 1]) / l));
    out.push({ P: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], u: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] });
  }
  return out;
}

const FRACS = [0.1, 0.3, 0.5, 0.7, 0.9];

/**
 * Tim thô gần cạnh sạch nhất (cùng `tim`) và cạnh có vẽ cùng chiều tim thô không (tổng tích vô hướng hướng cạnh với hướng
 * đoạn tim thô gần nhất tại các mẫu ≥ 0).
 */
function rawMatch(edge, raws) {
  const ss = samplesAt(edge.pts, FRACS);
  if (!ss.length || !raws.length) return null;
  let best = null;
  for (const raw of raws) {
    let d = 0, dot = 0;
    for (const { P, u } of ss) {
      const n = nearest(P, raw.pts);
      if (!n) { d = Infinity; break; }
      d += n.d;
      dot += u[0] * n.u[0] + u[1] * n.u[1];
    }
    if (!best || d < best.d) best = { raw, d, same: dot >= 0 };
  }
  return best;
}

/** Hợp bậc 2 không có ngã giao: đầu lòng của hai nhánh liền nhau (cùng phía) → cùng mã nút. */
function pairEnds(nodeId, E1, E2, lanesOf, endIds) {
  // độ lệch theo chiều đi E1 → nút → E2: E1 tới nút ở đầu b (cùng chiều vẽ), E2 rời nút ở đầu a (cùng chiều vẽ)
  const side = (E, into) => lanesOf(E.edge).map((l, li) => ({
    key: `${E.edge.id}:${li}:${E.end}`,
    o: (into ? (E.end === 'b' ? 1 : -1) : (E.end === 'a' ? 1 : -1)) * l.lech,
  }));
  const c1 = side(E1, true), c2 = side(E2, false);
  const parent = new Map();
  for (const c of [...c1, ...c2]) parent.set(c.key, c.key);
  const find = k => { while (parent.get(k) !== k) { parent.set(k, parent.get(parent.get(k))); k = parent.get(k); } return k; };
  const join = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb); };
  if (c1.length === c2.length) {
    const s1 = c1.slice().sort((x, y) => x.o - y.o), s2 = c2.slice().sort((x, y) => x.o - y.o);
    s1.forEach((c, i) => join(c.key, s2[i].key));
  } else {
    const near = (c, list) => list.reduce((b, x) => (!b || Math.abs(x.o - c.o) < Math.abs(b.o - c.o) ? x : b), null);
    for (const c of c1) { const m = near(c, c2); if (m) join(c.key, m.key); }
    for (const c of c2) { const m = near(c, c1); if (m) join(c.key, m.key); }
  }
  // đánh số nhóm theo độ lệch trung bình (tất định)
  const groups = new Map();
  for (const c of [...c1, ...c2]) {
    const r = find(c.key);
    if (!groups.has(r)) groups.set(r, { sum: 0, n: 0, keys: [] });
    const g = groups.get(r); g.sum += c.o; g.n++; g.keys.push(c.key);
  }
  [...groups.values()].sort((a, b) => a.sum / a.n - b.sum / b.n || (a.keys[0] < b.keys[0] ? -1 : 1))
    .forEach((g, k) => { for (const key of g.keys) endIds.set(key, `${nodeId}:${k}`); });
}

/**
 * Mạng đường sa bàn.
 * @param {{ nen: object, lots?: object[], hienTrang?: object|null, proj: { toXY(lon:number, lat:number): number[] },
 *   areaRing?: number[][], warn?: (msg:string) => void }} o
 *   `nen` thô lon/lat (`duong` FeatureCollection tim, `longDuong` mảng Feature mép, `nuoc` FeatureCollection, `osmDuong`
 *   FeatureCollection way OSM — đều có thể thiếu); `lots` = lô thô (`geom` lon/lat, `chiTieu.phanLop`); `hienTrang` =
 *   `duAn.hienTrang`; `areaRing` = vùng dựng (mét cục bộ).
 * @returns {{ roads: object[], junctions: { id, x, y, r, ring, rings }[], paved: { rings, color }[],
 *   greens: { kind:'lawn', rings }[], waters: { rings }[], osmRoads: object[],
 *   stats: { edges, lanes, junctions, gapsClosed, merged, built, unbuilt, skipped, ms } }}
 *   `roads` = mỗi (cạnh, lòng đường) không bị `bo` một đường dạng `buildRoads` (`pts` = `offsetLine` đầy đủ theo chiều xe
 *   chạy, `trimStart/trimEnd` = cắt lùi ở ngã giao), cộng các đoạn nối qua ngã giao (`connector: true`, không vẽ).
 *   Không ném khi thiếu lớp tuỳ chọn.
 */
export function buildRoadNet({ nen, lots = [], hienTrang = null, proj, areaRing = null, warn = console.warn } = {}) {
  const t0 = performance.now();
  nen = nen || {};
  const P = c => proj.toXY(c[0], c[1]);
  const stats = { edges: 0, lanes: 0, junctions: 0, gapsClosed: 0, merged: 0, built: 0, unbuilt: 0, skipped: 0, ms: 0 };
  const result = { roads: [], junctions: [], paved: [], greens: [], waters: [], osmRoads: [], stats };
  const done = () => { stats.ms = performance.now() - t0; return result; };

  // ---- tim thô: một cạnh mỗi phần (Multi)LineString
  const raws = [];
  featuresOf(nen.duong).forEach((f, tim) => {
    const lg = Number(f && f.properties && f.properties.logioi);
    const logioi = Number.isFinite(lg) && lg > 0 ? lg : null;
    lineParts(f && f.geometry).forEach((cs, k) => {
      const pts = dedupe((cs || []).filter(c => Array.isArray(c) && c.length >= 2).map(P));
      if (pts.length >= 2 && lenOf(pts) > MIN_LEN) raws.push({ id: k ? `t${tim}_${k}` : `t${tim}`, tim, a: null, b: null, pts, logioi });
    });
  });
  if (!raws.length) return done();

  // ---- vật cản: lô (mọi lô), nước (nen.nuoc + lô sông/hồ), mép lòng đường
  const lotPolys = [], waterPolys = [];
  for (const l of lots || []) {
    const pl = l && l.chiTieu && l.chiTieu.phanLop;
    const isWater = typeof pl === 'string' && /Songsuoi|Honuoc/.test(pl);
    for (const poly of polyParts(l && l.geom)) {
      const rings = poly.map(r => (r || []).map(P)).filter(r => r.length >= 3);
      if (!rings.length) continue;
      lotPolys.push(rings);
      if (isWater) waterPolys.push(rings);
    }
  }
  for (const f of featuresOf(nen.nuoc)) for (const poly of polyParts(f && f.geometry)) {
    const rings = poly.map(r => (r || []).map(P)).filter(r => r.length >= 3);
    if (rings.length) waterPolys.push(rings);
  }
  const curbs = [];
  for (const f of featuresOf(nen.longDuong)) for (const cs of lineParts(f && f.geometry)) {
    const pts = dedupe((cs || []).map(P));
    if (pts.length >= 2) curbs.push(pts);
  }
  const lotIndex = makeIndex(lotPolys), waterIndex = makeIndex(waterPolys);

  // ---- dải hiện trạng trên tim thô (phủ đủ chiều dài tim)
  const dp = daiPolys(raws, hienTrang, warn);
  const dai = dp.dai;
  const ctx = { curbs, lotIndex, waterIndex, dai };

  // ---- tim đổi mặt cắt giữa chừng (đo cả tim không ra lòng nào từ mép) → tách tim thô tại chỗ đổi, mỗi phần đo riêng
  const rawLanes = new Map();
  for (let i = 0; i < raws.length; i++) {
    const r = raws[i], L = measureLanes(r, ctx);
    if (!L.length || L.some(l => l.mep)) { rawLanes.set(r.id, L); continue; }
    const runs = sectionRuns(r, ctx);
    if (runs.length < 2) { rawLanes.set(r.id, L); continue; }
    const parts = runs.map((u, k) => ({ ...r, id: `${r.id}_s${k}`, pts: u.pts }));
    raws.splice(i, 1, ...parts);
    for (const p of parts) rawLanes.set(p.id, measureLanes(p, ctx));
    i += parts.length - 1;
  }

  // ---- (1) mạng tim sạch
  const net = cleanNetwork(raws.map(r => ({ tim: r.tim, pts: r.pts, logioi: r.logioi })), { areaRing });
  const { nodes, edges } = net;
  stats.edges = edges.length;
  stats.gapsClosed = net.stats.gapsClosed;
  stats.merged = net.stats.merged;

  // ---- (2) lòng đường: đo trên tim thô (hoặc phần tim), gán cho mọi cạnh sạch gần nhất cùng tim (lật dấu nếu cạnh ngược)
  const rawsByTim = new Map();
  for (const r of raws) { if (!rawsByTim.has(r.tim)) rawsByTim.set(r.tim, []); rawsByTim.get(r.tim).push(r); }
  // Hai hệ quy chiếu: `allLanes` theo chiều vẽ cạnh sạch (hình học, ngã giao, đường xuất ra); `rawFrame` = bản sao cạnh
  // theo chiều vẽ TIM THÔ (pts đảo nếu cạnh ngược) với lòng giữ `lech` thô, CÙNG THỨ TỰ chỉ số với `allLanes` — dùng
  // cho mọi thứ đọc `hienTrang` (`duong[].lech`, `dai[].lech` đo theo chiều vẽ tim thô): `markBuilt`, `corridorPieces`.
  const allLanes = new Map(), rawFrame = new Map();
  for (const e of edges) {
    const m = rawMatch(e, rawsByTim.get(e.tim) || []);
    const src = m ? rawLanes.get(m.raw.id) : [];
    const s = m && !m.same ? -1 : 1;
    const L = src.map(l => ({ ...l, edge: e.id, lech: s * l.lech || 0 })).sort((a, b) => a.lech - b.lech);
    allLanes.set(e.id, L);
    rawFrame.set(e.id, {
      edge: s < 0 ? { ...e, pts: e.pts.slice().reverse() } : e,
      lanes: L.map(l => ({ ...l, lech: s * l.lech || 0 })),
    });
  }
  const rawEdges = edges.map(e => rawFrame.get(e.id).edge);
  const rawLanesByEdge = new Map(edges.map(e => [e.id, rawFrame.get(e.id).lanes]));

  // ---- (3) hiện trạng
  let osmLines = null;
  if (nen.osmDuong) {
    osmLines = [];
    featuresOf(nen.osmDuong).forEach((f, fi) => {
      const p = (f && f.properties) || {};
      const id = p.id != null ? p.id : `osm${fi}`; // thiếu id → mã ổn định theo chỉ số feature
      lineParts(f && f.geometry).forEach(cs => {
        const coords = (cs || []).filter(c => Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]));
        const pts = coords.map(P);
        if (pts.length >= 2) osmLines.push({ id, highway: p.highway, oneway: p.oneway, pts, src: f, coords });
      });
    });
  }
  // theo hệ tim thô (khoảng lech của hienTrang.duong); khoá `${edge.id}:${li}` cùng chỉ số với allLanes
  const status = markBuilt(rawEdges, rawLanesByEdge, osmLines, hienTrang, warn);

  // lòng đường còn dùng (bỏ 'bo'); chỉ số lòng = chỉ số trong danh sách này
  const okEdge = e => Array.isArray(e.pts) && e.pts.length >= 2 && lenOf(e.pts) > MIN_LEN;
  const lanesByEdge = new Map();
  for (const e of edges) {
    const L = allLanes.get(e.id);
    stats.lanes += L.length;
    const keep = [];
    L.forEach((l, li) => { const st = status.get(`${e.id}:${li}`) || 'da-xay'; if (st !== 'bo') keep.push({ ...l, status: st }); });
    lanesByEdge.set(e.id, okEdge(e) ? keep : []);
  }
  const lanesOf = e => lanesByEdge.get(e.id) || [];

  // ---- (4) ngã giao: mặt giao lộ không phủ lô, nước, hào
  // Hào (dải hiện trạng `nuoc`) KHÔNG chặn mặt giao lộ mà bị cắt bỏ trong đó (spec §5.2 "Cắt bỏ trong mặt giao lộ"): đường
  // ngang qua trục chính đi trên một mặt giao lộ liền (ảnh vệ tinh: hào bị đường ngang ngắt), không thành cầu vắt hào.
  // Dải hào cũng vẽ ĐÈ lô sông bên dưới (§5.2) → trong dải, lô/nước không chặn mặt giao lộ: vật cản có đỉnh nằm trong hào
  // được trừ phần hào (trục chính Sông Khoai: lô K-* ±18…26 nằm trong hào ±26).
  // Chỉ phần hào nằm dưới dải của nhánh cắt ngang (bề rộng các lòng + FILL_PAD mỗi bên, dọc FILL_LEN m từ nút) được bỏ chặn
  // ("đắp" — như ảnh vệ tinh); phần hào còn lại vẫn chặn, nên các ngã giao cạnh nhau không nhập thành một tấm nhựa lớn.
  let jLots = lotPolys, jWater = waterPolys;
  const daiTims = new Set((dai || []).filter(d => d.kind === 'nuoc').map(d => d.tim));
  const fillBands = [];
  if (dp.nuoc && dp.nuoc.length) {
    const deg = new Map(), cross = new Map(); // cross: số nhánh không phải tim có hào tại nút
    for (const e of edges) if (lanesOf(e).length) for (const k of [e.a, e.b]) {
      deg.set(k, (deg.get(k) || 0) + 1);
      if (!daiTims.has(e.tim)) cross.set(k, (cross.get(k) || 0) + 1);
    }
    for (const e of edges) {
      const L = lanesOf(e);
      if (!L.length || daiTims.has(e.tim)) continue;
      const lo = Math.min(...L.map(l => l.lech - l.rong / 2)) - FILL_PAD, hi = Math.max(...L.map(l => l.lech + l.rong / 2)) + FILL_PAD;
      for (const end of ['a', 'b']) {
        // chỉ đắp khi đường thật sự đi qua hào (≥ 2 nhánh ngang tại nút); nhánh dừng ở đường gom một bờ (tim 15, tim 17 —
        // ngã ba chữ T) không đắp: không thì mặt giao lộ thò một lưỡi nhựa từ bờ ra giữa hào
        if ((deg.get(e[end]) || 0) < 3 || (cross.get(e[end]) || 0) < 2) continue;
        const head = headPts(end === 'a' ? e.pts : e.pts.slice().reverse(), FILL_LEN);
        if (head.length < 2) continue;
        const s = end === 'a' ? 1 : -1; // lech theo chiều vẽ cạnh; head đi từ nút ra
        const A = offsetLine(head, s * lo), B = offsetLine(head, s * hi);
        fillBands.push([closed([...A, ...B.reverse()])]);
      }
    }
  }
  if (dp.nuoc && dp.nuoc.length && fillBands.length) {
    let fill;
    try { fill = safeOp('intersection', dp.nuoc, fillBands.length > 1 ? safeOp('union', [fillBands[0]], fillBands.slice(1)) : [fillBands[0]]); } catch { fill = []; }
    const moatIdx = makeIndex(fill.length ? fill : []);
    const touches = ring => {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length], n = Math.max(1, Math.ceil(dist(a, b) / 5));
        for (let k = 0; k < n; k++) if (moatIdx.hit(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n)) return true;
      }
      return false;
    };
    const freeOf = list => list.flatMap(rings => {
      if (!fill.length || !touches(rings[0])) return [rings];
      let res;
      try { res = safeOp('difference', [rings.map(closed)], fill); } catch { return [rings]; }
      return res.map(poly => poly.map(r => r.slice(0, -1)));
    });
    // hào ngoài dải đắp vẫn là vật cản nước của mặt giao lộ
    let rest = dp.nuoc;
    if (fill.length) { try { rest = safeOp('difference', dp.nuoc, fill); } catch { rest = dp.nuoc; } }
    jLots = freeOf(lotPolys);
    jWater = [...freeOf(waterPolys), ...rest.map(poly => poly.map(r => r.slice(0, -1)))];
  } else if (dp.nuoc && dp.nuoc.length) {
    jWater = [...waterPolys, ...dp.nuoc.map(poly => poly.map(r => r.slice(0, -1)))];
  }
  const J = buildJunctions(nodes, edges, lanesByEdge, { lotPolys: jLots, waterPolys: jWater });
  const junctions = J.junctions;
  stats.junctions = junctions.length;
  stats.skipped += J.stats.skipped || 0;
  const jIds = new Set(junctions.map(j => j.id));

  // mã nút đầu lòng đường
  const inc = new Map(); // nodeId → [{ edge, end }] (cạnh có ≥ 1 lòng, dài > 0)
  for (const e of edges) {
    if (!lanesOf(e).length) continue;
    for (const end of ['a', 'b']) {
      if (!inc.has(e[end])) inc.set(e[end], []);
      inc.get(e[end]).push({ edge: e, end });
    }
  }
  const endIds = new Map(); // `${edge.id}:${li}:${a|b}` → mã nút | null
  for (const [id, list] of inc) {
    if (jIds.has(id)) {
      for (const { edge, end } of list) lanesOf(edge).forEach((_, li) => endIds.set(`${edge.id}:${li}:${end}`, `${edge.id}:${li}:${end}`));
    } else if (list.length === 2) {
      pairEnds(id, list[0], list[1], lanesOf, endIds);
    } else if (list.length > 2) {
      // nút bậc ≥ 3 mà ngã giao bị bỏ (suy biến) → mọi đầu lòng chung một mã để mạng xe vẫn liền
      for (const { edge, end } of list) lanesOf(edge).forEach((_, li) => endIds.set(`${edge.id}:${li}:${end}`, `${id}:*`));
    }
    // bậc 1: đầu cụt → null (không đặt)
  }

  // ---- đoạn nối xe qua ngã giao: từ chỗ cắt lùi của lòng, đi trong mặt giao lộ tới tâm nút (không vẽ). Tính trước lòng
  // đường để đổi mã đầu lòng: mạng xe (traffic.js buildGraph) bỏ đoạn dài ≤ 0,5 m → đoạn nối ngắn như thế bỏ đi và đầu lòng
  // mang thẳng mã ngã giao.
  const alias = new Map(); // `${edge.id}:${li}:${a|b}` → mã nút thay thế
  const conns = [];
  for (const j of junctions) {
    for (const cn of connectors(j, edges, lanesByEdge, J.cut)) {
      const hubId = cn.nodes[cn.nodes.length - 1];
      // vòng mặt giao lộ tách rời (hào chia đôi, không nhánh đắp qua) gom về điểm riêng `${j.id}#k` → ghi vào j.hubs
      if (hubId !== j.id) { j.hubs = j.hubs || []; if (!j.hubs.includes(hubId)) j.hubs.push(hubId); }
      if (lenOf(cn.pts) < CONN_MIN) { alias.set(cn.nodes[0], hubId); continue; }
      conns.push({ j, cn });
    }
  }
  // lòng bị cắt lùi gần hết (mạng xe dùng lòng đã cắt lùi; builders bỏ lòng còn < 1 m) → hai đầu chung một mã nút
  for (const e of edges) {
    const c = J.cut.get(e.id) || { start: 0, end: 0 };
    lanesOf(e).forEach((l, li) => {
      if (lenOf(offsetLine(e.pts, l.lech)) - (c.start || 0) - (c.end || 0) >= SHORT_LANE) return;
      const ka = `${e.id}:${li}:a`, kb = `${e.id}:${li}:b`;
      const ia = alias.get(ka) ?? endIds.get(ka) ?? null, ib = alias.get(kb) ?? endIds.get(kb) ?? null;
      if (ia != null) alias.set(kb, ia); else if (ib != null) alias.set(ka, ib);
    });
  }
  const idOf = key => alias.get(key) ?? endIds.get(key) ?? null;

  // ---- lòng đường → roads
  const laneRoad = new Map(); // `${edge.id}:${li}` → road
  for (const e of edges) {
    const L = lanesOf(e);
    if (!L.length) continue;
    const c = J.cut.get(e.id) || { start: 0, end: 0 };
    const dual = (allLanes.get(e.id) || []).length >= 2; // đếm cả lòng bị 'bo' — lòng còn lại vẫn là một nửa đường đôi
    L.forEach((l, li) => {
      let pts = offsetLine(e.pts, l.lech);
      let nds = pts.map(() => null);
      nds[0] = idOf(`${e.id}:${li}:a`);
      nds[nds.length - 1] = idOf(`${e.id}:${li}:b`);
      let trimStart = c.start || 0, trimEnd = c.end || 0;
      const oneway = dual && Math.abs(l.lech) > l.rong / 2;
      // đi bên phải: lòng bên trái chiều vẽ (lech > 0) chạy ngược chiều vẽ
      if (oneway && l.lech > 0) { pts = pts.reverse(); nds = nds.reverse(); [trimStart, trimEnd] = [trimEnd, trimStart]; }
      const built = l.status === 'da-xay';
      // noBridge: lòng đường đã đo né nước — chỗ còn chạm nước (đắp qua hào, cống qua kênh) không phải cầu (autoBridges bỏ qua)
      // netTrim: mạng xe chạy trên lòng ĐÃ cắt lùi, nối với đoạn nối tại chỗ cắt (buildRoads)
      const road = {
        id: `${e.id}:${li}`, kind: kindOf(l.rong), pts, width: l.rong, layer: 0, bridge: false, nodes: nds, oneway,
        drivable: built, path: false, name: '', planned: true, built, trimStart, trimEnd, noBridge: true, netTrim: true,
      };
      laneRoad.set(road.id, road);
      result.roads.push(road);
      if (built) stats.built++; else stats.unbuilt++;
    });
  }
  for (const { j, cn } of conns) {
    const lr = laneRoad.get(`${cn.laneRef.edge}:${cn.laneRef.laneIndex}`);
    const built = lr ? lr.built : true;
    const nodes = cn.nodes.slice();
    nodes[0] = idOf(cn.nodes[0]) ?? cn.nodes[0];
    result.roads.push({
      id: `${cn.nodes[0]}>${j.id}`, kind: kindOf(cn.width), pts: cn.pts, width: cn.width, layer: 0, bridge: false,
      nodes, oneway: false, drivable: built, path: false, name: '', planned: true, built,
      trimStart: 0, trimEnd: 0, connector: true, laneRef: cn.laneRef, junction: j.id,
    });
  }
  result.junctions = junctions;

  // ---- (5) vỉa hè, dải phân cách, dải hiện trạng — trừ mặt giao lộ
  const jPolys = junctions.flatMap(j => (j.rings || [j.ring]).filter(r => r && r.length >= 3).map(r => ({ poly: [closed(r)], bb: bboxOf(r) })));
  const minusJ = mp => {
    if (!mp.length || !jPolys.length) return mp;
    const bb = bboxOf(mp.flatMap(p => p[0]));
    const near = jPolys.filter(j => !(j.bb[2] < bb[0] || j.bb[0] > bb[2] || j.bb[3] < bb[1] || j.bb[1] > bb[3])).map(j => j.poly);
    if (!near.length) return mp;
    let res;
    try { res = safeOp('difference', mp, near); } catch { res = mp; }
    if (res === mp) stats.skipped++;
    return res;
  };
  // hào (dải `nuoc` của MỌI tim): corridorPieces chỉ trừ dải của chính tim đó — vỉa hè tim nhánh cắt ngang trục chính
  // (lộ giới 60 m) phủ lên hào thành dải xám vắt qua nước
  const moatPolys = (dp.nuoc || []).map(poly => ({ poly, bb: bboxOf(poly[0]) }));
  const minusMoat = mp => {
    if (!mp.length || !moatPolys.length) return mp;
    const bb = bboxOf(mp.flatMap(p => p[0]));
    const near = moatPolys.filter(m => !(m.bb[2] < bb[0] || m.bb[0] > bb[2] || m.bb[3] < bb[1] || m.bb[1] > bb[3])).map(m => m.poly);
    if (!near.length) return mp;
    let res;
    try { res = safeOp('difference', mp, near); } catch { res = mp; }
    if (res === mp) stats.skipped++;
    return res;
  };
  for (const e0 of edges) {
    if (!(allLanes.get(e0.id) || []).length || !okEdge(e0)) continue;
    // hệ tim thô: dải hienTrang.dai (lech theo chiều vẽ tim thô) cắt đúng phía trên cạnh vẽ ngược; mảnh ra là toạ độ thế giới
    const { edge: e, lanes: RL } = rawFrame.get(e0.id);
    const L = RL.slice().sort((a, b) => a.lech - b.lech);
    let cp;
    try { cp = corridorPieces(e, L, ctx); } catch { stats.skipped++; continue; }
    for (const it of itemsOf(minusMoat(minusJ(cp.sidewalks)), { color: SIDEWALK })) result.paved.push(it);
    // dải phân cách: xếp từng mảnh theo khoảng giữa hai lòng kề nhau chứa nó (cùng hệ tim thô với L và e.pts)
    const gaps = [];
    for (let i = 0; i + 1 < L.length; i++) {
      const lo = L[i].lech + L[i].rong / 2, hi = L[i + 1].lech - L[i + 1].rong / 2;
      if (hi > lo) gaps.push({ lo, hi, w: hi - lo });
    }
    for (const poly of minusMoat(minusJ(cp.medians))) {
      let g = gaps.length === 1 ? gaps[0] : null;
      if (!g && gaps.length) {
        const offs = poly[0].map(p => (nearest(p, e.pts) || { lech: 0 }).lech).sort((a, b) => a - b);
        const m = offs[Math.floor(offs.length / 2)];
        g = gaps.reduce((b, x) => {
          const d = m < x.lo ? x.lo - m : m > x.hi ? m - x.hi : 0, db = m < b.lo ? b.lo - m : m > b.hi ? m - b.hi : 0;
          return d < db ? x : b;
        });
      }
      const lawn = g ? g.w >= MEDIAN_LAWN : false;
      for (const it of itemsOf([poly], lawn ? { kind: 'lawn' } : { color: MEDIAN_PAVED })) (lawn ? result.greens : result.paved).push(it);
    }
  }
  for (const it of itemsOf(minusJ(dp.nuoc || []))) result.waters.push(it);
  for (const it of itemsOf(minusJ(dp.co || []), { kind: 'lawn' })) result.greens.push(it);

  // ---- (6) đường OSM ngoài hành lang các tim
  if (osmLines && osmLines.length) {
    const out = osmOutside(osmLines, edges, allLanes);
    if (out.length) {
      const elements = out.map(w => {
        const p = (w.src && w.src.properties) || {};
        const tags = {};
        for (const k of ['highway', 'name', 'oneway', 'lanes', 'width']) if (p[k] != null) tags[k] = typeof p[k] === 'string' ? p[k] : String(p[k]);
        // mã nút theo toạ độ lon/lat (7 chữ số): way chung đỉnh → chung mã → mạng xe nối nhau (parseOSM đọc `nodes`)
        return {
          type: 'way', id: w.id, tags, geometry: w.coords.map(([lon, lat]) => ({ lat, lon })),
          nodes: w.coords.map(c => `${c[0].toFixed(7)},${c[1].toFixed(7)}`),
        };
      });
      let ring = areaRing && areaRing.length >= 3 ? areaRing : null;
      if (!ring) {
        const [x0, y0, x1, y1] = bboxOf(raws.flatMap(r => r.pts));
        ring = [[x0 - 1000, y0 - 1000], [x1 + 1000, y0 - 1000], [x1 + 1000, y1 + 1000], [x0 - 1000, y1 + 1000]];
      }
      try { result.osmRoads = parseOSM({ elements }, proj, ring).roads; } catch { stats.skipped++; result.osmRoads = []; }
    }
  }
  return done();
}
