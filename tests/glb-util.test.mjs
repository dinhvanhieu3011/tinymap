import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitCamera, groundOffset, baseFootprint, FOV_DEG } from '../src/saban/glb-util.js';

const box = (min, max) => ({ x: max[0] - min[0], y: max[1] - min[1], z: max[2] - min[2], min, max });

test('fitCamera: hộp 100×20×200 nằm trọn trong khung nhìn', () => {
  const b = box([-50, 0, -100], [50, 20, 100]);
  const c = fitCamera(b);
  assert.deepEqual(c.target, [0, 10, 0]);
  const d = Math.hypot(...c.position.map((v, i) => v - c.target[i]));
  const halfDiag = Math.hypot(100, 20, 200) / 2;
  assert.equal(FOV_DEG, 35);
  assert.ok(d >= halfDiag / Math.tan((FOV_DEG / 2) * Math.PI / 180), `d=${d}`);
  assert.ok(c.near > 0 && c.near < d - halfDiag, 'near trước hộp');
  assert.ok(c.far > d + halfDiag, 'far sau hộp');
  assert.ok(c.position[1] > c.target[1], 'nhìn từ trên xuống (ba phần tư)');
  assert.ok(c.position[0] !== c.target[0] && c.position[2] !== c.target[2], 'lệch cả x và z');
});

test('fitCamera: hộp không ở gốc → target là tâm hộp', () => {
  const c = fitCamera(box([10, -2, 30], [20, 8, 50]));
  assert.deepEqual(c.target, [15, 3, 40]);
});

test('groundOffset: nâng để đáy chạm y=0', () => {
  assert.equal(groundOffset(box([0, -5, 0], [1, 5, 1])), 5);
  assert.equal(groundOffset(box([0, 3, 0], [1, 5, 1])), -3);
  assert.equal(groundOffset(box([0, 0, 0], [1, 5, 1])), 0);
});

test('baseFootprint: nhân tỉ lệ', () => {
  const b = box([0, 0, 0], [12, 5, 30]);
  assert.deepEqual(baseFootprint(b, 1), { w: 12, d: 30 });
  assert.deepEqual(baseFootprint(b, 2), { w: 24, d: 60 });
});
