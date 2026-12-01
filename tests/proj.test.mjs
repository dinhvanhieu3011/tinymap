import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEllipsoidProjection, localRadii, ringAreaM2, lonLatPolygonAreaM2 } from '../src/saban/proj.js';
import { lonLatRingAreaM2, makeProjection } from '../src/geo.js';

// Tính kỳ vọng độc lập từ công thức WGS84 (không gọi mã đang thử).
const a = 6378137, f = 1 / 298.257223563, e2 = 2 * f - f * f, rad = Math.PI / 180;
function expectK(lat) {
  const s = Math.sin(lat * rad), w = 1 - e2 * s * s;
  const M = a * (1 - e2) / Math.pow(w, 1.5), N = a / Math.sqrt(w);
  return { kx: rad * N * Math.cos(lat * rad), ky: rad * M, M, N };
}

test('proj: hệ số m/độ tại 21° khớp công thức ellipsoid', () => {
  const p = makeEllipsoidProjection(21, 106.8);
  const e = expectK(21);
  assert.ok(Math.abs(p.ky - e.ky) < 1e-6, `${p.ky} ≠ ${e.ky}`);
  assert.ok(Math.abs(p.kx - e.kx) < 1e-6, `${p.kx} ≠ ${e.kx}`);
  assert.ok(p.ky > 110_700 && p.ky < 110_800, `ky ${p.ky}`); // ~110 7xx m/° vĩ
  assert.ok(p.kx > 103_900 && p.kx < 104_000, `kx ${p.kx}`); // ~103 9xx m/° kinh
  const r = localRadii(21);
  assert.ok(Math.abs(r.M - e.M) < 1e-6 && Math.abs(r.N - e.N) < 1e-6);
});

test('proj: 1 km Bắc–Nam ở 21° ngắn hơn bản cầu ~1/1,0054; Đông–Tây dài hơn ~a/N', () => {
  const ell = makeEllipsoidProjection(21, 106.8), sph = makeProjection(21, 106.8);
  const e = expectK(21);
  const dLat = 0.01, dLon = 0.01;
  const ns = ell.toXY(106.8, 21 + dLat)[1], nsS = sph.toXY(106.8, 21 + dLat)[1];
  const ew = ell.toXY(106.8 + dLon, 21)[0], ewS = sph.toXY(106.8 + dLon, 21)[0];
  assert.ok(Math.abs(nsS / ns - a / e.M) < 1e-9, `N–S tỉ lệ ${nsS / ns}`);
  assert.ok(Math.abs(nsS / ns - 1.0054) < 0.0003, `N–S tỉ lệ ${nsS / ns}`);
  assert.ok(Math.abs(ewS / ew - a / e.N) < 1e-9, `E–W tỉ lệ ${ewS / ew}`);
  assert.ok(ewS / ew < 1 && ewS / ew > 0.9995);
});

test('proj: toLL(toXY(p)) trả lại p trong 1e-9°', () => {
  const p = makeEllipsoidProjection(20.98, 106.82);
  for (const [lon, lat] of [[106.82, 20.98], [106.79, 20.95], [106.86, 21.01], [100, 10], [107, -33]]) {
    const [x, y] = p.toXY(lon, lat);
    const [lo, la] = p.toLL(x, y);
    assert.ok(Math.abs(lo - lon) < 1e-9 && Math.abs(la - lat) < 1e-9, `${lon},${lat} → ${lo},${la}`);
  }
  assert.deepEqual(p.toXY(106.82, 20.98), [0, 0]);
});

test('proj: hộp 1 km × 1 km tại 21° → 1 km² ±0,05%, nhỏ hơn bản cầu cũ ≥ 0,4%', () => {
  const e = expectK(21);
  const lon0 = 106.8, lat0 = 21 - 500 / e.ky; // tâm hộp ở 21°
  const dLon = 1000 / e.kx, dLat = 1000 / e.ky;
  const ring = [[lon0, lat0], [lon0 + dLon, lat0], [lon0 + dLon, lat0 + dLat], [lon0, lat0 + dLat], [lon0, lat0]];
  const area = lonLatPolygonAreaM2({ type: 'Polygon', coordinates: [ring] });
  assert.ok(Math.abs(area / 1e6 - 1) < 0.0005, `diện tích ${area}`);
  const old = lonLatRingAreaM2(ring);
  assert.ok(old / area >= 1.004, `cầu/ellipsoid = ${old / area}`);
  // ringAreaM2 với phép chiếu đặt đúng tâm hộp: cùng kết quả trong 1e-4 (tâm lấy theo trung bình đỉnh lệch rất ít)
  const pr = makeEllipsoidProjection(lat0 + dLat / 2, lon0 + dLon / 2);
  assert.ok(Math.abs(ringAreaM2(ring, pr) / area - 1) < 1e-4);
});

test('proj: MultiPolygon có lỗ = tổng phần trừ lỗ', () => {
  const e = expectK(21);
  const box = (x0, y0, w, h) => {
    const p = (x, y) => [106.8 + x / e.kx, 21 + y / e.ky];
    return [p(x0, y0), p(x0 + w, y0), p(x0 + w, y0 + h), p(x0, y0 + h), p(x0, y0)];
  };
  const g = { type: 'MultiPolygon', coordinates: [[box(0, 0, 100, 100), box(20, 20, 10, 10)], [box(300, 0, 50, 40)]] };
  assert.ok(Math.abs(lonLatPolygonAreaM2(g) - (10000 - 100 + 2000)) < 0.5);
  assert.equal(lonLatPolygonAreaM2(null), 0);
});
