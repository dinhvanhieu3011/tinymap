// Kế hoạch ô ảnh vệ tinh cho nền sa bàn — THUẦN (không THREE, không DOM): chạy trong node:test (tests/imagery-plan.test.mjs).
//
// Nền ảnh nhiều tầng (Web Mercator, ô 256 px):
//   - tầng TĨNH: z thấp phủ rộng quanh khu (vùng xung quanh) + z vừa phủ khu và một lề — nạp một lần;
//   - tầng ĐỘNG: z cao (tới 18 — mức cao nhất Esri có ở Sông Khoai; z19 là ô giữ chỗ) chỉ trong một bán kính quanh điểm nhìn,
//     theo khoảng cách camera, và chỉ trong khu + lề (không tải z18 cho đồi núi xung quanh).
// Tầng z cao vẽ đè z thấp (thứ tự vẽ theo z), nên chỗ chưa có ô chi tiết vẫn thấy ô thô bên dưới.

export const lon2tx = (lon, z) => ((lon + 180) / 360) * 2 ** z;
export const lat2ty = (lat, z) => { const r = (lat * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z; };
export const tx2lon = (x, z) => (x / 2 ** z) * 360 - 180;
export const ty2lat = (y, z) => { const n = Math.PI - (2 * Math.PI * y) / 2 ** z; return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); };

/** Cấu hình tầng mặc định. ext: hộp mét cục bộ [x0, y0, x1, y1]. */
export function defaultLevels(siteBB) {
  const [x0, y0, x1, y1] = siteBB, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const grow = (m) => [x0 - m, y0 - m, x1 + m, y1 + m];
  return [
    { z: 13, ext: [cx - 14000, cy - 14000, cx + 14000, cy + 14000] },
    { z: 15, ext: grow(2500) },
    { z: 16, ext: grow(800), maxD: 6000, r: d => Math.min(2600, d * 1.3) },
    { z: 17, ext: grow(500), maxD: 2600, r: d => Math.min(1300, d * 1.2) },
    { z: 18, ext: grow(300), maxD: 1100, r: d => Math.min(650, d * 1.1) },
  ];
}

/** Hộp lon/lat → dải ô [tx0, tx1] × [ty0, ty1] ở mức z. */
export function tileRange(w, s, e, n, z) {
  return { tx0: Math.floor(lon2tx(w, z)), tx1: Math.floor(lon2tx(e, z)), ty0: Math.floor(lat2ty(n, z)), ty1: Math.floor(lat2ty(s, z)) };
}

/** Một ô → { key, z, x, y, x0, y0, x1, y1 } (góc tây-nam / đông-bắc, mét cục bộ). */
export function tileRect(z, x, y, proj) {
  const [x0, y0] = proj.toXY(tx2lon(x, z), ty2lat(y + 1, z));
  const [x1, y1] = proj.toXY(tx2lon(x + 1, z), ty2lat(y, z));
  return { key: `${z}/${x}/${y}`, z, x, y, x0, y0, x1, y1 };
}

const clampBox = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];

/** Các ô phủ hộp mét `box` ở mức z (rỗng nếu hộp rỗng). */
export function tilesInBox(box, z, proj) {
  if (!(box[2] > box[0] && box[3] > box[1])) return [];
  const [w, s] = proj.toLL(box[0], box[1]), [e, n] = proj.toLL(box[2], box[3]);
  const { tx0, tx1, ty0, ty1 } = tileRange(w, s, e, n, z);
  const out = [];
  for (let x = tx0; x <= tx1; x++) for (let y = ty0; y <= ty1; y++) out.push(tileRect(z, x, y, proj));
  return out;
}

/**
 * Ô cần cho điểm nhìn view = { x, y (tâm nhìn, mét cục bộ), d (khoảng cách camera → tâm) }.
 * → mảng ô (tĩnh trước, rồi động), mỗi ô có prio (nhỏ = tải trước): theo z tăng dần, cùng z gần tâm nhìn trước.
 */
export function planTiles(levels, view, proj) {
  const out = [];
  for (const L of levels) {
    let box = L.ext;
    if (L.maxD != null) {
      if (!view || !(view.d < L.maxD)) continue;
      const r = L.r(view.d);
      box = clampBox(box, [view.x - r, view.y - r, view.x + r, view.y + r]);
    }
    for (const t of tilesInBox(box, L.z, proj)) {
      const dist = view ? Math.hypot((t.x0 + t.x1) / 2 - view.x, (t.y0 + t.y1) / 2 - view.y) : 0;
      out.push({ ...t, dyn: L.maxD != null, prio: L.z * 1e7 + dist });
    }
  }
  return out.sort((a, b) => a.prio - b.prio);
}
