import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseNum, validateField, normaliseXoay, fieldsFromPlacement, patchFromEdit, detailUrl, lotsLabel, validateProp,
  parsePropValue, propValueText, MAX_PROPS,
} from '../src/saban/card-logic.js';
import { lonLatToVn2000, VN2000_GIA_DINH } from '../src/saban/vn2000.js';

const ct = { id: 'c1', lon: 106.82, lat: 20.98, z: 1.5, xoay: 30, tiLe: 1, lo: [] };

test('parseNum: dấu phẩy và dấu chấm', () => {
  assert.equal(parseNum('12,5'), 12.5);
  assert.equal(parseNum('12.5'), 12.5);
  assert.equal(parseNum('  -3 '), -3);
  assert.equal(parseNum('.5'), 0.5);
  assert.equal(parseNum('1e3'), 1000);
  assert.equal(parseNum('0'), 0);
});
test('parseNum: từ chối', () => {
  for (const bad of ['', '  ', 'abc', '1e999', '-1e999', 'NaN', 'Infinity', '1,234.5', '1.2.3', '12abc', '--1', null, undefined, '0x10'])
    assert.equal(parseNum(bad), null, JSON.stringify(bad));
});
test('validateField: miền giá trị', () => {
  assert.equal(validateField('tiLe', 0).ok, false);
  assert.equal(validateField('tiLe', 101).ok, false);
  assert.equal(validateField('tiLe', 0.01).ok, true);
  assert.equal(validateField('tiLe', 100).ok, true);
  assert.match(validateField('tiLe', 0).loi, /0,01/);
  assert.equal(validateField('lon', 181).ok, false);
  assert.equal(validateField('lon', -180).ok, true);
  assert.equal(validateField('lat', 90.0001).ok, false);
  assert.equal(validateField('lat', -90).ok, true);
  assert.equal(validateField('z', Infinity).ok, false);
  assert.equal(validateField('z', -12.5).ok, true);
  assert.equal(validateField('xoay', NaN).ok, false);
  assert.equal(validateField('foo', 1).ok, false);
  assert.equal(validateField('z', '3').ok, false, 'chỉ nhận số');
});
test('normaliseXoay', () => {
  assert.equal(normaliseXoay(-90), 270);
  assert.equal(normaliseXoay(725), 5);
  assert.equal(normaliseXoay(360), 0);
  assert.ok(Object.is(normaliseXoay(-0), 0));
  assert.equal(normaliseXoay(0), 0);
  assert.equal(normaliseXoay(359.5), 359.5);
  assert.equal(validateField('xoay', -90).value, 270);
  assert.equal(validateField('xoay', 725).value, 5);
});
test('fieldsFromPlacement: chuỗi định dạng đồng bộ E/N và lon/lat', () => {
  const f = fieldsFromPlacement(ct, VN2000_GIA_DINH);
  const v = lonLatToVn2000(ct.lon, ct.lat);
  assert.equal(f.e, v.x.toFixed(3));
  assert.equal(f.n, v.y.toFixed(3));
  assert.equal(f.lon, '106.8200000');
  assert.equal(f.lat, '20.9800000');
  assert.equal(f.z, '1.5');
  assert.equal(f.xoay, '30');
  assert.equal(f.tiLe, '1');
  const g = fieldsFromPlacement({ ...ct, z: undefined, xoay: undefined, tiLe: undefined });
  assert.deepEqual([g.z, g.xoay, g.tiLe], ['0', '0', '1']);
});
test('fieldsFromPlacement: chưa có vị trí (cho-dat) → ô trống', () => {
  const f = fieldsFromPlacement({ lon: null, lat: undefined, z: 0 });
  assert.deepEqual([f.e, f.n, f.lon, f.lat], ['', '', '', '']);
});
test('patchFromEdit: E/N sang { lon, lat } khứ hồi', () => {
  const f = fieldsFromPlacement(ct);
  const e0 = Number(f.e);
  const r = patchFromEdit('e', String(e0 + 10).replace('.', ','), ct);
  assert.deepEqual(Object.keys(r.patch).sort(), ['lat', 'lon']);
  const back = lonLatToVn2000(r.patch.lon, r.patch.lat);
  assert.ok(Math.abs(back.x - (e0 + 10)) < 1e-3, `E ${back.x}`);
  assert.ok(Math.abs(back.y - Number(f.n)) < 1e-3, `N ${back.y}`);
  assert.ok(r.patch.lon > ct.lon, 'Đông tăng thì lon tăng');
  assert.equal(r.patch.lon, Math.round(r.patch.lon * 1e9) / 1e9, 'làm tròn 1e-9');
  const rn = patchFromEdit('n', String(Number(f.n) - 25), ct);
  assert.ok(rn.patch.lat < ct.lat);
  const backN = lonLatToVn2000(rn.patch.lon, rn.patch.lat);
  assert.ok(Math.abs(backN.y - (Number(f.n) - 25)) < 1e-3 && Math.abs(backN.x - Number(f.e)) < 1e-3);
});
test('patchFromEdit: các trường khác, không đổi, lỗi', () => {
  assert.deepEqual(patchFromEdit('lon', '106,9', ct).patch, { lon: 106.9, lat: ct.lat });
  assert.deepEqual(patchFromEdit('lat', '21', ct).patch, { lon: ct.lon, lat: 21 });
  assert.deepEqual(patchFromEdit('z', '12,5', ct).patch, { z: 12.5 });
  assert.deepEqual(patchFromEdit('tiLe', '12,5', ct).patch, { tiLe: 12.5 });
  assert.deepEqual(patchFromEdit('xoay', '-90', ct).patch, { xoay: 270 });
  assert.deepEqual(patchFromEdit('xoay', '725', { ...ct, xoay: 0 }).patch, { xoay: 5 });
  assert.equal(patchFromEdit('z', '1.5', ct).patch, null, 'không đổi thì patch null');
  assert.equal(patchFromEdit('xoay', '390', ct).patch, null, '390 trùng 30');
  assert.equal(patchFromEdit('lon', '106.82000001', ct).patch, null, 'chênh dưới độ chính xác hiển thị');
  assert.equal(patchFromEdit('e', fieldsFromPlacement(ct).e, ct).patch, null);
  assert.ok(patchFromEdit('z', 'abc', ct).loi);
  assert.ok(patchFromEdit('z', '1e999', ct).loi);
  assert.ok(patchFromEdit('z', '  ', ct).loi);
  assert.ok(patchFromEdit('tiLe', '0', ct).loi);
  assert.ok(patchFromEdit('tiLe', '101', ct).loi);
  assert.ok(patchFromEdit('lat', '91', ct).loi);
  assert.ok(patchFromEdit('e', 'x', ct).loi);
  assert.ok(patchFromEdit('e', '1e9', ct).loi, 'E ngoài miền thì bị loại');
  assert.ok(patchFromEdit('nope', '1', ct).loi);
});
test('detailUrl mã hoá / và khoảng trắng', () => {
  assert.equal(detailUrl('mau', 'c1'), 'chitiet.html?du-an=mau&ct=c1');
  const u = detailUrl('a/b c', 'x&y=1');
  assert.equal(u, 'chitiet.html?du-an=a%2Fb%20c&ct=x%26y%3D1');
  const p = new URL(u, 'http://h/').searchParams;
  assert.equal(p.get('du-an'), 'a/b c');
  assert.equal(p.get('ct'), 'x&y=1');
});
test('lotsLabel', () => {
  const t = id => `Lô ${id}`;
  assert.equal(lotsLabel({ lo: [] }, t), 'Ngoài lô');
  assert.equal(lotsLabel({}, t), 'Ngoài lô');
  assert.equal(lotsLabel({ lo: ['a', 'b'] }, t), 'Lô a, Lô b');
});
test('validateProp', () => {
  assert.equal(validateProp('Chủ đầu tư', 'X', []).ok, true);
  assert.equal(validateProp('', 'x', []).ok, false);
  assert.equal(validateProp('   ', 'x', []).ok, false);
  assert.equal(validateProp('k'.repeat(64), 'x', []).ok, true);
  assert.equal(validateProp('k'.repeat(65), 'x', []).ok, false);
  for (const k of ['__proto__', 'constructor', 'prototype']) assert.equal(validateProp(k, 'x', []).ok, false, k);
  assert.ok(validateProp('__proto__', 'x', []).loi);
  assert.equal(validateProp('a', 'x', ['a']).ok, false);
  assert.match(validateProp('a', 'x', ['a']).loi, /đã có/);
  assert.equal(validateProp('moi', 'x', Array.from({ length: MAX_PROPS }, (_, i) => 'k' + i)).ok, false);
  assert.equal(validateProp('moi', 'x', Array.from({ length: MAX_PROPS - 1 }, (_, i) => 'k' + i)).ok, true);
});
test('giá trị thuộc tính: số giữ số khi sạch', () => {
  assert.equal(parsePropValue('12'), 12);
  assert.equal(parsePropValue('-3.5'), -3.5);
  assert.equal(parsePropValue('007'), '007');
  assert.equal(parsePropValue('1e3'), '1e3');
  assert.equal(parsePropValue('12,5'), '12,5');
  assert.equal(parsePropValue(' abc '), ' abc ');
  assert.equal(parsePropValue(''), '');
  assert.equal(propValueText(12), '12');
  assert.equal(propValueText('x'), 'x');
  assert.equal(propValueText(null), '');
  assert.equal(propValueText({ a: 1 }), '{"a":1}');
});

test('normaliseXoay: không bao giờ trả 360 sau làm tròn', () => {
  assert.equal(normaliseXoay(-1e-12), 0);
  assert.equal(normaliseXoay(359.9999999), 0);
  assert.equal(normaliseXoay(359.9999996), 0);
  assert.equal(normaliseXoay(719.9999999), 0);
  assert.equal(normaliseXoay(359.999999), 359.999999);
  assert.ok(Object.is(normaliseXoay(-1e-12), 0));
  for (const v of [-1e-9, 360 - 1e-9, 1e-13, -360, 1e9 + 0.0000004]) assert.ok(normaliseXoay(v) >= 0 && normaliseXoay(v) < 360, String(v));
});
test('parseNum: dấu trừ Unicode (− và –) thành ASCII', () => {
  assert.equal(parseNum('\u221290'), -90);
  assert.equal(parseNum('\u201312,5'), -12.5);
  assert.equal(parseNum(' \u22123 '), -3);
  assert.equal(parseNum('1\u22122'), null, 'dấu trừ giữa số vẫn không hợp lệ');
  assert.equal(patchFromEdit('xoay', '\u221290', ct).patch.xoay, 270);
});
test('ngoài miền VN2000: ô E/N trống, không "NaN"; sửa E/N bị từ chối', () => {
  const far = { ...ct, lon: 107.75 + 7, lat: 20 };
  const f = fieldsFromPlacement(far);
  assert.deepEqual([f.e, f.n], ['', '']);
  assert.equal(f.lon, '114.7500000');
  for (const v of Object.values(f)) assert.ok(!/NaN|Infinity/.test(v), v);
  const r = patchFromEdit('e', '500000', far);
  assert.ok(r.loi && !r.patch);
  const nan = fieldsFromPlacement({ ...ct, lon: NaN, lat: 20 });
  assert.deepEqual([nan.e, nan.n, nan.lon], ['', '', '']);
  // sửa lon/lat vẫn được khi E/N không tính được
  assert.deepEqual(patchFromEdit('lon', '107', far).patch, { lon: 107, lat: 20 });
  // E/N dẫn tới lon cách trục ≥ 6° bị loại
  assert.ok(patchFromEdit('e', '1000000000', ct).loi);
  assert.ok(patchFromEdit('e', '5000000', ct).loi || patchFromEdit('e', '5000000', ct).patch, 'không ném');
  const ok = patchFromEdit('e', String(Number(fieldsFromPlacement(ct).e) + 1000), ct);
  assert.ok(Number.isFinite(ok.patch.lon) && Number.isFinite(ok.patch.lat));
});
