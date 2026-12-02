import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validatePlacement, validatePatch, PATCH_KEYS } from '../server/placements.mjs';

const assets = new Map([['mh-a', { id: 'mh-a', ten: 'Nhà A' }]]);
const ctx = { assets, lotIds: new Set(['lo-1', 'lo-2']) };
const ok = (input, c = ctx) => {
  const r = validatePlacement(input, c);
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.value;
};
const bad = (input, c = ctx, fn = validatePlacement) => {
  const r = fn(input, c);
  assert.equal(r.ok, false, `đáng lẽ lỗi: ${JSON.stringify(input)}`);
  assert.equal(typeof r.loi, 'string');
  return r;
};

test('validatePlacement: hợp lệ tối thiểu → mặc định', () => {
  const v = ok({ moHinh: 'mh-a', lon: 106.8, lat: 20.9 });
  assert.deepEqual(v, { moHinh: 'mh-a', ten: 'Nhà A', trangThai: 'da-dat', lon: 106.8, lat: 20.9, z: 0, xoay: 0, tiLe: 1, lo: [], thuocTinh: {} });
});

test('validatePlacement: assets dạng object thường cũng được', () => {
  const v = ok({ moHinh: 'mh-a', lon: 1, lat: 1 }, { assets: { 'mh-a': { id: 'mh-a', ten: 'X' } }, lotIds: new Set() });
  assert.equal(v.ten, 'X');
  const r = bad({ moHinh: 'toString', lon: 1, lat: 1 }, { assets: {}, lotIds: new Set() });
  assert.equal(r.ma, 'MO_HINH');
});

test('validatePlacement: moHinh không có trong thư viện → ma MO_HINH', () => {
  assert.equal(bad({ moHinh: 'mh-zzz', lon: 1, lat: 1 }).ma, 'MO_HINH');
  assert.equal(bad({ lon: 1, lat: 1 }).ma, 'MO_HINH');
  assert.equal(bad({ moHinh: 5, lon: 1, lat: 1 }).ma, 'MO_HINH');
});

test('validatePlacement: input không phải object', () => {
  for (const x of [null, undefined, 5, 'a', []]) bad(x);
});

test('validatePlacement: số — chuỗi, NaN, Infinity, null bị từ chối', () => {
  for (const k of ['lon', 'lat', 'z', 'xoay', 'tiLe']) {
    for (const x of ['12', 'abc', NaN, Infinity, -Infinity, null, true, {}, []]) {
      bad({ moHinh: 'mh-a', lon: 1, lat: 1, [k]: x });
    }
  }
  bad({ moHinh: 'mh-a', lat: 1 }); // thiếu lon
  bad({ moHinh: 'mh-a', lon: 1 }); // thiếu lat
});

test('validatePlacement: biên lon/lat/tiLe', () => {
  ok({ moHinh: 'mh-a', lon: -180, lat: -90 });
  ok({ moHinh: 'mh-a', lon: 180, lat: 90 });
  bad({ moHinh: 'mh-a', lon: 180.0001, lat: 0 });
  bad({ moHinh: 'mh-a', lon: -181, lat: 0 });
  bad({ moHinh: 'mh-a', lon: 0, lat: 91 });
  bad({ moHinh: 'mh-a', lon: 0, lat: -90.5 });
  ok({ moHinh: 'mh-a', lon: 0, lat: 0, tiLe: 0.01 });
  ok({ moHinh: 'mh-a', lon: 0, lat: 0, tiLe: 100 });
  bad({ moHinh: 'mh-a', lon: 0, lat: 0, tiLe: 0 });
  bad({ moHinh: 'mh-a', lon: 0, lat: 0, tiLe: 0.0099 });
  bad({ moHinh: 'mh-a', lon: 0, lat: 0, tiLe: 100.01 });
  bad({ moHinh: 'mh-a', lon: 0, lat: 0, tiLe: -1 });
});

test('validatePlacement: xoay chuẩn hoá về [0,360)', () => {
  const x = v => ok({ moHinh: 'mh-a', lon: 0, lat: 0, xoay: v }).xoay;
  assert.equal(x(-90), 270);
  assert.equal(x(360), 0);
  assert.equal(x(725), 5);
  assert.equal(x(0), 0);
  assert.equal(x(359.5), 359.5);
  assert.equal(x(-360), 0);
  assert.ok(Object.is(x(-0), 0));
  assert.ok(x(-1e-20) >= 0 && x(-1e-20) < 360);
});

test('validatePlacement: ten — mặc định tên mô hình, cắt ký tự điều khiển, tối đa 120', () => {
  assert.equal(ok({ moHinh: 'mh-a', lon: 0, lat: 0, ten: '  Nhà\u0007 B\n ' }).ten, 'Nhà B');
  assert.equal(ok({ moHinh: 'mh-a', lon: 0, lat: 0, ten: '   ' }).ten, 'Nhà A');
  assert.equal(ok({ moHinh: 'mh-a', lon: 0, lat: 0, ten: 'a'.repeat(120) }).ten.length, 120);
  bad({ moHinh: 'mh-a', lon: 0, lat: 0, ten: 'a'.repeat(121) });
  bad({ moHinh: 'mh-a', lon: 0, lat: 0, ten: 5 });
  bad({ moHinh: 'mh-a', lon: 0, lat: 0, ten: null });
});

test('validatePlacement: trangThai', () => {
  assert.equal(ok({ moHinh: 'mh-a', lon: 0, lat: 0, trangThai: 'cho-dat' }).trangThai, 'cho-dat');
  assert.equal(ok({ moHinh: 'mh-a', lon: 0, lat: 0, trangThai: 'da-dat' }).trangThai, 'da-dat');
  bad({ moHinh: 'mh-a', lon: 0, lat: 0, trangThai: 'khac' });
  bad({ moHinh: 'mh-a', lon: 0, lat: 0, trangThai: 1 });
});

test('validatePlacement: lo — bỏ id lạ, bỏ trùng, tối đa 50, sai kiểu → lỗi', () => {
  assert.deepEqual(ok({ moHinh: 'mh-a', lon: 0, lat: 0, lo: ['lo-1', 'lo-ma', 'lo-2', 'lo-1'] }).lo, ['lo-1', 'lo-2']);
  bad({ moHinh: 'mh-a', lon: 0, lat: 0, lo: 'lo-1' });
  bad({ moHinh: 'mh-a', lon: 0, lat: 0, lo: [1] });
  bad({ moHinh: 'mh-a', lon: 0, lat: 0, lo: null });
  const nhieu = Array.from({ length: 51 }, (_, i) => `lo-${i}`);
  const c = { assets, lotIds: new Set(nhieu) };
  ok({ moHinh: 'mh-a', lon: 0, lat: 0, lo: nhieu.slice(0, 50) }, c);
  bad({ moHinh: 'mh-a', lon: 0, lat: 0, lo: nhieu }, c);
});

test('validatePlacement: thuocTinh', () => {
  const tt = o => ({ moHinh: 'mh-a', lon: 0, lat: 0, thuocTinh: o });
  assert.deepEqual(ok(tt({ a: 'x', b: 2, c: true })).thuocTinh, { a: 'x', b: 2, c: true });
  for (const x of [null, [], 'a', 5, { a: null }, { a: {} }, { a: [1] }, { a: undefined }]) bad(tt(x));
  bad(tt(JSON.parse('{"__proto__": "x"}')));
  bad(tt({ constructor: 'x' }));
  bad(tt({ prototype: 'x' }));
  bad(tt({ ['k'.repeat(65)]: 1 }));
  ok(tt({ ['k'.repeat(64)]: 1 }));
  const nhieu = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, 1]));
  bad(tt(nhieu));
  const du50 = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}`, 1]));
  ok(tt(du50));
  ok(tt({ a: 'x'.repeat(3000) }));
  bad(tt({ a: 'x'.repeat(4100) }));
  bad(tt({ a: 'x'.repeat(2500), b: 'y'.repeat(2500) }));
  bad(tt(Object.create({ a: 1 }, { b: { value: 1, enumerable: true } }))); // không phải object thường
});

test('validatePlacement: khoá lạ bị bỏ qua, không lọt vào value', () => {
  const v = ok({ moHinh: 'mh-a', lon: 0, lat: 0, id: 'ct-x', ngayTao: 'x', la: 1, rev: 3 });
  assert.equal(v.id, undefined);
  assert.equal(v.la, undefined);
  assert.equal(v.ngayTao, undefined);
  assert.equal(v.rev, undefined);
});

test('validatePatch: chỉ nhận khoá cho phép, khoá khác bỏ qua âm thầm', () => {
  const r = validatePatch({ id: 'x', moHinh: 'mh-zzz', ngayTao: 'y', rev: 4, lon: 107, xoay: -90 }, ctx);
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { lon: 107, xoay: 270 });
  assert.deepEqual(PATCH_KEYS, ['ten', 'lon', 'lat', 'z', 'xoay', 'tiLe', 'lo', 'thuocTinh', 'trangThai']);
});

test('validatePatch: rỗng/chỉ khoá lạ → value {}; kiểm giá trị từng khoá', () => {
  assert.deepEqual(validatePatch({ id: 'x' }, ctx), { ok: true, value: {} });
  for (const p of [{ lon: '5' }, { lat: 91 }, { tiLe: 0 }, { ten: '  ' }, { ten: 'a'.repeat(121) }, { lo: 'x' }, { thuocTinh: [] }, { trangThai: 'x' }, { z: NaN }, { xoay: Infinity }]) {
    bad(p, ctx, validatePatch);
  }
  assert.deepEqual(validatePatch({ lo: ['lo-1', 'ma'], trangThai: 'cho-dat', ten: ' B ', thuocTinh: { a: 1 }, z: 3, lat: 5, tiLe: 2 }, ctx).value,
    { lo: ['lo-1'], trangThai: 'cho-dat', ten: 'B', thuocTinh: { a: 1 }, z: 3, lat: 5, tiLe: 2 });
  bad(null, ctx, validatePatch);
  bad([], ctx, validatePatch);
});

test('xoay chuẩn hoá chính xác: giá trị trong [0,360) giữ nguyên từng bit', () => {
  const x = v => ok({ moHinh: 'mh-a', lon: 0, lat: 0, xoay: v }).xoay;
  assert.equal(x(37.123457), 37.123457);
  assert.equal(x(12.345679), 12.345679);
  assert.equal(x(0), 0);
  assert.ok(Object.is(x(-0), 0), '−0 → 0');
  assert.equal(x(360), 0);
  assert.equal(x(720.5), 0.5);
  assert.equal(x(-90), 270);
  assert.equal(x(725), 5);
  // −1e-12 → 360 − 1e-12 (≈ 359.999999999999), vẫn trong [0, 360)
  const tiny = x(-1e-12);
  assert.ok(tiny >= 0 && tiny < 360, String(tiny));
  assert.equal(tiny, 360 - 1e-12);
  assert.equal(validatePatch({ xoay: 37.123457 }, ctx).value.xoay, 37.123457);
});

test('z giới hạn ±Z_MAX (10000 m) ở cả validatePlacement và validatePatch', async () => {
  const { Z_MAX } = await import('../server/placements.mjs');
  assert.equal(Z_MAX, 10000);
  const ctx = { assets: new Map([['mh-a', { id: 'mh-a', ten: 'A' }]]), lotIds: new Set() };
  const base = { moHinh: 'mh-a', lon: 106.8, lat: 20.9 };
  for (const z of [10000.001, -10001, 1e300]) {
    assert.equal(validatePlacement({ ...base, z }, ctx).ok, false, String(z));
    assert.equal(validatePatch({ z }, ctx).ok, false, String(z));
  }
  for (const z of [10000, -10000, 0, 123.4]) {
    assert.equal(validatePlacement({ ...base, z }, ctx).value.z, z);
    assert.equal(validatePatch({ z }, ctx).value.z, z);
  }
});
