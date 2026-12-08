// Đặt GLB vào lô: xoay theo trục chính, co đều nếu vượt ranh, không bao giờ phóng to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitGlb, footprintCorners } from '../src/scene/glb-fit.js';
import { pointInRing } from '../src/geo.js';

const rot = (pts, deg, c) => {
  const a = deg * Math.PI / 180, co = Math.cos(a), si = Math.sin(a);
  return pts.map(([x, y]) => [c[0] + x * co - y * si, c[1] + x * si + y * co]);
};
const rectRing = (w, d, deg = 0, c = [100, 50]) => rot([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]], deg, c);
const diff180 = (a, b) => { const d = Math.abs(a - b) % Math.PI; return Math.min(d, Math.PI - d); };
const inside = (r, ring) => footprintCorners(r.fp, r.x, r.y, r.yaw, r.scale).every(([x, y]) => pointInRing(x, y, ring));

test('lô xoay 30°, GLB dài theo z: yaw = 30° + 90° (z dọc trục dài lô), nằm trọn lô', () => {
  const ring = rectRing(240, 80, 30), fp = { w: 60, d: 70 };
  const r = fitGlb(fp, ring);
  assert.ok(diff180(r.yaw, 120 * Math.PI / 180) < 1e-6, `yaw ${r.yaw}`);
  assert.equal(r.scale, 1);
  assert.ok(r.fits);
  assert.ok(Math.abs(r.x - 100) < 1e-6 && Math.abs(r.y - 50) < 1e-6, 'tâm = tâm hình chữ nhật bao lô');
  assert.ok(inside({ ...r, fp }, ring));
});

test('lô xoay 30°, GLB dài theo x: yaw = 30°', () => {
  const r = fitGlb({ w: 90, d: 60 }, rectRing(240, 80, 30));
  assert.ok(diff180(r.yaw, 30 * Math.PI / 180) < 1e-6, `yaw ${r.yaw}`);
  assert.equal(r.scale, 1);
});

test('lô rộng hơn GLB: không bao giờ phóng to', () => {
  assert.equal(fitGlb({ w: 100, d: 100 }, rectRing(500, 400)).scale, 1);
});

test('lô nhỏ hơn GLB: co đều đến khi nằm trọn lô', () => {
  const ring = rectRing(60, 60, 0, [0, 0]), fp = { w: 100, d: 100 };
  const r = fitGlb(fp, ring);
  assert.ok(r.scale >= 0.5 && r.scale <= 0.6, `scale ${r.scale}`);
  assert.ok(r.fits);
  assert.ok(inside({ ...r, fp }, ring));
});

test('lô quá nhỏ: sàn 0,5, fits = false', () => {
  const r = fitGlb({ w: 100, d: 100 }, rectRing(20, 20, 0, [0, 0]));
  assert.equal(r.scale, 0.5);
  assert.equal(r.fits, false);
});

test('at và yaw tuỳ chọn được tôn trọng; có at thì không co', () => {
  const r = fitGlb({ w: 100, d: 100 }, rectRing(60, 60, 0, [0, 0]), { at: [5, 7], yaw: 45 });
  assert.deepEqual([r.x, r.y], [5, 7]);
  assert.ok(Math.abs(r.yaw - Math.PI / 4) < 1e-12);
  assert.equal(r.scale, 1);
  assert.equal(r.fits, false, 'vượt lô thì báo fits = false để ghi cảnh báo');
});

test('lô chữ L: tâm hình chữ nhật bao nằm ngoài lô, vẫn tìm được chỗ đặt không co', () => {
  const L = [[0, 0], [200, 0], [200, 40], [40, 40], [40, 200], [0, 200]], fp = { w: 30, d: 30 };
  const r = fitGlb(fp, L);
  assert.ok(r.fits && r.scale === 1, `scale ${r.scale}`);
  assert.ok(footprintCorners(fp, r.x, r.y, r.yaw, r.scale).every(([x, y]) => pointInRing(x, y, L)));
});

test('lô hẹp: tìm vị trí lệch tâm để co ít hơn đặt giữa lô', () => {
  // hình thang: tâm bao nằm ở chỗ hẹp, đầu rộng bên phải chứa được GLB to hơn
  const trap = [[0, 0], [300, 0], [300, 120], [0, 40]], fp = { w: 100, d: 100 };
  const r = fitGlb(fp, trap);
  assert.ok(r.fits);
  assert.ok(r.scale > 0.7, `scale ${r.scale}`);
});
