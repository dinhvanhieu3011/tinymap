import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterAssets, fmtSize, layerCounts, placedCounts, describeUploadError, suggestHeSo, LOAI_NHAN,
} from '../src/saban/assets.js';

const A = [
  { id: 'a', ten: 'Xưởng mẫu M', loai: 'cong-trinh' },
  { id: 'b', ten: 'Mẫu 10', loai: 'cong-trinh' },
  { id: 'c', ten: 'Mẫu 2', loai: 'cong-trinh' },
  { id: 'd', ten: 'Đèn đường', loai: 'den' },
  { id: 'e', ten: 'Cây xanh', loai: 'cay' },
  { id: 'f', ten: 'Ghế', loai: 'khac' },
];

test('filterAssets: theo loại', () => {
  assert.deepEqual(filterAssets(A, { loai: 'den' }).map(a => a.id), ['d']);
  assert.deepEqual(filterAssets(A, { loai: 'khac' }).map(a => a.id), ['f']);
  assert.equal(filterAssets(A, {}).length, 6);
  assert.equal(filterAssets(A).length, 6);
});

test('filterAssets: tìm không dấu', () => {
  assert.deepEqual(filterAssets(A, { tim: 'xuong' }).map(a => a.id), ['a']);
  assert.deepEqual(filterAssets(A, { tim: 'den' }).map(a => a.id), ['d']);
  assert.deepEqual(filterAssets(A, { tim: 'đèn' }).map(a => a.id), ['d']);
  assert.deepEqual(filterAssets(A, { tim: '  CAY ' }).map(a => a.id), ['e']);
  assert.deepEqual(filterAssets(A, { tim: 'zzz' }), []);
});

test('filterAssets: sắp theo tên, số tự nhiên; không đổi mảng gốc', () => {
  const copy = A.slice();
  const out = filterAssets(A, { loai: 'cong-trinh' }).map(a => a.ten);
  assert.deepEqual(out, ['Mẫu 2', 'Mẫu 10', 'Xưởng mẫu M']);
  assert.deepEqual(A, copy);
});

test('fmtSize', () => {
  assert.equal(fmtSize(512), '512 B');
  assert.equal(fmtSize(0), '0 B');
  assert.equal(fmtSize(1500), '1,5 KB');
  assert.equal(fmtSize(1_220_000), '1,22 MB');
  assert.equal(fmtSize(4_000_000), '4 MB');
  assert.equal(fmtSize(null), '—');
  assert.equal(fmtSize(NaN), '—');
});

test('placedCounts: chỉ da-dat', () => {
  const m = placedCounts([
    { moHinh: 'a', trangThai: 'da-dat' }, { moHinh: 'a', trangThai: 'da-dat' },
    { moHinh: 'a', trangThai: 'cho-dat' }, { moHinh: 'b', trangThai: 'cho-dat' }, { moHinh: 'c', trangThai: 'da-dat' },
  ]);
  assert.ok(m instanceof Map);
  assert.equal(m.get('a'), 2);
  assert.equal(m.has('b'), false);
  assert.equal(m.get('c'), 1);
});

test('layerCounts: đếm theo loại mô hình, thiếu mô hình → khac, bỏ cho-dat', () => {
  const cts = [
    { moHinh: 'a', trangThai: 'da-dat' }, { moHinh: 'b', trangThai: 'da-dat' },
    { moHinh: 'd', trangThai: 'da-dat' }, { moHinh: 'e', trangThai: 'da-dat' }, { moHinh: 'e', trangThai: 'da-dat' },
    { moHinh: 'e', trangThai: 'cho-dat' }, { moHinh: 'da-xoa', trangThai: 'da-dat' }, { moHinh: 'f', trangThai: 'da-dat' },
  ];
  assert.deepEqual(layerCounts(cts, A), { 'cong-trinh': 2, cay: 2, den: 1, khac: 2 });
  assert.deepEqual(layerCounts([], A), { 'cong-trinh': 0, cay: 0, den: 0, khac: 0 });
});

test('describeUploadError', () => {
  const net = new Error('Không kết nối được máy chủ.');
  assert.match(describeUploadError(net), /kết nối/i);
  const e422 = (ma, message = 'x') => Object.assign(new Error(message), { status: 422, ma });
  assert.match(describeUploadError(e422('BAD_GLB')), /GLB/);
  assert.match(describeUploadError(e422('EXTERNAL_URI')), /uri|ngoài/i);
  assert.match(describeUploadError(e422('NO_MESH')), /hình học|mesh/i);
  assert.match(describeUploadError(e422('TOO_LARGE')), /lớn/i);
  assert.equal(describeUploadError(e422(undefined, 'Tệp hỏng nặng')), 'Tệp hỏng nặng');
  assert.match(describeUploadError(Object.assign(new Error('q'), { status: 413 })), /lớn/i);
  assert.match(describeUploadError(Object.assign(new Error('q'), { status: 415 })), /\.glb|định dạng/i);
  const conflict = Object.assign(new Error('c'), { name: 'ApiConflict', status: 409, body: { revHienTai: 4 }, revHienTai: 4 });
  assert.match(describeUploadError(conflict), /thay đổi|nơi khác/i);
  assert.match(describeUploadError(Object.assign(new Error('c'), { name: 'ApiConflict', status: 409, body: { trungVoi: 'mh-1' } })), /đã có|trùng/i);
  assert.equal(describeUploadError(Object.assign(new Error('Lỗi lạ'), { status: 500 })), 'Lỗi lạ');
  assert.equal(describeUploadError(null), 'Lỗi không rõ.');
});

test('suggestHeSo', () => {
  const bb = m => ({ x: m, y: m / 2, z: m / 3 });
  assert.equal(suggestHeSo(bb(3000)), 0.001); // 3000 mm → 3 m
  assert.equal(suggestHeSo(bb(2_000_000)), 0.001); // → 2000 m (ở biên)
  assert.equal(suggestHeSo(bb(3_000_000)), null); // không hệ số nào đưa về ≤ 2000
  assert.equal(suggestHeSo(bb(50)), null); // đã hợp lý
  assert.equal(suggestHeSo(bb(0.1)), null);
  assert.equal(suggestHeSo(bb(2000)), null);
  assert.equal(suggestHeSo({ x: 1, y: 5000, z: 2 }), 0.001); // theo chiều lớn nhất
  assert.equal(suggestHeSo(bb(0.05)), null); // quá nhỏ ở hệ số 1: không hệ số nào phóng to
  assert.equal(suggestHeSo(null), null);
  // đã nhân heSo hiện tại: 0,05 m ở heSo 0,001 → gốc 50 → thử 0,01 trước: 0,5 m hợp lý
  assert.equal(suggestHeSo(bb(0.05), 0.001), 0.01);
});

test('LOAI_NHAN', () => {
  assert.equal(LOAI_NHAN['cong-trinh'], 'Công trình');
  assert.equal(LOAI_NHAN.cay, 'Cây');
  assert.equal(LOAI_NHAN.den, 'Đèn');
  assert.equal(LOAI_NHAN.khac, 'Khác');
});

test('layerCountsFromMap', async () => {
  const { layerCountsFromMap } = await import('../src/saban/assets.js');
  const m = new Map([['a', 2], ['e', 3], ['mất', 1], ['d', 0]]);
  assert.deepEqual(layerCountsFromMap(m, A), { 'cong-trinh': 2, cay: 3, den: 0, khac: 1 });
});
