// Ghép hai nguồn nhà theo quy tắc:
//  - Nhà OSM luôn được giữ (ưu tiên).
//  - Nhà Open Buildings bị bỏ nếu: độ tin cậy < 0,7; trùng chỗ nhà OSM; nằm trên lòng đường; nằm trên mặt nước.
import { Grid, bboxOf, bboxIntersects, cleanRing, distToSegment, ensureCCW, ensureCW, pointInPolygon, ringArea, ringCentroid, hashSeed, rng } from './geo.js';
import { guessHeight } from './osm.js';

export const MIN_CONFIDENCE = 0.7;

export function mergeBuildings({ osm, obRaw, proj, area }) {
  const stats = { obTotal: obRaw.length, kept: 0, lowConfidence: 0, overlapOSM: 0, onRoad: 0, onWater: 0, outside: 0, invalid: 0 };
  const areaPoly = [area];

  // Chỉ mục nhà OSM
  const osmGrid = new Grid(40);
  osm.buildings.forEach((b, i) => osmGrid.insert(i, b.bbox));

  // Chỉ mục đoạn đường (lòng đường = đường cho xe chạy, không tính cầu vượt vì nhà có thể nằm dưới cầu)
  const roadGrid = new Grid(40);
  const roadSegs = [];
  for (const r of osm.roads) {
    if (!r.drivable && r.kind !== 'pedestrian') continue;
    if (r.layer > 0) continue;
    const hw = r.width / 2;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i];
      const seg = { a, b, hw };
      roadSegs.push(seg);
      roadGrid.insert(seg, [Math.min(a[0], b[0]) - hw, Math.min(a[1], b[1]) - hw, Math.max(a[0], b[0]) + hw, Math.max(a[1], b[1]) + hw]);
    }
  }

  // Chỉ mục mặt nước (vùng + sông/kênh dạng đường)
  const waterGrid = new Grid(60);
  for (const w of osm.waterAreas) { if (!w.pool) waterGrid.insert({ poly: w.rings }, bboxOf(w.rings[0])); }
  for (const l of osm.waterLines) {
    const hw = l.width / 2;
    for (let i = 1; i < l.pts.length; i++) {
      const a = l.pts[i - 1], b = l.pts[i];
      waterGrid.insert({ seg: { a, b, hw } }, [Math.min(a[0], b[0]) - hw, Math.min(a[1], b[1]) - hw, Math.max(a[0], b[0]) + hw, Math.max(a[1], b[1]) + hw]);
    }
  }

  const kept = [];
  for (const raw of obRaw) {
    if (raw.confidence != null && raw.confidence < MIN_CONFIDENCE) { stats.lowConfidence++; continue; }
    const rings = raw.rings.map(r => cleanRing(r.map(p => proj.toXY(p[0], p[1])))).filter(r => r.length >= 3);
    if (!rings.length) { stats.invalid++; continue; }
    rings[0] = ensureCCW(rings[0]);
    for (let i = 1; i < rings.length; i++) rings[i] = ensureCW(rings[i]);
    const c = ringCentroid(rings[0]);
    if (!pointInPolygon(c[0], c[1], areaPoly)) { stats.outside++; continue; }
    const bb = bboxOf(rings[0]);
    const areaM2 = Math.abs(ringArea(rings[0]));
    if (areaM2 < 6) { stats.invalid++; continue; }

    // 1) Trùng nhà OSM: tâm nằm trong nhà OSM, tâm nhà OSM nằm trong nó, hoặc phần lớn đỉnh nằm trong nhà OSM.
    let overlap = false;
    for (const i of osmGrid.query(bb)) {
      const o = osm.buildings[i];
      if (!bboxIntersects(bb, o.bbox)) continue;
      if (pointInPolygon(c[0], c[1], o.rings) || pointInPolygon(o.c[0], o.c[1], rings)) { overlap = true; break; }
      let inside = 0;
      for (const p of rings[0]) if (pointInPolygon(p[0], p[1], o.rings)) inside++;
      if (inside / rings[0].length >= 0.5) { overlap = true; break; }
    }
    if (overlap) { stats.overlapOSM++; continue; }

    // 2) Trên lòng đường: tâm nằm trong nửa bề rộng đường.
    let onRoad = false;
    for (const s of roadGrid.query([c[0] - 1, c[1] - 1, c[0] + 1, c[1] + 1])) {
      if (distToSegment(c[0], c[1], s.a[0], s.a[1], s.b[0], s.b[1]) < s.hw * 0.95) { onRoad = true; break; }
    }
    if (onRoad) { stats.onRoad++; continue; }

    // 3) Trên mặt nước.
    let onWater = false;
    for (const wItem of waterGrid.query([c[0] - 1, c[1] - 1, c[0] + 1, c[1] + 1])) {
      if (wItem.poly ? pointInPolygon(c[0], c[1], wItem.poly)
        : distToSegment(c[0], c[1], wItem.seg.a[0], wItem.seg.a[1], wItem.seg.b[0], wItem.seg.b[1]) < wItem.seg.hw) { onWater = true; break; }
    }
    if (onWater) { stats.onWater++; continue; }

    const seed = hashSeed(raw.id);
    const r = rng(seed);
    const height = guessHeight('yes', areaM2, r);
    kept.push({
      id: 'ob/' + raw.id, source: 'ob', rings, c, area: areaM2, bbox: bb, seed, height, minHeight: 0,
      levels: Math.max(1, Math.round(height / 3.2)), estimated: true, type: 'yes', color: null, roofColor: null,
      roofShape: null, confidence: raw.confidence, provider: raw.source, name: '',
    });
  }
  stats.kept = kept.length;
  return { buildings: osm.buildings.concat(kept), obKept: kept, stats };
}
