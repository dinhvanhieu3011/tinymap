import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createServer } from '../server/index.mjs';
import { createStore } from '../server/store.mjs';
import { makeTiny, toGlb } from './helpers/make-glb.mjs';

const execFileP = promisify(execFile);
const FIXTURE = fileURLToPath(new URL('./fixtures/saban', import.meta.url));
const SEED = fileURLToPath(new URL('../scripts/saban/seed-models.mjs', import.meta.url));
const GLB_H = { 'Content-Type': 'model/gltf-binary' };
const JSON_H = { 'Content-Type': 'application/json' };
const PNG_H = { 'Content-Type': 'image/png' };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('giả lập dữ liệu ảnh xem trước')]);

const glbA = await toGlb(makeTiny([10, 4, 20]));
const glbB = await toGlb(makeTiny([5, 6, 7]));
const glbC = await toGlb(makeTiny([3, 3, 9]));

async function setup({ maxUploadMb } = {}) {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-srvm-data-'));
  await fs.cp(FIXTURE, dataRoot, { recursive: true });
  await fs.cp(path.join(dataRoot, 'du-an', 'mau'), path.join(dataRoot, 'du-an', 'khac'), { recursive: true });
  const distRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-srvm-dist-'));
  const server = createServer({ dataRoot, distRoot, log: () => {}, maxUploadMb });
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
  const post = (buf, q = '', headers = GLB_H) => call(`/api/mo-hinh${q}`, { method: 'POST', headers, body: buf });
  const lib = async () => (await call('/api/mo-hinh')).json;
  const exists = async rel => !!(await createStore(dataRoot).statPath(rel));
  const rd = async rel => JSON.parse(await fs.readFile(path.join(dataRoot, rel), 'utf8'));
  const close = async () => {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await fs.rm(dataRoot, { recursive: true, force: true });
    await fs.rm(distRoot, { recursive: true, force: true });
  };
  return { dataRoot, call, post, lib, exists, rd, close };
}

const putCt = (t, duAn, ct, rev = 3) => fs.writeFile(path.join(t.dataRoot, 'du-an', duAn, 'cong-trinh.json'), JSON.stringify({ rev, ct }));
const ls = async dir => { try { return await fs.readdir(dir); } catch { return []; } };

test('POST nhập GLB → 201, ghi bản tối ưu + bản gốc, GET liệt kê đúng một mục', async () => {
  const t = await setup();
  try {
    assert.deepEqual(await t.lib(), { mh: [], rev: 0 });
    const r = await t.post(glbA, '?ten=Nh%C3%A0%20m%E1%BA%ABu');
    assert.equal(r.status, 201);
    assert.equal(r.json.mh.ten, 'Nhà mẫu');
    assert.equal(r.json.mh.loai, 'cong-trinh');
    assert.equal(r.json.mh.heSo, 1);
    assert.equal(r.json.mh.anh, null);
    assert.deepEqual(r.json.canhBao, []);
    assert.equal(r.json.rev, 1);
    assert.ok(await t.exists(`mo-hinh/${r.json.mh.file}`));
    assert.ok(await t.exists(`mo-hinh/goc/${createHash('sha256').update(glbA).digest('hex')}.glb`));
    const l = await t.lib();
    assert.equal(l.mh.length, 1);
    assert.equal(l.rev, 1);
    assert.equal(l.mh[0].id, r.json.mh.id);
    assert.equal((await t.call(`/files/mo-hinh/${r.json.mh.file}`)).status, 200);
  } finally { await t.close(); }
});

test('POST lần hai cùng byte → vẫn một mục, trả lại Asset cũ, không đổi rev', async () => {
  const t = await setup();
  try {
    const a = await t.post(glbA, '?ten=A');
    const b = await t.post(glbA, '?ten=Ten-khac&loai=cay&heSo=0.01');
    assert.equal(b.status, 201);
    assert.equal(b.json.mh.id, a.json.mh.id);
    assert.equal(b.json.mh.ten, 'A');
    assert.equal(b.json.mh.heSo, 1);
    const l = await t.lib();
    assert.equal(l.mh.length, 1);
    assert.equal(l.rev, 1);
  } finally { await t.close(); }
});

test('POST GLB rác / không mesh → 422 {loi, ma}; thư viện không đổi, không file lạ', async () => {
  const t = await setup();
  try {
    const r = await t.post(Buffer.from('đây không phải glb, chỉ là chữ'));
    assert.equal(r.status, 422);
    assert.equal(r.json.ma, 'BAD_GLB');
    assert.equal(typeof r.json.loi, 'string');
    assert.equal((await t.post(Buffer.alloc(0))).status, 422);
    assert.deepEqual(await t.lib(), { mh: [], rev: 0 });
    assert.deepEqual(await ls(path.join(t.dataRoot, 'mo-hinh')), []);
    assert.equal((await t.post(glbA)).status, 201); // máy chủ vẫn sống
  } finally { await t.close(); }
});

test('POST vượt giới hạn tải lên (maxUploadMb=1, gửi 2 MB) → 413, không ghi gì, yêu cầu sau vẫn chạy', async () => {
  const t = await setup({ maxUploadMb: 1 });
  try {
    const r = await t.post(Buffer.alloc(2 * 1024 * 1024, 7));
    assert.equal(r.status, 413);
    assert.equal(typeof r.json.loi, 'string');
    assert.deepEqual(await ls(path.join(t.dataRoot, 'mo-hinh')), []);
    assert.equal((await t.post(glbA)).status, 201);
  } finally { await t.close(); }
});

test('POST kiểm tham số: Content-Type 415; loai/heSo/tên sai 400 — thư viện không đổi', async () => {
  const t = await setup();
  try {
    assert.equal((await t.post(glbA, '', { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal((await t.post(glbA, '', {})).status, 415);
    assert.equal((await t.post(glbA, '?loai=may-bay')).status, 400);
    for (const h of ['5', '0', '-1', 'abc', '', '0.1', 'Infinity']) {
      assert.equal((await t.post(glbA, `?heSo=${h}`)).status, 400, `heSo=${h}`);
    }
    assert.equal((await t.post(glbA, '?ten=%00%07%1f')).status, 400);
    assert.equal((await t.post(glbA, '?ten=')).status, 400);
    assert.deepEqual(await t.lib(), { mh: [], rev: 0 });
    // octet-stream được nhận
    assert.equal((await t.post(glbA, '', { 'Content-Type': 'application/octet-stream' })).status, 201);
  } finally { await t.close(); }
});

test('POST: loai mặc định theo tên (hintLoai); heSo 0.01 nhân vào bbox; tên cắt control + ≤ 80 ký tự', async () => {
  const t = await setup();
  try {
    const a = await t.post(glbA, '?ten=c%C3%A2y_ph%C6%B0%E1%BB%A3ng&heSo=0.01');
    assert.equal(a.json.mh.loai, 'cay');
    assert.equal(a.json.mh.heSo, 0.01);
    assert.equal(a.json.mh.bbox.x, 0.1);
    assert.equal(a.json.mh.bbox.z, 0.2);
    const b = await t.post(glbB, `?ten=${encodeURIComponent('  A\u0007B\n' + 'x'.repeat(200))}&loai=den`);
    assert.equal(b.json.mh.loai, 'den');
    assert.ok(b.json.mh.ten.startsWith('AB'));
    assert.ok(!/[\u0000-\u001f]/.test(b.json.mh.ten));
    assert.equal(Array.from(b.json.mh.ten).length, 80);
    const c = await t.post(glbC); // không ten → 'Mô hình'
    assert.equal(c.json.mh.ten, 'Mô hình');
  } finally { await t.close(); }
});

test('PATCH đổi tên/loại/ghi chú với rev đúng → 200 {mh, rev}; rev cũ → 409 và không đổi', async () => {
  const t = await setup();
  try {
    const a = await t.post(glbA, '?ten=Cu');
    const id = a.json.mh.id;
    const patch = (body, headers = JSON_H) => t.call(`/api/mo-hinh/${id}`, { method: 'PATCH', headers, body: JSON.stringify(body) });
    const ok = await patch({ ten: 'Mới', loai: 'khac', ghiChu: 'ghi chú', rev: 1 });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.rev, 2);
    assert.equal(ok.json.mh.ten, 'Mới');
    assert.equal(ok.json.mh.loai, 'khac');
    assert.equal(ok.json.mh.ghiChu, 'ghi chú');
    assert.equal(ok.json.mh.file, a.json.mh.file);
    const stale = await patch({ ten: 'Cũ lại', rev: 1 });
    assert.equal(stale.status, 409);
    assert.equal(stale.json.revHienTai, 2);
    const l = await t.lib();
    assert.equal(l.mh[0].ten, 'Mới');
    assert.equal(l.rev, 2);
  } finally { await t.close(); }
});

test('PATCH song song cùng rev → [200, 409], đúng một tên được ghi, rev = trước + 1', async () => {
  const t = await setup();
  try {
    const a = await t.post(glbA, '?ten=Goc');
    const id = a.json.mh.id;
    const patch = ten => t.call(`/api/mo-hinh/${id}`, { method: 'PATCH', headers: JSON_H, body: JSON.stringify({ ten, rev: 1 }) });
    const rs = await Promise.all([patch('Tab một'), patch('Tab hai')]);
    assert.deepEqual(rs.map(r => r.status).sort(), [200, 409]);
    const thang = rs.find(r => r.status === 200);
    const thua = rs.find(r => r.status === 409);
    assert.equal(thua.json.revHienTai, 2);
    const l = await t.lib();
    assert.equal(l.rev, 2);
    assert.equal(l.mh.length, 1);
    assert.equal(l.mh[0].ten, thang.json.mh.ten);
    assert.ok(['Tab một', 'Tab hai'].includes(l.mh[0].ten));
    assert.equal((await t.rd('mo-hinh/thu-vien.json')).rev, 2);
  } finally { await t.close(); }
});

test('PATCH: thiếu rev / loai sai / tên trống / không có trường / id lạ / JSON sai', async () => {
  const t = await setup();
  try {
    const a = await t.post(glbA, '?ten=Cu');
    const id = a.json.mh.id;
    const patch = (body, p = id, headers = JSON_H) => t.call(`/api/mo-hinh/${p}`, { method: 'PATCH', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
    assert.equal((await patch({ ten: 'X' })).status, 400);
    assert.equal((await patch({ ten: 'X', rev: '1' })).status, 400);
    assert.equal((await patch({ loai: 'may-bay', rev: 1 })).status, 400);
    assert.equal((await patch({ ten: ' \u0001 ', rev: 1 })).status, 400);
    assert.equal((await patch({ rev: 1 })).status, 400);
    assert.equal((await patch({ ten: 'X', rev: 1 }, 'mh-00000000')).status, 404);
    assert.equal((await patch('[1]')).status, 400);
    assert.equal((await patch('{"ten":"X","rev":1}', id, { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal((await t.lib()).mh[0].ten, 'Cu');
    assert.equal((await t.lib()).rev, 1);
  } finally { await t.close(); }
});

test('PUT /file thay file, giữ id, chỗ đặt vẫn trỏ id; file cũ còn; rev bắt buộc, cũ → 409', async () => {
  const t = await setup();
  try {
    const a = await t.post(glbA, '?ten=Nha');
    const id = a.json.mh.id;
    await putCt(t, 'mau', [{ id: 'ct-1', moHinh: id }]);
    assert.equal((await t.call(`/api/mo-hinh/${id}/file`, { method: 'PUT', headers: GLB_H, body: glbB })).status, 400); // thiếu rev
    const r = await t.call(`/api/mo-hinh/${id}/file?rev=1`, { method: 'PUT', headers: GLB_H, body: glbB });
    assert.equal(r.status, 200);
    assert.equal(r.json.rev, 2);
    assert.deepEqual(r.json.canhBao, []);
    assert.equal(r.json.mh.id, id);
    assert.equal(r.json.mh.ten, 'Nha');
    assert.notEqual(r.json.mh.file, a.json.mh.file);
    assert.equal(r.json.mh.bbox.x, 5);
    assert.equal(r.json.mh.bbox.y, 6);
    assert.ok(await t.exists(`mo-hinh/${r.json.mh.file}`));
    assert.ok(await t.exists(`mo-hinh/${a.json.mh.file}`));
    assert.equal((await t.lib()).mh.length, 1);
    assert.equal((await t.rd('du-an/mau/cong-trinh.json')).ct[0].moHinh, id);
    const stale = await t.call(`/api/mo-hinh/${id}/file?rev=1`, { method: 'PUT', headers: GLB_H, body: glbC });
    assert.equal(stale.status, 409);
    assert.equal(stale.json.revHienTai, 2);
    assert.equal((await t.lib()).mh[0].file, r.json.mh.file);
  } finally { await t.close(); }
});

test('PUT /file cùng byte đổi heSo → cập nhật tại chỗ (id, file giữ; heSo, bbox đổi)', async () => {
  const t = await setup();
  try {
    const a = await t.post(glbA, '?ten=Nha');
    const id = a.json.mh.id;
    const r = await t.call(`/api/mo-hinh/${id}/file?rev=1&heSo=0.01`, { method: 'PUT', headers: GLB_H, body: glbA });
    assert.equal(r.status, 200);
    assert.equal(r.json.mh.id, id);
    assert.equal(r.json.mh.file, a.json.mh.file);
    assert.equal(r.json.mh.heSo, 0.01);
    assert.equal(r.json.mh.bbox.x, 0.1);
    assert.equal(r.json.mh.bbox.z, 0.2);
    assert.equal((await t.lib()).mh.length, 1);
    // không truyền heSo → giữ heSo hiện có
    const r2 = await t.call(`/api/mo-hinh/${id}/file?rev=2`, { method: 'PUT', headers: GLB_H, body: glbB });
    assert.equal(r2.json.mh.heSo, 0.01);
    assert.equal(r2.json.mh.bbox.x, 0.05);
  } finally { await t.close(); }
});

test('PUT /file: đổi file (sha mới) → anh = null; chỉ đổi heSo → giữ anh', async () => {
  const t = await setup();
  try {
    const a = await t.post(glbA, '?ten=A');
    const id = a.json.mh.id;
    const png = await t.call(`/api/mo-hinh/${id}/anh?rev=1`, { method: 'PUT', headers: PNG_H, body: PNG });
    assert.equal(png.status, 200);
    const anh = png.json.mh.anh;
    assert.ok(anh);
    const heSo = await t.call(`/api/mo-hinh/${id}/file?rev=2&heSo=0.01`, { method: 'PUT', headers: GLB_H, body: glbA });
    assert.equal(heSo.status, 200);
    assert.equal(heSo.json.mh.anh, anh); // cùng file → ảnh còn đúng
    const doi = await t.call(`/api/mo-hinh/${id}/file?rev=3`, { method: 'PUT', headers: GLB_H, body: glbB });
    assert.equal(doi.status, 200);
    assert.equal(doi.json.mh.anh, null); // file mới → ảnh cũ bị gỡ
    assert.equal((await t.lib()).mh[0].anh, null);
    assert.ok(await t.exists(`mo-hinh/${anh}`)); // tệp png cũ không bị xoá
  } finally { await t.close(); }
});

test('PUT /file lỗi: GLB rác 422, heSo sai 400, id lạ 404, Content-Type 415, trùng mô hình khác 409 — không đổi gì', async () => {
  const t = await setup();
  try {
    const a = await t.post(glbA, '?ten=A');
    const b = await t.post(glbB, '?ten=B');
    const before = await t.lib();
    const put = (id, q, body = glbC, headers = GLB_H) => t.call(`/api/mo-hinh/${id}/file${q}`, { method: 'PUT', headers, body });
    const r = await put(a.json.mh.id, '?rev=2', Buffer.from('rác'));
    assert.equal(r.status, 422);
    assert.equal(r.json.ma, 'BAD_GLB');
    assert.equal((await put(a.json.mh.id, '?rev=2&heSo=3')).status, 400);
    assert.equal((await put(a.json.mh.id, '?rev=abc')).status, 400);
    assert.equal((await put('mh-00000000', '?rev=2')).status, 404);
    assert.equal((await put(a.json.mh.id, '?rev=2', glbC, { 'Content-Type': 'text/plain' })).status, 415);
    const dup = await put(a.json.mh.id, '?rev=2', glbB);
    assert.equal(dup.status, 409);
    assert.equal(dup.json.trungVoi, b.json.mh.id);
    assert.deepEqual(await t.lib(), before);
  } finally { await t.close(); }
});

test('PUT /anh: PNG hợp lệ → mo-hinh/<sha png>.png và mh.anh; rác 422; >2MB 413; sai kiểu 415; rev cũ 409', async () => {
  const t = await setup();
  try {
    const a = await t.post(glbA, '?ten=A');
    const id = a.json.mh.id;
    const put = (q, body, headers = PNG_H) => t.call(`/api/mo-hinh/${id}/anh${q}`, { method: 'PUT', headers, body });
    assert.equal((await put('', PNG)).status, 400); // thiếu rev
    const ok = await put('?rev=1', PNG);
    assert.equal(ok.status, 200);
    const sha = createHash('sha256').update(PNG).digest('hex');
    assert.equal(ok.json.mh.anh, `${sha}.png`);
    assert.equal(ok.json.rev, 2);
    assert.deepEqual(await fs.readFile(path.join(t.dataRoot, 'mo-hinh', `${sha}.png`)), PNG);
    assert.equal((await t.call(`/files/mo-hinh/${sha}.png`)).status, 200);
    assert.equal((await put('?rev=2', Buffer.from('không phải png chút nào'))).status, 422);
    assert.equal((await put('?rev=2', Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]))).status, 413);
    assert.equal((await put('?rev=2', PNG, { 'Content-Type': 'image/jpeg' })).status, 415);
    assert.equal((await put('?rev=1', PNG)).status, 409);
    assert.equal((await t.lib()).mh[0].anh, `${sha}.png`);
    assert.equal((await t.call('/api/mo-hinh/mh-00000000/anh?rev=2', { method: 'PUT', headers: PNG_H, body: PNG })).status, 404);
  } finally { await t.close(); }
});

test('DELETE còn chỗ đặt (nhiều dự án) → 409 {soCho, duAn}, mọi thứ còn nguyên; ?ca-cho-dat=1 → 204', async () => {
  const t = await setup();
  try {
    const a = await t.post(glbA, '?ten=A');
    const b = await t.post(glbB, '?ten=B');
    const id = a.json.mh.id;
    await putCt(t, 'mau', [{ id: 'ct-1', moHinh: id }, { id: 'ct-2', moHinh: b.json.mh.id }, { id: 'ct-3', moHinh: id }], 3);
    await putCt(t, 'khac', [{ id: 'ct-9', moHinh: id }], 5);
    const del = q => t.call(`/api/mo-hinh/${id}${q}`, { method: 'DELETE' });
    const logs = ['mau', 'khac'].map(d => path.join(t.dataRoot, 'du-an', d, 'nhat-ky.jsonl'));
    const snapLogs = () => Promise.all(logs.map(f => fs.readFile(f).catch(e => (e.code === 'ENOENT' ? null : Promise.reject(e)))));
    const logsBefore = await snapLogs();

    const r = await del('?rev=2');
    assert.equal(r.status, 409);
    assert.equal(r.json.soCho, 3);
    assert.deepEqual([...r.json.duAn].sort((x, y) => x.id.localeCompare(y.id)), [{ id: 'khac', soCho: 1 }, { id: 'mau', soCho: 2 }]);
    assert.equal((await t.lib()).mh.length, 2);
    assert.equal((await t.rd('du-an/mau/cong-trinh.json')).ct.length, 3);
    assert.ok(await t.exists(`mo-hinh/${a.json.mh.file}`));
    assert.deepEqual(await snapLogs(), logsBefore); // 409 không ghi nhật ký

    // rev cũ + ?ca-cho-dat=1 → 409, chỗ đặt không bị xoá
    const stale = await del('?rev=1&ca-cho-dat=1');
    assert.equal(stale.status, 409);
    assert.equal(stale.json.revHienTai, 2);
    assert.equal((await t.rd('du-an/mau/cong-trinh.json')).ct.length, 3);
    assert.deepEqual(await snapLogs(), logsBefore);
    assert.equal((await t.call(`/api/mo-hinh/${id}`, { method: 'DELETE' })).status, 400); // thiếu rev

    const ok = await del('?rev=2&ca-cho-dat=1');
    assert.equal(ok.status, 204);
    const mau = await t.rd('du-an/mau/cong-trinh.json');
    assert.deepEqual(mau.ct.map(c => c.id), ['ct-2']);
    assert.equal(mau.rev, 4);
    const khac = await t.rd('du-an/khac/cong-trinh.json');
    assert.deepEqual(khac.ct, []);
    assert.equal(khac.rev, 6);
    const logLine = JSON.parse((await fs.readFile(path.join(t.dataRoot, 'du-an', 'mau', 'nhat-ky.jsonl'), 'utf8')).trim().split('\n').pop());
    assert.equal(logLine.lenh, 'ct.xoa-hang-loat');
    assert.deepEqual(logLine.du_lieu.ctIds, ['ct-1', 'ct-3']);
    assert.equal(logLine.truoc.length, 2);
    const l = await t.lib();
    assert.deepEqual(l.mh.map(m => m.id), [b.json.mh.id]);
    assert.equal(l.rev, 3);
    assert.ok(await t.exists(`mo-hinh/${a.json.mh.file}`)); // file bất biến, không xoá
    assert.equal((await del('?rev=3')).status, 404);
  } finally { await t.close(); }
});

test('DELETE không có chỗ đặt → 204; dự án chỉ cong-trinh.json của mô hình khác không bị đụng', async () => {
  const t = await setup();
  try {
    const a = await t.post(glbA, '?ten=A');
    await putCt(t, 'mau', [{ id: 'ct-1', moHinh: 'mh-khac' }], 3);
    const r = await t.call(`/api/mo-hinh/${a.json.mh.id}?rev=1`, { method: 'DELETE' });
    assert.equal(r.status, 204);
    assert.equal(r.body.length, 0);
    assert.deepEqual((await t.lib()).mh, []);
    assert.equal((await t.rd('du-an/mau/cong-trinh.json')).rev, 3);
  } finally { await t.close(); }
});

test('DELETE: cong-trinh.json hỏng ở dự án quét SAU dự án có chỗ đặt → 500 nêu tên tệp, KHÔNG đổi byte nào', async () => {
  const t = await setup();
  try {
    const a = await t.post(glbA, '?ten=A');
    const id = a.json.mh.id;
    // Thứ tự quét: khac < mau < zzz. 'khac' và 'mau' có chỗ đặt, 'zzz' (quét sau cùng) hỏng.
    await putCt(t, 'khac', [{ id: 'ct-9', moHinh: id }], 5);
    await putCt(t, 'mau', [{ id: 'ct-1', moHinh: id }, { id: 'ct-2', moHinh: id }], 3);
    await fs.cp(path.join(t.dataRoot, 'du-an', 'mau'), path.join(t.dataRoot, 'du-an', 'zzz'), { recursive: true });
    await fs.writeFile(path.join(t.dataRoot, 'du-an', 'zzz', 'cong-trinh.json'), '{rác');
    const watched = ['du-an/khac/cong-trinh.json', 'du-an/mau/cong-trinh.json', 'du-an/zzz/cong-trinh.json', 'mo-hinh/thu-vien.json',
      'du-an/khac/nhat-ky.jsonl', 'du-an/mau/nhat-ky.jsonl', 'du-an/zzz/nhat-ky.jsonl'];
    const snap = async () => Promise.all(watched.map(rel => fs.readFile(path.join(t.dataRoot, rel)).catch(e => (e.code === 'ENOENT' ? null : Promise.reject(e)))));
    const before = await snap();
    for (const q of ['?rev=1', '?rev=1&ca-cho-dat=1']) {
      const r = await t.call(`/api/mo-hinh/${id}${q}`, { method: 'DELETE' });
      assert.equal(r.status, 500, q);
      assert.ok(r.json.loi.includes('zzz') && r.json.loi.includes('cong-trinh.json'), r.json.loi);
      const after = await snap();
      watched.forEach((rel, i) => assert.deepEqual(after[i], before[i], `${q}: ${rel} bị đổi`));
    }
    assert.equal((await t.lib()).rev, 1);
    assert.equal((await t.lib()).mh.length, 1);
  } finally { await t.close(); }
});

test('store.listPlacementsUsing: gom theo dự án, bỏ qua dự án thiếu cong-trinh.json', async () => {
  const t = await setup();
  try {
    await putCt(t, 'mau', [{ id: 'a', moHinh: 'mh-1' }, { id: 'b', moHinh: 'mh-2' }, { id: 'c', moHinh: 'mh-1' }]);
    const s = createStore(t.dataRoot);
    assert.deepEqual(await s.listPlacementsUsing('mh-1'), [{ duAn: 'mau', soCho: 2, ctIds: ['a', 'c'] }]);
    assert.deepEqual(await s.listPlacementsUsing('mh-3'), []);
    await fs.writeFile(path.join(t.dataRoot, 'du-an', 'khac', 'cong-trinh.json'), JSON.stringify({ rev: 1, ct: 'x' }));
    await assert.rejects(s.listPlacementsUsing('mh-1'), { code: 'CORRUPT' });
  } finally { await t.close(); }
});

test('405: /api/mo-hinh chỉ GET/POST; /api/mo-hinh/:id chỉ PATCH/DELETE; /file,/anh chỉ PUT', async () => {
  const t = await setup();
  try {
    const a = await t.call('/api/mo-hinh', { method: 'PUT' });
    assert.equal(a.status, 405);
    assert.equal(a.headers.allow, 'GET, HEAD, POST');
    const b = await t.call('/api/mo-hinh/mh-1', { method: 'GET' });
    assert.equal(b.status, 405);
    assert.equal(b.headers.allow, 'PATCH, DELETE');
    assert.equal((await t.call('/api/mo-hinh/mh-1/file', { method: 'POST' })).headers.allow, 'PUT');
    assert.equal((await t.call('/api/mo-hinh/mh-1/anh', { method: 'GET' })).headers.allow, 'PUT');
    assert.equal((await t.call('/api/mo-hinh/mh-1/khac', { method: 'PUT' })).status, 404);
    assert.equal((await t.call('/api/du-an')).status, 200);
  } finally { await t.close(); }
});

// ---- seed-models ----

async function seedDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-seed-src-'));
  const docS = makeTiny([10, 4, 20]);
  docS.getRoot().listNodes()[0].setExtras({ lot_size_m: '100 x 150' });
  await fs.writeFile(path.join(dir, 'factory_template_S.glb'), await toGlb(docS));
  await fs.writeFile(path.join(dir, 'football_pitch_7aside.glb'), glbB);
  await fs.writeFile(path.join(dir, 'substation_110kv.glb'), glbC);
  await fs.writeFile(path.join(dir, 'kcn_song_khoai_full.glb'), glbA); // không thuộc danh sách → không nạp
  return dir;
}
/** Cổng vừa được hệ điều hành cấp rồi đóng ngay: không có máy chủ nào ở đó (lệnh seed dò cổng này, không đụng 8080 thật). */
const closedPort = async () => {
  const s = http.createServer();
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise(r => s.close(r));
  return port;
};
const runSeed = async (dir, data, extra = [], port) => execFileP(process.execPath, [SEED, '--thu-muc', dir, ...extra],
  { env: { ...process.env, SABAN_DATA: data, PORT: String(port ?? await closedPort()) } });

test('seed-models: thư mục 3 mẫu → 3 Asset (tên Việt, loại cong-trinh), chạy lại vẫn 3; bỏ file ngoài danh sách', async () => {
  const src = await seedDir();
  const data = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-seed-data-'));
  try {
    const r1 = await runSeed(src, data);
    assert.match(r1.stdout, /Xưởng mẫu S \(100×150 m\)/);
    assert.match(r1.stderr, /thiếu/i); // cảnh báo 10 file không có
    const lib = JSON.parse(await fs.readFile(path.join(data, 'mo-hinh', 'thu-vien.json'), 'utf8'));
    assert.equal(lib.mh.length, 3);
    assert.deepEqual(lib.mh.map(m => m.ten).sort(), ['Sân bóng đá 7 người', 'Trạm biến áp 110 kV số 1', 'Xưởng mẫu S (100×150 m)']);
    assert.ok(lib.mh.every(m => m.loai === 'cong-trinh'));
    for (const m of lib.mh) assert.ok((await fs.stat(path.join(data, 'mo-hinh', m.file))).isFile());
    const rev1 = lib.rev;

    await runSeed(src, data);
    const lib2 = JSON.parse(await fs.readFile(path.join(data, 'mo-hinh', 'thu-vien.json'), 'utf8'));
    assert.equal(lib2.mh.length, 3);
    assert.equal(lib2.rev, rev1);
    assert.deepEqual(lib2.mh.map(m => m.id), lib.mh.map(m => m.id));
  } finally {
    await fs.rm(src, { recursive: true, force: true });
    await fs.rm(data, { recursive: true, force: true });
  }
});

test('seed-models --ghi-de: làm mới tên hiển thị của mô hình đã có (không nhân đôi)', async () => {
  const src = await seedDir();
  const data = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-seed-data-'));
  try {
    await runSeed(src, data);
    const f = path.join(data, 'mo-hinh', 'thu-vien.json');
    const lib = JSON.parse(await fs.readFile(f, 'utf8'));
    lib.mh[0].ten = 'Tên bị sửa tay';
    await fs.writeFile(f, JSON.stringify(lib));
    await runSeed(src, data);
    assert.equal(JSON.parse(await fs.readFile(f, 'utf8')).mh[0].ten, 'Tên bị sửa tay'); // không có --ghi-de: giữ
    await runSeed(src, data, ['--ghi-de']);
    const after = JSON.parse(await fs.readFile(f, 'utf8'));
    assert.equal(after.mh.length, 3);
    assert.notEqual(after.mh[0].ten, 'Tên bị sửa tay');
  } finally {
    await fs.rm(src, { recursive: true, force: true });
    await fs.rm(data, { recursive: true, force: true });
  }
});

test('seed-models: GLB không có extras.lot_size_m → tên xưởng mẫu không có hậu tố cỡ', async () => {
  const src = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-seed-src-'));
  const data = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-seed-data-'));
  try {
    await fs.writeFile(path.join(src, 'factory_template_M.glb'), glbA);
    const r = await runSeed(src, data);
    assert.match(r.stdout, /^Xưởng mẫu M\s{2,}/m);
    assert.doesNotMatch(r.stdout, /×/);
    const lib = JSON.parse(await fs.readFile(path.join(data, 'mo-hinh', 'thu-vien.json'), 'utf8'));
    assert.equal(lib.mh[0].ten, 'Xưởng mẫu M');
  } finally {
    await fs.rm(src, { recursive: true, force: true });
    await fs.rm(data, { recursive: true, force: true });
  }
});

test('seed-models: máy chủ đang chạy ở PORT → thoát 2, không ghi; --ca-khi-may-chu-chay → vẫn nạp (cảnh báo)', async () => {
  const src = await seedDir();
  const data = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-seed-data-'));
  const srvData = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-seed-srv-'));
  const server = createServer({ dataRoot: srvData, distRoot: srvData, log: () => {} });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const e = await runSeed(src, data, [], port).then(() => null, err => err);
    assert.equal(e?.code, 2);
    assert.match(e.stderr, /Máy chủ sa bàn đang chạy: dừng nó rồi nạp lại \(tránh ghi đè thư viện\)/);
    await assert.rejects(fs.stat(path.join(data, 'mo-hinh')));
    const ok = await runSeed(src, data, ['--ca-khi-may-chu-chay'], port);
    assert.match(ok.stderr, /vẫn nạp vì có --ca-khi-may-chu-chay/);
    assert.equal(JSON.parse(await fs.readFile(path.join(data, 'mo-hinh', 'thu-vien.json'), 'utf8')).mh.length, 3);
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    for (const d of [src, data, srvData]) await fs.rm(d, { recursive: true, force: true });
  }
});

test('seed-models chanKhiMayChuChay / mayChuDangChay: fetch giả — trả lời → 2, lỗi/hết giờ → null, không ném', async () => {
  const { chanKhiMayChuChay, mayChuDangChay, urlDo } = await import('../scripts/saban/seed-models.mjs');
  const warns = [];
  const up = async () => ({ status: 200, body: null });
  const down = async () => { throw new TypeError('fetch failed'); };
  const hang = (url, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(signal.reason)));
  assert.equal(await chanKhiMayChuChay({ env: {}, fetchImpl: up, warn: m => warns.push(m) }), 2);
  assert.match(warns.at(-1), /Máy chủ sa bàn đang chạy/);
  assert.equal(await chanKhiMayChuChay({ env: {}, fetchImpl: down, warn: m => warns.push(m) }), null);
  assert.equal(await chanKhiMayChuChay({ env: {}, caKhiMayChuChay: true, fetchImpl: up, warn: m => warns.push(m) }), null);
  const t0 = Date.now();
  assert.equal(await mayChuDangChay({ url: 'http://127.0.0.1:1/', timeoutMs: 50, fetchImpl: hang }), false);
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(urlDo({}), 'http://127.0.0.1:8080/api/du-an');
  assert.equal(urlDo({ PORT: '9000' }), 'http://127.0.0.1:9000/api/du-an');
});

test('seed-models mã thoát: thư mục rỗng → 1; một tệp tốt + thiếu còn lại → 0; có tệp hỏng → 1 (tệp tốt vẫn được nạp)', async () => {
  const src = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-seed-src-'));
  const data = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-seed-data-'));
  try {
    const rong = await runSeed(src, data).then(() => null, err => err);
    assert.equal(rong?.code, 1); // rỗng
    await fs.writeFile(path.join(src, 'substation_110kv.glb'), glbC);
    const ok = await runSeed(src, data); // thiếu 12 tệp nhưng nạp được 1 → 0
    assert.match(ok.stderr, /thiếu/i);
    assert.match(ok.stdout, /12 thiếu tệp/);
    await fs.writeFile(path.join(src, 'water_supply_plant.glb'), Buffer.from('không phải glb'));
    const e = await runSeed(src, data).then(() => null, err => err);
    assert.equal(e?.code, 1);
    assert.match(e.stderr, /lỗi: water_supply_plant\.glb/);
    assert.match(e.stdout, /1 LỖI nhập/);
    const lib = JSON.parse(await fs.readFile(path.join(data, 'mo-hinh', 'thu-vien.json'), 'utf8'));
    assert.equal(lib.mh.length, 1);
  } finally {
    await fs.rm(src, { recursive: true, force: true });
    await fs.rm(data, { recursive: true, force: true });
  }
});
