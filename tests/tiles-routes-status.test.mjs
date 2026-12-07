// GET /api/du-an/<id>/ban-xem (task 12): trạng thái bản xem công khai cho trang sửa. Máy chủ thật trên cổng 0, dữ liệu tạm.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../server/index.mjs';

const FIXTURE = fileURLToPath(new URL('./fixtures/saban', import.meta.url));
const TMP = [];
after(() => Promise.all(TMP.map(d => fs.rm(d, { recursive: true, force: true, maxRetries: 5 }))));

const writeJson = async (p, v) => { await fs.mkdir(path.dirname(p), { recursive: true }); await fs.writeFile(p, JSON.stringify(v)); };

async function setup() {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'tiles-status-'));
  TMP.push(dataRoot);
  await fs.cp(FIXTURE, dataRoot, { recursive: true });
  const distRoot = path.join(dataRoot, '_dist');
  await fs.mkdir(distRoot);
  const server = createServer({ dataRoot, distRoot, log: () => {} });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const call = (p, { method = 'GET' } = {}) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        let json; try { json = JSON.parse(body.toString('utf8')); } catch { /* không phải JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text: body.toString('utf8'), json });
      });
    });
    r.on('error', reject);
    r.end();
  });
  after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); });
  return { dataRoot, tiles: path.join(dataRoot, 'tiles'), call };
}

const URL_MAU = '/api/du-an/mau/ban-xem';

test('không có tệp nào → chuaCoBan, mọi trường rỗng; JSON + no-store', async () => {
  const t = await setup();
  const r = await t.call(URL_MAU);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { rev: null, ngayDung: null, dangDung: false, loi: null, chuaCoBan: true });
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.match(r.headers['content-type'], /^application\/json; charset=utf-8$/);
});

test('chỉ có con trỏ → rev + ngayDung, không đang dựng', async () => {
  const t = await setup();
  await writeJson(path.join(t.tiles, 'mau', 'hien-hanh.json'), { rev: 3, ngayDung: '2026-12-01T10:00:00.000Z', thuMucKhac: 'x' });
  const r = await t.call(URL_MAU);
  assert.deepEqual(r.json, { rev: 3, ngayDung: '2026-12-01T10:00:00.000Z', dangDung: false, loi: null, chuaCoBan: false });
});

test('con trỏ + trang-thai {dangDung:true}', async () => {
  const t = await setup();
  await writeJson(path.join(t.tiles, 'mau', 'hien-hanh.json'), { rev: 2, ngayDung: '2026-12-02T01:02:03.000Z' });
  await writeJson(path.join(t.tiles, 'mau', 'trang-thai.json'), { dangDung: true, batDau: '2026-12-08T00:00:00Z' });
  assert.deepEqual((await t.call(URL_MAU)).json, { rev: 2, ngayDung: '2026-12-02T01:02:03.000Z', dangDung: true, loi: null, chuaCoBan: false });
});

test('chưa công bố lần nào + đang dựng lần đầu: chuaCoBan + dangDung', async () => {
  const t = await setup();
  await writeJson(path.join(t.tiles, 'mau', 'trang-thai.json'), { dangDung: true, batDau: '2026-12-08T00:00:00Z', chuaCoBan: true });
  assert.deepEqual((await t.call(URL_MAU)).json, { rev: null, ngayDung: null, dangDung: true, loi: null, chuaCoBan: true });
});

test('lần dựng lỗi: loi giữ nguyên (đã làm sạch ở bộ dựng), dangDung=false', async () => {
  const t = await setup();
  await writeJson(path.join(t.tiles, 'mau', 'hien-hanh.json'), { rev: 1, ngayDung: '2026-12-01T10:00:00.000Z' });
  await writeJson(path.join(t.tiles, 'mau', 'trang-thai.json'), { dangDung: false, loi: 'validator báo lỗi', rev: 1, ketThuc: '2026-12-01T10:00:01.000Z' });
  const r = await t.call(URL_MAU);
  assert.deepEqual(r.json, { rev: 1, ngayDung: '2026-12-01T10:00:00.000Z', dangDung: false, loi: 'validator báo lỗi', chuaCoBan: false });
});

test('loi dài hơn 300 ký tự bị cắt còn đúng 300', async () => {
  const t = await setup();
  await writeJson(path.join(t.tiles, 'mau', 'trang-thai.json'), { dangDung: false, loi: 'x'.repeat(1000) });
  const r = await t.call(URL_MAU);
  assert.equal(r.json.loi.length, 300);
  assert.equal(r.json.loi, 'x'.repeat(300));
});

test('route chỉ cắt loi, KHÔNG làm sạch: tệp có gì ra nấy (bộ dựng mới làm sạch); không lộ trường khác của tệp', async () => {
  const t = await setup();
  const loi = 'mở C:\\secret\\a.json hỏng, khoá kAbcdefghijklmnopqrstuvwxyz0123456789';
  await writeJson(path.join(t.tiles, 'mau', 'trang-thai.json'), { dangDung: false, loi, khoa: 'KHOA-BI-MAT', duongDan: 'C:\\secret' });
  await writeJson(path.join(t.tiles, 'mau', 'hien-hanh.json'), { rev: 1, ngayDung: '2026-12-01T10:00:00.000Z', duongDan: '/etc/passwd' });
  const r = await t.call(URL_MAU);
  assert.equal(r.json.loi, loi); // chỉ cắt (≤ 300), không biến đổi
  assert.deepEqual(Object.keys(r.json).sort(), ['chuaCoBan', 'dangDung', 'loi', 'ngayDung', 'rev']);
  assert.ok(!r.text.includes('KHOA-BI-MAT'));
  assert.ok(!r.text.includes('/etc/passwd'));
  assert.ok(!r.text.includes(t.dataRoot));
});

test('tệp hỏng / sai kiểu → coi như không có (không 500, không rò)', async () => {
  const t = await setup();
  await fs.mkdir(path.join(t.tiles, 'mau'), { recursive: true });
  await fs.writeFile(path.join(t.tiles, 'mau', 'hien-hanh.json'), '{hỏng');
  await writeJson(path.join(t.tiles, 'mau', 'trang-thai.json'), { dangDung: 'có', loi: 42 });
  assert.deepEqual((await t.call(URL_MAU)).json, { rev: null, ngayDung: null, dangDung: false, loi: null, chuaCoBan: true });
  await writeJson(path.join(t.tiles, 'mau', 'hien-hanh.json'), { rev: -1, ngayDung: 5 });
  assert.equal((await t.call(URL_MAU)).json.rev, null);
});

test('id sai → 400 như /canh; dự án không có → 404 như /canh; mã % hỏng → 400', async () => {
  const t = await setup();
  for (const id of ['..%2F..%2Fetc', '%2e%2e', '%252e%252e', 'HOA', 'a_b']) {
    const a = await t.call(`/api/du-an/${id}/ban-xem`);
    const b = await t.call(`/api/du-an/${id}/canh`);
    assert.equal(a.status, 400, id);
    assert.equal(a.status, b.status, id);
    assert.equal(typeof a.json.loi, 'string');
  }
  const k = await t.call('/api/du-an/khong-co/ban-xem');
  assert.equal(k.status, 404);
  assert.equal(k.status, (await t.call('/api/du-an/khong-co/canh')).status);
  assert.equal((await t.call('/api/du-an/%E0%A4%A/ban-xem')).status, 400);
  // thư mục tile của dự án không có thật không làm lộ gì
  await writeJson(path.join(t.tiles, 'ma-ma', 'hien-hanh.json'), { rev: 9, ngayDung: 'x' });
  assert.equal((await t.call('/api/du-an/ma-ma/ban-xem')).status, 404);
});

test('HEAD 200 không thân; POST/PUT/DELETE → 405; đường dẫn thừa → 404; /canh không đổi', async () => {
  const t = await setup();
  const h = await t.call(URL_MAU, { method: 'HEAD' });
  assert.equal(h.status, 200);
  assert.equal(h.text, '');
  assert.equal(h.headers['cache-control'], 'no-store');
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const r = await t.call(URL_MAU, { method });
    assert.equal(r.status, 405, method);
    assert.match(r.headers.allow, /GET/);
  }
  assert.equal((await t.call(`${URL_MAU}/them`)).status, 404);
  const canh = await t.call('/api/du-an/mau/canh');
  assert.equal(canh.status, 200);
  assert.equal(canh.json.lo.length, 3);
  assert.equal((await t.call('/api/du-an')).status, 200);
});
