import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../server/index.mjs';

const FIXTURE = fileURLToPath(new URL('./fixtures/saban', import.meta.url));
const MH = 'mh-aaaaaaaa';
const CT_RE = /^ct-[0-9a-f]{8}$/;
const CT_FILE = 'du-an/mau/cong-trinh.json';

async function setup({ thuVien = true } = {}) {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-srvct-data-'));
  await fs.cp(FIXTURE, dataRoot, { recursive: true });
  await fs.cp(path.join(dataRoot, 'du-an', 'mau'), path.join(dataRoot, 'du-an', 'khac'), { recursive: true });
  if (thuVien) {
    await fs.mkdir(path.join(dataRoot, 'mo-hinh'), { recursive: true });
    await fs.writeFile(path.join(dataRoot, 'mo-hinh', 'thu-vien.json'), JSON.stringify({
      rev: 4, mh: [{ id: MH, ten: 'Nhà mẫu', loai: 'cong-trinh', file: 'x.glb', anh: null, heSo: 1 }],
    }));
  }
  const distRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-srvct-dist-'));
  const logs = [];
  const server = createServer({ dataRoot, distRoot, log: m => logs.push(m) });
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
  const J = { 'Content-Type': 'application/json' };
  const send = (method, p, obj) => call(p, { method, headers: J, body: JSON.stringify(obj) });
  const post = (obj, duAn = 'mau') => send('POST', `/api/du-an/${duAn}/cong-trinh`, obj);
  const patch = (ct, obj, duAn = 'mau') => send('PATCH', `/api/du-an/${duAn}/cong-trinh/${ct}`, obj);
  const del = (ct, rev, duAn = 'mau') => call(`/api/du-an/${duAn}/cong-trinh/${ct}${rev === undefined ? '' : `?rev=${rev}`}`, { method: 'DELETE' });
  const loat = (obj, duAn = 'mau') => send('POST', `/api/du-an/${duAn}/cong-trinh/lo-loat`, obj);
  const rd = async (rel = CT_FILE) => JSON.parse(await fs.readFile(path.join(dataRoot, rel), 'utf8'));
  const raw = async (rel = CT_FILE) => { try { return await fs.readFile(path.join(dataRoot, rel), 'utf8'); } catch { return null; } };
  const logLines = async (duAn = 'mau') => {
    try {
      return (await fs.readFile(path.join(dataRoot, 'du-an', duAn, 'nhat-ky.jsonl'), 'utf8')).split('\n').filter(Boolean).map(l => JSON.parse(l));
    } catch { return []; }
  };
  const seed = (ct, rev = 1, duAn = 'mau') => fs.writeFile(path.join(dataRoot, 'du-an', duAn, 'cong-trinh.json'), JSON.stringify({ rev, ct }));
  const close = async () => {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await fs.rm(dataRoot, { recursive: true, force: true });
    await fs.rm(distRoot, { recursive: true, force: true });
  };
  return { dataRoot, call, post, patch, del, loat, send, rd, raw, logLines, seed, logs, close };
}

const good = (extra = {}) => ({ moHinh: MH, lon: 106.8095, lat: 20.9745, rev: 0, ...extra });

test('POST đặt hợp lệ → 201 {ct, rev}; tệp có một mục; nhật ký một dòng ct.them', async () => {
  const t = await setup();
  try {
    const r = await t.post(good({ ten: 'Nhà A', z: 2, xoay: 30, tiLe: 1.5, lo: ['lo-0001'], thuocTinh: { tang: 3 } }));
    assert.equal(r.status, 201);
    assert.equal(r.json.rev, 1);
    const ct = r.json.ct;
    assert.match(ct.id, CT_RE);
    assert.equal(ct.moHinh, MH);
    assert.equal(ct.ten, 'Nhà A');
    assert.equal(ct.trangThai, 'da-dat');
    assert.deepEqual([ct.lon, ct.lat, ct.z, ct.xoay, ct.tiLe], [106.8095, 20.9745, 2, 30, 1.5]);
    assert.deepEqual(ct.lo, ['lo-0001']);
    assert.deepEqual(ct.thuocTinh, { tang: 3 });
    assert.ok(!Number.isNaN(Date.parse(ct.ngayTao)));
    assert.equal(ct.ngaySua, ct.ngayTao);
    assert.equal(ct.rev, undefined);
    const f = await t.rd();
    assert.equal(f.rev, 1);
    assert.deepEqual(f.ct, [ct]);
    const lines = await t.logLines();
    assert.equal(lines.length, 1);
    assert.equal(lines[0].lenh, 'ct.them');
    assert.equal(lines[0].du_lieu.id, ct.id);
    assert.equal(lines[0].du_lieu.lon, undefined); // tóm tắt, không phải cả tài liệu
  } finally { await t.close(); }
});

test('POST mặc định: ten = tên mô hình, z 0, xoay 0, tiLe 1, lo [], thuocTinh {}; khoá lạ bị bỏ; trangThai cho-dat được', async () => {
  const t = await setup();
  try {
    const r = await t.post(good({ id: 'ct-deadbeef', ngayTao: 'x', la: 1, trangThai: 'cho-dat' }));
    assert.equal(r.status, 201);
    const ct = r.json.ct;
    assert.equal(ct.ten, 'Nhà mẫu');
    assert.deepEqual([ct.z, ct.xoay, ct.tiLe, ct.lo, ct.thuocTinh, ct.trangThai], [0, 0, 1, [], {}, 'cho-dat']);
    assert.notEqual(ct.id, 'ct-deadbeef');
    assert.equal(ct.la, undefined);
    assert.notEqual(ct.ngayTao, 'x');
  } finally { await t.close(); }
});

test('POST moHinh không tồn tại → 404, không tạo tệp; thiếu thư viện cũng 404', async () => {
  const t = await setup();
  try {
    const r = await t.post(good({ moHinh: 'mh-khong-co' }));
    assert.equal(r.status, 404);
    assert.equal(typeof r.json.loi, 'string');
    assert.equal(await t.raw(), null);
    assert.equal((await t.logLines()).length, 0);
  } finally { await t.close(); }
  const t2 = await setup({ thuVien: false });
  try {
    assert.equal((await t2.post(good())).status, 404);
  } finally { await t2.close(); }
});

test('POST giá trị sai → 400, tệp không đổi', async () => {
  const t = await setup();
  try {
    await t.seed([], 3);
    const before = await t.raw();
    const cases = [{ lon: 'abc' }, { lon: '106.8' }, { lat: 91 }, { lon: 181 }, { tiLe: 0 }, { tiLe: 101 }, { z: 'x' }, { xoay: null },
      { thuocTinh: { a: {} } }, { thuocTinh: [] }, { lo: 'lo-0001' }, { trangThai: 'x' }, { ten: 'a'.repeat(121) }, { lon: undefined }];
    for (const c of cases) {
      const r = await t.post(good({ rev: 3, ...c }));
      assert.equal(r.status, 400, JSON.stringify(c));
      assert.equal(typeof r.json.loi, 'string');
    }
    assert.equal(await t.raw(), before);
    assert.equal((await t.logLines()).length, 0);
  } finally { await t.close(); }
});

test('POST thiếu/sai rev → 400; thân không phải JSON → 400/415', async () => {
  const t = await setup();
  try {
    const { rev: _r, ...noRev } = good();
    assert.equal((await t.post(noRev)).status, 400);
    for (const rev of ['0', -1, 1.5, null, true]) assert.equal((await t.post(good({ rev }))).status, 400, String(rev));
    assert.equal((await t.send('POST', '/api/du-an/mau/cong-trinh', [1])).status, 400);
    assert.equal((await t.call('/api/du-an/mau/cong-trinh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{rác' })).status, 400);
    assert.equal((await t.call('/api/du-an/mau/cong-trinh', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status, 415);
    assert.equal(await t.raw(), null);
  } finally { await t.close(); }
});

test('POST xoay chuẩn hoá: -90 → 270, 360 → 0, 725 → 5', async () => {
  const t = await setup();
  try {
    let rev = 0;
    for (const [in_, out] of [[-90, 270], [360, 0], [725, 5]]) {
      const r = await t.post(good({ xoay: in_, rev }));
      assert.equal(r.status, 201);
      assert.equal(r.json.ct.xoay, out);
      rev = r.json.rev;
    }
  } finally { await t.close(); }
});

test('POST/PATCH xoay 37.123457 lưu đúng từng bit (không nhiễu do chuẩn hoá)', async () => {
  const t = await setup();
  try {
    const r = await t.post(good({ xoay: 37.123457, rev: 0 }));
    assert.equal(r.status, 201);
    assert.equal(r.json.ct.xoay, 37.123457);
    const p = await t.patch(r.json.ct.id, { xoay: 12.345679, rev: r.json.rev });
    assert.equal(p.status, 200);
    assert.equal(p.json.ct.xoay, 12.345679);
    const p2 = await t.patch(r.json.ct.id, { xoay: 37.123457, rev: p.json.rev });
    assert.equal(p2.json.ct.xoay, 37.123457);
  } finally { await t.close(); }
});

test('POST lo chứa id lạ → bỏ im lặng, giữ id có thật, bỏ trùng', async () => {
  const t = await setup();
  try {
    const r = await t.post(good({ lo: ['lo-0002', 'lo-la', 'lo-0002', 'lo-0003'] }));
    assert.equal(r.status, 201);
    assert.deepEqual(r.json.ct.lo, ['lo-0002', 'lo-0003']);
    assert.deepEqual((await t.rd()).ct[0].lo, ['lo-0002', 'lo-0003']);
  } finally { await t.close(); }
});

test('POST rev cũ → 409 {loi, revHienTai}, dữ liệu và nhật ký không đổi', async () => {
  const t = await setup();
  try {
    assert.equal((await t.post(good())).status, 201); // rev 1
    const before = await t.raw();
    const r = await t.post(good({ rev: 0 }));
    assert.equal(r.status, 409);
    assert.equal(r.json.revHienTai, 1);
    assert.equal(typeof r.json.loi, 'string');
    const r2 = await t.post(good({ rev: 7 }));
    assert.equal(r2.status, 409);
    assert.equal(r2.json.revHienTai, 1);
    assert.equal(await t.raw(), before);
    assert.equal((await t.logLines()).length, 1);
  } finally { await t.close(); }
});

test('hai POST song song cùng rev → đúng một 201 và một 409', async () => {
  const t = await setup();
  try {
    const rs = await Promise.all([t.post(good({ ten: 'A' })), t.post(good({ ten: 'B' }))]);
    const st = rs.map(r => r.status).sort();
    assert.deepEqual(st, [201, 409]);
    const f = await t.rd();
    assert.equal(f.ct.length, 1);
    assert.equal(f.rev, 1);
    assert.equal((await t.logLines()).length, 1);
  } finally { await t.close(); }
});

test('PATCH đổi vị trí giữ nguyên id/moHinh/ngayTao, cập nhật ngaySua + rev; ghi nhật ký ct.sua', async () => {
  const t = await setup();
  try {
    const c = (await t.post(good())).json.ct;
    await new Promise(r => setTimeout(r, 5));
    const r = await t.patch(c.id, { lon: 106.81, lat: 20.975, xoay: -90, trangThai: 'cho-dat', ten: ' Mới ', rev: 1 });
    assert.equal(r.status, 200);
    assert.equal(r.json.rev, 2);
    const p = r.json.ct;
    assert.equal(p.id, c.id);
    assert.equal(p.moHinh, MH);
    assert.equal(p.ngayTao, c.ngayTao);
    assert.ok(p.ngaySua > c.ngaySua);
    assert.deepEqual([p.lon, p.lat, p.xoay, p.trangThai, p.ten], [106.81, 20.975, 270, 'cho-dat', 'Mới']);
    assert.deepEqual((await t.rd()).ct, [p]);
    const lines = await t.logLines();
    assert.equal(lines.at(-1).lenh, 'ct.sua');
    assert.equal(lines.at(-1).du_lieu.id, c.id);
    assert.deepEqual(lines.at(-1).du_lieu.khoa.sort(), ['lat', 'lon', 'ten', 'trangThai', 'xoay']);
    // giá trị CŨ của đúng các khoá đổi
    assert.deepEqual(lines.at(-1).du_lieu.truoc, { ten: c.ten, lon: c.lon, lat: c.lat, xoay: c.xoay, trangThai: c.trangThai });
  } finally { await t.close(); }
});

test('nhật ký ct.sua: thuocTinh cũ > 1 KB bị cắt; lo cũ là mảng (bản sao)', async () => {
  const t = await setup();
  try {
    const big = { a: 'x'.repeat(3000) };
    const c = (await t.post(good({ thuocTinh: big }))).json.ct;
    assert.equal((await t.patch(c.id, { thuocTinh: { b: 1 }, lo: [], rev: 1 })).status, 200);
    const d = (await t.logLines()).at(-1).du_lieu;
    assert.ok(Buffer.byteLength(JSON.stringify(d.truoc.thuocTinh)) < 1200, JSON.stringify(d.truoc.thuocTinh).length);
    assert.equal(typeof d.truoc.thuocTinh.cat, 'string');
    assert.deepEqual(d.truoc.lo, c.lo);
  } finally { await t.close(); }
});

test('z ngoài ±10000 → 400 (POST, PATCH, lô loạt); biên ±10000 nhận', async () => {
  const t = await setup();
  try {
    assert.equal((await t.post(good({ z: 10001 }))).status, 400);
    assert.equal((await t.post(good({ z: -1e9 }))).status, 400);
    const c = (await t.post(good({ z: -10000 }))).json.ct;
    assert.equal(c.z, -10000);
    assert.equal((await t.patch(c.id, { z: 1e6, rev: 1 })).status, 400);
    assert.equal((await t.patch(c.id, { z: 10000, rev: 1 })).json.ct.z, 10000);
  } finally { await t.close(); }
});

test('PATCH trường lạ (id, moHinh, ngayTao) bị bỏ qua', async () => {
  const t = await setup();
  try {
    const c = (await t.post(good())).json.ct;
    const r = await t.patch(c.id, { id: 'ct-00000000', moHinh: 'mh-khac', ngayTao: '2000-01-01T00:00:00.000Z', la: 1, z: 9, rev: 1 });
    assert.equal(r.status, 200);
    assert.equal(r.json.ct.id, c.id);
    assert.equal(r.json.ct.moHinh, MH);
    assert.equal(r.json.ct.ngayTao, c.ngayTao);
    assert.equal(r.json.ct.la, undefined);
    assert.equal(r.json.ct.z, 9);
  } finally { await t.close(); }
});

test('PATCH: giá trị sai → 400; không tồn tại → 404; rev cũ → 409; thiếu rev → 400; tệp không đổi', async () => {
  const t = await setup();
  try {
    const c = (await t.post(good())).json.ct;
    const before = await t.raw();
    assert.equal((await t.patch(c.id, { lon: 'x', rev: 1 })).status, 400);
    assert.equal((await t.patch(c.id, { tiLe: 0, rev: 1 })).status, 400);
    assert.equal((await t.patch(c.id, { lon: 107 })).status, 400);
    assert.equal((await t.patch('ct-00000000', { lon: 107, rev: 1 })).status, 404);
    const r = await t.patch(c.id, { lon: 107, rev: 0 });
    assert.equal(r.status, 409);
    assert.equal(r.json.revHienTai, 1);
    assert.equal(await t.raw(), before);
    assert.equal((await t.patch(c.id, { lon: 107, rev: 1 }, 'khong-co')).status, 404);
  } finally { await t.close(); }
});

test('PATCH /cong-trinh/lo-loat không bị coi là id chỗ đặt (405, không 200)', async () => {
  const t = await setup();
  try {
    await t.post(good());
    const r = await t.patch('lo-loat', { lon: 107, rev: 1 });
    assert.equal(r.status, 405);
    assert.equal((await t.del('lo-loat', 1)).status, 405);
  } finally { await t.close(); }
});

test('DELETE → 204; lần hai → 404; thiếu rev → 400; rev cũ → 409; ghi nhật ký ct.xoa', async () => {
  const t = await setup();
  try {
    const a = (await t.post(good())).json.ct;
    const b = (await t.post(good({ rev: 1 }))).json.ct;
    assert.equal((await t.del(a.id)).status, 400);
    const st = await t.del(a.id, 1);
    assert.equal(st.status, 409);
    assert.equal(st.json.revHienTai, 2);
    const r = await t.del(a.id, 2);
    assert.equal(r.status, 204);
    assert.equal(r.body.length, 0);
    assert.deepEqual((await t.rd()).ct.map(x => x.id), [b.id]);
    assert.equal((await t.rd()).rev, 3);
    assert.equal((await t.del(a.id, 3)).status, 404);
    assert.equal((await t.rd()).rev, 3);
    const l = (await t.logLines()).at(-1);
    assert.equal(l.lenh, 'ct.xoa');
    assert.equal(l.du_lieu.id, a.id);
    // tóm tắt chỗ đặt bị xoá (đủ để dựng lại), không cả tài liệu
    assert.deepEqual(l.du_lieu, { id: a.id, moHinh: a.moHinh, lon: a.lon, lat: a.lat, xoay: a.xoay, tiLe: a.tiLe, thuocTinh: a.thuocTinh });
    assert.equal((await t.del(a.id, 'x')).status, 400);
  } finally { await t.close(); }
});

test('dự án không có → 404; id dự án sai → 400; không tạo thư mục', async () => {
  const t = await setup();
  try {
    assert.equal((await t.post(good(), 'khong-co')).status, 404);
    assert.equal((await t.patch('ct-00000000', { rev: 0 }, 'khong-co')).status, 404);
    assert.equal((await t.del('ct-00000000', 0, 'khong-co')).status, 404);
    assert.equal((await t.loat({ viec: [{ op: 'xoa', id: 'a' }], rev: 0 }, 'khong-co')).status, 404);
    assert.equal((await t.post(good(), 'Sai_Id')).status, 400);
    await assert.rejects(fs.stat(path.join(t.dataRoot, 'du-an', 'khong-co')));
  } finally { await t.close(); }
});

test('lo-loat: thành công cả them/sua/xoa → 200 {ket, rev}, một lần ghi, một dòng nhật ký ct.loat', async () => {
  const t = await setup();
  try {
    const a = (await t.post(good({ ten: 'A' }))).json.ct;
    const b = (await t.post(good({ ten: 'B', rev: 1 }))).json.ct;
    const r = await t.loat({
      rev: 2,
      viec: [
        { op: 'them', moHinh: MH, lon: 106.81, lat: 20.97, ten: 'C', lo: ['lo-0001', 'ma'] },
        { op: 'sua', id: a.id, lon: 106.9, xoay: -90 },
        { op: 'xoa', id: b.id },
      ],
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.rev, 3);
    assert.equal(r.json.ket.length, 3);
    assert.equal(r.json.ket[0].op, 'them');
    assert.match(r.json.ket[0].ct.id, CT_RE);
    assert.deepEqual(r.json.ket[0].ct.lo, ['lo-0001']);
    assert.equal(r.json.ket[1].ct.lon, 106.9);
    assert.equal(r.json.ket[1].ct.xoay, 270);
    assert.equal(r.json.ket[2].id, b.id);
    const f = await t.rd();
    assert.equal(f.rev, 3);
    assert.deepEqual(f.ct.map(x => x.ten), ['A', 'C']);
    const lines = await t.logLines();
    assert.equal(lines.length, 3);
    assert.equal(lines.at(-1).lenh, 'ct.loat');
    assert.equal(lines.at(-1).du_lieu.them.length, 1);
    assert.deepEqual(lines.at(-1).du_lieu.xoa, [b.id]);
    assert.deepEqual(lines.at(-1).du_lieu.daXoa, [{ id: b.id, moHinh: b.moHinh, lon: b.lon, lat: b.lat, xoay: b.xoay, tiLe: b.tiLe, thuocTinh: b.thuocTinh }]);
    assert.deepEqual(lines.at(-1).du_lieu.sua, [{ id: a.id, khoa: ['lon', 'xoay'], truoc: { lon: a.lon, xoay: a.xoay } }]);
    // z ngoài ±10000 trong lô loạt → 422
    assert.equal((await t.loat({ rev: 3, viec: [{ op: 'sua', id: a.id, z: 20000 }] })).status, 422);
  } finally { await t.close(); }
});

test('lo-loat: một việc hỏng → 422 {loi, viec} và KHÔNG việc nào áp (đọc lại tệp)', async () => {
  const t = await setup();
  try {
    const a = (await t.post(good())).json.ct;
    const before = await t.raw();
    const logBefore = (await t.logLines()).length;
    const bads = [
      [{ op: 'them', moHinh: 'mh-la', lon: 1, lat: 1 }, 2],
      [{ op: 'them', moHinh: MH, lon: 'x', lat: 1 }, 2],
      [{ op: 'sua', id: 'ct-00000000', lon: 1 }, 2],
      [{ op: 'sua', id: a.id, lon: 999 }, 2],
      [{ op: 'xoa', id: 'ct-00000000' }, 2],
      [{ op: 'doi', id: a.id }, 2],
      [null, 2],
      [{ op: 'xoa' }, 2],
    ];
    for (const [bad, idx] of bads) {
      const r = await t.loat({
        rev: 1,
        viec: [{ op: 'them', moHinh: MH, lon: 106.8, lat: 20.9 }, { op: 'xoa', id: a.id }, bad],
      });
      assert.equal(r.status, 422, JSON.stringify(bad));
      assert.equal(r.json.viec, idx, JSON.stringify(bad));
      assert.equal(typeof r.json.loi, 'string');
      assert.equal(await t.raw(), before);
    }
    assert.equal((await t.logLines()).length, logBefore);
  } finally { await t.close(); }
});

test('lo-loat: kiểm theo tài liệu đang tiến triển (xoá rồi sửa cùng id → 422 ở việc 1; sửa rồi xoá → ok)', async () => {
  const t = await setup();
  try {
    const a = (await t.post(good())).json.ct;
    const r1 = await t.loat({ rev: 1, viec: [{ op: 'xoa', id: a.id }, { op: 'sua', id: a.id, lon: 1 }] });
    assert.equal(r1.status, 422);
    assert.equal(r1.json.viec, 1);
    const r1b = await t.loat({ rev: 1, viec: [{ op: 'xoa', id: a.id }, { op: 'xoa', id: a.id }] });
    assert.equal(r1b.status, 422);
    assert.equal(r1b.json.viec, 1);
    assert.equal((await t.rd()).ct.length, 1);
    const r2 = await t.loat({ rev: 1, viec: [{ op: 'sua', id: a.id, lon: 1 }, { op: 'xoa', id: a.id }] });
    assert.equal(r2.status, 200);
    assert.deepEqual((await t.rd()).ct, []);
  } finally { await t.close(); }
});

test('lo-loat: thiếu/sai rev, viec không phải mảng/rỗng, >500 việc, rev cũ, không áp gì', async () => {
  const t = await setup();
  try {
    await t.post(good());
    const before = await t.raw();
    assert.equal((await t.loat({ viec: [{ op: 'xoa', id: 'x' }] })).status, 400);
    assert.equal((await t.loat({ rev: 1 })).status, 400);
    assert.equal((await t.loat({ rev: 1, viec: 'x' })).status, 400);
    assert.equal((await t.loat({ rev: 1, viec: [] })).status, 400);
    const nhieu = Array.from({ length: 501 }, () => ({ op: 'them', moHinh: MH, lon: 1, lat: 1 }));
    assert.equal((await t.loat({ rev: 1, viec: nhieu })).status, 422);
    const r = await t.loat({ rev: 0, viec: [{ op: 'them', moHinh: MH, lon: 1, lat: 1 }] });
    assert.equal(r.status, 409);
    assert.equal(r.json.revHienTai, 1);
    assert.equal(await t.raw(), before);
    const ok500 = Array.from({ length: 500 }, () => ({ op: 'them', moHinh: MH, lon: 1, lat: 1 }));
    assert.equal((await t.loat({ rev: 1, viec: ok500 })).status, 200);
  } finally { await t.close(); }
});

test('lo-loat trên dự án chưa có cong-trinh.json: rev 0 tạo tệp rev 1', async () => {
  const t = await setup();
  try {
    const r = await t.loat({ rev: 0, viec: [{ op: 'them', moHinh: MH, lon: 1, lat: 1 }] });
    assert.equal(r.status, 200);
    assert.equal(r.json.rev, 1);
    assert.equal((await t.rd()).ct.length, 1);
  } finally { await t.close(); }
});

test('GET /canh trả congTrinh + revCongTrinh + revThuVien (thiếu tệp → 0)', async () => {
  const t = await setup({ thuVien: false });
  try {
    const c0 = (await t.call('/api/du-an/mau/canh')).json;
    assert.deepEqual(c0.congTrinh, []);
    assert.equal(c0.revCongTrinh, 0);
    assert.equal(c0.revThuVien, 0);
  } finally { await t.close(); }
  const t2 = await setup();
  try {
    await t2.post(good());
    const c = (await t2.call('/api/du-an/mau/canh')).json;
    assert.equal(c.congTrinh.length, 1);
    assert.equal(c.revCongTrinh, 1);
    assert.equal(c.revThuVien, 4);
    assert.equal(c.thuVien.length, 1);
    assert.equal((await t2.call('/api/du-an/khac/canh')).json.revCongTrinh, 0); // dự án khác độc lập
  } finally { await t2.close(); }
});

test('mỗi dự án một tệp riêng: đặt ở mau không lọt sang khac', async () => {
  const t = await setup();
  try {
    await t.post(good());
    assert.equal((await t.post(good(), 'khac')).status, 201);
    assert.equal((await t.rd('du-an/khac/cong-trinh.json')).ct.length, 1);
    assert.equal((await t.rd()).ct.length, 1);
  } finally { await t.close(); }
});

test('chỗ đặt thứ 20001 → 422 {loi}, tệp không đổi', async () => {
  const t = await setup();
  try {
    const ct = Array.from({ length: 20000 }, (_, i) => ({ id: `ct-${i.toString(16).padStart(8, '0')}`, moHinh: MH }));
    await t.seed(ct, 5);
    const before = await t.raw();
    const r = await t.post(good({ rev: 5 }));
    assert.equal(r.status, 422);
    assert.equal(typeof r.json.loi, 'string');
    const r2 = await t.loat({ rev: 5, viec: [{ op: 'them', moHinh: MH, lon: 1, lat: 1 }] });
    assert.equal(r2.status, 422);
    assert.equal(r2.json.viec, 0);
    assert.equal(await t.raw(), before);
    // xoá bớt trong cùng lô rồi thêm thì được (đếm theo tài liệu tiến triển)
    const r3 = await t.loat({ rev: 5, viec: [{ op: 'xoa', id: ct[0].id }, { op: 'them', moHinh: MH, lon: 1, lat: 1 }] });
    assert.equal(r3.status, 200);
  } finally { await t.close(); }
});

test('ghi nhật ký lỗi KHÔNG làm hỏng yêu cầu (best effort, có ghi log máy chủ)', async () => {
  const t = await setup();
  try {
    await fs.mkdir(path.join(t.dataRoot, 'du-an', 'mau', 'nhat-ky.jsonl')); // appendFile sẽ lỗi EISDIR
    const r = await t.post(good());
    assert.equal(r.status, 201);
    assert.equal((await t.rd()).ct.length, 1);
    assert.ok(t.logs.some(m => /nhật ký|nhat-ky|ct\.them/.test(m)), JSON.stringify(t.logs));
  } finally { await t.close(); }
});

test('ghép với Task 3: DELETE mô hình còn chỗ đặt → 409 soCho 1; ?ca-cho-dat=1 → chỗ đặt biến mất', async () => {
  const t = await setup();
  try {
    await t.post(good());
    const r = await t.call(`/api/mo-hinh/${MH}?rev=4`, { method: 'DELETE' });
    assert.equal(r.status, 409);
    assert.equal(r.json.soCho, 1);
    assert.equal((await t.rd()).ct.length, 1);
    const r2 = await t.call(`/api/mo-hinh/${MH}?rev=4&ca-cho-dat=1`, { method: 'DELETE' });
    assert.equal(r2.status, 204);
    assert.deepEqual((await t.rd()).ct, []);
    assert.deepEqual((await t.call('/api/mo-hinh')).json.mh, []);
    // và sau đó không đặt thêm được mô hình đã xoá
    assert.equal((await t.post(good({ rev: (await t.rd()).rev }))).status, 404);
  } finally { await t.close(); }
});

test('hiệu năng: 2000 chỗ đặt + lô 500 việc (sửa/xoá/thêm) trong thời gian hợp lý', async () => {
  const t = await setup();
  try {
    const ct = Array.from({ length: 2000 }, (_, i) => ({
      id: `ct-${i.toString(16).padStart(8, '0')}`, moHinh: MH, ten: `N${i}`, trangThai: 'da-dat', lon: 106.8, lat: 20.9, z: 0, xoay: 0, tiLe: 1,
      lo: [], thuocTinh: {}, ngayTao: 'x', ngaySua: 'x',
    }));
    await t.seed(ct, 9);
    const viec = [];
    for (let i = 0; i < 200; i++) viec.push({ op: 'sua', id: ct[i].id, lon: 107 + i / 1000 });
    for (let i = 200; i < 350; i++) viec.push({ op: 'xoa', id: ct[i].id });
    for (let i = 0; i < 150; i++) viec.push({ op: 'them', moHinh: MH, lon: 106.8, lat: 20.9 + i / 1000, lo: ['lo-0001'] });
    const t0 = performance.now();
    const r = await t.loat({ rev: 9, viec });
    const ms = performance.now() - t0;
    assert.equal(r.status, 200);
    assert.equal(r.json.ket.length, 500);
    const f = await t.rd();
    assert.equal(f.ct.length, 2000 - 150 + 150);
    assert.equal(f.ct[0].lon, 107);
    assert.ok(!f.ct.some(c => c.id === ct[250].id));
    assert.ok(ms < 6000, `lô 500 việc mất ${ms.toFixed(0)} ms`);
    console.log(`  lo-loat 500 việc / 2000 chỗ đặt: ${ms.toFixed(0)} ms`);
  } finally { await t.close(); }
});
