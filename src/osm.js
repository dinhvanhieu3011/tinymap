// Chuyển phản hồi Overpass thành các lớp đối tượng ở toạ độ cục bộ (mét).
import { cleanRing, ensureCCW, ensureCW, ringCentroid, bboxOf, pointInPolygon, ringArea, hashSeed, rng, Grid } from './geo.js';

export const ROAD_WIDTH = {
  motorway: 16, trunk: 14, primary: 12, secondary: 10, tertiary: 8,
  motorway_link: 7, trunk_link: 7, primary_link: 7, secondary_link: 6, tertiary_link: 6,
  residential: 6, unclassified: 5.5, living_street: 4.5, service: 3.6, road: 5, busway: 6,
  pedestrian: 4, footway: 2, path: 1.6, cycleway: 2, steps: 2, track: 3, corridor: 0,
};
export const DRIVABLE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'motorway_link', 'trunk_link',
  'primary_link', 'secondary_link', 'tertiary_link', 'residential', 'unclassified', 'living_street', 'service', 'road', 'busway']);
const PATHLIKE = new Set(['pedestrian', 'footway', 'path', 'cycleway', 'steps', 'track']);

function num(v) {
  if (v == null) return null;
  const m = String(v).replace(',', '.').match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  let x = parseFloat(m[0]);
  if (/ft|'/.test(String(v))) x *= 0.3048;
  return isFinite(x) ? x : null;
}

const NAMED_COLORS = {
  white: '#f4f1ea', black: '#2a2a2a', gray: '#9a9a9a', grey: '#9a9a9a', red: '#c4473a', brown: '#8a5a3c', yellow: '#f0cf63',
  orange: '#e8894a', green: '#6aa36a', blue: '#5b84c4', beige: '#e8d9b5', pink: '#f1b5c0', cream: '#f3e9cf', tan: '#d2b48c',
  maroon: '#7a2e2e', silver: '#c0c4c8', lightgrey: '#d3d3d3', lightgray: '#d3d3d3', darkgrey: '#5a5a5a', darkgray: '#5a5a5a',
  ivory: '#f6f1df', khaki: '#d8c98a', purple: '#8a6bb0', teal: '#4f9a96', navy: '#2d3e6b', olive: '#7d7f3a',
};
export function parseColor(v) {
  if (!v) return null;
  const s = String(v).trim().toLowerCase();
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(s)) return s;
  return NAMED_COLORS[s] || null;
}

/** Ghép các đoạn way thành vành khép kín (cho relation multipolygon). */
function assembleRings(lines) {
  const segs = lines.filter(l => l.length >= 2).map(l => l.slice());
  const rings = [];
  const eq = (a, b) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
  while (segs.length) {
    let cur = segs.shift();
    let guard = 0;
    while (!eq(cur[0], cur[cur.length - 1]) && guard++ < 500) {
      const end = cur[cur.length - 1];
      const k = segs.findIndex(s => eq(s[0], end) || eq(s[s.length - 1], end));
      if (k < 0) break;
      const s = segs.splice(k, 1)[0];
      cur = cur.concat(eq(s[0], end) ? s.slice(1) : s.slice(0, -1).reverse());
    }
    if (cur.length >= 4) rings.push(cur);
  }
  return rings;
}

/** Điểm + mã node đi cặp với nhau (bỏ điểm null và điểm trùng liên tiếp mà không lệch chỉ số). */
function alignedPoints(el, P) {
  const pts = [], nodes = [];
  (el.geometry || []).forEach((g, i) => {
    if (!g) return;
    const p = P([g.lon, g.lat]);
    const q = pts[pts.length - 1];
    if (q && Math.abs(q[0] - p[0]) < 0.01 && Math.abs(q[1] - p[1]) < 0.01) return;
    pts.push(p); nodes.push(el.nodes ? el.nodes[i] : null);
  });
  return { pts, nodes };
}

function wayLonLat(el) { return (el.geometry || []).filter(Boolean).map(g => [g.lon, g.lat]); }
function isClosed(el) { const g = el.geometry; return g && g.length > 3 && g[0].lat === g[g.length - 1].lat && g[0].lon === g[g.length - 1].lon; }

/** Danh sách đa giác [[outer, ...holes]] (lon/lat) của một way khép kín hoặc relation multipolygon. */
function polygonsOf(el) {
  if (el.type === 'way') return isClosed(el) ? [[wayLonLat(el)]] : [];
  if (el.type !== 'relation' || !el.members) return [];
  const outers = assembleRings(el.members.filter(m => m.type === 'way' && m.role !== 'inner' && m.geometry).map(m => m.geometry.filter(Boolean).map(g => [g.lon, g.lat])));
  const inners = assembleRings(el.members.filter(m => m.type === 'way' && m.role === 'inner' && m.geometry).map(m => m.geometry.filter(Boolean).map(g => [g.lon, g.lat])));
  return outers.map(o => [o, ...inners]);
}

function greenKind(t) {
  if (t.leisure === 'pitch' || t.leisure === 'track') return 'pitch';
  if (t.leisure === 'swimming_pool') return null;
  if (t.leisure || t.landuse === 'grass' || t.landuse === 'recreation_ground' || t.landuse === 'village_green' || t.natural === 'grassland' || t.landuse === 'meadow') return 'park';
  if (t.landuse === 'forest' || t.natural === 'wood' || t.natural === 'scrub' || t.landuse === 'orchard') return 'wood';
  if (t.landuse === 'cemetery') return 'cemetery';
  if (t.landuse === 'farmland') return 'farm';
  if (t.natural === 'sand' || t.natural === 'beach') return 'sand';
  if (t.natural === 'wetland') return 'wetland';
  return null;
}
function isWaterArea(t) {
  return t.natural === 'water' || !!t.water || t.waterway === 'riverbank' || t.landuse === 'reservoir' || t.landuse === 'basin' || t.leisure === 'swimming_pool';
}

/**
 * @param json phản hồi Overpass
 * @param proj phép chiếu cục bộ
 * @param area { rings: [[x,y]...] } khu vẽ ở toạ độ cục bộ (vành ngoài)
 */
export function parseOSM(json, proj, area) {
  const P = ll => proj.toXY(ll[0], ll[1]);
  const areaPoly = [area];
  const abb = bboxOf(area);
  const pad = 60;
  const nearArea = bb => bb[0] <= abb[2] + pad && bb[2] >= abb[0] - pad && bb[1] <= abb[3] + pad && bb[3] >= abb[1] - pad;

  const out = { buildings: [], roads: [], rails: [], waterAreas: [], waterLines: [], greens: [], barriers: [], pois: [], trees: [] };
  const parts = [];

  for (const el of json.elements) {
    const t = el.tags || {};

    // --- Nhà ---
    if ((t.building || t['building:part']) && el.type !== 'node') {
      if (t.building === 'no' || t['building:part'] === 'no') continue;
      if (t.location === 'underground' || t.building === 'roof' && !t.height && !t['building:levels']) {
        // mái che: vẫn vẽ như nhà thấp
      }
      for (const poly of polygonsOf(el)) {
        const rings = poly.map(r => cleanRing(r.map(P))).filter(r => r.length >= 3);
        if (!rings.length) continue;
        rings[0] = ensureCCW(rings[0]);
        for (let i = 1; i < rings.length; i++) rings[i] = ensureCW(rings[i]);
        const c = ringCentroid(rings[0]);
        if (!pointInPolygon(c[0], c[1], areaPoly)) continue;
        const b = makeOsmBuilding(el, t, rings, c);
        if (t['building:part'] && !t.building) parts.push(b); else out.buildings.push(b);
      }
      continue;
    }

    // --- Đường ---
    if (t.highway && el.type === 'way' && el.geometry) {
      const kind = t.highway;
      if (!(kind in ROAD_WIDTH) || ROAD_WIDTH[kind] === 0) continue;
      if (t.area === 'yes' && kind === 'pedestrian') {
        const rings = polygonsOf(el).map(p => p.map(r => cleanRing(r.map(P))));
        for (const r of rings) out.greens.push({ kind: 'plaza', rings: r });
        continue;
      }
      if (t.tunnel && t.tunnel !== 'no' || t.covered === 'yes' && PATHLIKE.has(kind)) continue;
      const { pts, nodes } = alignedPoints(el, P);
      if (pts.length < 2 || !nearArea(bboxOf(pts))) continue;
      let width = num(t.width);
      const lanes = num(t.lanes);
      if (!width) width = lanes && DRIVABLE.has(kind) ? Math.max(ROAD_WIDTH[kind], lanes * 3.2) : ROAD_WIDTH[kind];
      width = Math.min(Math.max(width, 1.2), 40);
      let layer = Math.round(num(t.layer) || 0);
      const bridge = !!t.bridge && t.bridge !== 'no';
      if (bridge && layer < 1) layer = 1;
      if (!bridge && layer > 0 && !t.man_made) layer = 0; // chỉ nâng khi thật sự là cầu
      out.roads.push({
        id: el.id, kind, pts, width, layer, bridge, nodes,
        oneway: t.oneway === 'yes' || t.oneway === '1' || kind === 'motorway' || t.junction === 'roundabout',
        drivable: DRIVABLE.has(kind), path: PATHLIKE.has(kind), name: t.name || '',
      });
      continue;
    }

    // --- Đường sắt ---
    if (t.railway && el.type === 'way' && el.geometry) {
      if (t.tunnel && t.tunnel !== 'no') continue;
      const { pts, nodes } = alignedPoints(el, P);
      if (pts.length < 2 || !nearArea(bboxOf(pts))) continue;
      let layer = Math.round(num(t.layer) || 0);
      const bridge = !!t.bridge && t.bridge !== 'no';
      if (bridge && layer < 1) layer = 1;
      out.rails.push({ id: el.id, kind: t.railway, pts, layer, bridge, nodes, width: t.railway === 'tram' ? 3 : 7.5 });
      continue;
    }

    // --- Nước ---
    if (isWaterArea(t) && el.type !== 'node') {
      for (const poly of polygonsOf(el)) {
        const rings = poly.map(r => cleanRing(r.map(P))).filter(r => r.length >= 3);
        if (!rings.length || !nearArea(bboxOf(rings[0]))) continue;
        out.waterAreas.push({ id: el.id, rings, pool: t.leisure === 'swimming_pool' });
      }
      continue;
    }
    if (t.waterway && el.type === 'way' && el.geometry && !isClosed(el) && ['river', 'canal', 'stream', 'drain', 'ditch'].includes(t.waterway)) {
      if (t.tunnel && t.tunnel !== 'no' || t.covered === 'yes') continue;
      const pts = cleanRing(wayLonLat(el).map(P));
      if (pts.length < 2 || !nearArea(bboxOf(pts))) continue;
      const w = num(t.width) || { river: 22, canal: 12, stream: 4, drain: 3, ditch: 2 }[t.waterway];
      out.waterLines.push({ id: el.id, kind: t.waterway, pts, width: Math.min(w, 80), name: t.name || '' });
      continue;
    }

    // --- Mảng xanh ---
    const gk = greenKind(t);
    if (gk && el.type !== 'node') {
      for (const poly of polygonsOf(el)) {
        const rings = poly.map(r => cleanRing(r.map(P))).filter(r => r.length >= 3);
        if (!rings.length || !nearArea(bboxOf(rings[0]))) continue;
        out.greens.push({ id: el.id, kind: gk, rings });
      }
      // không continue: công viên có thể có tên để gắn nhãn
    }

    // --- Tường rào ---
    if (t.barrier && el.type === 'way' && el.geometry) {
      const pts = wayLonLat(el).map(P);
      if (pts.length >= 2 && nearArea(bboxOf(pts))) out.barriers.push({ id: el.id, pts, kind: t.barrier, height: num(t.height) || (t.barrier === 'fence' ? 1.6 : 2.2) });
      continue;
    }

    // --- Cây đơn lẻ ---
    if (el.type === 'node' && t.natural === 'tree') {
      const p = P([el.lon, el.lat]);
      if (pointInPolygon(p[0], p[1], areaPoly)) out.trees.push({ x: p[0], y: p[1], h: num(t.height) });
      continue;
    }
  }

  // --- Điểm đáng chú ý (đình, chùa, đền, di tích, công an...) ---
  for (const el of json.elements) {
    const t = el.tags || {};
    const name = t['name:vi'] || t.name;
    if (!name) continue;
    let cat = null;
    if (t.amenity === 'place_of_worship') cat = 'worship';
    else if (t.historic) cat = 'heritage';
    else if (t.tourism) cat = 'tourism';
    else if (['police', 'townhall', 'hospital', 'university', 'marketplace'].includes(t.amenity)) cat = 'civic';
    else if (t.leisure === 'park') cat = 'park';
    if (!cat) continue;
    let ll;
    if (el.type === 'node') ll = [el.lon, el.lat];
    else if (el.type === 'way' && el.geometry) { const g = wayLonLat(el); ll = ringCentroid(g.length > 2 ? g : g.concat(g)); }
    else if (el.bounds) ll = [(el.bounds.minlon + el.bounds.maxlon) / 2, (el.bounds.minlat + el.bounds.maxlat) / 2];
    if (!ll) continue;
    const p = P(ll);
    if (!pointInPolygon(p[0], p[1], areaPoly)) continue;
    out.pois.push({ id: `${el.type}${el.id}`, name, cat, x: p[0], y: p[1], religion: t.religion || '' });
  }

  // building:part thay cho nhà mẹ chứa nó (quy ước Simple 3D Buildings).
  if (parts.length) {
    const grid = new Grid(50);
    out.buildings.forEach((b, i) => grid.insert(i, b.bbox));
    const drop = new Set();
    for (const p of parts) for (const i of grid.query(p.bbox)) if (pointInPolygon(p.c[0], p.c[1], out.buildings[i].rings)) drop.add(i);
    out.buildings = out.buildings.filter((_, i) => !drop.has(i)).concat(parts);
  }
  return out;
}

const RESIDENTIAL = new Set(['yes', 'house', 'residential', 'detached', 'terrace', 'semidetached_house', 'apartments', 'dormitory']);
const WORSHIP = new Set(['temple', 'pagoda', 'shrine', 'church', 'cathedral', 'chapel', 'mosque', 'religious']);

function makeOsmBuilding(el, t, rings, c) {
  const area = Math.abs(ringArea(rings[0]));
  const seed = hashSeed('osm' + el.id);
  const r = rng(seed);
  const type = t.building || t['building:part'] || 'yes';
  let minHeight = num(t.min_height) ?? ((num(t['building:min_level']) ?? 0) * 3.2);
  let height = num(t.height) ?? num(t['building:height']);
  const levels = num(t['building:levels']);
  const roofLevels = num(t['roof:levels']) || 0;
  let estimated = false;
  if (height == null) {
    if (levels != null) height = levels * 3.2 + roofLevels * 2.2 + 0.6;
    else { height = guessHeight(type, area, r, t); estimated = true; }
  }
  height = Math.max(height, minHeight + 2.5);
  let roofShape = t['roof:shape'] || null;
  if (!roofShape && (WORSHIP.has(type) || t.amenity === 'place_of_worship')) roofShape = 'hipped';
  return {
    id: 'osm/' + el.type + '/' + el.id, source: 'osm', osmId: el.id, rings, c, area, bbox: bboxOf(rings[0]), seed,
    height, minHeight, levels: levels ?? Math.max(1, Math.round((height - minHeight) / 3.2)), estimated, type,
    color: parseColor(t['building:colour'] || t['building:color']), roofColor: parseColor(t['roof:colour'] || t['roof:color']),
    roofShape, roofHeight: num(t['roof:height']), name: t.name || '', worship: WORSHIP.has(type) || t.amenity === 'place_of_worship',
  };
}

/** Ước chiều cao khi OSM không ghi (đặc trưng nhà ống phố Việt: 3–5 tầng). */
export function guessHeight(type, area, r, t = {}) {
  const f = 3.2;
  if (['garage', 'garages', 'shed', 'kiosk', 'roof', 'carport', 'hut', 'toilets', 'container'].includes(type)) return 2.6 + r() * 1.2;
  if (WORSHIP.has(type) || t.amenity === 'place_of_worship') return 6 + r() * 4;
  if (['industrial', 'warehouse', 'factory', 'manufacture'].includes(type)) return 7 + r() * 5;
  if (['school', 'kindergarten'].includes(type)) return f * (2 + Math.floor(r() * 3)) + 0.6;
  if (['apartments', 'dormitory'].includes(type)) return area > 400 ? f * (6 + Math.floor(r() * 18)) : f * (4 + Math.floor(r() * 5));
  if (['office', 'commercial', 'hotel', 'retail', 'hospital', 'university', 'public', 'government'].includes(type))
    return area > 900 ? f * (5 + Math.floor(r() * 16)) : f * (3 + Math.floor(r() * 5));
  if (RESIDENTIAL.has(type)) {
    if (area < 25) return f * (2 + Math.floor(r() * 2)) + 0.6;
    if (area < 120) return f * (2 + Math.floor(r() * 4)) + 0.6;
    if (area < 500) return f * (3 + Math.floor(r() * 4)) + 0.6;
    if (area < 2000) return f * (3 + Math.floor(r() * (r() < 0.25 ? 14 : 5))) + 0.6;
    return f * (2 + Math.floor(r() * 4));
  }
  return f * (2 + Math.floor(r() * 3));
}
