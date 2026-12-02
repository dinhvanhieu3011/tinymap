import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeEllipsoidProjection } from '../src/saban/proj.js';
import {
  lotToLocal, footprintRing, lotsOfFootprint, ringIntersectionArea, densityOf,
  placementsByLot, choDat, snapAngleToLot,
} from '../src/saban/lots.js';
import { placementToObject, objectToPlacementPatch } from '../src/saban/transform.js';
import { ringArea } from '../src/geo.js';

const near = (a, b, eps = 1e-6, msg = '') => assert.ok(Math.abs(a - b) < eps, `${msg} ${a} ≠ ${b}`);
const nearPts = (got, want, eps = 1e-6) => {
  assert.equal(got.length, want.length);
  got.forEach((p, i) => { near(p[0], want[i][0], eps, `x[${i}]`); near(p[1], want[i][1], eps, `y[${i}]`); });
};

// phép chiếu giả: lon/lat chính là mét
const P = { toXY: (lon, lat) => [lon, lat], toLL: (x, y) => [x, y] };
// hộp 40 (Đông) × 20 (Bắc) quanh gốc mẫu: z ∈ [−20, 0]
const BOX = { x: 40, y: 10, z: 20, min: [0, 0, -20], max: [40, 10, 0] };
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const localLot = (id, ...rings) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of rings) for (const [x, y] of p[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { id, rings, bbox: [x0, y0, x1, y1], center: [0, 0], size: 0 };
};

test('footprintRing: xoay 0 — 40 Đông × 20 Bắc, CCW', () => {
  const r = footprintRing({ lon: 0, lat: 0, xoay: 0, tiLe: 1 }, BOX, P);
  nearPts(r, [[0, 0], [40, 0], [40, 20], [0, 20]]);
  near(ringArea(r), 800);
});

test('footprintRing: xoay 90 (Bắc → Đông, Đông → Nam) — dài 40 m về Nam, rộng 20 m về Đông', () => {
  const r = footprintRing({ lon: 0, lat: 0, xoay: 90, tiLe: 1 }, BOX, P);
  nearPts(r, [[0, 0], [0, -40], [20, -40], [20, 0]]);
  assert.ok(ringArea(r) > 0);
});

test('footprintRing: xoay 30 và dời tới điểm đặt', () => {
  const r = footprintRing({ lon: 100, lat: 200, xoay: 30, tiLe: 1 }, BOX, P);
  const c = Math.cos(Math.PI / 6), s = 0.5;
  nearPts(r, [
    [100, 200],
    [100 + 40 * c, 200 - 40 * s],
    [100 + 40 * c + 20 * s, 200 - 40 * s + 20 * c],
    [100 + 20 * s, 200 + 20 * c],
  ]);
});

test('footprintRing: tiLe 2 → diện tích ×4; min khác 0 dịch hộp', () => {
  const r = footprintRing({ lon: 0, lat: 0, xoay: 0, tiLe: 2 }, BOX, P);
  near(Math.abs(ringArea(r)), 3200);
  const b2 = { x: 10, z: 10, min: [5, 0, -30], max: [15, 1, -20] }; // x 5..15, Bắc 20..30
  nearPts(footprintRing({ lon: 0, lat: 0, xoay: 0, tiLe: 1 }, b2, P), [[5, 20], [15, 20], [15, 30], [5, 30]]);
});

test('ringIntersectionArea: hai hình vuông chồng 50%', () => {
  near(ringIntersectionArea(rect(0, 0, 10, 10), rect(5, 0, 15, 10)), 50);
  near(ringIntersectionArea(rect(0, 0, 10, 10), rect(20, 20, 30, 30)), 0);
});

const A = localLot('A', [rect(0, 0, 100, 100)]);
const B = localLot('B', [rect(100, 0, 200, 100)]);
const H = localLot('H', [rect(300, 0, 400, 100), rect(330, 30, 370, 70)]); // có lỗ
const M = localLot('M', [rect(500, 0, 600, 100)], [rect(700, 0, 800, 100)]); // 2 phần

test('lotsOfFootprint: gọn trong A; vắt 70/30; chạm ~3% bị loại', () => {
  assert.deepEqual(lotsOfFootprint(rect(10, 10, 30, 30), [A, B]).map(e => [e.id, e.share]), [['A', 1]]);
  const two = lotsOfFootprint(rect(30, 10, 130, 30), [B, A]); // 70 trong A, 30 trong B
  assert.deepEqual(two.map(e => e.id), ['A', 'B']);
  near(two[0].share, 0.7); near(two[1].share, 0.3); near(two[0].area, 1400); near(two[1].area, 600);
  // x 70..101: 1 m / 31 m ≈ 3,2% trong B
  assert.deepEqual(lotsOfFootprint(rect(70, 10, 101, 30), [A, B]).map(e => e.id), ['A']);
  assert.deepEqual(lotsOfFootprint(rect(70, 10, 101, 30), [A, B], { minShare: 0.03 }).map(e => e.id), ['A', 'B']);
});

test('lotsOfFootprint: trong lỗ → []; ngoài → []; MultiPolygon phần thứ hai; suy biến → []', () => {
  assert.deepEqual(lotsOfFootprint(rect(340, 40, 360, 60), [H]), []);
  assert.deepEqual(lotsOfFootprint(rect(310, 5, 320, 15), [H]).map(e => e.id), ['H']);
  assert.deepEqual(lotsOfFootprint(rect(1000, 1000, 1010, 1010), [A, B, H, M]), []);
  assert.deepEqual(lotsOfFootprint(rect(710, 10, 730, 30), [A, M]).map(e => e.id), ['M']);
  assert.deepEqual(lotsOfFootprint([[0, 0], [10, 0]], [A]), []);
  assert.deepEqual(lotsOfFootprint([[0, 0], [10, 0], [20, 0]], [A]), []);
});

// ── mật độ ──
const asset = (loai, bbox = { x: 50, z: 40, min: [0, 0, -40], max: [50, 5, 0] }) => ({ id: 'a-' + loai, loai, bbox });
const ctAt = (lon, lat, moHinh, extra = {}) => ({ id: `ct-${lon}-${lat}`, moHinh, trangThai: 'da-dat', lon, lat, z: 0, xoay: 0, tiLe: 1, lo: [], ...extra });
const assets = new Map([
  ['ctr', asset('cong-trinh')], // 50 × 40 = 2000
  ['ctr2', asset('cong-trinh', { x: 50, z: 20, min: [0, 0, -20], max: [50, 5, 0] })], // 50 × 20 = 1000
  ['cay', asset('cay')],
]);
const lotA = { id: 'A', chiTieu: { matDo: 25 } };

test('densityOf: 2000 + 1000 trong lô 10 000 → 0,3; vuot theo chỉ tiêu', () => {
  const cts = [ctAt(10, 10, 'ctr'), ctAt(10, 60, 'ctr2')];
  const d = densityOf(lotA, A, cts, assets, P);
  near(d.dienTichDay, 3000); near(d.dienTichLo, 10000); near(d.matDo, 0.3);
  assert.equal(d.vuot, true);
  assert.equal(densityOf({ id: 'A', chiTieu: { matDo: 70 } }, A, cts, assets, P).vuot, false);
  assert.equal(densityOf({ id: 'A', chiTieu: { matDo: '25' } }, A, cts, assets, P).vuot, true);
  assert.equal(densityOf({ id: 'A' }, A, cts, assets, P).vuot, null);
  assert.equal(densityOf({ id: 'A', chiTieu: { matDo: 'x' } }, A, cts, assets, P).vuot, null);
});

test('densityOf: cây, chờ đặt bị bỏ; asset thiếu bị bỏ; assetsById dạng object', () => {
  const cts = [ctAt(10, 10, 'ctr'), ctAt(10, 60, 'cay'), ctAt(60, 60, 'ctr', { trangThai: 'cho-dat' }), ctAt(70, 60, 'khong-co')];
  near(densityOf(lotA, A, cts, assets, P).dienTichDay, 2000);
  near(densityOf(lotA, A, cts, Object.fromEntries(assets), P).dienTichDay, 2000);
});

test('densityOf: vắt ranh chỉ tính phần trong lô', () => {
  // đáy 50×40 từ x=80..130, y=10..50 → trong A (x ≤ 100): 20×40 = 800; trong B: 30×40 = 1200
  near(densityOf(lotA, A, [ctAt(80, 10, 'ctr')], assets, P).dienTichDay, 800);
  near(densityOf({ id: 'B' }, B, [ctAt(80, 10, 'ctr')], assets, P).dienTichDay, 1200);
});

test('densityOf: đáy chồng nhau không tính đôi', () => {
  // hai đáy 2000 chồng nhau 25×40 = 1000 → hợp 3000
  near(densityOf(lotA, A, [ctAt(10, 10, 'ctr'), ctAt(35, 10, 'ctr')], assets, P).dienTichDay, 3000);
  // trùng hệt → 2000
  near(densityOf(lotA, A, [ctAt(10, 10, 'ctr'), ctAt(10, 10, 'ctr')], assets, P).dienTichDay, 2000);
});

test('densityOf: lô có lỗ trừ diện tích lỗ', () => {
  const d = densityOf({ id: 'H' }, H, [ctAt(310, 10, 'ctr')], assets, P);
  near(d.dienTichLo, 10000 - 1600);
});

test('placementsByLot / choDat', () => {
  const p1 = { id: 'p1', trangThai: 'da-dat', lo: ['A'] };
  const p2 = { id: 'p2', trangThai: 'da-dat', lo: ['A', 'B'] };
  const p3 = { id: 'p3', trangThai: 'da-dat', lo: [] };
  const p4 = { id: 'p4', trangThai: 'cho-dat', lo: [] };
  const m = placementsByLot([p1, p2, p3, p4]);
  assert.deepEqual(m.get('A').map(p => p.id), ['p1', 'p2']);
  assert.deepEqual(m.get('B').map(p => p.id), ['p2']);
  assert.deepEqual(m.get('ngoai').map(p => p.id), ['p3']);
  assert.equal(m.size, 3);
  assert.deepEqual(choDat([p1, p4]).map(p => p.id), ['p4']);
});

test('snapAngleToLot: cạnh Đông, Bắc, 45° và xa quá', () => {
  const sq = localLot('S', [rect(0, 0, 100, 100)]);
  near(snapAngleToLot([50, -5], [sq]), 90);   // cạnh dưới chạy Đông
  near(snapAngleToLot([105, 50], [sq]), 0);   // cạnh phải chạy Bắc
  near(snapAngleToLot([-5, 50], [sq]), 0);
  const diamond = localLot('D', [[[0, 0], [100, 100], [0, 200], [-100, 100]]]);
  near(snapAngleToLot([55, 45], [diamond]), 45);   // cạnh (0,0)→(100,100) chạy ĐB
  near(snapAngleToLot([-55, 45], [diamond]), 135); // cạnh (-100,100)→(0,0) chạy ĐN
  assert.equal(snapAngleToLot([50, -100], [sq]), null);
  assert.notEqual(snapAngleToLot([50, -29], [sq]), null);
  assert.equal(snapAngleToLot([50, -31], [sq]), null);
  assert.equal(snapAngleToLot([0, 0], []), null);
});

test('fixture thật: lô mẫu + đáy đặt trong CN-01', () => {
  const DIR = fileURLToPath(new URL('./fixtures/saban/du-an/mau/', import.meta.url));
  const goc = JSON.parse(fs.readFileSync(DIR + 'du-an.json', 'utf8')).goc;
  const lots = JSON.parse(fs.readFileSync(DIR + 'lo.json', 'utf8')).lo;
  const proj = makeEllipsoidProjection(goc.lat, goc.lon);
  const local = lots.map(l => lotToLocal(l, proj));
  const cn01 = local.find(l => l.id === 'lo-0001');
  const bbox = { x: 40, z: 20, min: [0, 0, -20], max: [40, 8, 0] };
  const ct = { lon: 106.8093, lat: 20.9742, xoay: 0, tiLe: 1, trangThai: 'da-dat', moHinh: 'm' };
  const ring = footprintRing(ct, bbox, proj);
  const r = lotsOfFootprint(ring, local);
  assert.deepEqual(r.map(e => e.id), ['lo-0001']);
  near(r[0].share, 1, 1e-9);
  const d = densityOf(lots[0], cn01, [ct], new Map([['m', { loai: 'cong-trinh', bbox }]]), proj);
  near(d.dienTichDay, 800, 1e-6);
  near(d.dienTichLo, 9245, 300); // chỉ tiêu dienTichM2 ≈ diện tích lô
  assert.equal(d.vuot, false);   // 800 / ~9245 < 60 %
});

// ── transform ──
test('transform: xoay la bàn — điểm 1 m về Bắc của mô hình + rotY → đúng hướng xoayBac', () => {
  for (const xoay of [0, 90, 180, 270, 45, 30]) {
    const { rotY } = placementToObject({ lon: 0, lat: 0, z: 0, xoay }, P);
    // mô hình (0, 0, −1) qua phép quay Y của three: x' = x·cos + z·sin, z' = −x·sin + z·cos
    const mx = 0, mz = -1;
    const sx = mx * Math.cos(rotY) + mz * Math.sin(rotY);
    const sz = -mx * Math.sin(rotY) + mz * Math.cos(rotY);
    const th = xoay * Math.PI / 180;
    near(sx, Math.sin(th), 1e-12, `Đông xoay=${xoay}`);  // scene x = Đông
    near(-sz, Math.cos(th), 1e-12, `Bắc xoay=${xoay}`);  // scene z = −Bắc
  }
  // xoay 90 → Bắc thành Đông: scene (1, 0, 0)
  const { rotY } = placementToObject({ lon: 0, lat: 0, z: 0, xoay: 90 }, P);
  near(rotY, -Math.PI / 2);
  near(-Math.sin(rotY), 1, 1e-12);
});

test('transform: khứ hồi 100 điểm ngẫu nhiên quanh Sông Khoai', () => {
  const proj = makeEllipsoidProjection(20.98, 106.826);
  let seed = 12345;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  for (let i = 0; i < 100; i++) {
    const ct = { lon: 106.796 + rnd() * 0.06, lat: 20.968 + rnd() * 0.025, z: rnd() * 20 - 5, xoay: rnd() * 360 };
    const p = objectToPlacementPatch(placementToObject(ct, proj, BOX), proj);
    const [x0, y0] = proj.toXY(ct.lon, ct.lat), [x1, y1] = proj.toXY(p.lon, p.lat);
    assert.ok(Math.hypot(x1 - x0, y1 - y0) < 0.01, 'vị trí lệch > 1 cm');
    near(p.z, ct.z, 0.01);
    assert.ok(p.xoay >= 0 && p.xoay < 360);
    near(p.xoay, ct.xoay, 0.01);
  }
  near(objectToPlacementPatch({ x: 0, y: 0, z: 0, rotY: Math.PI / 2 }, proj).xoay, 270);
  near(objectToPlacementPatch({ x: 0, y: 0, z: 0, rotY: -5 * Math.PI / 2 }, proj).xoay, 90);
});

test('objectToPlacementPatch: xoay làm tròn 1e-6, không −0, 359,9999999 → 0', () => {
  const P = { toXY: (lon, lat) => [lon, lat], toLL: (x, y) => [x, y] };
  const D = Math.PI / 180;
  assert.equal(objectToPlacementPatch({ x: 0, y: 0, z: 0, rotY: -29.99999999999999 * D }, P).xoay, 30);
  assert.equal(objectToPlacementPatch({ x: 0, y: 0, z: 0, rotY: -30.0000004 * D }, P).xoay, 30);
  assert.equal(objectToPlacementPatch({ x: 0, y: 0, z: 0, rotY: -12.3456789 * D }, P).xoay, 12.345679);
  assert.equal(objectToPlacementPatch({ x: 0, y: 0, z: 0, rotY: -359.9999999 * D }, P).xoay, 0);
  assert.ok(Object.is(objectToPlacementPatch({ x: 0, y: 0, z: 0, rotY: 1e-12 }, P).xoay, 0), 'không −0');
  assert.ok(Object.is(objectToPlacementPatch({ x: 0, y: 0, z: 0, rotY: -0 }, P).xoay, 0));
});

test('objectToPlacementPatch: góc âm (rotY > 0) vẫn là bội 1e-6 gọn', () => {
  const P = { toXY: (lon, lat) => [lon, lat], toLL: (x, y) => [x, y] };
  const D = Math.PI / 180;
  assert.equal(objectToPlacementPatch({ x: 0, y: 0, z: 0, rotY: 12.3456789 * D }, P).xoay, 347.654321);
  assert.equal(objectToPlacementPatch({ x: 0, y: 0, z: 0, rotY: 90.0000000001 * D }, P).xoay, 270);
});
