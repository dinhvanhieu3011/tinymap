// Ánh xạ ô ảnh Esri (Web Mercator cầu) → mét cục bộ của sa bàn (makeEllipsoidProjection): một điểm lon/lat bất kỳ phải rơi đúng
// chỗ trên mặt phẳng ô (imagery.js đặt ô bằng tileRect: góc ô qua proj.toXY, ảnh trải TUYẾN TÍNH trong hình chữ nhật đó).
// Sai số < 0,5 m ở z18 (ô ~143 m) và cả z13 (ô ~4,6 km), ở xa gốc chiếu vài km.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tileRect, lon2tx, lat2ty } from '../src/saban/imagery-plan.js';
import { makeEllipsoidProjection } from '../src/saban/proj.js';
import { lonLatToPixel } from '../scripts/saban/mau-mai-lib.mjs';

// gốc chiếu của dự án Sông Khoai (data/du-an/songkhoai/du-an.json → goc)
const proj = makeEllipsoidProjection(20.9803584185, 106.82580465999999);

/** Vị trí (mét cục bộ) mà trình duyệt vẽ điểm (lon, lat) của ảnh: phần lẻ u, v trong ô → nội suy tuyến tính trong tileRect. */
function drawnAt(lon, lat, z) {
  const fx = lon2tx(lon, z), fy = lat2ty(lat, z);
  const x = Math.floor(fx), y = Math.floor(fy), u = fx - x, v = fy - y;
  const r = tileRect(z, x, y, proj);
  // PlaneGeometry quay −90° quanh X: mép trên ảnh (v = 0) ở phía Bắc (y1), trái (u = 0) ở Tây (x0)
  return [r.x0 + u * (r.x1 - r.x0), r.y1 - v * (r.y1 - r.y0)];
}

test('góc ô z18 đã biết: ô 208845/115445 — góc tây-bắc đúng lon/lat slippy-map và nằm đúng proj.toXY', () => {
  const r = tileRect(18, 208845, 115445, proj);
  const lonW = (208845 / 2 ** 18) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * 115445) / 2 ** 18, latN = (180 / Math.PI) * Math.atan(Math.sinh(n));
  const [ex, ey] = proj.toXY(lonW, latN);
  assert.ok(Math.abs(r.x0 - ex) < 1e-6 && Math.abs(r.y1 - ey) < 1e-6);
  // lonLatToPixel của bộ lấy mẫu (mau-mai-lib) cho đúng góc đó điểm ảnh toàn cầu (208845·256, 115445·256)
  const [px, py] = lonLatToPixel(lonW, latN, 18);
  assert.ok(Math.abs(px - 208845 * 256) < 1e-4 && Math.abs(py - 115445 * 256) < 1e-4, `${px} ${py}`);
});

test('điểm lon/lat bất kỳ: vị trí vẽ trên ô ảnh ≡ proj.toXY (sai số < 0,5 m) ở z18, z16, z13', () => {
  let worst = 0;
  for (const z of [18, 16, 13]) {
    for (let i = 0; i < 60; i++) {
      // rải đều trong khung khu ±4 km quanh gốc
      const lon = 106.786 + (i % 10) * 0.0085, lat = 20.955 + Math.floor(i / 10) * 0.009;
      const [dx, dy] = drawnAt(lon, lat, z), [ex, ey] = proj.toXY(lon, lat);
      worst = Math.max(worst, Math.hypot(dx - ex, dy - ey));
    }
  }
  assert.ok(worst < 0.5, `sai số lớn nhất ${worst.toFixed(3)} m`);
});
