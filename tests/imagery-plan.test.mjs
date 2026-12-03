// Kế hoạch ô ảnh nền sa bàn (src/saban/imagery-plan.js): toán ô Web Mercator + tầng tĩnh/động theo điểm nhìn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lon2tx, lat2ty, tx2lon, ty2lat, tileRect, tilesInBox, planTiles, defaultLevels } from '../src/saban/imagery-plan.js';
import { makeEllipsoidProjection } from '../src/saban/proj.js';

const proj = makeEllipsoidProjection(20.985, 106.815);

test('ô slippy-map: (106.8063247, 20.9754903) ở z18 là x 208845, y 115445; nghịch đảo đúng', () => {
  assert.equal(Math.floor(lon2tx(106.8063247, 18)), 208845);
  assert.equal(Math.floor(lat2ty(20.9754903, 18)), 115445);
  assert.ok(Math.abs(tx2lon(lon2tx(106.81, 18), 18) - 106.81) < 1e-9);
  assert.ok(Math.abs(ty2lat(lat2ty(20.98, 18), 18) - 20.98) < 1e-9);
});

test('tileRect: ô z18 ở 21° rộng ≈ 143 m, các ô kề nhau khít', () => {
  const a = tileRect(18, 208845, 115445, proj), b = tileRect(18, 208846, 115445, proj), c = tileRect(18, 208845, 115446, proj);
  const w = a.x1 - a.x0, h = a.y1 - a.y0;
  assert.ok(w > 140 && w < 146, `rộng ${w}`);
  assert.ok(h > 140 && h < 146, `cao ${h}`);
  assert.ok(Math.abs(a.x1 - b.x0) < 1e-6, 'kề đông');
  assert.ok(Math.abs(a.y0 - c.y1) < 1e-6, 'kề nam (y ô tăng về Nam)');
});

test('tilesInBox: hộp 1 km ở z18 → khoảng 8×8 ô; hộp rỗng → không ô', () => {
  const t = tilesInBox([0, 0, 1000, 1000], 18, proj);
  assert.ok(t.length >= 49 && t.length <= 81, `${t.length} ô`);
  assert.equal(tilesInBox([10, 10, 5, 20], 18, proj).length, 0);
});

test('planTiles: toàn cảnh (camera xa) chỉ tầng tĩnh, ít ô; nhìn gần có z18 quanh tâm, trong khu', () => {
  const site = [-4000, -2300, 4000, 2300];
  const L = defaultLevels(site);
  const far = planTiles(L, { x: 0, y: 0, d: 9000 }, proj);
  assert.ok(far.every(t => t.z <= 15), 'xa: chỉ z13, z15');
  assert.ok(far.length < 200, `xa: ${far.length} ô`);
  const near = planTiles(L, { x: 1000, y: 500, d: 600 }, proj);
  const z18 = near.filter(t => t.z === 18);
  assert.ok(z18.length > 20 && z18.length < 140, `gần: ${z18.length} ô z18`);
  assert.ok(z18.every(t => Math.abs((t.x0 + t.x1) / 2 - 1000) < 900 && Math.abs((t.y0 + t.y1) / 2 - 500) < 900), 'z18 quanh tâm nhìn');
  assert.ok(near.length < 450, `gần: tổng ${near.length} ô`);
  // thứ tự tải: z tăng dần
  for (let i = 1; i < near.length; i++) assert.ok(near[i].z >= near[i - 1].z);
  // ngoài khu (đồi xa): không z18
  const out = planTiles(L, { x: 9000, y: 0, d: 600 }, proj);
  assert.equal(out.filter(t => t.z === 18).length, 0);
});
