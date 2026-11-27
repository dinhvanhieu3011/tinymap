// Mẫu đợt A: factory, cayxanh, dichvu (src/scene/models). Hợp đồng chung ở test/models.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { factory } from '../src/scene/models/factory.js';
import { cayxanh } from '../src/scene/models/cayxanh.js';
import { dichvu } from '../src/scene/models/dichvu.js';
import { pointInRing, ringArea } from '../src/geo.js';

const ctx = { seed: 1, specs: {} };
const rot = (w, d, a, cx = 500, cy = 300) => [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]
  .map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a) + cx, x * Math.sin(a) + y * Math.cos(a) + cy]);
const lotOf = (key, w, d, a, extra = {}) => ({ key, kind: 'x', state: 'built', ring: rot(w, d, a), areaM2: w * d, params: { coverage: 0.7, height: 10 }, spec: null, roofs: [], ...extra });

// diện tích giao của vành A với vành B, đếm theo lưới 1 m
function overlapArea(A, B) {
  const xs = A.map(p => p[0]), ys = A.map(p => p[1]);
  let n = 0;
  for (let x = Math.min(...xs) + 0.5; x < Math.max(...xs); x += 1)
    for (let y = Math.min(...ys) + 0.5; y < Math.max(...ys); y += 1)
      if (pointInRing(x, y, A) && pointInRing(x, y, B)) n++;
  return n;
}
const greenArea = (out, kind) => out.greens.filter(g => g.kind === kind).reduce((s, g) => s + Math.abs(ringArea(g.rings[0])), 0);

test('factory: lô 220×140 m có ≥ 4 loại thành phần, hàng rào, cỏ, dải cây', () => {
  const out = factory(lotOf('CN-T1', 220, 140, 0.35), ctx);
  const kinds = new Set(out.buildings.map(b => b.kind));
  for (const k of ['factory', 'office', 'canopy', 'guard']) assert.ok(kinds.has(k), `thiếu ${k}: ${[...kinds]}`);
  assert.ok(kinds.size >= 4);
  assert.ok(out.barriers.some(b => b.kind === 'fence'), 'thiếu hàng rào');
  assert.ok(out.greens.some(g => g.kind === 'lawn'), 'thiếu thảm cỏ');
  assert.ok(out.greens.some(g => g.kind === 'wood'), 'thiếu dải cây viền');
  const office = out.buildings.find(b => b.kind === 'office');
  assert.ok(office.levels >= 2 && office.levels <= 3);
  for (const c of out.buildings.filter(b => b.kind === 'canopy')) { assert.equal(c.minHeight, 2.6); assert.equal(c.height, 2.9); }
  const shed = out.buildings.filter(b => b.kind === 'factory').reduce((s, b) => s + b.area, 0);
  assert.ok(shed > 0.3 * 220 * 140, `xưởng nhỏ quá: ${Math.round(shed)}`);
  const built = out.buildings.filter(b => b.minHeight === 0).reduce((s, b) => s + b.area, 0);
  assert.ok(built <= 0.7 * 220 * 140 + 1, `vượt mật độ: ${Math.round(built)}`);
});

test('factory: xác định theo key + seed', () => {
  const L = lotOf('CN-T1', 220, 140, 0.35);
  assert.deepEqual(JSON.stringify(factory(L, ctx)), JSON.stringify(factory(L, ctx)));
  assert.notEqual(JSON.stringify(factory(L, ctx)), JSON.stringify(factory(L, { ...ctx, seed: 7 })));
});

test('factory: có lot.roofs thì xưởng trùng khối mái, phụ trợ không chồng lên mái', () => {
  // hai khối mái: một khối lớn > 15.000 m² (răng cưa) và một khối nhỏ (dốc)
  const big = rot(150, 105, 0.35, 500 - 15 * Math.cos(0.35), 300 - 15 * Math.sin(0.35)).map(p => [p[0] + 8 * Math.sin(0.35), p[1] - 8 * Math.cos(0.35)]);
  const L = lotOf('CN-T2', 260, 160, 0.35, { roofs: [big] });
  const out = factory(L, ctx);
  const sheds = out.buildings.filter(b => b.kind === 'factory');
  assert.equal(sheds.length, 1);
  const A = Math.abs(ringArea(big));
  assert.ok(overlapArea(sheds[0].rings[0], big) > 0.9 * A, 'xưởng lệch khối mái');
  assert.equal(sheds[0].roofShape, 'sawtooth');
  assert.equal(sheds[0].height, 10);
  for (const b of out.buildings.filter(b => b.kind !== 'factory')) assert.ok(overlapArea(b.rings[0], big) < 1, `${b.id} chồng lên mái`);
  assert.ok(new Set(out.buildings.map(b => b.kind)).size >= 4);

  const small = rot(60, 40, 0.35, 470, 290);
  const o2 = factory(lotOf('CN-T3', 220, 140, 0.35, { roofs: [small], params: { coverage: 0.7 } }), ctx);
  const s2 = o2.buildings.filter(b => b.kind === 'factory');
  assert.equal(s2[0].roofShape, 'gabled');
  assert.equal(s2[0].height, 12); // không có params.height: 12 m
});

test('factory: lô nhỏ, lô méo, lô hẹp không lỗi', () => {
  for (const L of [lotOf('CN-S', 100, 100, 0), lotOf('CN-N', 400, 60, 1.1), lotOf('CN-M', 30, 25, 0)]) {
    const out = factory(L, ctx);
    for (const b of out.buildings) for (const [x, y] of b.rings[0]) assert.ok(pointInRing(x, y, L.ring) || L.ring.some(p => Math.hypot(p[0] - x, p[1] - y) < 0.5));
  }
  // lô hình thang
  const T = [[0, 0], [300, 0], [240, 180], [40, 180]];
  const out = factory({ key: 'CN-TR', ring: T, areaM2: Math.abs(ringArea(T)), params: { coverage: 0.7, height: 10 }, roofs: [] }, ctx);
  assert.ok(out.buildings.some(b => b.kind === 'factory'));
});

test('cayxanh: không có nhà; thưa = cỏ + ít cây; kín = wood > 60% lô', () => {
  const L = lotOf('CX-T1', 200, 120, 0.2, { params: { coverage: 0, height: 0 } });
  const thua = cayxanh(L, ctx);
  assert.equal(thua.buildings.length, 0);
  assert.ok(thua.greens.some(g => g.kind === 'lawn'));
  const wt = greenArea(thua, 'wood');
  assert.ok(wt > 0 && wt < 0.3 * L.areaM2, `thưa: wood ${Math.round(wt)}`);
  const kin = cayxanh({ ...L, params: { ...L.params, density: 'kin' } }, ctx);
  assert.equal(kin.buildings.length, 0);
  assert.ok(greenArea(kin, 'wood') > 0.6 * L.areaM2);
});

test('cayxanh: dải cách ly hẹp dài vẫn có cỏ + hàng cây', () => {
  for (const wd of [12, 20]) {
    const L = lotOf('CD-T', 300, wd, -0.4, { params: { coverage: 0, height: 0 } });
    const out = cayxanh(L, ctx);
    assert.equal(out.buildings.length, 0);
    assert.ok(out.greens.some(g => g.kind === 'lawn'));
    assert.ok(out.greens.filter(g => g.kind === 'wood').length >= 3, 'thiếu hàng cây');
  }
});

test('dichvu: có khối ≥ 3 tầng, bãi xe, trong mật độ', () => {
  for (const [w, d] of [[140, 100], [220, 140], [80, 60]]) {
    const L = lotOf('CC-T', w, d, 0.3);
    const out = dichvu(L, ctx);
    assert.ok(out.buildings.some(b => b.levels >= 3 && b.levels <= 6), `${w}×${d}: không có khối ≥ 3 tầng`);
    assert.ok(out.buildings.some(b => b.kind === 'canopy'), `${w}×${d}: thiếu bãi xe`);
    const built = out.buildings.filter(b => b.minHeight === 0).reduce((s, b) => s + b.area, 0);
    assert.ok(built <= 0.7 * L.areaM2);
  }
});
