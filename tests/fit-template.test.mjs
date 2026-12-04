// Khớp mẫu GLB vào lô (scripts/saban/fit-template-lib.mjs thuần + fit-template.mjs với gltf-transform).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Document, Logger, NodeIO } from '@gltf-transform/core';
import { fitPlacement, buildSite, fenceLine, insetRing, lotEdges, makeXf, factoryClassesFor, treeSpacingOf } from '../scripts/saban/fit-template-lib.mjs';
import { fitTemplateGlb, getIO, analyzeTemplate } from '../scripts/saban/fit-template.mjs';
import { inspectGlb } from '../server/models.mjs';
import { addBox, toGlb } from './helpers/make-glb.mjs';
import { distToSegment, pointInPolygon } from '../src/geo.js';

const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const near = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≠ ${b} (±${eps})`);
const angDiff = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);

/**
 * Mẫu giả lập kiểu xưởng mẫu: lô 100 × 150 (gốc tây-nam, mặt tiền phía Nam = +z), buildings: xưởng 60×80 ở giữa, văn phòng 20×10 sát
 * mặt tiền, nhà phụ 10×10 sát góc đông-bắc (dễ bị cắt); site: ground, paving_and_parking, fence_and_gate (cổng x 40..60), trees (6 cây).
 */
async function makeTemplate({ W = 100, D = 150 } = {}) {
  const doc = new Document();
  doc.setLogger(new Logger(Logger.Verbosity.SILENT));
  const buf = doc.createBuffer();
  const box = (name, x0, y0, w, d, h) => doc.createNode(name).setMesh(addBox(doc, buf, [w, h, d], name)).setTranslation([x0, 0, -(y0 + d)]).setExtras({ ma: name });
  const buildings = doc.createNode('buildings')
    .addChild(box('factory_building_01', 20, 30, 60, 80, 12))
    .addChild(box('office_building_01', 10, 10, 20, 10, 9))
    .addChild(box('aux_house_01', W - 12, D - 12, 10, 10, 4));
  const ground = doc.createNode('ground').setMesh(addBox(doc, buf, [W + 12, 1, D + 12], 'ground')).setTranslation([-6, -1, -(D + 6)]);
  const paving = doc.createNode('paving_and_parking').setMesh(addBox(doc, buf, [W - 2, 0.1, D - 20], 'paving')).setTranslation([1, 0, -(D - 10)]);
  // rào: hai đoạn mặt tiền (chừa cổng 40..60) + ba cạnh còn lại
  const fence = doc.createNode('fence_and_gate');
  const seg = (n, x0, y0, w, d) => fence.addChild(doc.createNode(n).setMesh(addBox(doc, buf, [w, 2.5, d], n)).setTranslation([x0, 0, -(y0 + d)]));
  seg('f1', 0, 0, 40, 0.2); seg('f2', 60, 0, 40, 0.2); seg('f3', 0, D - 0.2, W, 0.2); seg('f4', 0, 0, 0.2, D); seg('f5', W - 0.2, 0, 0.2, D);
  const treeMesh = addBox(doc, buf, [2, 6, 2], 'tree_template');
  const trees = doc.createNode('trees');
  [[4, 4], [14, 4], [90, 4], [4, 140], [50, 70], [96, 140]].forEach(([x, y], i) => trees.addChild(doc.createNode(`tree_${String(i + 1).padStart(3, '0')}`).setMesh(treeMesh).setTranslation([x, 0, -y])));
  const site = doc.createNode('site').addChild(fence).addChild(ground).addChild(paving).addChild(trees);
  const fac = doc.createNode('factory').addChild(buildings).addChild(site);
  const top = doc.createNode('factory_template_T').setExtras({ lot_size_m: `${W} x ${D}`, origin: 'goc tay nam lo; mat tien huong nam' }).addChild(fac);
  doc.createScene('s').addChild(top);
  return toGlb(doc);
}

const readDoc = async buf => { const io = await getIO(); return io.readBinary(buf); };
const nodeByName = (doc, n) => doc.getRoot().listNodes().find(x => x.getName() === n);
const accData = node => node.getMesh().listPrimitives().map(p => Array.from(p.getAttribute('POSITION').getArray()).join(',') + '|' + Array.from(p.getIndices()?.getArray() ?? []).join(','));
const worldPts = (doc, name) => {
  const n = nodeByName(doc, name), M = n.getWorldMatrix(), out = [];
  n.traverse(k => { const m = k.getMesh(); if (!m) return; const W = k.getWorldMatrix(); for (const p of m.listPrimitives()) { const a = p.getAttribute('POSITION'); for (let i = 0; i < a.getCount(); i++) { const [x, y, z] = a.getElement(i, []); out.push([W[0] * x + W[4] * y + W[8] * z + W[12], W[1] * x + W[5] * y + W[9] * z + W[13], W[2] * x + W[6] * y + W[10] * z + W[14]]); } } });
  void M;
  return out;
};

// lô 140 × 200 (dư cho lõi), ở gốc; đường ở một phía
const LOT = { ma: 'CN-T-01', rings: [rect(0, 0, 140, 200)] };
const roadAt = side => ({
  N: [{ pts: [[-50, 215], [190, 215]], width: 20 }], S: [{ pts: [[-50, -15], [190, -15]], width: 20 }],
  E: [{ pts: [[155, -50], [155, 250]], width: 20 }], W: [{ pts: [[-15, -50], [-15, 250]], width: 20 }],
})[side];

test('lotEdges: chữ nhật 140×200 → 4 cạnh, xoay của cạnh Nam = 0, Bắc = 180, Đông = 270? (mặt tiền nhìn ra ngoài)', () => {
  const E = lotEdges(rect(0, 0, 140, 200));
  const byN = Object.fromEntries(E.edges.map(e => [`${Math.round(e.n[0])},${Math.round(e.n[1])}`, e.xoay]));
  near(byN['0,-1'], 0, 1e-6, 'Nam'); near(byN['0,1'], 180, 1e-6, 'Bắc');
  // mặt tiền nhìn Đông (1,0): (−sinθ, −cosθ) = (1, 0) → θ = 270
  near(byN['1,0'], 270, 1e-6, 'Đông'); near(byN['-1,0'], 90, 1e-6, 'Tây');
});

test('fitTemplateGlb: lõi giữ nguyên từng byte (accessor + tên + extras); mặt tiền ra đường ở cả 4 phía', async () => {
  const tpl = await makeTemplate();
  const src = await readDoc(tpl);
  for (const [side, want] of [['S', 0], ['N', 180], ['E', 270], ['W', 90]]) {
    const r = await fitTemplateGlb(tpl, LOT, roadAt(side), { mauGoc: 'T' });
    assert.ok(r.ok, `${side}: ${r.lyDo}`);
    assert.ok(angDiff(r.extras.xoay, want) < 1e-6, `${side}: xoay ${r.extras.xoay} ≠ ${want}`);
    assert.equal(r.extras.tiLe, 1, `${side}: không thu nhỏ khi lõi vừa`);
    const out = await readDoc(r.buf);
    for (const n of ['factory_building_01', 'office_building_01']) {
      const a = nodeByName(src, n), b = nodeByName(out, n);
      assert.ok(b, `${side}: còn ${n}`);
      assert.deepEqual(accData(b), accData(a), `${side}: hình học ${n} y hệt`);
      assert.deepEqual(b.getExtras(), a.getExtras(), `${side}: extras ${n}`);
      assert.deepEqual(b.getTranslation(), a.getTranslation(), `${side}: dời nút ${n} không đổi (phép đặt nằm ở nút gốc)`);
    }
    assert.ok(nodeByName(out, 'buildings') && nodeByName(out, 'site'), 'giữ cấu trúc buildings/site');
    assert.equal(nodeByName(out, 'fence_and_gate'), undefined, 'rào cũ bỏ');
    assert.ok(nodeByName(out, 'fence') && nodeByName(out, 'ground'), 'rào mới + nền mới');
    // cổng (tâm) nằm trên cạnh lô phía đường
    const g = r.site.gate;
    const dist = { S: g[1], N: 200 - g[1], E: 140 - g[0], W: g[0] }[side];
    assert.ok(dist < 1, `${side}: cổng sát cạnh phía đường (${dist.toFixed(2)} m)`);
    assert.doesNotThrow(() => inspectGlb(r.buf), `${side}: inspectGlb`);
    assert.equal(r.extras.nguon, 'khop-lo-tu-dong');
  }
});

test('fitTemplateGlb: rào bám ranh lô (mọi đỉnh ≤ 0,5 m tới ranh), cây ngoài lô bỏ, nền nằm trong lô', async () => {
  const tpl = await makeTemplate();
  // lô xiên 20°, hơi nhỏ ở cạnh: cây mẫu sát rào phía Đông sẽ ra ngoài
  const t = 20 * Math.PI / 180, R = ([x, y]) => [x * Math.cos(t) - y * Math.sin(t) + 500, x * Math.sin(t) + y * Math.cos(t) + 300];
  const ring = rect(0, 0, 120, 190).map(R);
  const r = await fitTemplateGlb(tpl, { ma: 'CN-T-02', rings: [ring] }, [{ pts: [R([-50, -14]), R([200, -14])], width: 16 }]);
  assert.ok(r.ok, r.lyDo);
  const out = await readDoc(r.buf);
  const toLocal = p => [p[0] + r.origin[0], -p[2] + r.origin[1]];
  const fencePts = worldPts(out, 'fence').map(toLocal);
  assert.ok(fencePts.length > 20);
  const dEdge = ([x, y]) => Math.min(...ring.map((a, i) => distToSegment(x, y, a[0], a[1], ring[(i + 1) % 4][0], ring[(i + 1) % 4][1])));
  const worst = Math.max(...fencePts.map(dEdge));
  assert.ok(worst <= 0.5, `đỉnh rào xa ranh nhất ${worst.toFixed(3)} m`);
  for (const p of worldPts(out, 'ground').map(toLocal)) assert.ok(pointInPolygon(p[0], p[1], [ring]) || dEdge(p) < 0.01, 'nền trong lô');
  // mọi cây (giữ + mới) trong lô
  const tn = nodeByName(out, 'trees');
  for (const k of tn.listChildren()) { const W = k.getWorldMatrix(); const [x, y] = toLocal([W[12], 0, W[14]]); assert.ok(pointInPolygon(x, y, [ring]), `cây ${k.getName()} trong lô`); }
  assert.ok(r.site.newTrees.length > 10, 'có cây mới dọc rào');
  // cổng phía đường (cạnh y' = 0 sau xoay)
  const gl = [r.site.gate[0] - 500, r.site.gate[1] - 300], back = [gl[0] * Math.cos(-t) - gl[1] * Math.sin(-t), gl[0] * Math.sin(-t) + gl[1] * Math.cos(-t)];
  assert.ok(back[1] < 1, `cổng ở cạnh phía đường (y' = ${back[1].toFixed(2)})`);
  // nền/sân dựng lại dùng vật liệu riêng màu trung tính đậm vừa (cỏ #6f9a4f, bê tông #9a9a96), không vân — mái trắng nổi lên
  const matOf = name => nodeByName(out, name).getMesh().listPrimitives()[0].getMaterial();
  const toSrgb = c => Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
  const hexOf = m => '#' + m.getBaseColorFactor().slice(0, 3).map(c => toSrgb(c).toString(16).padStart(2, '0')).join('');
  assert.equal(matOf('ground').getName(), 'khop_lo_co');
  assert.equal(hexOf(matOf('ground')), '#6f9a4f');
  assert.equal(matOf('ground').getBaseColorTexture(), null);
  assert.equal(matOf('paving').getName(), 'khop_lo_san_be_tong');
  assert.equal(hexOf(matOf('paving')), '#9a9a96');
});

test('fitPlacement: nhà phụ thừa (ra ngoài lô) bị bỏ, không thu nhỏ; chỉ thu nhỏ đều khi lõi chính không lọt', async () => {
  const doc = await readDoc(await makeTemplate());
  const info = analyzeTemplate(doc);
  // lô 100 × 125: xưởng (30..110) + lùi 6 vẫn lọt, nhà phụ ở góc 138..148 → ra ngoài → bỏ
  const f1 = fitPlacement(info, { rings: [rect(0, 0, 100, 125)] }, roadAt('S'));
  assert.ok(f1.ok);
  assert.equal(f1.s, 1);
  assert.deepEqual(f1.bo.nha, ['aux_house_01']);
  assert.ok(f1.keep.has('factory_building_01') && f1.keep.has('office_building_01'));
  // lô 60 × 80: xưởng 60 × 80 + lùi 6 không lọt → thu nhỏ đều ≥ 0,6
  const f2 = fitPlacement(info, { rings: [rect(0, 0, 66, 100)] }, roadAt('S'));
  assert.ok(f2.ok, f2.lyDo);
  assert.ok(f2.s < 1 && f2.s >= 0.6, `tiLe ${f2.s}`);
  // quá nhỏ → bỏ qua có lý do
  const f3 = fitPlacement(info, { rings: [rect(0, 0, 30, 40)] }, roadAt('S'));
  assert.equal(f3.ok, false);
  assert.match(f3.lyDo, /không lọt lô/);
  // tất định
  assert.deepEqual(fitPlacement(info, { rings: [rect(0, 0, 66, 100)] }, roadAt('S')).s, f2.s);
});

test('fenceLine: cổng 14 m ở điểm gần cổng mẫu, polyline đi vòng còn lại', () => {
  const f = fenceLine(rect(0, 0, 100, 100), [50, -3], { inset: 0.3, width: 14 });
  near(Math.hypot(f.gate0[0] - f.gate1[0], f.gate0[1] - f.gate1[1]), 14, 0.01);
  near(f.center[1], 0.3, 1e-6);
  let L = 0; for (let i = 1; i < f.pts.length; i++) L += Math.hypot(f.pts[i][0] - f.pts[i - 1][0], f.pts[i][1] - f.pts[i - 1][1]);
  near(L, 4 * 99.4 - 14, 0.05, 'chu vi trừ cổng');
});

test('insetRing / factoryClassesFor / treeSpacingOf / makeXf', () => {
  const r = insetRing(rect(0, 0, 10, 10), 1);
  assert.deepEqual(r.map(p => p.map(v => Math.round(v * 1e6) / 1e6)), [[1, 1], [9, 1], [9, 9], [1, 9]]);
  assert.deepEqual(factoryClassesFor('CN-L-03'), ['L', 'M', 'S']);
  assert.deepEqual(factoryClassesFor('HT-01'), []);
  assert.equal(treeSpacingOf([{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 18, y: 0 }]), 9);
  const xf = makeXf({ xoay: 90, s: 2, ox: 10, oy: 5 });
  // mặt tiền (Nam, (0,−1)) sau xoay 90° nhìn Tây (−1, 0)
  const d = xf.dir([0, -1]); near(d[0], -1, 1e-9); near(d[1], 0, 1e-9);
  const p = xf.fwd([3, 4]), q = xf.inv(p); near(q[0], 3, 1e-9); near(q[1], 4, 1e-9);
});

test('fitTemplateGlb trên mẫu thật (models/factory_template_S.glb, nếu có): giữ tên nút lõi, inspectGlb đạt', async t => {
  const fs = await import('node:fs/promises');
  let buf;
  try { buf = await fs.readFile(new URL('../models/factory_template_S.glb', import.meta.url)); } catch { t.skip('không có models/'); return; }
  const r = await fitTemplateGlb(buf, { ma: 'CN-S-T', rings: [rect(0, 0, 120, 170)] }, roadAt('S'));
  assert.ok(r.ok, r.lyDo);
  const out = await readDoc(r.buf), src = await readDoc(buf);
  for (const n of ['factory_building_01', 'office_building_01', 'guard_house_01', 'covered_walkway_01', 'utility_yard_01']) {
    assert.ok(nodeByName(out, n), `còn ${n}`);
    assert.deepEqual(accData(nodeByName(out, n).getMesh() ? nodeByName(out, n) : nodeByName(out, n).listChildren().find(c => c.getMesh())),
      accData(nodeByName(src, n).getMesh() ? nodeByName(src, n) : nodeByName(src, n).listChildren().find(c => c.getMesh())), `hình học ${n}`);
  }
  assert.doesNotThrow(() => inspectGlb(r.buf));
  void NodeIO;
});

test('planFitJobs: CN có khảo sát → không GLB; CN không khảo sát → xưởng theo hạng rồi hạng nhỏ hơn; lô đặc biệt; sân bóng lô lớn nhất trước', async () => {
  const { planFitJobs, assetByName, fittedName, isGeneratedName } = await import('../scripts/saban/fit-template-lib.mjs');
  const lots = [
    { id: 'a', ma: 'CN-XL-11', chiTieu: {} }, { id: 'b', ma: 'CN-M-05', chiTieu: {} }, { id: 'c', ma: 'HT-08', chiTieu: {} },
    { id: 'd', ma: 'CX-01', chiTieu: { phanLop: 'DAT_HTXH_CayxanhCC_HT' } }, { id: 'e', ma: 'CX-02', chiTieu: { phanLop: 'DAT_HTXH_CayxanhCC_HT' } },
    { id: 'f', ma: 'CN-S-01', chiTieu: {} }, { id: 'g', ma: 'CXCD-1', chiTieu: { phanLop: 'DAT_Cayxanhchuyendung_HT' } },
  ];
  const area = { d: 100, e: 300 };
  const { jobs, skipped } = planFitJobs(lots, { surveyedLots: new Set(['CN-XL-11']), occupied: new Set(['CN-S-01']), lotArea: l => area[l.id] || 0 });
  assert.deepEqual(jobs.map(j => `${j.kind}:${j.ma}:${j.tries.join('/')}`), [
    'dac-biet:HT-08:Trạm biến áp 110 kV số 1', 'xuong:CN-M-05:Xưởng mẫu M/Xưởng mẫu S', 'san-bong:CX-02:Sân bóng đá 7 người', 'san-bong:CX-01:Sân bóng đá 7 người',
  ]);
  assert.deepEqual(skipped, [{ ma: 'CN-S-01', lyDo: 'lô đã có công trình đặt tay' }]);
  const lib = [{ ten: 'Xưởng mẫu M (150×200 m)' }, { ten: 'Xưởng mẫu M · văn phòng (demo)' }, { ten: 'Xưởng mẫu M — CN-M-05' }];
  assert.equal(assetByName(lib, 'Xưởng mẫu M'), lib[0]);
  assert.equal(fittedName('Xưởng mẫu M (150×200 m)', 'CN-M-05'), 'Xưởng mẫu M — CN-M-05');
  assert.ok(isGeneratedName('Xưởng mẫu M — CN-M-05') && isGeneratedName('Khối xưởng CN-S-01 (demo)') && isGeneratedName('Trạm biến áp 110 kV số 1 — HT-08'));
  assert.ok(!isGeneratedName('Xưởng mẫu M (150×200 m)') && !isGeneratedName('Trạm biến áp 110 kV số 1'));
});

test('fitTemplateGlb + duongNoiBo: nút site/internal_road (extras rong_m/kieu), lõi y hệt, cây không trên đường, sân không chồng đường', async () => {
  const { inMp, overlapWithRings, mpArea } = await import('../src/saban/duong-noi-bo.js');
  const polygonClipping = (await import('polygon-clipping')).default;
  const tpl = await makeTemplate();
  const src = await readDoc(tpl);
  const lot = rect(0, 0, 140, 200);
  const r = await fitTemplateGlb(tpl, { ma: 'CN-M-T', rings: [lot] }, roadAt('S'), { mauGoc: 'T', duongNoiBo: 7 });
  assert.ok(r.ok, r.lyDo);
  const out = await readDoc(r.buf);
  const road = nodeByName(out, 'internal_road');
  assert.ok(road, 'có internal_road');
  assert.equal(road.getParentNode().getName(), 'site', 'nằm trong site');
  const ex = road.getExtras();
  // văn phòng mẫu cách rào mặt tiền 10 m < 3 (cỏ) + 7 (đường) + 3 (hở) → vòng thu hẹp (bậc b), vẫn kín
  assert.equal(ex.kieu, 'vong'); assert.ok(ex.rong_m >= 4 && ex.rong_m <= 7, `rộng ${ex.rong_m}`); assert.equal(ex.nguon, 'khop-lo-tu-dong');
  assert.equal(r.extras.duong_noi_bo.kieu, 'vong');
  // vật liệu nhựa #606264
  const m = road.getMesh().listPrimitives()[0].getMaterial();
  assert.equal(m.getName(), 'khop_lo_duong_noi_bo');
  // lõi giữ nguyên
  for (const n of ['factory_building_01', 'office_building_01']) assert.deepEqual(accData(nodeByName(out, n)), accData(nodeByName(src, n)), n);
  // mặt đường: cao trên sân (0,1) — cao đỉnh 0,13
  const ys = worldPts(out, 'internal_road').map(p => p[1]);
  assert.ok(Math.min(...ys) > 0.11 && Math.max(...ys) < 0.15, `cao ${Math.min(...ys)}..${Math.max(...ys)}`);
  // hình học đường: trong lô, cách ranh ≥ 3 m (trừ đường vào), không đè nhà lõi
  const plan = r.site.road;
  assert.ok(mpArea(polygonClipping.difference(plan.road, [[[...lot, lot[0]]]])) < 0.01);
  assert.ok(overlapWithRings(plan.road, r.coreRings) < 0.5, 'đường ∩ nhà < 0,5 m²');
  // sân bê tông không chồng đường
  if (r.site.paving.length) assert.ok(mpArea(polygonClipping.intersection(r.site.paving, plan.road)) < 0.5, 'sân trừ đường');
  // cây: trong lô, không trên đường, không trong nhà
  const toLocal = p => [p[0] + r.origin[0], -p[2] + r.origin[1]];
  const tn = nodeByName(out, 'trees');
  let verge = 0;
  for (const k of tn.listChildren()) {
    const W = k.getWorldMatrix(); const [x, y] = toLocal([W[12], 0, W[14]]);
    assert.ok(pointInPolygon(x, y, [lot]), `cây ${k.getName()} trong lô`);
    assert.ok(!inMp(x, y, plan.road), `cây ${k.getName()} không trên đường`);
    for (const c of r.coreRings) assert.ok(!pointInPolygon(x, y, [c]), 'cây không trong nhà');
    if (Math.min(x, y, 140 - x, 200 - y) < 3) verge++;
  }
  assert.ok(verge > 30, `cây trên dải cỏ: ${verge}`);
  assert.doesNotThrow(() => inspectGlb(r.buf));
  // mật độ: đáy (coreRings → thuocTinh.day) chỉ gồm khối lõi — không tính đường nội bộ
  assert.equal(r.coreRings.length, r.keptCore.length);
  const coreA = r.coreRings.reduce((t, c) => t + Math.abs(c.reduce((a, p, i) => a + p[0] * c[(i + 1) % c.length][1] - c[(i + 1) % c.length][0] * p[1], 0) / 2), 0);
  const r0b = await fitTemplateGlb(tpl, { ma: 'CN-M-T', rings: [lot] }, roadAt('S'), { mauGoc: 'T' });
  const coreB = r0b.coreRings.reduce((t, c) => t + Math.abs(c.reduce((a, p, i) => a + p[0] * c[(i + 1) % c.length][1] - c[(i + 1) % c.length][0] * p[1], 0) / 2), 0);
  near(coreA, coreB, 1e-6, 'đáy lõi y hệt khi bật/tắt đường nội bộ');
  // tắt (mặc định) → không có nút
  const r0 = await fitTemplateGlb(tpl, { ma: 'CN-M-T', rings: [lot] }, roadAt('S'), { mauGoc: 'T' });
  assert.equal(nodeByName(await readDoc(r0.buf), 'internal_road'), undefined);
});

test('fitTemplateGlb + duongNoiBo trên mẫu thật (models/, nếu có): lõi y hệt, inspectGlb đạt, đường không đè nhà', async t => {
  const fs = await import('node:fs/promises');
  const { overlapWithRings } = await import('../src/saban/duong-noi-bo.js');
  for (const [f, w, L] of [['factory_template_S', 6, rect(0, 0, 120, 170)], ['factory_template_XL', 9, rect(0, 0, 330, 430)]]) {
    let buf;
    try { buf = await fs.readFile(new URL(`../models/${f}.glb`, import.meta.url)); } catch { t.skip('không có models/'); return; }
    const r = await fitTemplateGlb(buf, { ma: 'CN-T', rings: [L] }, roadAt('S'), { duongNoiBo: w });
    assert.ok(r.ok, r.lyDo);
    assert.ok(['vong', 'chu-U'].includes(r.extras.duong_noi_bo.kieu), `${f}: ${r.extras.duong_noi_bo.kieu}`);
    assert.ok(overlapWithRings(r.site.road.road, r.coreRings) < 0.5, `${f}: đường ∩ nhà`);
    const out = await readDoc(r.buf), src = await readDoc(buf);
    for (const n of r.keptCore) {
      const a = nodeByName(src, n), b = nodeByName(out, n);
      const pick = x => (x.getMesh() ? x : x.listChildren().find(c => c.getMesh()));
      if (pick(a)) assert.deepEqual(accData(pick(b)), accData(pick(a)), `${f}: ${n}`);
    }
    assert.doesNotThrow(() => inspectGlb(r.buf));
  }
});
