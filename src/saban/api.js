// Gọi API máy chủ sa bàn (spec mục 5.5–5.7). Lỗi HTTP → Error(body.loi); 409 → ApiConflict.
// Mỗi tài liệu có rev riêng (congTrinh = cong-trinh.json của dự án đang mở, thuVien = thu-vien.json). Mô-đun giữ rev hiện
// thời; mọi lệnh ghi tự gửi rev đó, cập nhật từ phản hồi, và được xếp hàng theo tài liệu để hai lệnh nhanh không dùng rev cũ.

const revs = { congTrinh: 0, thuVien: 0 };

export function setRevs({ congTrinh, thuVien } = {}) {
  if (Number.isFinite(congTrinh)) revs.congTrinh = congTrinh;
  if (Number.isFinite(thuVien)) revs.thuVien = thuVien;
}
export function getRevs() { return { ...revs }; }

export class ApiConflict extends Error {
  constructor(message, body) {
    super(message);
    this.name = 'ApiConflict';
    this.status = 409;
    this.body = body;
    this.revHienTai = Number.isFinite(body?.revHienTai) ? body.revHienTai : undefined;
  }
}

const GLB_TYPE = 'model/gltf-binary';

// Hết giờ chờ (ms): lệnh JSON 30 s, lệnh mang thân GLB/PNG 120 s. setTimeouts() (không đối số) trả về mặc định — cho test.
const TIMEOUT_DEFAULT = { json: 30_000, body: 120_000 };
const timeouts = { ...TIMEOUT_DEFAULT };
/** Đổi thời hạn chờ { json, body } (ms); không đối số → mặc định. Trả bản sao giá trị đang dùng. */
export function setTimeouts(t) {
  if (!t) Object.assign(timeouts, TIMEOUT_DEFAULT);
  else for (const k of ['json', 'body']) if (Number.isFinite(t[k]) && t[k] > 0) timeouts[k] = t[k];
  return { ...timeouts };
}
const NO_CONN = 'Không kết nối được máy chủ.';

async function request(url, { method = 'GET', headers = {}, body, loiChung = 'Lỗi tải dữ liệu', binary = false } = {}) {
  // AbortController: treo mạng không giữ hàng ghi mãi (lệnh sau trong cùng tài liệu chỉ chạy khi lệnh trước xong)
  const ac = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ac ? setTimeout(() => ac.abort(), binary ? timeouts.body : timeouts.json) : null;
  let res;
  let data = null;
  try {
    try {
      res = await fetch(url, { method, headers: { Accept: 'application/json', ...headers }, body, signal: ac?.signal });
    } catch {
      throw new Error(NO_CONN);
    }
    if (res.status !== 204) {
      try { data = await res.json(); } catch { if (ac?.signal.aborted) throw new Error(NO_CONN); /* thân không phải JSON */ }
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (res.status === 409) throw new ApiConflict(data?.loi || 'Dữ liệu đã bị đổi ở nơi khác.', data);
  if (!res.ok) {
    const e = new Error(data?.loi || loiChung);
    e.status = res.status;
    e.ma = data?.ma; // mã lỗi máy chủ (vd BAD_GLB) để giao diện chọn chữ
    e.body = data;
    throw e;
  }
  if (res.status === 204) return null;
  if (data == null) throw new Error(loiChung);
  return data;
}

// Xếp hàng ghi theo tài liệu. Lỗi của lệnh trước không chặn lệnh sau.
const chains = { congTrinh: Promise.resolve(), thuVien: Promise.resolve() };

/**
 * Chạy `fn(rev)` khi tới lượt; rev đọc lúc chạy; thành công → rev lấy từ phản hồi (204 → +1).
 * strictNext: chỉ nhận rev phản hồi khi đúng rev + 1 (lệnh không gửi rev như nhập GLB: rev lệch xa nghĩa là người khác
 * đã ghi xen giữa — giữ rev cũ để lệnh sau bị 409 rồi nạp lại, thay vì "nhảy cóc" qua thay đổi chưa thấy).
 */
function write(doc, fn, { strictNext = false } = {}) {
  const run = chains[doc].then(async () => {
    const rev = revs[doc];
    const out = await fn(rev);
    if (Number.isFinite(out?.rev)) { if (!strictNext || out.rev === rev + 1) revs[doc] = out.rev; }
    else if (out === null) revs[doc] = rev + 1;
    for (const cb of writeListeners) { try { cb(doc); } catch { /* người nghe hỏng không làm hỏng lệnh ghi */ } }
    return out;
  });
  chains[doc] = run.catch(() => {});
  return run;
}

const writeListeners = new Set();
/** Đăng ký cb(doc) gọi sau MỖI lệnh ghi thành công (doc: 'congTrinh' | 'thuVien') — chỉ để làm tươi giao diện. Trả hàm huỷ. */
export function onWriteDone(cb) {
  writeListeners.add(cb);
  return () => writeListeners.delete(cb);
}

/** Chờ mọi lệnh ghi đang xếp hàng (cả hai tài liệu) xong — trước khi nạp lại cảnh / đổi dự án. Không ném. */
export async function flushWrites() {
  for (;;) {
    const a = chains.congTrinh, b = chains.thuVien;
    await Promise.all([a, b]);
    if (a === chains.congTrinh && b === chains.thuVien) return;
  }
}

const J = { 'Content-Type': 'application/json' };
const jsonBody = (obj, rev) => JSON.stringify({ ...obj, rev });
const qs = o => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
const enc = encodeURIComponent;

/** Danh sách dự án: [{ id, ten }]. */
export function listProjects() {
  return request('/api/du-an');
}

/** Gói cảnh một dự án: { duAn, nen, lo, congTrinh, thuVien, revCongTrinh, revThuVien }. Nạp rev. */
export async function getCanh(id) {
  const d = await request(`/api/du-an/${enc(id)}/canh`);
  setRevs({ congTrinh: d.revCongTrinh, thuVien: d.revThuVien });
  return d;
}

// ---- Thư viện mô hình ----

/** { mh, rev }. */
export async function listModels() {
  const d = await request('/api/mo-hinh');
  setRevs({ thuVien: d.rev });
  return d;
}

/** Nhập GLB mới (thân thô, không rev) → { mh, canhBao, rev }. */
export function uploadModel(file, { ten, loai, heSo } = {}) {
  return write('thuVien', () => request(`/api/mo-hinh${qs({ ten, loai, heSo })}`, {
    method: 'POST', headers: { 'Content-Type': GLB_TYPE }, body: file, binary: true,
  }), { strictNext: true });
}

/** Sửa ten / loai / ghiChu → { mh, rev }. */
export function patchModel(id, patch) {
  return write('thuVien', rev => request(`/api/mo-hinh/${enc(id)}`, {
    method: 'PATCH', headers: J, body: jsonBody(patch, rev),
  }));
}

/** Thay tệp GLB (thân thô) → { mh, canhBao, rev }. */
export function replaceModelFile(id, file, { heSo } = {}) {
  return write('thuVien', rev => request(`/api/mo-hinh/${enc(id)}/file${qs({ rev, heSo })}`, {
    method: 'PUT', headers: { 'Content-Type': GLB_TYPE }, body: file, binary: true,
  }));
}

/** Gửi ảnh xem trước PNG → { mh, rev }. */
export function uploadPreview(id, blob) {
  return write('thuVien', rev => request(`/api/mo-hinh/${enc(id)}/anh${qs({ rev })}`, {
    method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: blob, binary: true,
  }));
}

/** Xoá mô hình → null. Còn chỗ đặt → ApiConflict (body.soCho, body.duAn) trừ khi caCho. Rev chỗ đặt có thể đã đổi: nạp lại cảnh. */
export function deleteModel(id, { caCho = false } = {}) {
  return write('thuVien', rev => request(`/api/mo-hinh/${enc(id)}${qs({ rev, 'ca-cho-dat': caCho ? 1 : undefined })}`, {
    method: 'DELETE',
  }));
}

// ---- Công trình đã đặt ----

const ctUrl = duAnId => `/api/du-an/${enc(duAnId)}/cong-trinh`;

/** Đặt mới → { ct, rev }. */
export function addPlacement(duAnId, body) {
  return write('congTrinh', rev => request(ctUrl(duAnId), { method: 'POST', headers: J, body: jsonBody(body, rev) }));
}

/** Sửa/dời → { ct, rev }. */
export function patchPlacement(duAnId, ctId, patch) {
  return write('congTrinh', rev => request(`${ctUrl(duAnId)}/${enc(ctId)}`, { method: 'PATCH', headers: J, body: jsonBody(patch, rev) }));
}

/** Xoá → null. */
export function deletePlacement(duAnId, ctId) {
  return write('congTrinh', rev => request(`${ctUrl(duAnId)}/${enc(ctId)}${qs({ rev })}`, { method: 'DELETE' }));
}

/** Nhiều việc một lần → { ket, rev }. */
export function batchPlacements(duAnId, viec) {
  return write('congTrinh', rev => request(`${ctUrl(duAnId)}/lo-loat`, { method: 'POST', headers: J, body: jsonBody({ viec }, rev) }));
}

// ---- Trạng thái bản xem công khai (chỉ đọc) ----

const TILE_STATUS_TIMEOUT = 10_000;
const TILE_STATUS_NEUTRAL = Object.freeze({ rev: null, ngayDung: null, dangDung: false, loi: null, chuaCoBan: null, loiMang: true });

/**
 * Trạng thái bản xem 3D công khai của dự án (GET /api/du-an/<id>/ban-xem) → { rev, ngayDung, dangDung, loi, chuaCoBan }.
 * KHÔNG BAO GIỜ ném: lỗi mạng / HTTP / JSON hỏng / sai hình dạng → { rev:null, ngayDung:null, dangDung:false, loi:null,
 * chuaCoBan:null, loiMang:true } để giao diện hiện "không rõ" thay vì trạng thái sai. Không qua hàng ghi, không đụng rev.
 */
export async function getTileStatus(duAn) {
  const ac = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ac ? setTimeout(() => ac.abort(), TILE_STATUS_TIMEOUT) : null;
  try {
    const res = await fetch(`/api/du-an/${enc(duAn)}/ban-xem`, { headers: { Accept: 'application/json' }, cache: 'no-store', signal: ac?.signal });
    if (!res.ok) return { ...TILE_STATUS_NEUTRAL };
    const d = await res.json();
    if (d === null || typeof d !== 'object' || Array.isArray(d)) return { ...TILE_STATUS_NEUTRAL };
    return {
      rev: Number.isInteger(d.rev) ? d.rev : null,
      ngayDung: typeof d.ngayDung === 'string' ? d.ngayDung : null,
      dangDung: d.dangDung === true,
      loi: typeof d.loi === 'string' && d.loi ? d.loi : null,
      chuaCoBan: d.chuaCoBan === true,
    };
  } catch {
    return { ...TILE_STATUS_NEUTRAL };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
