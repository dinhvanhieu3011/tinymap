// buildRoads (src/scene/builders.js) — bộ dựng đường dùng chung cho trang OSM và sa bàn.
// Trường mới (Task 7): junction.ring(s), road.built === false, road.connector === true.
// Không có trường mới → y hệt mã cũ (ảnh chụp ghi trên mã trước thay đổi, HEAD 1a186b1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { buildRoads, autoBridges, PALETTE } from '../src/scene/builders.js';

const yJ = 0.05 + 12.5 * 0.0035;
const AREA = [[-500, -500], [500, -500], [500, 500], [-500, 500]];

const road = (id, kind, width, pts, nodes, extra = {}) => ({
  id, kind, width, pts, nodes, layer: 0, bridge: false, oneway: false, drivable: true, path: false, ...extra,
});

/** 3 đường quy hoạch gặp nhau ở J (cắt lùi 10 m) + 1 giao lộ không đầu đường nào (đĩa dự phòng). */
function fixtureJunction() {
  const roads = [
    road('r1', 'primary', 12, [[0, 0], [100, 0]], ['J', 'a'], { planned: true, trimStart: 10 }),
    road('r2', 'secondary', 10, [[0, 0], [0, 100]], ['J', 'b'], { planned: true, trimStart: 10 }),
    road('r3', 'tertiary', 10, [[-100, 0], [0, 0]], ['c', 'J'], { planned: true, trimEnd: 10 }),
  ];
  const junctions = [{ id: 'J', x: 0, y: 0, r: 10 }, { id: 'K', x: 200, y: 200, r: 8 }];
  return { roads, junctions };
}

/** Kiểu OSM: giao lộ 4 nhánh đường lớn (vạch qua đường + đèn), một chiều, lối đi, service, cầu, ray. */
function fixtureOsm() {
  const roads = [
    road('o1', 'primary', 14, [[0, 0], [150, 0]], ['n', 'e']),
    road('o2', 'primary', 14, [[-150, 0], [0, 0]], ['w', 'n']),
    road('o3', 'secondary', 10, [[0, 0], [0, 120]], ['n', 's']),
    road('o4', 'tertiary', 8, [[0, -120], [0, 0]], ['t', 'n']),
    road('o5', 'residential', 7, [[150, 0], [150, 80], [220, 120]], ['e', 'x', 'y'], { oneway: true }),
    road('o6', 'footway', 2, [[-50, 30], [-50, 90]], [null, null], { drivable: false, path: true }),
    road('o7', 'service', 6, [[-150, 0], [-150, -60]], ['w', 'z'], {}),
    road('o8', 'primary', 14, [[150, 0], [300, 0]], ['e', 'f'], { layer: 1, bridge: true }),
  ];
  const rails = [{ id: 'l1', kind: 'rail', width: 3, pts: [[-200, -200], [200, -200]], nodes: [null, null], layer: 0 }];
  return { roads, rails };
}

function hashGeo(g) {
  if (!g) return null;
  const h = createHash('sha1');
  for (const n of ['position', 'aRoad', 'color']) if (g.attributes[n]) h.update(Buffer.from(g.attributes[n].array.buffer));
  if (g.index) h.update(Buffer.from(new Uint32Array(g.index.array).buffer));
  return `${g.attributes.position.count}:${h.digest('hex').slice(0, 16)}`;
}
function snap(out) {
  return {
    surface: hashGeo(out.surface), glow: hashGeo(out.glow), traffic: hashGeo(out.traffic),
    sides: hashGeo(out.sides),
    piers: out.piers.length,
    network: out.network.map(r => r.id).join(','),
    trafficSpans: out.trafficSpans.map(s => `${s.road.id}:${s.start}-${s.end}`).join(','),
    signals: out.signals.map(s => `${s.x.toFixed(3)},${s.y.toFixed(3)},${s.yaw.toFixed(3)}`).join(';'),
    ys: createHash('sha1').update(JSON.stringify(out.network.map(r => [r.pts, r.ys]))).digest('hex').slice(0, 16),
  };
}

// Ghi trên mã cũ (trước Task 7) — không được đổi.
const SNAP_JUNCTION = {"surface":"95:b23bf0fc1b24e651","glow":"44:3daef3dcf49ba674","traffic":"24:28f86a852e8e287f","sides":null,"piers":0,"network":"r3,r2,r1","trafficSpans":"r3:0-8,r2:8-16,r1:16-24","signals":"-10.000,6.000,3.142;6.000,10.000,1.571;10.000,-7.000,0.000","ys":"edf25aea96564d84"};
const SNAP_OSM = {"surface":"330:49b63861c8c5ae5c","glow":"62:1bfe7f7965f6ed47","traffic":"118:0e07afea8828b0ab","sides":"342:c335324b05313852","piers":4,"network":"o7,o5,o4,o3,o1,o2,o8","trafficSpans":"o5:0-6,o4:6-14,o3:14-22,o1:22-30,o2:30-38,o8:38-118","signals":"8.200,-8.000,0.000;-8.200,8.000,3.142;6.000,8.200,1.571;-5.000,-8.200,-1.571","ys":"49c43e71111e57e5"};
const SURFACE_COUNT_JUNCTION_NO_RING = 95; // số đỉnh surface của fixtureJunction trên mã cũ

test('không trường mới: giao lộ 3 nhánh cắt lùi → y hệt mã cũ', () => {
  const { roads, junctions } = fixtureJunction();
  const s = snap(buildRoads(roads, [], AREA, junctions));
  if (!SNAP_JUNCTION) { console.log('SNAP_JUNCTION', JSON.stringify(s)); assert.fail('chưa ghi ảnh chụp'); }
  assert.deepEqual(s, SNAP_JUNCTION);
});

test('không trường mới: kiểu OSM (vạch qua đường, đèn, cầu, ray) → y hệt mã cũ', () => {
  const { roads, rails } = fixtureOsm();
  const s = snap(buildRoads(roads, rails, AREA, []));
  if (!SNAP_OSM) { console.log('SNAP_OSM', JSON.stringify(s)); assert.fail('chưa ghi ảnh chụp'); }
  assert.deepEqual(s, SNAP_OSM);
});

test('junction không ring, 3 đầu đường → số đỉnh surface bằng mã cũ', () => {
  const { roads, junctions } = fixtureJunction();
  const out = buildRoads(roads, [], AREA, junctions);
  assert.equal(out.surface.attributes.position.count, SURFACE_COUNT_JUNCTION_NO_RING);
});

// ---------- tiện ích đọc hình học ----------
/** Tam giác mặt giao lộ: cả 3 đỉnh có cờ 16 và nằm ở yJ. Trả [[x,y]×3] theo toạ độ cục bộ. */
function plateTris(g) {
  const p = g.attributes.position.array, f = g.attributes.aRoad.array, idx = g.index.array, out = [];
  const isPlate = i => (f[i * 4 + 3] & 16) && Math.abs(p[i * 3 + 1] - yJ) < 1e-4;
  for (let t = 0; t < idx.length; t += 3) {
    const v = [idx[t], idx[t + 1], idx[t + 2]];
    if (v.every(isPlate)) out.push(v.map(i => [p[i * 3], -p[i * 3 + 2]]));
  }
  return out;
}
const triArea = ([a, b, c]) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
function inTri(x, y, [a, b, c]) {
  const s = (p, q) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
  const d1 = s(a, b), d2 = s(b, c), d3 = s(c, a);
  return !((d1 < -1e-9 || d2 < -1e-9 || d3 < -1e-9) && (d1 > 1e-9 || d2 > 1e-9 || d3 > 1e-9));
}
function plateVerts(g) {
  const p = g.attributes.position.array, f = g.attributes.aRoad.array, out = [];
  for (let i = 0; i < p.length / 3; i++) if ((f[i * 4 + 3] & 16) && Math.abs(p[i * 3 + 1] - yJ) < 1e-4) out.push(i);
  return out;
}
const hexOf = (g, i) => '#' + new THREE.Color(g.attributes.color.getX(i), g.attributes.color.getY(i), g.attributes.color.getZ(i)).getHexString();
const sq20 = (cx, cy) => [[cx - 10, cy - 10], [cx + 10, cy - 10], [cx + 10, cy + 10], [cx - 10, cy + 10]];

// ---------- built === false ----------
test('built:false + đường thường → network/trafficSpans chỉ có đường thường; màu planned', () => {
  const roads = [
    road('u', 'primary', 12, [[0, 0], [100, 0]], ['a', 'b'], { built: false, drivable: true }),
    road('v', 'primary', 12, [[0, 50], [100, 50]], ['c', 'd']),
  ];
  const out = buildRoads(roads, [], AREA, []);
  assert.equal(out.network.length, 1);
  assert.equal(out.network[0].id, 'v');
  assert.deepEqual(out.trafficSpans.map(s => s.road.id), ['v']);
  assert.equal(PALETTE.road.planned, '#8d8f93');
  // đỉnh mặt đường của u (z ≈ 0) mang màu planned
  const p = out.surface.attributes.position.array;
  let nU = 0;
  for (let i = 0; i < p.length / 3; i++) if (Math.abs(p[i * 3 + 2]) < 7) { nU++; assert.equal(hexOf(out.surface, i), PALETTE.road.planned); }
  assert.ok(nU > 0);
  // quầng sáng / lớp giao thông chỉ từ v (z ≈ -50)
  for (const g of [out.glow, out.traffic]) {
    const q = g.attributes.position.array;
    for (let i = 0; i < q.length / 3; i++) assert.ok(Math.abs(q[i * 3 + 2] + 50) < 20, 'đỉnh quầng/giao thông lạc sang đường chưa xây');
  }
});

test('built:false có cắt lùi: không vạch qua đường (cờ 64), không quầng sáng; giao lộ toàn đường chưa xây → mặt màu planned, không quầng', () => {
  const { roads, junctions } = fixtureJunction();
  for (const r of roads) { r.built = false; r.drivable = false; }
  const out = buildRoads(roads, [], AREA, [junctions[0]]);
  const f = out.surface.attributes.aRoad.array;
  for (let i = 3; i < f.length; i += 4) assert.equal(f[i] & 64, 0, 'có vạch qua đường trên đường chưa xây');
  assert.equal(out.glow, null);
  assert.equal(out.traffic, null);
  assert.equal(out.network.length, 0);
  const pv = plateVerts(out.surface);
  assert.ok(pv.length > 0);
  for (const i of pv) assert.equal(hexOf(out.surface, i), PALETTE.road.planned);
});

test('giao lộ có ring, mọi nhánh chưa xây → mặt màu planned, không quầng', () => {
  const { roads, junctions } = fixtureJunction();
  for (const r of roads) { r.built = false; r.drivable = false; }
  const out = buildRoads(roads, [], AREA, [{ ...junctions[0], ring: sq20(0, 0), rings: [sq20(0, 0)] }]);
  const pv = plateVerts(out.surface);
  assert.ok(pv.length >= 4);
  for (const i of pv) assert.equal(hexOf(out.surface, i), PALETTE.road.planned);
  assert.equal(out.glow, null);
});

test('giao lộ có ring, nhánh đã xây → màu nhánh hạng cao nhất', () => {
  const { roads, junctions } = fixtureJunction();
  roads[1].built = false; // secondary chưa xây; primary (r1) vẫn hạng cao nhất
  const out = buildRoads(roads, [], AREA, [{ ...junctions[0], ring: sq20(0, 0) }]);
  const pv = plateVerts(out.surface);
  assert.ok(pv.length >= 4);
  for (const i of pv) assert.equal(hexOf(out.surface, i), PALETTE.road.primary);
});

// ---------- connector ----------
test('connector drivable:true → vào network (ys phẳng), không thêm đỉnh surface/glow/traffic', () => {
  const base = (() => { const fx = fixtureJunction(); return buildRoads(fx.roads, [], AREA, fx.junctions); })();
  const con = road('c1', 'primary', 12, [[10, 0], [0, 0]], ['r1:s', 'J'], { connector: true, planned: true });
  const fx = fixtureJunction();
  const out = buildRoads([...fx.roads, con], [], AREA, fx.junctions);
  const n = out.network.find(r => r.id === 'c1');
  assert.ok(n, 'connector phải có trong network');
  const y0 = 0.05 + 10 * 0.0035 + 0.02;
  assert.deepEqual(n.ys.map(v => +v.toFixed(6)), [+y0.toFixed(6), +y0.toFixed(6)]);
  assert.equal(out.surface.attributes.position.count, base.surface.attributes.position.count);
  assert.equal(out.glow.attributes.position.count, base.glow.attributes.position.count);
  assert.equal(out.traffic.attributes.position.count, base.traffic.attributes.position.count);
  assert.equal(out.trafficSpans.length, base.trafficSpans.length);
  assert.equal(out.signals.length, base.signals.length);
});

test('connector không drivable → không vào network, không vẽ gì', () => {
  const con = road('c2', 'footway', 2, [[0, 0], [5, 0]], ['x', 'y'], { connector: true, drivable: false, path: true });
  const out = buildRoads([con], [], AREA, []);
  assert.equal(out.network.length, 0);
  assert.equal(out.surface.attributes.position.count, 0);
});

// ---------- junction.ring(s) ----------
test('junction có ring vuông 20×20 → mặt phủ (5,5) tại yJ, diện tích ≈ 400, không đỉnh mặt nào cách tâm > 15 m', () => {
  const { roads, junctions } = fixtureJunction();
  const out = buildRoads(roads, [], AREA, [{ ...junctions[0], ring: sq20(0, 0) }]);
  const tris = plateTris(out.surface);
  assert.ok(tris.some(t => inTri(5, 5, t)), 'không tam giác nào phủ (5,5)');
  const A = tris.reduce((s, t) => s + triArea(t), 0);
  assert.ok(Math.abs(A - 400) < 1, `diện tích mặt giao lộ ${A}`);
  const p = out.surface.attributes.position.array;
  for (const i of plateVerts(out.surface)) assert.ok(Math.hypot(p[i * 3], p[i * 3 + 2]) <= 15, 'đỉnh mặt giao lộ quá xa tâm');
  // vẫn có quầng sáng giao lộ (đường đã xây)
  assert.ok(out.glow && out.glow.attributes.position.count > 0);
});

test('junction có 2 rings → tam giác hóa cả hai (diện tích ≈ 800), kể cả khi < 2 đầu đường', () => {
  const j = { id: 'Q', x: 0, y: 0, r: 10, ring: sq20(0, 0), rings: [sq20(0, 0), sq20(40, 0)] };
  const out = buildRoads([], [], AREA, [j]);
  const tris = plateTris(out.surface);
  const A = tris.reduce((s, t) => s + triArea(t), 0);
  assert.ok(Math.abs(A - 800) < 1, `diện tích ${A}`);
  assert.ok(tris.some(t => inTri(40, 5, t)));
  // không gọi disc: không đỉnh nào ngoài 2 hình vuông
  const p = out.surface.attributes.position.array;
  for (let i = 0; i < p.length / 3; i++) assert.ok(p[i * 3] >= -10 - 1e-6 && p[i * 3] <= 50 + 1e-6 && Math.abs(p[i * 3 + 2]) <= 10 + 1e-6);
});

test('ring lỗ khóa (cầu nối ra đảo 4×4, cạnh cầu trùng nhau) → không NaN, diện tích ≈ 384', () => {
  const ring = [[-10, -10], [10, -10], [10, 10], [-10, 10], [-10, 0], [-2, 0], [-2, 2], [2, 2], [2, -2], [-2, -2], [-2, 0], [-10, 0]];
  const out = buildRoads([], [], AREA, [{ id: 'H', x: 0, y: 0, r: 10, ring, rings: [ring] }]);
  for (const v of out.surface.attributes.position.array) assert.ok(Number.isFinite(v), 'có NaN');
  const tris = plateTris(out.surface);
  const A = tris.reduce((s, t) => s + triArea(t), 0);
  assert.ok(Math.abs(A - 384) < 1, `diện tích ${A}`);
  assert.ok(!tris.some(t => inTri(0.5, 0.5, t) && triArea(t) > 1e-6), 'đảo bị phủ');
});

test('ring suy biến (điểm trùng liên tiếp, < 3 điểm) → bỏ qua, không lỗi, không NaN', () => {
  const j = { id: 'D', x: 0, y: 0, r: 10, rings: [[[0, 0], [0, 0], [1, 0], [1, 0]], sq20(0, 0)] };
  const out = buildRoads([], [], AREA, [j]);
  for (const v of out.surface.attributes.position.array) assert.ok(Number.isFinite(v));
  const A = plateTris(out.surface).reduce((s, t) => s + triArea(t), 0);
  assert.ok(Math.abs(A - 400) < 1);
});

// ---------- autoBridges ----------
// (vòng sửa 1: connector không còn bị tách — test này giờ chỉ kiểm `built` qua `...r`)
test('autoBridges giữ built khi tách đường qua nước', () => {
  const r = road('w', 'primary', 12, [[-100, 0], [100, 0]], ['a', 'b'], { built: false });
  const water = [{ rings: [[[-20, -50], [20, -50], [20, 50], [-20, 50]]] }];
  const out = autoBridges([r], water, []);
  assert.ok(out.length >= 2, 'phải tách thành nhiều đoạn');
  assert.ok(out.some(p => p.bridge));
  for (const p of out) assert.equal(p.built, false);
});

test('autoBridges: connector qua nước giữ nguyên một đoạn, layer 0', () => {
  const r = road('cw', 'primary', 12, [[-100, 0], [100, 0]], ['a', 'b'], { connector: true, built: true });
  const water = [{ rings: [[[-20, -50], [20, -50], [20, 50], [-20, 50]]] }];
  const out = autoBridges([r], water, []);
  assert.equal(out.length, 1);
  assert.equal(out[0], r);
  assert.ok(!out[0].layer);
  assert.ok(!out[0].bridge);
});

// ---------- vòng sửa 1 ----------
test('connector tầng 1 chạm node đầu cầu thật → cao độ đầu cầu không đổi (vẫn có dốc)', () => {
  const mk = () => [
    road('B', 'primary', 12, [[0, 0], [150, 0]], ['N', 'M'], { layer: 1, bridge: true }),
    road('G', 'primary', 12, [[-100, 0], [0, 0]], ['g', 'N']),
  ];
  const base = buildRoads(mk(), [], AREA, []);
  const con = road('C', 'primary', 12, [[0, 0], [0, 20]], ['N', 'k'], { connector: true, layer: 1, bridge: true });
  const out = buildRoads([...mk(), con], [], AREA, []);
  const yB = o => o.network.find(r => r.id === 'B').ys;
  assert.equal(yB(out)[0], yB(base)[0]);
  assert.deepEqual(yB(out), yB(base));
  assert.ok(yB(base)[0] < 1, 'đầu cầu nối đất phải ở mặt đất');
});

test('đèn tín hiệu chỉ đếm nhánh đã xây: 1 đã xây + 2 chưa xây → không đèn; 3 đã xây → như cũ', () => {
  const a = fixtureJunction();
  a.roads[1].built = false; a.roads[2].built = false;
  assert.equal(buildRoads(a.roads, [], AREA, [a.junctions[0]]).signals.length, 0);
  const b = fixtureJunction();
  for (const r of b.roads) r.built = true;
  const sb = buildRoads(b.roads, [], AREA, [b.junctions[0]]).signals;
  assert.equal(sb.map(s => `${s.x.toFixed(3)},${s.y.toFixed(3)},${s.yaw.toFixed(3)}`).join(';'), SNAP_JUNCTION.signals);
  // nhánh ring cũng vậy
  const c = fixtureJunction();
  c.roads[1].built = false; c.roads[2].built = false;
  assert.equal(buildRoads(c.roads, [], AREA, [{ ...c.junctions[0], ring: sq20(0, 0) }]).signals.length, 0);
});

test('giao lộ không ring, nhánh lẫn đã xây/chưa xây → màu nhánh đã xây hạng cao nhất, có quầng', () => {
  const { roads, junctions } = fixtureJunction();
  roads[0].built = false; // primary chưa xây → màu theo secondary (r2)
  const out = buildRoads(roads, [], AREA, [junctions[0]]);
  const pv = plateVerts(out.surface);
  assert.ok(pv.length >= 4);
  for (const i of pv) assert.equal(hexOf(out.surface, i), PALETTE.road.secondary);
  // quầng đĩa giao lộ còn (không phải mọi nhánh chưa xây): có đỉnh quầng quanh tâm J
  const g = out.glow.attributes.position.array;
  let near0 = 0;
  for (let i = 0; i < g.length / 3; i++) if (Math.hypot(g[i * 3], g[i * 3 + 2]) <= 17 + 1e-6 && Math.abs(g[i * 3 + 1] - (yJ + 0.03)) < 1e-4) near0++;
  assert.equal(near0, 16);
});

test('cầu built:false → giữ hông + trụ, không network, không quầng, màu planned trên mặt', () => {
  const r = road('bb', 'primary', 12, [[0, 0], [150, 0]], [null, null], { layer: 1, bridge: true, built: false, drivable: false });
  const out = buildRoads([r], [], AREA, []);
  assert.ok(out.sides && out.sides.attributes.position.count > 0, 'thiếu hông cầu');
  assert.ok(out.piers.length > 0, 'thiếu trụ cầu');
  assert.equal(out.network.length, 0);
  assert.equal(out.glow, null);
  assert.equal(out.traffic, null);
  assert.equal(hexOf(out.surface, 0), PALETTE.road.planned);
});

// ---------- vòng sửa cuối (rà soát toàn nhánh) ----------
/** Ngã ba sa bàn: 3 lòng cắt lùi 10 m, đầu lòng mang mã riêng `<id>:0:a|b`, đoạn nối dẫn mã đó về ngã giao J (có rings). */
function fixtureSaban({ built = true } = {}) {
  const lane = (id, pts, a, b, trim) => road(id, 'primary', 12, pts, [a, b], { planned: true, built, drivable: built, netTrim: true, noBridge: true, ...trim });
  const roads = [
    lane('E', [[0, 0], [100, 0]], 'E:0:a', null, { trimStart: 10 }),
    lane('N', [[0, 0], [0, 100]], 'N:0:a', null, { trimStart: 10 }),
    lane('W', [[-100, 0], [0, 0]], null, 'W:0:b', { trimEnd: 10 }),
  ];
  for (const [id, p] of [['E:0:a', [10, 0]], ['N:0:a', [0, 10]], ['W:0:b', [-10, 0]]]) {
    roads.push(road(`${id}>J`, 'primary', 12, [p, [0, 0]], [id, 'J'], { connector: true, planned: true, built, drivable: built, junction: 'J' }));
  }
  const ring = [[-10, -6], [10, -6], [10, 10], [-10, 10]];
  return { roads, junctions: [{ id: 'J', x: 0, y: 0, r: 20, ring, rings: [ring] }] };
}

test('sa bàn: đầu lòng tới ngã giao qua mã đoạn nối → ghi đầu nhánh theo ngã giao: ≥ 3 nhánh đã xây có đèn, màu nhánh', () => {
  const { roads, junctions } = fixtureSaban();
  const out = buildRoads(roads, [], AREA, junctions);
  assert.equal(out.signals.length, 3, 'đèn ở 3 nhánh đã xây rộng ≥ 10 m');
  const pv = plateVerts(out.surface);
  assert.ok(pv.length >= 4);
  for (const i of pv) assert.equal(hexOf(out.surface, i), PALETTE.road.primary);
});

test('sa bàn: mọi nhánh chưa xây (qua mã đoạn nối) → mặt giao lộ màu planned, không quầng, không đèn', () => {
  const { roads, junctions } = fixtureSaban({ built: false });
  const out = buildRoads(roads, [], AREA, junctions);
  const pv = plateVerts(out.surface);
  assert.ok(pv.length >= 4);
  for (const i of pv) assert.equal(hexOf(out.surface, i), PALETTE.road.planned);
  assert.equal(out.glow, null);
  assert.equal(out.signals.length, 0);
});

test('sa bàn: vòng tách rời (j.hubs) — đầu nhánh gom về mã `J#1` vẫn tính cho ngã giao J', () => {
  const { roads, junctions } = fixtureSaban();
  roads.find(r => r.id === 'W:0:b>J').nodes[1] = 'J#1';
  roads.find(r => r.id === 'W:0:b>J').junction = 'J';
  const out = buildRoads(roads, [], AREA, [{ ...junctions[0], hubs: ['J#1'] }]);
  assert.equal(out.signals.length, 3);
});

test('sa bàn netTrim: mạng xe dùng lòng ĐÃ cắt lùi, đầu mang mã nút lòng (nối đầu đoạn nối)', () => {
  const { roads, junctions } = fixtureSaban();
  const out = buildRoads(roads, [], AREA, junctions);
  const e = out.network.find(r => r.id === 'E');
  assert.ok(Math.abs(e.pts[0][0] - 10) < 1e-9 && e.pts.at(-1)[0] === 100);
  assert.equal(e.nodes[0], 'E:0:a');
  assert.equal(e.nodes.length, e.pts.length);
  assert.equal(e.ys.length, e.pts.length);
  const w = out.network.find(r => r.id === 'W');
  assert.ok(Math.abs(w.pts.at(-1)[0] + 10) < 1e-9);
  assert.equal(w.nodes.at(-1), 'W:0:b');
  // đường không netTrim (trang OSM / quy hoạch cũ) giữ pts đầy đủ
  const fx = fixtureJunction();
  const o = buildRoads(fx.roads, [], AREA, fx.junctions);
  assert.equal(o.network.find(r => r.id === 'r1').pts[0][0], 0);
});

test('chưa xây: mặt đường mang cờ 1 (không vạch kẻ); đã xây / trang OSM (built thiếu) không có cờ 1 trên dải', () => {
  // dải thẳng không cắt lùi, không đĩa giữa: đỉnh ribbon (không phải đĩa đầu) có aRoad.y = ±hw
  const flagsOf = r => {
    const out = buildRoads([r], [], AREA, []), f = out.surface.attributes.aRoad.array, res = [];
    for (let i = 0; i < f.length; i += 4) if (Math.abs(Math.abs(f[i + 1]) - 6) < 1e-9 && f[i + 2] === 6) res.push(f[i + 3]);
    return res;
  };
  const un = flagsOf(road('u', 'primary', 12, [[0, 0], [100, 0]], [null, null], { built: false, drivable: false }));
  assert.ok(un.length >= 4 && un.every(f => (f & 1) === 1), `cờ ${un}`);
  const dx = flagsOf(road('b', 'primary', 12, [[0, 0], [100, 0]], [null, null], { built: true }));
  // 4 đỉnh dải không đĩa (đĩa đầu có cờ 1 như cũ)
  assert.ok(dx.slice(0, 4).every(f => (f & 1) === 0), `cờ ${dx}`);
  const osm = flagsOf(road('o', 'primary', 12, [[0, 0], [100, 0]], [null, null]));
  assert.deepEqual(osm, dx);
});

test('autoBridges: lòng sa bàn noBridge qua nước giữ một đoạn tầng 0; không cờ thì vẫn tách cầu (trang OSM)', () => {
  const water = [{ rings: [[[-20, -50], [20, -50], [20, 50], [-20, 50]]] }];
  const r = road('nb', 'primary', 12, [[-100, 0], [100, 0]], ['a', 'b'], { noBridge: true, planned: true });
  const out = autoBridges([r], water, []);
  assert.equal(out.length, 1);
  assert.equal(out[0], r);
  assert.ok(!out[0].layer && !out[0].bridge);
  const plain = autoBridges([road('pb', 'primary', 12, [[-100, 0], [100, 0]], ['a', 'b'])], water, []);
  assert.ok(plain.length >= 2 && plain.some(p => p.bridge && p.layer === 1));
});
