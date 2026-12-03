// Mặt cắt ngang → lòng đường, dải phân cách, vỉa hè, dải hiện trạng (src/saban/roadnet-section.js).
// Tim thẳng [[0,0],[400,0]], trái theo chiều vẽ = +y.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import polygonClipping from 'polygon-clipping';
import { measureLanes, makeIndex, offsetLine, corridorPieces, daiPolys, sectionRuns } from '../src/saban/roadnet-section.js';
import { safeOp, mpArea } from '../src/saban/flat.js';

const near = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≠ ${b} (±${eps})`);
const rect = (x0, y0, x1, y1) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
const edgeOf = (logioi = 103) => ({ id: 'e0', tim: 0, a: 'n0', b: 'n1', pts: [[0, 0], [400, 0]], logioi });
const curbAt = (ys, x0 = -10, x1 = 410) => ys.map(y => [[x0, y], [x1, y]]);
const sym = v => v.flatMap(y => [y, -y]);

// đường đôi như trục chính: mép theo cặp, lô sông 18 ≤ |y| ≤ 26, lô thường |y| > 48
function trucChinh() {
  const curbs = curbAt(sym([1.5, 16.2, 17.2, 26, 27, 37.5]));
  const lots = [rect(-20, 18, 420, 26), rect(-20, -26, 420, -18), rect(-20, 48, 420, 90), rect(-20, -90, 420, -48)];
  return { curbs, lotIndex: makeIndex(lots), waterIndex: makeIndex([]), dai: [], lots };
}
const sorted = lanes => lanes.slice().sort((a, b) => a.lech - b.lech);
const bandMp = (y0, y1) => [rect(-50, y0, 450, y1)];
const areaIn = (mp, y0, y1) => (mp.length ? mpArea(polygonClipping.intersection(mp, bandMp(y0, y1))) : 0);

test('đường đôi như trục chính (chưa có dai) → 4 lòng đường ±8,85 (14,7) và ±32,25 (10,5)', () => {
  const ctx = trucChinh();
  const L = sorted(measureLanes(edgeOf(), ctx));
  assert.equal(L.length, 4, JSON.stringify(L));
  const exp = [[-32.25, 10.5], [-8.85, 14.7], [8.85, 14.7], [32.25, 10.5]];
  L.forEach((l, i) => {
    near(l.lech, exp[i][0], 0.5, 'lech');
    near(l.rong, exp[i][1], 0.5, 'rong');
    assert.equal(l.mep, true);
    assert.equal(l.edge, 'e0');
  });
  for (const l of L) {
    const lo = Math.abs(l.lech) - l.rong / 2, hi = Math.abs(l.lech) + l.rong / 2;
    // khoảng 16,2…17,2 và 26…27 (< 3 m) không là lòng đường; không lòng đường nào trong [37,5; 48]
    assert.ok(!(lo >= 16.1 && hi <= 17.3), 'khe 16,2…17,2 thành lòng đường');
    assert.ok(!(lo >= 25.9 && hi <= 27.1), 'khe 26…27 thành lòng đường');
    assert.ok(hi <= 37.6, `lòng đường ra ngoài mép ngoài cùng: ${lo}…${hi}`);
  }
});

test('có dai nước [-26,26] → chỉ 2 lòng đường ±32,25', () => {
  const ctx = trucChinh();
  const { dai } = daiPolys([edgeOf()], { dai: [{ tim: 0, loai: 'nuoc', lech: [-26, 26] }] }, () => {});
  const L = sorted(measureLanes(edgeOf(), { ...ctx, dai }));
  assert.equal(L.length, 2, JSON.stringify(L));
  near(L[0].lech, -32.25, 0.5); near(L[1].lech, 32.25, 0.5);
  near(L[0].rong, 10.5, 0.5); near(L[1].rong, 10.5, 0.5);
});

test('kênh giữa: lô sông |y| ≤ 6, mép ±13, lô thường |y| ≥ 21 → 2 lòng đường ±9,5 rộng 7', () => {
  const lots = [rect(-20, -6, 420, 6), rect(-20, 21, 420, 60), rect(-20, -60, 420, -21)];
  const ctx = { curbs: curbAt([13, -13]), lotIndex: makeIndex(lots), waterIndex: makeIndex([]), dai: [] };
  const L = sorted(measureLanes(edgeOf(42), ctx));
  assert.equal(L.length, 2, JSON.stringify(L));
  near(L[0].lech, -9.5, 0.5); near(L[1].lech, 9.5, 0.5);
  near(L[0].rong, 7, 0.5); near(L[1].rong, 7, 0.5);
  for (const l of L) {
    assert.equal(l.mep, true);
    assert.ok(Math.abs(l.lech) + l.rong / 2 <= 13.1, 'khoảng 13…21 không là lòng đường');
  }
});

test('không có mép → một lòng đường mặc định giữa tim', () => {
  const ctx = { curbs: [], lotIndex: makeIndex([]), waterIndex: makeIndex([]), dai: [] };
  const a = measureLanes(edgeOf(30), ctx);
  assert.equal(a.length, 1);
  assert.deepEqual({ lech: a[0].lech, rong: a[0].rong, mep: a[0].mep }, { lech: 0, rong: 18, mep: false });
  const b = measureLanes(edgeOf(null), ctx);
  assert.equal(b.length, 1);
  assert.deepEqual({ lech: b[0].lech, rong: b[0].rong, mep: b[0].mep }, { lech: 0, rong: 10, mep: false });
  // ctx thiếu chỉ mục / dai → không ném
  assert.equal(measureLanes(edgeOf(null), { curbs: [] }).length, 1);
  // có mép nhưng ở xa (ngoài mặt cắt) → vẫn đúng một lòng mặc định
  const far = measureLanes(edgeOf(30), { curbs: curbAt([300, 310]), lotIndex: makeIndex([]), waterIndex: makeIndex([]) });
  assert.deepEqual(far.map(l => [l.lech, l.rong, l.mep]), [[0, 18, false]]);
});

test('mép chỉ ở 40% mẫu → không nhận lòng đường từ mép, trả mặc định', () => {
  const ctx = { curbs: curbAt([5, -5], 0, 160), lotIndex: makeIndex([]), waterIndex: makeIndex([]), dai: [] };
  const L = measureLanes(edgeOf(30), ctx);
  assert.equal(L.length, 1);
  assert.equal(L[0].mep, false);
  assert.equal(L[0].lech, 0);
  assert.equal(L[0].rong, 18);
});

test('đường một lòng giữa hai mép ±3,5 (tim nằm ngoài lô) → một lòng đường lech 0 rộng 7', () => {
  const ctx = { curbs: curbAt([3.5, -3.5]), lotIndex: makeIndex([rect(-20, 10, 420, 40), rect(-20, -40, 420, -10)]), waterIndex: makeIndex([]), dai: [] };
  const L = measureLanes(edgeOf(7), ctx);
  assert.equal(L.length, 1, JSON.stringify(L));
  near(L[0].lech, 0, 0.1); near(L[0].rong, 7, 0.1);
  assert.equal(L[0].mep, true);
  // như tim 4 thật: mép -3,5, 3,5 và mép đường bên cạnh ở +25 (không lô) → khoảng 3,5…25 là vỉa hè, không là lòng
  const c4 = { curbs: curbAt([-3.5, 3.5, 25]), lotIndex: makeIndex([]), waterIndex: makeIndex([]), dai: [] };
  const L4 = measureLanes(edgeOf(null), c4);
  assert.equal(L4.length, 1, JSON.stringify(L4));
  near(L4[0].lech, 0, 0.1); near(L4[0].rong, 7, 0.1);
});

const noObs = curbs => ({ curbs, lotIndex: makeIndex([]), waterIndex: makeIndex([]), dai: [] });
const brief = L => sorted(L).map(l => [l.lech, l.rong]);

test('đường đôi lệch 7 | 3 | 10,5 (mép −8,5 −1,5 1,5 12) → 2 lòng −5/7 và +6,75/10,5, có hoặc không logioi', () => {
  for (const lg of [null, 30]) {
    const L = sorted(measureLanes(edgeOf(lg), noObs(curbAt([-8.5, -1.5, 1.5, 12]))));
    assert.equal(L.length, 2, `logioi ${lg}: ${JSON.stringify(brief(L))}`);
    near(L[0].lech, -5, 0.1); near(L[0].rong, 7, 0.1);
    near(L[1].lech, 6.75, 0.1); near(L[1].rong, 10.5, 0.1);
  }
});

test('một lòng 7 m, mép đường bên cạnh đối xứng ở ±25, không logioi → 1 lòng 0/7 (hai khoảng 21,5 m là vỉa hè)', () => {
  const L = measureLanes(edgeOf(null), noObs(curbAt([-25, -3.5, 3.5, 25])));
  assert.deepEqual(brief(L), [[0, 7]]);
});

test('đường đôi 7 | 6 | 7 với mép đường bên cạnh ±30 → lòng ±6,5 rộng 7, không nhận khe 20 m', () => {
  const L = measureLanes(edgeOf(null), noObs(curbAt([-30, -10, -3, 3, 10, 30])));
  assert.deepEqual(brief(L), [[-6.5, 7], [6.5, 7]]);
  for (const l of L) assert.ok(l.support >= 1, 'support là số mẫu ủng hộ');
});

test('kênh giữa, lô lấn qua mép trong 0,7 m (như tim 20 thật) → lòng bắt đầu từ mép, không từ ranh lô', () => {
  const lots = [rect(-20, -8.2, 420, 8.2), rect(-20, 22, 420, 60), rect(-20, -60, 420, -22)];
  const ctx = { curbs: curbAt([-13.5, -7.5, 7.5, 13.5]), lotIndex: makeIndex(lots), waterIndex: makeIndex([]), dai: [] };
  assert.deepEqual(brief(measureLanes(edgeOf(45), ctx)), [[-10.5, 6], [10.5, 6]]);
});

test('không có mép + dai nước [-26,26] → không lòng nào (hào); không dai → một lòng mặc định', () => {
  const dai = [{ kind: 'nuoc', tim: 0, lech: [-26, 26] }];
  assert.deepEqual(measureLanes(edgeOf(103), { curbs: [], lotIndex: makeIndex([]), waterIndex: makeIndex([]), dai }), []);
  // dai của tim khác hoặc dải cỏ không ảnh hưởng
  assert.equal(measureLanes(edgeOf(103), { curbs: [], dai: [{ kind: 'nuoc', tim: 5, lech: [-26, 26] }] }).length, 1);
  assert.equal(measureLanes(edgeOf(103), { curbs: [], dai: [{ kind: 'co', tim: 0, lech: [-26, 26] }] }).length, 1);
  // dai nước lệch hẳn một bên (không phủ tim) → vẫn lòng mặc định
  assert.equal(measureLanes(edgeOf(103), { curbs: [], dai: [{ kind: 'nuoc', tim: 0, lech: [20, 40] }] }).length, 1);
  const d = measureLanes(edgeOf(103), { curbs: [], lotIndex: makeIndex([]), waterIndex: makeIndex([]), dai: [] });
  assert.deepEqual(d.map(l => [l.lech, l.rong, l.mep]), [[0, 61.8, false]]);
});

test('corridorPieces trục chính không dai: median giữa ±1,5, vỉa hè ở |y| ∈ [37,5; 48], không mảnh nào trong lô sông', () => {
  const ctx = trucChinh();
  const e = edgeOf();
  const lanes = measureLanes(e, ctx);
  const { medians, sidewalks } = corridorPieces(e, lanes, ctx);
  const mid = areaIn(medians, -2, 2);
  near(mid, 3 * 400, 0.05 * 1200, 'median giữa ±1,5');
  assert.ok(areaIn(sidewalks, 37.5, 48) > 0.9 * 10.5 * 400, 'vỉa hè trái');
  assert.ok(areaIn(sidewalks, -48, -37.5) > 0.9 * 10.5 * 400, 'vỉa hè phải');
  for (const mp of [medians, sidewalks]) {
    assert.ok(areaIn(mp, 18.05, 25.95) < 1, 'mảnh trong lô sông trái');
    assert.ok(areaIn(mp, -25.95, -18.05) < 1, 'mảnh trong lô sông phải');
    assert.ok(areaIn(mp, 48.05, 90) < 1, 'mảnh trong lô thường');
  }
  // vỉa hè không đè lòng đường
  for (const l of lanes) assert.ok(areaIn(sidewalks, l.lech - l.rong / 2 + 0.05, l.lech + l.rong / 2 - 0.05) < 1);
});

test('daiPolys: tim không có → bỏ qua, warn đúng 1 lần, không ném; tim có → dải nước 52 × 400', () => {
  const calls = [];
  const r = daiPolys([edgeOf()], { dai: [{ tim: 99, loai: 'nuoc', lech: [-26, 26] }] }, m => calls.push(m));
  assert.equal(calls.length, 1);
  assert.deepEqual(r.nuoc, []); assert.deepEqual(r.co, []); assert.deepEqual(r.dai, []);
  const ok = daiPolys([edgeOf()], { dai: [{ tim: 0, loai: 'nuoc', lech: [26, -26] }] }, () => assert.fail('không được warn'));
  near(mpArea(ok.nuoc), 52 * 400, 1);
  assert.deepEqual(ok.dai, [{ kind: 'nuoc', tim: 0, lech: [-26, 26] }]);
  assert.deepEqual(daiPolys([edgeOf()], undefined, () => {}), { nuoc: [], co: [], dai: [] });
});

test('offsetLine: song song, góc vuông nối miter (giới hạn 2×)', () => {
  assert.deepEqual(offsetLine([[0, 0], [400, 0]], 5), [[0, 5], [400, 5]]);
  const p = offsetLine([[0, 0], [100, 0], [100, 100]], 5); // rẽ trái 90° → góc trong
  near(p[1][0], 95, 1e-6); near(p[1][1], 5, 1e-6);
  const q = offsetLine([[0, 0], [100, 0], [0, 1]], 5); // gập gần 180° → miter bị kẹp ≤ 2 × 5
  assert.ok(Math.hypot(q[1][0] - 100, q[1][1]) <= 10 + 1e-6);
});

test('makeIndex: hit trong/ngoài/lỗ; safeOp được xuất', () => {
  const idx = makeIndex([[[[0, 0], [10, 0], [10, 10], [0, 10]], [[4, 4], [6, 4], [6, 6], [4, 6]]], rect(500, 500, 510, 510)]);
  assert.equal(idx.hit(1, 1), true);
  assert.equal(idx.hit(5, 5), false);
  assert.equal(idx.hit(505, 505), true);
  assert.equal(idx.hit(200, 200), false);
  assert.equal(idx.polys.length, 2);
  assert.equal(typeof safeOp, 'function');
  near(mpArea(safeOp('difference', [rect(0, 0, 10, 10)], [rect(5, 0, 10, 10)])), 50, 1e-6);
});

test('offsetLine: đỉnh trùng lệch 0,1 mm không bẻ đường lệch (như tim 13 thật)', () => {
  // tim thẳng theo x có hai đỉnh cách nhau 1e-4 m lệch ngang tuỳ ý ở x = 100
  const p = offsetLine([[0, 0], [100, 0], [99.99993, 0.00007], [300, 0]], 10); // đoạn 0,1 mm chĩa ngược
  for (const q of p) near(q[1], 10, 0.01, `y của ${q}`);
});

test('sectionRuns: 400 m đường đôi (dải giữa là lô) rồi 500 m một lòng → tách 2 đoạn ở ~400 m, mỗi đoạn đo được', () => {
  // đoạn x 0…400: lô dải giữa |y| ≤ 3, mép ±3 ±13; đoạn x 400…900: một lòng giữa mép ±6
  const lots = [rect(-10, -3, 400, 3), rect(-10, 21, 910, 60), rect(-10, -60, 910, -21)];
  const curbs = [...curbAt([3, -3, 13, -13], -10, 400), ...curbAt([6, -6], 400, 910)];
  const ctx = { curbs, lotIndex: makeIndex(lots), waterIndex: makeIndex([]), dai: [] };
  const edge = { id: 't', tim: 0, pts: [[0, 0], [900, 0]], logioi: 44 };
  // đo cả tim: không mặt cắt nào chiếm ≥ 60 % mẫu → lòng mặc định
  assert.deepEqual(measureLanes(edge, ctx).map(l => l.mep), [false]);
  const runs = sectionRuns(edge, ctx);
  assert.equal(runs.length, 2, JSON.stringify(runs.map(r => [r.s0, r.s1])));
  near(runs[0].s1, 400, 60, 'chỗ đổi mặt cắt');
  near(runs[0].s0, 0, 1e-9); near(runs[1].s1, 900, 1e-6);
  assert.deepEqual(runs[0].pts.at(-1), runs[1].pts[0], 'hai đoạn liền nhau');
  const a = sorted(measureLanes({ ...edge, pts: runs[0].pts }, ctx)), b = measureLanes({ ...edge, pts: runs[1].pts }, ctx);
  assert.equal(a.length, 2); near(a[0].lech, -8, 0.5); near(a[1].lech, 8, 0.5);
  assert.equal(b.length, 1); near(b[0].lech, 0, 0.5); near(b[0].rong, 12, 0.5); assert.equal(b[0].mep, true);
});

test('sectionRuns: mặt cắt không đổi hoặc tim ngắn → một đoạn cả tim', () => {
  const ctx = trucChinh();
  const e = edgeOf();
  const one = sectionRuns({ ...e, pts: [[0, 0], [400, 0]] }, ctx);
  assert.equal(one.length, 1);
  const lots = [rect(-10, -6, 1010, 6)];
  const long = sectionRuns({ id: 'k', tim: 0, pts: [[0, 0], [1000, 0]], logioi: 42 }, { curbs: curbAt([13, -13], -10, 1010), lotIndex: makeIndex(lots), waterIndex: makeIndex([]), dai: [] });
  assert.equal(long.length, 1);
});
