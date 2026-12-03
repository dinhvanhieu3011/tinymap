// Ngã giao: một đa giác mỗi nút bậc ≥ 3 theo ranh lô, cắt lùi lòng đường, đoạn nối xe qua nút (src/saban/roadnet-junction.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildJunctions, connectors } from '../src/saban/roadnet-junction.js';
import { offsetLine } from '../src/saban/roadnet-section.js';
import { pointInPolygon, ringArea } from '../src/geo.js';

const near = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≠ ${b} (±${eps})`);
const rect = (x0, y0, x1, y1) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
const nodeMap = list => new Map(list.map(([id, x, y]) => [id, { id, x, y }]));
const lanesOf = (edges, mk) => new Map(edges.map(e => [e.id, mk(e)]));

// sinh số giả ngẫu nhiên cố định (LCG) để test lặp lại được
function rng(seed = 12345) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
/** n điểm ngẫu nhiên trong vòng `ring` (lấy mẫu trong bbox, giữ điểm nằm trong). */
function samplesIn(ring, n, seed) {
  const rnd = rng(seed);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const out = [];
  for (let k = 0; out.length < n && k < n * 200; k++) {
    const x = x0 + rnd() * (x1 - x0), y = y0 + rnd() * (y1 - y0);
    if (pointInPolygon(x, y, [ring])) out.push([x, y]);
  }
  return out;
}
const inAny = (x, y, polys) => polys.some(p => pointInPolygon(x, y, p));

// ngã tư thẳng: 4 cạnh từ (0,0) ra ±x, ±y dài 200, logioi 30, một lòng rong 18; lô 4 ô vuông [20…200]² mỗi phần tư
function ngaTu() {
  const nodes = nodeMap([['n0', 0, 0], ['n1', 200, 0], ['n2', 0, 200], ['n3', -200, 0], ['n4', 0, -200]]);
  const edges = [
    { id: 'e0', tim: 0, a: 'n0', b: 'n1', pts: [[0, 0], [200, 0]], logioi: 30 },
    { id: 'e1', tim: 1, a: 'n0', b: 'n2', pts: [[0, 0], [0, 200]], logioi: 30 },
    { id: 'e2', tim: 2, a: 'n3', b: 'n0', pts: [[-200, 0], [0, 0]], logioi: 30 },
    { id: 'e3', tim: 3, a: 'n4', b: 'n0', pts: [[0, -200], [0, 0]], logioi: 30 },
  ];
  const lanes = lanesOf(edges, e => [{ edge: e.id, lech: 0, rong: 18, mep: true, support: 5 }]);
  const lots = [rect(20, 20, 200, 200), rect(-200, 20, -20, 200), rect(-200, -200, -20, -20), rect(20, -200, 200, -20)];
  return { nodes, edges, lanes, lots };
}

test('ngã tư thẳng → 1 junction, ring ngoài lô, diện tích ≥ 18×18, cắt lùi ∈ [9, 25]', () => {
  const { nodes, edges, lanes, lots } = ngaTu();
  const res = buildJunctions(nodes, edges, lanes, { lotPolys: lots, waterPolys: [] });
  assert.equal(res.junctions.length, 1);
  const j = res.junctions[0];
  assert.equal(j.id, 'n0');
  near(j.r, 25, 1e-9, 'r');
  assert.ok(j.ring.length >= 3);
  assert.ok(ringArea(j.ring) > 0, 'CCW');
  assert.ok(ringArea(j.ring) >= 18 * 18, `diện tích ${ringArea(j.ring)}`);
  const pts = samplesIn(j.ring, 200, 1);
  assert.equal(pts.length, 200);
  for (const [x, y] of pts) assert.ok(!inAny(x, y, lots), `điểm ${x},${y} trong lô`);
  for (const e of edges) {
    const c = res.cut.get(e.id);
    const v = e.a === 'n0' ? c.start : c.end;
    assert.ok(v >= 9 && v <= 25, `${e.id} cắt ${v}`);
    assert.equal(e.a === 'n0' ? c.end : c.start, 0, `${e.id} đầu kia`);
  }
  assert.equal(typeof res.stats.skipped, 'number');
});

test('ngã ba có kênh → ring không có điểm nào trong nước', () => {
  const nodes = nodeMap([['n0', 0, 0], ['n1', 200, 0], ['n2', -200, 0], ['n3', 0, 200]]);
  const edges = [
    { id: 'e0', tim: 0, a: 'n0', b: 'n1', pts: [[0, 0], [200, 0]], logioi: 30 },
    { id: 'e1', tim: 0, a: 'n2', b: 'n0', pts: [[-200, 0], [0, 0]], logioi: 30 },
    { id: 'e2', tim: 1, a: 'n0', b: 'n3', pts: [[0, 0], [0, 200]], logioi: 40 },
  ];
  const lanes = new Map([
    ['e0', [{ edge: 'e0', lech: 0, rong: 18, mep: true, support: 5 }]],
    ['e1', [{ edge: 'e1', lech: 0, rong: 18, mep: true, support: 5 }]],
    // nhánh +y: hai lòng hai bên kênh |x| ≤ 6
    ['e2', [{ edge: 'e2', lech: -11, rong: 10, mep: true, support: 5 }, { edge: 'e2', lech: 11, rong: 10, mep: true, support: 5 }]],
  ]);
  const water = [rect(-6, 12, 6, 200)];
  const lots = [rect(20, 20, 200, 200), rect(-200, 20, -20, 200), rect(-200, -200, 200, -20)];
  const res = buildJunctions(nodes, edges, lanes, { lotPolys: lots, waterPolys: water });
  assert.equal(res.junctions.length, 1);
  const j = res.junctions[0];
  assert.ok(pointInPolygon(0, 0, [j.ring]), 'chứa tâm');
  const pts = samplesIn(j.ring, 200, 2);
  assert.equal(pts.length, 200);
  for (const [x, y] of pts) {
    assert.ok(!inAny(x, y, water), `điểm ${x},${y} trong nước`);
    assert.ok(!inAny(x, y, lots), `điểm ${x},${y} trong lô`);
  }
});

test('bậc 2: hai cạnh nối tiếp → không junction, cắt 0', () => {
  const nodes = nodeMap([['n0', 0, 0], ['n1', 100, 0], ['n2', 200, 10]]);
  const edges = [
    { id: 'e0', tim: 0, a: 'n0', b: 'n1', pts: [[0, 0], [100, 0]], logioi: 30 },
    { id: 'e1', tim: 0, a: 'n1', b: 'n2', pts: [[100, 0], [200, 10]], logioi: 30 },
  ];
  const lanes = lanesOf(edges, e => [{ edge: e.id, lech: 0, rong: 18, mep: true, support: 5 }]);
  const res = buildJunctions(nodes, edges, lanes, { lotPolys: [], waterPolys: [] });
  assert.equal(res.junctions.length, 0);
  assert.deepEqual(res.cut.get('e0'), { start: 0, end: 0 });
  assert.deepEqual(res.cut.get('e1'), { start: 0, end: 0 });
});

test('đa giác trùng cạnh khít (hai lô chung cạnh qua tâm nút) → không ném, stats.skipped là số', () => {
  const { nodes, edges, lanes } = ngaTu();
  const lots = [rect(-40, -30, 0, 30), rect(0, -30, 40, 30)];
  let res;
  assert.doesNotThrow(() => { res = buildJunctions(nodes, edges, lanes, { lotPolys: lots, waterPolys: [] }); });
  assert.equal(typeof res.stats.skipped, 'number');
  for (const e of edges) assert.ok(res.cut.has(e.id));
  for (const j of res.junctions) {
    assert.ok(j.ring.length >= 3);
    for (const [x, y] of samplesIn(j.ring, 100, 3)) assert.ok(!inAny(x, y, lots), `điểm ${x},${y} trong lô`);
  }
  // lô chung cạnh, cạnh lô trùng khít đường cắt lùi (x, y = ±9) và trục nhánh
  const lots2 = [rect(9, 9, 200, 200), rect(0, -200, 9, -9), rect(-9, -200, 0, -9), rect(-200, 9, -9, 200)];
  let res2;
  assert.doesNotThrow(() => { res2 = buildJunctions(nodes, edges, lanes, { lotPolys: lots2, waterPolys: [] }); });
  assert.equal(typeof res2.stats.skipped, 'number');
  for (const j of res2.junctions) {
    assert.ok(j.ring.length >= 3);
    for (const [x, y] of samplesIn(j.ring, 100, 5)) assert.ok(!inAny(x, y, lots2), `điểm ${x},${y} trong lô`);
  }
});

test('connectors: ngã tư → 4 đoạn từ điểm cuối lòng đường tới tâm nút', () => {
  const { nodes, edges, lanes, lots } = ngaTu();
  const { junctions } = buildJunctions(nodes, edges, lanes, { lotPolys: lots, waterPolys: [] });
  const j = junctions[0];
  const cs = connectors(j, edges, lanes);
  assert.equal(cs.length, 4);
  for (const c of cs) {
    assert.equal(c.nodes.at(-1), j.id);
    assert.equal(c.connector, true);
    assert.equal(c.drivable, true);
    assert.equal(c.oneway, false);
    assert.equal(c.width, 18);
    near(c.pts.at(-1)[0], 0, 0.01); near(c.pts.at(-1)[1], 0, 0.01);
    const e = edges.find(x => x.id === c.laneRef.edge);
    const end = e.a === j.id ? 'a' : 'b';
    assert.equal(c.nodes[0], `${e.id}:${c.laneRef.laneIndex}:${end}`);
    const line = offsetLine(e.pts, lanes.get(e.id)[c.laneRef.laneIndex].lech);
    const p = end === 'a' ? line[0] : line.at(-1);
    near(c.pts[0][0], p[0], 0.01); near(c.pts[0][1], p[1], 0.01);
  }
});

test('connectors: lòng lệch tim → điểm đầu là đầu lòng đường phía nút, mã nút theo đầu a|b', () => {
  const nodes = nodeMap([['n0', 0, 0], ['n1', 200, 0], ['n2', -200, 0], ['n3', 0, 200]]);
  const edges = [
    { id: 'e0', tim: 0, a: 'n0', b: 'n1', pts: [[0, 0], [200, 0]], logioi: 42 },
    { id: 'e1', tim: 0, a: 'n2', b: 'n0', pts: [[-200, 0], [0, 0]], logioi: 42 },
    { id: 'e2', tim: 1, a: 'n0', b: 'n3', pts: [[0, 0], [0, 200]], logioi: 16 },
  ];
  const two = id => [{ edge: id, lech: -12.75, rong: 10.5 }, { edge: id, lech: 12.75, rong: 10.5 }];
  const lanes = new Map([['e0', two('e0')], ['e1', two('e1')], ['e2', [{ edge: 'e2', lech: 0, rong: 10 }]]]);
  const { junctions } = buildJunctions(nodes, edges, lanes, { lotPolys: [], waterPolys: [] });
  const cs = connectors(junctions[0], edges, lanes);
  assert.equal(cs.length, 5);
  const c = cs.find(x => x.nodes[0] === 'e1:1:b');
  assert.ok(c, cs.map(x => x.nodes[0]).join());
  near(c.pts[0][0], 0, 0.01); near(c.pts[0][1], 12.75, 0.01);
});

test('T thật: đường 36 m (hai lòng 10,5) gặp đường 10 m, lô cách mép lòng 3 m', () => {
  // trục chính dọc x: lòng ±12,75 rong 10,5 (mép ngoài ±18, dải giữa |y| < 7,5); nhánh +y: lòng giữa rong 10 (|x| ≤ 5)
  const nodes = nodeMap([['n0', 0, 0], ['n1', 300, 0], ['n2', -300, 0], ['n3', 0, 300]]);
  const edges = [
    { id: 'e0', tim: 0, a: 'n0', b: 'n1', pts: [[0, 0], [300, 0]], logioi: 42 },
    { id: 'e1', tim: 0, a: 'n2', b: 'n0', pts: [[-300, 0], [-150, 0], [0, 0]], logioi: 42 },
    { id: 'e2', tim: 1, a: 'n0', b: 'n3', pts: [[0, 0], [0, 300]], logioi: 16 },
  ];
  const two = id => [{ edge: id, lech: -12.75, rong: 10.5, mep: true, support: 9 }, { edge: id, lech: 12.75, rong: 10.5, mep: true, support: 9 }];
  const lanes = new Map([['e0', two('e0')], ['e1', two('e1')], ['e2', [{ edge: 'e2', lech: 0, rong: 10, mep: true, support: 9 }]]]);
  const lots = [rect(8, 21, 300, 300), rect(-300, 21, -8, 300), rect(-300, -300, 300, -21)];
  const res = buildJunctions(nodes, edges, lanes, { lotPolys: lots, waterPolys: [] });
  assert.equal(res.junctions.length, 1);
  const j = res.junctions[0];
  near(j.r, 31, 1e-9, 'r');
  assert.ok(pointInPolygon(0, 0, [j.ring]), 'chứa tâm nút');
  assert.ok(ringArea(j.ring) > 0, 'CCW');
  const pts = samplesIn(j.ring, 500, 4);
  assert.equal(pts.length, 500);
  for (const [x, y] of pts) assert.ok(!inAny(x, y, lots), `điểm ${x},${y} trong lô`);
  // nhánh phụ dừng ở mép ngoài lòng trục chính (12,75 + 5,25 = 18), không dừng giữa lòng
  const side = res.cut.get('e2').start;
  assert.ok(side >= 18, `cắt nhánh phụ ${side}`);
  assert.ok(side <= j.r, `cắt nhánh phụ ${side} ≤ r`);
  for (const id of ['e0', 'e1']) {
    const c = res.cut.get(id), v = id === 'e0' ? c.start : c.end;
    assert.ok(v >= 3 && v <= j.r, `${id} cắt ${v}`);
  }
  // mặt giao lộ phủ khe giữa đầu các lòng đường đã cắt lùi: điểm giữa mỗi đầu lòng (lùi 0,3 m vào nút) nằm trong ring
  const cE = res.cut.get('e0').start, cS = res.cut.get('e2').start;
  for (const [x, y] of [[cE - 0.3, 12.75], [cE - 0.3, -12.75], [-(res.cut.get('e1').end - 0.3), 12.75], [0, cS - 0.3], [4.9, cS - 0.3], [-4.9, cS - 0.3]])
    assert.ok(pointInPolygon(x, y, [j.ring]), `đầu lòng ${x},${y} ngoài ring`);
  // không chồng lòng đường sau cắt lùi: điểm ngay sau chỗ cắt (0,3 m ra ngoài) nằm ngoài ring
  for (const [x, y] of [[cE + 0.3, 12.75], [cE + 0.3, -16], [0, cS + 0.3], [4.5, cS + 0.3]])
    assert.ok(!pointInPolygon(x, y, [j.ring]), `lòng đường sau cắt ${x},${y} trong ring`);
});

test('lô nằm trọn trong nút (đảo) → lỗ nối vào vòng ngoài bằng cầu, một vòng duy nhất', () => {
  const { nodes, edges, lanes } = ngaTu();
  const isl = rect(2, 2, 5, 5);
  const { junctions } = buildJunctions(nodes, edges, lanes, { lotPolys: [isl], waterPolys: [] });
  const j = junctions[0];
  near(ringArea(j.ring), 18 * 18 - 9, 1e-6, 'diện tích');
  for (let x = -8.9; x < 9; x += 0.37) for (let y = -8.9; y < 9; y += 0.37)
    assert.notEqual(pointInPolygon(x, y, [j.ring]), pointInPolygon(x, y, isl), `${x},${y}`);
});

// ---------------------------------------------------------------- sửa vòng 1
const segD = (p, a, b) => {
  const vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy;
  const t = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L2)) : 0;
  return Math.hypot(p[0] - a[0] - vx * t, p[1] - a[1] - vy * t);
};
const ringD = (p, ring) => Math.min(...ring.map((a, i) => segD(p, a, ring[(i + 1) % ring.length])));
const coveredBy = (p, rings, tol = 0.05) => rings.some(r => pointInPolygon(p[0], p[1], [r]) || ringD(p, r) <= tol);

/** Điểm mặt cắt đầu lòng đường (chỗ cắt lùi) của mọi lòng mọi nhánh tại nút (nhánh thẳng, điểm đầu ở nút). */
function laneHeadPts(nodeId, edges, lanes, cut) {
  const out = [];
  for (const e of edges) for (const end of ['a', 'b']) {
    if (e[end] !== nodeId) continue;
    const pts = end === 'a' ? e.pts : e.pts.slice().reverse();
    const L = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]), d = [(pts[1][0] - pts[0][0]) / L, (pts[1][1] - pts[0][1]) / L], n = [-d[1], d[0]];
    const s = end === 'a' ? cut.get(e.id).start : cut.get(e.id).end;
    for (const l of lanes.get(e.id) || []) {
      const o = end === 'a' ? l.lech : -l.lech;
      for (const t of [-0.9, -0.5, 0, 0.5, 0.9]) {
        const w = o + t * l.rong / 2;
        out.push({ tag: `${e.id}:${end}:${l.lech}:${t}`, p: [pts[0][0] + d[0] * s + n[0] * w, pts[0][1] + d[1] * s + n[1] * w] });
      }
    }
  }
  return out;
}
function checkRings(j, { water = [], lots = [], heads = [] }, seed = 11) {
  assert.equal(j.ring, j.rings[0]);
  for (const r of j.rings) {
    assert.ok(r.length >= 3 && ringArea(r) > 0, 'CCW ≥ 3 điểm');
    const a = r[0], b = r[r.length - 1];
    assert.ok(a[0] !== b[0] || a[1] !== b[1], 'vòng mở');
  }
  j.rings.forEach((r, i) => {
    for (const [x, y] of samplesIn(r, 200, seed + i)) {
      assert.ok(!inAny(x, y, water), `vòng ${i}: ${x},${y} trong nước`);
      assert.ok(!inAny(x, y, lots), `vòng ${i}: ${x},${y} trong lô`);
      j.rings.forEach((q, k) => { if (k !== i) assert.ok(!pointInPolygon(x, y, [q]) || ringD([x, y], q) < 1e-6, `vòng ${i} chồng vòng ${k} tại ${x},${y}`); });
    }
  });
  for (const { tag, p } of heads) assert.ok(coveredBy(p, j.rings), `đầu lòng ${tag} (${p}) không giáp vòng nào`);
}

test('kênh 8 m chạy qua nút ngã tư → cả hai bên kênh đều có mặt giao lộ, đầu mọi lòng đường giáp một vòng', () => {
  const nodes = nodeMap([['n0', 0, 0], ['n1', 200, 0], ['n2', 0, 200], ['n3', -200, 0], ['n4', 0, -200]]);
  const edges = [
    { id: 'e0', tim: 0, a: 'n0', b: 'n1', pts: [[0, 0], [200, 0]], logioi: 30 },
    { id: 'e1', tim: 1, a: 'n0', b: 'n2', pts: [[0, 0], [0, 200]], logioi: 40 },
    { id: 'e2', tim: 0, a: 'n3', b: 'n0', pts: [[-200, 0], [0, 0]], logioi: 30 },
    { id: 'e3', tim: 1, a: 'n4', b: 'n0', pts: [[0, -200], [0, 0]], logioi: 40 },
  ];
  const two = id => [{ edge: id, lech: -11, rong: 10 }, { edge: id, lech: 11, rong: 10 }];
  const lanes = new Map([['e0', [{ edge: 'e0', lech: 0, rong: 18 }]], ['e2', [{ edge: 'e2', lech: 0, rong: 18 }]], ['e1', two('e1')], ['e3', two('e3')]]);
  const water = [rect(-4, -300, 4, 300)];
  const res = buildJunctions(nodes, edges, lanes, { lotPolys: [], waterPolys: water });
  assert.equal(res.junctions.length, 1);
  const j = res.junctions[0];
  assert.equal(j.rings.length, 2, `số vòng ${j.rings.length}`);
  assert.ok(j.rings.some(r => pointInPolygon(10, 0, [r])), 'bên Đông');
  assert.ok(j.rings.some(r => pointInPolygon(-10, 0, [r])), 'bên Tây');
  checkRings(j, { water, heads: laneHeadPts('n0', edges, lanes, res.cut) });
});

test('hào giữa trục chính (lòng ±32, nước |y| ≤ 26), nhánh Bắc và Nam → hai vòng, đầu nhánh phụ cắt 37 m giáp vòng', () => {
  const nodes = nodeMap([['n0', 0, 0], ['n1', 300, 0], ['n2', -300, 0], ['n3', 0, 300], ['n4', 0, -300]]);
  const edges = [
    { id: 'e0', tim: 0, a: 'n0', b: 'n1', pts: [[0, 0], [300, 0]], logioi: 103 },
    { id: 'e1', tim: 0, a: 'n2', b: 'n0', pts: [[-300, 0], [0, 0]], logioi: 103 },
    { id: 'e2', tim: 1, a: 'n0', b: 'n3', pts: [[0, 0], [0, 300]], logioi: 16 },
    { id: 'e3', tim: 2, a: 'n4', b: 'n0', pts: [[0, -300], [0, 0]], logioi: 16 },
  ];
  const two = id => [{ edge: id, lech: -32, rong: 10.5 }, { edge: id, lech: 32, rong: 10.5 }];
  const lanes = new Map([['e0', two('e0')], ['e1', two('e1')], ['e2', [{ edge: 'e2', lech: 0, rong: 10 }]], ['e3', [{ edge: 'e3', lech: 0, rong: 10 }]]]);
  const water = [rect(-400, -26, 400, 26)];
  const res = buildJunctions(nodes, edges, lanes, { lotPolys: [], waterPolys: water });
  assert.equal(res.junctions.length, 1);
  const j = res.junctions[0];
  assert.equal(j.rings.length, 2, `số vòng ${j.rings.length}`);
  assert.ok(j.rings.some(r => pointInPolygon(0, 32, [r])), 'phía Bắc');
  assert.ok(j.rings.some(r => pointInPolygon(0, -32, [r])), 'phía Nam');
  const sN = res.cut.get('e2').start, sS = res.cut.get('e3').end;
  assert.ok(sN >= 37 && sS >= 37, `cắt nhánh phụ ${sN} ${sS}`);
  checkRings(j, { water, heads: laneHeadPts('n0', edges, lanes, res.cut) });
});

test('ngã ba không lô → mặt giao lộ chỉ phủ đầu lòng đường, không phình nửa đĩa bên kia trục', () => {
  const nodes = nodeMap([['n0', 0, 0], ['n1', 300, 0], ['n2', -300, 0], ['n3', 0, 300]]);
  const edges = [
    { id: 'e0', tim: 0, a: 'n0', b: 'n1', pts: [[0, 0], [300, 0]], logioi: 42 },
    { id: 'e1', tim: 0, a: 'n2', b: 'n0', pts: [[-300, 0], [-150, 0], [0, 0]], logioi: 42 },
    { id: 'e2', tim: 1, a: 'n0', b: 'n3', pts: [[0, 0], [0, 300]], logioi: 16 },
  ];
  const two = id => [{ edge: id, lech: -12.75, rong: 10.5 }, { edge: id, lech: 12.75, rong: 10.5 }];
  const lanes = new Map([['e0', two('e0')], ['e1', two('e1')], ['e2', [{ edge: 'e2', lech: 0, rong: 10 }]]]);
  const res = buildJunctions(nodes, edges, lanes, { lotPolys: [], waterPolys: [] });
  const j = res.junctions[0];
  assert.equal(j.rings.length, 1);
  const cE = res.cut.get('e0').start, cW = res.cut.get('e1').end, cS = res.cut.get('e2').start;
  // không điểm nào xa hơn lề nới (≤ 0,85 m) ngoài mép ngoài lòng trục (y = −18) hay ngoài các mặt cắt
  for (const [x, y] of j.ring) {
    assert.ok(y >= -18 - 0.85, `đỉnh ${x},${y} quá mép Nam trục`);
    assert.ok(y <= cS + 1e-6 && x <= cE + 1e-6 && x >= -cW - 1e-6, `đỉnh ${x},${y} ngoài mặt cắt`);
  }
  // diện tích ≈ hợp dải lòng đường gần nút: hình chữ nhật (cW + cE) × 36 (trục) + phần nhánh phụ 18…cS, cộng lề
  const core = (cW + cE) * 36 + Math.max(0, cS - 18) * 10;
  const A = ringArea(j.ring);
  assert.ok(A >= core - 1 && A <= core + 0.85 * 2 * (cW + cE + 36) + 1, `diện tích ${A} so với ${core}`);
  assert.ok(A < 601.7 * 0.8, `diện tích ${A}`);
  checkRings(j, { heads: laneHeadPts('n0', edges, lanes, res.cut) });
});

test('cạnh 0 lòng (hào, logioi 103) gắn vào nút không làm phình r', () => {
  const { nodes, edges, lanes, lots } = ngaTu();
  nodes.set('n5', { id: 'n5', x: 150, y: 150 });
  const moat = { id: 'eh', tim: 9, a: 'n0', b: 'n5', pts: [[0, 0], [150, 150]], logioi: 103 };
  const lanes2 = new Map(lanes); lanes2.set('eh', []);
  const res = buildJunctions(nodes, [...edges, moat], lanes2, { lotPolys: lots, waterPolys: [] });
  assert.equal(res.junctions.length, 1);
  near(res.junctions[0].r, 25, 1e-9, 'r');
  assert.deepEqual(res.cut.get('eh'), { start: 0, end: 0 });
  for (const e of edges) { const c = res.cut.get(e.id); near(e.a === 'n0' ? c.start : c.end, 9, 0.01, e.id); }
});

test('cạnh dài 0 tại nút không tính bậc, không cắt mặt giao lộ, không đoạn nối', () => {
  const { nodes, edges, lanes, lots } = ngaTu();
  nodes.set('n5', { id: 'n5', x: 0, y: 0 });
  const z = { id: 'ez', tim: 9, a: 'n0', b: 'n5', pts: [[0, 0], [0, 0]], logioi: 200 };
  const lanes2 = new Map(lanes); lanes2.set('ez', [{ edge: 'ez', lech: 0, rong: 18 }]);
  const base = buildJunctions(nodes, edges, lanes, { lotPolys: lots, waterPolys: [] });
  let res;
  assert.doesNotThrow(() => { res = buildJunctions(nodes, [...edges, z], lanes2, { lotPolys: lots, waterPolys: [] }); });
  assert.equal(res.junctions.length, 1);
  near(res.junctions[0].r, base.junctions[0].r, 1e-9, 'r');
  near(ringArea(res.junctions[0].ring), ringArea(base.junctions[0].ring), 1e-6, 'diện tích');
  assert.deepEqual(res.cut.get('ez'), { start: 0, end: 0 });
  assert.ok(!connectors(res.junctions[0], [...edges, z], lanes2).some(c => c.laneRef.edge === 'ez'));
  // nút bậc 2 + cạnh dài 0 → vẫn không có mặt giao lộ
  const two = buildJunctions(nodes, [edges[0], edges[1], z], lanes2, { lotPolys: [], waterPolys: [] });
  assert.equal(two.junctions.length, 0);
});

test('cạnh vòng (a === b) tính hai lần; connectors có cả L:0:a và L:0:b', () => {
  const nodes = nodeMap([['n0', 0, 0], ['n1', 200, 0], ['n2', 0, 200]]);
  const edges = [
    { id: 'e0', tim: 0, a: 'n0', b: 'n1', pts: [[0, 0], [200, 0]], logioi: 20 },
    { id: 'e1', tim: 1, a: 'n0', b: 'n2', pts: [[0, 0], [0, 200]], logioi: 20 },
    { id: 'L', tim: 2, a: 'n0', b: 'n0', pts: [[0, 0], [-100, 0], [-100, -100], [0, -100], [0, 0]], logioi: 20 },
  ];
  const lanes = lanesOf(edges, e => [{ edge: e.id, lech: 0, rong: 8 }]);
  let res;
  assert.doesNotThrow(() => { res = buildJunctions(nodes, edges, lanes, { lotPolys: [], waterPolys: [] }); });
  assert.equal(res.junctions.length, 1);
  const c = res.cut.get('L');
  assert.ok(c.start > 0 && c.end > 0, JSON.stringify(c));
  const ids = connectors(res.junctions[0], edges, lanes).map(x => x.nodes[0]);
  assert.ok(ids.includes('L:0:a') && ids.includes('L:0:b'), ids.join());
});

test('stats.saturated đếm nhánh cắt lùi chạm r; connectors lọc lòng rong ≤ 0 như buildJunctions (giữ chỉ số gốc)', () => {
  const { nodes, edges, lanes, lots } = ngaTu();
  const res = buildJunctions(nodes, edges, lanes, { lotPolys: lots, waterPolys: [] });
  assert.equal(res.stats.saturated, 0);
  // hai tim song song sát nhau cùng vào nút → cắt lùi chạm r
  const nodesP = nodeMap([['n0', 0, 0], ['n1', 200, 0], ['n2', 200, 3], ['n3', -200, 0]]);
  const edgesP = [
    { id: 'p0', tim: 0, a: 'n0', b: 'n1', pts: [[0, 0], [200, 0]], logioi: 20 },
    { id: 'p1', tim: 1, a: 'n0', b: 'n2', pts: [[0, 0], [200, 3]], logioi: 20 },
    { id: 'p2', tim: 2, a: 'n3', b: 'n0', pts: [[-200, 0], [0, 0]], logioi: 20 },
  ];
  const rP = buildJunctions(nodesP, edgesP, lanesOf(edgesP, e => [{ edge: e.id, lech: 0, rong: 10 }]), {});
  assert.equal(rP.stats.saturated, 2);
  // lòng rong 0 ở chỉ số 0 → không có đoạn nối; lòng chỉ số 1 giữ laneIndex 1
  const lanes2 = new Map(lanes);
  lanes2.set('e0', [{ edge: 'e0', lech: 0, rong: 0 }, { edge: 'e0', lech: 0, rong: 18 }]);
  const r2 = buildJunctions(nodes, edges, lanes2, { lotPolys: lots, waterPolys: [] });
  const cs = connectors(r2.junctions[0], edges, lanes2).filter(c => c.laneRef.edge === 'e0');
  assert.equal(cs.length, 1);
  assert.equal(cs[0].nodes[0], 'e0:1:a');
});

test('cạnh 0 lòng (hào) không tính bậc; cut có mục cho mọi cạnh', () => {
  const nodes = nodeMap([['n0', 0, 0], ['n1', 200, 0], ['n2', -200, 0], ['n3', 0, 200]]);
  const edges = [
    { id: 'e0', tim: 0, a: 'n0', b: 'n1', pts: [[0, 0], [200, 0]], logioi: 30 },
    { id: 'e1', tim: 0, a: 'n2', b: 'n0', pts: [[-200, 0], [0, 0]], logioi: 30 },
    { id: 'e2', tim: 1, a: 'n0', b: 'n3', pts: [[0, 0], [0, 200]], logioi: 103 },
  ];
  const lanes = new Map([['e0', [{ edge: 'e0', lech: 0, rong: 18 }]], ['e1', [{ edge: 'e1', lech: 0, rong: 18 }]], ['e2', []]]);
  const res = buildJunctions(nodes, edges, lanes, { lotPolys: [], waterPolys: [] });
  assert.equal(res.junctions.length, 0);
  for (const e of edges) assert.deepEqual(res.cut.get(e.id), { start: 0, end: 0 });
});

test('cạnh ngắn giữa hai ngã giao → tổng cắt lùi hai đầu không vượt chiều dài cạnh', () => {
  // hai ngã ba cách nhau 20 m, đường to (cắt lùi tự nhiên > 10 m mỗi đầu)
  const nodes = nodeMap([['n0', 0, 0], ['n1', 20, 0], ['n2', 0, 200], ['n3', 0, -200], ['n4', 20, 200], ['n5', 20, -200]]);
  const edges = [
    { id: 'e0', tim: 0, a: 'n0', b: 'n1', pts: [[0, 0], [20, 0]], logioi: 40 },
    { id: 'e1', tim: 1, a: 'n0', b: 'n2', pts: [[0, 0], [0, 200]], logioi: 40 },
    { id: 'e2', tim: 1, a: 'n3', b: 'n0', pts: [[0, -200], [0, 0]], logioi: 40 },
    { id: 'e3', tim: 2, a: 'n1', b: 'n4', pts: [[20, 0], [20, 200]], logioi: 40 },
    { id: 'e4', tim: 2, a: 'n5', b: 'n1', pts: [[20, -200], [20, 0]], logioi: 40 },
  ];
  const lanes = lanesOf(edges, e => [{ edge: e.id, lech: 0, rong: 24 }]);
  const res = buildJunctions(nodes, edges, lanes, { lotPolys: [], waterPolys: [] });
  assert.equal(res.junctions.length, 2);
  const c = res.cut.get('e0');
  assert.ok(c.start > 0 && c.end > 0);
  assert.ok(c.start + c.end <= 20 + 1e-9, `${c.start} + ${c.end}`);
});

// ---------------------------------------------------------------- vòng sửa cuối (rà soát toàn nhánh)
test('bậc 2 đổi số lòng (2 lòng → 1 lòng) → mặt giao lộ; bậc 2 cùng số lòng → không', () => {
  const nodes = nodeMap([['n0', 0, 0], ['n1', -200, 0], ['n2', 200, 0]]);
  const edges = [
    { id: 'e0', tim: 0, a: 'n1', b: 'n0', pts: [[-200, 0], [0, 0]], logioi: 30 },
    { id: 'e1', tim: 1, a: 'n0', b: 'n2', pts: [[0, 0], [200, 0]], logioi: 16 },
  ];
  const lanes = new Map([['e0', [{ edge: 'e0', lech: -9, rong: 8 }, { edge: 'e0', lech: 9, rong: 8 }]], ['e1', [{ edge: 'e1', lech: 0, rong: 10 }]]]);
  // dải giữa đường đôi là lô nhọn chạm nút — mặt giao lộ bậc 2 không né lô (không vỡ đôi)
  const res = buildJunctions(nodes, edges, lanes, { lotPolys: [rect(-200, -5, -1, 5)], waterPolys: [] });
  assert.equal(res.junctions.length, 1);
  const j = res.junctions[0];
  assert.equal(j.rings.length, 1);
  assert.ok(res.cut.get('e0').end >= 3 && res.cut.get('e1').start >= 3);
  const cs = connectors(j, edges, lanes, res.cut);
  assert.equal(cs.length, 3);
  for (const c of cs) {
    assert.equal(c.nodes.at(-1), 'n0');
    for (const p of c.pts) assert.ok(coveredBy(p, j.rings, 0.05), `đỉnh ${p} ngoài mặt giao lộ`);
  }
  const same = new Map([['e0', [{ edge: 'e0', lech: 0, rong: 8 }]], ['e1', [{ edge: 'e1', lech: 0, rong: 10 }]]]);
  assert.equal(buildJunctions(nodes, edges, same, {}).junctions.length, 0);
});

test('connectors có cut: bắt đầu ở chỗ cắt lùi của lòng, đi trong mặt giao lộ; mã nút đầu/cuối, giữa null', () => {
  const { nodes, edges, lanes, lots } = ngaTu();
  const res = buildJunctions(nodes, edges, lanes, { lotPolys: lots, waterPolys: [] });
  const j = res.junctions[0];
  for (const c of connectors(j, edges, lanes, res.cut)) {
    const e = edges.find(x => x.id === c.laneRef.edge), end = e.a === j.id ? 'a' : 'b';
    const s = end === 'a' ? res.cut.get(e.id).start : res.cut.get(e.id).end;
    const P = end === 'a' ? e.pts[0] : e.pts.at(-1), Q = end === 'a' ? e.pts[1] : e.pts.at(-2);
    const L = Math.hypot(Q[0] - P[0], Q[1] - P[1]);
    near(c.pts[0][0], P[0] + (Q[0] - P[0]) / L * s, 0.01); near(c.pts[0][1], P[1] + (Q[1] - P[1]) / L * s, 0.01);
    assert.equal(c.nodes.length, c.pts.length);
    assert.equal(c.nodes[0], `${e.id}:${c.laneRef.laneIndex}:${end}`);
    assert.equal(c.nodes.at(-1), j.id);
    for (const p of c.pts) assert.ok(coveredBy(p, j.rings, 0.05));
  }
});

test('connectors: hào chia đôi mặt giao lộ (không nhánh nào đắp) → vòng không chứa tâm gom về `id#k`, không vượt nước', () => {
  const nodes = nodeMap([['n0', 0, 0], ['n1', 300, 0], ['n2', -300, 0], ['n3', 0, 300], ['n4', 0, -300]]);
  const edges = [
    { id: 'e0', tim: 0, a: 'n0', b: 'n1', pts: [[0, 0], [300, 0]], logioi: 103 },
    { id: 'e1', tim: 0, a: 'n2', b: 'n0', pts: [[-300, 0], [0, 0]], logioi: 103 },
    { id: 'e2', tim: 1, a: 'n0', b: 'n3', pts: [[0, 0], [0, 300]], logioi: 16 },
    { id: 'e3', tim: 2, a: 'n4', b: 'n0', pts: [[0, -300], [0, 0]], logioi: 16 },
  ];
  const two = id => [{ edge: id, lech: -32, rong: 10.5 }, { edge: id, lech: 32, rong: 10.5 }];
  const lanes = new Map([['e0', two('e0')], ['e1', two('e1')], ['e2', [{ edge: 'e2', lech: 0, rong: 10 }]], ['e3', [{ edge: 'e3', lech: 0, rong: 10 }]]]);
  const water = [rect(-400, -26, 400, 26)];
  const res = buildJunctions(nodes, edges, lanes, { lotPolys: [], waterPolys: water });
  const j = res.junctions[0];
  assert.equal(j.rings.length, 2);
  const cs = connectors(j, edges, lanes, res.cut);
  const hubs = new Set(cs.map(c => c.nodes.at(-1)));
  assert.equal(hubs.size, 2, [...hubs].join());
  assert.ok(hubs.has('n0'));
  // tâm nút nằm trong hào → điểm gom là điểm mép vòng gần tâm (trên bờ hào, |y| = 26); không điểm nào lọt hẳn vào hào
  const wet = p => Math.abs(p[1]) < 26 - 1e-6 && Math.abs(p[0]) < 400;
  for (const c of cs) {
    for (let i = 1; i < c.pts.length; i++) for (let k = 0; k <= 10; k++) {
      const t = k / 10, m = [c.pts[i - 1][0] + (c.pts[i][0] - c.pts[i - 1][0]) * t, c.pts[i - 1][1] + (c.pts[i][1] - c.pts[i - 1][1]) * t];
      assert.ok(!wet(m), `${c.nodes[0]} vượt hào tại ${m}`);
    }
  }
});
