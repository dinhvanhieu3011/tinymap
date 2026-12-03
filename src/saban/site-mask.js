// Vùng được phép đặt vật sinh tự động (cây, đèn…) trên sa bàn — THUẦN (không THREE, không DOM): tests/site-mask.test.mjs.
//
// Bộ dựng OSM (placeTrees/placeLamps) chỉ biết vùng dựng areaRing = bao lồi ranh + lô, nới 80 m — rộng hơn khu thật nhiều (làng,
// ruộng ở góc tây-bắc), và trồng cây dọc MỌI bờ nước / đường trong vùng đó. Sa bàn chỉ cho vật sinh tự động nằm:
//   (1) trong ranh khu (nen.ranh, hợp các phần) nới tolM (mặc định 5 m), VÀ
//   (2) trong một lô bất kỳ (nới lotTolM, mặc định 6 m: bờ kênh / khe hẹp giữa hai lô — cây ven bờ nước nằm 2,6–5,8 m ngoài mép
//       mặt nước), HOẶC trong dải ven đường: cách tim đường ≤ nửa bề rộng lòng + vergeM (mặc định 15 m).
import { Grid, pointInPolygon, distToSegment, bboxOf } from '../geo.js';

/**
 * ranh: [[vành ngoài, lỗ…], …] (mét cục bộ, mỗi phần một đa giác); lots: [[vành…], …] (mét); roads: [{ pts: [[x,y]…], width }].
 * → siteOk(x, y) → boolean.
 */
export function makeSiteMask({ ranh = [], lots = [], roads = [], tolM = 5, vergeM = 15, lotTolM = 6 } = {}) {
  if (!ranh.length) return () => true; // không có ranh: không giới hạn (dự án khác)
  const cell = 60;
  const rG = new Grid(cell), lG = new Grid(cell), sG = new Grid(cell), eG = new Grid(cell), leG = new Grid(cell);
  for (const p of ranh) {
    rG.insert(p, bboxOf(p[0]));
    for (const ring of p) for (let i = 0, n = ring.length; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n];
      eG.insert({ a, b }, [Math.min(a[0], b[0]) - tolM, Math.min(a[1], b[1]) - tolM, Math.max(a[0], b[0]) + tolM, Math.max(a[1], b[1]) + tolM]);
    }
  }
  for (const p of lots) {
    if (!(p?.[0]?.length >= 3)) continue;
    lG.insert(p, bboxOf(p[0]));
    if (lotTolM > 0) for (let i = 0, R = p[0], n = R.length; i < n; i++) {
      const a = R[i], b = R[(i + 1) % n];
      leG.insert({ a, b }, [Math.min(a[0], b[0]) - lotTolM, Math.min(a[1], b[1]) - lotTolM, Math.max(a[0], b[0]) + lotTolM, Math.max(a[1], b[1]) + lotTolM]);
    }
  }
  for (const rd of roads) {
    const r = (rd.width || 0) / 2 + vergeM;
    for (let i = 1; i < (rd.pts?.length || 0); i++) {
      const a = rd.pts[i - 1], b = rd.pts[i];
      sG.insert({ a, b, r }, [Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r]);
    }
  }
  const inRanh = (x, y) => {
    const bb = [x, y, x, y];
    for (const p of rG.query(bb)) if (pointInPolygon(x, y, p)) return true;
    for (const s of eG.query(bb)) if (distToSegment(x, y, s.a[0], s.a[1], s.b[0], s.b[1]) <= tolM) return true;
    return false;
  };
  const inLotOrVerge = (x, y) => {
    const bb = [x, y, x, y];
    for (const p of lG.query(bb)) if (pointInPolygon(x, y, p)) return true;
    for (const s of leG.query(bb)) if (distToSegment(x, y, s.a[0], s.a[1], s.b[0], s.b[1]) <= lotTolM) return true;
    for (const s of sG.query(bb)) if (distToSegment(x, y, s.a[0], s.a[1], s.b[0], s.b[1]) <= s.r) return true;
    return false;
  };
  return (x, y) => inRanh(x, y) && inLotOrVerge(x, y);
}

/** Đa giác GeoJSON (Polygon/MultiPolygon/Feature/FeatureCollection, lon/lat) → [[vành…]…] mét cục bộ qua proj. */
export function polygonsXY(g, proj) {
  if (!g) return [];
  if (Array.isArray(g)) return g.flatMap(x => polygonsXY(x, proj));
  if (g.type === 'FeatureCollection') return (g.features || []).flatMap(f => polygonsXY(f.geometry, proj));
  if (g.type === 'Feature') return polygonsXY(g.geometry, proj);
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return polys.map(p => p.map(r => r.map(c => proj.toXY(c[0], c[1]))));
}
