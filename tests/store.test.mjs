import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore, StoreError } from '../server/store.mjs';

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
  for (const id of ['../x', 'a/b', '', '.', 'A B', 'a_b']) {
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
    assert.equal(v.i, 19); // hàng đợi nối tiếp: lần ghi cuối thắng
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

test('listProjects: dự án tốt giữ, thư mục không có du-an.json bị bỏ qua', async () => {
  const dir = await tmpCopy();
  try {
    await fs.mkdir(path.join(dir, 'du-an/rong'));
    await fs.mkdir(path.join(dir, 'du-an/hong'));
    await fs.writeFile(path.join(dir, 'du-an/hong/du-an.json'), '{rác');
    assert.deepEqual((await createStore(dir).listProjects()).map((p) => p.id), ['mau']);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('readCanh: thư mục có mà thiếu du-an.json → CORRUPT (không phải NOT_FOUND)', async () => {
  const dir = await tmpCopy();
  try {
    await fs.mkdir(path.join(dir, 'du-an/rong'));
    await assert.rejects(createStore(dir).readCanh('rong'), (e) => e.code === 'CORRUPT' && e.file === 'du-an.json');
    await assert.rejects(createStore(dir).readCanh('khong-co'), { code: 'NOT_FOUND' });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('id có dấu gạch dưới → BAD_ID', async () => {
  await assert.rejects(createStore(FIXTURE).readCanh('mau_2'), { code: 'BAD_ID' });
});

test('lỗi không phải ENOENT/StoreError được ném lên, không bị nuốt', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-store-'));
  try {
    await fs.writeFile(path.join(dir, 'du-an'), 'đây là file, không phải thư mục');
    await assert.rejects(createStore(dir).listProjects(), (e) => e.code === 'ENOTDIR' && !(e instanceof StoreError));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('thư mục du-an chưa có → listProjects trả []', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-store-'));
  try {
    assert.deepEqual(await createStore(dir).listProjects(), []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('du-an.json thiếu goc số → CORRUPT nêu du-an.json', async () => {
  const dir = await tmpCopy();
  try {
    const f = path.join(dir, 'du-an/mau/du-an.json');
    const goc = JSON.parse(await fs.readFile(f, 'utf8'));
    for (const bad of [{ ...goc, goc: undefined }, { ...goc, goc: { lon: '106', lat: 20 } }, { ...goc, loXayDung: 'x' }, [1]]) {
      await fs.writeFile(f, JSON.stringify(bad));
      await assert.rejects(createStore(dir).readCanh('mau'), (e) => e.code === 'CORRUPT' && e.file === 'du-an.json', JSON.stringify(bad).slice(0, 60));
    }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('nen.osmDuong: FeatureCollection đọc được; không phải GeoJSON → CORRUPT', async () => {
  const dir = await tmpCopy();
  try {
    const f = path.join(dir, 'du-an/mau/nen.json');
    const nen = JSON.parse(await fs.readFile(f, 'utf8'));
    await fs.writeFile(f, JSON.stringify({ ...nen, osmDuong: { type: 'FeatureCollection', features: [] } }));
    assert.equal((await createStore(dir).readCanh('mau')).nen.osmDuong.type, 'FeatureCollection');
    await fs.writeFile(f, JSON.stringify({ ...nen, osmDuong: 5 }));
    await assert.rejects(createStore(dir).readCanh('mau'), (e) => e.code === 'CORRUPT' && e.file === 'nen.json');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('nen.json sai cấu trúc → CORRUPT nêu nen.json; ranh hình học trần / mảng rỗng vẫn nhận', async () => {
  const dir = await tmpCopy();
  try {
    const f = path.join(dir, 'du-an/mau/nen.json');
    const nen = JSON.parse(await fs.readFile(f, 'utf8'));
    for (const bad of [[], 'x', { ...nen, duong: 5 }, { ...nen, nuoc: { features: [] } }, { ...nen, nuoc: { type: 'FeatureCollection', features: 1 } }]) {
      await fs.writeFile(f, JSON.stringify(bad));
      await assert.rejects(createStore(dir).readCanh('mau'), (e) => e.code === 'CORRUPT' && e.file === 'nen.json', JSON.stringify(bad).slice(0, 60));
    }
    await fs.writeFile(f, JSON.stringify({ ranh: nen.ranh, duong: [], longDuong: [], nuoc: { type: 'FeatureCollection', features: [] } }));
    assert.equal((await createStore(dir).readCanh('mau')).nen.ranh.type, 'Polygon');
    await fs.writeFile(f, JSON.stringify({ ranh: nen.ranh }));
    await createStore(dir).readCanh('mau');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
