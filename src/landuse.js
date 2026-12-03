// Bản đồ sử dụng đất / quy hoạch (Shapefile) đọc ngay trong trình duyệt, không gửi đi đâu.
// Phân loại theo chữ tiếng Việt (vd. cột loaiDat) và ký hiệu kiểu Thông tư 04/2022/TT-BXD (DAT_O_, DAT_SX_, DAT_HTKT_...),
// rồi dựng mỗi loại một kiểu công trình. Mọi công trình dựng từ quy hoạch đều là ƯỚC TÍNH (source = 'plan').
import getShapefile, { parseShp, parseDbf, combine } from 'shpjs';
import { Occupancy, rectCorners, resFor } from './infill.js';
import { planZone, planRoads } from './planroads.js';
import { makeProjection } from './geo.js';
import { bboxOf, bboxIntersects, cleanRing, ensureCCW, ensureCW, orientedRect, pointInPolygon, ringArea, ringCentroid, hashSeed, rng } from './geo.js';

// ---------------- loại đất ----------------
export const CATEGORIES = {
  residential: { label: 'Nhà ở', map: '#f6c28b', ground: '#ddd3bf', build: true, housing: true },
  social: { label: 'Nhà ở xã hội, tái định cư', map: '#f2a65a', ground: '#dcd2bd', build: true, housing: true },
  mixed: { label: 'Hỗn hợp nhà ở, dịch vụ', map: '#e88f6a', ground: '#d9d0bd', build: true, housing: true },
  public: { label: 'Dịch vụ, công cộng', map: '#e85d5d', ground: '#e2d9c6', build: true },
  school: { label: 'Trường học', map: '#f08fb0', ground: '#e3d8c2', build: true },
  health: { label: 'Y tế', map: '#e36b9c', ground: '#e5ddd0', build: true },
  religious: { label: 'Tôn giáo, tín ngưỡng', map: '#c98d4e', ground: '#e2d4b8', build: true },
  industrial: { label: 'Công nghiệp, kho bãi', map: '#a98bc9', ground: '#cbc7bf', build: true },
  utility: { label: 'Hạ tầng kỹ thuật', map: '#9aa3ad', ground: '#c4c2bd', build: true },
  solar: { label: 'Điện mặt trời', map: '#3b5c8f', ground: '#b9b29a' },
  parking: { label: 'Bãi đỗ xe', map: '#8b8f96', ground: '#6d7076' },
  road: { label: 'Đường giao thông', map: '#6b6f76', ground: '#5a5d63' },
  green: { label: 'Cây xanh, công viên', map: '#7cc56b', green: 'park' },
  buffer: { label: 'Cây xanh cách ly', map: '#4f9a52', green: 'wood' },
  sport: { label: 'Thể dục thể thao', map: '#9fd67f', green: 'pitch' },
  water: { label: 'Sông, hồ, mặt nước', map: '#5aa7e0', water: true },
  farm: { label: 'Nông nghiệp', map: '#d8d48a', green: 'farm' },
  other: { label: 'Khác', map: '#b9b9b9' },
};

const RULES = [
  ['water', /sông|suối|kênh|rạch|mặt nước|ao hồ|\bhồ\b|songsuoi|\bson\b|\bmnc\b/],
  ['solar', /điện mặt trời|năng lượng mặt trời|dien ?mat ?troi|solar/],
  ['buffer', /cây xanh.*(công nghiệp|cách ly|chuyên dụng)|cách ly|cayxanhhanche|cayxanhchuyendung|cxcl/],
  ['green', /cây xanh|công viên|vườn hoa|cayxanh|\bcx\b|cvcx/],
  ['sport', /thể dục|thể thao|sân vận động|theducthethao|tdtt/],
  ['road', /đường giao thông|giao thông|duonggt|\bdgt\b/],
  ['parking', /bãi đỗ|bãi xe|đỗ xe|baidoxe/],
  ['utility', /hạ tầng kỹ thuật|htkt|hatang|đầu mối|xử lý|trạm biến/],
  ['industrial', /công nghiệp|kho bãi|kho tàng|sản xuất|congnghiep|\bskc\b|\bskk\b|nhà máy|xưởng|hatch cn/],
  ['school', /trường|giáo dục|mầm non|truong|\bdgd\b/],
  ['health', /y tế|bệnh viện|trạm xá|yte|\bdyt\b/],
  ['religious', /tôn giáo|tín ngưỡng|đình|chùa|nhà thờ|\bton\b|\btin\b/],
  ['mixed', /hỗn hợp|honhop/],
  ['social', /tái định cư|nhà ở xã hội|noxh|\btđc\b|\btdc\b/],
  ['residential', /nhà ở|đất ở|nhóm nhà|liền kề|biệt thự|làng xóm|\bodt\b|\bont\b|dat_o_|langxom/],
  ['public', /dịch vụ|công cộng|hành chính|thương mại|văn hoá|văn hóa|cơ quan|an ninh|quốc phòng|dvcc|\btmd\b/],
  ['farm', /nông nghiệp|trồng lúa|hoa màu|\blua\b|\bluk\b|\bhnk\b|\bcln\b/],
];

export function classifyText(text) {
  const t = String(text || '').toLowerCase();
  for (const [cat, re] of RULES) if (re.test(t)) return cat;
  return null;
}

/** Chọn cột loại đất: cột có nhiều giá trị khớp quy tắc nhất (ưu tiên tên cột quen thuộc). */
export function detectField(features) {
  const names = new Set();
  for (const f of features.slice(0, 200)) Object.keys(f.properties || {}).forEach(k => names.add(k));
  let best = null, bestScore = -1;
  for (const k of names) {
    let hit = 0;
    for (const f of features.slice(0, 400)) if (classifyText(f.properties[k])) hit++;
    const bonus = /lo[aạ]i ?d[aấ]t|ph[aâ]n ?lo[aạ]i|mdsd|m[uụ]c ?đ[ií]ch|kyhieu|k[yý] ?hi[eệ]u|chucnang|ch[uứ]c ?n[aă]ng|landuse/i.test(k) ? 50 : 0;
    if (hit + bonus > bestScore) { bestScore = hit + bonus; best = k; }
  }
  return best;
}

export function categorize(props, field) {
  const main = classifyText(props[field]);
  if (main) return main;
  // dự phòng: các cột ký hiệu khác (style, layer...)
  for (const [k, v] of Object.entries(props)) if (k !== field && typeof v === 'string') { const c = classifyText(v); if (c) return c; }
  return 'other';
}

// ---------------- đọc file ----------------
/** Nhận FileList: một .zip, hoặc bộ .shp + .dbf (+ .prj, .cpg). Trả { name, features } với toạ độ WGS84. */
export async function readShapefile(files) {
  files = [...files];
  const zip = files.find(f => /\.zip$/i.test(f.name));
  const gj = files.find(f => /\.(geo)?json$/i.test(f.name));
  let geo, name;
  if (!zip && gj) {
    geo = JSON.parse(await gj.text());
    name = gj.name.replace(/\.(geo)?json$/i, '');
  } else if (zip) {
    geo = await getShapefile(await zip.arrayBuffer());
    name = zip.name.replace(/\.zip$/i, '');
  } else {
    const shp = files.find(f => /\.shp$/i.test(f.name));
    if (!shp) throw new Error('Cần file .zip, .geojson, hoặc bộ .shp + .dbf (+ .prj)');
    const base = shp.name.replace(/\.shp$/i, '').toLowerCase();
    const pick = ext => files.find(f => f.name.toLowerCase() === base + ext);
    const dbf = pick('.dbf'), prj = pick('.prj'), cpg = pick('.cpg');
    const parts = [parseShp(await shp.arrayBuffer(), prj ? await prj.text() : undefined)];
    if (dbf) parts.push(parseDbf(await dbf.arrayBuffer(), cpg ? await cpg.text() : undefined));
    geo = combine(parts);
    name = shp.name.replace(/\.shp$/i, '');
  }
  const collections = Array.isArray(geo) ? geo : [geo];
  // nhiều lớp trong zip: lớp đường (tim đường) tách riêng để dựng giao thông chuẩn
  const lines = collections.flatMap(fc => (fc.features || []).filter(f => /LineString/.test(f.geometry?.type)));
  return fromGeoJSON(name, collections.flatMap(fc => fc.features || []), lines);
}

/** GeoJSON (WGS84) -> lớp quy hoạch. lines: tim đường quy hoạch (tuỳ chọn), extras: { rails, lamps } (tuỳ chọn). */
export function fromGeoJSON(name, polygonFeatures, lines = [], extras = {}) {
  const features = [];
  for (const f of polygonFeatures) {
    const g = f.geometry;
    if (!g) continue;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    for (const rings of polys) if (rings[0] && rings[0].length >= 4) features.push({ rings, properties: f.properties || {} });
  }
  if (!features.length) throw new Error('File không có đa giác nào (cần lớp vùng/polygon)');
  const [x0, y0, x1, y1] = bboxOf(features.flatMap(f => f.rings[0]));
  if (x0 < -180 || x1 > 180 || y0 < -90 || y1 > 90) throw new Error('Toạ độ không phải kinh/vĩ độ. Hãy kèm file .prj (vd. VN-2000) để chuyển sang WGS84.');
  return { name, features, bbox: [x0, y0, x1, y1], roadLines: lines, ...extras };
}

// ---------------- dựng theo loại đất ----------------
/**
 * @param parcels [{ rings (lon/lat), cat, label }] đã lọc theo khu
 * @returns { parcelsXY, greens, waters, paved, buildings, solar, parked, edgeTrees, edgeLamps, allowRings, coverage, groundColor }
 */
/** Tổng các số mét trong chuỗi kiểu "2x7.5m+2x12.25m" -> 39.5. */
export function sumMeters(s) {
  let t = 0;
  for (const part of String(s || '').split('+')) {
    const m = part.match(/(?:(\d+(?:[.,]\d+)?)\s*x\s*)?(\d+(?:[.,]\d+)?)\s*m/i);
    if (m) t += (m[1] ? parseFloat(m[1].replace(',', '.')) : 1) * parseFloat(m[2].replace(',', '.'));
  }
  return t;
}

/**
 * Lớp tim đường quy hoạch (GeoJSON LineString/MultiLineString) -> mạng đường cục bộ có nút giao.
 * Đường được cắt tại mọi điểm giao / đầu mút chạm nhau (sai số `snap` m), bề rộng = lòng đường (dorongld), dự phòng lộ giới.
 */
export function roadsFromLines(features, proj, snap = 1.5) {
  const lines = [];
  for (const f of features) {
    const g = f.geometry, p = f.properties || {};
    const parts = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    const carriage = sumMeters(p.dorongld), lg = +p.logioi || sumMeters(p.chigioidd);
    const width = Math.max(6, Math.min(48, carriage || lg * 0.6 || 10));
    const kind = width >= 24 ? 'primary' : width >= 14 ? 'secondary' : width >= 9 ? 'tertiary' : 'residential';
    for (const cs of parts) {
      const pts = cleanRing(cs.map(c => proj.toXY(c[0], c[1])));
      if (pts.length >= 2) lines.push({ pts, width, kind, name: p.ten || p.tendoituon || '', props: p });
    }
  }
  // điểm cắt: giao nhau giữa hai đoạn, hoặc đầu mút nằm sát đoạn khác
  const cuts = lines.map(() => []);
  const segHit = (a, b, c, d) => {
    const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-9) return null;
    const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + r[0] * t, a[1] + r[1] * t] : null;
  };
  const project = (P, pts) => { // điểm gần nhất trên polyline
    let best = null;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((P[0] - a[0]) * dx + (P[1] - a[1]) * dy) / l2)), q = [a[0] + dx * t, a[1] + dy * t], d = Math.hypot(q[0] - P[0], q[1] - P[1]);
      if (!best || d < best.d) best = { d, q };
    }
    return best;
  };
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const A = lines[i].pts, B = lines[j].pts;
    for (let a = 1; a < A.length; a++) for (let b = 1; b < B.length; b++) {
      const q = segHit(A[a - 1], A[a], B[b - 1], B[b]);
      if (q) { cuts[i].push(q); cuts[j].push(q); }
    }
    for (const [L, M, k] of [[A, B, j], [B, A, i]]) for (const e of [L[0], L[L.length - 1]]) {
      const pr = project(e, M);
      if (pr && pr.d < snap) { cuts[k].push(pr.q); cuts[k === i ? j : i].push(pr.q); }
    }
  }
  // gom điểm cắt gần nhau thành một nút
  const nodes = [];
  const nodeOf = q => { for (const n of nodes) if (Math.hypot(n[0] - q[0], n[1] - q[1]) < snap) return n; nodes.push([q[0], q[1]]); return nodes[nodes.length - 1]; };
  for (const cs of cuts) for (let k = 0; k < cs.length; k++) cs[k] = nodeOf(cs[k]);
  const key = n => 'pl' + nodes.indexOf(n);
  // chia polyline theo điểm cắt
  const roads = [], deg = new Map();
  lines.forEach((ln, li) => {
    const cum = [0];
    for (let i = 1; i < ln.pts.length; i++) cum.push(cum[i - 1] + Math.hypot(ln.pts[i][0] - ln.pts[i - 1][0], ln.pts[i][1] - ln.pts[i - 1][1]));
    const L = cum[cum.length - 1];
    const sOf = q => { let best = null; for (let i = 1; i < ln.pts.length; i++) { const a = ln.pts[i - 1], b = ln.pts[i], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2)), d = Math.hypot(a[0] + dx * t - q[0], a[1] + dy * t - q[1]); if (!best || d < best.d) best = { d, s: cum[i - 1] + t * (cum[i] - cum[i - 1]) }; } return best.s; };
    const stops = [...new Set(cuts[li])].map(n => ({ n, s: sOf(n) }));
    for (const [e, s] of [[ln.pts[0], 0], [ln.pts[ln.pts.length - 1], L]]) if (!stops.some(x => Math.abs(x.s - s) < snap)) stops.push({ n: nodeOf(e), s });
    stops.sort((a, b) => a.s - b.s);
    for (let k = 1; k < stops.length; k++) {
      const s0 = stops[k - 1], s1 = stops[k];
      if (s1.s - s0.s < 1) continue;
      const pts = [s0.n];
      for (let i = 1; i < ln.pts.length - 1; i++) if (cum[i] > s0.s + 0.5 && cum[i] < s1.s - 0.5) pts.push(ln.pts[i]);
      pts.push(s1.n);
      const nd = pts.map(() => null); nd[0] = key(s0.n); nd[nd.length - 1] = key(s1.n);
      for (const n of [nd[0], nd[nd.length - 1]]) deg.set(n, (deg.get(n) || 0) + 1);
      roads.push({ id: 'plan-line-' + roads.length, kind: ln.kind, pts, width: ln.width, layer: 0, bridge: false, nodes: nd, oneway: false, drivable: true, path: false, name: ln.name, planned: true, props: ln.props });
    }
  });
  // giao lộ: nút bậc >= 3; bán kính = nửa đường rộng nhất đi vào
  const rad = new Map();
  for (const r of roads) for (const n of [r.nodes[0], r.nodes[r.nodes.length - 1]]) rad.set(n, Math.max(rad.get(n) || 0, r.width / 2 + 1));
  const junctions = [];
  for (const [n, d] of deg) if (d >= 3) { const p = nodes[+n.slice(2)]; junctions.push({ id: n, x: p[0], y: p[1], r: rad.get(n) }); }
  for (const r of roads) {
    if (deg.get(r.nodes[0]) >= 3) r.trimStart = rad.get(r.nodes[0]);
    if (deg.get(r.nodes[r.nodes.length - 1]) >= 3) r.trimEnd = rad.get(r.nodes[r.nodes.length - 1]);
  }
  return { roads, junctions };
}

// ---------------- công trình khảo sát (khoanh từ ảnh vệ tinh) ----------------
// loai -> kind dựng 3D; mặt đất -> greens / waters / paved
const SURVEY_KIND = { xuong: 'factory', kho: 'warehouse', van_phong: 'office', nha_phu_tro: 'aux', nha_bao_ve: 'guard', tram_dien: 'utility', bon_be: 'utility', mai_che: 'aux', nha_xe: 'aux', xu_ly_nuoc: 'utility' };
const SURVEY_GROUND = { san_bong: { green: 'pitch' }, san_the_thao: { green: 'pitch', color: '#c0583e' }, cong_vien: { green: 'park' }, tham_co: { green: 'lawn', color: '#7fbf5a' }, cay_xanh: { green: 'wood' }, ho_nuoc: { water: true }, bai_do_xe: { paved: '#6d7076' }, san_be_tong: { paved: '#c9c6bf' }, duong_noi_bo: { paved: '#8a8d92' } };
const SURVEY_HEIGHT = { xuong: 12, kho: 8, van_phong: 10, nha_phu_tro: 5, nha_bao_ve: 3.5, tram_dien: 8, bon_be: 10, mai_che: 5, nha_xe: 4, xu_ly_nuoc: 3.5 };
const SHED = new Set(['factory', 'warehouse']);

/**
 * GeoJSON công trình khoanh từ ảnh (properties: loai, nhom 'nha'|'mat_dat', lo, cao_uoc_m, mau_mai, ten, nguon_cao)
 * -> toạ độ cục bộ. Chiều cao: số trong file (BIM/IFC/ước lượng ghi ở nguon_cao), thiếu thì theo loại. Không đọc gì khác ra HTML.
 */
export function surveyedToLocal(features, proj) {
  const out = { buildings: [], greens: [], waters: [], paved: [], lots: new Set() };
  features.forEach((f, i) => {
    const p = f.properties || {}, g = f.geometry;
    const polys = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
    for (const poly of polys) {
      const rg = cleanRing(poly[0].map(q => proj.toXY(q[0], q[1])));
      if (rg.length < 3) continue;
      const ring = ensureCCW(rg);
      if (p.lo) out.lots.add(String(p.lo));
      if (p.nhom === 'mat_dat') {
        const G = SURVEY_GROUND[p.loai] || { paved: '#c9c6bf' };
        if (G.water) out.waters.push({ rings: [ring] });
        else if (G.green) out.greens.push({ kind: G.green, rings: [ring], ...(G.color && { color: G.color }) });
        else out.paved.push({ rings: [ring], color: G.paved });
        continue;
      }
      const kind = SURVEY_KIND[p.loai] || 'aux';
      const h = Math.max(2.5, Math.min(60, +p.cao_uoc_m || +p.cao_m || SURVEY_HEIGHT[p.loai] || 6));
      const shed = SHED.has(kind);
      const color = /^#[0-9a-f]{6}$/i.test(p.mau_mai || '') ? p.mau_mai : null;
      out.buildings.push({
        id: 'survey/' + i, source: 'survey', rings: [ring], c: ringCentroid(ring), area: Math.abs(ringArea(ring)), bbox: bboxOf(ring),
        seed: hashSeed('survey' + i), height: h, minHeight: 0, levels: shed ? 1 : Math.max(1, Math.round(h / 3.5)),
        estimated: p.nguon_cao !== 'bim' && p.nguon_cao !== 'ifc', type: 'yes', plain: shed,
        color: shed ? '#a9afb6' : '#eceeee', roofColor: color, roofShape: shed && p.kieu_mai === 'doc_2_mai' ? 'gabled' : null,
        roofHeight: shed && p.kieu_mai === 'doc_2_mai' ? 2.4 : undefined, name: String(p.ten || ''), kind, lot: p.lo ? String(p.lo) : null,
        surveyType: String(p.loai || ''), heightSource: String(p.nguon_cao || ''),
      });
    }
  });
  return out;
}

/**
 * keyOf lấy mã lô từ thửa; surveyed: công trình hiện trạng (surveyedToLocal), lô có công trình khoanh thì không sinh khối ước tính.
 * skip: tập mã lô (keyOf) chỉ trải nền, không sinh công trình/cây/rào (vd. lô đã có mô hình GLB đặt riêng ở trang sa bàn).
 * roads/junctions: mạng đường dựng sẵn (vd. buildRoadNet của sa bàn) — có thì dùng thẳng, không dò từ roadLines / khe giữa lô;
 * đoạn nối qua ngã giao (`connector`) không chặn nhà/cây, đường chưa xây (`built: false`) vẫn là hành lang đường nên vẫn chặn.
 */
export function planLandUse({ parcels, proj, areaRing, osm, realBuildings, seed, density, roadLines = null, keyOf = p => p.props?.kyhieu, surveyed = null, skip = null, roads = null, junctions = null }) {
  const r = rng(seed ^ 0x7f4a7c15);
  const areaPoly = [areaRing];
  const abb = bboxOf(areaRing);
  const out = { blockRings: [], greens: [], waters: [], paved: [], buildings: [], solar: [], parked: [], edgeTrees: [], edgeLamps: [], allowRings: [], barriers: [], counts: {} };

  // toạ độ cục bộ
  const P = parcels.map((p, i) => {
    const rings = p.rings.map(rg => cleanRing(rg.map(q => proj.toXY(q[0], q[1])))).filter(rg => rg.length >= 3);
    if (!rings.length) return null;
    rings[0] = ensureCCW(rings[0]);
    for (let k = 1; k < rings.length; k++) rings[k] = ensureCW(rings[k]);
    return { ...p, id: i, rings, bbox: bboxOf(rings[0]), area: Math.abs(ringArea(rings[0])) };
  }).filter(p => p && bboxIntersects(p.bbox, abb));

  // tỉ lệ phủ của bản đồ trong khu (để biến khe giữa các lô thành đường quy hoạch)
  const gres = resFor(abb, 12e6);
  const cov = new Occupancy(abb, gres);
  for (const p of P) cov.fill(p.rings[0], 0);
  const inside = new Occupancy(abb, gres); inside.fill(areaRing, 0);
  let inA = 0, covered = 0;
  for (let k = 0; k < cov.a.length; k++) if (!inside.a[k]) { inA++; if (!cov.a[k]) covered++; }
  out.coverage = inA ? covered / inA : 0;
  // cây trong sân chỉ được mọc trong lô nhà ở / công trình (không mọc trên đường quy hoạch, trong xưởng, bãi xe)
  const yard = new Occupancy(abb, gres);
  for (const p of P) if (['residential', 'social', 'mixed'].includes(p.cat)) yard.fill(p.rings[0], 0);
  out.yardOk = out.coverage > 0.35 ? (x, y) => !yard.at(x, y) : (x, y) => !P.some(p => !['residential', 'social', 'mixed'].includes(p.cat) && x >= p.bbox[0] && x <= p.bbox[2] && y >= p.bbox[1] && y <= p.bbox[3] && pointInPolygon(x, y, p.rings));
  out.groundColor = out.coverage > 0.35 ? '#5f6268' : null;

  // tim đường quy hoạch trong khe giữa các lô (chỉ khi bản đồ phủ phần lớn khu)
  out.roads = []; out.junctions = [];
  if (roads) {
    // mạng đường dựng sẵn: dùng thẳng — kể cả mảng rỗng: cố ý không dò đường từ khe giữa lô (planRoads) nữa
    out.roads = roads; out.junctions = junctions || [];
  } else if (roadLines?.length) {
    // có lớp giao thông: dùng tim đường thật, không dò từ khe giữa lô
    const lr = roadsFromLines(roadLines, proj);
    out.roads = lr.roads; out.junctions = lr.junctions;
  } else if (out.coverage > 0.35) {
    try {
      const land = P.filter(p => p.cat !== 'water' && p.cat !== 'farm').map(p => p.rings[0]);
      const zone = planZone(land, abb, { D: 30, maxCells: 5e6, allRings: P.map(p => p.rings[0]) });
      const pr = planRoads(zone, (x, y) => !inside.at(x, y));
      out.roads = pr.roads; out.junctions = pr.junctions;    } catch (e) { console.warn('Không dò được đường quy hoạch', e); }
  }

  // vật cản chung: nhà thật, đường OSM, ray
  const blocked = new Occupancy(abb, gres);
  blocked.a.fill(0);
  for (const b of realBuildings) { blocked.fill(b.rings[0], 1); }
  for (const rd of osm.roads.concat(out.roads)) if (!rd.connector) for (let i = 1; i < rd.pts.length; i++) blocked.stroke(rd.pts[i - 1], rd.pts[i], rd.width / 2 + 0.5);
  for (const rl of osm.rails) for (let i = 1; i < rl.pts.length; i++) blocked.stroke(rl.pts[i - 1], rl.pts[i], rl.width / 2 + 1.5);

  /** Raster chỉ trống bên trong lô (lùi vào `setback` m) và không vướng vật cản. */
  const parcelOcc = (p, setback) => {
    const pb = [Math.max(p.bbox[0], abb[0]), Math.max(p.bbox[1], abb[1]), Math.min(p.bbox[2], abb[2]), Math.min(p.bbox[3], abb[3])];
    const o = new Occupancy(pb);
    o.fill(p.rings[0], 0);
    for (let k = 1; k < p.rings.length; k++) o.fill(p.rings[k], 1);
    for (const rg of p.rings) for (let i = 0; i < rg.length; i++) o.stroke(rg[i], rg[(i + 1) % rg.length], setback);
    const ins = new Occupancy(pb); ins.fill(areaRing, 0);
    // gộp vật cản chung (cùng lưới gốc khác nhau nên tra theo toạ độ)
    for (let j = 0; j < o.h; j++) for (let i = 0; i < o.w; i++) {
      const k = j * o.w + i;
      if (o.a[k]) continue;
      const x = o.x0 + (i + 0.5) * o.res, y = o.y0 + (j + 0.5) * o.res;
      if (ins.a[k] || blocked.at(x, y)) o.a[k] = 1;
    }
    return o;
  };

  const f = 3.2;
  const addB = (p, ring, levels, opts = {}) => {
    const rg = ensureCCW(ring);
    const id = out.buildings.length;
    const height = opts.height ?? levels * f + 0.6, lv = opts.levels ?? levels;
    out.buildings.push({
      id: 'plan/' + id, source: 'plan', cat: p.cat, landuse: CATEGORIES[p.cat].label, landuseText: p.label, rings: [rg], c: ringCentroid(rg),
      area: Math.abs(ringArea(rg)), bbox: bboxOf(rg), seed: hashSeed('plan' + seed + ':' + id), height, minHeight: 0,
      levels: lv, estimated: true, type: opts.type || 'yes', color: opts.color || null, roofColor: opts.roofColor || null,
      roofShape: opts.roofShape || null, roofHeight: opts.roofHeight, plain: !!opts.plain, worship: !!opts.worship, mark: opts.mark || null, name: '',
      lot: p.lot, kind: opts.kind || null,
    });
  };
  const axes = p => {
    const ob = orientedRect(p.rings[0]);
    if (!ob) return null;
    const [c0, c1, c2] = ob.corners;
    let u = [c1[0] - c0[0], c1[1] - c0[1]], v = [c2[0] - c1[0], c2[1] - c1[1]];
    let lu = Math.hypot(...u), lv = Math.hypot(...v);
    if (lu < lv) { [u, v] = [v, u]; [lu, lv] = [lv, lu]; }
    u = [u[0] / lu, u[1] / lu]; v = [v[0] / lv, v[1] / lv];
    const cx = ob.corners.reduce((s, q) => s + q[0], 0) / 4, cy = ob.corners.reduce((s, q) => s + q[1], 0) / 4;
    return { u, v, lu, lv, c: [cx, cy] };
  };
  /** Lưới khối nhà trong lô theo hướng lô. */
  const grid = (p, o, w, d, gx, gy, levelsFn, opts, max = 400) => {
    const ax = axes(p); if (!ax) return 0;
    let n = 0;
    const nu = Math.max(1, Math.floor((ax.lu + gx) / (w + gx))), nv = Math.max(1, Math.floor((ax.lv + gy) / (d + gy)));
    const offU = -((nu * (w + gx) - gx) / 2) + w / 2, offV = -((nv * (d + gy) - gy) / 2) + d / 2;
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      if (n >= max) return n;
      const cu = offU + i * (w + gx), cv = offV + j * (d + gy);
      const c = [ax.c[0] + ax.u[0] * cu + ax.v[0] * cv, ax.c[1] + ax.u[1] * cu + ax.v[1] * cv];
      for (const k of [1, 0.75, 0.55]) {
        if (o.rectFree(c, ax.u, ax.v, w * k / 2, d * k / 2)) {
          if (r() <= density) { addB(p, rectCorners(c, ax.u, ax.v, w * k / 2, d * k / 2), levelsFn(), opts); o.markRect(c, ax.u, ax.v, w * k / 2 + gx / 2, d * k / 2 + gy / 2); n++; }
          break;
        }
      }
    }
    return n;
  };
  /** Dãy nhà liền kề chạy dọc mép lô (mặt tiền quay ra đường quy hoạch). */
  const rows = (p, o, wMin, wMax, depth, setback, levels, opts) => {
    const ring = p.rings[0];
    let n = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < wMin + 2) continue;
      const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], nn = [-u[1], u[0]]; // pháp tuyến vào trong (vành CCW)
      const w0 = wMin + r() * (wMax - wMin);
      for (let s = 1; s + w0 <= L - 1; ) {
        const c = [a[0] + u[0] * (s + w0 / 2) + nn[0] * (setback + depth / 2), a[1] + u[1] * (s + w0 / 2) + nn[1] * (setback + depth / 2)];
        if (o.rectFree(c, u, nn, w0 / 2, depth / 2)) {
          if (r() <= density) addB(p, rectCorners(c, u, nn, w0 / 2, depth / 2), levels, opts);
          o.markRect(c, u, nn, w0 / 2 + 0.08, depth / 2 + 0.08);
          n++; s += w0 + 0.15;
        } else s += 1.5;
      }
    }
    return n;
  };

  for (const p of P) {
    const C = CATEGORIES[p.cat];
    out.counts[p.cat] = (out.counts[p.cat] || 0) + 1;
    if (C.green) { // mẫu cây của loại đất / lô (bảng cấu hình) ⇒ cây trồng trong mảng xanh theo mẫu đó
      out.greens.push({ kind: C.green, rings: p.rings, landuse: true }); continue;
    }
    if (C.water) { out.waters.push({ rings: p.rings }); continue; }
    if (C.ground) out.paved.push({ rings: p.rings, color: C.ground });
    if (C.housing) out.allowRings.push(p.rings[0]); else out.blockRings.push(p.rings[0]);
    // lô đã khoanh công trình từ ảnh: dựng đúng hiện trạng (thêm sau vòng lặp), không sinh khối ước tính.
    // Xét cả theo vị trí (có đỉnh / tâm công trình nằm trong lô) vì có lô DWG chưa tách được mã, và nhà vắt qua 2 lô.
    if (surveyed && (surveyed.lots.has(String(keyOf(p) ?? '')) || surveyed.buildings.some(b => bboxIntersects(b.bbox, p.bbox)
      && [b.c, ...b.rings[0]].some(q => pointInPolygon(q[0], q[1], p.rings))))) continue;
    if (skip && skip.has(String(keyOf(p) ?? ''))) continue;
    if (density <= 0.01) continue;
    const pr = rng(hashSeed('parcel' + seed + p.id));
    const pick = arr => arr[Math.floor(pr() * arr.length)];
    p.lot = keyOf(p) ?? null;
    const tree = (x, y) => ({ x, y, h: null, lot: p.lot });

    if (C.build && !out.roads.length && !roadLines?.length) { // không có mạng đường nào (kể cả mạng dựng sẵn `roads`)
      // cây + đèn dọc mép lô, phía ngoài (vỉa hè đường quy hoạch)
      const ring = p.rings[0];
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 12) continue;
        const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], out_ = [u[1], -u[0]];
        for (let s = 5; s < L - 4; s += 9 + r() * 3) {
          const x = a[0] + u[0] * s + out_[0] * 2.2, y = a[1] + u[1] * s + out_[1] * 2.2;
          if (pointInPolygon(x, y, areaPoly) && r() < 0.35 + 0.55 * density) out.edgeTrees.push(tree(x, y));
        }
        for (let s = 14; s < L - 6; s += 32) {
          const x = a[0] + u[0] * s + out_[0] * 1.2, y = a[1] + u[1] * s + out_[1] * 1.2;
          if (pointInPolygon(x, y, areaPoly)) out.edgeLamps.push({ x, y, base: 0.05, yaw: Math.atan2(out_[1], out_[0]), tall: true, reach: 1.4 });
        }
      }
    }

    switch (p.cat) {
      case 'residential': case 'social': case 'mixed': {
        const big = p.area > 6000;
        if (p.cat === 'mixed' && big) { const o = parcelOcc(p, 8); grid(p, o, 32, 26, 26, 26, () => 15 + Math.floor(pr() * 12), { color: pick(['#e9eef2', '#d6e2ec', '#f1ece2']), plain: false }); break; }
        if (p.cat === 'social' && big) { const o = parcelOcc(p, 7); grid(p, o, 48, 16, 18, 24, () => 9 + Math.floor(pr() * 4), { color: pick(['#f3efe6', '#e8e3d6', '#f2dfc9']) }); break; }
        const o = parcelOcc(p, 0.8);
        const ax = axes(p);
        const depth = Math.max(8, Math.min(18, ax ? ax.lv / 2 - 2 : 14));
        const levels = (p.cat === 'social' ? 4 : 3) + Math.floor(pr() * 2);
        const style = { color: pick(['#f4efe4', '#f3d9c4', '#e9cfa8', '#d9e4f2', '#f7e6a8', '#ffffff']), roofShape: pr() < 0.35 ? 'hipped' : null };
        rows(p, o, 4.6, 6.2, depth, 1.6, levels, style);
        // biệt thự / nhà vườn ở lõi lô còn trống
        grid(p, o, 11, 13, 6, 6, () => 2 + Math.floor(pr() * 2), { color: pick(['#ffffff', '#f4efe4', '#efe6d2']), roofShape: 'hipped' }, 60);
        break;
      }
      case 'public': {
        const o = parcelOcc(p, 6);
        if (p.area < 2500) { const ax = axes(p); if (ax) grid(p, o, Math.max(10, ax.lu * 0.6), Math.max(8, ax.lv * 0.55), 0, 0, () => 3 + Math.floor(pr() * 3), { kind: 'service' }, 1); }
        else grid(p, o, 38, 22, 14, 14, () => 3 + Math.floor(pr() * 4), { color: pick(['#eef0f2', '#f1e7d6', '#dfe8ee']), kind: 'service' }, 6);
        break;
      }
      case 'health': {
        const o = parcelOcc(p, 6);
        grid(p, o, 42, 18, 12, 14, () => 4 + Math.floor(pr() * 3), { color: '#f6f7f8', roofColor: '#6f9fb0', mark: 'cross' }, 4);
        break;
      }
      case 'school': {
        // trường học Việt Nam: tường vàng, mái ngói đỏ, xếp quanh sân
        const o = parcelOcc(p, 5);
        rows(p, o, 32, 46, 11, 4, 3 + Math.floor(pr() * 2), { color: '#f2cf6b', roofColor: '#b8432f', roofShape: 'hipped' });
        break;
      }
      case 'religious': {
        const o = parcelOcc(p, 4);
        grid(p, o, 20, 13, 0, 0, () => 2, { worship: true, roofShape: 'hipped', color: '#e9d3a3', roofColor: '#a8452e', height: 8 }, 1);
        break;
      }
      case 'industrial': {
        // nhà máy kiểu phối cảnh KCN: dải trước (nhà điều hành, bãi xe, cỏ) + các dãy xưởng thẳng hàng, đường nội bộ bê tông,
        // mỗi xưởng nằm trên thảm cỏ, sân bốc hàng trước cửa. Tổng diện tích xưởng theo mật độ xây dựng (matdoxd) của lô.
        const o = parcelOcc(p, 8);
        const ax = axes(p);
        if (!ax) break;
        const at = (cu, cv) => [ax.c[0] + ax.u[0] * cu + ax.v[0] * cv, ax.c[1] + ax.u[1] * cu + ax.v[1] * cv];
        const box = (cu, cv, hu, hv) => rectCorners(at(cu, cv), ax.u, ax.v, hu, hv);
        const free = (cu, cv, hu, hv) => o.rectFree(at(cu, cv), ax.u, ax.v, hu, hv);
        const lawn = (cu, cv, hu, hv, kind = 'lawn') => out.greens.push({ kind, color: kind === 'lawn' ? '#7fbf5a' : '#d3d0c8', rings: [box(cu, cv, hu, hv)] });
        const roof = pick(['#3f86d6', '#4b8fd8', '#3a7cc4', '#8e9aa6']);
        const wall = pick(['#9ea5ad', '#a9afb6', '#b4b9bf']);
        const cover = Math.max(0.3, Math.min(0.7, (parseFloat(p.props?.matdoxd) || 55) / 100));
        const maxLv = Math.max(2, Math.min(9, +String(p.props?.tangcao || '').split('-').pop() || 3));
        const sb = 9, U = ax.lu / 2 - sb, V = ax.lv / 2 - sb; // nửa kích thước vùng xây dựng (lùi 9 m)
        // dải trước phía -v
        const fd = Math.min(52, Math.max(26, ax.lv * 0.26)), fv = -V + fd / 2;
        if (free(0, fv, U, fd / 2 - 1)) lawn(0, fv, U, fd / 2 - 1);
        const offU = U - 26, offV = fv - fd / 2 + 12;
        if (free(offU, offV, 22, 9)) {
          addB(p, box(offU, offV, 22, 9), maxLv, { color: '#eef0ee', roofColor: '#d9dad6', kind: 'office' }); // nhà điều hành
          o.markRect(at(offU, offV), ax.u, ax.v, 24, 11);
          // bãi xe cạnh nhà điều hành: nền bê tông + 2 hàng xe quay mặt vào nhau
          const pu = offU - 52, pv = offV;
          if (free(pu, pv, 24, 8)) {
            lawn(pu, pv, 24, 8, 'pad');
            for (let s = -21; s <= 21; s += 3) for (const side of [-1, 1]) {
              if (pr() > 0.35 + 0.55 * density) continue;
              const q = at(pu + s, pv + side * 4.5);
              out.parked.push({ x: q[0], y: q[1], yaw: Math.atan2(ax.v[1], ax.v[0]) + (side > 0 ? Math.PI : 0) });
            }
            o.markRect(at(pu, pv), ax.u, ax.v, 25, 9);
          }
        }
        // nhà phụ trợ một tầng ở đầu kia dải trước
        if (free(-U + 20, offV, 16, 7)) { addB(p, box(-U + 20, offV, 16, 7), 1, { height: 5, levels: 1, color: '#e9ebe8', roofColor: '#cfd2d4', kind: 'aux' }); o.markRect(at(-U + 20, offV), ax.u, ax.v, 18, 9); }
        // dãy xưởng
        const zv0 = -V + fd + 12, zv1 = V;
        if (zv1 - zv0 > 30) {
          const fw = Math.min(96, Math.max(48, ax.lu / Math.max(1, Math.round(ax.lu / 90)) - 22)), fdp = 26 + pr() * 8;
          const gu = 16, gv = 18;
          const nu = Math.max(1, Math.floor((2 * U + gu) / (fw + gu))), nv = Math.max(1, Math.floor((zv1 - zv0 + gv) / (fdp + gv)));
          const maxN = Math.max(1, Math.floor(cover * p.area * 0.8 / (fw * fdp)));
          const h = 9 + pr() * 4;
          const shed = { height: h, levels: 1, plain: true, color: wall, roofColor: roof, roofShape: 'gabled', roofHeight: 2.4, kind: 'factory' };
          const u0 = -((nu * (fw + gu) - gu) / 2) + fw / 2, v0 = zv0 + ((zv1 - zv0) - (nv * (fdp + gv) - gv)) / 2 + fdp / 2;
          let n = 0;
          for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
            if (n >= maxN) break;
            const cu = u0 + i * (fw + gu), cv = v0 + j * (fdp + gv);
            for (const k of [1, 0.8, 0.6]) {
              if (!free(cu, cv, fw * k / 2 + 3, fdp / 2 + 3)) continue;
              lawn(cu, cv, fw * k / 2 + 3, fdp / 2 + 3);
              lawn(cu, cv - fdp / 2 - 2.6, Math.min(8, fw * k / 4), 2.6, 'pad'); // sân bốc hàng trước cửa
              addB(p, box(cu, cv, fw * k / 2, fdp / 2), 1, shed);
              o.markRect(at(cu, cv), ax.u, ax.v, fw * k / 2 + 3, fdp / 2 + 3);
              n++;
              break;
            }
          }
        }
        // hàng cây dọc tường rào, cách rào 3 m
        {
          const ring = p.rings[0], d = 3;
          for (let i = 0; i < ring.length; i++) {
            const a = ring[i], b = ring[(i + 1) % ring.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (L < 10) continue;
            const t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], nI = [-t[1], t[0]]; // pháp tuyến vào trong (vành CCW)
            for (let s = 5; s < L - 5; s += 6 + pr() * 2) {
              const x = a[0] + t[0] * s + nI[0] * d, y = a[1] + t[1] * s + nI[1] * d;
              if (pointInPolygon(x, y, areaPoly) && pr() < 0.4 + 0.5 * density) out.edgeTrees.push(tree(x, y));
            }
          }
        }
        // tường rào lùi 1 m vào trong ranh lô, chừa cổng 14 m giữa cạnh dài nhất + nhà bảo vệ
        {
          const ring = p.rings[0];
          const inset = ring.map((q, i) => { const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length]; const L1 = Math.hypot(q[0] - a[0], q[1] - a[1]) || 1, L2 = Math.hypot(b[0] - q[0], b[1] - q[1]) || 1; const n = [-(q[1] - a[1]) / L1 - (b[1] - q[1]) / L2, (q[0] - a[0]) / L1 + (b[0] - q[0]) / L2], l = Math.hypot(...n) || 1; return [q[0] + n[0] / l, q[1] + n[1] / l]; });
          let gi = 0, gl = 0;
          for (let i = 0; i < inset.length; i++) { const L = Math.hypot(inset[(i + 1) % inset.length][0] - inset[i][0], inset[(i + 1) % inset.length][1] - inset[i][1]); if (L > gl) { gl = L; gi = i; } }
          const a = inset[gi], b = inset[(gi + 1) % inset.length], u = [(b[0] - a[0]) / gl, (b[1] - a[1]) / gl], m = gl / 2;
          const g0 = [a[0] + u[0] * (m - 7), a[1] + u[1] * (m - 7)], g1 = [a[0] + u[0] * (m + 7), a[1] + u[1] * (m + 7)];
          const loop = [...inset.slice(gi + 1), ...inset.slice(0, gi + 1)];
          if (gl > 30) out.barriers.push({ id: 'fence-' + p.id, kind: 'wall', height: 2.2, pts: [g1, ...loop, g0] });
          const nn = [-u[1], u[0]], gc = [a[0] + u[0] * (m + 11) + nn[0] * 3, a[1] + u[1] * (m + 11) + nn[1] * 3];
          if (gl > 30) addB(p, rectCorners(gc, u, nn, 2, 1.8), 1, { height: 3.2, levels: 1, color: '#f1efe8', roofColor: '#c0392b', kind: 'guard' });
        }
        break;
      }
      case 'utility': {
        const o = parcelOcc(p, 4);
        grid(p, o, 14, 10, 8, 8, () => 1, { height: 4.5, levels: 1, plain: true, color: '#d9dcdf', roofColor: '#9aa3ab', kind: 'utility' }, 4);
        break;
      }
      case 'solar': {
        // hàng tấm pin chạy Đông–Tây, nghiêng về hướng Nam
        const o = parcelOcc(p, 4);
        const [x0, y0, x1, y1] = p.bbox;
        for (let y = y0 + 3; y < y1 - 3 && out.solar.length < 30000; y += 7) {
          for (let x = x0 + 3; x < x1 - 3 && out.solar.length < 30000; x += 12.4) {
            if (o.rectFree([x, y], [1, 0], [0, 1], 6, 2.1) && r() <= Math.max(0.3, density)) out.solar.push({ x, y, len: 12, depth: 4 });
          }
        }
        break;
      }
      case 'parking': {
        const o = parcelOcc(p, 2);
        const ax = axes(p); if (!ax) break;
        for (let cu = -ax.lu / 2 + 2; cu < ax.lu / 2 - 2; cu += 2.6) for (let cv = -ax.lv / 2 + 3; cv < ax.lv / 2 - 3; cv += 13) {
          for (const side of [-1, 1]) {
            const c = [ax.c[0] + ax.u[0] * cu + ax.v[0] * (cv + side * 2.6), ax.c[1] + ax.u[1] * cu + ax.v[1] * (cv + side * 2.6)];
            if (o.at(c[0], c[1]) || r() > 0.25 + 0.6 * density || out.parked.length > 1800) continue;
            out.parked.push({ x: c[0], y: c[1], yaw: Math.atan2(ax.v[1], ax.v[0]) + (side > 0 ? 0 : Math.PI) });
          }
        }
        break;
      }
      default: break;
    }
  }
  if (surveyed) {
    // mặt đất trước (cỏ, sân, hồ, bãi), rồi nhà; công trình nằm ngoài khu dựng thì bỏ
    const inside = c => pointInPolygon(c[0], c[1], areaPoly);
    for (const g of surveyed.greens) if (inside(ringCentroid(g.rings[0]))) out.greens.push(g);
    for (const w of surveyed.waters) if (inside(ringCentroid(w.rings[0]))) out.waters.push(w);
    for (const q of surveyed.paved) if (inside(ringCentroid(q.rings[0]))) out.paved.push(q);
    for (const b of surveyed.buildings) if (inside(b.c)) out.buildings.push({ ...b, landuse: 'Hiện trạng (khoanh từ ảnh)' });
  }
  return out;
}

/** Đường bao cả khu quy hoạch (khép khe đường ≤ 60 m, lấy khối liền lớn nhất). Trả vành [lon, lat]. */
export function planOutline(features) {
  const land = features.filter(f => f.cat !== 'water' && f.cat !== 'farm');
  const src = land.length ? land : features;
  const [x0, y0, x1, y1] = bboxOf(src.flatMap(f => f.rings[0]));
  const proj = makeProjection((y0 + y1) / 2, (x0 + x1) / 2);
  const rings = src.map(f => f.rings[0].map(p => proj.toXY(p[0], p[1])));
  const zone = planZone(rings, bboxOf(rings.flat()), { D: 30, maxCells: 4e6 });
  if (zone.ring.length < 3) throw new Error('không vạch được đường bao');
  return ensureCCW(zone.ring).map(([x, y]) => proj.toLL(x, y));
}
