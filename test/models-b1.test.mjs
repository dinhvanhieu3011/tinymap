// Mẫu đợt B1: trạm biến áp 110 kV (tba110) và trạm bơm (trambom).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildLot } from '../src/scene/models/index.js';
import { pointInPolygon } from '../src/geo.js';

const specs = JSON.parse(readFileSync(new URL('../src/assets/songkhoai-specs.json', import.meta.url), 'utf8'));
const ctx = { seed: 1, specs };
const rot = (w, d, a, x0 = 500, y0 = 300) => [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]
  .map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a) + x0, x * Math.sin(a) + y * Math.cos(a) + y0]);
const mkLot = (key, kind, w, d, a, spec = null) => ({ key, kind, state: 'built', ring: rot(w, d, a), areaM2: w * d, params: { coverage: 0.7, height: 8 }, spec });
const inLot = (lot, b) => b.rings[0].every(([x, y]) => pointInPolygon(x, y, [lot.ring]) || lot.ring.some(([px, py]) => Math.hypot(px - x, py - y) < 0.5));
const near = (x, y, tol) => Math.abs(x - y) <= tol;
const built = out => out.buildings.filter(b => b.minHeight === 0).reduce((s, b) => s + b.area, 0);

for (const seed of [1, 2, 3]) for (const a of [0.35, -1.1]) test(`tba110 theo GPXD Amata 2 (seed ${seed}, xoay ${a})`, () => {
  const lot = mkLot('T-TBA', 'tba110', 160, 110, a, 'tba110-amata2');
  const out = buildLot(lot, { ...ctx, seed });
  const by = k => out.buildings.filter(b => b.kind === k);
  const [dh] = by('nha-dieu-hanh');
  assert.ok(dh, 'thiếu nhà điều hành');
  assert.ok(near(dh.area, 408.2, 408.2 * 0.03), `nhà điều hành ${dh.area} m²`);
  assert.equal(dh.height, 9.25); assert.equal(dh.levels, 2);
  const xe = [...by('nha-xe-1'), ...by('nha-xe-2')];
  assert.equal(xe.length, 2, 'cần 2 nhà xe');
  for (const b of xe) { assert.ok(near(b.area, 132, 132 * 0.03)); assert.equal(b.height, 3.3); }
  const [bv] = by('nha-bao-ve'), [bom] = by('nha-bom');
  assert.ok(bv && near(bv.area, 32, 1) && bv.height === 4.5, 'nhà bảo vệ');
  assert.ok(bom && near(bom.area, 24.3, 0.8) && bom.height === 4.1, 'nhà bơm');
  const top = Math.max(...out.buildings.map(b => b.height));
  assert.ok(near(top, 27, 0.5), `khối cao nhất ${top}`);
  assert.ok(out.buildings.some(b => b.name === 'Cột cổng' && near(b.height, 16, 0.5)), 'giàn sân 1 cao 16 m');
  assert.ok(by('may-bien-ap').length >= 4, '≥ 2 máy biến áp mỗi sân');
  assert.ok(out.buildings.filter(b => b.name === 'Cột cổng').length >= 12, '≥ 6 cột cổng mỗi sân');
  assert.ok(out.barriers.length > 0, 'thiếu hàng rào');
  assert.ok(out.greens.some(g => g.kind === 'paved'), 'thiếu sân sỏi / đường');
  for (const b of out.buildings) assert.ok(inLot(lot, b), `${b.id} ${b.name} ra ngoài lô`);
  assert.ok(built(out) <= lot.areaM2 * 0.75);
});

test('tba110 xác định theo khoá lô + seed', () => {
  const lot = mkLot('T-TBA', 'tba110', 160, 110, 0.2, 'tba110-amata2');
  assert.deepEqual(buildLot(lot, ctx), buildLot(lot, ctx));
});

test('tba110 không spec: dựng được trên lô 120 × 90 m', () => {
  const lot = mkLot('T-TBA2', 'tba110', 120, 90, 0.6);
  const out = buildLot(lot, ctx);
  assert.ok(out.buildings.some(b => b.kind === 'nha-dieu-hanh'), 'thiếu nhà điều hành');
  assert.ok(out.buildings.filter(b => b.kind === 'may-bien-ap').length >= 2, '≥ 2 máy biến áp');
  assert.ok(out.buildings.filter(b => b.name === 'Cột cổng').length >= 6, '≥ 6 cột cổng');
  assert.ok(out.barriers.length > 0);
  for (const b of out.buildings) assert.ok(inLot(lot, b), `${b.id} ${b.name} ra ngoài lô`);
  assert.ok(built(out) <= lot.areaM2 * 0.75);
});

for (const [w, d] of [[50, 35], [30, 22], [90, 60]]) test(`trambom trên lô ${w} × ${d} m`, () => {
  const lot = mkLot('T-TB', 'trambom', w, d, -0.4);
  const out = buildLot(lot, ctx);
  const house = out.buildings.find(b => b.kind === 'nha-tram-bom');
  assert.ok(house, 'thiếu nhà trạm');
  assert.equal(house.roofShape, 'gabled');
  assert.ok(out.buildings.some(b => b.kind === 'be-hut'), 'thiếu bể hút');
  assert.ok(out.buildings.some(b => b.kind === 'cua-phai'), 'thiếu cửa phai');
  assert.ok(out.barriers.length > 0, 'thiếu hàng rào');
  for (const b of out.buildings) assert.ok(inLot(lot, b), `${b.id} ${b.name} ra ngoài lô`);
  for (const g of [...out.greens, ...out.waters]) assert.ok(inLot(lot, g), 'vùng ra ngoài lô');
  assert.ok(built(out) <= lot.areaM2 * 0.75);
});
