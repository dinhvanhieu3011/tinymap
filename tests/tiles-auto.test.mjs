// tiles/auto.mjs + nối vào server/index.mjs: worker tiến trình con, chọn điểm vào, trang-thai.json, POST thật → lịch dựng.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { forkWorker, resolveWorkerEntry, createTilesAuto, WORKER_EXEC_ARGV } from '../server/tiles/auto.mjs';
import { createStore } from '../server/store.mjs';
import { createServer } from '../server/index.mjs';

const FIXTURE = fileURLToPath(new URL('./fixtures/saban', import.meta.url));
const SRC_WORKER = fileURLToPath(new URL('../server/tiles/worker.mjs', import.meta.url));
const TMP = [];
after(() => Promise.all(TMP.map(d => fs.rm(d, { recursive: true, force: true, maxRetries: 5 }))));
const tmp = async (p = 'tiles-auto-') => { const d = await fs.mkdtemp(path.join(os.tmpdir(), p)); TMP.push(d); return d; };
const readJson = async p => JSON.parse(await fs.readFile(p, 'utf8'));
const pidAlive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 10_000) {
  const t = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('hết giờ chờ'); await sleep(10); }
}

/** Worker giả: ghi argv + execArgv + pid vào `<dir>/argv.json` rồi làm `body`. */
async function stub(body) {
  const d = await tmp();
  const f = path.join(d, 'stub.mjs');
  await fs.writeFile(f, `import fs from 'node:fs';
fs.writeFileSync(${JSON.stringify(path.join(d, 'argv.json'))}, JSON.stringify({ argv: process.argv.slice(2), execArgv: process.execArgv, pid: process.pid }));
${body}
`);
  return { f, info: () => readJson(path.join(d, 'argv.json')), dir: d };
}

test('resolveWorkerEntry: có dist/tiles-worker.mjs → bản đóng gói; không → server/tiles/worker.mjs', async () => {
  const dist = await tmp();
  assert.equal(resolveWorkerEntry(dist), SRC_WORKER);
  await fs.writeFile(path.join(dist, 'tiles-worker.mjs'), '');
  assert.equal(resolveWorkerEntry(dist), path.join(dist, 'tiles-worker.mjs'));
  // exists tiêm vào: hai bố cục
  const seen = [];
  assert.equal(resolveWorkerEntry('dist', { exists: p => { seen.push(p); return true; } }), path.resolve('dist', 'tiles-worker.mjs'));
  assert.equal(resolveWorkerEntry('dist', { exists: () => false, srcWorker: '/x/worker.mjs' }), '/x/worker.mjs');
  assert.equal(resolveWorkerEntry(undefined, { exists: () => true }), SRC_WORKER);
  assert.deepEqual(seen, [path.resolve('dist', 'tiles-worker.mjs')]);
});

test('forkWorker: { rev } từ worker; tham số --du-an/--data; execArgv giới hạn heap; setPriority(pid, 10); log stdout/stderr', async () => {
  const s = await stub(`console.log('xong một dòng'); console.error('nhật ký'); process.send({ rev: 7 }, () => process.disconnect());`);
  const pr = [];
  const logs = [];
  const h = forkWorker(s.f, 'mau', { dataRoot: 'data', setPriority: (pid, n) => pr.push([pid, n]), log: m => logs.push(m) });
  assert.deepEqual(await h.promise, { rev: 7 });
  const info = await s.info();
  assert.deepEqual(info.argv, ['--du-an', 'mau', '--data', path.resolve('data')]);
  assert.deepEqual(info.execArgv, [...WORKER_EXEC_ARGV]);
  assert.deepEqual(WORKER_EXEC_ARGV, ['--max-old-space-size=1024']);
  assert.deepEqual(pr, [[info.pid, 10]]);
  assert.deepEqual(logs.sort(), ['[3d] mau: nhật ký', '[3d] mau: xong một dòng']);
  assert.equal(pidAlive(info.pid), false, 'resolve sau khi tiến trình con đã thoát');
});

test('forkWorker: { loi } giữ nguyên; thoát không báo → "worker thoát mã N"; setPriority ném → bỏ qua', async () => {
  const a = await stub(`process.send({ loi: 'kiểm tile: 1 lỗi' }, () => { process.exitCode = 1; process.disconnect(); });`);
  assert.deepEqual(await forkWorker(a.f, 'mau', { dataRoot: 'data', setPriority: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); } }).promise, { loi: 'kiểm tile: 1 lỗi' });
  const b = await stub(`process.exit(3);`);
  assert.deepEqual(await forkWorker(b.f, 'mau', { dataRoot: 'data' }).promise, { loi: 'worker thoát mã 3', khongBao: true });
  // tin nhắn sai dạng bị bỏ qua
  const c = await stub(`process.send({ hello: 1 }, () => process.exit(0));`);
  assert.deepEqual(await forkWorker(c.f, 'mau', { dataRoot: 'data' }).promise, { loi: 'worker thoát mã 0', khongBao: true });
});

test('forkWorker: quá thời gian → giết tiến trình con, "worker quá thời gian"; kill() giết worker đang chạy', async () => {
  const s = await stub(`setInterval(() => {}, 1000);`);
  const logs = [];
  const t = Date.now();
  const r = await forkWorker(s.f, 'mau', { dataRoot: 'data', timeoutMs: 1500, log: m => logs.push(m) }).promise;
  assert.deepEqual(r, { loi: 'worker quá thời gian', khongBao: true });
  assert.ok(Date.now() - t < 15_000);
  const { pid } = await s.info();
  assert.equal(pidAlive(pid), false);
  assert.ok(logs.some(l => l === '[3d] mau: worker quá 1500 ms — giết'), logs.join('\n'));

  const s2 = await stub(`setInterval(() => {}, 1000);`);
  const h = forkWorker(s2.f, 'mau', { dataRoot: 'data' });
  const info = await until(() => s2.info().catch(() => null));
  h.kill();
  const r2 = await h.promise;
  assert.equal(r2.khongBao, true);
  assert.match(r2.loi, /^worker thoát mã /);
  assert.equal(pidAlive(info.pid), false);
});

test('forkWorker: fork ném ngay → { loi: "không chạy được worker" }', async () => {
  const r = await forkWorker('x', 'mau', { dataRoot: 'data', forkImpl: () => { throw new Error('ENOMEM'); } }).promise;
  assert.deepEqual(r, { loi: 'không chạy được worker', khongBao: true });
});

test('createTilesAuto: onPending ghi trang-thai dangDung (chuaCoBan); worker không báo → dangDung:false + loi cố định; worker báo loi → không ghi đè', async () => {
  const dataRoot = await tmp();
  await fs.cp(FIXTURE, dataRoot, { recursive: true });
  const st = () => readJson(path.join(dataRoot, 'tiles', 'mau', 'trang-thai.json'));
  const results = [{ loi: 'worker thoát mã 9', khongBao: true }, { loi: 'đang dựng' }];
  let seenDuring = null;
  const auto = createTilesAuto({
    dataRoot, distRoot: dataRoot, store: createStore(dataRoot), log: () => {}, quietMs: 20, pollMs: 60_000,
    run: async () => { seenDuring = await st(); return results.shift(); },
  });
  auto.touch('du-an/mau/lo.json');
  const s1 = await until(() => st().catch(() => null));
  assert.equal(s1.dangDung, true);
  assert.equal(s1.chuaCoBan, true);
  assert.ok(!Number.isNaN(Date.parse(s1.batDau)));
  await until(() => seenDuring);
  await until(async () => (await st()).dangDung === false);
  const s2 = await st();
  assert.equal(s2.loi, 'worker thoát mã 9');
  assert.equal(s2.chuaCoBan, true);
  // 'đang dựng' (lần sau): giữ dangDung: true (onPending ghi lại khi hẹn lại)
  auto.touch('du-an/mau/lo.json');
  await until(() => results.length === 0);
  await until(async () => (await st()).dangDung === true);
  auto.stop();
  await auto.idle();
});

/** Máy chủ thật với tiles bật, tilesRun giả. */
async function server(opts = {}) {
  const dataRoot = await tmp('tiles-auto-srv-');
  await fs.cp(FIXTURE, dataRoot, { recursive: true });
  await fs.cp(path.join(dataRoot, 'du-an', 'mau'), path.join(dataRoot, 'du-an', 'khac'), { recursive: true });
  await fs.mkdir(path.join(dataRoot, 'mo-hinh'), { recursive: true });
  await fs.writeFile(path.join(dataRoot, 'mo-hinh', 'thu-vien.json'), JSON.stringify({ rev: 4, mh: [{ id: 'mh-aaaaaaaa', ten: 'Nhà mẫu', loai: 'cong-trinh', file: 'x.glb', anh: null, heSo: 1 }] }));
  const distRoot = await tmp('tiles-auto-dist-');
  const calls = [];
  const srv = createServer({ dataRoot, distRoot, log: () => {}, tiles: true, tilesQuietMs: 150, tilesPollMs: 60_000, tilesRun: async id => { calls.push(id); return { rev: 1 }; }, ...opts });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const post = obj => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: '/api/du-an/mau/cong-trinh', method: 'POST', headers: { 'Content-Type': 'application/json' } }, res => {
      res.resume(); res.on('end', () => resolve(res.statusCode));
    });
    r.on('error', reject);
    r.end(JSON.stringify(obj));
  });
  const close = async () => { srv.closeAllConnections(); await new Promise(r => srv.close(r)); };
  return { srv, dataRoot, calls, post, close };
}
const good = () => ({ moHinh: 'mh-aaaaaaaa', lon: 106.8095, lat: 20.9745, rev: 0 });

test('máy chủ tiles: true — POST chỗ đặt qua route thật → tilesRun("mau") một lần sau quietMs; hai POST nhanh → một lần', async () => {
  const t = await server();
  try {
    t.srv.tiles.start();
    await t.srv.tiles.idle(); // poll đầu: chưa có bản công bố → cả hai dự án vào lịch
    t.calls.length = 0;
    assert.equal(await t.post(good()), 201);
    await sleep(20);
    assert.deepEqual(t.calls, [], 'chưa hết quietMs');
    await until(() => t.calls.length === 1);
    assert.deepEqual(t.calls, ['mau']);
    assert.equal(await t.post({ ...good(), rev: 1 }), 201);
    assert.equal(await t.post({ ...good(), rev: 2 }), 201);
    await until(() => t.calls.length === 2);
    await t.srv.tiles.idle();
    await sleep(300);
    assert.deepEqual(t.calls, ['mau', 'mau']);
  } finally { await t.close(); }
});

test('máy chủ tiles: true — start() poll ngay: dự án chưa có bản công bố được dựng; close dừng lịch (touch sau đó no-op)', async () => {
  const t = await server();
  t.srv.tiles.start();
  await until(() => t.calls.length === 2);
  assert.deepEqual(t.calls.sort(), ['khac', 'mau']);
  await t.srv.tiles.idle();
  await t.close();
  t.srv.tiles.scheduler.touch('du-an/mau/lo.json');
  await sleep(150);
  assert.equal(t.calls.length, 2);
  await t.srv.tiles.idle();
});

test('máy chủ tiles: true — close khi đang chờ quietMs: không chạy, không còn hẹn giờ giữ tiến trình', async () => {
  const t = await server({ tilesQuietMs: 60_000 });
  t.srv.tiles.scheduler.touch('du-an/mau/lo.json');
  const before = process.getActiveResourcesInfo().filter(x => x === 'Timeout').length;
  await t.close();
  const afterN = process.getActiveResourcesInfo().filter(x => x === 'Timeout').length;
  assert.ok(afterN < before, `hẹn giờ 60 s đã bị huỷ (${before} → ${afterN})`);
  await t.srv.tiles.idle();
  assert.deepEqual(t.calls, []);
});

test('mặc định (tiles không truyền, SABAN_TILES không phải "1"): không lịch, không server.tiles, POST không lên lịch', async () => {
  const old = process.env.SABAN_TILES;
  delete process.env.SABAN_TILES;
  try {
    const t = await server({ tiles: undefined });
    try {
      assert.equal(t.srv.tiles, undefined);
      assert.equal(await t.post(good()), 201);
      await sleep(150);
      assert.deepEqual(t.calls, []);
      await assert.rejects(fs.stat(path.join(t.dataRoot, 'tiles')), { code: 'ENOENT' });
    } finally { await t.close(); }
    // SABAN_TILES=1 bật; tiles: false thắng biến môi trường
    process.env.SABAN_TILES = '1';
    const t2 = await server({ tiles: undefined });
    assert.equal(typeof t2.srv.tiles?.start, 'function');
    await t2.close();
    const t3 = await server({ tiles: false });
    assert.equal(t3.srv.tiles, undefined);
    await t3.close();
  } finally {
    if (old === undefined) delete process.env.SABAN_TILES; else process.env.SABAN_TILES = old;
  }
});
