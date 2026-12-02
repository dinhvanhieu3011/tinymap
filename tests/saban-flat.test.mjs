// Mặt phẳng nền Sơ đồ (src/saban/flat.js): đường = ranh − lô ∪ hành lang tim đường; nước chỉ phần ngoài lô; không chồng nhau.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import polygonClipping from 'polygon-clipping';
import { planFlats, ribbonPieces, unionAll, mpArea } from '../src/saban/flat.js';

const near = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≠ ${b} (±${eps})`);
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

test('ribbonPieces: đoạn thẳng 100 m rộng 10 m → diện tích ≈ 100·10 + đĩa đầu (π·25), không gai ở chỗ gấp 90°', () => {
  const a = mpArea(unionAll(ribbonPieces([[0, 0], [100, 0]], 10)));
  near(a, 1000 + Math.PI * 25, 6);
  const b = unionAll(ribbonPieces([[0, 0], [100, 0], [100, 100]], 10));
  // không điểm nào ra xa tim quá nửa bề rộng (gai mitre sẽ vượt 5·√2)
  for (const poly of b) for (const [x, y] of poly[0]) {
    const d = Math.min(Math.hypot(Math.max(0, Math.abs(x - 50) - 50), y), Math.hypot(x - 100, Math.max(0, Math.abs(y - 50) - 50)));
    assert.ok(d <= 5.01, `điểm (${x}, ${y}) cách tim ${d}`);
  }
});

test('planFlats: đường = (ranh − lô) ∪ hành lang ngoài ranh, trừ lô và nước ngoài lô; nước chỉ phần ngoài lô; ba lớp không chồng', () => {
  const ranh = [[rect(0, 0, 400, 200)]];
  const lots = [[rect(10, 10, 190, 190)], [rect(210, 10, 390, 190)]];
  const roads = [{ pts: [[200, -100], [200, 300]], width: 20 }];
  const water = [[rect(150, 50, 250, 80)]]; // chồng lên cả hai lô và khe giữa
  const clip = rect(-500, -500, 900, 700);
  const { road, water: w } = planFlats({ ranh: ranh.map(p => p), lots, roads, water, clip, minSliver: 1 });
  const lotU = unionAll(lots.map(p => [p[0].concat([p[0][0]])]));
  near(mpArea(polygonClipping.intersection(road, lotU)), 0, 1e-6, 'đường không đè lô');
  near(mpArea(polygonClipping.intersection(w, lotU)), 0, 1e-6, 'nước không đè lô');
  near(mpArea(polygonClipping.intersection(road, w)), 0, 1e-6, 'đường không đè nước');
  near(mpArea(w), 20 * 30, 1e-6, 'nước chỉ khe 20 m × 30 m giữa hai lô');
  // khe giữa hai lô trong ranh (20 × 180) + viền 10 m quanh lô, trừ nước; cộng hành lang ngoài ranh hai đầu (2 × 100 × 20 + đầu tròn)
  const inside = 400 * 200 - 2 * 180 * 180 - 600;
  assert.ok(mpArea(road) > inside + 2 * 100 * 20 && mpArea(road) < inside + 2 * 100 * 20 + Math.PI * 100 + 50, `đường ${mpArea(road)}`);
});
