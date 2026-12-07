import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createServer } from '../server/index.mjs';

const FIXTURE = fileURLToPath(new URL('./fixtures/saban', import.meta.url));
const SHA = 'a'.repeat(64);

// Dựng máy chủ trên cổng 0 với bản chép fixture + dist giả; trả hàm gọi + dọn dẹp.
async function setup() {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-srv-data-'));
  await fs.cp(FIXTURE, dataRoot, { recursive: true });
  const distRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-srv-dist-'));
  for (const n of ['index', 'saban', 'chitiet', 'xem']) await fs.writeFile(path.join(distRoot, `${n}.html`), `<html>${n}</html>`);
  const server = createServer({ dataRoot, distRoot, log: () => {} });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  // http.request giữ nguyên đường dẫn thô (fetch sẽ chuẩn hoá `..`).
  const call = (p, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.on('error', reject);
    r.end();
  });
  const json = async (p, o) => { const r = await call(p, o); return { ...r, json: JSON.parse(r.body.toString('utf8')) }; };
  const close = async () => {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await fs.rm(dataRoot, { recursive: true, force: true });
    await fs.rm(distRoot, { recursive: true, force: true });
  };
  return { dataRoot, distRoot, port, call, json, close };
}

test('/api/du-an liệt kê dự án, header JSON + no-store', async () => {
  const t = await setup();
  try {
    const r = await t.json('/api/du-an');
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /^application\/json; charset=utf-8$/);
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.ok(r.json.some(d => d.id === 'mau'));
  } finally { await t.close(); }
});

test('/api/du-an/mau/canh có 3 lô; /lo-goc có 3 lô', async () => {
  const t = await setup();
  try {
    assert.equal((await t.json('/api/du-an/mau/canh')).json.lo.length, 3);
    const g = await t.json('/api/du-an/mau/lo-goc');
    assert.equal(g.status, 200);
    assert.equal(g.json.length, 3);
  } finally { await t.close(); }
});

test('id xấu → 400; không có → 404; đường dẫn lạ → 404; JSON {loi}', async () => {
  const t = await setup();
  try {
    const bad = await t.json('/api/du-an/..%2F..%2Fetc/canh');
    assert.equal(bad.status, 400);
    assert.equal(typeof bad.json.loi, 'string');
    assert.equal((await t.json('/api/du-an/khong-co/canh')).status, 404);
    assert.equal((await t.json('/api/du-an/khong-co/canh')).json.loi.length > 0, true);
    assert.equal((await t.json('/api/khong-co')).status, 404);
    assert.equal((await t.json('/api/du-an/mau')).status, 404);
    assert.equal((await t.json('/api/du-an/mau/canh/them')).status, 404);
    // %2e%2e giải mã đúng một lần: thành ../ → BAD_ID, không lọt ra ngoài
    assert.equal((await t.json('/api/du-an/%2e%2e/canh')).status, 400);
    // giải mã hai lần sẽ biến %252e thành .. — phải coi là id sai (400), không phải 200
    assert.equal((await t.json('/api/du-an/%252e%252e/canh')).status, 400);
  } finally { await t.close(); }
});

test('mã hoá % hỏng → 400', async () => {
  const t = await setup();
  try {
    const r = await t.json('/api/du-an/%E0%A4%A/canh');
    assert.equal(r.status, 400);
  } finally { await t.close(); }
});

test('/files/mo-hinh: tên sai → 404', async () => {
  const t = await setup();
  try {
    assert.equal((await t.json('/files/mo-hinh/../thu-vien.json')).status, 404);
    assert.equal((await t.json('/files/mo-hinh/abc.glb')).status, 404);
    assert.equal((await t.json(`/files/mo-hinh/${SHA.toUpperCase()}.glb`)).status, 404);
    assert.equal((await t.json(`/files/mo-hinh/${SHA}.json`)).status, 404);
    assert.equal((await t.json(`/files/mo-hinh/${SHA}.glb`)).status, 404); // đúng mẫu nhưng chưa có file
    assert.equal((await t.json(`/files/mo-hinh/%2e%2e%2f${SHA}.glb`)).status, 404);
  } finally { await t.close(); }
});

test('lo.json rác → /canh 500 nêu lo.json; sau đó /api/du-an vẫn 200', async () => {
  const t = await setup();
  try {
    await fs.writeFile(path.join(t.dataRoot, 'du-an', 'mau', 'lo.json'), '{rác');
    const r = await t.json('/api/du-an/mau/canh');
    assert.equal(r.status, 500);
    assert.match(r.json.loi, /lo\.json/);
    assert.equal((await t.json('/api/du-an')).status, 200);
  } finally { await t.close(); }
});

test('GLB: 200, immutable, model/gltf-binary, đủ byte', async () => {
  const t = await setup();
  try {
    const bytes = Buffer.from('glTF-giả-lập-' + 'x'.repeat(5000));
    await fs.mkdir(path.join(t.dataRoot, 'mo-hinh'), { recursive: true });
    await fs.writeFile(path.join(t.dataRoot, 'mo-hinh', `${SHA}.glb`), bytes);
    const r = await t.call(`/files/mo-hinh/${SHA}.glb`);
    assert.equal(r.status, 200);
    assert.equal(r.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal(r.headers['content-type'], 'model/gltf-binary');
    assert.equal(r.headers['content-length'], String(bytes.length));
    assert.deepEqual(r.body, bytes);
  } finally { await t.close(); }
});

test('PNG: image/png', async () => {
  const t = await setup();
  try {
    await fs.mkdir(path.join(t.dataRoot, 'mo-hinh'), { recursive: true });
    await fs.writeFile(path.join(t.dataRoot, 'mo-hinh', `${SHA}.png`), Buffer.from([137, 80, 78, 71]));
    const r = await t.call(`/files/mo-hinh/${SHA}.png`);
    assert.equal(r.status, 200);
    assert.equal(r.headers['content-type'], 'image/png');
  } finally { await t.close(); }
});

test('HEAD GLB: đủ header + Content-Length, không có thân', async () => {
  const t = await setup();
  try {
    const bytes = Buffer.alloc(4321, 7);
    await fs.mkdir(path.join(t.dataRoot, 'mo-hinh'), { recursive: true });
    await fs.writeFile(path.join(t.dataRoot, 'mo-hinh', `${SHA}.glb`), bytes);
    const r = await t.call(`/files/mo-hinh/${SHA}.glb`, { method: 'HEAD' });
    assert.equal(r.status, 200);
    assert.equal(r.headers['content-length'], '4321');
    assert.equal(r.headers['content-type'], 'model/gltf-binary');
    assert.equal(r.body.length, 0);
  } finally { await t.close(); }
});

test('gzip: Content-Encoding gzip, giải nén ra đúng JSON', async () => {
  const t = await setup();
  try {
    const plain = await t.call('/api/du-an/mau/canh');
    const gz = await t.call('/api/du-an/mau/canh', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(gz.status, 200);
    assert.equal(gz.headers['content-encoding'], 'gzip');
    assert.match(gz.headers.vary ?? '', /Accept-Encoding/i);
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.deepEqual(JSON.parse(zlib.gunzipSync(gz.body).toString('utf8')), JSON.parse(plain.body.toString('utf8')));
  } finally { await t.close(); }
});

test('/ → 302 /saban.html; ba trang HTML phục vụ từ distRoot', async () => {
  const t = await setup();
  try {
    const r = await t.call('/');
    assert.equal(r.status, 302);
    assert.equal(r.headers.location, '/saban.html');
    for (const n of ['index', 'saban', 'chitiet', 'xem']) {
      const p = await t.call(`/${n}.html`);
      assert.equal(p.status, 200);
      assert.match(p.headers['content-type'], /^text\/html; charset=utf-8$/);
      assert.equal(p.body.toString(), `<html>${n}</html>`);
    }
  } finally { await t.close(); }
});

test('thiếu trang trong dist → 404 JSON gợi ý npm run build', async () => {
  const t = await setup();
  try {
    await fs.rm(path.join(t.distRoot, 'saban.html'));
    const r = await t.json('/saban.html');
    assert.equal(r.status, 404);
    assert.match(r.json.loi, /npm run build/);
  } finally { await t.close(); }
});

test('POST /api/du-an → 405 JSON, có Allow', async () => {
  const t = await setup();
  try {
    for (const p of ['/api/du-an', '/api/du-an/mau/canh', '/saban.html', '/']) {
      const r = await t.json(p, { method: 'POST' });
      assert.equal(r.status, 405, p);
      assert.equal(r.headers.allow, 'GET, HEAD');
      assert.equal(typeof r.json.loi, 'string');
    }
  } finally { await t.close(); }
});

test('HEAD /api/du-an: header, không thân', async () => {
  const t = await setup();
  try {
    const r = await t.call('/api/du-an', { method: 'HEAD' });
    assert.equal(r.status, 200);
    assert.equal(r.body.length, 0);
    assert.ok(Number(r.headers['content-length']) > 0);
  } finally { await t.close(); }
});

test('lỗi I/O ngoài StoreError → 500 chung, không lộ đường dẫn; máy chủ vẫn sống', async () => {
  const t = await setup();
  try {
    // du-an là FILE: readdir/stat ném ENOTDIR/EEXIST… không phải StoreError (readdir ENOTDIR không phải ENOENT)
    await fs.rm(path.join(t.dataRoot, 'du-an'), { recursive: true });
    await fs.writeFile(path.join(t.dataRoot, 'du-an'), 'file chứ không phải thư mục');
    const r = await t.json('/api/du-an');
    assert.equal(r.status, 500);
    assert.equal(typeof r.json.loi, 'string');
    assert.ok(!r.body.toString().includes(t.dataRoot));
    assert.ok(!/ENOTDIR|at /.test(r.body.toString()));
    // máy chủ vẫn trả lời yêu cầu kế tiếp
    const next = await t.json('/api/khong-co');
    assert.equal(next.status, 404);
    const page = await t.call('/index.html');
    assert.equal(page.status, 200);
  } finally { await t.close(); }
});


test('yêu cầu HTTP hỏng (rác thô) không làm sập máy chủ', async () => {
  const t = await setup();
  try {
    await new Promise(resolve => {
      const sock = net.connect(t.port, '127.0.0.1', () => sock.write(Buffer.from([0x00, 0x01, 0xff, 0x20, 0x0d, 0x0a, 0x0d, 0x0a])));
      sock.on('data', () => {});
      sock.on('close', resolve);
      sock.on('error', resolve);
      setTimeout(() => { sock.destroy(); resolve(); }, 1000);
    });
    assert.equal((await t.json('/api/du-an')).status, 200);
  } finally { await t.close(); }
});

test('parsePort: trống → 8080; 0 = cổng bất kỳ; rác / ngoài khoảng → null', async () => {
  const { parsePort } = await import('../server/index.mjs');
  assert.equal(parsePort(undefined), 8080);
  assert.equal(parsePort(''), 8080);
  assert.equal(parsePort('0'), 0);
  assert.equal(parsePort('3000'), 3000);
  assert.equal(parsePort('65535'), 65535);
  for (const v of ['abc', '80x', '-1', '1.5', '65536', '1e3']) assert.equal(parsePort(v), null, v);
});

test('PORT rác → thoát 1, một dòng lỗi, không stack', async () => {
  const { spawnSync } = await import('node:child_process');
  const srv = fileURLToPath(new URL('../server/index.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [srv], { env: { ...process.env, PORT: 'abc' }, encoding: 'utf8', timeout: 20000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /PORT không hợp lệ/);
  assert.doesNotMatch(r.stderr, /\n\s+at /);
});
