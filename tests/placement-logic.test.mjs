import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEllipsoidProjection } from '../src/saban/proj.js';
import {
  groupForInstancing, diffPlacements, nextDuplicate, keyAction, placeholderBox, yawOf, isClick, loaiOf, isMeaningfulChange, shouldWrite,
  assetSignature, PAGE_MIN_INSTANCES,
} from '../src/saban/placement-logic.js';
import { objectToPlacementPatch } from '../src/saban/transform.js';

const near = (a, b, eps = 1e-9, msg = '') => assert.ok(Math.abs(a - b) < eps, `${msg} ${a} ≠ ${b}`);
const ct = (id, moHinh, extra = {}) => ({ id, moHinh, ten: 'CT ' + id, trangThai: 'da-dat', lon: 106.8, lat: 20.97, z: 0, xoay: 0, tiLe: 1, lo: [], thuocTinh: {}, ...extra });
const many = (n, moHinh, extra) => Array.from({ length: n }, (_, i) => ct(`${moHinh}-${i}`, moHinh, extra));
const ASSETS = new Map([
  ['cay', { id: 'cay', loai: 'cay' }],
  ['den', { id: 'den', loai: 'den' }],
  ['nha', { id: 'nha', loai: 'cong-trinh' }],
  ['khac', { id: 'khac', loai: 'khac' }],
]);

// ── instancing ──
test('groupForInstancing: 19 cây → đơn, 20 cây → instanced', () => {
  const a = groupForInstancing(many(19, 'cay'), ASSETS);
  assert.equal(a.instanced.size, 0);
  assert.equal(a.single.length, 19);
  const b = groupForInstancing(many(20, 'cay'), ASSETS);
  assert.deepEqual([...b.instanced.keys()], ['cay']);
  assert.equal(b.instanced.get('cay').length, 20);
  assert.deepEqual(b.single, []);
});

test('groupForInstancing: công trình/khác không bao giờ instanced; đèn có; ngưỡng tuỳ chọn', () => {
  const r = groupForInstancing([...many(30, 'nha'), ...many(25, 'den'), ...many(25, 'khac')], ASSETS);
  assert.deepEqual([...r.instanced.keys()], ['den']);
  assert.equal(r.single.length, 55);
  assert.ok(r.single.every(id => !id.startsWith('den')));
  assert.equal(groupForInstancing(many(5, 'cay'), ASSETS, { minInstances: 5 }).instanced.get('cay').length, 5);
});

test('groupForInstancing: ngưỡng theo lớp (trang demo): công trình 6 chỗ → instanced, 5 → đơn', () => {
  const opts = { minInstances: PAGE_MIN_INSTANCES };
  const six = groupForInstancing(many(6, 'nha'), ASSETS, opts);
  assert.deepEqual([...six.instanced.keys()], ['nha']);
  assert.equal(six.instanced.get('nha').length, 6);
  assert.deepEqual(six.single, []);
  const five = groupForInstancing(many(5, 'nha'), ASSETS, opts);
  assert.equal(five.instanced.size, 0);
  assert.equal(five.single.length, 5);
  // cây/đèn/khác cũng theo ngưỡng 6; lớp vắng mặt trong object → không instancing
  const r = groupForInstancing([...many(6, 'cay'), ...many(6, 'den'), ...many(6, 'khac')], ASSETS, opts);
  assert.deepEqual([...r.instanced.keys()].sort(), ['cay', 'den', 'khac']);
  const onlyTrees = groupForInstancing([...many(8, 'nha'), ...many(8, 'cay')], ASSETS, { minInstances: { cay: 3 } });
  assert.deepEqual([...onlyTrees.instanced.keys()], ['cay']);
  assert.equal(onlyTrees.single.length, 8);
  // pinned tách ra đơn với ngưỡng theo lớp
  const p = groupForInstancing(many(6, 'nha'), ASSETS, { ...opts, pinned: 'nha-2' });
  assert.equal(p.instanced.get('nha').length, 5);
  assert.deepEqual(p.single, ['nha-2']);
});

test('groupForInstancing: cho-dat bị loại (không đếm, không trả); asset thiếu → đơn; nhận object/hàm', () => {
  const cts = [...many(19, 'cay'), ct('x', 'cay', { trangThai: 'cho-dat' }), ct('u', 'khong-co')];
  const r = groupForInstancing(cts, ASSETS);
  assert.equal(r.instanced.size, 0, 'cho-dat không đủ ngưỡng 20');
  assert.ok(!r.single.includes('x'));
  assert.ok(r.single.includes('u'));
  assert.equal(groupForInstancing(many(20, 'cay'), Object.fromEntries(ASSETS)).instanced.size, 1);
  assert.equal(groupForInstancing(many(20, 'cay'), id => ASSETS.get(id)).instanced.size, 1);
});

test('groupForInstancing: chỗ đang chọn (pinned) tách ra đơn nhưng vẫn tính ngưỡng', () => {
  const r = groupForInstancing(many(20, 'cay'), ASSETS, { pinned: 'cay-3' });
  assert.equal(r.instanced.get('cay').length, 19);
  assert.ok(!r.instanced.get('cay').includes('cay-3'));
  assert.deepEqual(r.single, ['cay-3']);
});

// ── diff ──
test('diffPlacements: thêm / sửa / xoá; không đổi → rỗng', () => {
  const prev = new Map([['a', ct('a', 'nha')], ['b', ct('b', 'nha')], ['c', ct('c', 'nha')]]);
  const same = diffPlacements(prev, [ct('a', 'nha'), ct('b', 'nha'), ct('c', 'nha')]);
  assert.deepEqual([same.add.length, same.update.length, same.remove.length], [0, 0, 0]);
  const d = diffPlacements(prev, [ct('a', 'nha', { lon: 106.9 }), ct('c', 'nha'), ct('d', 'nha')]);
  assert.deepEqual(d.add.map(c => c.id), ['d']);
  assert.deepEqual(d.update.map(c => c.id), ['a']);
  assert.deepEqual(d.remove, ['b']);
});

test('diffPlacements: mỗi trường lon/lat/z/xoay/tiLe/moHinh/trangThai đều là "sửa"; ten/lo/thuocTinh thì không', () => {
  const base = ct('a', 'nha');
  const prev = new Map([['a', base]]);
  for (const [k, v] of [['lon', 1], ['lat', 1], ['z', 3], ['xoay', 45], ['tiLe', 2], ['moHinh', 'cay']]) {
    assert.deepEqual(diffPlacements(prev, [{ ...base, [k]: v }]).update.map(c => c.id), ['a'], k);
  }
  for (const [k, v] of [['ten', 'khác'], ['lo', ['lo-1']], ['thuocTinh', { a: 1 }]]) {
    assert.equal(diffPlacements(prev, [{ ...base, [k]: v }]).update.length, 0, k);
  }
});

test('diffPlacements: da-dat → cho-dat là xoá; cho-dat mới không thêm', () => {
  const prev = new Map([['a', ct('a', 'nha')]]);
  const d = diffPlacements(prev, [ct('a', 'nha', { trangThai: 'cho-dat' }), ct('b', 'nha', { trangThai: 'cho-dat' })]);
  assert.deepEqual(d.remove, ['a']);
  assert.equal(d.add.length, 0);
  assert.equal(d.update.length, 0);
});

// ── nhân bản ──
test('nextDuplicate: lệch 10 m về Đông, giữ mẫu/xoay/tỉ lệ/z/thuộc tính, không id/lo/ngayTao', () => {
  const proj = makeEllipsoidProjection(20.975, 106.81);
  const src = ct('a', 'nha', { xoay: 30, tiLe: 1.5, z: 2, thuocTinh: { tang: 3 }, ngayTao: '2026-01-01', ngaySua: 'x', lo: ['lo-1'] });
  const b = nextDuplicate(src, {}, proj);
  const [x0, y0] = proj.toXY(src.lon, src.lat), [x1, y1] = proj.toXY(b.lon, b.lat);
  near(x1 - x0, 10, 1e-6, 'Đông');
  near(y1 - y0, 0, 1e-6, 'Bắc');
  for (const k of ['id', 'lo', 'ngayTao', 'ngaySua', 'trangThai']) assert.ok(!(k in b), k);
  assert.deepEqual({ moHinh: b.moHinh, ten: b.ten, xoay: b.xoay, tiLe: b.tiLe, z: b.z, thuocTinh: b.thuocTinh },
    { moHinh: 'nha', ten: 'CT a', xoay: 30, tiLe: 1.5, z: 2, thuocTinh: { tang: 3 } });
  assert.notEqual(b.thuocTinh, src.thuocTinh, 'chép sâu');
  const c = nextDuplicate(src, { dx: 25 }, proj);
  near(proj.toXY(c.lon, c.lat)[0] - x0, 25, 1e-6);
});

// ── phím ──
const K = (key, extra = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, target: { tag: 'CANVAS' }, ...extra });
const SEL = { selected: 'a', placing: false };

test('keyAction: bảng phím khi đang chọn', () => {
  const rows = [
    ['g', 'translate'], ['G', 'translate'], ['r', 'rotate'], ['R', 'rotate'],
    ['Delete', 'delete'], ['Backspace', 'delete'], ['Escape', 'escape'], ['x', null], ['d', null],
  ];
  for (const [key, want] of rows) assert.equal(keyAction(K(key), SEL), want, key);
  assert.equal(keyAction(K('d', { ctrlKey: true }), SEL), 'duplicate');
  assert.equal(keyAction(K('D', { metaKey: true }), SEL), 'duplicate');
  assert.equal(keyAction(K('r', { ctrlKey: true }), SEL), null, 'Ctrl+R là tải lại trang');
  assert.equal(keyAction(K('g', { altKey: true }), SEL), null);
  assert.equal(keyAction(K('Delete', { repeat: true }), SEL), null, 'giữ phím không xoá liên tục');
});

test('keyAction: không có chọn → chỉ Esc khi đang đặt; không gì cả khi rảnh', () => {
  const idle = { selected: null, placing: false };
  for (const k of ['g', 'r', 'Delete', 'Escape']) assert.equal(keyAction(K(k), idle), null, k);
  assert.equal(keyAction(K('d', { ctrlKey: true }), idle), null);
  assert.equal(keyAction(K('Escape'), { selected: null, placing: true }), 'escape');
});

test('keyAction: bỏ qua khi đang gõ trong input/textarea/select/contenteditable', () => {
  for (const tag of ['INPUT', 'TEXTAREA', 'SELECT', 'input']) {
    assert.equal(keyAction(K('g', { target: { tag } }), SEL), null, tag);
    assert.equal(keyAction(K('Delete', { target: { tag } }), SEL), null, tag);
  }
  assert.equal(keyAction(K('Delete', { target: { tag: 'DIV', isContentEditable: true } }), SEL), null);
  assert.equal(keyAction(K('Delete', { target: { tagName: 'INPUT' } }), SEL), null, 'phần tử DOM thật dùng tagName');
  assert.equal(keyAction(K('Delete', { target: { tagName: 'BODY' } }), SEL), 'delete');
  assert.equal(keyAction(K('Delete', { target: null }), SEL), 'delete');
});

// ── hộp tạm ──
test('placeholderBox: kích thước + tâm của bbox (toạ độ mẫu, nằm trong gốc đã nâng); tỉ lệ; bbox hỏng → 1 m', () => {
  const b = { x: 40, y: 10, z: 20, min: [0, -2, -20], max: [40, 8, 0] };
  // đáy hộp = min[1] = −2 ⇒ gốc nâng groundOffset = 2 đặt đáy hộp đúng mặt đất như mô hình
  assert.deepEqual(placeholderBox(b), { size: [40, 10, 20], center: [20, 3, -10] });
  assert.deepEqual(placeholderBox(b, 2), { size: [80, 20, 40], center: [40, 6, -20] });
  assert.deepEqual(placeholderBox(null), { size: [1, 1, 1], center: [0.5, 0.5, -0.5] });
  const flat = placeholderBox({ x: 10, y: 0, z: 10, min: [0, 0, -10], max: [10, 0, 0] });
  assert.ok(flat.size[1] >= 0.1, 'mặt phẳng vẫn thấy được');
});

// ── góc xoay từ quaternion ──
test('yawOf: quaternion quay quanh Y → rotY; qua objectToPlacementPatch ra xoay la bàn', () => {
  const P = { toXY: (lon, lat) => [lon, lat], toLL: (x, y) => [x, y] };
  const qY = phi => ({ x: 0, y: Math.sin(phi / 2), z: 0, w: Math.cos(phi / 2) });
  for (const deg of [0, 30, 90, 135, 180, 225, 270, 359]) {
    const rotY = -deg * Math.PI / 180;
    const got = yawOf(qY(rotY));
    near(Math.cos(got), Math.cos(rotY), 1e-12, `cos ${deg}`);
    near(Math.sin(got), Math.sin(rotY), 1e-12, `sin ${deg}`);
    near(objectToPlacementPatch({ x: 0, y: 0, z: 0, rotY: got }, P).xoay, deg % 360, 1e-9, `xoay ${deg}`);
  }
  // Euler XYZ đổi dấu khi |góc| > 90°: yawOf không bị ảnh hưởng (quaternion Y thuần, góc 135° = rotY −135°)
  near(objectToPlacementPatch({ x: 0, y: 0, z: 0, rotY: yawOf(qY(-3 * Math.PI / 4)) }, P).xoay, 135, 1e-9);
});

test('objectToPlacementPatch: rotY 0 → xoay +0 (không −0)', () => {
  const P = { toXY: (lon, lat) => [lon, lat], toLL: (x, y) => [x, y] };
  assert.ok(Object.is(objectToPlacementPatch({ x: 0, y: 0, z: 0, rotY: 0 }, P).xoay, 0));
});

// ── bấm / lớp ──
test('isClick: nút trái, lệch ≤ 4 px; chuột phải/giữa hoặc kéo → không', () => {
  const d = { x: 100, y: 100, button: 0, isPrimary: true };
  assert.equal(isClick(d, { x: 103, y: 102 }), true);
  assert.equal(isClick(d, { x: 104, y: 100 }), true);
  assert.equal(isClick(d, { x: 105, y: 100 }), false);
  assert.equal(isClick({ ...d, button: 2 }, { x: 100, y: 100 }), false);
  assert.equal(isClick({ ...d, button: 1 }, { x: 100, y: 100 }), false);
  assert.equal(isClick({ ...d, isPrimary: false }, { x: 100, y: 100 }), false);
  assert.equal(isClick(null, { x: 100, y: 100 }), false);
});

test('loaiOf: loại hợp lệ giữ nguyên; thiếu/lạ → khac', () => {
  assert.equal(loaiOf({ loai: 'cay' }), 'cay');
  assert.equal(loaiOf({ loai: 'cong-trinh' }), 'cong-trinh');
  assert.equal(loaiOf({ loai: 'xe' }), 'khac');
  assert.equal(loaiOf(undefined), 'khac');
});

// ── phím trong vùng [data-no-shortcuts] (thư viện, thẻ công trình, bảng lô) ──
test('keyAction: bỏ qua mọi phím khi đích nằm trong [data-no-shortcuts]', () => {
  const inside = { tagName: 'BUTTON', closest: sel => (sel === '[data-no-shortcuts]' ? {} : null) };
  const outside = { tagName: 'BUTTON', closest: () => null };
  for (const k of ['Delete', 'Backspace', 'g', 'r']) assert.equal(keyAction(K(k, { target: inside }), SEL), null, k);
  assert.equal(keyAction(K('d', { ctrlKey: true, target: inside }), SEL), null, 'Ctrl+D');
  assert.equal(keyAction(K('Delete', { target: outside }), SEL), 'delete', 'ngoài vùng → vẫn xoá');
  assert.equal(keyAction(K('Delete', { target: { tagName: 'CANVAS' } }), SEL), 'delete', 'đích không có closest');
});

// ── thay đổi đáng ghi ──
test('isMeaningfulChange: nhiễu số (xoay, lon/lat 1e-9°, z 1e-6 m) → không ghi', () => {
  const prev = ct('a', 'nha', { xoay: 30, z: 0, lo: ['lo-1'] });
  assert.equal(isMeaningfulChange(prev, { lon: prev.lon, lat: prev.lat, z: 0, xoay: 30, tiLe: 1 }), false, 'y nguyên');
  assert.equal(isMeaningfulChange(prev, { xoay: 29.99999999999999 }), false, 'xoay nhiễu');
  assert.equal(isMeaningfulChange(prev, { lon: prev.lon + 5e-10, lat: prev.lat - 5e-10 }), false, 'lon/lat < 1e-9°');
  assert.equal(isMeaningfulChange(prev, { z: 4e-7 }), false, 'z < 1e-6 m');
  assert.equal(isMeaningfulChange({ ...prev, xoay: 0 }, { xoay: 359.9999999999 }), false, 'xoay quanh 0/360');
  assert.equal(isMeaningfulChange(prev, { lo: ['lo-1'] }), false, 'cùng lô');
  assert.equal(isMeaningfulChange(prev, {}), false, 'rỗng');
  assert.equal(isMeaningfulChange(prev, null), false, 'null');
});

test('isMeaningfulChange: đổi thật → ghi', () => {
  const prev = ct('a', 'nha', { xoay: 30, z: 0, lo: ['lo-1'], thuocTinh: { a: 1 } });
  assert.equal(isMeaningfulChange(prev, { xoay: 30.001 }), true);
  assert.equal(isMeaningfulChange(prev, { lon: prev.lon + 1e-7 }), true);
  assert.equal(isMeaningfulChange(prev, { lat: prev.lat - 1e-7 }), true);
  assert.equal(isMeaningfulChange(prev, { z: 0.01 }), true);
  assert.equal(isMeaningfulChange(prev, { tiLe: 1.5 }), true);
  assert.equal(isMeaningfulChange(prev, { lo: ['lo-2'] }), true);
  assert.equal(isMeaningfulChange(prev, { lo: [] }), true);
  assert.equal(isMeaningfulChange(prev, { ten: 'Khác' }), true);
  assert.equal(isMeaningfulChange(prev, { thuocTinh: { a: 2 } }), true);
  assert.equal(isMeaningfulChange(prev, { trangThai: 'cho-dat' }), true);
  assert.equal(isMeaningfulChange({ ...prev, z: undefined }, { z: 0 }), false, 'z thiếu coi là 0');
});

test('isMeaningfulChange: biên ngưỡng = nửa bước làm tròn cho từng trường', () => {
  const base = ct('a', 'nha', { lon: 106.8, lat: 20.97, z: 5, xoay: 30, tiLe: 2 });
  const steps = { xoay: 1e-6, z: 1e-6, lon: 1e-9, lat: 1e-9, tiLe: 1e-9 };
  for (const [k, e] of Object.entries(steps)) {
    assert.equal(isMeaningfulChange(base, { [k]: base[k] }), false, `${k}: 0`);
    assert.equal(isMeaningfulChange(base, { [k]: base[k] + e * 0.4 }), false, `${k}: +0,4·EPS`);
    assert.equal(isMeaningfulChange(base, { [k]: base[k] - e * 0.4 }), false, `${k}: −0,4·EPS`);
    assert.equal(isMeaningfulChange(base, { [k]: base[k] + e * 0.6 }), true, `${k}: +0,6·EPS`);
    assert.equal(isMeaningfulChange(base, { [k]: base[k] - e * 0.6 }), true, `${k}: −0,6·EPS`);
    assert.equal(isMeaningfulChange(base, { [k]: base[k] + e }), true, `${k}: +EPS`);
    assert.equal(isMeaningfulChange(base, { [k]: base[k] - e }), true, `${k}: −EPS`);
  }
  assert.equal(isMeaningfulChange({ ...base, xoay: 0 }, { xoay: 359.999999 }), true, 'xoay 0 → 359,999999 (−1e-6) là đổi thật');
});

test('shouldWrite: không đổi chỉ bỏ khi không có lệnh ghi đang bay cho chỗ đặt đó', () => {
  assert.equal(shouldWrite({ changed: true, inFlight: 0 }), true);
  assert.equal(shouldWrite({ changed: true, inFlight: 2 }), true);
  assert.equal(shouldWrite({ changed: false, inFlight: 0 }), false);
  assert.equal(shouldWrite({ changed: false, inFlight: 1 }), true, 'kéo về chỗ cũ khi lệnh trước còn bay → vẫn ghi');
  assert.equal(shouldWrite({ changed: false }), false);
});

test('keyAction: thanh công cụ / tab / nút đầu trang (trong [data-no-shortcuts]) không kích phím', () => {
  const zone = { tagName: 'BUTTON', closest: s => (s === '[data-no-shortcuts]' ? { id: 'tools' } : null) };
  for (const k of ['Delete', 'g', 'r']) assert.equal(keyAction(K(k, { target: zone }), SEL), null, k);
  assert.equal(keyAction(K('Escape', { target: zone }), { selected: 'a', placing: true }), null, 'Esc trong vùng: chủ tự xử lý');
});

// ── chữ ký asset (dựng lại khi heSo/bbox đổi dù cùng file) ──
test('assetSignature: cùng file, heSo/bbox khác → khác; giống hệt → bằng; thiếu asset → chuỗi rỗng', () => {
  const a = { id: 'm', file: 'abc.glb', heSo: 1, bbox: { x: 10, y: 4, z: 20, min: [0, 0, 0], max: [10, 4, 20] } };
  const sig = assetSignature(a);
  assert.equal(assetSignature({ ...a, bbox: structuredClone(a.bbox) }), sig);
  assert.equal(assetSignature({ ...a, ten: 'tên khác', anh: 'x.png' }), sig); // không phải trường hình
  const b = { ...a, heSo: 0.01, bbox: { x: 0.1, y: 0.04, z: 0.2, min: [0, 0, 0], max: [0.1, 0.04, 0.2] } };
  assert.notEqual(assetSignature(b), sig);
  assert.notEqual(assetSignature({ ...a, heSo: 0.01 }), sig);
  assert.notEqual(assetSignature({ ...a, bbox: { ...a.bbox, min: [0, -1, 0] } }), sig);
  assert.notEqual(assetSignature({ ...a, file: 'def.glb' }), sig);
  assert.equal(assetSignature({ ...a, heSo: undefined }), assetSignature({ ...a, heSo: 1 }));
  assert.equal(assetSignature(undefined), '');
  assert.equal(typeof assetSignature({ id: 'x' }), 'string');
});
