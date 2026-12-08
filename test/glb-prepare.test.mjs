// Chuẩn bị GLB: bỏ nền riêng, nâng hồ chìm, đo footprint, gộp mesh theo vật liệu; rồi đặt vào lô.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { prepareGlb, placeGlb, GLB_LIFT } from '../src/scene/glb-prepare.js';

const near = (a, b, e = 1e-4) => Math.abs(a - b) < e;
const mat = new THREE.MeshStandardMaterial({ color: 0x888888 });
const waterMat = new THREE.MeshStandardMaterial({ color: 0x3366aa });
const box = (w, h, d, x, y, z, m = mat, name = '') => {
  const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.name = name; return o;
};

/** nền 100×100, 2 hộp cùng vật liệu (một hộp nằm trong nhóm có dịch chuyển), một hồ chìm 18×18 (đáy -4, mặt nước -1,2). */
function fakeScene() {
  const s = new THREE.Group();
  s.add(box(100, 1, 100, 0, -0.5, 0, new THREE.MeshStandardMaterial(), 'ground'));
  const holder = new THREE.Group(); holder.position.set(10, 0, 20); s.add(holder);
  holder.add(box(10, 6, 10, 0, 3, 0));           // thế giới: x 5..15, z 15..25
  s.add(box(10, 8, 10, 30, 4, -40));             //           x 25..35, z -45..-35, cùng vật liệu
  const pond = new THREE.Group(); pond.name = 'pond'; s.add(pond);
  pond.add(box(20, 4, 20, 0, -2, 0, new THREE.MeshStandardMaterial(), 'pond_liner'));
  const w = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), waterMat);
  w.rotation.x = -Math.PI / 2; w.position.y = -1.2; w.name = 'pond_water'; pond.add(w);
  return s;
}

test('prepareGlb: bỏ nền, bỏ đáy hồ, gộp mesh cùng vật liệu', () => {
  const s = fakeScene();
  const p = prepareGlb(s);
  assert.equal(s.getObjectByName('ground'), undefined, 'nền GLB bị gỡ');
  assert.equal(s.getObjectByName('pond_liner'), undefined, 'đáy hồ bị gỡ');
  assert.equal(p.root.children.length, 2, '2 hộp cùng vật liệu gộp thành 1 + mặt nước');
  const merged = p.root.children.find(m => m.material === mat);
  assert.equal(merged.geometry.attributes.position.count, 48);
});

test('prepareGlb: bỏ hồ riêng của GLB (tinymap đã có mặt nước thật theo CSDL)', () => {
  const s = fakeScene();
  const lake = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), new THREE.MeshStandardMaterial()); lake.name = 'lake_water'; lake.rotation.x = -Math.PI / 2; s.add(lake);
  const p = prepareGlb(s);
  assert.equal(s.getObjectByName('lake_water'), undefined);
  assert.ok(p.w < 100, `footprint không tính hồ: ${p.w}`);
});

test('prepareGlb: footprint không tính nền', () => {
  const p = prepareGlb(fakeScene());
  assert.ok(near(p.w, 44), `w ${p.w}`);   // x từ -9 (mặt nước) đến 35
  assert.ok(near(p.d, 70), `d ${p.d}`);   // z từ -45 đến 25
  assert.ok(near(p.cx, 13) && near(p.cz, -10), `tâm ${p.cx}, ${p.cz}`);
});

test('prepareGlb: mặt nước hồ chìm nâng lên sát mặt đất', () => {
  const p = prepareGlb(fakeScene());
  const water = p.root.children.find(m => m.material === waterMat);
  water.geometry.computeBoundingBox();
  assert.ok(near(water.geometry.boundingBox.max.y, 0.08), `y ${water.geometry.boundingBox.max.y}`);
});

test('placeGlb: tâm footprint về (x, -y), xoay, co đều, gắn mã lô, nâng GLB_LIFT', () => {
  const p = prepareGlb(fakeScene());
  const g = placeGlb(p, { x: 100, y: 50, yaw: Math.PI / 2, scale: 0.5 }, 'HT-06');
  g.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(g), c = b.getCenter(new THREE.Vector3()), sz = b.getSize(new THREE.Vector3());
  assert.ok(near(c.x, 100) && near(c.z, -50), `tâm ${c.x}, ${c.z}`);
  assert.ok(near(sz.x, 70 * 0.5) && near(sz.z, 44 * 0.5), `kích thước ${sz.x} x ${sz.z}`);   // xoay 90° đổi chỗ w và d
  assert.ok(near(b.min.y, GLB_LIFT), `min y ${b.min.y}`);
  const lots = new Set(); g.traverse(o => { if (o.isMesh) { lots.add(o.userData.lot); assert.ok(o.castShadow && o.receiveShadow); } });
  assert.deepEqual([...lots], ['HT-06']);
});

test('placeGlb: dùng chung geometry với bản đã chuẩn bị (nhân bản không tốn thêm bộ nhớ)', () => {
  const p = prepareGlb(fakeScene());
  const g = placeGlb(p, { x: 0, y: 0, yaw: 0, scale: 1 }, 'K');
  assert.equal(g.children[0].children[0].geometry, p.root.children[0].geometry);
});
