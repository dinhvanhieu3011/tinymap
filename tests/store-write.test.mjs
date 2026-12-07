import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore, StoreError } from '../server/store.mjs';

const FIXTURE = fileURLToPath(new URL('./fixtures/saban', import.meta.url));

async function tmpCopy() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-storew-'));
  await fs.cp(FIXTURE, dir, { recursive: true });
  return dir;
}
const rd = async (dir, rel) => JSON.parse(await fs.readFile(path.join(dir, rel), 'utf8'));
const noTmp = async dir => (await fs.readdir(dir)).filter(n => n.includes('.tmp-'));

test('readJsonSafe: thiếu → undefined; hỏng → CORRUPT; có → giá trị', async () => {
  const dir = await tmpCopy();
  try {
    const s = createStore(dir);
    assert.equal(await s.readJsonSafe('khong-co.json'), undefined);
    await fs.writeFile(path.join(dir, 'hong.json'), '{rác');
    await assert.rejects(s.readJsonSafe('hong.json'), { code: 'CORRUPT' });
    await fs.writeFile(path.join(dir, 'ok.json'), '{"a":1}');
    assert.deepEqual(await s.readJsonSafe('ok.json'), { a: 1 });
    await assert.rejects(s.readJsonSafe('../x.json'), { code: 'BAD_PATH' });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('updateDoc: tệp chưa có → khởi từ defaults, rev 1', async () => {
  const dir = await tmpCopy();
  try {
    const s = createStore(dir);
    const defaults = { ct: [] };
    const r = await s.updateDoc('moi/doc.json', d => { d.ct.push('a'); }, { defaults });
    assert.equal(r.rev, 1);
    assert.deepEqual(r.doc, { ct: ['a'], rev: 1 });
    assert.deepEqual(await rd(dir, 'moi/doc.json'), { ct: ['a'], rev: 1 });
    assert.deepEqual(defaults, { ct: [] }, 'defaults không bị sửa');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('updateDoc: rev khớp → thành công, rev tăng; mutate trả doc mới được dùng', async () => {
  const dir = await tmpCopy();
  try {
    const s = createStore(dir);
    await s.updateDoc('d.json', d => { d.n = 1; }, { defaults: {} });
    const r = await s.updateDoc('d.json', d => ({ ...d, n: 2 }), { rev: 1 });
    assert.equal(r.rev, 2);
    assert.deepEqual(await rd(dir, 'd.json'), { n: 2, rev: 2 });
    // rev bỏ trống = không kiểm
    assert.equal((await s.updateDoc('d.json', d => { d.n = 3; })).rev, 3);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('updateDoc: rev cũ → CONFLICT kèm revHienTai, tệp không đổi', async () => {
  const dir = await tmpCopy();
  try {
    const s = createStore(dir);
    await s.updateDoc('d.json', d => { d.n = 1; }, { defaults: {} });
    await s.updateDoc('d.json', d => { d.n = 2; }, { rev: 1 });
    const before = await fs.readFile(path.join(dir, 'd.json'), 'utf8');
    await assert.rejects(
      s.updateDoc('d.json', d => { d.n = 99; }, { rev: 1 }),
      e => e instanceof StoreError && e.code === 'CONFLICT' && e.revHienTai === 2,
    );
    assert.equal(await fs.readFile(path.join(dir, 'd.json'), 'utf8'), before);
    assert.deepEqual(await noTmp(dir), []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('updateDoc: 20 lệnh song song tăng bộ đếm → đúng 20 (tuần tự)', async () => {
  const dir = await tmpCopy();
  try {
    const s = createStore(dir);
    const rs = await Promise.all(Array.from({ length: 20 }, () =>
      s.updateDoc('dem.json', d => { d.n += 1; }, { defaults: { n: 0 } })));
    assert.equal((await rd(dir, 'dem.json')).n, 20);
    assert.equal((await rd(dir, 'dem.json')).rev, 20);
    assert.deepEqual(rs.map(r => r.rev), Array.from({ length: 20 }, (_, i) => i + 1));
    assert.deepEqual(await noTmp(dir), []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('updateDoc và writeJson cùng tệp dùng chung hàng đợi, không đan xen', async () => {
  const dir = await tmpCopy();
  try {
    const s = createStore(dir);
    const order = [];
    const a = s.updateDoc('q.json', async d => { await new Promise(r => setTimeout(r, 30)); order.push('a'); d.x = 'a'; }, { defaults: {} });
    const b = s.writeJson('q.json', { x: 'b', rev: 7 }).then(() => order.push('b'));
    await Promise.all([a, b]);
    assert.deepEqual(order, ['a', 'b']);
    assert.deepEqual(await rd(dir, 'q.json'), { x: 'b', rev: 7 });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('updateDoc: mutate ném → tệp không đổi, không để lại .tmp, hàng đợi vẫn chạy', async () => {
  const dir = await tmpCopy();
  try {
    const s = createStore(dir);
    await s.updateDoc('d.json', d => { d.n = 1; }, { defaults: {} });
    const before = await fs.readFile(path.join(dir, 'd.json'), 'utf8');
    await assert.rejects(s.updateDoc('d.json', d => { d.n = 5; throw new Error('hỏng'); }), /hỏng/);
    assert.equal(await fs.readFile(path.join(dir, 'd.json'), 'utf8'), before);
    assert.deepEqual(await noTmp(dir), []);
    assert.equal((await s.updateDoc('d.json', d => { d.n = 2; })).rev, 2);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('updateDoc: đường dẫn ngoài root → BAD_PATH; tệp hỏng → CORRUPT', async () => {
  const dir = await tmpCopy();
  try {
    const s = createStore(dir);
    await assert.rejects(s.updateDoc('../ngoai.json', () => {}, { defaults: {} }), { code: 'BAD_PATH' });
    await fs.writeFile(path.join(dir, 'hong.json'), 'rác');
    await assert.rejects(s.updateDoc('hong.json', () => {}, { defaults: {} }), { code: 'CORRUPT' });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('writeBytes ghi đúng byte (nguyên tử); BAD_PATH với ..; readBytes/statPath', async () => {
  const dir = await tmpCopy();
  try {
    const s = createStore(dir);
    const buf = Buffer.from([0, 1, 2, 255, 254, 128]);
    await s.writeBytes('mo-hinh/x.glb', buf);
    assert.deepEqual(await fs.readFile(path.join(dir, 'mo-hinh/x.glb')), buf);
    assert.deepEqual(await s.readBytes('mo-hinh/x.glb'), buf);
    assert.equal((await s.statPath('mo-hinh/x.glb')).size, 6);
    assert.equal(await s.statPath('mo-hinh/khong-co.glb'), null);
    assert.deepEqual(await noTmp(path.join(dir, 'mo-hinh')), []);
    await assert.rejects(s.writeBytes('../thoat.bin', buf), { code: 'BAD_PATH' });
    await assert.rejects(s.writeBytes('a/../../thoat.bin', buf), { code: 'BAD_PATH' });
    await assert.rejects(s.readBytes('../x'), { code: 'BAD_PATH' });
    await assert.rejects(s.statPath('../x'), { code: 'BAD_PATH' });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('appendLog thêm một dòng JSON hợp lệ có t ISO', async () => {
  const dir = await tmpCopy();
  try {
    const s = createStore(dir);
    await s.appendLog('mau', { lenh: 'dat-cong-trinh', du_lieu: { a: 1 } });
    const lines = (await fs.readFile(path.join(dir, 'du-an/mau/nhat-ky.jsonl'), 'utf8')).split('\n');
    assert.equal(lines.length, 2);
    assert.equal(lines[1], '');
    const e = JSON.parse(lines[0]);
    assert.equal(e.lenh, 'dat-cong-trinh');
    assert.deepEqual(e.du_lieu, { a: 1 });
    assert.equal(new Date(e.t).toISOString(), e.t);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('appendLog: 10 lệnh song song → 10 dòng nguyên vẹn', async () => {
  const dir = await tmpCopy();
  try {
    const s = createStore(dir);
    await Promise.all(Array.from({ length: 10 }, (_, i) => s.appendLog('mau', { lenh: 'x', du_lieu: { i, pad: 'y'.repeat(5000) } })));
    const lines = (await fs.readFile(path.join(dir, 'du-an/mau/nhat-ky.jsonl'), 'utf8')).trimEnd().split('\n');
    assert.equal(lines.length, 10);
    const is = lines.map(l => JSON.parse(l).du_lieu.i).sort((a, b) => a - b);
    assert.deepEqual(is, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('appendLog: id sai → BAD_ID; dự án không có → NOT_FOUND (không tạo thư mục)', async () => {
  const dir = await tmpCopy();
  try {
    const s = createStore(dir);
    await assert.rejects(s.appendLog('../x', { lenh: 'x' }), { code: 'BAD_ID' });
    await assert.rejects(s.appendLog('khong-co', { lenh: 'x' }), { code: 'NOT_FOUND' });
    await assert.rejects(fs.stat(path.join(dir, 'du-an/khong-co')), { code: 'ENOENT' });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('onWrite: gọi với relPath "/" sau updateDoc và writeJson thành công; không sau appendLog/writeBytes/mutate ném/ghi hỏng', async () => {
  const dir = await tmpCopy();
  try {
    const seen = [];
    const s = createStore(dir, { onWrite: p => seen.push(p) });
    await s.updateDoc('du-an/mau/cong-trinh.json', d => { d.ct = []; }, { defaults: { ct: [] } });
    assert.deepEqual(seen, ['du-an/mau/cong-trinh.json'], 'gọi sau khi ghi xong');
    await s.writeJson('mo-hinh/thu-vien.json', { rev: 1, mh: [] });
    assert.deepEqual(seen, ['du-an/mau/cong-trinh.json', 'mo-hinh/thu-vien.json']);
    await s.writeJson(path.join('du-an', 'mau', 'lo-x.json'), {}); // dấu phân cách của hệ điều hành ('\' trên Windows)
    assert.equal(seen.at(-1), 'du-an/mau/lo-x.json', 'luôn dạng "/"');
    seen.length = 0;
    await s.appendLog('mau', { lenh: 'x' });
    await s.writeBytes('mo-hinh/abc.glb', Buffer.from('x'));
    await assert.rejects(s.updateDoc('du-an/mau/cong-trinh.json', () => { throw new Error('không'); }), /không/);
    await assert.rejects(s.updateDoc('du-an/mau/cong-trinh.json', d => d, { rev: 99 }), { code: 'CONFLICT' });
    await assert.rejects(s.writeJson('../ngoai.json', {}), { code: 'BAD_PATH' });
    assert.deepEqual(seen, []);
    // onWrite được gọi khi tệp đã có nội dung mới
    const s2 = createStore(dir, { onWrite: p => { seen.push(JSON.parse(readFileSync(path.join(dir, p), "utf8")).rev); } });
    await s2.updateDoc('du-an/mau/cong-trinh.json', d => d);
    assert.deepEqual(seen, [2]);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('onWrite ném / promise từ chối → lần ghi vẫn thành công, kết quả không đổi', async () => {
  const dir = await tmpCopy();
  try {
    let n = 0;
    const s = createStore(dir, { onWrite: () => { n++; throw new Error('lịch hỏng'); } });
    assert.deepEqual(await s.updateDoc('du-an/mau/cong-trinh.json', d => { d.ct = [1]; }, { defaults: {} }), { doc: { ct: [1], rev: 1 }, rev: 1 });
    assert.equal(await s.writeJson('x.json', { a: 1 }), undefined);
    assert.deepEqual(await rd(dir, 'x.json'), { a: 1 });
    const s2 = createStore(dir, { onWrite: async () => { n++; throw new Error('bất đồng bộ'); } });
    await s2.updateDoc('du-an/mau/cong-trinh.json', d => d);
    assert.equal(n, 3);
    assert.deepEqual(await rd(dir, 'du-an/mau/cong-trinh.json'), { ct: [1], rev: 2 });
    assert.deepEqual(await noTmp(path.join(dir, 'du-an', 'mau')), []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
