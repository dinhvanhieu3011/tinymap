// clip.mjs: cắt hình phẳng theo areaRing (thay cho shader uMask của trang sửa).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { clipToRing } from '../server/tiles/clip.mjs';
import { pointInRing } from '../src/geo.js';

/** Khoảng cách có dấu tới vành (âm = trong). */
function outside(x, y, ring) {
  if (pointInRing(x, y, ring)) return 0;
  let d = Infinity;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2));
    d = Math.min(d, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy));
  }
  return d;
}
const areaXY = g => {
  const p = g.getAttribute('position'); let s = 0;
  for (let i = 0; i < p.count; i += 3) {
    const ax = p.getX(i), ay = -p.getZ(i), bx = p.getX(i + 1), by = -p.getZ(i + 1), cx = p.getX(i + 2), cy = -p.getZ(i + 2);
    s += ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2;
  }
  return s;
};
/** Đa giác (mét cục bộ) → BufferGeometry mặt ngang ở cao y, mặt hướng lên, có màu + aRoad (cờ ở w). */
function flat(ring, y = 0.03) {
  const tris = THREE.ShapeUtils.triangulateShape(ring.map(p => new THREE.Vector2(p[0], p[1])), []);
  const pos = [], col = [], road = [];
  for (const t of tris) for (const i of t) {
    const [x, yN] = ring[i];
    pos.push(x, y, -yN); col.push(x / 1000, yN / 1000, 0.5); road.push(x, yN, 1, 5);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aRoad', new THREE.Float32BufferAttribute(road, 4));
  return g;
}

// vành lõm (chữ L), không khép, CCW
const L_RING = [[0, 0], [200, 0], [200, 100], [100, 100], [100, 200], [0, 200]];

test('clipToRing: đa giác tràn ra ngoài bị cắt, mọi đỉnh trong ring (+1e-6), diện tích đúng phần giao', () => {
  // hình vuông 150×150 lệch: tràn qua cạnh phải và góc lõm
  const g = flat([[50, -40], [260, -40], [260, 170], [50, 170]]);
  const c = clipToRing(g, L_RING);
  const p = c.getAttribute('position');
  assert.ok(p.count >= 3 && p.count % 3 === 0);
  for (let i = 0; i < p.count; i++) assert.ok(outside(p.getX(i), -p.getZ(i), L_RING) <= 1e-6, `đỉnh ${i} ngoài ring`);
  // phần giao: x∈[50,200], y∈[0,100] ∪ x∈[50,100], y∈[100,170] = 150·100 + 50·70 = 18500 m² (trừ dải lùi 5 mm)
  assert.ok(Math.abs(areaXY(c) - 18500) < 5, `diện tích ${areaXY(c)}`);
  // giữ cao độ, thuộc tính nội suy đúng (màu = x/1000), cờ aRoad.w giữ nguyên
  const col = c.getAttribute('color'), road = c.getAttribute('aRoad');
  for (let i = 0; i < p.count; i++) {
    assert.ok(Math.abs(p.getY(i) - 0.03) < 1e-6);
    assert.ok(Math.abs(col.getX(i) - p.getX(i) / 1000) < 1e-5);
    assert.ok(Math.abs(road.getX(i) - p.getX(i)) < 1e-3);
    assert.equal(road.getW(i), 5);
  }
  // chiều quay giữ nguyên (mặt hướng lên = CCW nhìn từ trên)
  assert.ok(areaXY(c) > 0);
});

test('clipToRing: tam giác trọn trong giữ nguyên; trọn ngoài bị bỏ; có index cũng được; hình vào không đổi', () => {
  const inside = flat([[10, 10], [50, 10], [50, 50], [10, 50]]);
  const c1 = clipToRing(inside, L_RING);
  assert.equal(c1.getAttribute('position').count, inside.getAttribute('position').count);
  assert.ok(Math.abs(areaXY(c1) - 1600) < 1e-6);
  const out = flat([[300, 300], [400, 300], [400, 400]]);
  assert.equal(clipToRing(out, L_RING).getAttribute('position').count, 0);
  // tam giác ở hốc lõm: 3 đỉnh ngoài vành nhưng nằm trong hộp bao
  assert.equal(clipToRing(flat([[150, 150], [190, 150], [190, 190]]), L_RING).getAttribute('position').count, 0);
  // đỉnh đều trong vành lõm nhưng cạnh cắt qua hốc → bị cắt
  const crossing = flat([[10, 10], [150, 90], [90, 150]]);
  const before = crossing.getAttribute('position').array.slice();
  const cc = clipToRing(crossing, L_RING);
  assert.deepEqual(crossing.getAttribute('position').array, before, 'hình vào không bị sửa');
  const q = cc.getAttribute('position');
  for (let i = 0; i < q.count; i++) assert.ok(outside(q.getX(i), -q.getZ(i), L_RING) <= 1e-6);
  assert.ok(areaXY(cc) < areaXY(crossing) - 10, 'phần trong hốc lõm bị bỏ');
  // có index
  const ix = new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2).translate(100, 0.5, -100);
  const ci = clipToRing(ix, L_RING);
  assert.ok(Math.abs(areaXY(ci) - 30000) < 10, `diện tích ${areaXY(ci)}`);
  assert.equal(ci.userData.clipFailed, 0);
  assert.equal(ci.index, null);
  assert.ok(ci.getAttribute('uv'), 'giữ mọi thuộc tính');
});

test('clipToRing: thuộc tính ngẫu nhiên — nhiều đa giác vắt qua biên, không đỉnh nào lọt ra ngoài', () => {
  let s = 12345;
  const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 2 ** 32);
  const ring = [];
  for (let k = 0; k < 17; k++) { const a = (k / 17) * Math.PI * 2, r = 700 + rnd() * 500; ring.push([Math.cos(a) * r + 3000, Math.sin(a) * r - 2000]); }
  for (let n = 0; n < 40; n++) {
    const cx = 3000 + (rnd() - 0.5) * 2600, cy = -2000 + (rnd() - 0.5) * 2600, R = 50 + rnd() * 400;
    const poly = [];
    for (let k = 0; k < 7; k++) { const a = (k / 7) * Math.PI * 2; poly.push([cx + Math.cos(a) * R * (0.6 + rnd() * 0.4), cy + Math.sin(a) * R * (0.6 + rnd() * 0.4)]); }
    const cg = clipToRing(flat(poly), ring);
    assert.equal(cg.userData.clipFailed, 0);
    const c = cg.getAttribute('position');
    for (let i = 0; i < c.count; i++) {
      // so trên toạ độ đã ghi Float32
      assert.ok(outside(Math.fround(c.getX(i)), -Math.fround(c.getZ(i)), ring) <= 1e-6, `đa giác ${n} đỉnh ${i}`);
    }
  }
});

test('clipToRing: tam giác đứng (hông khối nền trên đúng ring) giữ lại, kéo vào trong', () => {
  const ring = [[0, 0], [100, 0], [100, 100], [0, 100]];
  const g = new THREE.BufferGeometry();
  // hông trên cạnh y=0 và một hông hoàn toàn ngoài
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, -14, 0, 100, -14, 0, 100, 0, 0, 0, -14, -300, 100, -14, -300, 100, 0, -300], 3));
  const c = clipToRing(g, ring).getAttribute('position');
  assert.equal(c.count, 3);
  for (let i = 0; i < 3; i++) assert.ok(outside(c.getX(i), -c.getZ(i), ring) <= 1e-6);
  assert.deepEqual([c.getY(0), c.getY(1), c.getY(2)], [-14, -14, 0]);
});

test('clipToRing: hông khối nền trên vành chữ nhật song song trục, toạ độ không biểu diễn đúng bằng Float32 → giữ đủ 4 hông', () => {
  // y = ±246,1 ghi Float32 thành ±246,10000610 (lệch 6 µm RA NGOÀI vành Float64): phép loại sớm theo hộp bao từng bỏ hông Bắc/Nam
  for (const Y of [246.1, 246]) {
    const ring = [[-236, -Y], [392, -Y], [392, Y], [-236, Y]];
    const kept = [0, 1, 2, 3].map(i => {
      const a = ring[i], b = ring[(i + 1) % 4], g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([a[0], -14, -a[1], b[0], -14, -b[1], b[0], 0, -b[1]], 3));
      const c = clipToRing(g, ring).getAttribute('position');
      for (let k = 0; k < c.count; k++) assert.ok(outside(c.getX(k), -c.getZ(k), ring) <= 1e-6, `Y=${Y} hông ${i} đỉnh ${k} ngoài vành`);
      return c.count / 3;
    });
    assert.deepEqual(kept, [1, 1, 1, 1], `Y=${Y}: số tam giác hông giữ lại theo cạnh`);
  }
  // hông thật sự ngoài vành (cách 2 cm) vẫn bị bỏ
  const ring = [[0, 0], [100, 0], [100, 100], [0, 100]], g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, -14, 0.02, 100, -14, 0.02, 100, 0, 0.02], 3));
  assert.equal(clipToRing(g, ring).getAttribute('position').count, 0);
});

test('(p) clipToRing: tam giác hoá phần giao hỏng → bỏ phần đó, đếm userData.triFailed; cắt hỏng đếm clipFailed', () => {
  const g = flat([[50, -40], [260, -40], [260, 170], [50, 170]]); // 2 tam giác vắt qua biên L
  const ok = clipToRing(g, L_RING);
  assert.equal(ok.userData.triFailed, 0);
  assert.equal(ok.userData.clipFailed, 0);
  // ShapeUtils ném lỗi → mọi phần giao bị bỏ, mỗi phần đếm một
  let calls = 0;
  const bad = clipToRing(g, L_RING, { triangulate: () => { calls++; throw new Error('hỏng'); } });
  assert.ok(calls >= 2);
  assert.equal(bad.userData.triFailed, calls);
  assert.equal(bad.getAttribute('position').count, 0);
  // ShapeUtils trả 0 tam giác cho đa giác có diện tích → cũng là hỏng
  const empty = clipToRing(g, L_RING, { triangulate: () => [] });
  assert.equal(empty.userData.triFailed, calls);
  // tam giác trọn trong vành không qua tam giác hoá lại → không đếm
  const inside = clipToRing(flat([[10, 10], [50, 10], [50, 50], [10, 50]]), L_RING, { triangulate: () => { throw new Error('x'); } });
  assert.equal(inside.userData.triFailed, 0);
  assert.ok(Math.abs(areaXY(inside) - 1600) < 1e-6);
});

test('flattenOverlaps: tam giác sau phủ tam giác trước → phần bị phủ bị bỏ, không còn chồng; diện tích = hợp; màu/y giữ', async () => {
  const { flattenOverlaps } = await import('../server/tiles/clip.mjs');
  // cỏ 100×100 ở y 0,012 (màu A), sân 40×40 ở giữa y 0,015 (màu B) vẽ SAU; một mảng cùng y cùng màu chồng cỏ (giữ nguyên)
  const quad = (x0, y0, x1, y1, y, rgb) => {
    const P = [[x0, y0], [x1, y0], [x1, y1], [x0, y0], [x1, y1], [x0, y1]], pos = [], col = [];
    for (const [x, yN] of P) { pos.push(x, y, -yN); col.push(...rgb); }
    return { pos, col };
  };
  const parts = [quad(0, 0, 100, 100, 0.012, [0.3, 0.6, 0.2]), quad(30, 30, 70, 70, 0.015, [0.6, 0.57, 0.52]), quad(80, 80, 120, 120, 0.012, [0.3, 0.6, 0.2])];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(parts.flatMap(p => p.pos), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(parts.flatMap(p => p.col), 3));
  const before = g.getAttribute('position').array.slice();
  const f = flattenOverlaps(g);
  assert.deepEqual(g.getAttribute('position').array, before, 'hình vào không bị sửa');
  assert.equal(f.userData.flattenFailed, 0);
  const p = f.getAttribute('position'), c = f.getAttribute('color');
  // diện tích theo mức: cỏ 100² − 40² (+ mảng cùng màu chồng giữ nguyên 40²), sân 40²
  const byY = new Map();
  for (let i = 0; i < p.count; i += 3) {
    const a = ((p.getX(i + 1) - p.getX(i)) * (-p.getZ(i + 2) + p.getZ(i)) - (-p.getZ(i + 1) + p.getZ(i)) * (p.getX(i + 2) - p.getX(i))) / 2;
    assert.ok(a > 0, 'giữ chiều quay (mặt hướng lên)');
    const y = Math.fround(p.getY(i));
    assert.ok(p.getY(i + 1) === p.getY(i) && p.getY(i + 2) === p.getY(i), 'tam giác ngang');
    byY.set(y, (byY.get(y) || 0) + a);
    const want = y === Math.fround(0.015) ? [0.6, 0.57, 0.52] : [0.3, 0.6, 0.2];
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(c.getX(i + k) - want[0]) < 1e-6 && Math.abs(c.getY(i + k) - want[1]) < 1e-6, 'màu đúng lớp');
  }
  assert.ok(Math.abs(byY.get(Math.fround(0.012)) - (10000 - 1600 + 1600)) < 1e-3, `cỏ ${byY.get(Math.fround(0.012))}`);
  assert.ok(Math.abs(byY.get(Math.fround(0.015)) - 1600) < 1e-3, `sân ${byY.get(Math.fround(0.015))}`);
  // không điểm nào của cỏ còn nằm dưới sân: trọng tâm mọi tam giác cỏ ngoài [30,70]²
  for (let i = 0; i < p.count; i += 3) if (Math.fround(p.getY(i)) === Math.fround(0.012)) {
    const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, cy = -(p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
    assert.ok(!(cx > 30 && cx < 70 && cy > 30 && cy < 70), `tam giác cỏ dưới sân tại ${cx},${cy}`);
  }
  // có index, không chồng → giữ nguyên diện tích
  const pl = flattenOverlaps(new THREE.PlaneGeometry(10, 10, 2, 2).rotateX(-Math.PI / 2));
  assert.equal(pl.getAttribute('position').count, 8 * 3);
});
