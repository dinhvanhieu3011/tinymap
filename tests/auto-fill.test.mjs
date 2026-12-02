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
  mergeConfig, footprintAt, NGUON, thin,
} from '../scripts/saban/auto-fill-lib.mjs';
import { buildTreeDoc, buildLampDoc, buildTreeGlb, buildLampGlb } from '../scripts/saban/make-demo-models.mjs';
import { lotToLocal } from '../src/saban/lots.js';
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

// ───── kế hoạch trên dự án nhỏ (lon/lat thật) ─────
function miniProject() {
  const goc = { lon: 106.8, lat: 20.97 };
  const pj = makeEllipsoidProjection(goc.lat, goc.lon);
  const ll = ring => ring.map(([x, y]) => pj.toLL(x, y));
  const lo = [
    { id: 'lo-cn', ma: 'CN-M-01', geom: { type: 'Polygon', coordinates: [ll(rect(20, 20, 220, 320))] }, chiTieu: { matDo: 70, phanLop: 'DAT_SX_Congnghiep_HT' } },
    { id: 'lo-cx', ma: 'CX-01', geom: { type: 'Polygon', coordinates: [ll(rect(-220, 20, -20, 120))] }, chiTieu: { phanLop: 'DAT_Cayxanhchuyendung_HT' } },
  ];
  const nen = {
    duong: { type: 'FeatureCollection', features: [
      { type: 'Feature', properties: { logioi: 20 }, geometry: { type: 'LineString', coordinates: ll([[0, -200], [0, 600]]) } }, // Bắc–Nam
      { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: ll([[-300, 0], [300, 0]]) } },            // Đông–Tây, 12 m
    ] },
    nuoc: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ll(rect(-200, -150, -100, -60))] } }] },
  };
  const assets = [
    { id: 'mh-M', ten: 'Xưởng mẫu M (150×200 m)', loai: 'cong-trinh', bbox: bboxOf(150, 200), tris: 100 },
    { id: 'mh-cay', ten: 'Cây tạm (demo)', loai: 'cay', bbox: { x: 6, y: 9, z: 6, min: [-3, 0, -3], max: [3, 9, 3] } },
    { id: 'mh-den', ten: 'Cột đèn tạm (demo)', loai: 'den', bbox: { x: 2.4, y: 10, z: 0.5, min: [-0.2, 0, -0.25], max: [2.2, 10, 0.25] } },
  ];
  const canh = { duAn: { goc, loXayDung: ['DAT_SX_Congnghiep_HT'] }, lo, nen, congTrinh: [] };
  return { canh, assets, pj };
}

test('planFill: xưởng, cây (đường / lô xanh / viền lô), đèn; nhãn nguon; lo tính sẵn; không cây trong lô CN dọc đường, không trong nước', () => {
  const { canh, assets, pj } = miniProject();
  const cfg = mergeConfig({});
  const { items, summary } = planFill(canh, assets, cfg);
  assert.ok(items.every(it => it.thuocTinh.nguon === NGUON && typeof it.thuocTinh.quyTac === 'string'));
  const xs = items.filter(i => i.moHinh === 'mh-M');
  assert.equal(xs.length, 1, 'một xưởng M trong lô 200×300');
  assert.deepEqual(xs[0].lo, ['lo-cn']);
  assert.equal(xs[0].tiLe, 1);
  const lo = canh.lo.map(l => lotToLocal(l, pj));
  const inLot = (id, x, y) => lo.find(l => l.id === id).rings.some(p => pointInPolygon(x, y, p));
  const trees = items.filter(i => i.moHinh === 'mh-cay');
  const roadTrees = trees.filter(t => t.thuocTinh.quyTac === 'cay-duong');
  assert.ok(roadTrees.length > 40, `cây đường: ${roadTrees.length}`);
  for (const t of roadTrees) {
    const [x, y] = pj.toXY(t.lon, t.lat);
    assert.ok(!inLot('lo-cn', x, y), 'cây đường không nằm trong lô CN');
    assert.ok(!(x > -200 && x < -100 && y > -150 && y < -60), 'không trong nước');
    // cách tim đường: Bắc–Nam (lòng 20·0,6 = 12 m) → 6 + 4 = 10 m; Đông–Tây (mặc định 12 m) → 10 m
    const d = Math.min(Math.abs(x), Math.abs(y));
    assert.ok(d >= 9.9, `cây cách tim ${d.toFixed(2)} m`);
  }
  assert.ok(trees.some(t => t.thuocTinh.quyTac === 'cay-lo-xanh' && t.lo[0] === 'lo-cx'), 'cây trong lô xanh');
  assert.ok(trees.every(t => t.tiLe >= 0.8 && t.tiLe <= 1.25));
  // cây viền lô CN: trong lô, không trong đáy xưởng (+3 m)
  const fp = rectInfo(footprintAt(...pj.toXY(xs[0].lon, xs[0].lat), xs[0].xoay, assets[0].bbox));
  for (const t of trees.filter(t => t.thuocTinh.quyTac === 'cay-vien-lo')) {
    const [x, y] = pj.toXY(t.lon, t.lat);
    assert.ok(inLot('lo-cn', x, y));
    const dx = x - fp.c[0], dy = y - fp.c[1];
    assert.ok(Math.abs(dx * fp.e1[0] + dy * fp.e1[1]) > fp.h1 + 2.9 || Math.abs(dx * fp.e2[0] + dy * fp.e2[1]) > fp.h2 + 2.9, 'cây viền không trong đáy xưởng');
  }
  // đèn: 40 m, cần hướng về tim
  const lamps = items.filter(i => i.moHinh === 'mh-den');
  assert.ok(lamps.length >= 10, `đèn: ${lamps.length}`);
  assert.equal(summary.den, lamps.length);
  for (const l of lamps) {
    const [x, y] = pj.toXY(l.lon, l.lat), t = l.xoay * Math.PI / 180, arm = [Math.cos(t), -Math.sin(t)];
    const onNS = Math.abs(x) < Math.abs(y) ? Math.abs(x) < 15 : false;
    const toward = onNS ? [-Math.sign(x), 0] : [0, -Math.sign(y)];
    near(arm[0] * toward[0] + arm[1] * toward[1], 1, 1e-6, `đèn (${x.toFixed(1)}, ${y.toFixed(1)}) cần hướng tim`);
  }
  // tất định
  assert.deepEqual(planFill(canh, assets, cfg).items, items);
});

test('planFill: --khong-cay/--khong-den; trần cây tỉa tất định; lô đặc biệt không có mẫu → "chưa có mẫu"', () => {
  const { canh, assets } = miniProject();
  canh.lo.push({ ...canh.lo[1], id: 'lo-ht', ma: 'HT-03', chiTieu: { phanLop: 'DAT_HTKT_Hatangkhac_HT', matDo: 70 } });
  const r = planFill(canh, assets, mergeConfig({}), { cay: false, den: false });
  assert.ok(r.items.every(i => i.moHinh === 'mh-M'));
  assert.deepEqual(r.summary.chuaCoMau, ['HT-03']);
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

// ───── mẫu tạm ─────
function triCount(doc) {
  let n = 0;
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) n += p.getAttribute('POSITION').getCount() / 3;
  return n;
}
test('mẫu tạm: cây ≤ 300 tam giác, cao ~9 m, gốc tâm đáy; đèn ≤ 200, cao 10 m, cần theo +x', async () => {
  const tree = buildTreeDoc(), lamp = buildLampDoc();
  assert.ok(triCount(tree) <= 300, `cây ${triCount(tree)}`);
  assert.ok(triCount(lamp) <= 200, `đèn ${triCount(lamp)}`);
  const bounds = doc => { let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; for (const a of doc.getRoot().listAccessors()) { const lo = a.getMin([]), hi = a.getMax([]); mn = mn.map((v, i) => Math.min(v, lo[i])); mx = mx.map((v, i) => Math.max(v, hi[i])); } return { mn, mx }; };
  const t = bounds(tree), l = bounds(lamp);
  near(t.mn[1], 0, 1e-6); near(t.mx[1], 9, 1e-6); near(t.mn[0], -3, 0.01); near(t.mx[0], 3, 0.01);
  near(l.mn[1], 0, 1e-6); near(l.mx[1], 10, 1e-6); assert.ok(l.mx[0] >= 2 && l.mn[0] > -0.5, 'cần vươn theo +x');
  assert.deepEqual(tree.getRoot().listNodes().map(n => n.getName()).sort(), ['CayTam', 'Tan', 'Than']);
  assert.ok((await buildTreeGlb()).equals(await buildTreeGlb()), 'byte ổn định (khử trùng theo băm)');
  assert.ok((await buildLampGlb()).length > 100);
});

// ───── HTTP thật: idempotent, giữ chỗ đặt tay, --xoa ─────
test('auto-fill qua HTTP: chạy 2 lần như nhau, chỗ đặt tay còn nguyên, --xoa chỉ gỡ nhãn demo', async () => {
  const { createServer } = await import('../server/index.mjs');
  const { runAutoFill } = await import('../scripts/saban/auto-fill.mjs');
  const { addBox, toGlb } = await import('./helpers/make-glb.mjs');
  const FIX = fileURLToPath(new URL('./fixtures/saban', import.meta.url));
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-autofill-'));
  const distRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-autofill-dist-'));
  await fs.cp(FIX, dataRoot, { recursive: true });
  // thêm một đường Bắc–Nam vào BẢN CHÉP (không sửa fixture đã commit)
  const nenP = path.join(dataRoot, 'du-an/mau/nen.json');
  const nen = JSON.parse(await fs.readFile(nenP, 'utf8'));
  nen.duong.features.push({ type: 'Feature', properties: { logioi: 16 }, geometry: { type: 'LineString', coordinates: [[106.8102, 20.9736], [106.8102, 20.9762]] } });
  await fs.writeFile(nenP, JSON.stringify(nen));
  const server = createServer({ dataRoot, distRoot, log: () => {} });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const quiet = () => {};
  try {
    const boxGlb = async ([w, h, d]) => {
      const doc = new Document(); doc.setLogger(new Logger(Logger.Verbosity.SILENT));
      const buf = doc.createBuffer();
      doc.createScene('s').addChild(doc.createNode('Nha').setMesh(addBox(doc, buf, [w, h, d], 'nha')).setTranslation([0, 0, -d]));
      return toGlb(doc);
    };
    const up = async (ten, glb) => {
      const r = await fetch(`${base}/api/mo-hinh?ten=${encodeURIComponent(ten)}&loai=cong-trinh`, { method: 'POST', headers: { 'Content-Type': 'model/gltf-binary' }, body: glb });
      assert.equal(r.status, 201);
      return (await r.json()).mh;
    };
    const S = await up('Xưởng mẫu S (40×30 m)', await boxGlb([40, 8, 30]));
    // chỗ đặt tay
    const canh0 = await (await fetch(`${base}/api/du-an/mau/canh`)).json();
    const hand = await fetch(`${base}/api/du-an/mau/cong-trinh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rev: canh0.revCongTrinh, moHinh: S.id, lon: 106.8086, lat: 20.9737, ten: 'Đặt tay' }) });
    assert.equal(hand.status, 201);
    const handId = (await hand.json()).ct.id;

    const cfg = mergeConfig({ mauXuong: { S: 'Xưởng mẫu S' } });
    const r1 = await runAutoFill({ base, duAn: 'mau', cfg, log: quiet });
    assert.ok(r1.created > 10, `tạo ${r1.created}`);
    const after1 = await (await fetch(`${base}/api/du-an/mau/canh`)).json();
    const lib = await (await fetch(`${base}/api/mo-hinh`)).json();
    const byTen = t => lib.mh.find(a => a.ten === t);
    assert.ok(byTen('Cây tạm (demo)')?.loai === 'cay' && byTen('Cột đèn tạm (demo)')?.loai === 'den', 'tải mẫu tạm');
    const demo1 = after1.congTrinh.filter(c => c.thuocTinh?.nguon === NGUON);
    assert.equal(demo1.length, r1.created);
    assert.ok(demo1.some(c => c.moHinh === S.id), 'có xưởng');
    assert.ok(demo1.some(c => c.moHinh === byTen('Cây tạm (demo)').id) && demo1.some(c => c.moHinh === byTen('Cột đèn tạm (demo)').id));
    assert.ok(after1.congTrinh.some(c => c.id === handId), 'chỗ đặt tay còn');
    assert.equal(r1.density.over.length, 0, 'không lô nào vượt mật độ do demo');

    const r2 = await runAutoFill({ base, duAn: 'mau', cfg, log: quiet });
    assert.equal(r2.removed, r1.created, 'lần 2 gỡ đúng số chỗ đặt lần 1');
    const after2 = await (await fetch(`${base}/api/du-an/mau/canh`)).json();
    const key = c => `${c.moHinh}|${c.lon.toFixed(9)}|${c.lat.toFixed(9)}|${c.xoay}|${c.tiLe}|${c.lo.join()}`;
    const demo2 = after2.congTrinh.filter(c => c.thuocTinh?.nguon === NGUON);
    assert.deepEqual(demo2.map(key).sort(), demo1.map(key).sort(), 'lần 2 cho kết quả y hệt');
    assert.ok(after2.congTrinh.some(c => c.id === handId), 'chỗ đặt tay còn sau lần 2');
    assert.equal(lib.mh.length, (await (await fetch(`${base}/api/mo-hinh`)).json()).mh.length, 'không nhân đôi mẫu');

    const r3 = await runAutoFill({ base, duAn: 'mau', cfg, xoa: true, log: quiet });
    assert.equal(r3.created, 0);
    const after3 = await (await fetch(`${base}/api/du-an/mau/canh`)).json();
    assert.deepEqual(after3.congTrinh.map(c => c.id), [handId], '--xoa chỉ còn chỗ đặt tay');
    const log = (await fs.readFile(path.join(dataRoot, 'du-an/mau/nhat-ky.jsonl'), 'utf8')).split('\n').filter(Boolean).map(l => JSON.parse(l));
    assert.ok(log.some(l => l.lenh === 'ct.loat'), 'ghi qua lô nguyên tử (có nhật ký)');
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await fs.rm(dataRoot, { recursive: true, force: true });
    await fs.rm(distRoot, { recursive: true, force: true });
  }
});
