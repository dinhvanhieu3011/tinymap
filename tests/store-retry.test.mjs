import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { renameWithRetry } from '../server/store.mjs';

const err = code => Object.assign(new Error(code), { code });
const fakeFs = (codes) => {
  const calls = [];
  return { calls, rename: async (a, b) => { calls.push([a, b]); const c = codes[calls.length - 1]; if (c) throw err(c); } };
};
const sleeps = () => { const l = []; return { l, sleep: async ms => { l.push(ms); } }; };

test('renameWithRetry: EPERM hai lần rồi thành công → 3 lần gọi, lùi 2 rồi 4 ms', async () => {
  const f = fakeFs(['EPERM', 'EPERM']); const s = sleeps();
  await renameWithRetry('a', 'b', { fsImpl: f, sleep: s.sleep });
  assert.equal(f.calls.length, 3);
  assert.deepEqual(s.l, [2, 4]);
});

test('renameWithRetry: EBUSY và EACCES cũng được thử lại', async () => {
  for (const code of ['EBUSY', 'EACCES']) {
    const f = fakeFs([code]); const s = sleeps();
    await renameWithRetry('a', 'b', { fsImpl: f, sleep: s.sleep });
    assert.equal(f.calls.length, 2, code);
  }
});

test('renameWithRetry: ENOENT/EXDEV ném ngay, đúng một lần gọi', async () => {
  for (const code of ['ENOENT', 'EXDEV']) {
    const f = fakeFs([code, code]); const s = sleeps();
    await assert.rejects(renameWithRetry('a', 'b', { fsImpl: f, sleep: s.sleep }), { code });
    assert.equal(f.calls.length, 1, code);
    assert.equal(s.l.length, 0);
  }
});

test('renameWithRetry: luôn EPERM → ném EPERM sau đúng maxTries lần; độ lùi tăng gấp đôi, trần 50 ms', async () => {
  const f = fakeFs(Array(100).fill('EPERM')); const s = sleeps();
  await assert.rejects(renameWithRetry('a', 'b', { fsImpl: f, sleep: s.sleep, maxTries: 40 }), { code: 'EPERM' });
  assert.equal(f.calls.length, 40);
  assert.equal(s.l.length, 39);
  assert.deepEqual(s.l.slice(0, 6), [2, 4, 8, 16, 32, 50]);
  assert.ok(s.l.every(ms => ms <= 50));
});

test('atomicWrite (qua store.writeJson): rename luôn EPERM → lỗi giữ mã, tmp được dọn', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-retry-u-'));
  const real = fs.rename;
  let n = 0;
  try {
    const { createStore } = await import('../server/store.mjs');
    fs.rename = async () => { n++; throw err('EPERM'); };
    // sleep mặc định thật: chỉ kiểm tra nhanh bằng cách cho đơn vị nhỏ ở trên; ở đây dùng hook môi trường
    const s = createStore(dir, { renameSleep: async () => {} });
    await assert.rejects(s.writeJson('x/y.json', { a: 1 }), { code: 'EPERM' });
    assert.equal(n, 40);
    assert.deepEqual((await fs.readdir(path.join(dir, 'x'))), []);
  } finally { fs.rename = real; await fs.rm(dir, { recursive: true, force: true }); }
});
