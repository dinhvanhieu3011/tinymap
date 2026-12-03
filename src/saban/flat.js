// Mặt phẳng nền sa bàn kiểu "bản vẽ quy hoạch" (nền Sơ đồ) — thuần (không THREE, không DOM), chạy được trong node:test.
// Mọi hình học ở mét cục bộ (x Đông, y Bắc). Định dạng đa giác: polygon-clipping (vòng khép kín [[x, y]…, điểm đầu]).
//
// Ý tưởng (theo bản dựng tham chiếu của chủ dự án): lô là các mảng màu phẳng; MỌI chỗ còn lại trong ranh (đường, bãi, đất
// trống giữa lô) là mặt nhựa; hành lang đường (tim đường × lộ giới) ngoài ranh cũng là mặt nhựa; mặt nước nen.nuoc chỉ vẽ phần
// NẰM NGOÀI mọi lô (lô sông/hồ đã là mặt nước). Ba lớp không chồng nhau → không có hai màu đè lên nhau, không nhấp nháy độ sâu.
import polygonClipping from 'polygon-clipping';

const closed = r => {
  const out = r.map(p => [p[0], p[1]]);
  const a = out[0], b = out[out.length - 1];
  if (a[0] !== b[0] || a[1] !== b[1]) out.push([a[0], a[1]]);
  return out;
};

/** Diện tích có dấu của vòng (CCW > 0). */
function signedArea(r) {
  let a = 0;
  for (let i = 0, n = r.length, j = n - 1; i < n; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return a / 2;
}

/** Diện tích MultiPolygon (polygon-clipping): vành ngoài trừ lỗ. */
export function mpArea(mp) {
  let t = 0;
  for (const poly of mp) poly.forEach((r, i) => { t += (i === 0 ? 1 : -1) * Math.abs(signedArea(r)); });
  return t;
}

/** Phần (mảng vòng [ngoài, ...lỗ], vòng mở hoặc khép) → Polygon polygon-clipping. */
export const polyOf = part => part.map(closed);

/**
 * Dải đường: mỗi đoạn tim → hình chữ nhật rộng w, mỗi đỉnh (gồm hai đầu) → đĩa bán kính w/2 (nối tròn, đầu tròn).
 * Hợp các mảnh này cho mặt đường không gai ở chỗ gấp khúc và chỗ giao (đĩa lấp góc). → mảng Polygon (chưa hợp).
 */
const mm = v => Math.round(v * 1000) / 1000;
export function ribbonPieces(pts, w, { seg = 16 } = {}) {
  const h = w / 2, out = [];
  // đĩa hơi to hơn (+1 cm) và lệch pha nửa bước: đỉnh đĩa không trùng góc dải (polygon-clipping dễ hỏng ở điểm trùng khít)
  const disc = ([cx, cy]) => {
    const r = [], R = h + 0.01;
    for (let k = 0; k < seg; k++) { const a = ((k + 0.37) / seg) * Math.PI * 2; r.push([mm(cx + R * Math.cos(a)), mm(cy + R * Math.sin(a))]); }
    return [closed(r)];
  };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) continue;
    const nx = (-(b[1] - a[1]) / L) * h, ny = ((b[0] - a[0]) / L) * h;
    out.push([closed([[a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]].map(([x, y]) => [mm(x), mm(y)]))]);
  }
  for (const p of pts) out.push(disc(p));
  return out;
}

/** Nới đa giác (mọi đỉnh ra xa trọng tâm đỉnh) e mét — dùng khi polygon-clipping hỏng với một mảnh. */
const nudge = (poly, e) => poly.map(r => {
  const cx = r.reduce((s, p) => s + p[0], 0) / r.length, cy = r.reduce((s, p) => s + p[1], 0) / r.length;
  const o = r.map(([x, y]) => { const L = Math.hypot(x - cx, y - cy) || 1; return [mm(x + ((x - cx) / L) * e), mm(y + ((y - cy) / L) * e)]; });
  o[o.length - 1] = o[0].slice();
  return o;
});

/**
 * Hợp nhiều Polygon theo từng mẻ (polygon-clipping chậm khi hợp hàng nghìn mảnh một lần). Mẻ hỏng (lỗi số học của thư viện) →
 * hợp lần lượt từng mảnh, mảnh hỏng thì nới 3–7 mm rồi thử lại; vẫn hỏng → bỏ mảnh đó (đếm trong unionAll.skipped).
 */
export function unionAll(pieces, batch = 64) {
  let acc = [];
  unionAll.skipped = 0;
  const add = (a, b) => (a.length ? polygonClipping.union(a, b) : polygonClipping.union(b));
  for (let i = 0; i < pieces.length; i += batch) {
    const chunk = pieces.slice(i, i + batch);
    try { acc = add(acc, polygonClipping.union(...chunk)); continue; } catch { /* từng mảnh */ }
    for (const p of chunk) {
      let ok = false;
      for (const e of [0, 0.003, 0.007]) {
        try { acc = add(acc, e ? nudge(p, e) : p); ok = true; break; } catch { /* nới */ }
      }
      if (!ok) unionAll.skipped++;
    }
  }
  return acc;
}

/** Phép hai ngôi an toàn ('union' | 'intersection' | 'difference' | 'xor'): hỏng → nới b rất nhẹ rồi thử lại. */
export function safeOp(op, a, b) {
  for (const e of [0, 0.002, 0.005]) {
    try { return polygonClipping[op](a, e ? b.map(p => nudge(p, e)) : b); } catch { /* nới */ }
  }
  return op === 'difference' ? a : polygonClipping[op](a);
}

/** Bỏ mảnh nhỏ hơn minArea m² (vụn giữa hai lô số hoá lệch nhau). */
export function dropSlivers(mp, minArea) {
  return mp.filter(poly => Math.abs(signedArea(poly[0])) >= minArea);
}

/**
 * Lớp phẳng của nền Sơ đồ.
 *  ranh: mảng phần (mỗi phần [vòng ngoài, ...lỗ]) — có thể rỗng;
 *  lots: mảng phần của mọi lô; roads: [{ pts, width }]; water: mảng phần nen.nuoc.
 *  clip (tuỳ chọn): vòng chữ nhật giới hạn mặt đường ngoài ranh (mép tấm nền).
 * → { road: MultiPolygon, water: MultiPolygon, stats }.
 *   road  = ((ranh − lô) ∪ (dải đường ∩ clip)) − lô − nước ngoài lô, bỏ vụn < minSliver m²;
 *   water = nen.nuoc − lô.
 */
export function planFlats({ ranh = [], lots = [], roads = [], water = [], clip = null, minSliver = 40 }) {
  const lotU = lots.length ? unionAll(lots.map(polyOf)) : [];
  const waterU = water.length ? unionAll(water.map(polyOf)) : [];
  const waterOut = waterU.length ? (lotU.length ? safeOp('difference', waterU, lotU) : waterU) : [];
  const pieces = [];
  for (const r of roads) if (r.pts.length >= 2 && r.width > 0) pieces.push(...ribbonPieces(r.pts, r.width));
  let ribbons = pieces.length ? unionAll(pieces) : [];
  if (clip && ribbons.length) ribbons = safeOp('intersection', ribbons, [[closed(clip)]]);
  const ranhMp = ranh.length ? unionAll(ranh.map(polyOf)) : [];
  let road = ranhMp.length ? (ribbons.length ? safeOp('union', ranhMp, ribbons) : ranhMp) : ribbons;
  if (road.length && lotU.length) road = safeOp('difference', road, lotU);
  if (road.length && waterOut.length) road = safeOp('difference', road, waterOut);
  road = dropSlivers(road, minSliver);
  return { road, water: waterOut, stats: { roadM2: mpArea(road), waterM2: mpArea(waterOut), lotM2: mpArea(lotU) } };
}
