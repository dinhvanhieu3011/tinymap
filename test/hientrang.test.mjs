// Dựng KCN Sông Khoai theo hiện trạng (ảnh VR360): nhà thật, lô trống để trống, cây, nước.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { currentState, roofHeight } from '../src/hientrang.js';
import { makeProjection, pointInPolygon, ringCentroid } from '../src/geo.js';

const read = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const sites = read('../src/assets/songkhoai-sites.json');
const ht = read('../src/assets/songkhoai-hientrang.json');
const proj = makeProjection(20.98, 106.826);
const cs = () => currentState({ ht, water: sites.water, lots: sites.lots.features, proj });

test('ảnh căn khớp ranh giới (sai số < 1,5 px)', () => {
  assert.ok(ht.fitPx < 1.5, String(ht.fitPx));
});

test('chỉ dựng nhà có trên ảnh và nhà dân Open Buildings, không có nhà mẫu', () => {
  const { buildings } = cs();
  assert.equal(buildings.length, ht.buildings.length + ht.houses.length);
  assert.ok(ht.buildings.length > 10 && ht.buildings.length < 60, String(ht.buildings.length));
  for (const b of buildings) assert.equal(b.source, 'hientrang');
  assert.equal(buildings.filter(b => b.kind === 'factory').length, ht.buildings.length);
});

test('nhà dân nằm trong ranh giới, không trên mặt nước', () => {
  assert.ok(ht.houses.length > 500, String(ht.houses.length));
  const inAny = ([x, y], polys) => polys.some(poly => pointInPolygon(x, y, poly));
  const wpolys = sites.water.flatMap(f => f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [f.geometry.coordinates]);
  // tâm hình học, cùng định nghĩa với bộ lọc của script (shapely centroid). Trừ gốc trước:
  // ringCentroid dùng ngưỡng diện tích theo mét, toạ độ độ (~1e-9 độ²) làm sai số tròn lớn.
  const center = ring => { const [x0, y0] = ring[0]; const [cx, cy] = ringCentroid(ring.slice(0, -1).map(([x, y]) => [(x - x0) * 1e5, (y - y0) * 1e5])); return [x0 + cx / 1e5, y0 + cy / 1e5]; };
  // script lọc theo tâm nhà: nhà vắt qua ranh giới được giữ nếu tâm nằm trong
  for (const h of ht.houses) assert.ok(inAny(center(h.ring), sites.boundary.coordinates), 'tâm nhà ngoài ranh giới');
  assert.equal(ht.houses.filter(h => inAny(center(h.ring), wpolys)).length, 0, 'nhà trên mặt nước');
});

test('nhà xưởng nằm ở phía Tây khu (phần đã xây), không rải khắp khu', () => {
  const xs = sites.lots.features.flatMap(f => f.geometry.coordinates.flat(2).map(c => c[0]));
  const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
  const west = ht.buildings.filter(b => b.ring[0][0] < mid).length;
  assert.ok(west / ht.buildings.length > 0.8, `${west}/${ht.buildings.length}`);
});

test('lô có nhà khớp với vị trí nhà', () => {
  const lotByKey = Object.fromEntries(sites.lots.features.map(f => [f.properties.kyhieu, f]));
  for (const k of ht.occupied) {
    const f = lotByKey[k];
    assert.ok(f, k);
    const hit = ht.buildings.some(b => f.geometry.coordinates.some(poly => b.ring.some(([x, y]) => pointInPolygon(x, y, poly))));
    assert.ok(hit, `lô ${k} không chứa đỉnh nhà nào`);
  }
});

test('nước lấy từ lớp mặt nước, nền lô theo màu ảnh, có vùng cây', () => {
  const { waters, greens } = cs();
  assert.ok(waters.length >= sites.water.length);
  assert.ok(greens.some(g => g.kind === 'paved' && /^#[0-9a-f]{6}$/.test(g.color)));
  assert.ok(greens.some(g => g.kind === 'wood'));
});

test('chiều cao mặc định theo diện tích mái', () => {
  assert.equal(roofHeight(30000), 13);
  assert.equal(roofHeight(8000), 11);
  assert.equal(roofHeight(1500), 8);
});
