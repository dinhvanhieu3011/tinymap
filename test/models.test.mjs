// Hợp đồng chung cho mọi mẫu công trình (src/scene/models). Mẫu mới phải qua hết các test này.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODELS, buildLot } from '../src/scene/models/index.js';
import { DEMO_COLOR } from '../src/scene/models/kit.js';
import { pointInPolygon } from '../src/geo.js';

const specs = JSON.parse(readFileSync(new URL('../src/assets/songkhoai-specs.json', import.meta.url), 'utf8'));
const ctx = { seed: 1, specs };
// lô giả: chữ nhật xoay 20°, 220 × 140 m (cỡ lô CN), và lô nhỏ 140 × 100 m (cỡ lô HT)
const rot = (w, d, a) => [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]
  .map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a) + 500, x * Math.sin(a) + y * Math.cos(a) + 300]);
const LOTS = [
  { key: 'T-BIG', ring: rot(220, 140, 0.35), areaM2: 220 * 140 },
  { key: 'T-SMALL', ring: rot(140, 100, -0.2), areaM2: 140 * 100 },
];
const inLot = (lot, x, y) => pointInPolygon(x, y, [lot.ring]) ||
  lot.ring.some(([px, py]) => Math.hypot(px - x, py - y) < 0.5); // đỉnh trùng mép lô cũng được

for (const kind of Object.keys(MODELS)) for (const base of LOTS) for (const state of ['built', 'demo']) {
  const lot = { ...base, kind, state, params: { coverage: kind === 'cayxanh' ? 0 : 0.7, height: 10 }, spec: null };
  test(`${kind} · ${base.key} · ${state}: đúng định dạng, nằm trong lô`, () => {
    const out = buildLot(lot, ctx);
    for (const k of ['buildings', 'greens', 'waters', 'barriers']) assert.ok(Array.isArray(out[k]), k);
    for (const b of out.buildings) {
      assert.equal(b.lot, lot.key);
      assert.ok(b.height > b.minHeight, `${b.id}: cao ${b.height} <= đáy ${b.minHeight}`);
      assert.ok(b.rings[0].length >= 3);
      for (const [x, y] of b.rings[0]) assert.ok(inLot(lot, x, y), `${b.id} ra ngoài lô`);
      if (state === 'demo') assert.equal(b.color, DEMO_COLOR);
    }
    for (const g of out.greens) for (const [x, y] of g.rings[0]) assert.ok(inLot(lot, x, y), 'vùng xanh ra ngoài lô');
    for (const b of out.barriers) for (const [x, y] of b.pts) assert.ok(pointInPolygon(x, y, [lot.ring]), 'hàng rào nằm trên hoặc ngoài ranh lô');
    if (state === 'built') assert.ok(out.greens.some(g => g.color === '#1f9d63'), 'lô đã xây thiếu viền');
    const built = out.buildings.filter(b => b.minHeight === 0).reduce((s, b) => s + b.area, 0);
    assert.ok(built <= lot.areaM2 * 0.75, `${kind}: diện tích xây ${Math.round(built)} > 75% lô`);
  });
}

test('kind lạ dùng mẫu tạm, không ném lỗi', () => {
  const out = buildLot({ ...LOTS[0], kind: 'khong-co', state: 'built', params: { coverage: 0.7, height: 10 } }, ctx);
  assert.equal(out.buildings.length, 1);
});
