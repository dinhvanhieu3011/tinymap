// Ghép mạng đường sa bàn buildRoadNet (src/saban/roadnet.js): tim sạch → lòng đường → ngã giao → hiện trạng.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import polygonClipping from 'polygon-clipping';
import { buildRoadNet } from '../src/saban/roadnet.js';
import { makeEllipsoidProjection } from '../src/saban/proj.js';
import { mpArea } from '../src/saban/flat.js';

const near = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≠ ${b} (±${eps})`);
const fx = name => JSON.parse(readFileSync(new URL(`./fixtures/saban/du-an/mau/${name}`, import.meta.url), 'utf8'));
const quiet = () => {};

// ---------------------------------------------------------------- dựng dữ liệu tổng hợp ở mét → lon/lat
const proj = makeEllipsoidProjection(21, 106.8);
const LL = pts => pts.map(([x, y]) => proj.toLL(x, y));
const line = (pts, props = {}) => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: LL(pts) } });
const fc = features => ({ type: 'FeatureCollection', features });
const rectRing = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const lot = (x0, y0, x1, y1, phanLop = 'DAT_SX_Congnghiep_HT') => ({ geom: { type: 'Polygon', coordinates: [LL(rectRing(x0, y0, x1, y1))] }, chiTieu: { phanLop } });
const box = (x0, y0, x1, y1) => rectRing(x0, y0, x1, y1).slice(0, 4);

/** Độ dài polyline và điểm giữa theo chiều dài. */
function midOf(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const h = cum.at(-1) / 2;
  let i = 1;
  while (i < pts.length - 1 && cum[i] < h) i++;
  const t = (h - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
  return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
}
/** Điểm nằm hẳn trong vòng (không tính sát mép trong `eps` m). */
function strictlyInside(P, ring, eps = 1e-3) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((P[0] - a[0]) * dx + (P[1] - a[1]) * dy) / l2));
    if (Math.hypot(P[0] - a[0] - dx * t, P[1] - a[1] - dy * t) <= eps) return false;
    if ((a[1] > P[1]) !== (b[1] > P[1]) && P[0] < (dx * (P[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
const areaOf = items => items.reduce((s, w) => s + mpArea([w.rings.map(r => r.concat([r[0]]))]), 0);

// Trục chính tổng hợp: tim 0 từ (-500,0) tới (500,0) lộ giới 103, mép theo cặp như Task 3; lô sông 18 ≤ |y| ≤ 26, lô
// thường |y| ≥ 48 (chừa khe cho nhánh); nhánh tim 1 vuông góc đi Bắc từ (0,0), mép x = ±4; hào nước ±26; OSM song song +34.
function trucChinh({ osm = true } = {}) {
  const ys = [1.5, 16.2, 17.2, 26, 27, 37.5].flatMap(y => [y, -y]);
  const curbs = ys.map(y => line([[-510, y], [510, y]]));
  curbs.push(line([[-4, 37.5], [-4, 410]]), line([[4, 37.5], [4, 410]]));
  const nen = {
    duong: fc([line([[-500, 0], [500, 0]], { logioi: 103 }), line([[0, 0], [0, 400]], { logioi: 20 })]),
    longDuong: curbs,
    nuoc: fc([]),
  };
  if (osm) nen.osmDuong = fc([line([[-500, 34], [500, 34]], { id: 1, highway: 'primary', oneway: 'yes', name: 'Đường gom' })]);
  const lots = [
    lot(-520, 18, 520, 26, 'DAT_KHAC_Songsuoi_HT'), lot(-520, -26, 520, -18, 'DAT_KHAC_Songsuoi_HT'),
    lot(-520, 48, -14, 90), lot(14, 48, 520, 90), lot(-520, -90, 520, -48),
  ];
  const hienTrang = { dai: [{ tim: 0, loai: 'nuoc', lech: [-26, 26] }], duong: [] };
  return { nen, lots, hienTrang, proj, areaRing: box(-700, -300, 700, 600), warn: quiet };
}

// ---------------------------------------------------------------- fixture mẫu
test('fixture mau (1 tim, không mép, không OSM) → mọi lòng đường đã xây, pts hữu hạn, không mặt nước', () => {
  const duAn = fx('du-an.json'), nen = fx('nen.json'), lo = fx('lo.json');
  const pr = makeEllipsoidProjection(duAn.goc.lat, duAn.goc.lon);
  const areaRing = nen.ranh.coordinates[0].map(([lon, lat]) => pr.toXY(lon, lat)).slice(0, -1);
  const net = buildRoadNet({ nen, lots: lo.lo, hienTrang: duAn.hienTrang, proj: pr, areaRing, warn: quiet });
  assert.ok(net.roads.length >= 1);
  for (const r of net.roads) {
    assert.equal(r.built, true, r.id);
    assert.ok(r.pts.length >= 2 && r.pts.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1])), r.id);
  }
  assert.equal(net.waters.length, 0);
  assert.deepEqual(net.osmRoads, []);
  for (const k of ['edges', 'lanes', 'junctions', 'gapsClosed', 'merged', 'built', 'unbuilt', 'skipped', 'ms']) assert.equal(typeof net.stats[k], 'number', k);
});

// ---------------------------------------------------------------- trục chính tổng hợp
test('trục chính có hào: mặt nước ≈ 52 × dài, không lòng đường trong hào, 1 ngã giao có ring, +32 đã xây / −32 chưa', () => {
  const net = buildRoadNet(trucChinh());
  const wa = areaOf(net.waters);
  near(wa, 52 * 1000, 0.1 * 52 * 1000, 'diện tích hào');
  for (const r of net.roads) {
    if (r.connector) continue;
    const m = midOf(r.pts);
    assert.ok(Math.abs(m[1]) >= 26, `lòng đường ${r.id} giữa ở y=${m[1]}`);
  }
  for (const r of net.roads.filter(r => !r.connector && Math.abs(r.pts[0][0] - r.pts.at(-1)[0]) > 100)) {
    assert.ok(Math.abs(Math.abs(midOf(r.pts)[1]) - 32.25) < 1, `lòng trục ${r.id} y=${midOf(r.pts)[1]}`);
  }
  assert.equal(net.junctions.length, 1);
  const j = net.junctions[0];
  assert.ok(Array.isArray(j.ring) && j.ring.length >= 3);
  assert.ok(Array.isArray(j.rings) && j.rings[0] === j.ring);
  const axis = net.roads.filter(r => !r.connector && Math.abs(r.pts[0][1] - r.pts.at(-1)[1]) < 1);
  const north = axis.filter(r => midOf(r.pts)[1] > 0), south = axis.filter(r => midOf(r.pts)[1] < 0);
  assert.ok(north.length >= 1 && south.length >= 1);
  for (const r of north) assert.equal(r.built, true, r.id);
  for (const r of south) { assert.equal(r.built, false, r.id); assert.equal(r.drivable, false, r.id); }
  assert.deepEqual(net.osmRoads, []); // way OSM nằm trong hành lang tim 0
  assert.equal(net.stats.junctions, 1);
});

test('(a) đường đôi: oneway, chiều đi theo luật bên phải, cắt lùi đổi đầu khi đảo chiều; nối connector', () => {
  const net = buildRoadNet(trucChinh());
  const east = net.roads.filter(r => !r.connector && Math.abs(r.pts[0][1] - r.pts.at(-1)[1]) < 1 && midOf(r.pts)[0] > 100);
  assert.equal(east.length, 2);
  const n = east.find(r => midOf(r.pts)[1] > 0), s = east.find(r => midOf(r.pts)[1] < 0);
  for (const r of [n, s]) assert.equal(r.oneway, true);
  // phía Bắc (+y, bên trái chiều vẽ Đông) đi về Tây; phía Nam đi về Đông
  assert.ok(n.pts[0][0] > n.pts.at(-1)[0], 'lòng Bắc phải đi về Tây');
  assert.ok(s.pts[0][0] < s.pts.at(-1)[0], 'lòng Nam phải đi về Đông');
  // ngã giao ở x = 0: lòng Bắc kết thúc ở nút → trimEnd > 0, trimStart = 0; lòng Nam ngược lại
  assert.equal(n.trimStart, 0); assert.ok(n.trimEnd > 0);
  assert.ok(s.trimStart > 0); assert.equal(s.trimEnd, 0);
  // mã nút đầu lòng phía ngã giao khớp nodes[0] của một connector; connector nối tới junction.id
  const j = net.junctions[0];
  const conns = net.roads.filter(r => r.connector);
  for (const [r, end] of [[n, n.nodes.at(-1)], [s, s.nodes[0]]]) {
    assert.match(end, /:[ab]$/, r.id);
    const c = conns.find(c => c.nodes[0] === end);
    assert.ok(c, `không connector cho ${end}`);
    assert.equal(c.nodes[1], j.id);
    assert.equal(c.built, r.built);
    assert.equal(c.drivable, r.built);
  }
  // đầu ngoài cùng (x = 500, bậc 1) → null; điểm giữa → null
  assert.equal(n.nodes[0], null);
  assert.equal(s.nodes.at(-1), null);
  for (const r of net.roads) if (!r.connector) for (let i = 1; i < r.nodes.length - 1; i++) assert.equal(r.nodes[i], null);
  for (const r of net.roads.filter(r => !r.connector)) {
    assert.equal(r.layer, 0); assert.equal(r.bridge, false); assert.equal(r.path, false); assert.equal(r.planned, true);
    assert.equal(r.name, '');
    assert.equal(r.kind, r.width >= 24 ? 'primary' : r.width >= 14 ? 'secondary' : r.width >= 9 ? 'tertiary' : 'residential');
  }
});

test('hienTrang.duong bo một lòng của đường đôi → lòng đó không xuất, lòng còn lại vẫn một chiều', () => {
  const t = trucChinh();
  t.hienTrang.duong = [{ tim: 0, lech: [-40, -20], trangThai: 'bo' }];
  const net = buildRoadNet(t);
  const axis = net.roads.filter(r => !r.connector && Math.abs(r.pts[0][1] - r.pts.at(-1)[1]) < 1);
  assert.ok(axis.length >= 1);
  for (const r of axis) { assert.ok(midOf(r.pts)[1] > 0, r.id); assert.equal(r.oneway, true, r.id); }
});

test('(b) hai cạnh nối qua nút bậc 2 (b–b): đầu lòng cùng phía dùng chung mã nút, chiều đi liền nhau', () => {
  const curbs = [2, 12, -2, -12].map(y => line([[-10, y], [410, y]]));
  const nen = {
    duong: fc([line([[0, 0], [200, 0]]), line([[400, 0], [200, 0]])]),
    longDuong: curbs, nuoc: fc([]),
  };
  const net = buildRoadNet({ nen, lots: [], hienTrang: null, proj, areaRing: box(-300, -300, 700, 300), warn: quiet });
  const roads = net.roads.filter(r => !r.connector);
  assert.equal(roads.length, 4, JSON.stringify(roads.map(r => [r.id, midOf(r.pts)])));
  assert.equal(net.junctions.length, 0);
  const W = x => roads.filter(r => (midOf(r.pts)[0] < 200) === x);
  const pick = (list, north) => list.find(r => (midOf(r.pts)[1] > 0) === north);
  const [wN, wS, eN, eS] = [pick(W(true), true), pick(W(true), false), pick(W(false), true), pick(W(false), false)];
  for (const r of [wN, wS, eN, eS]) { assert.ok(r); assert.equal(r.oneway, true); }
  // phía Bắc đi về Tây: đoạn Đông kết thúc ở x = 200, đoạn Tây bắt đầu ở x = 200 → cùng mã nút
  assert.ok(eN.pts[0][0] > eN.pts.at(-1)[0] && wN.pts[0][0] > wN.pts.at(-1)[0]);
  assert.ok(eN.nodes.at(-1) != null);
  assert.equal(eN.nodes.at(-1), wN.nodes[0]);
  // phía Nam đi về Đông
  assert.ok(wS.pts[0][0] < wS.pts.at(-1)[0] && eS.pts[0][0] < eS.pts.at(-1)[0]);
  assert.equal(wS.nodes.at(-1), eS.nodes[0]);
  assert.notEqual(wS.nodes.at(-1), wN.nodes[0]);
  // đầu cụt (bậc 1) → null
  assert.equal(wN.nodes.at(-1), null); assert.equal(eN.nodes[0], null);
});

test('(c) tim nằm trọn trong hào (0 lòng đường) → không có lòng đường, vẫn có mặt nước', () => {
  const nen = { duong: fc([line([[0, 0], [300, 0]], { logioi: 30 })]), longDuong: [], nuoc: fc([]) };
  const net = buildRoadNet({ nen, lots: [], hienTrang: { dai: [{ tim: 0, loai: 'nuoc', lech: [-10, 10] }] }, proj, areaRing: box(-100, -100, 400, 100), warn: quiet });
  assert.equal(net.roads.length, 0);
  assert.equal(net.stats.lanes, 0);
  assert.ok(net.stats.edges >= 1);
  near(areaOf(net.waters), 20 * 300, 0.05 * 6000);
});

test('(d) hienTrang.dai cho tim không có → warn đúng một lần, không ném', () => {
  const duAn = fx('du-an.json'), nen = fx('nen.json'), lo = fx('lo.json');
  const pr = makeEllipsoidProjection(duAn.goc.lat, duAn.goc.lon);
  const areaRing = nen.ranh.coordinates[0].map(([lon, lat]) => pr.toXY(lon, lat)).slice(0, -1);
  const msgs = [];
  let net;
  assert.doesNotThrow(() => {
    net = buildRoadNet({ nen, lots: lo.lo, hienTrang: { dai: [{ tim: 99, loai: 'nuoc', lech: [-5, 5] }] }, proj: pr, areaRing, warn: m => msgs.push(m) });
  });
  assert.equal(msgs.length, 1, msgs.join(' | '));
  assert.equal(net.waters.length, 0);
});

test('(e) cạnh nối đầu hở vẽ ngược chiều tim gốc → lòng đường vẫn đúng phía (lật dấu lech)', () => {
  // tim 1 vẽ từ (0,30) lên Bắc, mép x = -9 và -1 → một lòng lệch trái (x ≈ -5); đầu (0,30) hở 30 m tới tim 0 → nối
  const nen = {
    duong: fc([line([[-300, 0], [300, 0]], { logioi: 20 }), line([[0, 30], [0, 300]])]),
    longDuong: [line([[-9, 30], [-9, 310]]), line([[-1, 30], [-1, 310]])],
    nuoc: fc([]),
  };
  const net = buildRoadNet({ nen, lots: [], hienTrang: null, proj, areaRing: box(-500, -300, 500, 600), warn: quiet });
  assert.equal(net.stats.gapsClosed, 1);
  const branch = net.roads.filter(r => !r.connector && Math.abs(r.pts[0][0] - r.pts.at(-1)[0]) < 1);
  assert.equal(branch.length, 2, JSON.stringify(net.roads.map(r => [r.id, midOf(r.pts)])));
  for (const r of branch) near(midOf(r.pts)[0], -5, 0.5, `lòng nhánh ${r.id}`);
  // hai cạnh của nhánh gặp nhau ở (0,30) (a–a) → cùng mã nút
  const atK = r => (Math.abs(r.pts[0][1] - 30) < 1 ? r.nodes[0] : r.nodes.at(-1));
  assert.ok(atK(branch[0]) != null);
  assert.equal(atK(branch[0]), atK(branch[1]));
});

test('(f) thiếu nen.osmDuong → mọi lòng đã xây, osmRoads rỗng; lớp tuỳ chọn thiếu không ném', () => {
  const t = trucChinh({ osm: false });
  const net = buildRoadNet(t);
  assert.ok(net.roads.length > 0);
  for (const r of net.roads) assert.equal(r.built, true, r.id);
  assert.deepEqual(net.osmRoads, []);
  assert.equal(net.stats.unbuilt, 0);
  // thiếu longDuong / nuoc / lô / duong
  assert.doesNotThrow(() => buildRoadNet({ nen: { duong: t.nen.duong }, lots: [], hienTrang: undefined, proj, areaRing: t.areaRing, warn: quiet }));
  const empty = buildRoadNet({ nen: {}, lots: [], hienTrang: null, proj, areaRing: t.areaRing, warn: quiet });
  assert.deepEqual([empty.roads, empty.junctions, empty.paved, empty.greens, empty.waters, empty.osmRoads], [[], [], [], [], [], []]);
  assert.equal(empty.stats.edges, 0);
});

test('OSM ngoài hành lang → osmRoads qua parseOSM (mét cục bộ, giữ tên)', () => {
  const t = trucChinh();
  t.nen.osmDuong.features.push(line([[300, 200], [300, 550]], { id: 2, highway: 'tertiary', name: 'ĐT 338' }));
  const net = buildRoadNet(t);
  assert.equal(net.osmRoads.length, 1);
  const o = net.osmRoads[0];
  assert.equal(o.id, 2); assert.equal(o.kind, 'tertiary'); assert.equal(o.name, 'ĐT 338');
  near(o.pts[0][0], 300, 0.01); near(o.pts[0][1], 200, 0.01);
});

test('mặt phụ: vỉa hè paved #cfccc4, dải phân cách theo bề rộng, không chồng lên ngã giao', () => {
  const net = buildRoadNet(trucChinh());
  assert.ok(net.paved.some(p => p.color === '#cfccc4'));
  for (const p of [...net.paved, ...net.greens]) {
    assert.ok(Array.isArray(p.rings) && p.rings[0].length >= 3);
    if (net.greens.includes(p)) assert.equal(p.kind, 'lawn');
  }
  // không đỉnh nào của mặt phụ nằm hẳn trong một vòng ngã giao (trên mép thì được)
  const rings = net.junctions.flatMap(j => j.rings);
  assert.ok(rings.length >= 1);
  let checked = 0;
  for (const p of [...net.paved, ...net.greens]) for (const r of p.rings) for (const v of r) {
    checked++;
    for (const jr of rings) assert.ok(!strictlyInside(v, jr), `đỉnh ${v} của mặt phụ nằm trong ngã giao`);
  }
  assert.ok(checked > 0);
});

test('OSM way thiếu properties.id → mã ổn định osm<i>', () => {
  const t = trucChinh();
  t.nen.osmDuong.features.push(line([[300, 200], [300, 550]], { highway: 'tertiary', name: 'không mã' }));
  const a = buildRoadNet(t), b = buildRoadNet(t);
  assert.equal(a.osmRoads.length, 1);
  assert.equal(a.osmRoads[0].id, 'osm1');
  assert.equal(b.osmRoads[0].id, 'osm1');
});

// Nhánh tim 1 vẽ lên Bắc từ (0,30), lòng đường ở x ≈ −5 (bên TRÁI chiều vẽ tim thô → lech thô +5); đầu (0,30) hở 30 m
// tới tim 0 → cleanNetwork thêm cạnh (0,30)→(0,0) đi xuống Nam (ngược chiều tim thô). hienTrang đo theo tim THÔ.
function nhanhNguoc(hienTrang) {
  const nen = {
    duong: fc([line([[-300, 0], [300, 0]], { logioi: 20 }), line([[0, 30], [0, 300]])]),
    longDuong: [line([[-9, 30], [-9, 310]]), line([[-1, 30], [-1, 310]])],
    nuoc: fc([]),
  };
  const net = buildRoadNet({ nen, lots: [], hienTrang, proj, areaRing: box(-500, -300, 500, 600), warn: quiet });
  assert.equal(net.stats.gapsClosed, 1);
  const branch = net.roads.filter(r => !r.connector && Math.abs(r.pts[0][0] - r.pts.at(-1)[0]) < 1);
  const main = branch.filter(r => midOf(r.pts)[1] > 30), gap = branch.filter(r => midOf(r.pts)[1] < 30);
  return { net, branch, main, gap };
}

test('hienTrang.duong trên cạnh vẽ ngược tim thô: khoảng lech theo tim thô, cùng trạng thái cả hai cạnh', () => {
  // [-10,0] theo tim thô không chứa lòng (+5) → không cạnh nào bị đổi
  let r = nhanhNguoc({ duong: [{ tim: 1, lech: [-10, 0], trangThai: 'chua-xay' }] });
  assert.equal(r.main.length, 1); assert.equal(r.gap.length, 1);
  assert.equal(r.main[0].built, true); assert.equal(r.gap[0].built, true);
  // [0,10] chứa lòng → cả hai cạnh chưa xây
  r = nhanhNguoc({ duong: [{ tim: 1, lech: [0, 10], trangThai: 'chua-xay' }] });
  assert.equal(r.main[0].built, false); assert.equal(r.gap[0].built, false);
  // 'bo' [-10,0] → cả hai còn; 'bo' [0,10] → cả hai mất
  r = nhanhNguoc({ duong: [{ tim: 1, lech: [-10, 0], trangThai: 'bo' }] });
  assert.equal(r.main.length, 1); assert.equal(r.gap.length, 1);
  r = nhanhNguoc({ duong: [{ tim: 1, lech: [0, 10], trangThai: 'bo' }] });
  assert.equal(r.branch.length, 0, JSON.stringify(r.branch.map(x => x.id)));
});

test('hienTrang.dai co trên cạnh vẽ ngược tim thô: dải cắt vỉa hè cùng một phía (Tây) trên cả hai cạnh', () => {
  // dai co lech [9,14] theo tim thô (lên Bắc) = phía Tây x ∈ [−14, −9]
  const { net } = nhanhNguoc({ dai: [{ tim: 1, loai: 'co', lech: [9, 14] }] });
  const side = net.paved.filter(p => p.color === '#cfccc4').map(p => p.rings.map(r => r.concat([r[0]])));
  const areaIn = (x0, y0, x1, y1) => (side.length ? mpArea(polygonClipping.intersection(side, [[rectRing(x0, y0, x1, y1)]])) : 0);
  // cạnh nối (y 22…29, ngoài mặt giao lộ) và cạnh chính (y 40…290)
  for (const [y0, y1] of [[22, 29], [40, 290]]) {
    assert.ok(areaIn(-13.5, y0, -9.5, y1) < 0.5, `vỉa hè còn trong dải cỏ phía Tây, y ${y0}…${y1}: ${areaIn(-13.5, y0, -9.5, y1)}`);
    assert.ok(areaIn(9.5, y0, 13.5, y1) > 0.8 * 4 * (y1 - y0), `vỉa hè phía Đông bị cắt, y ${y0}…${y1}: ${areaIn(9.5, y0, 13.5, y1)}`);
  }
});

test('dải phân cách: hẹp < 3 m → paved #b9b6ae, rộng ≥ 3 m → greens lawn', () => {
  const run = (inner, outer) => {
    const nen = {
      duong: fc([line([[0, 0], [300, 0]], { logioi: 30 })]),
      longDuong: [inner, -inner, outer, -outer].map(y => line([[-10, y], [310, y]])), nuoc: fc([]),
    };
    return buildRoadNet({ nen, lots: [], hienTrang: null, proj, areaRing: box(-200, -200, 500, 200), warn: quiet });
  };
  const narrow = run(1, 8); // khe 2 m
  assert.equal(narrow.roads.length, 2);
  const med = narrow.paved.filter(p => p.color === '#b9b6ae');
  assert.ok(med.length >= 1);
  near(areaOf(med), 2 * 300, 0.1 * 600, 'diện tích dải phân cách hẹp');
  assert.equal(narrow.greens.length, 0);
  const wide = run(3, 10); // khe 6 m
  assert.equal(wide.roads.length, 2);
  assert.ok(wide.greens.length >= 1 && wide.greens.every(g => g.kind === 'lawn'));
  near(areaOf(wide.greens), 6 * 300, 0.1 * 1800, 'diện tích dải phân cách cỏ');
  assert.equal(wide.paved.filter(p => p.color === '#b9b6ae').length, 0);
});

test('(g) tất định: hai lần gọi cho kết quả như nhau (trừ stats.ms)', () => {
  const a = buildRoadNet(trucChinh()), b = buildRoadNet(trucChinh());
  a.stats.ms = b.stats.ms = 0;
  assert.deepEqual(a, b);
});

test('tim đổi mặt cắt giữa chừng: 400 m đường đôi (dải giữa là lô) + 500 m một lòng 12 m → lòng đo theo từng đoạn, không lòng mặc định', () => {
  const curbs = [
    ...[3, -3, 13, -13].map(y => line([[-10, y], [400, y]])),
    ...[6, -6].map(y => line([[400, y], [910, y]])),
  ];
  const nen = { duong: fc([line([[0, 0], [900, 0]], { logioi: 44 })]), longDuong: curbs, nuoc: fc([]) };
  const lots = [lot(-10, -3, 400, 3, 'DAT_Cayxanhchuyendung_HT'), lot(-10, 21, 910, 60), lot(-10, -60, 910, -21)];
  const net = buildRoadNet({ nen, lots, proj, areaRing: box(-300, -300, 1200, 300), warn: quiet });
  const lanes = net.roads.filter(r => !r.connector);
  assert.ok(lanes.every(r => Math.abs(r.width - 26.4) > 0.5), `còn lòng mặc định 26,4: ${lanes.map(r => r.width)}`);
  const west = lanes.filter(r => midOf(r.pts)[0] < 350), east = lanes.filter(r => midOf(r.pts)[0] > 450);
  assert.equal(west.length, 2, 'đoạn Tây: đường đôi');
  for (const r of west) { near(Math.abs(midOf(r.pts)[1]), 8, 0.6, r.id); near(r.width, 10, 0.6, r.id); assert.equal(r.oneway, true); }
  assert.equal(east.length, 1, 'đoạn Đông: một lòng');
  near(midOf(east[0].pts)[1], 0, 0.6); near(east[0].width, 12, 0.6); assert.equal(east[0].oneway, false);
  // hai đoạn nối nhau (mạng xe liền): đầu lòng Đông ở chỗ đổi mặt cắt có mã nút
  const eEnd = east[0].pts[0][0] < east[0].pts.at(-1)[0] ? east[0].nodes[0] : east[0].nodes.at(-1);
  assert.notEqual(eEnd, null);
  assert.ok(west.some(r => r.nodes[0] === eEnd || r.nodes.at(-1) === eEnd), 'lòng Tây chung mã nút với lòng Đông');
});

test('vỉa hè / dải phân cách của tim nhánh không phủ lên hào của tim khác (trục chính)', () => {
  const d = trucChinh();
  // nhánh tim 1 lộ giới 60 (vỉa hè ±30 m) cắt ngang hào ±26 của tim 0
  d.nen.duong.features[1].properties.logioi = 60;
  const net = buildRoadNet(d);
  const cl = r => r.concat([r[0]]);
  const moat = net.waters.map(w => w.rings.map(cl));
  assert.ok(moat.length > 0);
  let wet = 0;
  for (const it of [...net.paved, ...net.greens]) wet += mpArea(polygonClipping.intersection([it.rings.map(cl)], ...moat));
  assert.ok(wet < 1, `mặt lát / cỏ trên hào ${wet.toFixed(1)} m²`);
});

test('đường ngang cắt qua hào: mặt giao lộ một mảnh phủ qua hào, hào bị cắt trong mặt giao lộ, lòng đường không vắt qua hào', () => {
  const d = trucChinh();
  // nhánh tim 1 kéo qua trục xuống phía Nam (ngã tư), mép ±4 cả hai phía
  d.nen.duong.features[1] = line([[0, -400], [0, 400]], { logioi: 20 });
  d.nen.longDuong.push(line([[-4, -410], [-4, -37.5]]), line([[4, -410], [4, -37.5]]));
  d.lots[4] = lot(-520, -90, -14, -48); d.lots.push(lot(14, -90, 520, -48));
  const net = buildRoadNet(d);
  assert.equal(net.junctions.length, 1);
  const j = net.junctions[0];
  assert.equal(j.rings.length, 1, 'mặt giao lộ một mảnh');
  assert.ok(strictlyInside([0, 0], j.ring) && strictlyInside([0, 20], j.ring) && strictlyInside([0, -20], j.ring), 'mặt giao lộ phủ tim nhánh qua hào');
  const cl = r => r.concat([r[0]]);
  const moatArea = net.waters.reduce((s, w) => s + mpArea(polygonClipping.intersection([w.rings.map(cl)], [cl(j.ring)])), 0);
  assert.ok(moatArea < 1, `hào còn trong mặt giao lộ ${moatArea.toFixed(1)} m²`);
  // phần lòng đường nhánh còn vẽ (sau cắt lùi) không nằm trong hào |y| < 26
  for (const r of net.roads.filter(r => !r.connector && Math.abs(r.pts[0][0] - r.pts.at(-1)[0]) < 1)) {
    const L = Math.abs(r.pts.at(-1)[1] - r.pts[0][1]), dir = Math.sign(r.pts.at(-1)[1] - r.pts[0][1]);
    for (let s = r.trimStart; s <= L - r.trimEnd; s += 1) assert.ok(Math.abs(r.pts[0][1] + dir * s) >= 26 - 1e-6, `${r.id} vẽ trên hào tại s=${s}`);
  }
});

test('ba nhánh xiên cắt trục có hào cách nhau 45 m: mặt giao lộ chỉ đắp hào dưới nhánh, hào giữa các nhánh vẫn là nước', () => {
  // như nút Tây Sông Khoai (tim 1/2, ĐT 338, tim 3/6 cắt trục xiên, cách nhau ~45 m): mặt giao lộ đĩa r = 61,5 m không được
  // nuốt cả đoạn hào thành một tấm nhựa — chỉ dải dưới lòng nhánh (+3 m mỗi bên) được đắp
  const d = trucChinh();
  const br = x => line([[x - 240, -400], [x + 240, 400]], { logioi: 20 });
  d.nen.duong.features = [d.nen.duong.features[0], br(-45), br(0), br(45)];
  d.nen.longDuong = d.nen.longDuong.slice(0, 12);
  d.lots = d.lots.slice(0, 2);
  d.areaRing = box(-900, -600, 900, 600);
  const net = buildRoadNet(d);
  assert.equal(net.junctions.length, 3);
  let wet = 0;
  for (let x = -100; x <= 100; x++) for (let y = -26; y <= 26; y++) if (net.waters.some(w => strictlyInside([x, y], w.rings[0]))) wet++;
  assert.ok(wet > 0.6 * 201 * 53, `hào còn ${wet} / ${201 * 53} m² quanh ba nút`);
  for (const x of [-22.5, 22.5]) {
    assert.ok(!net.junctions.some(j => j.rings.some(r => strictlyInside([x, 0], r))), `mặt giao lộ phủ hào giữa hai nhánh x=${x}`);
    assert.ok(net.waters.some(w => strictlyInside([x, 0], w.rings[0])), `(${x},0) không còn là hào`);
  }
  // mỗi nhánh có mặt giao lộ phủ qua hào (đắp), không vắt cầu
  for (const x of [-45, 0, 45]) assert.ok(net.junctions.some(j => j.rings.some(r => strictlyInside([x + 0.6 * 15, 15], r))), `nhánh x=${x} không có mặt giao lộ qua hào`);
});
