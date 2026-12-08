// tests/e2e/harness/image-diff.mjs: số đo so ảnh của e2e so trang sửa / trang xem (Task 14).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodePng, encodePng, flatten, alphaMask, compareImages, diffImage } from './e2e/harness/image-diff.mjs';

/** Ảnh w×h RGBA, màu theo f(x, y) → [r, g, b, a?]. */
function img(w, h, f) {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b, a = 255] = f(x, y), i = (y * w + x) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
  }
  return { width: w, height: h, data };
}
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);

test('hai ảnh giống hệt → mọi số đo bằng 0', () => {
  const a = img(16, 9, (x, y) => [x * 10, y * 20, 77]);
  const r = compareImages(a, img(16, 9, (x, y) => [x * 10, y * 20, 77]));
  assert.equal(r.meanAbs, 0); assert.equal(r.pctOver, 0); assert.equal(r.maxDelta, 0); assert.equal(r.overCount, 0);
  assert.equal(r.pixels, 144); assert.equal(r.masked, null);
});

test('lật một điểm (đen → trắng) trong 10×10: 1 % điểm vượt, trung bình 255·3/300', () => {
  const a = img(10, 10, () => [0, 0, 0]);
  const b = img(10, 10, (x, y) => (x === 3 && y === 7 ? [255, 255, 255] : [0, 0, 0]));
  const r = compareImages(a, b, { tolerance: 24 });
  near(r.pctOver, 1); near(r.meanAbs, (255 * 3) / 300); assert.equal(r.maxDelta, 255); assert.equal(r.overCount, 1);
  // đối xứng
  const s = compareImages(b, a);
  near(s.pctOver, r.pctOver); near(s.meanAbs, r.meanAbs);
});

test('dịch một sọc dọc 1 px sang phải: đúng 2 cột vượt ngưỡng', () => {
  const w = 20, h = 8;
  const a = img(w, h, x => (x === 5 ? [200, 200, 200] : [40, 40, 40]));
  const b = img(w, h, x => (x === 6 ? [200, 200, 200] : [40, 40, 40]));
  const r = compareImages(a, b);
  assert.equal(r.overCount, 2 * h);
  near(r.pctOver, (100 * 2) / w);
  near(r.meanAbs, (2 * h * 160 * 3) / (w * h * 3));
  assert.equal(r.maxDelta, 160);
});

test('khác kích thước → lỗi rõ ràng nêu hai cỡ', () => {
  assert.throws(() => compareImages(img(4, 4, () => [0, 0, 0]), img(5, 4, () => [0, 0, 0])), /kích thước khác nhau 4×4 và 5×4/);
  assert.throws(() => diffImage(img(4, 4, () => [0, 0, 0]), img(4, 3, () => [0, 0, 0])), /kích thước khác nhau/);
  assert.throws(() => alphaMask(img(4, 4, () => [0, 0, 0]), img(4, 3, () => [0, 0, 0])), /kích thước khác nhau/);
});

test('ngưỡng: Δ = tolerance không tính, Δ = tolerance + 1 tính; tolerance 0 bắt mọi khác biệt', () => {
  const a = img(3, 1, () => [100, 100, 100]);
  const b = img(3, 1, x => [[124, 100, 100], [100, 125, 100], [100, 100, 101]][x]);
  assert.equal(compareImages(a, b, { tolerance: 24 }).overCount, 1); // chỉ Δ 25
  assert.equal(compareImages(a, b, { tolerance: 25 }).overCount, 0);
  assert.equal(compareImages(a, b, { tolerance: 0 }).overCount, 3);
  assert.equal(compareImages(a, b, { tolerance: 0 }).maxDelta, 25);
  near(compareImages(a, b).meanAbs, (24 + 25 + 1) / 9);
  assert.throws(() => compareImages(a, b, { tolerance: -1 }), /tolerance/);
  assert.throws(() => compareImages(a, b, { tolerance: NaN }), /tolerance/);
});

test('kênh alpha không so; mask giới hạn số đo vào vùng chọn', () => {
  const a = img(4, 1, () => [10, 10, 10, 255]);
  const b = img(4, 1, x => (x < 2 ? [10, 10, 10, 0] : [210, 10, 10, 255]));
  const mask = Uint8Array.from([1, 1, 0, 1]);
  const r = compareImages(a, b, { mask });
  near(r.pctOver, 50); // toàn ảnh: x = 2, 3
  assert.equal(r.masked.pixels, 3);
  assert.equal(r.masked.overCount, 1);
  near(r.masked.pctOver, 100 / 3);
  near(r.masked.meanAbs, 200 / 9);
  assert.throws(() => compareImages(a, b, { mask: new Uint8Array(3) }), /mask dài 3, cần 4/);
});

test('flatten + alphaMask: trong suốt ở cả hai → ngoài mask; độ phủ khác → khác màu', () => {
  const a = img(3, 1, x => [[0, 0, 0, 0], [255, 0, 0, 255], [0, 0, 0, 0]][x]);
  const b = img(3, 1, x => [[0, 0, 0, 0], [255, 0, 0, 255], [0, 0, 255, 255]][x]);
  assert.deepEqual([...alphaMask(a, b)], [0, 1, 1]);
  const fa = flatten(a, [100, 100, 100]), fb = flatten(b, [100, 100, 100]);
  assert.deepEqual([...fa.data.slice(0, 4)], [100, 100, 100, 255]);
  const r = compareImages(fa, fb, { mask: alphaMask(a, b) });
  assert.equal(r.masked.pixels, 2); assert.equal(r.masked.overCount, 1); assert.equal(r.overCount, 1);
  // nửa trong suốt: trộn tuyến tính
  const h = flatten(img(1, 1, () => [200, 0, 0, 128]), [0, 0, 0]);
  assert.equal(h.data[0], Math.round(200 * 128 / 255));
});

test('diffImage: đỏ ở điểm vượt, xám ở điểm khớp, xanh nhạt ngoài mask', () => {
  const a = img(3, 1, () => [50, 50, 50]);
  const b = img(3, 1, x => (x === 0 ? [250, 50, 50] : [50, 50, 50]));
  const d = diffImage(a, b, { mask: Uint8Array.from([1, 1, 0]) });
  const px = i => [...d.data.slice(i * 4, i * 4 + 4)];
  assert.ok(px(0)[0] > 200 && px(0)[1] === 0 && px(0)[2] === 0, `đỏ: ${px(0)}`);
  assert.ok(px(1)[0] === px(1)[1] && px(1)[1] === px(1)[2], `xám: ${px(1)}`);
  assert.deepEqual(px(2), [200, 222, 240, 255]);
});

test('encodePng → decodePng khứ hồi không mất dữ liệu', async () => {
  const a = img(7, 5, (x, y) => [x * 30, y * 50, (x + y) * 10, 255 - x]);
  const png = await encodePng(a);
  assert.ok(Buffer.isBuffer(png) && png.subarray(1, 4).toString() === 'PNG');
  const b = await decodePng(png);
  assert.equal(b.width, 7); assert.equal(b.height, 5);
  assert.deepEqual([...b.data], [...a.data]);
  assert.equal(compareImages(a, b).maxDelta, 0);
});
