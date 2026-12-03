// Đo độ lệch đáy công trình khoanh tay so với ảnh vệ tinh — phần thuần (scripts/saban/do-lech-lib.mjs):
// mẫu dọc cạnh, điểm tương phản cạnh, dò dịch chuyển ±12 m, trung vị + độ tản, dời vành, màu mái lọc bóng/nền.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edgeSamples, edgeScore, searchShift, searchRegion, decide, robustShift, shiftRingLonLat, roofColorFiltered } from '../scripts/saban/do-lech-lib.mjs';
import { lonLatToPixel, metersPerPixel } from '../scripts/saban/mau-mai-lib.mjs';

const near = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≠ ${b} (±${eps})`);

// ảnh giả: hình chữ nhật sáng [x0,x1)×[y0,y1) (điểm ảnh toàn cầu) trên nền tối; có thêm sọc nhiễu yếu
const rectImg = (x0, y0, x1, y1, inC = [220, 220, 210], outC = [90, 110, 70]) => (x, y) => (x >= x0 && x < x1 && y >= y0 && y < y1 ? inC : outC);

test('edgeSamples: hình vuông 10 px, bước 1 px → ~40 mẫu, pháp tuyến đơn vị vuông góc cạnh', () => {
  const s = edgeSamples([[0, 0], [10, 0], [10, 10], [0, 10]], 1);
  assert.ok(s.length >= 36 && s.length <= 44, `${s.length}`);
  for (const p of s) near(Math.hypot(p.nx, p.ny), 1, 1e-9);
  const top = s.find(p => p.y === 0 && p.x > 2 && p.x < 8);
  near(Math.abs(top.ny), 1, 1e-9);
});

test('edgeScore: vành trùng mép vật thể cho điểm cao hơn vành lệch 6 px', () => {
  const img = rectImg(100, 100, 140, 130);
  const s = edgeSamples([[100, 100], [140, 100], [140, 130], [100, 130]], 0.75);
  const on = edgeScore(s, img, 0, 0), off = edgeScore(s, img, 6, -6);
  assert.ok(on > 100, `on ${on}`);
  assert.ok(off < on / 2, `off ${off}`);
});

test('searchShift: vành khoanh lệch (+5 m Đông, −3 m Bắc) so với vật thể → tìm ra dịch (−5, +3) để về đúng', () => {
  const z = 18, lat = 20.98, mpp = metersPerPixel(lat, z);
  const [cx, cy] = lonLatToPixel(106.81, lat, z);
  const w = 60, h = 40; // px
  const img = rectImg(cx, cy, cx + w, cy + h);
  // vành khoanh nằm lệch: Đông +5 m (x +5/mpp), Bắc −3 m (y +3/mpp, y ảnh tăng về Nam)
  const ox = 5 / mpp, oy = 3 / mpp;
  const ring = [[cx + ox, cy + oy], [cx + w + ox, cy + oy], [cx + w + ox, cy + h + oy], [cx + ox, cy + h + oy]];
  const r = searchShift(ring, img, { mpp, rangeM: 12, stepM: 1 });
  near(r.best.dx, -5, 1, 'dx');
  near(r.best.dy, 3, 1, 'dy');
  assert.ok(r.gain > 1.5, `gain ${r.gain}`);
  assert.ok(r.s0 < r.best.score);
  // không lệch → (0, 0)
  const r0 = searchShift([[cx, cy], [cx + w, cy], [cx + w, cy + h], [cx, cy + h]], img, { mpp, rangeM: 12, stepM: 1 });
  assert.deepEqual([r0.best.dx, r0.best.dy], [0, 0]);
  near(r0.gain, 1, 1e-9);
});

test('searchRegion + decide: cả 3 phép dò đồng ý → tin cậy; vành không có vật thể → không tin cậy', () => {
  const z = 18, lat = 20.98, mpp = metersPerPixel(lat, z);
  const [cx, cy] = lonLatToPixel(106.81, lat, z);
  const w = 60, h = 40, ox = 4 / mpp, oy = -6 / mpp; // vành lệch Đông 4 m, Nam... y ảnh −6 m → Bắc 6 m
  const img = rectImg(cx, cy, cx + w, cy + h);
  const ring = [[cx + ox, cy + oy], [cx + w + ox, cy + oy], [cx + w + ox, cy + h + oy], [cx + ox, cy + h + oy]];
  const e1 = searchShift(ring, img, { mpp }), e2 = searchShift(ring, img, { mpp, dPx: 2.2 }), reg = searchRegion(ring, img, { mpp });
  near(reg.dx, -4, 1, 'vùng dx'); near(reg.dy, -6, 1, 'vùng dy');
  const d = decide(e1, e2, reg);
  assert.ok(d.ok, d.why.join('; '));
  near(d.dx, -4, 1); near(d.dy, -6, 1);
  // ảnh đồng màu: không có gì để bám
  const flat = () => [120, 120, 120];
  const f1 = searchShift(ring, flat, { mpp }), f2 = searchShift(ring, flat, { mpp, dPx: 2.2 }), fr = searchRegion(ring, flat, { mpp });
  assert.equal(decide(f1, f2, fr).ok, false);
  // phép dò vùng lạc (mây trên mái): 2 phép dò cạnh khớp, tăng mạnh → vẫn tin, lấy trung bình 2 cạnh
  const d2 = decide(e1, e2, { dx: 9, dy: 9, score: 50 });
  assert.ok(d2.ok && d2.by === '2 cạnh');
  near(d2.dx, -4, 1); near(d2.dy, -6, 1);
});

test('robustShift: trung vị và độ tản (MAD×1,4826) bền với điểm ngoại lai', () => {
  const r = robustShift([{ dx: 2, dy: -1 }, { dx: 3, dy: -1 }, { dx: 2, dy: 0 }, { dx: 2.5, dy: -1.5 }, { dx: -11, dy: 12 }]);
  near(r.dx, 2, 1e-9); near(r.dy, -1, 1e-9);
  assert.ok(r.spread < 1.5, `spread ${r.spread}`);
  assert.equal(r.n, 5);
  assert.equal(robustShift([]).n, 0);
});

test('shiftRingLonLat: dời +10 m Đông, −20 m Bắc đúng theo mét', () => {
  const ring = [[106.81, 20.98], [106.811, 20.98], [106.811, 20.981], [106.81, 20.98]];
  const s = shiftRingLonLat(ring, 10, -20);
  const kx = 103_950, ky = 110_750; // m/độ ở 21° (xấp xỉ, ±0,2 %)
  near((s[0][0] - ring[0][0]) * kx, 10, 0.05);
  near((s[0][1] - ring[0][1]) * ky, -20, 0.08);
  assert.equal(s.length, ring.length);
});

test('roofColorFiltered: bỏ điểm bóng (luma < 0,25 trung vị) và vệt nền; mái xanh dương ra xanh dương', () => {
  const z = 18, lat = 20.97, lon = 106.8, dLon = 30 / 103_950, dLat = 24 / 110_750;
  const ring = [[lon, lat], [lon + dLon, lat], [lon + dLon, lat + dLat], [lon, lat + dLat]];
  const px = ring.map(([a, b]) => lonLatToPixel(a, b, z));
  const xs = px.map(p => p[0]), ys = px.map(p => p[1]);
  const [X0, X1, Y0, Y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const blue = [60, 100, 170], shadow = [8, 9, 12], dirt = [170, 130, 90];
  // 45 % mái là bóng đen (một dải), phần còn lại xanh dương; ngoài mái: đất
  const get = (x, y) => (x + 1 > X0 && x < X1 && y + 1 > Y0 && y < Y1 ? (x < X0 + (X1 - X0) * 0.45 ? shadow : blue) : dirt);
  const r = roofColorFiltered(ring, z, get, { insetM: 2 });
  assert.ok(r);
  assert.deepEqual(r.rgb, blue);
  assert.ok(r.dropShadow > 0, 'có điểm bóng bị bỏ');
  assert.equal(r.insetM, 2);
});
