import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enuToEcef, geodeticToEcef, ellipsoidHeight } from '../server/tiles/georef.mjs';
import { makeEllipsoidProjection } from '../src/saban/proj.js';

// Gốc Sông Khoai (data/du-an/songkhoai/du-an.json)
const GOC = { lon: 106.82580465999999, lat: 20.9803584185 };

const col = (m, c) => m.slice(c * 4, c * 4 + 3);
const near = (a, b, eps, msg) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${msg}: ${a} ≠ ${b}`));

// Nhân ma trận cột-chính với điểm (E, N, U) → ECEF.
function apply(m, e, n, u) {
  return [0, 1, 2].map((r) => m[r] * e + m[4 + r] * n + m[8 + r] * u + m[12 + r]);
}

// Sai lệch (ENU quanh gốc) giữa ma trận và đối chứng geodetic, điểm cách gốc (E, N) mét, cao u.
function errAt(e, n, u) {
  const m = enuToEcef(GOC.lon, GOC.lat, 0);
  const [lon, lat] = makeEllipsoidProjection(GOC.lat, GOC.lon).toLL(e, n);
  const got = apply(m, e, n, u);
  const ref = geodeticToEcef(lon, lat, u);
  const d = [0, 1, 2].map((i) => got[i] - ref[i]);
  const dot = (c) => d[0] * col(m, c)[0] + d[1] * col(m, c)[1] + d[2] * col(m, c)[2];
  return { horiz: Math.hypot(dot(0), dot(1)), vert: Math.abs(dot(2)) };
}

test('georef: enuToEcef(0,0,0) → cột Đông/Bắc/Lên và gốc trên xích đạo', () => {
  const m = enuToEcef(0, 0, 0);
  assert.equal(m.length, 16);
  near(col(m, 0), [0, 1, 0], 1e-12, 'Đông');
  near(col(m, 1), [0, 0, 1], 1e-12, 'Bắc');
  near(col(m, 2), [1, 0, 0], 1e-12, 'Lên');
  near(col(m, 3), [6378137, 0, 0], 1e-6, 'gốc');
  assert.deepEqual([m[3], m[7], m[11], m[15]], [0, 0, 0, 1]);
});

test('georef: geodeticToEcef khớp giá trị WGS84 đã biết', () => {
  near(geodeticToEcef(0, 0, 0), [6378137, 0, 0], 1e-6, 'xích đạo');
  near(geodeticToEcef(90, 0, 0), [0, 6378137, 0], 1e-6, 'kinh 90');
  near(geodeticToEcef(0, 90, 0), [0, 0, 6356752.314245], 1e-5, 'cực Bắc');
  near(geodeticToEcef(0, 0, 100), [6378237, 0, 0], 1e-6, 'cao 100 m');
});

test('georef: 1 km khớp phép chiếu tiếp tuyến < 0,05 m ngang; 3 km < 1 m (ghi sai số 1/3/5 km)', () => {
  const r = {};
  for (const km of [1, 3, 5]) r[km] = errAt(km * 1000, -km * 500, 20);
  console.log('sai số ngang/đứng (m):', JSON.stringify(r));
  assert.ok(r[1].horiz < 0.05, `1 km ngang ${r[1].horiz}`);
  assert.ok(r[3].horiz < 1.0, `3 km ngang ${r[3].horiz}`);
  // đứng: tiếp tuyến tách khỏi ellipsoid ≈ d²/2R (d = khoảng cách từ gốc)
  for (const km of [1, 3, 5]) {
    const d = Math.hypot(km * 1000, km * 500);
    assert.ok(Math.abs(r[km].vert - (d * d) / (2 * 6.37e6)) < 0.1, `${km} km đứng ${r[km].vert}`);
  }
});

test('georef: điểm (E=1000, N=-500, U=20) cách đối chứng < 0,05 m ngang', () => {
  assert.ok(errAt(1000, -500, 20).horiz < 0.05);
});

test('georef: ellipsoidHeight = geoidN + sanNen, mặc định 0', () => {
  assert.equal(ellipsoidHeight({}), 0);
  assert.equal(ellipsoidHeight({ caoDo: { geoidN: -2.1, sanNen: 3.5 } }), 1.4);
  assert.equal(ellipsoidHeight({ caoDo: { geoidN: -25.19, sanNen: 0 } }), -25.19);
});
