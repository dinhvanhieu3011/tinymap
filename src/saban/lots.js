// Hình học và lọc lô sa bàn — thuần (không THREE, không DOM), chạy được trong node:test.
import { cleanRing, pointInPolygon, ringArea } from '../geo.js';

/** GeoJSON Polygon/MultiPolygon → danh sách phần, mỗi phần là mảng vòng [lon, lat]. */
function partsOf(geom) {
  if (!geom) return [];
  if (geom.type === 'Polygon') return [geom.coordinates];
  if (geom.type === 'MultiPolygon') return geom.coordinates;
  return [];
}

/**
 * Lô → toạ độ cục bộ (m, x Đông, y Bắc).
 * rings: các phần; mỗi phần là [vành ngoài, ...lỗ], mỗi vòng là mảng [x, y] (bỏ điểm đóng vòng).
 * Kèm bbox [x0, y0, x1, y1], tâm phần lớn nhất `center` và `size` (cạnh dài bbox) cho máy quay.
 */
export function lotToLocal(lot, proj) {
  const rings = [];
  for (const part of partsOf(lot.geom)) {
    const rs = part.map(r => cleanRing(r.map(c => proj.toXY(c[0], c[1]))));
    // vành ngoài suy biến → bỏ cả phần (lọc trước sẽ đôn lỗ lên làm vành ngoài); lỗ suy biến thì bỏ riêng lỗ
    if (!rs.length || rs[0].length < 3) continue;
    rings.push([rs[0], ...rs.slice(1).filter(r => r.length >= 3)]);
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, best = null, bestA = -1;
  for (const part of rings) {
    for (const [x, y] of part[0]) {
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const a = Math.abs(ringArea(part[0]));
    if (a > bestA) { bestA = a; best = part; }
  }
  const center = best ? interiorPoint(best) : [0, 0];
  return { id: lot.id, rings, bbox: [x0, y0, x1, y1], center, size: rings.length ? Math.max(x1 - x0, y1 - y0) : 0 };
}

/** Điểm nằm trong phần (không trong lỗ): tâm khối nếu được, không thì dò theo đường ngang qua giữa bbox. */
function interiorPoint(part) {
  const outer = part[0];
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, n = outer.length, j = n - 1; i < n; j = i++) {
    const f = outer[j][0] * outer[i][1] - outer[i][0] * outer[j][1];
    a += f; cx += (outer[j][0] + outer[i][0]) * f; cy += (outer[j][1] + outer[i][1]) * f;
  }
  if (Math.abs(a) > 1e-9) {
    const c = [cx / (3 * a), cy / (3 * a)];
    if (pointInPolygon(c[0], c[1], part)) return c;
  }
  // đường quét ngang: lấy đoạn trong dài nhất trên vài đường y
  let y0 = Infinity, y1 = -Infinity;
  for (const p of outer) { if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  let best = null, bestLen = -1;
  for (const t of [0.5, 0.35, 0.65, 0.2, 0.8]) {
    const y = y0 + (y1 - y0) * t, xs = [];
    for (const r of part) for (let i = 0, n = r.length, j = n - 1; i < n; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > y) !== (yj > y)) xs.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      if (xs[k + 1] - xs[k] > bestLen) { bestLen = xs[k + 1] - xs[k]; best = [(xs[k] + xs[k + 1]) / 2, y]; }
    }
  }
  return best || [outer[0][0], outer[0][1]];
}

/** Lô chứa điểm (x, y) cục bộ — trong một phần nào đó và không trong lỗ — hoặc null. */
export function lotAt(x, y, localLots) {
  for (const l of localLots) {
    const b = l.bbox;
    if (b && (x < b[0] || x > b[2] || y < b[1] || y > b[3])) continue;
    for (const part of l.rings) if (pointInPolygon(x, y, part)) return l.id;
  }
  return null;
}

/** Bỏ dấu tiếng Việt + chữ thường (đ/Đ không tách được bằng NFD nên đổi riêng). */
export function boDau(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
}

// cùng thứ tự với a.localeCompare(b, 'vi', { numeric: true }), dựng một lần cho nhanh
const coll = new Intl.Collator('vi', { numeric: true });

/** Lọc + sắp lô: chiXayDung giữ lô có phanLop thuộc loXayDung; tim khớp `ma` (không phân biệt hoa thường, bỏ dấu). */
export function filterLots(lots, { chiXayDung = false, tim = '', loXayDung = [] } = {}) {
  const q = boDau(tim).trim();
  const xd = new Set(loXayDung);
  return lots
    .filter(l => (!chiXayDung || xd.has(l.chiTieu?.phanLop)) && (!q || boDau(l.ma).includes(q)))
    .sort((a, b) => coll.compare(String(a.ma ?? ''), String(b.ma ?? '')));
}

/** Mặc định công tắc "Chỉ lô xây dựng": chỉ bật khi dự án có danh sách loXayDung (không thì danh sách sẽ trống). */
export function defaultChiXayDung(loXayDung) {
  return Array.isArray(loXayDung) && loXayDung.length > 0;
}

const fmt2 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** m² → '1,82 ha' (vi-VN, 2 chữ số thập phân); thiếu số → '—'. */
export function fmtHa(m2) {
  if (m2 == null || !Number.isFinite(+m2)) return '—';
  return `${fmt2.format(+m2 / 10000)} ha`;
}
