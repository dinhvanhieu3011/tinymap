import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../src/saban/api.js';

const realFetch = globalThis.fetch;
let calls;
let handler;

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  calls = [];
  handler = () => json(200, {});
  globalThis.fetch = async (url, init = {}) => {
    const rec = { url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body };
    calls.push(rec);
    return handler(rec, calls.length - 1);
  };
  api.setRevs({ congTrinh: 5, thuVien: 7 });
});
afterEach(() => { globalThis.fetch = realFetch; });

const bodyOf = c => JSON.parse(c.body);
const hdr = (c, k) => Object.entries(c.headers).find(([n]) => n.toLowerCase() === k.toLowerCase())?.[1];

test('getCanh nạp revs từ revCongTrinh/revThuVien', async () => {
  handler = () => json(200, { duAn: {}, lo: [], congTrinh: [], thuVien: [], revCongTrinh: 11, revThuVien: 22 });
  await api.getCanh('mau');
  assert.deepEqual(api.getRevs(), { congTrinh: 11, thuVien: 22 });
});

test('409 → ApiConflict có revHienTai và body', async () => {
  handler = () => json(409, { loi: 'rev cũ', revHienTai: 9, soCho: 3 });
  await assert.rejects(api.addPlacement('mau', { moHinh: 'mh-1' }), e => {
    assert.ok(e instanceof api.ApiConflict);
    assert.ok(e instanceof Error);
    assert.equal(e.status, 409);
    assert.equal(e.revHienTai, 9);
    assert.equal(e.body.soCho, 3);
    assert.equal(e.message, 'rev cũ');
    return true;
  });
  assert.equal(api.getRevs().congTrinh, 5, '409 không đổi rev đã giữ');
});

test('lỗi khác → Error(loi) kèm status; thân không phải JSON vẫn ổn', async () => {
  handler = () => json(400, { loi: 'Thiếu rev' });
  await assert.rejects(api.addPlacement('mau', {}), e => e.message === 'Thiếu rev' && e.status === 400 && !(e instanceof api.ApiConflict));
  handler = () => new Response('<html>', { status: 502 });
  await assert.rejects(api.listModels(), e => e.status === 502 && typeof e.message === 'string' && e.message.length > 0);
});

test('lỗi 422: giữ ma và body đã parse; thân rỗng/không phải JSON không ném, ma undefined', async () => {
  handler = () => json(422, { loi: 'Không phải GLB', ma: 'BAD_GLB' });
  await assert.rejects(api.uploadModel(new Blob(['x']), { ten: 'a' }), e => {
    assert.equal(e.status, 422);
    assert.equal(e.ma, 'BAD_GLB');
    assert.equal(e.body.ma, 'BAD_GLB');
    assert.equal(e.message, 'Không phải GLB');
    return true;
  });
  handler = () => new Response('', { status: 413 });
  await assert.rejects(api.uploadModel(new Blob(['x'])), e => e.status === 413 && e.ma === undefined && e.body === null && e.message.length > 0);
  handler = () => new Response('<html>', { status: 502 });
  await assert.rejects(api.listModels(), e => e.status === 502 && e.ma === undefined && e.body === null);
  handler = () => json(409, { loi: 'trùng', trungVoi: 'mh-2' });
  await assert.rejects(api.replaceModelFile('mh-1', new Blob(['x'])), e => e instanceof api.ApiConflict && e.body.trungVoi === 'mh-2' && e.revHienTai === undefined);
});

test('mất kết nối → thông báo tiếng Việt', async () => {
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(api.patchModel('mh-1', { ten: 'x' }), { message: 'Không kết nối được máy chủ.' });
  await assert.rejects(api.listModels(), { message: 'Không kết nối được máy chủ.' });
});

test('addPlacement gửi rev trong thân, cập nhật rev từ phản hồi', async () => {
  handler = () => json(201, { ct: { id: 'ct-1' }, rev: 6 });
  const r = await api.addPlacement('mau', { moHinh: 'mh-1', lon: 1, lat: 2 });
  assert.equal(r.ct.id, 'ct-1');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, '/api/du-an/mau/cong-trinh');
  assert.equal(hdr(calls[0], 'content-type'), 'application/json');
  assert.deepEqual(bodyOf(calls[0]), { moHinh: 'mh-1', lon: 1, lat: 2, rev: 5 });
  assert.equal(api.getRevs().congTrinh, 6);
  assert.equal(api.getRevs().thuVien, 7);
});

test('patchPlacement: PATCH kèm rev trong thân; id được mã hoá', async () => {
  handler = () => json(200, { ct: { id: 'a/b c' }, rev: 6 });
  await api.patchPlacement('du an/1', 'a/b c', { xoay: 10 });
  assert.equal(calls[0].method, 'PATCH');
  assert.equal(calls[0].url, '/api/du-an/du%20an%2F1/cong-trinh/a%2Fb%20c');
  assert.deepEqual(bodyOf(calls[0]), { xoay: 10, rev: 5 });
});

test('deletePlacement: DELETE ?rev=, 204 → null, rev tăng 1', async () => {
  handler = () => new Response(null, { status: 204 });
  const r = await api.deletePlacement('mau', 'ct-1');
  assert.equal(r, null);
  assert.equal(calls[0].method, 'DELETE');
  assert.equal(calls[0].url, '/api/du-an/mau/cong-trinh/ct-1?rev=5');
  assert.equal(api.getRevs().congTrinh, 6);
});

test('batchPlacements: POST /lo-loat {viec, rev} → {ket, rev}', async () => {
  handler = () => json(200, { ket: [{ ok: true }], rev: 8 });
  const r = await api.batchPlacements('mau', [{ lenh: 'xoa', id: 'ct-1' }]);
  assert.equal(calls[0].url, '/api/du-an/mau/cong-trinh/lo-loat');
  assert.deepEqual(bodyOf(calls[0]), { viec: [{ lenh: 'xoa', id: 'ct-1' }], rev: 5 });
  assert.equal(r.ket.length, 1);
  assert.equal(api.getRevs().congTrinh, 8);
});

test('uploadModel: thân thô, model/gltf-binary, không rev, query mã hoá', async () => {
  handler = () => json(201, { mh: { id: 'mh-1' }, canhBao: [], rev: 8 });
  const file = new Blob([new Uint8Array([1, 2, 3])]);
  const r = await api.uploadModel(file, { ten: 'Nhà & kho? #1', loai: 'cong-trinh', heSo: 0.01 });
  assert.equal(r.mh.id, 'mh-1');
  const c = calls[0];
  assert.equal(c.method, 'POST');
  assert.equal(c.body, file);
  assert.equal(hdr(c, 'content-type'), 'model/gltf-binary');
  const u = new URL(c.url, 'http://x');
  assert.equal(u.pathname, '/api/mo-hinh');
  assert.equal(u.searchParams.get('ten'), 'Nhà & kho? #1');
  assert.equal(u.searchParams.get('loai'), 'cong-trinh');
  assert.equal(u.searchParams.get('heSo'), '0.01');
  assert.ok(!u.searchParams.has('rev'));
  assert.ok(!c.url.includes('&kho'), 'ký tự đặc biệt đã mã hoá');
  assert.equal(api.getRevs().thuVien, 8);
});

test('uploadModel: bỏ qua tuỳ chọn không đặt', async () => {
  handler = () => json(201, { mh: {}, rev: 8 });
  await api.uploadModel(new Blob(['x']));
  assert.equal(calls[0].url, '/api/mo-hinh');
});

test('replaceModelFile / uploadPreview: PUT thô kèm ?rev=', async () => {
  handler = (rec, i) => json(200, { mh: {}, rev: 8 + i });
  const f = new Blob(['glb']);
  await api.replaceModelFile('mh-1', f, { heSo: 0.001 });
  assert.equal(calls[0].method, 'PUT');
  const u = new URL(calls[0].url, 'http://x');
  assert.equal(u.pathname, '/api/mo-hinh/mh-1/file');
  assert.equal(u.searchParams.get('rev'), '7');
  assert.equal(u.searchParams.get('heSo'), '0.001');
  assert.equal(calls[0].body, f);
  assert.equal(hdr(calls[0], 'content-type'), 'model/gltf-binary');
  assert.equal(api.getRevs().thuVien, 8);

  const png = new Blob(['png'], { type: 'image/png' });
  await api.uploadPreview('mh-1', png);
  assert.equal(calls[1].url, '/api/mo-hinh/mh-1/anh?rev=8');
  assert.equal(hdr(calls[1], 'content-type'), 'image/png');
  assert.equal(calls[1].body, png);
  assert.equal(api.getRevs().thuVien, 9);
});

test('patchModel: rev trong thân; listModels cập nhật rev', async () => {
  handler = () => json(200, { mh: { id: 'mh-1' }, rev: 8 });
  await api.patchModel('mh-1', { ten: 'Mới' });
  assert.equal(calls[0].method, 'PATCH');
  assert.equal(calls[0].url, '/api/mo-hinh/mh-1');
  assert.deepEqual(bodyOf(calls[0]), { ten: 'Mới', rev: 7 });
  handler = () => json(200, { mh: [], rev: 12 });
  await api.listModels();
  assert.equal(api.getRevs().thuVien, 12);
});

test('deleteModel: ?rev=, thêm ca-cho-dat=1 khi caCho; 409 mang soCho/duAn', async () => {
  handler = () => new Response(null, { status: 204 });
  assert.equal(await api.deleteModel('mh-1'), null);
  assert.equal(calls[0].url, '/api/mo-hinh/mh-1?rev=7');
  assert.equal(api.getRevs().thuVien, 8);
  await api.deleteModel('mh-2', { caCho: true });
  const u = new URL(calls[1].url, 'http://x');
  assert.equal(u.searchParams.get('rev'), '8');
  assert.equal(u.searchParams.get('ca-cho-dat'), '1');

  handler = () => json(409, { loi: 'Đang được đặt', soCho: 2, duAn: [{ id: 'mau', soCho: 2 }] });
  await assert.rejects(api.deleteModel('mh-3'), e => e instanceof api.ApiConflict && e.body.soCho === 2 && e.body.duAn[0].id === 'mau' && e.revHienTai === undefined);
});

test('ghi cùng tài liệu được xếp hàng: lệnh sau chờ lệnh trước, mang rev mới', async () => {
  const gates = [];
  handler = (rec, i) => new Promise(res => gates.push(() => res(json(200, { ct: {}, rev: 6 + i }))));
  const p1 = api.patchPlacement('mau', 'ct-1', { xoay: 1 });
  const p2 = api.patchPlacement('mau', 'ct-1', { xoay: 2 });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(calls.length, 1, 'lệnh 2 chưa gửi');
  gates[0]();
  await p1;
  await new Promise(r => setTimeout(r, 20));
  assert.equal(calls.length, 2);
  assert.equal(bodyOf(calls[0]).rev, 5);
  assert.equal(bodyOf(calls[1]).rev, 6);
  gates[1]();
  await p2;
  assert.equal(api.getRevs().congTrinh, 7);
});

test('lệnh trước lỗi không chặn lệnh sau', async () => {
  let n = 0;
  handler = () => (n++ === 0 ? json(409, { loi: 'cũ', revHienTai: 9 }) : json(200, { ct: {}, rev: 6 }));
  const p1 = api.patchPlacement('mau', 'ct-1', { xoay: 1 });
  const p2 = api.patchPlacement('mau', 'ct-1', { xoay: 2 });
  await assert.rejects(p1, api.ApiConflict);
  await p2;
  assert.equal(calls.length, 2);
});

test('ghi khác tài liệu chạy song song', async () => {
  const gates = [];
  handler = () => new Promise(res => gates.push(() => res(json(200, { ct: {}, mh: {}, rev: 9 }))));
  const p1 = api.patchPlacement('mau', 'ct-1', { xoay: 1 });
  const p2 = api.patchModel('mh-1', { ten: 'x' });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(calls.length, 2);
  gates.forEach(g => g());
  await Promise.all([p1, p2]);
});

test('uploadModel: chỉ nhận rev phản hồi khi đúng rev đang giữ + 1; lệch xa → giữ rev cũ (lệnh sau 409 rồi nạp lại)', async () => {
  handler = () => json(201, { mh: { id: 'mh-1' }, canhBao: [], rev: 8 });
  await api.uploadModel(new Blob(['x']));
  assert.equal(api.getRevs().thuVien, 8, '7 → 8: nhận');
  handler = () => json(201, { mh: { id: 'mh-2' }, canhBao: [], rev: 12 });
  await api.uploadModel(new Blob(['y']));
  assert.equal(api.getRevs().thuVien, 8, '8 → 12: người khác đã ghi xen giữa — giữ 8');
  handler = () => json(201, { mh: { id: 'mh-1' }, canhBao: [], rev: 8 });
  await api.uploadModel(new Blob(['x']));
  assert.equal(api.getRevs().thuVien, 8, 'trùng byte (rev không đổi) — giữ');
});

test('hết giờ chờ: AbortController huỷ, báo "Không kết nối được máy chủ."; JSON 30 s, thân GLB/PNG 120 s', async () => {
  const seen = [];
  api.setTimeouts({ json: 30, body: 600 });
  try {
    globalThis.fetch = (url, init = {}) => new Promise((res, rej) => {
      const t0 = Date.now();
      seen.push(init.signal);
      init.signal?.addEventListener('abort', () => { seen.push(Date.now() - t0); rej(new DOMException('aborted', 'AbortError')); });
    });
    await assert.rejects(api.patchPlacement('mau', 'ct-1', { xoay: 1 }), { message: 'Không kết nối được máy chủ.' });
    await assert.rejects(api.uploadModel(new Blob(['x'])), { message: 'Không kết nối được máy chủ.' });
    assert.ok(seen[0] instanceof AbortSignal && seen[2] instanceof AbortSignal);
    // trần rộng (500 ms): chạy song song cả bộ test làm bộ hẹn giờ trễ; chỉ cần biết JSON dùng giờ JSON, không phải giờ thân
    assert.ok(seen[1] >= 25 && seen[1] < 500, `JSON huỷ sau ~30 ms (${seen[1]})`);
    assert.ok(seen[3] >= 590, `thân nhị phân huỷ sau ~600 ms (${seen[3]})`);
  } finally { api.setTimeouts(); }
  const d = api.setTimeouts();
  assert.deepEqual(d, { json: 30000, body: 120000 }, 'mặc định');
});

test('hết giờ không làm kẹt hàng ghi: lệnh sau vẫn chạy, rev giữ nguyên', async () => {
  api.setTimeouts({ json: 20, body: 20 });
  try {
    let n = 0;
    globalThis.fetch = (url, init = {}) => {
      calls.push({ url, body: init.body });
      if (n++ === 0) return new Promise((res, rej) => init.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
      return Promise.resolve(json(200, { ct: {}, rev: 6 }));
    };
    const p1 = api.patchPlacement('mau', 'ct-1', { xoay: 1 });
    const p2 = api.patchPlacement('mau', 'ct-1', { xoay: 2 });
    await assert.rejects(p1, { message: 'Không kết nối được máy chủ.' });
    await p2;
    assert.equal(calls.length, 2);
    assert.equal(JSON.parse(calls[1].body).rev, 5, 'lệnh hỏng không đổi rev');
    assert.equal(api.getRevs().congTrinh, 6);
  } finally { api.setTimeouts(); }
});

test('flushWrites: chờ cả hai hàng ghi rỗi (kể cả lệnh thêm vào trong lúc chờ), lỗi không ném', async () => {
  const gates = [];
  handler = () => new Promise(res => gates.push(() => res(json(200, { ct: {}, mh: {}, rev: 9 }))));
  const p1 = api.patchPlacement('mau', 'ct-1', { xoay: 1 });
  const p2 = api.patchModel('mh-1', { ten: 'x' });
  let done = false;
  const f = api.flushWrites().then(() => { done = true; });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(done, false);
  const p3 = api.patchPlacement('mau', 'ct-1', { xoay: 2 }); // thêm trong lúc chờ
  gates[0](); gates[1]();
  await Promise.all([p1, p2]);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(done, false, 'còn p3');
  gates[2]();
  await p3;
  await f;
  assert.equal(done, true);
  handler = () => json(500, { loi: 'x' });
  await assert.rejects(api.patchPlacement('mau', 'ct-1', { xoay: 3 }));
  await api.flushWrites(); // không ném
});

// ---- getTileStatus (task 12): chỉ đọc, không bao giờ ném, không đụng hàng ghi/rev ----

const NEUTRAL = { rev: null, ngayDung: null, dangDung: false, loi: null, chuaCoBan: null, loiMang: true };

test('getTileStatus: 200 đầy đủ; URL là /api/du-an/<id mã hoá>/ban-xem; GET; không đổi rev', async () => {
  handler = () => json(200, { rev: 3, ngayDung: '2026-12-01T10:00:00.000Z', dangDung: true, loi: 'x', chuaCoBan: false, thua: 1 });
  const before = api.getRevs();
  const r = await api.getTileStatus('mau');
  assert.deepEqual(r, { rev: 3, ngayDung: '2026-12-01T10:00:00.000Z', dangDung: true, loi: 'x', chuaCoBan: false });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/du-an/mau/ban-xem');
  assert.equal(calls[0].method, 'GET');
  assert.deepEqual(api.getRevs(), before);
  await api.getTileStatus('a/b c');
  assert.equal(calls[1].url, '/api/du-an/a%2Fb%20c/ban-xem');
});

test('getTileStatus: chưa có bản → chuaCoBan true, không loiMang', async () => {
  handler = () => json(200, { rev: null, ngayDung: null, dangDung: false, loi: null, chuaCoBan: true });
  const r = await api.getTileStatus('mau');
  assert.deepEqual(r, { rev: null, ngayDung: null, dangDung: false, loi: null, chuaCoBan: true });
  assert.equal('loiMang' in r, false);
});

test('getTileStatus: 404 / 500 / 400 → đối tượng trung tính loiMang, không ném', async () => {
  for (const st of [400, 404, 500]) {
    handler = () => json(st, { loi: 'x' });
    assert.deepEqual(await api.getTileStatus('mau'), NEUTRAL, String(st));
  }
});

test('getTileStatus: lỗi mạng → trung tính, không ném', async () => {
  handler = () => { throw new TypeError('fetch failed'); };
  assert.deepEqual(await api.getTileStatus('mau'), NEUTRAL);
});

test('getTileStatus: JSON hỏng / không phải đối tượng → trung tính', async () => {
  handler = () => new Response('{không phải json', { status: 200 });
  assert.deepEqual(await api.getTileStatus('mau'), NEUTRAL);
  handler = () => json(200, [1, 2]);
  assert.deepEqual(await api.getTileStatus('mau'), NEUTRAL);
  handler = () => json(200, null);
  assert.deepEqual(await api.getTileStatus('mau'), NEUTRAL);
});

test('getTileStatus: trường sai kiểu bị chuẩn hoá; không đụng hàng ghi/rev', async () => {
  handler = () => json(200, { rev: '3', ngayDung: 5, dangDung: 'có', loi: '', chuaCoBan: 1 });
  assert.deepEqual(await api.getTileStatus('mau'), { rev: null, ngayDung: null, dangDung: false, loi: null, chuaCoBan: false });
  assert.deepEqual(api.getRevs(), { congTrinh: 5, thuVien: 7 });
});

test('getTileStatus: không chờ hàng ghi đang treo', async () => {
  let release;
  handler = rec => (rec.method === 'POST' ? new Promise(r => { release = () => r(json(200, { ct: {}, rev: 6 })); }) : json(200, { rev: 1, ngayDung: null, dangDung: false, loi: null, chuaCoBan: false }));
  const w = api.addPlacement('mau', { moHinh: 'mh-1' });
  const r = await api.getTileStatus('mau'); // phải trả về dù hàng ghi chưa xong
  assert.equal(r.rev, 1);
  release();
  await w;
});
