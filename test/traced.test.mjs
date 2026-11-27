// Đối tượng vẽ tay từ ảnh (songkhoai-lo.json lots[k].traced): dựng đúng theo đó thay cho mẫu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildLot } from '../src/scene/models/index.js';
import { sabanLots } from '../src/sabandata.js';
import { makeProjection, pointInPolygon } from '../src/geo.js';

const sq = (cx, cy, w, d) => [[cx - w / 2, cy - d / 2], [cx + w / 2, cy - d / 2], [cx + w / 2, cy + d / 2], [cx - w / 2, cy + d / 2]];
const lot = { key: 'T-1', kind: 'factory', state: 'built', ring: sq(0, 0, 200, 150), areaM2: 30000, params: { coverage: 0.7, height: 10 } };

test('có traced: dựng đúng các đối tượng, không dùng mẫu', () => {
  const out = buildLot({ ...lot, traced: [
    { type: 'building', ring: sq(-20, 10, 120, 60), h: 12, roof: 'sawtooth', name: 'Xưởng A' },
    { type: 'building', ring: sq(70, -50, 20, 12), levels: 3, name: 'Văn phòng' },
    { type: 'tank_round', c: [60, 40], r: 8, open: true, water: 'brown', h: 4 },
    { type: 'parking_roof', ring: sq(-60, -60, 40, 6) },
    { type: 'water', ring: sq(80, 55, 20, 20) },
  ] }, { seed: 1, specs: {} });
  const names = out.buildings.map(b => b.name);
  assert.ok(names.includes('Xưởng A') && names.includes('Văn phòng'));
  assert.equal(out.buildings.find(b => b.name === 'Xưởng A').roofShape, 'sawtooth');
  assert.equal(out.buildings.find(b => b.name === 'Văn phòng').height, 3 * 3.6);
  assert.ok(out.buildings.some(b => b.kind === 'be-tron' && b.rings.length === 2), 'bể tròn hở có lỗ');
  assert.equal(out.waters.length, 1);
  assert.ok(!names.includes('Nhà xưởng'), 'không trộn mẫu factory');
  for (const b of out.buildings) for (const [x, y] of b.rings[0]) assert.ok(pointInPolygon(x, y, [lot.ring]) || Math.abs(x) >= 99.9 || Math.abs(y) >= 74.9);
});

test('không traced: vẫn dùng mẫu', () => {
  const out = buildLot(lot, { seed: 1, specs: {} });
  assert.ok(out.buildings.some(b => b.kind === 'factory'));
});

test('sabandata đổi traced từ lon/lat sang mét', () => {
  const s = JSON.parse(readFileSync(new URL('../src/assets/songkhoai-sites.json', import.meta.url), 'utf8'));
  const f = s.lots.features.find(f => f.properties.kyhieu === 'CN-XL-09');
  const r = f.geometry.coordinates[0][0];
  const c = r.reduce((a, p) => [a[0] + p[0] / r.length, a[1] + p[1] / r.length], [0, 0]);
  const d = 0.0001;
  const ringLL = [[c[0] - d, c[1] - d], [c[0] + d, c[1] - d], [c[0] + d, c[1] + d], [c[0] - d, c[1] + d], [c[0] - d, c[1] - d]];
  const proj = makeProjection(20.98, 106.826);
  const lots = sabanLots({ features: [f], table: { 'CN-XL-09': { state: 'built', traced: [{ type: 'building', ring: ringLL, h: 12 }] } }, toXY: (a, b) => proj.toXY(a, b) });
  const t = lots[0].traced[0];
  assert.equal(t.ring.length, 4);
  const w = Math.hypot(t.ring[1][0] - t.ring[0][0], t.ring[1][1] - t.ring[0][1]);
  assert.ok(Math.abs(w - 2 * d * 111320 * Math.cos(20.98 * Math.PI / 180)) < 1, `rộng ${w}`);
});
