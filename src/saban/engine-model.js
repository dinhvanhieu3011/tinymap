// Dữ liệu sa bàn (gói /canh) → đầu vào của bộ dựng cảnh OSM-app (World.setModel) — thuần (không THREE, không DOM): chạy được
// trong node:test (tests/engine-model.test.mjs).
//
// Cùng đường dựng với ví dụ "KCN Sông Khoai" của trang OSM (src/main.js buildScene): lô → planLandUse (xưởng mái dốc theo lô,
// sân, cây sân, rào, xe đỗ), công trình khảo sát → surveyedToLocal. Đường: mạng sa bàn buildRoadNet (roadnet.js — lòng đường
// theo quy hoạch + hiện trạng, ngã giao, vỉa hè, dải phân cách, đường OSM ngoài khu), đầu cụt nối vào OSM (linkDeadEnds).
// Khác: lô đã có mô hình GLB (chỗ đặt loại 'cong-trinh' trong lô) chỉ trải nền — không sinh công trình (skip), công trình khảo
// sát trong lô đó cũng bỏ (mô hình GLB thay thế).
import { planLandUse, surveyedToLocal, classifyText } from '../landuse.js';
import { parseOSM } from '../osm.js';
import { cleanRing, ensureCCW, ringArea, ringCentroid, pointInPolygon, hashSeed } from '../geo.js';
import { makeEllipsoidProjection } from './proj.js';
import { makeSiteMask, polygonsXY } from './site-mask.js';
import { buildRoadNet } from './roadnet.js';
import { safeOp } from './flat.js';

/** Đường OSM cấp quốc lộ / tỉnh lộ / huyện lộ (và nhánh nối) — luôn dựng dù nằm ngoài khu. */
const MAJOR_OSM = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary',
  'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link']);

const KEEP_STEP = 5; // m — bước lấy mẫu dọc đường khi đo phần chiều dài nằm trong khu
const WET_MAX = 0.25; // đường không phải cấp lớn có ≥ 25% chiều dài trên nước bị bỏ

/** Chỉ mục ô lưới đa giác ([vành ngoài, ...lỗ], mét cục bộ) → hit(x, y). */
function polyIndex(polys, cell = 100) {
  const grid = new Map();
  for (const rings of polys || []) {
    if (!rings?.[0] || rings[0].length < 3) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of rings[0]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const it = { rings, bb: [x0, y0, x1, y1] };
    for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) for (let j = Math.floor(y0 / cell); j <= Math.floor(y1 / cell); j++) {
      const k = i + ',' + j;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(it);
    }
  }
  return (x, y) => {
    for (const { rings, bb } of grid.get(Math.floor(x / cell) + ',' + Math.floor(y / cell)) || []) {
      if (x >= bb[0] && x <= bb[2] && y >= bb[1] && y <= bb[3] && pointInPolygon(x, y, rings)) return true;
    }
    return false;
  };
}

/**
 * Giữ đường OSM ngoài hành lang tim? — đường cấp lớn (MAJOR_OSM) luôn giữ; đường khác giữ khi ≥ 50% CHIỀU DÀI nằm trong
 * `boundary` (mảng đa giác [vành ngoài, ...lỗ], mét cục bộ — ranh khu; điểm trong lỗ tính là ngoài) VÀ < 25% chiều dài nằm
 * trên `water` (đa giác mặt nước cùng dạng: lô sông/hồ quy hoạch, nen.nuoc, hào — đường làng cắt qua lô sông quy hoạch thành
 * cầu cạn 6,5 m dài cả trăm mét). Lấy mẫu tại trung điểm các khúc ≤ KEEP_STEP m, mỗi mẫu có trọng số = độ dài khúc. Đường
 * làng (residential/unclassified…) ngoài khu bị bỏ: rối sa bàn và đưa xe vào ngõ xóm. Không có boundary → bỏ. `water` có
 * thể là mảng đa giác hoặc hàm hit(x, y) dựng sẵn (`waterHit`).
 */
export function keepOsmRoad(road, boundary, water = null) {
  if (MAJOR_OSM.has(road?.kind)) return true;
  const pts = road?.pts || [];
  const polys = (boundary || []).filter(p => p?.[0]?.length >= 3);
  if (pts.length < 2 || !polys.length) return false;
  const inside = (x, y) => polys.some(p => pointInPolygon(x, y, p));
  const wetAt = typeof water === 'function' ? water : water && water.length ? polyIndex(water) : null;
  let total = 0, inLen = 0, wetLen = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(L > 0)) continue;
    const n = Math.max(1, Math.ceil(L / KEEP_STEP)), l = L / n;
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
      total += l;
      if (inside(x, y)) inLen += l;
      if (wetAt && wetAt(x, y)) wetLen += l;
    }
  }
  return total > 0 && inLen * 2 >= total && wetLen < WET_MAX * total;
}

/** Hàm hit(x, y) cho mặt nước (đa giác mét cục bộ) — dựng một lần dùng cho nhiều đường. */
export const waterHit = polys => polyIndex(polys);

/**
 * Nối đầu cụt lòng đường sa bàn vào đường OSM gần nhất (≤ 35 m) — như connectToOsm (planroads.js) nhưng theo quy ước mã
 * nút của buildRoadNet: đầu cụt có mã `null`, đầu lòng tại ngã giao có mã riêng chỉ đoạn nối (`connector`) dùng chung — nên
 * bậc tính trên MỌI đường của mạng, chỉ lòng đã xây chạy xe được (không phải đoạn nối) mới được nối.
 * → { roads (thứ tự như vào, lòng được nối là bản sao), osmRoads (bản sao nếu bị chèn nút), junctions (+ nút `link`, osm: true) }.
 */
export function linkDeadEnds(osmRoads, roads, junctions) {
  const deg = new Map();
  for (const r of roads) for (const n of [r.nodes[0], r.nodes[r.nodes.length - 1]]) if (n != null) deg.set(n, (deg.get(n) || 0) + 1);
  const osm = osmRoads.slice();
  const junc = junctions.slice();
  let k = 0;
  const out = roads.map(r0 => {
    if (r0.connector || r0.drivable === false) return r0;
    let pr = r0;
    for (const end of [0, 1]) {
      const n = end ? pr.nodes[pr.nodes.length - 1] : pr.nodes[0];
      // bậc ≥ 2 (vd. lòng đã xây nối tiếp lòng chưa xây) không phải đầu cụt — cố ý không nối vào OSM
      if (n != null && deg.get(n) !== 1) continue;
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
      if (pr === r0) pr = { ...r0, pts: r0.pts.slice(), nodes: r0.nodes.slice() };
      if (end) { pr.pts.push(best.q); pr.nodes[pr.nodes.length - 1] = null; pr.nodes.push(id); pr.trimEnd = 0; }
      else { pr.pts.unshift(best.q); pr.nodes[0] = null; pr.nodes.unshift(id); pr.trimStart = 0; }
      junc.push({ id, x: best.q[0], y: best.q[1], r: Math.max(pr.width, r.width) / 2 + 0.6, osm: true });
    }
    return pr;
  });
  return { roads: out, osmRoads: osm, junctions: junc };
}

/** phanLop (QHCT) → loại đất của landuse.js. */
export const CAT_OF = {
  DAT_SX_Congnghiep_HT: 'industrial', DAT_Dichvu_HT: 'public', DAT_HTKT_Hatangkhac_HT: 'utility',
  DAT_Cayxanhchuyendung_HT: 'buffer', DAT_HTXH_CayxanhCC_HT: 'green', DAT_KHAC_Songsuoi_HT: 'water', DAT_KHAC_Honuoc_HT: 'water',
};
export const catOf = lot => CAT_OF[lot?.chiTieu?.phanLop] || classifyText(lot?.chiTieu?.loaiDat) || 'other';

/** Nền đất trống giữa các lô (sáng, như trang Phú Hà). */
export const GROUND = '#e2dfd7';

const featuresOf = x => {
  if (!x) return [];
  if (Array.isArray(x)) return x.flatMap(featuresOf);
  if (x.type === 'FeatureCollection') return x.features || [];
  if (x.type === 'Feature') return [x];
  return x.type && x.coordinates ? [{ type: 'Feature', properties: {}, geometry: x }] : [];
};
const polysOf = g => (g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : []);

function convexHull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
/** Nới đa giác lồi CCW ra ngoài d mét (dời cạnh, giao cạnh kề). */
function grow(ring, d) {
  const n = ring.length, L = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = (b[1] - a[1]) / l, ny = -(b[0] - a[0]) / l; // phải = ra ngoài (CCW)
    L.push({ p: [a[0] + nx * d, a[1] + ny * d], t: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] });
  }
  return ring.map((q, i) => {
    const A = L[(i + n - 1) % n], B = L[i], den = A.t[0] * B.t[1] - A.t[1] * B.t[0];
    if (Math.abs(den) < 1e-9) return B.p;
    const u = ((B.p[0] - A.p[0]) * B.t[1] - (B.p[1] - A.p[1]) * B.t[0]) / den;
    return [A.p[0] + A.t[0] * u, A.p[1] + A.t[1] * u];
  });
}

/**
 * @param canh   gói /canh ({ duAn, nen, lo, congTrinh, thuVien })
 * @param opts   { osmRoads: true = vẽ lại đường OSM ngoài hành lang (mặc định bỏ), surveyed: GeoJSON features (công trình khảo sát, WGS84) | null, skipLots: Set<ma lô> (đã có GLB),
 *                 density (0..1, mặc định 0.7), seed }
 * → { proj, areaRing, osm, buildings, solar, parked, edgeLamps, yardOk, siteOk, groundColor, plan, surveyedUsed, skipLots,
 *     roadnet (thống kê buildRoadNet: edges, lanes, junctions, built, unbuilt, ms…) }
 * siteOk(x, y): vật sinh tự động (cây, đèn) chỉ được nằm trong ranh (+5 m) và trong lô hoặc dải ven đường 15 m (site-mask.js) —
 * vùng dựng areaRing rộng hơn khu (làng, ruộng, ao ngoài ranh ở góc tây-bắc), bộ dựng OSM trồng cây dọc mọi bờ nước/đường trong đó.
 */
export function buildEngineModel(canh, opts = {}) {
  const { duAn, nen = {}, lo: lots = [] } = canh;
  const proj = makeEllipsoidProjection(duAn.goc.lat, duAn.goc.lon);
  const density = opts.density ?? 0.7;
  const seed = opts.seed ?? hashSeed('saban:' + (duAn.id || ''));
  const skip = new Set([...(opts.skipLots || [])].map(String));

  // vùng dựng: bao lồi của ranh + mọi lô, nới 80 m (đường sát ranh vẫn thấy)
  const pts = [];
  for (const f of featuresOf(nen.ranh)) for (const poly of polysOf(f.geometry)) for (const c of poly[0]) pts.push(proj.toXY(c[0], c[1]));
  for (const l of lots) for (const poly of polysOf(l.geom)) for (const c of poly[0]) pts.push(proj.toXY(c[0], c[1]));
  const areaRing = pts.length >= 3 ? grow(ensureCCW(convexHull(pts)), 80) : [[-300, -300], [300, -300], [300, 300], [-300, 300]];

  // thửa cho planLandUse (vòng lon/lat), mỗi phần của MultiPolygon một thửa
  const parcels = [];
  // nước quy hoạch không có thật trên ảnh (duAn.hienTrang.nuocAn: 'lo:<mã>' | 'nuoc:<chỉ số feature nen.nuoc>'): không vẽ nước
  const nuocAn = new Set(duAn.hienTrang?.nuocAn || []);
  const laLoNuoc = l => /Songsuoi|Honuoc/.test(String(l?.chiTieu?.phanLop || ''));
  for (const l of lots) {
    if (laLoNuoc(l) && nuocAn.has('lo:' + l.ma)) continue;
    const cat = catOf(l);
    for (const poly of polysOf(l.geom)) parcels.push({
      rings: poly, cat, label: String(l.chiTieu?.loaiDat ?? ''),
      props: { kyhieu: l.ma, matdoxd: l.chiTieu?.matDo, tangcao: l.chiTieu?.tangCao, id: l.id },
    });
  }
  // mạng đường sa bàn; đầu cụt của lòng đường đã xây (chạy xe được, không phải đoạn nối qua ngã giao) nối vào OSM
  const net = buildRoadNet({ nen, lots, hienTrang: duAn.hienTrang, proj, areaRing, warn: console.warn });
  // hào giữa trục chính: bỏ phần nằm trong duAn.hienTrang.vungBoNuoc ([x0, y0, x1, y1] m cục bộ) — chỗ ảnh vệ tinh chưa có nước (vd. mặt ngã tư)
  for (const [x0, y0, x1, y1] of duAn.hienTrang?.vungBoNuoc || []) {
    const cut = [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
    net.waters = net.waters.flatMap(w => {
      const mp = safeOp('difference', [w.rings.map(r => (r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r : [...r, r[0]]))], [cut]);
      return mp.map(poly => ({ ...w, rings: poly.map(r => r.slice(0, -1)) }));
    });
  }
  // đường OSM giữ theo ranh khu (nen.ranh); thiếu ranh → theo vùng dựng areaRing (OSM đã cắt theo areaRing nên gần như giữ hết)
  const ranhXY = polygonsXY(nen.ranh, proj).filter(p => p?.[0]?.length >= 3);
  const boundary = ranhXY.length ? ranhXY : [[areaRing]];
  // nước: lô sông/hồ quy hoạch + nen.nuoc + hào (net.waters) — đường làng chạy trên lô sông quy hoạch không giữ
  const waterPolys = net.waters.map(w => w.rings);
  for (const l of lots) {
    if (!/Songsuoi|Honuoc/.test(String(l?.chiTieu?.phanLop || ''))) continue;
    for (const poly of polysOf(l.geom)) waterPolys.push(poly.map(r => r.map(c => proj.toXY(c[0], c[1]))));
  }
  for (const f of featuresOf(nen.nuoc)) for (const poly of polysOf(f.geometry)) waterPolys.push(poly.map(r => r.map(c => proj.toXY(c[0], c[1]))));
  const wet = waterHit(waterPolys);
  // đường OSM (dựng từ ảnh vệ tinh) mặc định BỎ — sa bàn chỉ giữ mạng quy hoạch (trục chính + đường vào nhà máy);
  // `osmDuong` vẫn dùng để tra hiện trạng đã/chưa xây trong buildRoadNet. opts.osmRoads=true để vẽ lại đường OSM.
  const osmKeep = opts.osmRoads ? net.osmRoads.filter(r => keepOsmRoad(r, boundary, wet)) : [];
  const linked = linkDeadEnds(osmKeep, net.roads, net.junctions);
  const roads = linked.roads.concat(linked.osmRoads);
  const junctions = linked.junctions;

  // công trình khảo sát: bỏ phần nằm trong lô có GLB
  let surveyed = null, surveyedUsed = 0;
  if (opts.surveyed?.length) {
    const skipPolys = [];
    for (const l of lots) if (skip.has(String(l.ma))) for (const poly of polysOf(l.geom)) skipPolys.push(poly.map(r => cleanRing(r.map(c => proj.toXY(c[0], c[1])))));
    const keep = opts.surveyed.filter(f => {
      const ring = polysOf(f.geometry)[0]?.[0];
      if (!ring) return false;
      const c = ringCentroid(ring.map(q => proj.toXY(q[0], q[1])));
      return !skipPolys.some(p => pointInPolygon(c[0], c[1], p));
    });
    surveyedUsed = keep.length;
    if (keep.length) surveyed = surveyedToLocal(keep, proj);
  }

  const osm0 = parseOSM({ elements: [] }, proj, areaRing);
  const plan = planLandUse({
    parcels, proj, areaRing, osm: osm0, realBuildings: [], seed, density, roads, junctions,
    keyOf: p => (p.props?.kyhieu == null ? null : String(p.props.kyhieu)), surveyed, skip,
  });
  const waterExtra = [];
  featuresOf(nen.nuoc).forEach((f, fi) => {
    if (nuocAn.has('nuoc:' + fi)) return;
    for (const poly of polysOf(f.geometry)) {
      const rings = poly.map(r => cleanRing(r.map(c => proj.toXY(c[0], c[1])))).filter(r => r.length >= 3);
      if (rings.length && Math.abs(ringArea(rings[0])) > 1) { rings[0] = ensureCCW(rings[0]); waterExtra.push({ rings }); }
    }
  });
  const osm = {
    ...osm0,
    greens: osm0.greens.concat(
      plan.paved.map(p => ({ kind: 'paved', color: p.color, rings: p.rings })), plan.greens,
      net.paved.map(p => ({ kind: 'paved', color: p.color, rings: p.rings })), // vỉa hè, dải phân cách bê tông
      net.greens.map(g => ({ kind: 'lawn', rings: g.rings })),                // dải phân cách cỏ, dải hiện trạng 'co'
    ),
    waterAreas: osm0.waterAreas.concat(plan.waters.map(w => ({ rings: w.rings })), waterExtra, net.waters.map(w => ({ rings: w.rings }))),
    trees: osm0.trees.concat(plan.edgeTrees),
    barriers: osm0.barriers.concat(plan.barriers),
    roads,
    junctions,
  };
  const siteOk = makeSiteMask({
    ranh: polygonsXY(nen.ranh, proj),
    lots: parcels.flatMap(p => polygonsXY({ type: 'Polygon', coordinates: p.rings }, proj)),
    roads: roads.filter(r => !r.connector),
  });
  // cây riêng: bỏ cây trong / sát ranh lô trống (ruộng, ao, đất trống không có GLB) — xem treeKeeperForEmptyLots
  const keepTree = treeKeeperForEmptyLots(canh, proj);
  return {
    proj, areaRing, osm, buildings: plan.buildings, solar: plan.solar, parked: plan.parked, edgeLamps: plan.edgeLamps,
    yardOk: plan.yardOk, siteOk, treeOk: (x, y) => siteOk(x, y) && keepTree(x, y), groundColor: GROUND, plan, seed, surveyedUsed, skipLots: skip, roadnet: net.stats,
  };
}

/**
 * Lô (mã) đã có mô hình công trình đặt sẵn: chỗ đặt (không chờ đặt) của mẫu loại 'cong-trinh' — lô chính lo[0].
 * → Set<mã lô>.
 */
/**
 * Bộ lọc cây cho lô TRỐNG (ruộng, ao, đất trống — không có chỗ đặt GLB): bỏ cây nằm trong lô và trong dải `band` m quanh ranh (cây
 * hàng rào, vỉa hè lô). Cây dọc đường trục / ngoài dải giữ. → (x, y) => boolean (true = giữ). Dùng chung trang sửa và dựng tile.
 */
export function treeKeeperForEmptyLots(canh, proj, band = 12) {
  const withGlb = lotsWithModels(canh);
  const rings = [];
  for (const l of canh.lo || []) {
    if (withGlb.has(String(l.ma))) continue;
    for (const poly of polysOf(l.geom)) {
      const r = cleanRing(poly[0].map(c => proj.toXY(c[0], c[1])));
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const p of r) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
      rings.push({ r, x0: x0 - band, x1: x1 + band, y0: y0 - band, y1: y1 + band });
    }
  }
  const seg = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy; const t = L > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L)) : 0; return Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y); };
  return (x, y) => {
    for (const { r, x0, x1, y0, y1 } of rings) {
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      if (pointInPolygon(x, y, [r])) return false;
      for (let i = 0, n = r.length; i < n; i++) if (seg(x, y, r[i], r[(i + 1) % n]) <= band) return false;
    }
    return true;
  };
}

export function lotsWithModels(canh) {
  const assets = new Map((canh.thuVien || []).map(a => [a.id, a]));
  const ma = new Map((canh.lo || []).map(l => [l.id, l.ma]));
  const out = new Set();
  for (const ct of canh.congTrinh || []) {
    if (ct.trangThai === 'cho-dat' || assets.get(ct.moHinh)?.loai !== 'cong-trinh') continue;
    const id = ct.lo?.[0];
    if (id && ma.has(id)) out.add(String(ma.get(id)));
  }
  return out;
}
