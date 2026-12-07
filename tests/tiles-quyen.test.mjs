// quyen.mjs: canRead (công khai, khoá, "*", hết hạn, khoá ngắn, lớp lạ) và loadQuyen (đọc lại theo mtime, giữ bản tốt khi hỏng).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { canRead, loadQuyen, parseQuyen, LOP_3D, TAT_CA_LOP, MIN_KHOA } from '../server/tiles/quyen.mjs';
import { TAT_CA_LAYERS } from '../server/tiles/publish.mjs';

const TMP = [];
after(() => Promise.all(TMP.map(d => fs.rm(d, { recursive: true, force: true }))));

const K1 = 'k1-'.padEnd(40, 'a');
const K2 = 'k2-'.padEnd(40, 'b');
const KX = 'kx-'.padEnd(40, 'c');
const NOW = Date.parse('2026-12-08T00:00:00Z');
const Q = parseQuyen(JSON.stringify({
  congKhai: { songkhoai: ['nha', 'tat-ca'], pha: ['*'] },
  khoa: {
    [K1]: { donVi: 'Sở XD', lop: { songkhoai: ['*'] }, hetHan: null },
    [K2]: { donVi: 'Ban QL', lop: { songkhoai: ['lo'] }, hetHan: '2026-12-31T00:00:00Z' },
    [KX]: { donVi: 'Cũ', lop: { songkhoai: ['*'] }, hetHan: '2026-12-01T00:00:00Z' },
    ngan: { donVi: 'ngắn', lop: { songkhoai: ['*'] }, hetHan: null },
  },
})).quyen;

test('LOP_3D đủ bảy lớp; TAT_CA_LOP trùng TAT_CA_LAYERS của publish.mjs', () => {
  assert.deepEqual([...LOP_3D], ['duong-nuoc', 'nha', 'cay-den', 'cong-trinh', 'mat-phang', 'lo', 'tat-ca']);
  assert.deepEqual([...TAT_CA_LOP], TAT_CA_LAYERS);
  assert.equal(MIN_KHOA, 32);
});

test('canRead công khai: chỉ lớp liệt kê; "*" = mọi lớp đã biết; lớp lạ không bao giờ', () => {
  assert.equal(canRead(Q, { duAn: 'songkhoai', lop: 'nha' }, NOW), true);
  assert.equal(canRead(Q, { duAn: 'songkhoai', lop: 'tat-ca' }, NOW), true);
  assert.equal(canRead(Q, { duAn: 'songkhoai', lop: 'lo' }, NOW), false);
  assert.equal(canRead(Q, { duAn: 'khac', lop: 'nha' }, NOW), false);
  for (const lop of LOP_3D) assert.equal(canRead(Q, { duAn: 'pha', lop }, NOW), true, lop);
  for (const lop of ['meta', '*', '..', 'hien-hanh.json', '', undefined]) assert.equal(canRead(Q, { duAn: 'pha', lop }, NOW), false, String(lop));
  // khoá thuộc tính nguyên mẫu không phải dự án
  assert.equal(canRead(Q, { duAn: 'constructor', lop: 'nha' }, NOW), false);
  assert.equal(canRead(Q, { duAn: '__proto__', lop: 'nha' }, NOW), false);
});

test('canRead có khoá: quyền theo khoá, hết hạn, khoá ngắn/sai/khác kiểu', () => {
  for (const lop of LOP_3D) assert.equal(canRead(Q, { khoa: K1, duAn: 'songkhoai', lop }, NOW), true, lop);
  assert.equal(canRead(Q, { khoa: K1, duAn: 'pha', lop: 'nha' }, NOW), false, 'khoá không cộng quyền công khai của dự án khác');
  assert.equal(canRead(Q, { khoa: K2, duAn: 'songkhoai', lop: 'lo' }, NOW), true);
  assert.equal(canRead(Q, { khoa: K2, duAn: 'songkhoai', lop: 'nha' }, NOW), false, 'khoá chỉ theo quyền của khoá');
  assert.equal(canRead(Q, { khoa: K2, duAn: 'songkhoai', lop: 'lo' }, Date.parse('2026-12-31T00:00:00Z')), false, 'đúng mốc hết hạn → hết');
  assert.equal(canRead(Q, { khoa: KX, duAn: 'songkhoai', lop: 'nha' }, NOW), false, 'đã hết hạn');
  assert.equal(canRead(Q, { khoa: 'ngan', duAn: 'songkhoai', lop: 'nha' }, NOW), false, 'khoá ngắn');
  assert.equal(canRead(Q, { khoa: K1.slice(0, -1) + 'z', duAn: 'songkhoai', lop: 'nha' }, NOW), false, 'khoá sai một ký tự');
  assert.equal(canRead(Q, { khoa: K1 + 'a', duAn: 'songkhoai', lop: 'nha' }, NOW), false, 'khoá dài hơn');
  assert.equal(canRead(Q, { khoa: 42, duAn: 'songkhoai', lop: 'nha' }, NOW), false);
  assert.equal(canRead(Q, { khoa: '', duAn: 'songkhoai', lop: 'nha' }, NOW), false);
  // khoá ngắn không vào bảng dù chính tay viết vào đối tượng quyen
  const raw = { congKhai: {}, khoa: { ngan: { lop: { songkhoai: ['*'] }, hetHan: null } } };
  assert.equal(canRead(raw, { khoa: 'ngan', duAn: 'songkhoai', lop: 'nha' }, NOW), false);
  assert.equal(canRead(null, { duAn: 'songkhoai', lop: 'nha' }, NOW), false);
});

test('parseQuyen: khoá ngắn bị bỏ kèm cảnh báo không chứa khoá; sai cấu trúc → ném, thông báo không chứa khoá', () => {
  const { quyen, canhBao } = parseQuyen(JSON.stringify({ khoa: { shortsecretvalue: { lop: {}, hetHan: null } } }));
  assert.deepEqual(Object.keys(quyen.khoa), []);
  assert.equal(canhBao.length, 1);
  assert.ok(!canhBao[0].includes('shortsecretvalue'));
  assert.ok(canhBao[0].includes('shor'));
  const secret = 'S'.repeat(40);
  for (const bad of [
    `{"khoa": {"${secret}": `,
    JSON.stringify([]),
    JSON.stringify({ congKhai: [] }),
    JSON.stringify({ congKhai: { a: 'nha' } }),
    JSON.stringify({ khoa: { [secret]: { lop: { a: 'nha' }, hetHan: null } } }),
    JSON.stringify({ khoa: { [secret]: { lop: {}, hetHan: 'không phải ngày' } } }),
    JSON.stringify({ khoa: { [secret]: { lop: {}, hetHan: null, donVi: 5 } } }),
  ]) {
    assert.throws(() => parseQuyen(bad), e => !e.message.includes(secret), bad.slice(0, 30));
  }
});

test('loadQuyen: không có tệp → rỗng; sửa tệp → đọc lại; hỏng → giữ bản tốt, log một lần, không mở toang; xoá → rỗng', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quyen-'));
  TMP.push(dir);
  const file = path.join(dir, '3d-quyen.json');
  const logs = [];
  const q = loadQuyen(file, { log: m => logs.push(m) });
  assert.deepEqual(q.get(), { congKhai: {}, khoa: {} });
  assert.deepEqual(logs, []);

  const touch = async t => fs.utimes(file, t / 1000, t / 1000);
  await fs.writeFile(file, JSON.stringify({ congKhai: { songkhoai: ['nha'] }, khoa: { [K1]: { donVi: 'A', lop: { songkhoai: ['lo'] }, hetHan: null } } }));
  await touch(NOW);
  assert.equal(canRead(q.get(), { duAn: 'songkhoai', lop: 'nha' }, NOW), true);
  assert.equal(canRead(q.get(), { duAn: 'songkhoai', lop: 'lo' }, NOW), false);
  assert.equal(canRead(q.get(), { khoa: K1, duAn: 'songkhoai', lop: 'lo' }, NOW), true);

  // hỏng (cố ý: một nửa JSON "mở mọi lớp") → giữ bản cũ
  await fs.writeFile(file, `{"congKhai": {"songkhoai": ["*"]}, "khoa": {"${K2}": `);
  await touch(NOW + 1000);
  for (let i = 0; i < 3; i++) {
    assert.equal(canRead(q.get(), { duAn: 'songkhoai', lop: 'lo' }, NOW), false);
    assert.equal(canRead(q.get(), { duAn: 'songkhoai', lop: 'nha' }, NOW), true);
    assert.equal(canRead(q.get(), { khoa: K1, duAn: 'songkhoai', lop: 'lo' }, NOW), true);
  }
  assert.equal(logs.length, 1, 'log một lần cho một lần hỏng');
  assert.match(logs[0], /hỏng/);
  for (const l of logs) { assert.ok(!l.includes(K1)); assert.ok(!l.includes(K2)); }

  // sửa đúng → áp dụng ngay
  await fs.writeFile(file, JSON.stringify({ congKhai: { songkhoai: ['lo'] } }));
  await touch(NOW + 2000);
  assert.equal(canRead(q.get(), { duAn: 'songkhoai', lop: 'lo' }, NOW), true);
  assert.equal(canRead(q.get(), { duAn: 'songkhoai', lop: 'nha' }, NOW), false);
  assert.equal(canRead(q.get(), { khoa: K1, duAn: 'songkhoai', lop: 'lo' }, NOW), false, 'khoá bị thu hồi');

  // cùng mtime nhưng khác kích thước vẫn được đọc lại
  await fs.writeFile(file, JSON.stringify({ congKhai: { songkhoai: ['nha', 'lo'] } }));
  await touch(NOW + 2000);
  assert.equal(canRead(q.get(), { duAn: 'songkhoai', lop: 'nha' }, NOW), true);

  // hỏng lần thứ hai (nội dung khác) → log thêm một dòng
  await fs.writeFile(file, '[]');
  await touch(NOW + 3000);
  q.get(); q.get();
  assert.equal(logs.length, 2);
  assert.equal(canRead(q.get(), { duAn: 'songkhoai', lop: 'nha' }, NOW), true);

  await fs.rm(file);
  assert.deepEqual(q.get(), { congKhai: {}, khoa: {} });
});
