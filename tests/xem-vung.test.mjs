// vung.js: vùng xe chạy của trang xem (thay areaRing — không công bố) từ meta.vung + tileset lớp duong-nuoc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEllipsoidProjection } from '../src/saban/proj.js';
import { pointInRing } from '../src/geo.js';
import { bboxOfVung, leafFootprints, areaRingOf, radiusOf } from '../src/xem/vung.js';

const GOC = { lon: 106.81, lat: 20.975 };
const pj = makeEllipsoidProjection(GOC.lat, GOC.lon);
const box = (cx, cy, hx, hy, hz = 5) => [cx, cy, 2, hx, 0, 0, 0, hy, 0, 0, 0, hz];
const area = r => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return a / 2; };

test('bboxOfVung: vùng (độ) → hộp mét cục bộ qua phép chiếu ellipsoid quanh goc', () => {
  const [lon0, lat0] = pj.toLL(-1000, -400), [lon1, lat1] = pj.toLL(1500, 700);
  const b = bboxOfVung({ tay: lon0, nam: lat0, dong: lon1, bac: lat1 }, GOC);
  [-1000, -400, 1500, 700].forEach((v, i) => assert.ok(Math.abs(b[i] - v) < 1e-6, `${b} ≠ ${v}`));
});

test('leafFootprints: chỉ ô có nội dung; hộp xoay thì lấy hình chiếu bao', () => {
  const ts = { root: { boundingVolume: { box: box(0, 0, 1000, 1000) }, children: [
    { boundingVolume: { box: box(-500, 0, 100, 50) }, children: [{ boundingVolume: { box: box(-500, 0, 50, 50) }, content: { uri: 'a.glb' } }] },
    { boundingVolume: { box: [300, 200, 0, 30, 40, 0, -40, 30, 0, 0, 0, 1] }, content: { uri: 'b.glb' } },
  ] } };
  const f = leafFootprints(ts);
  assert.deepEqual(f, [[-550, -50, -450, 50], [230, 130, 370, 270]]);
});

test('areaRingOf: bao lồi các ô ∩ hộp vùng, CCW; không có ô → hộp vùng', () => {
  const ts = { root: { boundingVolume: { box: box(0, 0, 2000, 2000) }, children: [
    { boundingVolume: { box: box(-900, -900, 100, 100) }, content: { uri: '1.glb' } },
    { boundingVolume: { box: box(900, -900, 100, 100) }, content: { uri: '2.glb' } },
    { boundingVolume: { box: box(0, 900, 100, 100) }, content: { uri: '3.glb' } },
  ] } };
  const bb = [-950, -2000, 2000, 950];
  const r = areaRingOf(ts, bb);
  assert.ok(area(r) > 0, 'CCW');
  for (const [x, y] of r) assert.ok(x >= bb[0] - 1e-9 && x <= bb[2] + 1e-9 && y >= bb[1] - 1e-9 && y <= bb[3] + 1e-9, `${x},${y} trong hộp`);
  assert.ok(pointInRing(0, 0, r) && pointInRing(-940, -990, r) && pointInRing(990, -800, r) && pointInRing(0, 940, r));
  assert.ok(!pointInRing(-990, 900, r), 'góc trống (ngoài bao lồi) không thuộc vùng');
  assert.ok(!pointInRing(-990, -990, r), 'ngoài hộp vùng (cắt x ≥ −950)');
  assert.deepEqual(areaRingOf(null, bb), [[-950, -2000], [2000, -2000], [2000, 950], [-950, 950]]);
  assert.deepEqual(areaRingOf({ root: { boundingVolume: { box: box(0, 0, 1, 1) } } }, bb), [[-950, -2000], [2000, -2000], [2000, 950], [-950, 950]]);
});

test('radiusOf: xa nhất từ gốc, tối thiểu 50 m (như World.setModel)', () => {
  assert.equal(radiusOf([[300, 400], [-600, 800], [10, 10]]), 1000);
  assert.equal(radiusOf([[3, 4]]), 50);
  assert.equal(radiusOf([]), 50);
});
