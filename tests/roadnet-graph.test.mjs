// Mạng tim đường sạch (src/saban/roadnet-graph.js): gộp tim song song, gộp nút, nối đầu hở. Tim dựng tay, mét cục bộ.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanNetwork } from '../src/saban/roadnet-graph.js';

const deg = net => {
  const d = new Map();
  for (const e of net.edges) for (const k of [e.a, e.b]) d.set(k, (d.get(k) || 0) + 1);
  return d;
};
const hubs = net => [...deg(net)].filter(([, v]) => v >= 3).map(([k]) => net.nodes.get(k));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test('chồng ở khúc cua: tim song song cách 3 m gộp làm một, nút bậc ≥ 3 cách nhau ≥ 12 m', () => {
  const net = cleanNetwork([
    { tim: 0, pts: [[0, 0], [100, 0], [100, 100]], logioi: 20 },
    { tim: 1, pts: [[60, 3], [97, 3], [97, 100]], logioi: 20 },
  ]);
  assert.equal(net.stats.merged, 1);
  // không còn hai cạnh song song < 8 m: mọi cạnh đều thuộc tim 0
  assert.ok(net.edges.every(e => e.tim === 0));
  const h = hubs(net);
  for (let i = 0; i < h.length; i++) for (let j = i + 1; j < h.length; j++) assert.ok(dist(h[i], h[j]) >= 12);
});

test('chồng ở khúc cua: phần tim ngắn nhô ra ngoài vùng trùng được giữ làm tim riêng', () => {
  const net = cleanNetwork([
    { tim: 0, pts: [[0, 0], [200, 0]], logioi: 20 },
    { tim: 1, pts: [[30, 60], [30, 3], [130, 3]], logioi: 20 }, // đoạn (30,60→30,3) nhô ra xa trục; đoạn song song 3 m dài 100 m
  ]);
  assert.equal(net.stats.merged, 1);
  assert.ok(net.edges.some(e => e.tim === 1), 'phần không trùng còn lại');
  // tim 1 còn lại nối vào tim 0 (không bỏ lơ lửng)
  const d = deg(net);
  assert.ok([...d.values()].some(v => v >= 3));
});

test('ba nút sát nhau: 3 tim nhánh cắt trục ở x = 0, 8, 16 → đúng một nút bậc ≥ 3 trong [0, 16]', () => {
  const net = cleanNetwork([
    { tim: 0, pts: [[-100, 0], [116, 0]], logioi: 20 },
    { tim: 1, pts: [[0, -100], [0, 100]], logioi: 20 },
    { tim: 2, pts: [[8, -100], [8, 100]], logioi: 20 },
    { tim: 3, pts: [[16, -100], [16, 100]], logioi: 20 },
  ], { mergeDist: 4 }); // nhánh cách nhau 8 m — chỉ kiểm gộp nút, không để gộp tim song song nuốt nhánh
  const h = hubs(net);
  assert.equal(h.length, 1);
  assert.ok(h[0].x >= 0 && h[0].x <= 16, `x = ${h[0].x}`);
  assert.ok(Math.abs(h[0].y) < 1e-6);
});

test('đầu hở cùng hướng 40 m: nối vào trục, có nút bậc 3 tại ~[150, 0]', () => {
  const net = cleanNetwork([
    { tim: 0, pts: [[0, 0], [300, 0]], logioi: 20 },
    { tim: 1, pts: [[150, 40], [150, 200]], logioi: 20 },
  ]);
  assert.equal(net.stats.gapsClosed, 1);
  const h = hubs(net);
  assert.equal(h.length, 1);
  assert.ok(Math.hypot(h[0].x - 150, h[0].y) < 1e-6);
});

test('đầu hở vuông góc 40 m: hướng không chĩa về trục → không nối', () => {
  const net = cleanNetwork([
    { tim: 0, pts: [[0, 0], [300, 0]], logioi: 20 },
    { tim: 1, pts: [[190, 40], [340, 40]], logioi: 20 },
  ]);
  assert.equal(net.stats.gapsClosed, 0);
  assert.equal(hubs(net).length, 0);
});

test('đầu hở sát mép vùng dựng: đầu nhánh ở y = 305 trong vùng [-10…310] → không nối dù có tim cách 50 m', () => {
  const lines = [
    { tim: 0, pts: [[150, 100], [150, 305]], logioi: 20 },
    { tim: 1, pts: [[100, 355], [200, 355]], logioi: 20 },
  ];
  const areaRing = [[-10, -10], [310, -10], [310, 310], [-10, 310]];
  assert.equal(cleanNetwork(lines, { areaRing }).stats.gapsClosed, 0);
  // đối chứng: bỏ areaRing thì nối
  assert.equal(cleanNetwork(lines).stats.gapsClosed, 1);
});

test('logioi giữ theo tim; tim bị gộp để lại max(logioi) trên tim còn giữ', () => {
  const keep = cleanNetwork([
    { tim: 0, pts: [[0, 0], [200, 0]], logioi: 20 },
    { tim: 1, pts: [[0, 200], [200, 200]], logioi: 44 },
  ]);
  assert.deepEqual(keep.edges.map(e => [e.tim, e.logioi]).sort(), [[0, 20], [1, 44]]);

  const merged = cleanNetwork([
    { tim: 0, pts: [[0, 0], [100, 0], [100, 100]], logioi: 20 },
    { tim: 1, pts: [[60, 3], [97, 3], [97, 100]], logioi: 44 },
  ]);
  assert.equal(merged.stats.merged, 1);
  assert.ok(merged.edges.length >= 1 && merged.edges.every(e => e.tim === 0 && e.logioi === 44));
});

test('quy ước: id n0../e0.., pts đầu/cuối trùng toạ độ nút, logioi thiếu → null', () => {
  const net = cleanNetwork([
    { tim: 5, pts: [[0, 0], [300, 0]], logioi: null },
    { tim: 6, pts: [[150, -100], [150, 100]] },
  ]);
  assert.ok(net.nodes.has('n0'));
  assert.deepEqual(net.edges.map(e => e.id), net.edges.map((_, i) => 'e' + i));
  for (const e of net.edges) {
    const a = net.nodes.get(e.a), b = net.nodes.get(e.b);
    assert.deepEqual(e.pts[0], [a.x, a.y]);
    assert.deepEqual(e.pts.at(-1), [b.x, b.y]);
    assert.equal(e.logioi, null);
  }
  assert.equal(hubs(net).length, 1);
});

test('nối đầu hở không tạo nút giao sát nút sẵn có: chiếu cách nút bậc ≥ 3 dưới ngưỡng → bám vào nút đó', () => {
  const net = cleanNetwork([
    { tim: 0, pts: [[-200, 0], [200, 0]], logioi: 20 },
    { tim: 1, pts: [[0, -200], [0, 200]], logioi: 20 },
    { tim: 2, pts: [[10, -100], [10, -25]], logioi: 20 }, // đầu hở hướng lên, điểm chiếu (10,0) cách nút (0,0) 10 m
  ]);
  assert.equal(net.stats.gapsClosed, 1);
  const h = hubs(net);
  for (let i = 0; i < h.length; i++) for (let j = i + 1; j < h.length; j++) assert.ok(dist(h[i], h[j]) >= 12, 'hai nút bậc ≥ 3 cách < 12 m');
  assert.equal(h.length, 1);
  assert.ok(Math.hypot(h[0].x, h[0].y) < 1e-6);
  assert.equal(deg(net).get([...net.nodes.values()].find(n => n.x === 0 && n.y === 0).id), 5);
});

test('vòng kín không biến mất: hình vuông 100 m giữ lại cạnh a === b phủ đủ chu vi', () => {
  const net = cleanNetwork([{ tim: 0, pts: [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]], logioi: 20 }]);
  assert.ok(net.edges.length >= 1);
  const total = net.edges.reduce((s, e) => s + e.pts.reduce((l, p, i) => l + (i ? Math.hypot(p[0] - e.pts[i - 1][0], p[1] - e.pts[i - 1][1]) : 0), 0), 0);
  assert.ok(Math.abs(total - 400) < 1e-6, `tổng dài ${total}`);
});

test('gộp nút không quá nodeMax (25 m): ba tim song song cắt trục 103 m cách nhau 45 m → ba ngã giao, cạnh không bị kéo lệch', () => {
  // trục lộ giới 103 (ngưỡng cũ 0,6 × 103 = 62 m nuốt cả ba nút và kéo đầu cạnh dài tới 45 m khỏi tim thô — Sông Khoai tim 1/2/3/6)
  const lines = [
    { tim: 0, pts: [[-400, 0], [400, 0]], logioi: 103 },
    { tim: 1, pts: [[-45, -500], [-45, 500]], logioi: 60 },
    { tim: 2, pts: [[0, -500], [0, 500]], logioi: null },
    { tim: 3, pts: [[45, -500], [45, 500]], logioi: 7 },
  ];
  const net = cleanNetwork(lines);
  const h = hubs(net);
  assert.equal(h.length, 3, JSON.stringify(h));
  for (const x of [-45, 0, 45]) assert.ok(h.some(n => Math.abs(n.x - x) < 1e-6 && Math.abs(n.y) < 1e-6), `nút tại x=${x}`);
  // mọi điểm cạnh nằm trên tim thô của nó
  for (const e of net.edges) {
    const raw = lines[e.tim].pts;
    for (const p of e.pts) {
      const d = Math.abs(raw[0][0] === raw[1][0] ? p[0] - raw[0][0] : p[1] - raw[0][1]);
      assert.ok(d < 1e-6, `cạnh ${e.id} tim ${e.tim} lệch ${d} m`);
    }
  }
  // ngưỡng cũ (nodeMax rất lớn) → gộp làm một nút, cạnh bị kéo lệch: đối chứng cho thấy test bắt được lỗi
  assert.equal(hubs(cleanNetwork(lines, { nodeMax: Infinity })).length, 1);
});


test('đầu hở chĩa chéo ≤ 60° tới nút bậc ≥ 3 cách ≤ 30 m (không tim nào trong nón 35°) → nối thẳng vào nút', () => {
  // ngã ba mở về Tây tại (0,0); tim 2 từ Bắc xuống dừng ở (-20,20): điểm gần nhất trên mọi tim hoặc vuông góc (tim dọc
  // x = 0) hoặc là chính nút (lệch 37° > 35°) → luật nón không nối; nút cách 28 m → nối vào nút (như tim 1 Sông Khoai)
  const T = [
    { tim: 0, pts: [[0, 0], [300, 0]], logioi: 20 },
    { tim: 1, pts: [[0, -300], [0, 300]], logioi: 20 },
  ];
  const lines = [...T, { tim: 2, pts: [[-60, 300], [-20, 20]], logioi: 20 }];
  const net = cleanNetwork(lines);
  assert.equal(net.stats.gapsClosed, 1);
  const hub = [...net.nodes.values()].find(n => Math.hypot(n.x, n.y) < 1e-6);
  assert.equal(deg(net).get(hub.id), 4, 'nút (0,0) nhận thêm nhánh tim 2');
  assert.equal(hubs(net).length, 1);
  // tắt (hubGap 0) → đầu hở để nguyên
  assert.equal(cleanNetwork(lines, { hubGap: 0 }).stats.gapsClosed, 0);
  // nút xa hơn hubGap (42 m) → không nối
  assert.equal(cleanNetwork([...T, { tim: 2, pts: [[-30, 300], [-30, 30]], logioi: 20 }]).stats.gapsClosed, 0);
});
