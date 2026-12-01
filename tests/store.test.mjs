import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from '../server/store.mjs';

const FIXTURE = fileURLToPath(new URL('./fixtures/saban', import.meta.url));

async function tmpCopy() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-store-'));
  await fs.cp(FIXTURE, dir, { recursive: true });
  return dir;
}

test('listProjects liệt kê dự án mẫu', async () => {
  const s = createStore(FIXTURE);
  const ds = await s.listProjects();
  assert.equal(ds.length, 1);
  assert.equal(ds[0].id, 'mau');
  assert.equal(typeof ds[0].ten, 'string');
});

test('readCanh trả đủ phần, thiếu cong-trinh/thu-vien → []', async () => {
  const c = await createStore(FIXTURE).readCanh('mau');
  assert.equal(c.duAn.id, 'mau');
  assert.ok(c.nen.ranh);
  assert.equal(c.lo.length, 3);
  assert.deepEqual(c.congTrinh, []);
  assert.deepEqual(c.thuVien, []);
});

test('readLoGoc trả 3 lô', async () => {
  assert.equal((await createStore(FIXTURE).readLoGoc('mau')).length, 3);
});

test('id sai mẫu → BAD_ID', async () => {
  const s = createStore(FIXTURE);
  for (const id of ['../x', 'a/b', '', '.', 'A B']) {
    await assert.rejects(s.readCanh(id), { name: 'StoreError', code: 'BAD_ID' });
  }
});

test('dự án không có → NOT_FOUND', async () => {
  await assert.rejects(createStore(FIXTURE).readCanh('khong-co'), { code: 'NOT_FOUND' });
});

test('JSON hỏng → CORRUPT, listProjects vẫn chạy', async () => {
  const dir = await tmpCopy();
  try {
    await fs.writeFile(path.join(dir, 'du-an/mau/lo.json'), '{rác');
    const s = createStore(dir);
    await assert.rejects(s.readCanh('mau'), (e) => e.code === 'CORRUPT' && e.file === 'lo.json');
    assert.ok(Array.isArray(await s.listProjects()));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('thiếu file bắt buộc → CORRUPT; thư mục hỏng bị bỏ qua khi list', async () => {
  const dir = await tmpCopy();
  try {
    await fs.rm(path.join(dir, 'du-an/mau/nen.json'));
    await fs.mkdir(path.join(dir, 'du-an/rong'));
    const s = createStore(dir);
    await assert.rejects(s.readCanh('mau'), (e) => e.code === 'CORRUPT' && e.file === 'nen.json');
    await fs.rm(path.join(dir, 'du-an/mau/du-an.json'));
    assert.deepEqual(await s.listProjects(), []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('cong-trinh.json và thu-vien.json được đọc khi có', async () => {
  const dir = await tmpCopy();
  try {
    const s = createStore(dir);
    await s.writeJson('du-an/mau/cong-trinh.json', { rev: 2, ct: [{ id: 'ct1' }] });
    await s.writeJson('mo-hinh/thu-vien.json', { rev: 1, mh: [{ id: 'mh1' }] });
    const c = await s.readCanh('mau');
    assert.deepEqual(c.congTrinh, [{ id: 'ct1' }]);
    assert.deepEqual(c.thuVien, [{ id: 'mh1' }]);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('writeJson từ chối đường dẫn thoát khỏi root', async () => {
  const dir = await tmpCopy();
  try {
    await assert.rejects(createStore(dir).writeJson('../x.json', {}), { code: 'BAD_PATH' });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('20 writeJson song song cùng file: JSON hợp lệ, không còn .tmp-*', async () => {
  const dir = await tmpCopy();
  try {
    const s = createStore(dir);
    const rel = 'du-an/mau/ghi.json';
    await Promise.all(Array.from({ length: 20 }, (_, i) => s.writeJson(rel, { i })));
    const v = JSON.parse(await fs.readFile(path.join(dir, rel), 'utf8'));
    assert.ok(Number.isInteger(v.i) && v.i >= 0 && v.i < 20);
    const left = (await fs.readdir(path.join(dir, 'du-an/mau'))).filter((f) => f.includes('.tmp-'));
    assert.deepEqual(left, []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('writeJson tạo thư mục cha còn thiếu', async () => {
  const dir = await tmpCopy();
  try {
    await createStore(dir).writeJson('mo-hinh/goc/x.json', { a: 1 });
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, 'mo-hinh/goc/x.json'), 'utf8')), { a: 1 });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
