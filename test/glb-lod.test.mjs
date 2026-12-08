// Ẩn chi tiết nhỏ của mô hình GLB theo kích thước trên màn hình (như min/max scale trong SLD của GeoServer).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { prepareGlb, placeGlb } from '../src/scene/glb-prepare.js';
import { collectLodItems, updateGlbLod, pxPerMetre, DEFAULT_PX_MIN } from '../src/scene/glb-lod.js';

const near = (a, b, e = 1e-3) => Math.abs(a - b) < e;
const mat = new THREE.MeshStandardMaterial();
const box = (s, x, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), mat); m.position.set(x, s / 2, z); return m; };

/** Hai khối cùng vật liệu: lớn (cạnh 40, bán kính ~34,6) và nhỏ (cạnh 1, bán kính ~0,87), cách nhau 60 m. */
function bigAndSmall() { const g = new THREE.Group(); g.add(box(40, 0, 0), box(1, 60, 0)); return g; }
const placed = (scale = 1) => placeGlb(prepareGlb(bigAndSmall()), { x: 0, y: 0, yaw: 0, scale }, 'K');
const persp = (x, y, z) => { const c = new THREE.PerspectiveCamera(34, 1, 1, 20000); c.position.set(x, y, z); c.updateMatrixWorld(); return c; };
const visibleOf = items => items.map(i => i.mesh.visible);

test('prepareGlb: cùng vật liệu nhưng khác cỡ thì tách mesh, mỗi mesh mang partR', () => {
  const p = prepareGlb(bigAndSmall());
  assert.equal(p.root.children.length, 2, 'khối lớn và khối nhỏ tách riêng');
  const r = p.root.children.map(m => m.userData.partR).sort((a, b) => a - b);
  assert.ok(near(r[0], Math.sqrt(3) / 2, 0.01) && near(r[1], Math.sqrt(3) * 20, 0.05), `partR ${r}`);
});

test('prepareGlb: các khối cùng cỡ, cùng vật liệu vẫn gộp một mesh', () => {
  const g = new THREE.Group(); g.add(box(10, 0, 0), box(11, 30, 0));
  assert.equal(prepareGlb(g).root.children.length, 1);
});

test('collectLodItems: bán kính chi tiết nhân theo tỉ lệ đặt', () => {
  const a = collectLodItems([placed(1)]), b = collectLodItems([placed(0.5)]);
  assert.equal(a.length, 2);
  const small = items => Math.min(...items.map(i => i.partR));
  assert.ok(near(small(b), small(a) / 2, 1e-6), `${small(a)} -> ${small(b)}`);
});

test('pxPerMetre: phối cảnh giảm theo khoảng cách, chính xác theo fov', () => {
  const c = persp(0, 0, 0);
  assert.ok(near(pxPerMetre(c, 900, 100), 900 / (2 * Math.tan(17 * Math.PI / 180)) / 100, 1e-9));
  assert.ok(near(pxPerMetre(c, 900, 200), pxPerMetre(c, 900, 100) / 2, 1e-9));
});

test('pxPerMetre: trực giao không phụ thuộc khoảng cách, theo zoom', () => {
  const c = new THREE.OrthographicCamera(-100, 100, 100, -100); c.zoom = 2;
  assert.equal(pxPerMetre(c, 800, 5), 8);
  assert.equal(pxPerMetre(c, 800, 5000), 8);
});

test('updateGlbLod: xa thì ẩn mesh nhỏ, giữ mesh lớn; gần thì hiện cả hai', () => {
  const items = collectLodItems([placed()]);
  const far = updateGlbLod(items, persp(0, 50, 500), 900, 4);
  const byR = items.slice().sort((a, b) => a.partR - b.partR);
  assert.equal(byR[0].mesh.visible, false, 'mesh nhỏ bị ẩn khi ở xa');
  assert.equal(byR[1].mesh.visible, true, 'mesh lớn còn hiện');
  assert.deepEqual([far.shown, far.total], [1, 2]);
  const close = updateGlbLod(items, persp(60, 5, 10), 900, 4);
  assert.deepEqual([close.shown, close.total], [2, 2]);
});

test('updateGlbLod: ngưỡng 0 tắt chức năng ẩn', () => {
  const items = collectLodItems([placed()]);
  updateGlbLod(items, persp(0, 50, 5000), 900, 0);
  assert.ok(visibleOf(items).every(Boolean));
});

test('updateGlbLod: camera nằm trong mesh (khoảng cách 0) luôn hiện', () => {
  const items = collectLodItems([placed()]);
  const inside = items.slice().sort((a, b) => a.partR - b.partR)[0]; // mesh nhỏ nhất: dễ bị ẩn nhất
  updateGlbLod(items, persp(inside.c.x, inside.c.y, inside.c.z), 900, 4);
  assert.equal(inside.mesh.visible, true);
});

test('updateGlbLod: camera trực giao, zoom nhỏ ẩn, zoom lớn hiện', () => {
  const items = collectLodItems([placed()]);
  const cam = new THREE.OrthographicCamera(-100, 100, 100, -100); cam.position.set(300, 300, 300);
  cam.zoom = 1; assert.equal(updateGlbLod(items, cam, 800, 4).shown, 1);
  cam.zoom = 2; assert.equal(updateGlbLod(items, cam, 800, 4).shown, 2);
});

test('ngưỡng mặc định là 4 px', () => assert.equal(DEFAULT_PX_MIN, 4));
