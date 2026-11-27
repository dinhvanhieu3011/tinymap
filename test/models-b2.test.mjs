// Mẫu chi tiết cao đợt B: xlnt, capnuoc, vanphong (hợp đồng chung ở models.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLot } from '../src/scene/models/index.js';
import { pointInPolygon } from '../src/geo.js';

const ctx = { seed: 1, specs: {} };
const rot = (w, d, a) => [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]
  .map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a) + 200, x * Math.sin(a) + y * Math.cos(a) - 100]);
const mk = (key, kind, w, d, a = 0.3) => ({ key, kind, state: 'built', ring: rot(w, d, a), areaM2: w * d, params: { coverage: 0.7, height: 8 }, spec: null });
const greenish = hex => { const n = parseInt(hex.slice(1), 16), R = n >> 16, G = (n >> 8) & 255, B = n & 255; return G > R + 25 && G > B + 10; };
const inside = (lot, out) => {
  for (const b of out.buildings) for (const ring of b.rings) for (const [x, y] of ring)
    assert.ok(pointInPolygon(x, y, [lot.ring]), `${b.id} ra ngoài lô`);
};

test('xlnt 160×125 m: bể tròn, bể chữ nhật, mái xanh lá, hàng rào', () => {
  const lot = mk('HT-01', 'xlnt', 160, 125);
  const out = buildLot(lot, ctx);
  inside(lot, out);
  const round = out.buildings.filter(b => b.kind === 'be-tron' && b.rings.length >= 2);
  assert.ok(round.length >= 2, `bể tròn: ${round.length}`);
  const rect = out.buildings.filter(b => b.kind === 'be-chunhat' && b.rings.length >= 2);
  assert.ok(rect.length >= 4, `bể chữ nhật: ${rect.length}`);
  assert.ok(out.buildings.some(b => b.roofColor && greenish(b.roofColor) && b.roofShape === 'gabled'), 'không có mái xanh lá');
  assert.ok(out.buildings.some(b => b.kind === 'cau-gat' && b.minHeight >= 4), 'không có cầu gạt');
  assert.ok(out.barriers.length > 0, 'không có hàng rào');
  assert.ok(out.greens.some(g => g.kind === 'park'), 'không có dải cây');
});

test('xlnt xác định theo lot.key + seed', () => {
  const a = buildLot(mk('HT-04', 'xlnt', 160, 125), ctx), b = buildLot(mk('HT-04', 'xlnt', 160, 125), ctx);
  assert.deepEqual(a, b);
});

test('xlnt co giãn: lô 2 ha lớn hơn có bể tròn lớn hơn lô nhỏ', () => {
  const R = out => Math.max(...out.buildings.filter(b => b.kind === 'be-tron').map(b => b.area));
  assert.ok(R(buildLot(mk('HT-07', 'xlnt', 160, 125), ctx)) > R(buildLot(mk('HT-07', 'xlnt', 110, 80), ctx)));
});

test('capnuoc 250×200 m: đài nước cao nhất ≥ 20 m, có bể lọc và 2 bể chứa', () => {
  const lot = mk('HT-05', 'capnuoc', 250, 200, -0.4);
  const out = buildLot(lot, ctx);
  inside(lot, out);
  const top = out.buildings.reduce((m, b) => (b.height > m.height ? b : m));
  assert.equal(top.kind, 'dai-nuoc');
  assert.ok(top.height >= 20, `đài nước ${top.height} m`);
  assert.ok(out.buildings.filter(b => b.name === 'Bể lọc nhanh').length >= 4);
  assert.equal(out.buildings.filter(b => b.kind === 'be-chua').length, 2);
  assert.ok(out.buildings.some(b => b.name === 'Nhà bơm cấp II'));
  assert.ok(out.buildings.some(b => b.name === 'Nhà điều hành'));
});

test('vanphong: toà ≥ 3 tầng, cột cờ, bãi xe, cây', () => {
  const lot = mk('VP-01', 'vanphong', 140, 100, 0.1);
  const out = buildLot(lot, ctx);
  inside(lot, out);
  assert.ok(out.buildings.some(b => b.kind === 'van-phong' && b.levels >= 3 && b.height >= 9), 'không có toà ≥ 3 tầng');
  assert.ok(out.buildings.some(b => b.kind === 'cot-co'), 'không có cột cờ');
  assert.ok(out.greens.some(g => g.kind === 'wood' || g.kind === 'park'), 'không có cây');
});
