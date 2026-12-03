// Dữ liệu sa bàn (gói /canh) → đầu vào của bộ dựng cảnh OSM-app (World.setModel) — thuần (không THREE, không DOM): chạy được
// trong node:test (tests/engine-model.test.mjs).
//
// Cùng đường dựng với ví dụ "KCN Sông Khoai" của trang OSM (src/main.js buildScene): lô → planLandUse (xưởng mái dốc theo lô,
// sân, cây sân, rào, xe đỗ), tim đường → roadsFromLines (vạch kẻ, vỉa hè, nút giao), công trình khảo sát → surveyedToLocal.
// Khác: lô đã có mô hình GLB (chỗ đặt loại 'cong-trinh' trong lô) chỉ trải nền — không sinh công trình (skip), công trình khảo
// sát trong lô đó cũng bỏ (mô hình GLB thay thế).
import { planLandUse, surveyedToLocal, classifyText } from '../landuse.js';
import { parseOSM } from '../osm.js';
import { cleanRing, ensureCCW, ringArea, ringCentroid, pointInPolygon, hashSeed } from '../geo.js';
import { makeEllipsoidProjection } from './proj.js';
import { makeSiteMask, polygonsXY } from './site-mask.js';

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
 * @param opts   { surveyed: GeoJSON features (công trình khảo sát, WGS84) | null, skipLots: Set<ma lô> (đã có GLB),
 *                 density (0..1, mặc định 0.7), seed }
 * → { proj, areaRing, osm, buildings, solar, parked, edgeLamps, yardOk, siteOk, groundColor, plan, surveyedUsed, skipLots }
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
  for (const l of lots) {
    const cat = catOf(l);
    for (const poly of polysOf(l.geom)) parcels.push({
      rings: poly, cat, label: String(l.chiTieu?.loaiDat ?? ''),
      props: { kyhieu: l.ma, matdoxd: l.chiTieu?.matDo, tangcao: l.chiTieu?.tangCao, id: l.id },
    });
  }
  const roadLines = featuresOf(nen.duong).filter(f => /LineString/.test(f.geometry?.type || ''));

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
    parcels, proj, areaRing, osm: osm0, realBuildings: [], seed, density, roadLines,
    keyOf: p => (p.props?.kyhieu == null ? null : String(p.props.kyhieu)), surveyed, skip,
  });
  const waterExtra = [];
  for (const f of featuresOf(nen.nuoc)) for (const poly of polysOf(f.geometry)) {
    const rings = poly.map(r => cleanRing(r.map(c => proj.toXY(c[0], c[1])))).filter(r => r.length >= 3);
    if (rings.length && Math.abs(ringArea(rings[0])) > 1) { rings[0] = ensureCCW(rings[0]); waterExtra.push({ rings }); }
  }
  const osm = {
    ...osm0,
    greens: osm0.greens.concat(plan.paved.map(p => ({ kind: 'paved', color: p.color, rings: p.rings })), plan.greens),
    waterAreas: osm0.waterAreas.concat(plan.waters.map(w => ({ rings: w.rings })), waterExtra),
    trees: osm0.trees.concat(plan.edgeTrees),
    barriers: osm0.barriers.concat(plan.barriers),
    roads: plan.roads,
    junctions: plan.junctions,
  };
  const siteOk = makeSiteMask({
    ranh: polygonsXY(nen.ranh, proj),
    lots: parcels.flatMap(p => polygonsXY({ type: 'Polygon', coordinates: p.rings }, proj)),
    roads: plan.roads,
  });
  return {
    proj, areaRing, osm, buildings: plan.buildings, solar: plan.solar, parked: plan.parked, edgeLamps: plan.edgeLamps,
    yardOk: plan.yardOk, siteOk, groundColor: GROUND, plan, seed, surveyedUsed, skipLots: skip,
  };
}

/**
 * Lô (mã) đã có mô hình công trình đặt sẵn: chỗ đặt (không chờ đặt) của mẫu loại 'cong-trinh' — lô chính lo[0].
 * → Set<mã lô>.
 */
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
