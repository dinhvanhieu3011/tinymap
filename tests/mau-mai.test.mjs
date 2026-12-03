// Màu mái từ ảnh vệ tinh — phần thuần (scripts/saban/mau-mai-lib.mjs): toán ô Web Mercator, chọn điểm ảnh trong mái, trung vị.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  lonLatToPixel, pixelToLonLat, metersPerPixel, tilesOf, pixelsInside, medianRGB, toHex, fromHex, isBlueish, roofColor, contrastOf,
} from '../scripts/saban/mau-mai-lib.mjs';

const near = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≠ ${b} (±${eps})`);

test('lonLatToPixel: điểm chuẩn (0,0), góc thế giới, ô slippy-map đã biết', () => {
  const [x, y] = lonLatToPixel(0, 0, 0);
  near(x, 128, 1e-9); near(y, 128, 1e-9);
  const [x1, y1] = lonLatToPixel(-180, 85.0511287798, 1);
  near(x1, 0, 1e-6); near(y1, 0, 1e-3);
  // ô z18 chứa (106.8063247, 20.9754903): công thức slippy-map chuẩn (OSM wiki) cho x = 208845, y = 115445
  const [px, py] = lonLatToPixel(106.8063247, 20.9754903, 18);
  assert.equal(Math.floor(px / 256), 208845);
  assert.equal(Math.floor(py / 256), 115445);
});

test('pixelToLonLat là nghịch đảo của lonLatToPixel', () => {
  for (const [lon, lat] of [[106.8, 20.97], [-73.98, 40.75], [151.2, -33.86]]) {
    const [px, py] = lonLatToPixel(lon, lat, 18);
    const [lo, la] = pixelToLonLat(px, py, 18);
    near(lo, lon, 1e-9); near(la, lat, 1e-9);
  }
});

test('metersPerPixel: z18 ở xích đạo ≈ 0,597 m; ở 21° ≈ 0,557 m', () => {
  near(metersPerPixel(0, 18), 0.5972, 1e-3);
  near(metersPerPixel(21, 18), 0.5972 * Math.cos(21 * Math.PI / 180), 1e-3);
});

test('tilesOf: hộp bao vắt qua ranh ô → đủ 4 ô', () => {
  const ring = [[250, 250], [262, 250], [262, 262], [250, 262]];
  assert.deepEqual(tilesOf(ring).sort(), [[0, 0], [0, 1], [1, 0], [1, 1]].sort());
  assert.deepEqual(tilesOf([[10, 10], [20, 10], [20, 20]]), [[0, 0]]);
});

test('pixelsInside: hình vuông 10×10 điểm ảnh, co 0 → bỏ vành ngoài cùng (8×8); co 2 → 4×4', () => {
  const sq = [[100, 100], [110, 100], [110, 110], [100, 110]];
  const a = pixelsInside(sq, 0);
  // cần cách cạnh ≥ 0,707: tâm 100.5 cách 0,5 (bỏ), tâm 101.5 cách 1,5 (giữ) → 101..108 = 8 cột
  assert.equal(a.length, 64);
  assert.ok(a.every(([x, y]) => x >= 101 && x <= 108 && y >= 101 && y <= 108));
  const b = pixelsInside(sq, 2);
  assert.equal(b.length, 16);
  // đa giác lõm (chữ L): không lấy điểm trong phần khuyết
  const L = [[0, 0], [20, 0], [20, 8], [8, 8], [8, 20], [0, 20]];
  const c = pixelsInside(L, 0);
  assert.ok(c.length > 0 && c.every(([x, y]) => !(x >= 8 && y >= 8)));
});

test('medianRGB: trung vị từng kênh, bền với điểm ngoại lai (mép trắng, bóng đen)', () => {
  const s = [[40, 80, 160], [42, 82, 158], [41, 79, 161], [255, 255, 255], [0, 0, 0]];
  assert.deepEqual(medianRGB(s), [41, 80, 160]);
  assert.deepEqual(medianRGB([[1, 2, 3], [3, 4, 5]]), [2, 3, 4]);
  assert.equal(medianRGB([]), null);
});

test('toHex / fromHex / isBlueish', () => {
  assert.equal(toHex([58, 106, 154]), '#3a6a9a');
  assert.deepEqual(fromHex('#3a6a9a'), [58, 106, 154]);
  assert.equal(fromHex('xanh'), null);
  assert.ok(isBlueish([58, 106, 154]));
  assert.ok(!isBlueish([228, 226, 221]));
  assert.ok(!isBlueish([60, 154, 106]));
});

test('roofColor: ảnh giả (mái xanh dương trên nền đất nâu) → trung vị là màu mái, không lẫn nền', () => {
  const z = 18;
  // đáy 30 × 20 m quanh (106.8, 20.97)
  const lon0 = 106.8, lat0 = 20.97, dLon = 30 / 103_950, dLat = 20 / 110_750;
  const ring = [[lon0, lat0], [lon0 + dLon, lat0], [lon0 + dLon, lat0 + dLat], [lon0, lat0 + dLat]];
  const ringPx = ring.map(([lo, la]) => lonLatToPixel(lo, la, z));
  const inside = (x, y) => {
    // điểm ảnh (x, y) giao đa giác mái (hình chữ nhật theo trục)
    const xs = ringPx.map(p => p[0]), ys = ringPx.map(p => p[1]);
    return x + 1 > Math.min(...xs) && x < Math.max(...xs) && y + 1 > Math.min(...ys) && y < Math.max(...ys);
  };
  const roof = [50, 100, 170], dirt = [170, 130, 90];
  const r = roofColor(ring, z, (x, y) => (inside(x, y) ? roof : dirt));
  assert.ok(r, 'có kết quả');
  assert.deepEqual(r.rgb, roof);
  assert.equal(r.insetM, 1.5);
  assert.ok(r.n > 300, `số điểm ảnh ${r.n}`);
  // ô chưa tải (getPixel null) → null
  assert.equal(roofColor(ring, z, () => null), null);
  // nhà rất nhỏ (3 × 3 m) co 1,5 m không còn điểm → co một nửa; vẫn thiếu → null
  const tiny = [[lon0, lat0], [lon0 + 3 / 103_950, lat0], [lon0 + 3 / 103_950, lat0 + 3 / 110_750], [lon0, lat0 + 3 / 110_750]];
  assert.equal(roofColor(tiny, z, () => roof), null);
});

test('contrastOf: chênh chói ≥ 40 hoặc chênh sắc độ ≥ 40° (đủ bão hoà)', () => {
  assert.ok(contrastOf([232, 234, 236], [154, 154, 150]).ok);          // mái trắng / sân xám
  assert.ok(!contrastOf([228, 226, 221], [226, 223, 215]).ok);         // trắng / trắng
  assert.ok(contrastOf([60, 100, 160], [110, 120, 80]).ok);            // xanh dương / cỏ
});
