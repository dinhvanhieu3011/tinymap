// Vùng xe chạy của trang xem — thuần, không THREE, không DOM.
// Trang sửa cho xe chạy trong areaRing (bao lồi ranh + lô, nới 80 m — engine-model.js). Bản công bố không có areaRing, nhưng mọi
// hình phẳng của lớp duong-nuoc đã bị CẮT theo areaRing lúc dựng (layer-sources.mjs), nên bao lồi các ô lá có nội dung của lớp đó,
// cắt theo hộp `meta.vung` (= hộp bao areaRing, độ), chứa trọn areaRing và chỉ dư phần ô lá thò ra ngoài mép (đo trên Sông Khoai:
// 38,0 km đường trong areaRing đều nằm trong vùng này, dư 2,3 km ở mép). Xe vẫn chỉ chạy trên đường đã có trong mang-duong.json.
import { makeEllipsoidProjection } from '../saban/proj.js';

/** meta.vung { tay, nam, dong, bac } (độ) → [x0, y0, x1, y1] mét cục bộ quanh goc. */
export function bboxOfVung(vung, goc) {
  const pj = makeEllipsoidProjection(goc.lat, goc.lon);
  const [x0, y0] = pj.toXY(vung.tay, vung.nam), [x1, y1] = pj.toXY(vung.dong, vung.bac);
  return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
}

/** Hình chiếu (x Đông, y Bắc) của hộp các ô có nội dung trong tileset (hệ ENU của lớp) → [[x0, y0, x1, y1]…]. */
export function leafFootprints(tileset) {
  const out = [];
  const walk = n => {
    const b = n?.boundingVolume?.box;
    if (n?.content && b) {
      const ex = Math.abs(b[3]) + Math.abs(b[6]) + Math.abs(b[9]), ey = Math.abs(b[4]) + Math.abs(b[7]) + Math.abs(b[10]);
      out.push([b[0] - ex, b[1] - ey, b[0] + ex, b[1] + ey]);
    }
    for (const c of n?.children || []) walk(c);
  };
  walk(tileset?.root);
  return out;
}

function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1)); // CCW
}

/** Cắt đa giác lồi CCW theo hộp [x0, y0, x1, y1] (Sutherland–Hodgman). */
function clipToBox(ring, [x0, y0, x1, y1]) {
  const sides = [
    [p => p[0] >= x0, (a, b) => [x0, a[1] + ((x0 - a[0]) / (b[0] - a[0])) * (b[1] - a[1])]],
    [p => p[0] <= x1, (a, b) => [x1, a[1] + ((x1 - a[0]) / (b[0] - a[0])) * (b[1] - a[1])]],
    [p => p[1] >= y0, (a, b) => [a[0] + ((y0 - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), y0]],
    [p => p[1] <= y1, (a, b) => [a[0] + ((y1 - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), y1]],
  ];
  let out = ring;
  for (const [inside, cut] of sides) {
    const src = out;
    out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[(i + src.length - 1) % src.length], b = src[i];
      if (inside(b)) { if (!inside(a)) out.push(cut(a, b)); out.push(b); } else if (inside(a)) out.push(cut(a, b));
    }
  }
  return out;
}

/** Vùng xe chạy (CCW, mét): bao lồi các ô có nội dung của `tileset` (duong-nuoc) ∩ hộp `bb`; thiếu ô → chính hộp `bb`. */
export function areaRingOf(tileset, bb) {
  const rect = [[bb[0], bb[1]], [bb[2], bb[1]], [bb[2], bb[3]], [bb[0], bb[3]]];
  const pts = leafFootprints(tileset).flatMap(([a, b, c, d]) => [[a, b], [c, b], [c, d], [a, d]]);
  const h = hull(pts);
  if (h.length < 3) return rect;
  const r = clipToBox(h, bb);
  return r.length >= 3 ? r : rect;
}

/** Bán kính khu (m) cho Stage.setBounds: điểm xa gốc nhất của vành (tối thiểu 50 như World.setModel). */
export function radiusOf(ring) {
  let R = 50;
  for (const [x, y] of ring) R = Math.max(R, Math.hypot(x, y));
  return R;
}
