// Kiểm mạng đường sa bàn (spec §8 "Trên dữ liệu Sông Khoai") — các hàm THUẦN, chạy được trong node:test.
// Vào: kết quả `buildRoadNet` (roads, junctions, waters, stats) + tim thô/vật cản đã chiếu ra mét cục bộ. Ra: mỗi phép kiểm
// một dòng { ten, dat (boolean), giaTri (chuỗi in bảng), chiTiet? }.
//
// Diện tích lòng đường trên nước ước lượng bằng LẤY MẪU (không dùng polygon-clipping): mỗi lòng đường (đã cắt lùi ở ngã
// giao) lấy điểm theo lưới ~1 m dọc × ~1 m ngang trong bề rộng, đếm điểm rơi vào nước. Sai số < 0,1 % tổng, đủ cho ngưỡng 1 %.
import { makeIndex } from '../../src/saban/roadnet-section.js';
import { pointInPolygon } from '../../src/geo.js';
import { buildRoads } from '../../src/scene/builders.js';
import { Traffic } from '../../src/scene/traffic.js';

/** Ngưỡng mặc định (ghi ở spec §9). */
export const NGUONG = {
  nutMin: 25,          // m — hai ngã giao không gần hơn
  cutMax: 60,          // m — đầu cụt cách lòng đường khác gần hơn thế là "đáng lẽ phải nối"
  cutGoc: 35,          // độ — … nếu lòng kia nằm trong nón hướng kéo dài ±cutGoc (luật nối đầu hở §6.1)
  cutMep: 30,          // m — đầu cụt cách mép vùng dựng ≤ chừng này là đường đi ra ngoài, bỏ qua
  nuocMax: 0.01,       // tỉ lệ diện tích lòng đường nằm trên nước
  hao: { matCat: 20, boQuanhNut: 40, diemNuoc: [0, 13, -13, 25, -25], gom: [27, 37] },
  kenh: { tims: [8, 13, 15, 18], buoc: 40, boQuanhNut: 40, boDau: 30, lech: [6, 13], datToiThieu: 0.85 },
  msMax: 1000,
};

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function cumOf(pts) {
  const c = [0];
  for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + dist(pts[i - 1], pts[i]));
  return c;
}

/** Điểm + pháp tuyến trái tại khoảng s dọc polyline. */
export function frameAt(pts, cum, s) {
  let i = 1;
  while (i < pts.length - 1 && cum[i] < s) i++;
  const a = pts[i - 1], b = pts[i], l = cum[i] - cum[i - 1] || 1, t = Math.max(0, Math.min(1, (s - cum[i - 1]) / l));
  const u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  return { P: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], u, n: [-u[1], u[0]] };
}

/** Đoạn con [s0, s1] của polyline. */
function subLine(pts, cum, s0, s1) {
  const out = [frameAt(pts, cum, s0).P];
  for (let i = 1; i < pts.length - 1; i++) if (cum[i] > s0 && cum[i] < s1) out.push(pts[i]);
  out.push(frameAt(pts, cum, s1).P);
  return out;
}

/** Khoảng cách điểm → đoạn. */
function segDist(P, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((P[0] - a[0]) * dx + (P[1] - a[1]) * dy) / l2));
  return Math.hypot(P[0] - a[0] - dx * t, P[1] - a[1] - dy * t);
}
const lineDist = (P, pts) => { let d = Infinity; for (let i = 1; i < pts.length; i++) d = Math.min(d, segDist(P, pts[i - 1], pts[i])); return d; };
const ringDist = (P, ring) => { let d = Infinity; for (let i = 0; i < ring.length; i++) d = Math.min(d, segDist(P, ring[i], ring[(i + 1) % ring.length])); return d; };

/** Khoảng cách điểm → mặt giao lộ (0 nếu nằm trong). */
function junctionDist(P, j) {
  let d = Infinity;
  for (const r of j.rings || (j.ring ? [j.ring] : [])) {
    if (!r || r.length < 3) continue;
    if (pointInPolygon(P[0], P[1], [r])) return 0;
    d = Math.min(d, ringDist(P, r));
  }
  return Number.isFinite(d) ? d : dist(P, [j.x, j.y]);
}

/** Polyline lòng đường sau cắt lùi ở ngã giao (trimStart/trimEnd). */
export function trimmed(r) {
  const cum = cumOf(r.pts), L = cum.at(-1);
  const s0 = r.trimStart || 0, s1 = L - (r.trimEnd || 0);
  if (s1 - s0 < 0.5) return null;
  return subLine(r.pts, cum, s0, s1);
}

/** Lòng đường vẽ được (không phải đoạn nối). */
const lanesOf = net => (net.roads || []).filter(r => !r.connector && Array.isArray(r.pts) && r.pts.length >= 2);

/** Giao điểm đoạn AB với polyline → mảng tham số t ∈ [0,1] dọc AB. */
function crossT(A, B, pts) {
  const out = [], r = [B[0] - A[0], B[1] - A[1]];
  for (let i = 1; i < pts.length; i++) {
    const c = pts[i - 1], d = pts[i], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-12) continue;
    const t = ((c[0] - A[0]) * s[1] - (c[1] - A[1]) * s[0]) / den, u = ((c[0] - A[0]) * r[1] - (c[1] - A[1]) * r[0]) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) out.push(t);
  }
  return out;
}

/** Lòng đường cắt mặt cắt ngang (P, n, ±R) → [{ lech, road }] (lech dương = trái tim). */
function lanesAcross(P, n, R, lanes) {
  const A = [P[0] - n[0] * R, P[1] - n[1] * R], B = [P[0] + n[0] * R, P[1] + n[1] * R];
  const out = [];
  for (const road of lanes) for (const t of crossT(A, B, road.pts)) out.push({ lech: t * 2 * R - R, road });
  return out.sort((a, b) => a.lech - b.lech);
}

// ---------------------------------------------------------------- các phép kiểm
/** Không hai ngã giao (không tính nút nối OSM) cách nhau < min. */
export function kiemNutGan(net, min = NGUONG.nutMin) {
  const J = (net.junctions || []).filter(j => !j.osm);
  let best = { d: Infinity, a: null, b: null };
  for (let i = 0; i < J.length; i++) for (let k = i + 1; k < J.length; k++) {
    const d = dist([J[i].x, J[i].y], [J[k].x, J[k].y]);
    if (d < best.d) best = { d, a: J[i].id, b: J[k].id };
  }
  return { ten: `ngã giao cách nhau ≥ ${min} m`, dat: !(best.d < min), giaTri: J.length < 2 ? `${J.length} ngã giao` : `${J.length} ngã giao, gần nhất ${best.d.toFixed(1)} m (${best.a}–${best.b})` };
}

/**
 * Đầu cụt lòng đường (mã nút null hoặc mã chỉ xuất hiện một lần) trong vùng dựng, cách mép vùng > cutMep, mà có lòng đường
 * của CẠNH KHÁC trong vòng cutMax m nằm trong nón ±cutGoc theo hướng kéo dài → "đáng lẽ phải nối" (luật §6.1).
 */
export function kiemDauCut(net, areaRing, o = NGUONG) {
  const lanes = lanesOf(net);
  const deg = new Map();
  for (const r of net.roads || []) for (const nd of [r.nodes?.[0], r.nodes?.at(-1)]) if (nd != null) deg.set(nd, (deg.get(nd) || 0) + 1);
  const edgeOf = r => String(r.id).split(':')[0];
  const cosMax = Math.cos((o.cutGoc * Math.PI) / 180);
  const bad = [];
  let n = 0;
  for (const r of lanes) {
    for (const end of [0, 1]) {
      const nd = end ? r.nodes?.at(-1) : r.nodes?.[0];
      if (nd != null && deg.get(nd) !== 1) continue;
      const P = end ? r.pts.at(-1) : r.pts[0];
      if (areaRing && areaRing.length >= 3 && (!pointInPolygon(P[0], P[1], [areaRing]) || ringDist(P, areaRing) <= o.cutMep)) continue;
      n++;
      const Q = end ? r.pts.at(-2) : r.pts[1];
      const l = dist(P, Q) || 1, dir = [(P[0] - Q[0]) / l, (P[1] - Q[1]) / l];
      let hit = null;
      for (const s of lanes) {
        if (s === r || edgeOf(s) === edgeOf(r)) continue;
        // điểm gần nhất của s trong nón hướng kéo dài
        for (let i = 1; i < s.pts.length; i++) {
          const a = s.pts[i - 1], b = s.pts[i], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
          const t = Math.max(0, Math.min(1, ((P[0] - a[0]) * dx + (P[1] - a[1]) * dy) / l2));
          const q = [a[0] + dx * t, a[1] + dy * t], d = dist(P, q);
          if (d > o.cutMax || d < 1e-6) continue;
          if (((q[0] - P[0]) * dir[0] + (q[1] - P[1]) * dir[1]) / d < cosMax) continue;
          if (!hit || d < hit.d) hit = { d, s: s.id };
        }
      }
      if (hit) bad.push(`${r.id}@${P[0].toFixed(0)},${P[1].toFixed(0)}→${hit.s} ${hit.d.toFixed(0)} m`);
    }
  }
  return { ten: `không đầu cụt cách lòng khác < ${o.cutMax} m (nón ±${o.cutGoc}°)`, dat: bad.length === 0, giaTri: `${n} đầu cụt trong vùng, ${bad.length} đáng nối`, chiTiet: bad };
}

/**
 * Tỉ lệ diện tích lòng đường (dải rộng `width` dọc polyline đã cắt lùi) nằm trên nước (`waterIndex`, có `hit(x,y)`).
 * Lấy mẫu lưới ≈ buoc m. Trả { ten, dat, giaTri, tiLe, theoDuong: [{ id, m2 }] (lòng ướt nhất trước) }.
 */
export function kiemLongTrenNuoc(net, waterIndex, o = NGUONG, buoc = 1) {
  let tong = 0, uot = 0;
  const per = [];
  for (const r of lanesOf(net)) {
    const pts = trimmed(r);
    if (!pts || !(r.width > 0)) continue;
    const nk = Math.max(2, Math.round(r.width / buoc)), dk = r.width / nk;
    let w = 0, all = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], L = dist(a, b);
      if (L < 1e-9) continue;
      const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], nrm = [-u[1], u[0]];
      const ns = Math.max(1, Math.round(L / buoc)), ds = L / ns;
      for (let s = 0; s < ns; s++) for (let k = 0; k < nk; k++) {
        const t = (s + 0.5) * ds, off = -r.width / 2 + (k + 0.5) * dk;
        const x = a[0] + u[0] * t + nrm[0] * off, y = a[1] + u[1] * t + nrm[1] * off;
        all += ds * dk;
        if (waterIndex.hit(x, y)) w += ds * dk;
      }
    }
    tong += all; uot += w;
    if (w > 1) per.push({ id: r.id, m2: Math.round(w), tiLe: all ? w / all : 0 });
  }
  per.sort((a, b) => b.m2 - a.m2);
  const tiLe = tong ? uot / tong : 0;
  return {
    ten: `lòng đường trên nước < ${(o.nuocMax * 100).toFixed(0)} %`, dat: tiLe < o.nuocMax, tiLe, theoDuong: per,
    giaTri: `${(tiLe * 100).toFixed(2)} % (${Math.round(uot)} / ${Math.round(tong)} m²)`,
    chiTiet: per.slice(0, 6).map(p => `${p.id} ${p.m2} m² (${(p.tiLe * 100).toFixed(0)} %)`),
  };
}

/**
 * Trục chính có hào (tim `tim`, polyline mét): `matCat` mặt cắt cách đều (bỏ mặt cắt cách mặt giao lộ < boQuanhNut m) —
 * điểm lệch `diemNuoc` nằm trong `haoIndex` (mặt nước hào net.waters); mỗi bên có lòng đường ĐÃ XÂY tâm |lech| ∈ gom.
 */
export function kiemHao(net, timPts, haoIndex, o = NGUONG.hao) {
  const cum = cumOf(timPts), L = cum.at(-1), built = lanesOf(net).filter(r => r.built);
  const J = (net.junctions || []).filter(j => !j.osm);
  let xet = 0;
  const bad = [];
  for (let k = 0; k < o.matCat; k++) {
    const s = ((k + 0.5) / o.matCat) * L;
    const { P, n } = frameAt(timPts, cum, s);
    if (J.some(j => junctionDist(P, j) < o.boQuanhNut)) continue;
    xet++;
    const kho = o.diemNuoc.filter(d => !haoIndex.hit(P[0] + n[0] * d, P[1] + n[1] * d));
    const cs = lanesAcross(P, n, o.gom[1] + 8, built).map(c => c.lech);
    const trai = cs.some(v => v >= o.gom[0] && v <= o.gom[1]), phai = cs.some(v => -v >= o.gom[0] && -v <= o.gom[1]);
    if (kho.length || !trai || !phai) bad.push(`s=${s.toFixed(0)}: ${kho.length ? `không nước tại ${kho.join(',')}` : ''}${!trai || !phai ? ` lòng đã xây ${cs.map(v => v.toFixed(1)).join(',') || '—'}` : ''}`);
  }
  return { ten: `trục chính: hào ±25 m là nước, đường gom ${o.gom[0]}…${o.gom[1]} m đã xây hai bên`, dat: xet > 0 && bad.length === 0, giaTri: `${xet - bad.length}/${xet} mặt cắt đạt`, chiTiet: bad };
}

/**
 * Đường hai bên kênh (tim `tim`): mặt cắt mỗi `buoc` m (bỏ boDau m hai đầu và quanh mặt giao lộ) — đúng 2 lòng đường cắt
 * mặt cắt trong ±(lech[1] + 4) m, mỗi bên một, tâm |lech| ∈ lech; điểm tim là nước (`waterIndex`) — hoặc lô dải giữa
 * (`lotIndex`: quy hoạch có đoạn dải giữa là lô cây xanh, không phải kênh, như tim 13 s ≈ 400–600 m) — và không lòng nào
 * phủ. Đạt khi tỉ lệ mặt cắt đạt ≥ datToiThieu.
 */
export function kiemKenh(net, tim, timPts, waterIndex, o = NGUONG.kenh, lotIndex = null) {
  const cum = cumOf(timPts), L = cum.at(-1), lanes = lanesOf(net);
  const J = (net.junctions || []).filter(j => !j.osm);
  let xet = 0, soNuoc = 0;
  const bad = [];
  for (let s = o.boDau; s <= L - o.boDau; s += o.buoc) {
    const { P, n } = frameAt(timPts, cum, s);
    if (J.some(j => junctionDist(P, j) < o.boQuanhNut)) continue;
    xet++;
    const cs = lanesAcross(P, n, o.lech[1] + 4, lanes);
    const ok2 = cs.length === 2 && cs[0].lech < 0 && cs[1].lech > 0 && cs.every(c => Math.abs(c.lech) >= o.lech[0] && Math.abs(c.lech) <= o.lech[1]);
    const nuoc = waterIndex.hit(P[0], P[1]);
    if (nuoc) soNuoc++;
    const giua = nuoc || !!(lotIndex && lotIndex.hit(P[0], P[1]));
    const phu = cs.some(c => Math.abs(c.lech) < c.road.width / 2);
    if (!ok2 || !giua || phu) bad.push(`s=${s.toFixed(0)}: lòng ${cs.map(c => `${c.lech.toFixed(1)}/${c.road.width}`).join(',') || '—'}${giua ? '' : ' tim không phải nước/dải giữa'}${phu ? ' lòng phủ kênh' : ''}`);
  }
  const tiLe = xet ? (xet - bad.length) / xet : 0;
  return { ten: `tim ${tim}: 2 lòng hai bên kênh, tâm ${o.lech[0]}…${o.lech[1]} m, kênh còn nước`, dat: xet > 0 && tiLe >= o.datToiThieu, giaTri: `${xet - bad.length}/${xet} mặt cắt đạt (${(tiLe * 100).toFixed(0)} %; tim trên nước ${soNuoc})`, chiTiet: bad };
}

/**
 * Mặt lát (vỉa hè, dải phân cách bê tông) và cỏ dải phân cách nằm trên hào (`haoIndex`, net.waters) — lấy mẫu lưới `buoc` m
 * trong bbox từng mảnh. Hào phải là nước liền: max m² (mặc định 20).
 */
export function kiemLatTrenHao(net, haoIndex, max = 20, buoc = 1) {
  let uot = 0;
  for (const it of [...(net.paved || []), ...(net.greens || [])]) {
    const rings = it.rings || [];
    if (!rings[0] || rings[0].length < 3) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of rings[0]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    for (let x = x0 + buoc / 2; x < x1; x += buoc) for (let y = y0 + buoc / 2; y < y1; y += buoc) {
      if (haoIndex.hit(x, y) && pointInPolygon(x, y, rings)) uot += buoc * buoc;
    }
  }
  return { ten: `vỉa hè / dải phân cách trên hào < ${max} m²`, dat: uot < max, giaTri: `${Math.round(uot)} m²` };
}

/**
 * Mạng xe sa bàn liền: đồ thị xe THẬT (buildRoads → network, Traffic.buildGraph — bỏ cạnh ≤ 0,5 m) trên lòng đã xây +
 * đoạn nối, so với đồ thị "lý tưởng" ghép theo mã nút (mọi đường đã xây chạy xe được, không bỏ cạnh ngắn). Đạt khi số thành
 * phần bằng nhau (mã nút chung mà mạng xe vẫn đứt = lỗi như đoạn nối dài 0 bị bỏ). Thành phần lý tưởng > 1 chỉ khi dữ liệu
 * có lòng đã xây nối với phần còn lại qua đường chưa xây — in ra để biết.
 */
export function kiemMangXe(net, areaRing) {
  const roads = (net.roads || []).filter(r => r.drivable);
  const ring = areaRing && areaRing.length >= 3 ? areaRing : [[-1e7, -1e7], [1e7, -1e7], [1e7, 1e7], [-1e7, 1e7]];
  const R = buildRoads(roads, [], ring, net.junctions || []);
  const T = Object.create(Traffic.prototype);
  T.areaPoly = [ring];
  T.buildGraph(R.network);
  const uf = () => {
    const par = new Map();
    const find = k => { if (!par.has(k)) par.set(k, k); while (par.get(k) !== k) { par.set(k, par.get(par.get(k))); k = par.get(k); } return k; };
    return { find, join: (a, b) => { const x = find(a), y = find(b); if (x !== y) par.set(x, y); } };
  };
  // thật: theo cạnh của Traffic; độ dài lòng sa bàn theo thành phần
  const real = uf();
  for (const e of T.edges) real.join(e.a, e.b);
  const lenBy = new Map();
  for (const e of T.edges) if (e.road.planned) { const k = real.find(e.a); lenBy.set(k, (lenBy.get(k) || 0) + e.L); }
  // lý tưởng: mỗi đường nối mọi mã nút của nó (mã null → mã riêng đường)
  const ideal = uf(), seen = new Set();
  for (const r of roads) {
    const ids = (r.nodes || []).map((n, i) => n ?? `${r.id}@${i}`);
    for (const n of ids) { ideal.find(n); seen.add(n); }
    for (let i = 1; i < ids.length; i++) ideal.join(ids[0], ids[i]);
  }
  const nIdeal = new Set([...seen].map(n => ideal.find(n))).size;
  const comps = [...lenBy.values()].sort((a, b) => b - a), tong = comps.reduce((s, v) => s + v, 0);
  return {
    ten: 'mạng xe sa bàn liền (đồ thị xe = ghép theo mã nút)', dat: comps.length === nIdeal,
    giaTri: `${comps.length} thành phần (theo mã nút ${nIdeal}), thành phần chính ${tong ? ((comps[0] / tong) * 100).toFixed(1) : 0} % chiều dài`,
    thanhPhan: comps.length, lyTuong: nIdeal,
  };
}

/** Thời gian dựng mạng đường. */
export function kiemThoiGian(net, max = NGUONG.msMax) {
  const ms = net.stats?.ms ?? NaN;
  return { ten: `buildRoadNet < ${max} ms`, dat: ms < max, giaTri: `${Math.round(ms)} ms` };
}

// ---------------------------------------------------------------- ghép
const featuresOf = x => (Array.isArray(x) ? x : x && Array.isArray(x.features) ? x.features : []);
const polyParts = g => (g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : []);
const lineParts = g => (g?.type === 'LineString' ? [g.coordinates] : g?.type === 'MultiLineString' ? g.coordinates : []);

/** Tim thô `tim` (nối các phần) → polyline mét. */
export function timPts(nen, tim, proj) {
  const f = featuresOf(nen.duong)[tim];
  const out = [];
  for (const cs of lineParts(f?.geometry)) for (const c of cs) {
    const p = proj.toXY(c[0], c[1]);
    if (!out.length || dist(out.at(-1), p) > 1e-6) out.push(p);
  }
  return out;
}

/**
 * Chạy mọi phép kiểm.
 * @param {{ net: object, nen: object, lots: object[], proj: object, areaRing: number[][], nguong?: object }} o
 * @returns {{ dong: { ten, dat, giaTri, chiTiet? }[], dat: boolean }}
 */
export function kiemDuong({ net, nen, lots = [], proj, areaRing, nguong = NGUONG }) {
  const P = c => proj.toXY(c[0], c[1]);
  const water = [], lotP = [];
  for (const l of lots) for (const poly of polyParts(l?.geom)) {
    const rings = poly.map(r => r.map(P));
    lotP.push(rings);
    if (/Songsuoi|Honuoc/.test(l?.chiTieu?.phanLop || '')) water.push(rings);
  }
  for (const f of featuresOf(nen.nuoc)) for (const poly of polyParts(f?.geometry)) water.push(poly.map(r => r.map(P)));
  const hao = (net.waters || []).map(w => w.rings);
  const waterIdx = makeIndex([...water, ...hao]), haoIdx = makeIndex(hao);
  const dong = [kiemNutGan(net, nguong.nutMin), kiemDauCut(net, areaRing, nguong), kiemLongTrenNuoc(net, waterIdx, nguong), kiemMangXe(net, areaRing)];
  const n = featuresOf(nen.duong).length;
  if (n > 0 && hao.length) dong.push(kiemHao(net, timPts(nen, 0, proj), haoIdx, nguong.hao), kiemLatTrenHao(net, haoIdx));
  const lotIdx = makeIndex(lotP);
  for (const t of nguong.kenh.tims) if (t < n) dong.push(kiemKenh(net, t, timPts(nen, t, proj), waterIdx, nguong.kenh, lotIdx));
  dong.push(kiemThoiGian(net, nguong.msMax));
  return { dong, dat: dong.every(d => d.dat) };
}

/** Bảng chữ cho CLI. */
export function inBang(kq, { chiTiet = true } = {}) {
  const w = Math.max(...kq.dong.map(d => d.ten.length));
  const out = [];
  for (const d of kq.dong) {
    out.push(`${d.dat ? 'ĐẠT ' : 'TRƯỢT'}  ${d.ten.padEnd(w)}  ${d.giaTri}`);
    if (chiTiet && d.chiTiet?.length && (!d.dat || d.chiTiet.length <= 6)) for (const c of d.chiTiet.slice(0, 12)) out.push(`        · ${c}`);
  }
  out.push(kq.dat ? 'KẾT QUẢ: ĐẠT' : `KẾT QUẢ: TRƯỢT ${kq.dong.filter(d => !d.dat).length}/${kq.dong.length}`);
  return out.join('\n');
}
