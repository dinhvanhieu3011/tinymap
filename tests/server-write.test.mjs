import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../server/index.mjs';

const FIXTURE = fileURLToPath(new URL('./fixtures/saban', import.meta.url));

// Route thử (chỉ dùng trong test) qua cơ chế extraRoutes.
const extraRoutes = [
  { method: 'POST', match: s => s.length === 2 && s[0] === '_t' && s[1] === 'body',
    handler: async (req, res, ctx) => {
      const b = await ctx.readBody(req, { limit: 100 });
      await ctx.sendJson(req, res, 200, { n: b.length });
    } },
  { method: 'POST', match: s => s.length === 2 && s[0] === '_t' && s[1] === 'json',
    handler: async (req, res, ctx) => {
      await ctx.sendJson(req, res, 200, { got: await ctx.readJsonBody(req, { limit: 200 }) });
    } },
  { method: 'PATCH', match: s => s.length === 2 && s[0] === '_t' && s[1] === 'json',
    handler: async (req, res, ctx) => {
      await ctx.sendJson(req, res, 200, { got: await ctx.readJsonBody(req) });
    } },
  { method: 'POST', match: s => s.length === 2 && s[0] === '_t' && s[1] === 'xung-dot',
    handler: async (req, res, ctx) => {
      const { rev } = await ctx.readJsonBody(req);
      const r = await ctx.store.updateDoc('xd.json', d => { d.n += 1; }, { rev, defaults: { n: 0 } });
      await ctx.sendJson(req, res, 200, { rev: r.rev });
    } },
];

async function setup() {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-srvw-data-'));
  await fs.cp(FIXTURE, dataRoot, { recursive: true });
  const distRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-srvw-dist-'));
  const server = createServer({ dataRoot, distRoot, log: () => {}, extraRoutes });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const call = (p, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json;
        try { json = JSON.parse(buf.toString('utf8')); } catch { /* không phải JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, body: buf, json });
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
  return { dataRoot, port, call, close };
}
const JSON_H = { 'Content-Type': 'application/json' };

test('readBody: thân trong giới hạn → đọc đủ byte', async () => {
  const t = await setup();
  try {
    const r = await t.call('/_t/body', { method: 'POST', body: Buffer.alloc(100, 1) });
    assert.equal(r.status, 200);
    assert.equal(r.json.n, 100);
    assert.equal((await t.call('/_t/body', { method: 'POST' })).json.n, 0);
  } finally { await t.close(); }
});

test('readBody: vượt limit (Content-Length) → 413 JSON; máy chủ vẫn trả lời yêu cầu kế', async () => {
  const t = await setup();
  try {
    const r = await t.call('/_t/body', { method: 'POST', body: Buffer.alloc(5000, 1) });
    assert.equal(r.status, 413);
    assert.equal(typeof r.json.loi, 'string');
    const next = await t.call('/api/du-an');
    assert.equal(next.status, 200);
  } finally { await t.close(); }
});

test('readBody: vượt limit khi truyền chunked → 413, dừng đọc; máy chủ vẫn sống', async () => {
  const t = await setup();
  try {
    const status = await new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: t.port, path: '/_t/body', method: 'POST', headers: { 'Transfer-Encoding': 'chunked' } }, res => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      r.on('error', reject);
      let sent = 0;
      const pump = () => {
        if (sent >= 2_000_000 || r.destroyed) { r.end(); return; }
        sent += 10_000;
        if (r.write(Buffer.alloc(10_000, 2))) setImmediate(pump); else r.once('drain', pump);
      };
      pump();
    });
    assert.equal(status, 413);
    assert.equal((await t.call('/api/du-an')).status, 200);
  } finally { await t.close(); }
});

test('readJsonBody: Content-Type sai → 415; thiếu → 415', async () => {
  const t = await setup();
  try {
    const r = await t.call('/_t/json', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{"a":1}' });
    assert.equal(r.status, 415);
    assert.equal(typeof r.json.loi, 'string');
    assert.equal((await t.call('/_t/json', { method: 'POST', body: '{"a":1}' })).status, 415);
    assert.equal((await t.call('/api/du-an')).status, 200);
  } finally { await t.close(); }
});

test('readJsonBody: so đúng kiểu media — application/jsonx, json-patch+json → 415; hoa/thường + charset → 200', async () => {
  const t = await setup();
  try {
    for (const ct of ['application/jsonx', 'application/json-patch+json', 'application/json5', 'xapplication/json', 'application/json-seq; charset=utf-8']) {
      const r = await t.call('/_t/json', { method: 'POST', headers: { 'Content-Type': ct }, body: '{"a":1}' });
      assert.equal(r.status, 415, ct);
    }
    for (const ct of ['APPLICATION/JSON', 'application/json;charset=UTF-8', ' application/json ; charset=utf-8']) {
      const r = await t.call('/_t/json', { method: 'POST', headers: { 'Content-Type': ct }, body: '{"a":1}' });
      assert.equal(r.status, 200, ct);
    }
  } finally { await t.close(); }
});

test('readJsonBody: JSON hỏng / rỗng → 400; JSON tốt (có charset) → 200', async () => {
  const t = await setup();
  try {
    assert.equal((await t.call('/_t/json', { method: 'POST', headers: JSON_H, body: '{rác' })).status, 400);
    assert.equal((await t.call('/_t/json', { method: 'POST', headers: JSON_H, body: '' })).status, 400);
    const ok = await t.call('/_t/json', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: '{"ten":"Lô Đất"}' });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json.got, { ten: 'Lô Đất' });
  } finally { await t.close(); }
});

test('readJsonBody: vượt limit → 413; mặc định 1 MB', async () => {
  const t = await setup();
  try {
    const big = JSON.stringify({ x: 'y'.repeat(1000) });
    assert.equal((await t.call('/_t/json', { method: 'POST', headers: JSON_H, body: big })).status, 413);
    const mb = JSON.stringify({ x: 'y'.repeat(1_048_576) });
    assert.equal((await t.call('/_t/json', { method: 'PATCH', headers: JSON_H, body: mb })).status, 413);
    assert.equal((await t.call('/_t/json', { method: 'PATCH', headers: JSON_H, body: JSON.stringify({ x: 'y'.repeat(100_000) }) })).status, 200);
  } finally { await t.close(); }
});

test('StoreError CONFLICT → 409 { loi, revHienTai }', async () => {
  const t = await setup();
  try {
    const post = rev => t.call('/_t/xung-dot', { method: 'POST', headers: JSON_H, body: JSON.stringify({ rev }) });
    assert.equal((await post(0)).json.rev, 1);
    assert.equal((await post(1)).json.rev, 2);
    const r = await post(1);
    assert.equal(r.status, 409);
    assert.equal(r.json.revHienTai, 2);
    assert.equal(typeof r.json.loi, 'string');
    assert.ok(!r.body.toString().includes(t.dataRoot));
  } finally { await t.close(); }
});

test('OPTIONS/TRACE → 405 với Allow; DELETE route chỉ có POST/PATCH → 405 Allow đủ', async () => {
  const t = await setup();
  try {
    for (const m of ['OPTIONS', 'TRACE']) {
      const r = await t.call('/api/du-an', { method: m });
      assert.equal(r.status, 405, m);
      assert.equal(r.headers.allow, 'GET, HEAD');
      assert.equal(typeof r.json?.loi, 'string');
    }
    const r = await t.call('/_t/json', { method: 'OPTIONS' });
    assert.equal(r.status, 405);
    assert.equal(r.headers.allow, 'POST, PATCH');
    const d = await t.call('/_t/json', { method: 'DELETE' });
    assert.equal(d.status, 405);
    assert.equal(d.headers.allow, 'POST, PATCH');
  } finally { await t.close(); }
});

test('phương thức ghi trên route chỉ-đọc → 405 Allow GET, HEAD; đường dẫn không có → 404', async () => {
  const t = await setup();
  try {
    for (const m of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      for (const p of ['/api/du-an', '/api/du-an/mau/canh', '/api/du-an/mau/lo-goc', '/saban.html', '/']) {
        const r = await t.call(p, { method: m });
        assert.equal(r.status, 405, `${m} ${p}`);
        assert.equal(r.headers.allow, 'GET, HEAD');
      }
      assert.equal((await t.call('/api/khong-co', { method: m })).status, 404, m);
    }
    assert.equal((await t.call('/api/khong-co', { method: 'OPTIONS' })).status, 404);
  } finally { await t.close(); }
});

test('GET các route đọc cũ không đổi', async () => {
  const t = await setup();
  try {
    assert.equal((await t.call('/api/du-an')).status, 200);
    assert.equal((await t.call('/api/du-an/mau/canh')).json.lo.length, 3);
    assert.equal((await t.call('/api/du-an/mau/lo-goc')).json.length, 3);
    assert.equal((await t.call('/api/du-an', { method: 'HEAD' })).status, 200);
  } finally { await t.close(); }
});
