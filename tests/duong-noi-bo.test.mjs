// Đường nội bộ trong lô (src/saban/duong-noi-bo.js — thuần): vòng quanh nhà bên trong rào, dải cỏ 3 m, cách nhà ≥ 3 m, bo góc,
// lùi dần (vòng → vòng hẹp → chữ U → chỉ đường vào), đường vào từ cổng ở mặt tiền.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import polygonClipping from 'polygon-clipping';
import { planInternalRoad, ringWidthOf, vergeTrees, yardTrees, overlapWithRings, mpArea, inMp, mainPart, frontEdge } from '../src/saban/duong-noi-bo.js';
import { distToSegment, pointInPolygon } from '../src/geo.js';

const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const closed = r => [...r, r[0]];
const segsOf = mp => mp.flatMap(poly => poly.flatMap(r => r.slice(1).map((b, i) => [r[i], b])));
const vertsOf = mp => mp.flatMap(poly => poly.flatMap(r => r.slice(0, -1)));
/** Khoảng cách nhỏ nhất từ các đỉnh vành tới biên MultiPolygon và ngược lại. */
function minDist(mp, ring) {
  let d = Infinity;
  for (const [a, b] of segsOf(mp)) for (const p of ring) d = Math.min(d, distToSegment(p[0], p[1], a[0], a[1], b[0], b[1]));
  for (const p of vertsOf(mp)) for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; d = Math.min(d, distToSegment(p[0], p[1], a[0], a[1], b[0], b[1])); }
  return d;
}
const distToRing = (p, ring) => Math.min(...ring.map((a, i) => { const b = ring[(i + 1) % ring.length]; return distToSegment(p[0], p[1], a[0], a[1], b[0], b[1]); }));
const outsideLot = (mp, lotRing) => mpArea(polygonClipping.difference(mp, [[closed(lotRing)]]));
/** Góc trong nhỏ nhất (độ) ở các đỉnh vành ngoài của mọi mảnh — gai nhọn cho góc rất nhỏ. */
function minInteriorAngle(mp) {
  let m = 180;
  for (const poly of mp) {
    const r = poly[0].slice(0, -1), n = r.length;
    for (let i = 0; i < n; i++) {
      const a = r[(i + n - 1) % n], b = r[i], c = r[(i + 1) % n];
      const u = [a[0] - b[0], a[1] - b[1]], v = [c[0] - b[0], c[1] - b[1]];
      const lu = Math.hypot(...u), lv = Math.hypot(...v);
      if (lu < 0.05 || lv < 0.05) continue;
      const ang = Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv)))) * 180 / Math.PI;
      m = Math.min(m, ang);
    }
  }
  return m;
}
const ROAD_S = [{ pts: [[-100, -15], [300, -15]], width: 20 }];

test('ringWidthOf: CN-S 6, CN-M 7, CN-L 8, CN-XL 9, CC 6; HT → 0', () => {
  assert.equal(ringWidthOf('CN-S-01'), 6); assert.equal(ringWidthOf('CN-M-05'), 7); assert.equal(ringWidthOf('CN-L-03'), 8);
  assert.equal(ringWidthOf('CN-XL-11'), 9); assert.equal(ringWidthOf('CC-01'), 6); assert.equal(ringWidthOf('HT-08'), 0);
});

test('lô chữ nhật + một nhà giữa → vòng kín đủ rộng, dải cỏ 3 m, cách nhà ≥ 3 m, trong lô, đường vào ở mặt tiền', () => {
  const lot = rect(0, 0, 100, 150), b = rect(30, 40, 70, 110);
  const r = planInternalRoad({ lot: { rings: [lot] }, obstacles: [{ ring: b }], width: 6, roads: ROAD_S });
  assert.equal(r.kieu, 'vong'); assert.equal(r.rong_m, 6); assert.equal(r.giam, false);
  // vòng kín: một mảnh có đúng một lỗ (phần trong vòng)
  assert.equal(r.ring.length, 1); assert.equal(r.ring[0].length, 2, 'vòng = vành ngoài + một lỗ');
  // dải cỏ: mọi đỉnh của vòng cách ranh ≥ 3 m
  for (const p of vertsOf(r.ring)) assert.ok(distToRing(p, lot) >= 3 - 0.05, `đỉnh ${p} cách ranh ${distToRing(p, lot).toFixed(2)}`);
  // bề rộng: mép trong cách mép ngoài ≈ 6 m giữa cạnh dài
  assert.ok(inMp(3.5, 75, r.ring) && inMp(8.5, 75, r.ring) && !inMp(9.5, 75, r.ring) && !inMp(2.5, 75, r.ring), 'vòng 3..9 m ở cạnh tây');
  assert.ok(minDist(r.road, b) >= 3 - 0.15, `cách nhà ${minDist(r.road, b).toFixed(2)} m`);
  assert.ok(overlapWithRings(r.road, [b]) < 0.5);
  assert.ok(outsideLot(r.road, lot) < 0.01, 'không ra ngoài lô');
  // đường vào: cạnh Nam (gần đường), xuyên dải cỏ tới ranh, nối liền vòng (một mảnh)
  assert.ok(r.gate && Math.abs(r.gate.p[1]) < 1e-6, `cổng ở cạnh Nam: ${r.gate?.p}`);
  assert.ok(inMp(r.gate.p[0], 0.3, r.road) && inMp(r.gate.p[0], 1.5, r.road), 'đường vào chạm ranh');
  assert.equal(r.road.length, 1, 'vòng + đường vào liền một mảnh');
  // cây dọc dải cỏ: ngoài đường, trong lô, cách ranh ~1,5 m, khoảng ~10 m, chừa cổng
  const trees = vergeTrees({ rings: [lot] }, r, { spacing: 10 });
  assert.ok(trees.length >= 40, `${trees.length} cây`);
  for (const [x, y] of trees) {
    assert.ok(pointInPolygon(x, y, [lot]) && !inMp(x, y, r.road));
    assert.ok(Math.abs(distToRing([x, y], lot) - 1.5) < 0.2);
    assert.ok(Math.hypot(x - r.gate.p[0], y - r.gate.p[1]) > r.gate.w / 2 + 3);
  }
  // cây sân: không trên đường, không trong/sát nhà
  for (const [x, y] of yardTrees(r, { spacing: 12 })) { assert.ok(!inMp(x, y, r.road)); assert.ok(!pointInPolygon(x, y, [b]) && distToRing([x, y], b) >= 3); }
});

test('bo góc: vòng là đa giác hợp lệ, không gai (góc trong ≥ 80°), mép ngoài góc lô lùi xa hơn 3 m', () => {
  const lot = rect(0, 0, 120, 160);
  const r = planInternalRoad({ lot: { rings: [lot] }, obstacles: [{ ring: rect(40, 50, 80, 110) }], width: 8, roads: ROAD_S });
  assert.equal(r.kieu, 'vong');
  assert.ok(minInteriorAngle(r.ring) >= 80, `góc nhỏ nhất ${minInteriorAngle(r.ring).toFixed(1)}°`);
  // góc lô (0,0): mép ngoài bo bán kính 5 → điểm (3.5, 3.5) không thuộc đường
  assert.ok(!inMp(3.5, 3.5, r.ring) && !inMp(116.5, 156.5, r.ring), 'góc bo');
  assert.ok(inMp(3.5, 80, r.ring), 'giữa cạnh vẫn sát dải cỏ');
  const area = mpArea(r.ring);
  assert.ok(area > 0 && Number.isFinite(area));
});

test('lô chữ L (lõm) → vòng bám hình lô, trong lô, không cắt nhà', () => {
  const lot = [[0, 0], [160, 0], [160, 80], [70, 80], [70, 180], [0, 180]];
  const bs = [rect(20, 20, 140, 55), rect(20, 70, 50, 160)];
  const r = planInternalRoad({ lot: { rings: [lot] }, obstacles: bs.map(ring => ({ ring })), width: 7, roads: ROAD_S });
  assert.equal(r.kieu, 'vong', r.lyDo);
  assert.ok(outsideLot(r.road, lot) < 0.01);
  assert.ok(overlapWithRings(r.road, bs) < 0.5);
  for (const b of bs) assert.ok(minDist(r.road, b) >= 3 - 0.15);
  for (const p of vertsOf(r.ring)) assert.ok(distToRing(p, lot) >= 3 - 0.05);
  // đường đi qua cánh chữ L (cạnh bắc cánh đông, y ≈ 74)
  assert.ok(inMp(120, 74, r.ring), 'vòng chạy dọc cánh đông');
});

test('lô có lỗ → đường tránh lỗ (+ dải cỏ), không đè lỗ', () => {
  const lot = rect(0, 0, 200, 150), hole = rect(150, 60, 175, 90);
  const b = rect(30, 30, 110, 120);
  const r = planInternalRoad({ lot: { rings: [lot, hole] }, obstacles: [{ ring: b }], width: 8, roads: ROAD_S });
  assert.ok(r.kieu, r.lyDo);
  assert.ok(overlapWithRings(r.road, [hole]) < 0.01, 'không đè lỗ');
  assert.ok(minDist(r.road, hole) >= 3 - 0.15, 'cách lỗ ≥ dải cỏ');
  // MultiPolygon lô: lấy phần lớn nhất
  const mp = mainPart([[rect(0, 0, 10, 10)], [lot, hole]]);
  assert.equal(mp.outer.length, 4); assert.equal(mp.holes.length, 1);
});

test('lô hẹp → lùi dần có nhãn: vòng hẹp hơn → chữ U → chỉ đường vào', () => {
  // 44 m ngang, nhà 20 m: 3 + 6 + 3 = 12 mỗi bên → 44 = 20 + 24 vừa khít với 6 m? thử nhà 22 m → cần thu hẹp
  const lot = rect(0, 0, 44, 150);
  const r1 = planInternalRoad({ lot: { rings: [lot] }, obstacles: [{ ring: rect(11, 30, 33, 120) }], width: 6, roads: ROAD_S });
  assert.equal(r1.kieu, 'vong'); assert.equal(r1.giam, true); assert.ok(r1.rong_m >= 4 && r1.rong_m < 6, `rộng ${r1.rong_m}`);
  assert.match(r1.lyDo, /thu còn/);
  assert.ok(overlapWithRings(r1.road, [rect(11, 30, 33, 120)]) < 0.5);
  // nhà sát dải cỏ phía Đông (x 30..41): không khép vòng → chữ U ở các phía còn lại
  const b2 = rect(12, 30, 41, 120);
  const r2 = planInternalRoad({ lot: { rings: [lot] }, obstacles: [{ ring: b2 }], width: 6, roads: ROAD_S });
  assert.equal(r2.kieu, 'chu-U', r2.lyDo);
  assert.ok(overlapWithRings(r2.road, [b2]) < 0.5);
  assert.ok(inMp(5.5, 75, r2.road), 'nhánh phía Tây còn');
  // nhà gần kín lô → chỉ đường vào
  const b3 = rect(5, 6, 39, 144);
  const r3 = planInternalRoad({ lot: { rings: [lot] }, obstacles: [{ ring: b3 }], width: 6, roads: ROAD_S });
  assert.equal(r3.kieu, 'cong', r3.lyDo);
  assert.match(r3.lyDo, /chỉ đường vào/);
  assert.ok(overlapWithRings(r3.road, [b3]) < 0.5);
  assert.ok(r3.gate && inMp(r3.gate.p[0], 0.3, r3.road));
});

test('hai nhà: khe hẹp → vòng ôm cả hai, không đường xuyên; khe ≥ rộng + 6 m → thêm đường xuyên khe', () => {
  const lot = rect(0, 0, 200, 150);
  const near = [rect(20, 20, 95, 130), rect(105, 20, 180, 130)]; // khe 10 < 8 + 6
  const a = planInternalRoad({ lot: { rings: [lot] }, obstacles: near.map(ring => ({ ring })), width: 8, roads: ROAD_S });
  assert.equal(a.kieu, 'vong'); assert.equal(a.links, 0);
  assert.ok(!inMp(100, 75, a.road), 'khe hẹp không có đường');
  const far = [rect(20, 20, 85, 130), rect(115, 20, 180, 130)]; // khe 30 ≥ 14
  const b = planInternalRoad({ lot: { rings: [lot] }, obstacles: far.map(ring => ({ ring })), width: 8, roads: ROAD_S });
  assert.equal(b.kieu, 'vong'); assert.equal(b.links, 1);
  assert.ok(inMp(100, 75, b.road), 'đường xuyên khe');
  assert.ok(overlapWithRings(b.road, far) < 0.5);
  for (const f of far) assert.ok(minDist(b.road, f) >= 3 - 0.15);
});

test('cổng ở cả 4 phía: theo đường gần nhất, đường vào chạm ranh phía đó và nối vòng', () => {
  const lot = rect(0, 0, 140, 160), b = rect(40, 50, 100, 110);
  const roads = {
    S: [{ pts: [[-100, -15], [300, -15]], width: 20 }], N: [{ pts: [[-100, 175], [300, 175]], width: 20 }],
    W: [{ pts: [[-15, -100], [-15, 300]], width: 20 }], E: [{ pts: [[155, -100], [155, 300]], width: 20 }],
  };
  const probe = { S: g => [g.p[0], 0.3], N: g => [g.p[0], 159.7], W: g => [0.3, g.p[1]], E: g => [139.7, g.p[1]] };
  for (const side of ['S', 'N', 'W', 'E']) {
    const r = planInternalRoad({ lot: { rings: [lot] }, obstacles: [{ ring: b }], width: 8, roads: roads[side] });
    assert.equal(r.kieu, 'vong', side);
    const [x, y] = probe[side](r.gate);
    assert.ok(inMp(x, y, r.road), `${side}: đường vào chạm ranh tại ${x},${y}`);
    assert.equal(r.road.length, 1, `${side}: liền một mảnh`);
    assert.equal(r.gate.w, 8);
  }
  // cổng cho sẵn (mẫu khớp lô): dùng đúng điểm đó
  const g = planInternalRoad({ lot: { rings: [lot] }, obstacles: [{ ring: b }], width: 9, gate: { p: [30, 160], n: [0, -1] } });
  assert.deepEqual(g.gate.p, [30, 160]); assert.equal(g.gate.w, 8, 'đường vào tối đa 8 m');
  assert.ok(inMp(30, 159.5, g.road));
});

test('tất định + frontEdge', () => {
  const lot = [[0, 0], [130, 10], [125, 170], [-5, 160]];
  const obs = [{ ring: rect(30, 40, 90, 120) }, { ring: rect(95, 40, 105, 60), clear: 1 }];
  const a = planInternalRoad({ lot: { rings: [lot] }, obstacles: obs, width: 7, roads: ROAD_S });
  const b = planInternalRoad({ lot: { rings: [lot] }, obstacles: obs, width: 7, roads: ROAD_S });
  assert.deepEqual(a, b);
  assert.equal(frontEdge(lot, ROAD_S).i, 0, 'cạnh nam gần đường');
});
