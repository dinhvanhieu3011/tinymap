// Kiểm dữ liệu twin Sông Khoai sinh bởi scripts/build_songkhoai_data.py.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const sites = read('../src/assets/songkhoai-sites.json');
const ht = read('../src/assets/songkhoai-hatang.json');
const CFG = read('../src/assets/songkhoai-twin.json');

test('245 feature lô, không có sông/kênh/hồ', () => {
  assert.equal(sites.lots.features.length, 245);
  assert.equal(sites.stats.water, 48);
  for (const f of sites.lots.features) assert.ok(!['Sông, kênh', 'Hồ nước'].includes(f.properties.phanloai), f.properties.kyhieu);
});

test('mọi lô có mã; mã sinh có dạng <tiền tố>-Sxx; không trùng', () => {
  const keys = sites.lots.features.map(f => f.properties.kyhieu);
  for (const f of sites.lots.features) {
    const k = f.properties.kyhieu;
    assert.ok(k && k !== 'null', 'thiếu kyhieu');
    if (f.properties.generated) assert.match(k, /^(CD|CX|HT|CC|DV|CN)-S\d{2,}$/);
  }
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(sites.stats.generated, 108);
});

test('không có cổng/camera/bãi xe/đầu báo giả', () => {
  for (const k of ['cameras', 'gates', 'parking', 'smoke']) assert.deepEqual(sites[k], [], k);
});

test('hạ tầng có đường và điểm, toạ độ nằm trong khung khu', () => {
  assert.ok(ht.lines.length > 0 && ht.points.length > 0);
  const [x0, y0, x1, y1] = CFG.plan.extent;
  const inBox = ([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  for (const p of ht.points) assert.ok(inBox(p.c), `điểm ngoài khung: ${p.t} ${p.c}`);
  for (const l of ht.lines) assert.ok(l.c.every(inBox), `tuyến ngoài khung: ${l.t}`);
});

test('có trạm biến áp và trạm XLNT (module Năng lượng, Môi trường, Tự chạy cần)', () => {
  assert.ok(ht.points.some(p => p.t === 'tba'), 'thiếu tba');
  assert.ok(ht.points.some(p => p.t === 'xlnt'), 'thiếu xlnt');
});

test('loại hạ tầng nằm trong tập mà cảnh 3D hiểu', () => {
  const LINES = new Set(['ke', 'mua', 'capnuoc', 'bovia', 'thai', 'dien', 'thongtin', 'chieusang', 'dienkhong']);
  const POINTS = new Set(['ga', 'cuuhoa', 'cuaxa', 'rmu', 'tucap', 'tba', 'anten', 'trambom', 'xlnt', 'ctr', 'bechua']);
  for (const l of ht.lines) assert.ok(LINES.has(l.t), `loại tuyến lạ: ${l.t}`);
  for (const p of ht.points) assert.ok(POINTS.has(p.t), `loại điểm lạ: ${p.t}`);
});

test('ranh giới là MultiPolygon 4 mảnh', () => {
  assert.equal(sites.boundary.type, 'MultiPolygon');
  assert.equal(sites.boundary.coordinates.length, 4);
});

test('có tim đường và đường sắt quy hoạch', () => {
  assert.ok(sites.roads.length > 0 && sites.rails.length > 0);
});
