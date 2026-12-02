// Chặn DNS rebinding / CSRF: kiểm Host (mọi yêu cầu), Origin + Sec-Fetch-Site (lệnh ghi) trước khi định tuyến.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, defaultAllowedHosts, hostName } from '../server/index.mjs';

const FIXTURE = fileURLToPath(new URL('./fixtures/saban', import.meta.url));

async function setup(opts = {}) {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-host-data-'));
  await fs.cp(FIXTURE, dataRoot, { recursive: true });
  const distRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-host-dist-'));
  const server = createServer({ dataRoot, distRoot, log: () => {}, ...opts });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const call = (p, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        let json;
        try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* không JSON */ }
        resolve({ status: res.statusCode, json });
      });
    });
    r.on('error', reject);
    r.end(body);
  });
  const close = async () => {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await fs.rm(dataRoot, { recursive: true, force: true });
    await fs.rm(distRoot, { recursive: true, force: true });
  };
  return { port, call, close, dataRoot };
}

const ctBody = rev => JSON.stringify({ rev, moHinh: 'khong-co', lon: 106.81, lat: 20.97 });
const JSON_H = { 'Content-Type': 'application/json' };

test('hostName: bỏ cổng, chữ thường, IPv6 trong []; sai dạng → null', () => {
  assert.equal(hostName('LocalHost:8080'), 'localhost');
  assert.equal(hostName('127.0.0.1'), '127.0.0.1');
  assert.equal(hostName('[::1]:9'), '[::1]');
  assert.equal(hostName(''), null);
  assert.equal(hostName(undefined), null);
  assert.equal(hostName('a b'), null);
  assert.equal(hostName('user@evil.example'), null);
  assert.equal(hostName('evil.example:80:80'), null);
});

test('defaultAllowedHosts: loopback + HOST (trừ 0.0.0.0/::) + SABAN_ALLOWED_HOSTS', () => {
  assert.deepEqual(defaultAllowedHosts({}), ['localhost', '127.0.0.1', '[::1]']);
  assert.deepEqual(defaultAllowedHosts({ HOST: '0.0.0.0' }), ['localhost', '127.0.0.1', '[::1]']);
  assert.deepEqual(defaultAllowedHosts({ HOST: '::' }), ['localhost', '127.0.0.1', '[::1]']);
  assert.deepEqual(defaultAllowedHosts({ HOST: '192.168.1.5' }), ['localhost', '127.0.0.1', '[::1]', '192.168.1.5']);
  assert.deepEqual(defaultAllowedHosts({ HOST: '0.0.0.0', SABAN_ALLOWED_HOSTS: ' 10.0.0.2 , SaBan.Lan,fe80::1,' }),
    ['localhost', '127.0.0.1', '[::1]', '10.0.0.2', 'saban.lan', '[fe80::1]']);
});

test('Host lạ → 403 JSON cho cả GET (trang, API) và POST; không ghi gì', async () => {
  const t = await setup();
  try {
    for (const p of ['/api/du-an', '/saban.html', '/', '/khong-co']) {
      const r = await t.call(p, { headers: { Host: 'evil.example' } });
      assert.equal(r.status, 403, p);
      assert.equal(typeof r.json?.loi, 'string', p);
    }
    const head = await t.call('/api/du-an', { method: 'HEAD', headers: { Host: 'evil.example:8080' } });
    assert.equal(head.status, 403);
    const w = await t.call('/api/du-an/mau/cong-trinh', { method: 'POST', headers: { ...JSON_H, Host: 'evil.example' }, body: ctBody(0) });
    assert.equal(w.status, 403);
    const del = await t.call('/api/mo-hinh/mh-x?ca-cho-dat=1&rev=0', { method: 'DELETE', headers: { Host: 'evil.example' } });
    assert.equal(del.status, 403);
    await assert.rejects(fs.stat(path.join(t.dataRoot, 'du-an/mau/cong-trinh.json')));
  } finally { await t.close(); }
});

test('Host localhost:<bất kỳ cổng>, 127.0.0.1, [::1], tên đã khai → qua', async () => {
  const t = await setup({ allowedHosts: [...defaultAllowedHosts({}), 'saban.lan'] });
  try {
    for (const h of ['localhost:1234', 'localhost', `127.0.0.1:${t.port}`, '[::1]', '[::1]:80', 'SABAN.lan:8080']) {
      assert.equal((await t.call('/api/du-an', { headers: { Host: h } })).status, 200, h);
    }
    assert.equal((await t.call('/api/du-an', { headers: { Host: 'other.lan' } })).status, 403);
  } finally { await t.close(); }
});

test('allowedHosts mặc định lấy từ SABAN_ALLOWED_HOSTS khi tạo máy chủ', async () => {
  const old = process.env.SABAN_ALLOWED_HOSTS;
  process.env.SABAN_ALLOWED_HOSTS = '10.1.2.3';
  let t;
  try {
    t = await setup();
    assert.equal((await t.call('/api/du-an', { headers: { Host: '10.1.2.3:8080' } })).status, 200);
    assert.equal((await t.call('/api/du-an', { headers: { Host: '10.1.2.4:8080' } })).status, 403);
  } finally {
    if (old === undefined) delete process.env.SABAN_ALLOWED_HOSTS; else process.env.SABAN_ALLOWED_HOSTS = old;
    await t?.close();
  }
});

test('lệnh ghi: Origin lạ → 403; Origin cùng nguồn → qua; Sec-Fetch-Site cross-site → 403; GET có Origin lạ vẫn qua', async () => {
  const t = await setup();
  try {
    const post = headers => t.call('/api/du-an/mau/cong-trinh', { method: 'POST', headers: { ...JSON_H, ...headers }, body: ctBody(0) });
    assert.equal((await post({ Origin: 'http://evil.example' })).status, 403);
    assert.equal((await post({ Origin: 'null' })).status, 403);
    assert.equal((await post({ Origin: 'not a url' })).status, 403);
    assert.equal((await post({ 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await post({ Origin: `http://127.0.0.1:${t.port}`, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    // cùng nguồn / không Origin: tới route (mô hình không có → 404, không phải 403)
    assert.equal((await post({ Origin: `http://127.0.0.1:${t.port}`, 'Sec-Fetch-Site': 'same-origin' })).status, 404);
    assert.equal((await post({ Origin: 'http://localhost:5173' })).status, 404);
    assert.equal((await post({})).status, 404);
    assert.equal((await post({ 'Sec-Fetch-Site': 'same-site' })).status, 404);
    assert.equal((await post({ 'Sec-Fetch-Site': 'none' })).status, 404);
    const patch = await t.call('/api/du-an/mau/cong-trinh/ct-x', { method: 'PATCH', headers: { ...JSON_H, Origin: 'https://evil.example' }, body: '{"rev":0}' });
    assert.equal(patch.status, 403);
    const put = await t.call('/api/mo-hinh/mh-x/file?rev=0', { method: 'PUT', headers: { 'Content-Type': 'model/gltf-binary', 'Sec-Fetch-Site': 'cross-site' }, body: 'x' });
    assert.equal(put.status, 403);
    // đọc từ trang khác không bị Origin chặn (CORS của trình duyệt vẫn giữ phản hồi); Host vẫn phải đúng
    assert.equal((await t.call('/api/du-an', { headers: { Origin: 'http://evil.example', 'Sec-Fetch-Site': 'cross-site' } })).status, 200);
  } finally { await t.close(); }
});

test('thiếu Host (HTTP/1.0 thô) → 403', async () => {
  const t = await setup();
  try {
    const raw = await new Promise((resolve, reject) => {
      const s = net.connect(t.port, '127.0.0.1', () => s.write('GET /api/du-an HTTP/1.0\r\n\r\n'));
      let buf = '';
      s.on('data', d => { buf += d; });
      s.on('end', () => resolve(buf));
      s.on('error', reject);
    });
    assert.match(raw, /^HTTP\/1\.[01] 403 /);
    assert.match(raw, /"loi"/);
  } finally { await t.close(); }
});
