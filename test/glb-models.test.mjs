// Nạp GLB, đặt vào lô, buildLot bỏ qua traced khi lô có GLB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { loadGlbModels, placeLotGlbs } from '../src/scene/glb-models.js';
import { prepareGlb } from '../src/scene/glb-prepare.js';
import { sabanLots } from '../src/sabandata.js';
import { buildLot } from '../src/scene/models/index.js';
import { makeProjection } from '../src/geo.js';

const sq = (cx, cy, w, d) => [[cx - w / 2, cy - d / 2], [cx + w / 2, cy - d / 2], [cx + w / 2, cy + d / 2], [cx - w / 2, cy + d / 2]];
const tinyScene = () => { const g = new THREE.Group(); g.add(new THREE.Mesh(new THREE.BoxGeometry(20, 10, 30), new THREE.MeshStandardMaterial())); return g; };
const prep = prepareGlb(tinyScene());

test('loadGlbModels: file lỗi bị bỏ khỏi Map, ghi cảnh báo, không ném lỗi', async () => {
  const warns = [];
  const fake = { loadAsync: async url => { if (/hong/.test(url)) throw new Error('404'); return { scene: tinyScene() }; } };
  const m = await loadGlbModels(['tot', 'hong'], { base: '/m/', loader: fake, onWarn: w => warns.push(w) });
  assert.deepEqual([...m.keys()], ['tot']);
  assert.equal(warns.length, 1);
  assert.match(warns[0], /hong/);
});

test('loadGlbModels: tải song song, mỗi file đúng một lần dù khai báo nhiều lần', async () => {
  const urls = [];
  const fake = { loadAsync: async url => { urls.push(url); return { scene: tinyScene() }; } };
  await loadGlbModels(['a', 'b', 'a'], { base: '/m/', loader: fake });
  assert.deepEqual(urls.sort(), ['/m/a.glb', '/m/b.glb']);
});

test('sabanLots: lô có glb đã tải thì mang glb (at đổi sang mét); chưa tải thì null', () => {
  const proj = makeProjection(20.98, 106.826);
  const feat = { properties: { kyhieu: 'T-1', phanloai: 'x' }, geometry: { type: 'Polygon', coordinates: [[[106.826, 20.98], [106.827, 20.98], [106.827, 20.981], [106.826, 20.981], [106.826, 20.98]]] } };
  const table = { 'T-1': { state: 'built', glb: { file: 'f', at: [106.8265, 20.9805], yaw: 30 } } };
  const ok = sabanLots({ features: [feat], table, toXY: (a, b) => proj.toXY(a, b), glbReady: new Set(['f']) });
  assert.equal(ok[0].glb.file, 'f');
  assert.equal(ok[0].glb.yaw, 30);
  const [x, y] = proj.toXY(106.8265, 20.9805);
  assert.ok(Math.abs(ok[0].glb.at[0] - x) < 1e-6 && Math.abs(ok[0].glb.at[1] - y) < 1e-6);
  const no = sabanLots({ features: [feat], table, toXY: (a, b) => proj.toXY(a, b), glbReady: new Set() });
  assert.equal(no[0].glb, null);
  const none = sabanLots({ features: [feat], table, toXY: (a, b) => proj.toXY(a, b) });
  assert.equal(none[0].glb, null, 'không truyền glbReady: không dùng GLB');
});

test('buildLot: lô có glb bỏ qua traced và mẫu, chỉ còn nền cỏ + viền đã xây', () => {
  const lot = { key: 'T-1', kind: 'tba110', state: 'built', ring: sq(0, 0, 200, 150), areaM2: 30000, params: { coverage: 0.7, height: 8 }, glb: { file: 'f' },
    traced: [{ type: 'building', ring: sq(0, 0, 40, 30), h: 10, name: 'Nhà vẽ tay' }] };
  const out = buildLot(lot, { seed: 1, specs: {} });
  assert.equal(out.buildings.length, 0, 'không dựng nhà bằng code');
  assert.ok(out.greens.some(g => g.kind === 'lawn'), 'còn nền cỏ lô');
  assert.ok(out.greens.some(g => g.kind === 'plaza'), 'còn viền đã xây');
});

test('buildLot: không glb thì vẫn dùng traced như cũ', () => {
  const lot = { key: 'T-1', kind: 'factory', state: 'built', ring: sq(0, 0, 200, 150), areaM2: 30000, params: { coverage: 0.7, height: 10 }, glb: null,
    traced: [{ type: 'building', ring: sq(0, 0, 40, 30), h: 10, name: 'Nhà vẽ tay' }] };
  assert.ok(buildLot(lot, { seed: 1, specs: {} }).buildings.some(b => b.name === 'Nhà vẽ tay'));
});

test('placeLotGlbs: đặt GLB vào mảnh lớn nhất của lô, mỗi lô một bản, đúng mã lô', () => {
  const big = sq(0, 0, 200, 150), small = sq(500, 0, 20, 20);
  const lots = [
    { key: 'A', part: 0, ring: small, areaM2: 400, glb: { file: 'f' } },
    { key: 'A', part: 1, ring: big, areaM2: 30000, glb: { file: 'f' } },
    { key: 'B', part: 0, ring: sq(900, 0, 100, 100), areaM2: 10000, glb: null },
  ];
  const out = placeLotGlbs(lots, new Map([['f', prep]]));
  assert.equal(out.length, 1);
  assert.equal(out[0].lot.key, 'A');
  assert.ok(Math.abs(out[0].group.position.x) < 100, 'đặt trong mảnh lớn, không phải mảnh nhỏ ở x=500');
  assert.equal(out[0].group.userData.lot, 'A');
  assert.ok(out[0].placement.scale <= 1);
});

test('placeLotGlbs: file không có trong Map thì bỏ qua', () => {
  const lots = [{ key: 'A', part: 0, ring: sq(0, 0, 200, 150), areaM2: 30000, glb: { file: 'khong-co' } }];
  assert.deepEqual(placeLotGlbs(lots, new Map()), []);
});
