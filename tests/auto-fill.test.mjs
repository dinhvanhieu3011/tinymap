// Tự điền trang demo (scripts/saban/auto-fill-lib.mjs thuần + auto-fill.mjs qua HTTP thật).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, Logger } from '@gltf-transform/core';
import {
  orientedRectOf, packLot, framesOf, insideShare, rectInfo, rectsOverlap, sampleAlong, lampXoay, splitTagged, planFill,
  mergeConfig, footprintAt, NGUON, thin, fitScale, blockItem, blockName, convexHull,
} from '../scripts/saban/auto-fill-lib.mjs';
import { insetToCoverage, setbackOf, simplifyRing, massingParams, lotClass } from '../scripts/saban/massing.mjs';
import { buildTreeDoc, buildLampDoc, buildTreeGlb, buildLampGlb, buildBlockDoc, buildBlockGlb, earClip } from '../scripts/saban/make-demo-models.mjs';
import { demoModelsToRemove } from '../scripts/saban/auto-fill.mjs';
import { lotToLocal, ringIntersectionArea, footprintOf } from '../src/saban/lots.js';
import { makeEllipsoidProjection } from '../src/saban/proj.js';
import { ringArea, pointInPolygon } from '../src/geo.js';

const near = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≠ ${b} (±${eps})`);
const ID = { toXY: (x, y) => [x, y], toLL: (x, y) => [x, y] };
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const lotOf = (rings, id = 'L') => lotToLocal({ id, geom: { type: 'Polygon', coordinates: rings } }, ID);
const rot = (ring, deg) => { const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t); return ring.map(([x, y]) => [x * c - y * s, x * s + y * c]); };
const bboxOf = (w, d, h = 10) => ({ x: w, y: h, z: d, min: [0, 0, -d], max: [w, h, 0] });
const M = { id: 'mh-M', ten: 'Xưởng mẫu M', loai: 'cong-trinh', bbox: bboxOf(150, 200) };
const OPTS = { front: 12, side: 8, gap: 15, minInside: 0.98, cap: 0.55 };
const mpOf = ll => ll.rings.map(part => part.map(r => [...r, r[0]]));

// ───── hình chữ nhật có hướng ─────
test('orientedRectOf: chữ nhật xoay 30° → cạnh 300 × 200, hướng cạnh dài 60° từ Bắc', () => {
  const r = orientedRectOf(rot(rect(0, 0, 300, 200).slice(0, 4), 30));
  near(Math.max(r.lenU, r.lenV), 300, 1e-6);
  near(Math.min(r.lenU, r.lenV), 200, 1e-6);
  near(r.angle, 60, 1e-6, 'cạnh dài theo hướng (cos30, sin30) = 60° từ Bắc');
  assert.ok(ringArea(r.corners) > 0, 'góc CCW');
});

test('orientedRectOf: hình chữ L → bao 200 × 100 thẳng trục', () => {
  const L = [[0, 0], [200, 0], [200, 40], [60, 40], [60, 100], [0, 100]];
  const r = orientedRectOf(L);
  near(r.lenU * r.lenV, 20000, 1e-6);
  near(Math.max(r.lenU, r.lenV), 200, 1e-6);
});

// ───── xếp xưởng ─────
function checkItems(ll, items, cover) {
  const mp = mpOf(ll);
  for (const it of items) assert.ok(insideShare(it.ring, mp) >= 0.98 - 1e-9, `đáy trong lô ≥ 98 % (${insideShare(it.ring, mp)})`);
  const R = items.map(it => rectInfo(it.ring));
  for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) assert.ok(!rectsOverlap(R[i], R[j], 0), `công trình ${i} và ${j} không chồng nhau`);
  const area = Math.abs(ringArea(ll.rings[0][0])) - ll.rings[0].slice(1).reduce((s, h) => s + Math.abs(ringArea(h)), 0);
  const fp = items.reduce((s, it) => s + Math.abs(ringArea(it.ring)), 0);
  assert.ok(fp / area <= 0.55 + 1e-9, `phủ ${fp / area} ≤ 55 %`);
  if (cover !== undefined) near(cover, fp / area, 1e-9);
}

test('packLot: lô 300×200 với mẫu M (150×200) → 1 xưởng, mặt tiền ra cạnh dài/đường, trong lô, phủ ≤ 55 %', () => {
  const ll = lotOf([rect(0, 0, 300, 200)]);
  const r = packLot(ll, [{ asset: M, id: M.id }], OPTS);
  assert.equal(r.items.length, 1);
  checkItems(ll, r.items, r.cover);
  assert.equal(r.items[0].xoay % 90, 0, 'xoay bội 90° so với cạnh lô thẳng trục');
});

test('packLot: lô 600×200 → 2 xưởng M, cách nhau ≥ 15 m, không chồng', () => {
  const ll = lotOf([rect(0, 0, 600, 200)]);
  const r = packLot(ll, [{ asset: M, id: M.id }], OPTS);
  assert.equal(r.items.length, 2);
  checkItems(ll, r.items, r.cover);
  const [a, b] = r.items.map(it => rectInfo(it.ring));
  assert.ok(!rectsOverlap(a, b, 15 - 1e-6), 'khoảng cách giữa hai xưởng ≥ 15 m');
});

test('packLot: lô xoay 25° → xưởng thẳng hàng cạnh lô (xoay ≡ 25° hoặc 25 ± 90°…)', () => {
  const ll = lotOf([[...rot(rect(0, 0, 600, 200).slice(0, 4), 25), rot([[0, 0]], 25)[0]]]);
  const r = packLot(ll, [{ asset: M, id: M.id }], OPTS);
  assert.equal(r.items.length, 2);
  checkItems(ll, r.items);
  for (const it of r.items) { const k = ((it.xoay - (90 - 25)) % 90 + 90) % 90; assert.ok(k < 1e-6 || 90 - k < 1e-6, `xoay ${it.xoay}`); }
});

test('packLot: lô có lỗ — xưởng không nằm trong lỗ', () => {
  // lô 400×260, lỗ 120×120 giữa nửa trái
  const ll = lotOf([rect(0, 0, 400, 260), rect(40, 70, 160, 190).reverse()]);
  const r = packLot(ll, [{ asset: M, id: M.id }], OPTS);
  assert.ok(r.items.length >= 1);
  checkItems(ll, r.items);
  const hole = rectInfo(rect(40, 70, 160, 190).slice(0, 4));
  for (const it of r.items) assert.ok(!rectsOverlap(rectInfo(it.ring), hole, 0), 'không đè lỗ');
});

test('packLot: mẫu không vừa → bỏ qua có lý do; tất định (hai lần như nhau)', () => {
  const small = lotOf([rect(0, 0, 120, 120)]);
  const r0 = packLot(small, [{ asset: M, id: M.id }], OPTS);
  assert.equal(r0.items.length, 0);
  assert.ok(r0.lyDo);
  const ll = lotOf([rect(0, 0, 640, 470)]);
  const a = packLot(ll, [{ asset: M, id: M.id }], OPTS), b = packLot(ll, [{ asset: M, id: M.id }], OPTS);
  assert.deepEqual(a.items.map(i => [i.x, i.y, i.xoay]), b.items.map(i => [i.x, i.y, i.xoay]));
});

test('packLot: mặt tiền quay về tim đường gần nhất', () => {
  const ll = lotOf([rect(0, 0, 300, 300)]);
  const roadIdx = { dist: (x, y) => Math.abs(x - 320) }; // đường chạy Bắc–Nam ở phía Đông lô
  const r = packLot(ll, [{ asset: M, id: M.id }], { ...OPTS, roadIdx, radius: 150 });
  assert.equal(r.items.length, 1);
  near(r.items[0].xoay, 270, 1e-6, 'mẫu mặt tiền Nam ở xoay 0 → quay 270° (chiều kim đồng hồ) để nhìn ra Đông');
});

test('footprintAt khớp đáy mẫu xoay quanh gốc tây-nam', () => {
  const r = footprintAt(0, 0, 90, bboxOf(10, 20));
  const xs = r.map(p => p[0]), ys = r.map(p => p[1]);
  near(Math.max(...xs) - Math.min(...xs), 20, 1e-9); near(Math.max(...ys) - Math.min(...ys), 10, 1e-9);
});

// ───── cây/đèn dọc đường ─────
test('sampleAlong: hàng cây 16 m hai bên, lệch đều tim đường', () => {
  const pts = sampleAlong([[0, 0], [160, 0]], 16, 10);
  assert.equal(pts.length, 20);
  const left = pts.filter(p => p.side === 1), right = pts.filter(p => p.side === -1);
  assert.equal(left.length, 10);
  for (const p of left) near(p.y, 10, 1e-9);
  for (const p of right) near(p.y, -10, 1e-9);
  for (let i = 1; i < left.length; i++) near(left[i].x - left[i - 1].x, 16, 1e-9);
});

test('sampleAlong: đèn 40 m xen kẽ hai bên', () => {
  const pts = sampleAlong([[0, 0], [0, 400]], 40, 8, { alternate: true });
  assert.equal(pts.length, 10);
  for (let i = 1; i < pts.length; i++) { near(pts[i].y - pts[i - 1].y, 40, 1e-9); assert.notEqual(pts[i].side, pts[i - 1].side); }
});

test('lampXoay: cần đèn (+x mẫu) hướng về tim đường — đường Bắc–Nam và Đông–Tây', () => {
  const dirOf = xoay => { const t = xoay * Math.PI / 180; return [Math.cos(t), -Math.sin(t)]; }; // +x mẫu sau xoay (Đông, Bắc)
  for (const [dx, dy] of [[-1, 0], [1, 0], [0, 1], [0, -1]]) {
    const [ex, ey] = dirOf(lampXoay(dx, dy));
    near(ex, dx, 1e-6); near(ey, dy, 1e-6);
  }
});

// ───── khối theo hình lô: co đa giác tới mật độ mục tiêu ─────
const lshape = [[0, 0], [300, 0], [300, 120], [120, 120], [120, 300], [0, 300]];
const tri = [[0, 0], [320, 0], [60, 260]];
// chữ nhật 260×180 có một "gai" (đỉnh nhô ra 40 m, đáy gai 8 m) ở cạnh trên
const spike = [[0, 0], [260, 0], [260, 180], [134, 180], [130, 220], [126, 180], [0, 180]];
const CASES = [['chữ nhật 240×160', [[0, 0], [240, 0], [240, 160], [0, 160]]], ['chữ L', lshape], ['tam giác', tri], ['lô có gai', spike], ['chữ nhật xoay 33°', rot([[0, 0], [240, 0], [240, 160], [0, 160]], 33)]];

function checkBlock(name, ring, target, r) {
  assert.ok(r.ring, `${name}: có đáy (${r.lyDo})`);
  const lotA = Math.abs(ringArea(ring));
  near(r.coverage, target, 0.02, `${name}: phủ`);
  assert.ok(r.inside >= 0.995, `${name}: trong lô ${r.inside}`);
  const inter = ringIntersectionArea(r.ring, ring) / Math.abs(ringArea(r.ring));
  assert.ok(inter >= 0.995, `${name}: ringIntersectionArea trong lô ${inter}`);
  near(ringIntersectionArea(r.ring, ring) / lotA, r.coverage, 1e-6, `${name}: coverage = giao / lô`);
  assert.ok(setbackOf(r.ring, [ring]) >= 6 - 1e-6, `${name}: lùi ${setbackOf(r.ring, [ring])}`);
  assert.ok(r.ring.length >= 3 && r.ring.length <= 24, `${name}: ${r.ring.length} đỉnh`);
  assert.ok(ringArea(r.ring) > 0, `${name}: CCW`);
}

for (const [name, ring] of CASES) {
  test(`insetToCoverage: ${name} → phủ 45 % ±2 %, trong lô ≥ 99,5 %, lùi ≥ 6 m, ≤ 24 đỉnh, tất định`, () => {
    const r = insetToCoverage([ring], 0.45);
    checkBlock(name, ring, 0.45, r);
    assert.deepEqual(insetToCoverage([ring], 0.45).ring, r.ring, 'tất định');
  });
}

test('insetToCoverage: chữ L → đáy vẫn hình chữ L (lõm), không phải hình chữ nhật bao', () => {
  const r = insetToCoverage([lshape], 0.4);
  const hull = convexHull(r.ring);
  assert.ok(Math.abs(ringArea(hull)) > Math.abs(ringArea(r.ring)) * 1.15, 'đáy lõm (bao lồi lớn hơn rõ)');
});

test('insetToCoverage: lô hẹp 40 m → mục tiêu không đạt, khối chạy dọc lô với lùi đúng 6 m; lô 10 m → bỏ qua có lý do', () => {
  const thin = [[0, 0], [400, 0], [400, 40], [0, 40]];
  const r = insetToCoverage([thin], 0.9);
  assert.ok(r.ring && r.setback >= 6 - 1e-6 && r.coverage < 0.75, `phủ ${r.coverage}`);
  const none = insetToCoverage([[[0, 0], [400, 0], [400, 10], [0, 10]]], 0.45);
  assert.equal(none.ring, null);
  assert.ok(none.lyDo);
});

test('insetToCoverage: vật cản đặt tay trong lô bị tránh', () => {
  const lot = [[0, 0], [300, 0], [300, 200], [0, 200]];
  const ob = [[[200, 50], [300, 50], [300, 150], [200, 150], [200, 50]]];
  const r = insetToCoverage([lot], 0.35, { obstacles: [ob] });
  assert.ok(r.ring);
  assert.ok(ringIntersectionArea(r.ring, ob[0].slice(0, 4)) < 1, 'không đè vật cản');
});

test('simplifyRing: Douglas–Peucker ≤ 1 m bỏ điểm gần thẳng hàng', () => {
  const r = [[0, 0], [50, 0.3], [100, 0], [100, 100], [50, 99.6], [0, 100]];
  assert.equal(simplifyRing(r, 1).length, 4);
});

test('massingParams: tất định theo id lô, mật độ ≤ 55 % trong khoảng hạng, cao trong khoảng hạng', () => {
  for (const [cls, [c0, c1], [h0, h1]] of [['S', [0.45, 0.55], [10, 14]], ['XL', [0.35, 0.45], [16, 24]], ['CC', [0.35, 0.5], [12, 30]]]) {
    for (let i = 0; i < 30; i++) {
      const p = massingParams('lo-' + i, cls);
      assert.ok(p.coverage >= c0 - 1e-9 && p.coverage <= Math.min(0.55, c1) + 1e-9 && p.height >= h0 && p.height <= h1, JSON.stringify(p));
      assert.deepEqual(massingParams('lo-' + i, cls), p);
    }
  }
  assert.equal(lotClass('CN-XL-04'), 'XL'); assert.equal(lotClass('CC-02'), 'CC'); assert.equal(lotClass('HT-01'), null);
});

// ───── GLB khối đùn ─────
test('buildBlockDoc: đáy chữ L lõm → GLB hợp lệ (inspectGlb), hộp bao đúng, diện tích mái = diện tích đáy ±1 %', async () => {
  const { inspectGlb } = await import('../server/models.mjs');
  const ring = lshape.map(([x, y]) => [x + 1000, y - 500]);
  const origin = [1100, -400];
  const doc = buildBlockDoc({ ring, height: 14, origin, ma: 'CN-M-08', extras: { lo: 'CN-M-08', cao_m: 14 } });
  const glb = await buildBlockGlb({ ring, height: 14, origin, ma: 'CN-M-08', extras: { lo: 'CN-M-08', cao_m: 14 } });
  inspectGlb(glb);
  assert.ok(glb.length < 8000, `${glb.length} byte`);
  const root = doc.getRoot().listScenes()[0].listChildren()[0];
  assert.equal(root.getName(), 'khoi_CN-M-08');
  assert.deepEqual(root.getExtras(), { lo: 'CN-M-08', cao_m: 14 });
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const a of doc.getRoot().listAccessors()) { const lo = a.getMin([]), hi = a.getMax([]); mn = mn.map((v, i) => Math.min(v, lo[i])); mx = mx.map((v, i) => Math.max(v, hi[i])); }
  near(mx[0] - mn[0], 300, 1e-3); near(mx[2] - mn[2], 300, 1e-3); near(mn[1], 0, 1e-6); near(mx[1], 14, 1e-6);
  near(mn[0], 1000 - origin[0], 1e-3, 'x từ gốc = trọng tâm'); near(mx[2], -(-500 - origin[1]), 1e-3, 'z = −Bắc');
  // mái: tổng diện tích tam giác (đều hướng lên) = diện tích chữ L
  const mai = doc.getRoot().listMeshes().find(m => m.getName() === 'mai').listPrimitives()[0].getAttribute('POSITION').getArray();
  let A = 0, up = true;
  for (let i = 0; i < mai.length; i += 9) {
    const ax = mai[i + 3] - mai[i], az = mai[i + 5] - mai[i + 2], bx = mai[i + 6] - mai[i], bz = mai[i + 8] - mai[i + 2];
    const ny = az * bx - ax * bz; // (b−a)×(c−a) thành phần y
    if (ny <= 0) up = false;
    A += Math.abs(ny) / 2;
  }
  near(A, Math.abs(ringArea(lshape)), Math.abs(ringArea(lshape)) * 0.01, 'diện tích mái');
  assert.ok(up, 'mọi tam giác mái hướng lên');
});

test('earClip: đa giác lõm 7 đỉnh → 5 tam giác, tổng diện tích đúng', () => {
  const t = earClip(spike);
  assert.equal(t.length, spike.length - 2);
  const A = t.reduce((s, [a, b, c]) => s + Math.abs(ringArea([spike[a], spike[b], spike[c]])), 0);
  near(A, Math.abs(ringArea(spike)), 1e-6);
});

// ───── mẫu thật thu nhỏ cho vừa lô ─────
test('fitScale: mẫu 120×120 vào lô 100×100 → tiLe ≈ 0,83 (nhị phân), đáy ≥ 98 % trong lô; vừa sẵn → 1; quá to → null', () => {
  const ll = lotOf([rect(0, 0, 100, 100)]);
  const a = { id: 'm', ten: 'Trạm', bbox: bboxOf(120, 120) };
  const r = fitScale(ll, { asset: a, id: 'm' }, { minScale: 0.5, minInside: 0.98 });
  assert.ok(r && r.s > 0.8 && r.s < 0.86, `tiLe ${r?.s}`);
  assert.ok(insideShare(r.item.ring, mpOf(ll)) >= 0.98 - 1e-9);
  near(Math.abs(ringArea(r.item.ring)), 120 * 120 * r.s * r.s, 1, 'đáy thu nhỏ đúng tiLe');
  assert.equal(fitScale(lotOf([rect(0, 0, 200, 200)]), { asset: a, id: 'm' }, {}).s, 1);
  assert.equal(fitScale(lotOf([rect(0, 0, 40, 40)]), { asset: a, id: 'm' }, { minScale: 0.5 }), null);
});

// ───── kế hoạch trên dự án nhỏ (lon/lat thật) ─────
function miniProject() {
  const goc = { lon: 106.8, lat: 20.97 };
  const pj = makeEllipsoidProjection(goc.lat, goc.lon);
  const ll = ring => ring.map(([x, y]) => pj.toLL(x, y));
  const lo = [
    { id: 'lo-cn', ma: 'CN-M-01', geom: { type: 'Polygon', coordinates: [ll(rect(20, 20, 220, 320))] }, chiTieu: { matDo: 70, phanLop: 'DAT_SX_Congnghiep_HT' } },
    { id: 'lo-cc', ma: 'CC-09', geom: { type: 'Polygon', coordinates: [ll([...lshape.map(([x, y]) => [x + 260, y + 20]), [260, 20]])] }, chiTieu: { matDo: 70, phanLop: 'DAT_Dichvu_HT' } },
    { id: 'lo-ht', ma: 'HT-01', geom: { type: 'Polygon', coordinates: [ll(rect(-220, 160, -120, 260))] }, chiTieu: { matDo: 70, phanLop: 'DAT_HTKT_Hatangkhac_HT' } },
    { id: 'lo-cx', ma: 'CX-01', geom: { type: 'Polygon', coordinates: [ll(rect(-220, 20, -20, 120))] }, chiTieu: { phanLop: 'DAT_Cayxanhchuyendung_HT' } },
    { id: 'lo-vg', ma: 'CX-02', geom: { type: 'Polygon', coordinates: [ll(rect(-34, -170, -4, -20))] }, chiTieu: { phanLop: 'DAT_Cayxanhchuyendung_HT' } }, // dải xanh ven trục Bắc–Nam (lộ giới 20 → cây cách tim 14 m)
  ];
  const nen = {
    duong: { type: 'FeatureCollection', features: [
      { type: 'Feature', properties: { logioi: 20 }, geometry: { type: 'LineString', coordinates: ll([[0, -200], [0, 600]]) } },
      { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: ll([[-300, 0], [600, 0]]) } },
    ] },
    nuoc: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ll(rect(-200, -150, -100, -60))] } }] },
    ranh: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ll(rect(-260, -180, 620, 360))] } },
  };
  const assets = [
    { id: 'mh-tram', ten: 'Trạm xử lý nước thải số 2', loai: 'cong-trinh', bbox: bboxOf(120, 110), tris: 100 },
    { id: 'mh-cay', ten: 'Cây tạm (demo)', loai: 'cay', bbox: { x: 5.2, y: 6, z: 5.2, min: [-2.6, 0, -2.6], max: [2.6, 6, 2.6] } },
    { id: 'mh-den', ten: 'Cột đèn tạm (demo)', loai: 'den', bbox: { x: 2.4, y: 10, z: 0.5, min: [-0.2, 0, -0.25], max: [2.2, 10, 0.25] } },
  ];
  const canh = { duAn: { goc, loXayDung: ['DAT_SX_Congnghiep_HT', 'DAT_Dichvu_HT', 'DAT_HTKT_Hatangkhac_HT'] }, lo, nen, congTrinh: [] };
  return { canh, assets, pj };
}

test('planFill: một khối theo hình lô cho mỗi lô CN/CC (CC chữ L giữ hình L), trạm thu nhỏ vừa lô, cây (lô xanh/đường/ranh), không đèn mặc định; tất định', () => {
  const { canh, assets, pj } = miniProject();
  const cfg = mergeConfig({});
  const p = planFill(canh, assets, cfg);
  assert.deepEqual(p.blocks.map(b => b.ma).sort(), ['CC-09', 'CN-M-01']);
  const lots = new Map(canh.lo.map(l => [l.id, lotToLocal(l, pj)]));
  for (const b of p.blocks) {
    const lot = lots.get(b.lotId).rings[0][0];
    assert.ok(b.coverage >= 0.3 && b.coverage <= 0.55 + 1e-9, `${b.ma} phủ ${b.coverage}`);
    assert.ok(ringIntersectionArea(b.ring, lot) / Math.abs(ringArea(b.ring)) >= 0.995);
    assert.ok(setbackOf(b.ring, [lot]) >= 6 - 1e-6);
    const it = blockItem(b, { id: 'mh-k', ten: blockName(b.ma) }, pj);
    assert.equal(it.tiLe, 1); assert.equal(it.xoay, 0); assert.deepEqual(it.lo, [b.lotId]);
    assert.equal(it.thuocTinh.nguon, NGUON); assert.equal(it.ten, `Khối xưởng ${b.ma} (demo)`);
    const [x, y] = pj.toXY(it.lon, it.lat);
    near(x, b.origin[0], 1e-3); near(y, b.origin[1], 1e-3);
    // footprintOf (trang) dựng lại đúng đáy từ thuocTinh.day
    const fp = footprintOf(it, { bbox: bboxOf(1, 1) }, pj);
    near(Math.abs(ringArea(fp)), Math.abs(ringArea(b.ring)), 1, 'đáy thật (day) — không phải hộp bao');
  }
  assert.ok(Math.abs(ringArea(convexHull(p.blocks.find(b => b.ma === 'CC-09').ring))) > Math.abs(ringArea(p.blocks.find(b => b.ma === 'CC-09').ring)) * 1.1, 'CC chữ L: khối lõm');
  const tram = p.items.filter(i => i.moHinh === 'mh-tram');
  assert.equal(tram.length, 1);
  assert.ok(tram[0].tiLe < 1 && tram[0].tiLe >= 0.5, `trạm thu nhỏ: ${tram[0].tiLe}`);
  assert.deepEqual(p.summary.dacBiet.map(d => d.ma), ['HT-01']);
  const trees = p.items.filter(i => i.moHinh === 'mh-cay');
  assert.ok(trees.some(t => t.thuocTinh.quyTac === 'cay-lo-xanh' && t.lo[0] === 'lo-cx'), 'cây trong lô xanh');
  assert.ok(trees.some(t => t.thuocTinh.quyTac === 'cay-ranh'), 'cây dọc ranh');
  assert.ok(trees.some(t => t.thuocTinh.quyTac === 'cay-duong'), 'cây dọc đường');
  const cnLL = lots.get('lo-cn');
  for (const t of trees) {
    const [x, y] = pj.toXY(t.lon, t.lat);
    assert.ok(!pointInPolygon(x, y, cnLL.rings[0]), 'không cây trong lô CN (bản tham chiếu để trống)');
    assert.ok(!(x > -200 && x < -100 && y > -150 && y < -60), 'không trong nước');
  }
  assert.equal(p.items.filter(i => i.moHinh === 'mh-den').length, 0, 'không đèn mặc định');
  assert.ok(planFill(canh, assets, cfg, { den: true }).items.some(i => i.moHinh === 'mh-den'), '--den bật đèn');
  assert.deepEqual(planFill(canh, assets, cfg).items, p.items, 'tất định');
  assert.deepEqual(planFill(canh, assets, cfg).blocks, p.blocks, 'tất định (khối)');
});

test('planFill: lô đặc biệt không có mẫu → "chưa có mẫu"; trần cây tỉa tất định', () => {
  const { canh, assets } = miniProject();
  canh.lo.push({ ...canh.lo[2], id: 'lo-ht3', ma: 'HT-03' });
  const r = planFill(canh, assets, mergeConfig({}), { cay: false });
  assert.deepEqual(r.summary.chuaCoMau, ['HT-03']);
  assert.ok(r.items.every(i => i.moHinh === 'mh-tram'));
  const capped = planFill(canh, assets, mergeConfig({ cay: { toiDa: 25 } }));
  assert.equal(capped.items.filter(i => i.moHinh === 'mh-cay').length, 25);
  assert.deepEqual(thin([1, 2, 3, 4, 5, 6], 3), [2, 4, 6]);
});

test('splitTagged: --xoa chỉ lấy chỗ đặt nhãn demo, giữ chỗ đặt tay', () => {
  const cts = [{ id: 'a', thuocTinh: { nguon: NGUON } }, { id: 'b', thuocTinh: {} }, { id: 'c' }, { id: 'd', thuocTinh: { nguon: 'tay' } }];
  const r = splitTagged(cts);
  assert.deepEqual(r.demo, ['a']);
  assert.deepEqual(r.giu.map(c => c.id), ['b', 'c', 'd']);
});

test('demoModelsToRemove: chỉ mẫu do script tạo ("(demo)", "… — <mã lô>") không được chỗ đặt không nhãn dùng; giữ mẫu gốc', () => {
  const lib = [{ id: 'g', ten: 'Trạm biến áp' }, { id: 'p', ten: 'Xưởng mẫu S · nhà xưởng (demo)' }, { id: 'u', ten: 'Xưởng mẫu M · văn phòng (demo)' }, { id: 'f', ten: 'Xưởng mẫu M — CN-M-05' }, { id: 'h', ten: 'Xưởng mẫu S — CN-S-01' }];
  const r = demoModelsToRemove(lib, [{ moHinh: 'u' }, { moHinh: 'g' }, { moHinh: 'h' }]);
  assert.deepEqual(r.map(a => a.id), ['p', 'f']);
});

// ───── mẫu tạm ─────
function triCount(doc) {
  let n = 0;
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) n += p.getAttribute('POSITION').getCount() / 3;
  return n;
}
test('mẫu tạm: cây ≤ 300 tam giác, cao ~6 m, tán r ≈ 2,6 m, hai sắc xanh, gốc tâm đáy; đèn ≤ 200, cao 10 m, cần theo +x', async () => {
  const tree = buildTreeDoc(), lamp = buildLampDoc();
  assert.ok(triCount(tree) <= 300, `cây ${triCount(tree)}`);
  assert.ok(triCount(lamp) <= 200, `đèn ${triCount(lamp)}`);
  const bounds = doc => { let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; for (const a of doc.getRoot().listAccessors()) { const lo = a.getMin([]), hi = a.getMax([]); mn = mn.map((v, i) => Math.min(v, lo[i])); mx = mx.map((v, i) => Math.max(v, hi[i])); } return { mn, mx }; };
  const t = bounds(tree), l = bounds(lamp);
  near(t.mn[1], 0, 1e-6); near(t.mx[1], 6, 0.2); near(t.mn[0], -2.6, 0.2); near(t.mx[0], 2.6, 0.2);
  near(l.mn[1], 0, 1e-6); near(l.mx[1], 10, 1e-6); assert.ok(l.mx[0] >= 2 && l.mn[0] > -0.5, 'cần vươn theo +x');
  assert.deepEqual(tree.getRoot().listNodes().map(n => n.getName()).sort(), ['CayTam', 'Tan', 'Tan2', 'Than']);
  const greens = tree.getRoot().listMaterials().filter(m => /la-cay/.test(m.getName())).map(m => m.getBaseColorFactor());
  assert.equal(greens.length, 2);
  assert.ok((await buildTreeGlb()).equals(await buildTreeGlb()), 'byte ổn định (khử trùng theo băm)');
  assert.ok((await buildLampGlb()).length > 100);
});

// ───── HTTP thật: idempotent, giữ chỗ đặt tay, --don-thu-vien an toàn, --xoa ─────
test('auto-fill qua HTTP (đợt 3): mẫu xưởng khớp lô cho lô CN không khảo sát, lô có khảo sát không GLB, chạy 2 lần như nhau, chỗ đặt tay + mẫu gốc còn, --xoa', async () => {
  const { createServer } = await import('../server/index.mjs');
  const { runAutoFill } = await import('../scripts/saban/auto-fill.mjs');
  const { addBox, toGlb } = await import('./helpers/make-glb.mjs');
  const FIX = fileURLToPath(new URL('./fixtures/saban', import.meta.url));
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-autofill-'));
  const distRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-autofill-dist-'));
  await fs.cp(FIX, dataRoot, { recursive: true });
  const nenP = path.join(dataRoot, 'du-an/mau/nen.json');
  const nen = JSON.parse(await fs.readFile(nenP, 'utf8'));
  nen.duong.features.push({ type: 'Feature', properties: { logioi: 16 }, geometry: { type: 'LineString', coordinates: [[106.8102, 20.9736], [106.8102, 20.9762]] } });
  await fs.writeFile(nenP, JSON.stringify(nen));
  const server = createServer({ dataRoot, distRoot, log: () => {} });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const quiet = () => {};
  const J = async (p, o) => (await fetch(base + p, o)).json();
  try {
    /** Xưởng mẫu nhỏ (khung 40 × 60): buildings (xưởng 24×30, văn phòng 10×6), site (ground, paving_and_parking, fence_and_gate, trees). */
    const tplGlb = async () => {
      const doc = new Document(); doc.setLogger(new Logger(Logger.Verbosity.SILENT));
      const buf = doc.createBuffer();
      const box = (n, x0, y0, w, d, h) => doc.createNode(n).setMesh(addBox(doc, buf, [w, h, d], n)).setTranslation([x0, 0, -(y0 + d)]);
      const b = doc.createNode('buildings').addChild(box('factory_building_01', 8, 18, 24, 30, 9)).addChild(box('office_building_01', 6, 6, 10, 6, 7));
      const fence = doc.createNode('fence_and_gate').setMesh(addBox(doc, buf, [40, 2, 0.2], 'f'));
      const tree = addBox(doc, buf, [1, 5, 1], 'tree');
      const trees = doc.createNode('trees').addChild(doc.createNode('tree_001').setMesh(tree).setTranslation([3, 0, -3])).addChild(doc.createNode('tree_002').setMesh(tree).setTranslation([37, 0, -57]));
      const site = doc.createNode('site').addChild(doc.createNode('ground').setMesh(addBox(doc, buf, [44, 1, 64], 'g')).setTranslation([-2, -1, -62])).addChild(fence).addChild(trees);
      doc.createScene('s').addChild(doc.createNode('factory_template_S').setExtras({ lot_size_m: '40 x 60' }).addChild(doc.createNode('factory').addChild(b).addChild(site)));
      return toGlb(doc);
    };
    const up = async (ten, glb) => {
      const r = await fetch(`${base}/api/mo-hinh?ten=${encodeURIComponent(ten)}&loai=cong-trinh`, { method: 'POST', headers: { 'Content-Type': 'model/gltf-binary' }, body: glb });
      assert.equal(r.status, 201);
      return (await r.json()).mh;
    };
    const goc = await up('Xưởng mẫu S (40×60 m)', await tplGlb());
    const canh0 = await J('/api/du-an/mau/canh');
    const post = async body => {
      const c = await J('/api/du-an/mau/canh');
      const r = await fetch(`${base}/api/du-an/mau/cong-trinh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rev: c.revCongTrinh, ...body }) });
      assert.equal(r.status, 201);
      return (await r.json()).ct.id;
    };
    // chỗ đặt tay ngoài lô CN (giữ nguyên)
    const handId = await post({ moHinh: goc.id, lon: 106.8120, lat: 20.9770, ten: 'Đặt tay' });
    // khảo sát: một nhà trong CN-02 → CN-02 dựng từ khảo sát, không GLB
    const cn02 = canh0.lo.find(l => l.ma === 'CN-02'), ring = cn02.geom.type === 'Polygon' ? cn02.geom.coordinates[0] : cn02.geom.coordinates[0][0];
    const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cy = ring.reduce((s, p) => s + p[1], 0) / ring.length, d = 0.00005;
    const khaoSat = [{ type: 'Feature', properties: { nhom: 'nha', loai: 'xuong', lo: 'CN-02' }, geometry: { type: 'Polygon', coordinates: [[[cx - d, cy - d], [cx + d, cy - d], [cx + d, cy + d], [cx - d, cy + d], [cx - d, cy - d]]] } }];

    const r1 = await runAutoFill({ base, duAn: 'mau', donThuVien: true, khaoSat, log: quiet });
    const after1 = await J('/api/du-an/mau/canh');
    const lib1 = (await J('/api/mo-hinh')).mh;
    assert.ok(lib1.some(a => a.id === goc.id), 'mẫu gốc giữ');
    assert.ok(after1.congTrinh.some(c => c.id === handId), 'chỗ đặt tay còn');
    const demo1 = after1.congTrinh.filter(c => c.thuocTinh?.nguon === NGUON);
    assert.equal(demo1.length, r1.created);
    const cn01 = after1.lo.find(l => l.ma === 'CN-01');
    const on01 = demo1.filter(c => c.lo[0] === cn01.id), on02 = demo1.filter(c => c.lo[0] === cn02.id);
    assert.equal(on02.length, 0, 'CN-02 (có khảo sát): không GLB');
    const skip01 = r1.skipped.find(s => s.ma === 'CN-01');
    assert.ok(on01.length === 1 || skip01, `CN-01: đúng 1 GLB khớp lô hoặc bỏ qua có lý do (${skip01?.lyDo})`);
    if (on01.length) {
      const a = lib1.find(x => x.id === on01[0].moHinh);
      assert.equal(a.ten, 'Xưởng mẫu S — CN-01');
      assert.equal(on01[0].thuocTinh.thayLo, true);
      assert.equal(on01[0].thuocTinh.mau_goc, goc.ten);
      const f = r1.fitted.find(x => x.ma === 'CN-01');
      assert.ok(f.coreNames.includes('factory_building_01'), 'giữ tên khối lõi');
    }
    assert.ok(!demo1.some(c => /^cay|^den/.test(c.thuocTinh.quyTac || '')), 'không cây/đèn GLB');

    const r2 = await runAutoFill({ base, duAn: 'mau', donThuVien: true, khaoSat, log: quiet });
    assert.equal(r2.removed, r1.created);
    const after2 = await J('/api/du-an/mau/canh');
    const key = c => `${c.moHinh}|${c.lon.toFixed(9)}|${c.lat.toFixed(9)}|${c.xoay}|${c.tiLe}|${c.lo.join()}`;
    assert.deepEqual(after2.congTrinh.filter(c => c.thuocTinh?.nguon === NGUON).map(key).sort(), demo1.map(key).sort(), 'lần 2 y hệt (cùng byte → cùng mẫu)');

    const r3 = await runAutoFill({ base, duAn: 'mau', xoa: true, donThuVien: true, log: quiet });
    assert.equal(r3.created, 0);
    const after3 = await J('/api/du-an/mau/canh');
    assert.deepEqual(after3.congTrinh.map(c => c.id), [handId], '--xoa chỉ còn chỗ đặt tay');
    const lib3 = (await J('/api/mo-hinh')).mh;
    assert.ok(!lib3.some(a => / — CN-/.test(a.ten)), '--xoa --don-thu-vien dọn mẫu khớp lô');
    assert.ok(lib3.some(a => a.id === goc.id), 'mẫu gốc còn');
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await fs.rm(dataRoot, { recursive: true, force: true });
    await fs.rm(distRoot, { recursive: true, force: true });
  }
});
