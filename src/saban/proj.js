// Phép chiếu cục bộ cho sa bàn — thuần (không DOM, không THREE), chạy cả trong node.
// Khác makeProjection của src/geo.js (một bán kính cầu cho cả hai trục, giữ nguyên cho luồng OSM): ở đây dùng bán kính
// cục bộ của ellipsoid WGS84 tại lat0 — M (kinh tuyến) cho Bắc–Nam, N·cos φ (vĩ tuyến) cho Đông–Tây. Ở vĩ độ 21°
// bản cầu dài hơn ~0,54% theo Bắc–Nam; bản này khớp ST_Area(geography) và toạ độ UTM 48N (đợt 2: đặt GLB).

const A = 6378137;
const F = 1 / 298.257223563;
const E2 = F * (2 - F);
const D2R = Math.PI / 180;

/** Bán kính cục bộ WGS84 tại vĩ độ lat (độ): M kinh tuyến, N vòng thẳng đứng chính (m). */
export function localRadii(lat) {
  const s = Math.sin(lat * D2R);
  const w = 1 - E2 * s * s;
  return { M: (A * (1 - E2)) / (w * Math.sqrt(w)), N: A / Math.sqrt(w) };
}

/** Phép chiếu phẳng quanh (lat0, lon0). x = Đông, y = Bắc, đơn vị mét. */
export function makeEllipsoidProjection(lat0, lon0) {
  const { M, N } = localRadii(lat0);
  const kx = D2R * N * Math.cos(lat0 * D2R); // m / độ kinh
  const ky = D2R * M;                        // m / độ vĩ
  return {
    lat0, lon0, kx, ky,
    toXY: (lon, lat) => [(lon - lon0) * kx, (lat - lat0) * ky],
    toLL: (x, y) => [lon0 + x / kx, lat0 + y / ky],
  };
}

/** Diện tích (m², dương) của vành [lon, lat] qua phép chiếu cho trước. */
export function ringAreaM2(ring, proj) {
  let a = 0;
  for (let i = 0, n = ring.length, j = n - 1; i < n; j = i++) {
    const [xj, yj] = proj.toXY(ring[j][0], ring[j][1]);
    const [xi, yi] = proj.toXY(ring[i][0], ring[i][1]);
    a += (xj - xi) * (yj + yi);
  }
  return Math.abs(a / 2);
}

function polygonsOf(geom) {
  if (!geom) return [];
  if (geom.type === 'Polygon') return [geom.coordinates];
  if (geom.type === 'MultiPolygon') return geom.coordinates;
  if (geom.type === 'GeometryCollection') return (geom.geometries || []).flatMap(polygonsOf);
  return [];
}

/** Diện tích (m²) của Polygon/MultiPolygon [lon, lat]: vành ngoài trừ lỗ, cộng mọi phần; chiếu quanh tâm vành ngoài từng phần. */
export function lonLatPolygonAreaM2(geom) {
  let total = 0;
  for (const rings of polygonsOf(geom)) {
    const outer = rings[0];
    if (!outer?.length) continue;
    const lat0 = outer.reduce((s, p) => s + p[1], 0) / outer.length;
    const lon0 = outer.reduce((s, p) => s + p[0], 0) / outer.length;
    const pr = makeEllipsoidProjection(lat0, lon0);
    rings.forEach((r, i) => { total += (i === 0 ? 1 : -1) * ringAreaM2(r, pr); });
  }
  return total;
}
