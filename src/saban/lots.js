// Hình học và lọc lô sa bàn — thuần (không THREE, không DOM), chạy được trong node:test.
import polygonClipping from 'polygon-clipping';
import { bboxIntersects, bboxOf, cleanRing, distToSegment, pointInPolygon, ringArea } from '../geo.js';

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

// ───────── Lô ↔ công trình: đáy xoay, giao, mật độ (thuần) ─────────

const D2R = Math.PI / 180;

/**
 * Đáy (hình chữ nhật 4 điểm, mét cục bộ x Đông / y Bắc, thứ tự CCW) của mô hình đặt tại ct.
 * Không gian mô hình glTF: x Đông, z Nam (−z = Bắc), gốc mẫu = điểm đặt (lon, lat). Hộp đáy:
 * x ∈ [min[0], min[0] + x], z ∈ [min[2], min[2] + z] (Asset.bbox đã gồm heSo).
 * (mx, mz) → (px, py) = (mx·tiLe, −mz·tiLe) → quay xoay độ THEO CHIỀU KIM ĐỒNG HỒ từ Bắc quanh gốc:
 *   x' = px·cosθ + py·sinθ,  y' = −px·sinθ + py·cosθ → tịnh tiến tới proj.toXY(lon, lat).
 */
export function footprintRing(ct, bbox, proj) {
  const k = ct.tiLe ?? 1;
  const th = (ct.xoay || 0) * D2R, c = Math.cos(th), s = Math.sin(th);
  const [ox, oy] = proj.toXY(ct.lon, ct.lat);
  const x0 = bbox.min[0] * k, x1 = (bbox.min[0] + bbox.x) * k;
  const y0 = -(bbox.min[2] + bbox.z) * k, y1 = -bbox.min[2] * k;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
    .map(([px, py]) => [ox + px * c + py * s, oy - px * s + py * c]);
}

/**
 * Đáy đa giác riêng của chỗ đặt (thuocTinh.day = "dx,dy;dx,dy;…", mét Đông/Bắc quanh gốc mẫu, chưa xoay/tiLe) — khối nhà dựng
 * theo hình lô của trang demo mang sẵn đáy thật (hộp bao của nó là hình chữ nhật thẳng trục, to hơn lô khi lô xiên).
 * → mảng [dx, dy] (≥ 3 điểm) hoặc null.
 */
export function parseDay(s) {
  const all = parseDays(s);
  if (!all) return null;
  if (all.length === 1) return all[0];
  // nhiều đáy (mẫu khớp lô: mỗi khối lõi một đáy) → bao lồi của tất cả (để xét thuộc lô)
  return hull(all.flat());
}

/** Như parseDay nhưng nhiều đáy, ngăn bằng "|" → mảng đáy hoặc null (một đáy hỏng → null). */
export function parseDays(s) {
  if (typeof s !== 'string' || !s) return null;
  const out = [];
  for (const part of s.split('|')) {
    const pts = part.split(';').map(p => p.split(',').map(Number));
    if (pts.length < 3 || pts.some(p => p.length !== 2 || !p.every(Number.isFinite))) return null;
    out.push(pts);
  }
  return out.length ? out : null;
}

function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

/** Mọi đáy (mét cục bộ) của chỗ đặt: các đáy trong thuocTinh.day (ngăn "|"), không thì hộp đáy Asset.bbox. */
export function footprintsOf(ct, asset, proj) {
  const days = parseDays(ct?.thuocTinh?.day);
  if (!days) return [footprintRing(ct, asset.bbox, proj)];
  const k = ct.tiLe ?? 1;
  const th = (ct.xoay || 0) * D2R, c = Math.cos(th), s = Math.sin(th);
  const [ox, oy] = proj.toXY(ct.lon, ct.lat);
  return days.map(day => day.map(([dx, dy]) => { const px = dx * k, py = dy * k; return [ox + px * c + py * s, oy - px * s + py * c]; }));
}

/**
 * Đáy (mét cục bộ, CCW nếu đáy gốc CCW) của chỗ đặt: thuocTinh.day nếu có (cùng phép xoay/tiLe như footprintRing),
 * không thì hộp đáy của Asset.bbox.
 */
export function footprintOf(ct, asset, proj) {
  const day = parseDay(ct?.thuocTinh?.day);
  if (!day) return footprintRing(ct, asset.bbox, proj);
  const k = ct.tiLe ?? 1;
  const th = (ct.xoay || 0) * D2R, c = Math.cos(th), s = Math.sin(th);
  const [ox, oy] = proj.toXY(ct.lon, ct.lat);
  return day.map(([dx, dy]) => { const px = dx * k, py = dy * k; return [ox + px * c + py * s, oy - px * s + py * c]; });
}

const closed = r => [...r.map(p => [p[0], p[1]]), [r[0][0], r[0][1]]];

/** Vành → polygon-clipping Polygon: [[ [x,y]… khép kín ]]. */
const polyOf = ring => [closed(ring)];
/** Lô cục bộ (rings: phần → [ngoài, ...lỗ]) → MultiPolygon. */
const multiOf = lot => lot.rings.map(part => part.map(closed));

/** Diện tích MultiPolygon polygon-clipping: vành ngoài trừ lỗ, cộng mọi phần. */
export function multiPolygonArea(mp) {
  let total = 0;
  for (const poly of mp) poly.forEach((r, i) => { total += (i === 0 ? 1 : -1) * Math.abs(ringArea(r)); });
  return total;
}

/** Diện tích (m²) phần chung của hai vành [x,y] (không lồi cũng được). */
export function ringIntersectionArea(a, b) {
  if (a.length < 3 || b.length < 3) return 0;
  return multiPolygonArea(polygonClipping.intersection(polyOf(a), polyOf(b)));
}

const ringBox = r => bboxOf(r);
const overlap = (a, b) => bboxIntersects(a, b);

/** Diện tích lô (m²): vành ngoài trừ lỗ, mọi phần. */
function lotAreaM2(lot) {
  let t = 0;
  for (const part of lot.rings) part.forEach((r, i) => { t += (i === 0 ? 1 : -1) * Math.abs(ringArea(r)); });
  return t;
}

/** Các lô giao với đáy: [{ id, share (giao / diện tích đáy), area (m² giao) }], share ≥ minShare, share giảm dần. */
export function lotsOfFootprint(ring, localLots, { minShare = 0.05 } = {}) {
  if (!ring || ring.length < 3) return [];
  const total = Math.abs(ringArea(ring));
  if (!(total >= 1e-6)) return [];
  const box = ringBox(ring), poly = polyOf(ring), out = [];
  for (const lot of localLots) {
    if (lot.bbox && !overlap(box, lot.bbox)) continue;
    const area = multiPolygonArea(polygonClipping.intersection(poly, multiOf(lot)));
    const share = Math.min(1, area / total);
    if (area > 0 && share >= minShare) out.push({ id: lot.id, share, area });
  }
  return out.sort((p, q) => q.share - p.share);
}

/**
 * Mật độ xây dựng của một lô: các công trình (asset.loai 'cong-trinh', trangThai 'da-dat') — phần đáy nằm trong lô,
 * hợp lại (đáy chồng nhau không tính đôi) / diện tích lô. vuot = matDo > chiTieu.matDo/100 (null nếu thiếu chỉ tiêu).
 * @param lot Lô gốc (có chiTieu); localLot = lotToLocal(lot, proj); assetsById: Map|object id → Asset.
 */
export function densityOf(lot, localLot, cts, assetsById, proj, extraRings = []) {
  const dienTichLo = lotAreaM2(localLot);
  const lotMp = multiOf(localLot);
  const pieces = [];
  // đáy nhà khác trong lô (nhà khảo sát / xưởng ước tính của bộ dựng cảnh — trang sa bàn vẽ chung với công trình đặt)
  for (const ring of extraRings) {
    if (!ring || ring.length < 3) continue;
    if (localLot.bbox && !overlap(ringBox(ring), localLot.bbox)) continue;
    try { const mp = polygonClipping.intersection(polyOf(ring), lotMp); if (mp.length) pieces.push(mp); } catch { /* vành suy biến: bỏ */ }
  }
  for (const ct of cts) {
    if (ct.trangThai !== 'da-dat') continue;
    const asset = assetsById instanceof Map ? assetsById.get(ct.moHinh) : assetsById?.[ct.moHinh];
    if (!asset || asset.loai !== 'cong-trinh' || !asset.bbox) continue;
    for (const ring of footprintsOf(ct, asset, proj)) {
      if (localLot.bbox && !overlap(ringBox(ring), localLot.bbox)) continue;
      const mp = polygonClipping.intersection(polyOf(ring), lotMp);
      if (mp.length) pieces.push(mp);
    }
  }
  const dienTichDay = pieces.length ? multiPolygonArea(polygonClipping.union(...pieces)) : 0;
  const matDo = dienTichLo > 0 ? dienTichDay / dienTichLo : 0;
  const chiTieu = lot?.chiTieu?.matDo;
  const limit = chiTieu == null || chiTieu === '' ? NaN : Number(chiTieu);
  return { dienTichDay, dienTichLo, matDo, vuot: Number.isFinite(limit) ? matDo > limit / 100 : null };
}

/** Nhóm công trình đã đặt theo `lo` lưu sẵn: Map<lotId|'ngoai', Placement[]>; vắt nhiều lô → có mặt ở mỗi lô; cho-dat bị loại. */
export function placementsByLot(cts) {
  const m = new Map();
  const add = (k, ct) => { if (!m.has(k)) m.set(k, []); m.get(k).push(ct); };
  for (const ct of cts) {
    if (ct.trangThai === 'cho-dat') continue;
    if (!ct.lo?.length) add('ngoai', ct);
    else for (const id of ct.lo) add(id, ct);
  }
  return m;
}

/** Công trình đang chờ đặt (chưa có vị trí). */
export function choDat(cts) { return cts.filter(ct => ct.trangThai === 'cho-dat'); }

/**
 * Hướng cạnh lô gần nhất (trong maxDist mét) — độ theo chiều kim đồng hồ từ Bắc, chuẩn hoá [0, 180);
 * gọi thêm +90 để xoay vuông góc. Không có cạnh trong tầm → null.
 */
export function snapAngleToLot([x, y], localLots, maxDist = 30) {
  let best = null, bestD = Infinity;
  for (const lot of localLots) {
    const b = lot.bbox;
    if (b && (x < b[0] - maxDist || x > b[2] + maxDist || y < b[1] - maxDist || y > b[3] + maxDist)) continue;
    for (const part of lot.rings) for (const r of part) {
      for (let i = 0, n = r.length, j = n - 1; i < n; j = i++) {
        const d = distToSegment(x, y, r[j][0], r[j][1], r[i][0], r[i][1]);
        if (d < bestD) { bestD = d; best = [r[i][0] - r[j][0], r[i][1] - r[j][1]]; }
      }
    }
  }
  if (!best || bestD > maxDist) return null;
  let deg = (Math.atan2(best[0], best[1]) / D2R) % 180;
  if (deg < 0) deg += 180;
  return deg > 180 - 1e-9 ? 0 : deg;
}
