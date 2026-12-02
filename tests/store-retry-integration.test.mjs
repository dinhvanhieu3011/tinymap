// Tái hiện lỗi thật: Windows ném EPERM khi rename đè tệp đang có handle đọc. Không dùng fake.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../server/store.mjs';

test('writeJson 150 lần trong lúc 4 vòng readFile cùng tệp: mọi lần ghi thành công, JSON cuối hợp lệ', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-retry-'));
  try {
    const s = createStore(dir);
    const rel = 'mo-hinh/thu-vien.json';
    const abs = path.join(dir, rel);
    await s.writeJson(rel, { n: -1 });
    let stop = false;
    const reader = async () => {
      while (!stop) {
        try { await fs.readFile(abs); } catch { /* tệp có thể đang bị thay */ }
        await new Promise(r => setTimeout(r, 1)); // đọc liên tục không nghỉ thì không cách nào đè được; trình duyệt thật có nghỉ
      }
    };
    const readers = Array.from({ length: 4 }, reader);
    let fail = 0, firstErr = null;
    for (let i = 0; i < 150; i++) {
      try { await s.writeJson(rel, { n: i }); } catch (e) { fail++; firstErr ??= e; }
    }
    stop = true;
    await Promise.all(readers);
    assert.equal(fail, 0, `${fail}/150 lần ghi lỗi, mã đầu: ${firstErr?.code}`);
    assert.deepEqual(JSON.parse(await fs.readFile(abs, 'utf8')), { n: 149 });
    assert.deepEqual((await fs.readdir(path.dirname(abs))).filter(n => n.includes('.tmp-')), []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
