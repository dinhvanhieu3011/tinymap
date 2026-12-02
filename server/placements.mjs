// Kiểm đầu vào chỗ đặt công trình (spec 5.4) — hàm thuần, không đụng đĩa.
// ctx = { assets: Map|object theo id mô hình, lotIds: Set id lô của dự án }.
// Trả { ok: true, value } | { ok: false, loi, ma? }. `ma: 'MO_HINH'` = mô hình không có trong thư viện (route trả 404).

/** Khoá PATCH được phép đổi; khoá khác bị bỏ qua âm thầm. */
export const PATCH_KEYS = ['ten', 'lon', 'lat', 'z', 'xoay', 'tiLe', 'lo', 'thuocTinh', 'trangThai'];
export const TRANG_THAI = ['da-dat', 'cho-dat'];
export const MAX_CT_PER_PROJECT = 20000;

/** Cao độ z (m) tối đa theo trị tuyệt đối — khớp Z_LIMIT phía trình duyệt (placement.js). */
export const Z_MAX = 10000;
const MAX_TEN = 120;
const MAX_LO = 50;
const MAX_TT_KEYS = 50;
const MAX_TT_BYTES = 4096;
const MAX_TT_KEY_LEN = 64;
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);
const fail = (loi, ma) => ({ ok: false, loi, ...(ma ? { ma } : {}) });
const num = v => typeof v === 'number' && Number.isFinite(v);

function findAsset(assets, id) {
  if (typeof id !== 'string' || !id) return undefined;
  if (assets instanceof Map) return assets.get(id);
  return assets && Object.hasOwn(assets, id) ? assets[id] : undefined;
}

/** Bỏ ký tự điều khiển, cắt khoảng trắng. */
const cleanTen = s => s.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();

// Mỗi kiểm trả { v } hoặc { loi }.
function checkNum(k, v, min, max) {
  if (!num(v)) return { loi: `${k} phải là số hữu hạn.` };
  if (min !== undefined && (v < min || v > max)) return { loi: `${k} phải trong [${min}, ${max}].` };
  return { v };
}
function checkXoay(v) {
  if (!num(v)) return { loi: 'xoay phải là số hữu hạn.' };
  // v % 360 chính xác (giữ nguyên v trong [0, 360)); chỉ cộng 360 khi âm — ((v % 360) + 360) % 360 làm mất bit (37.123457 → 37.12345700000003)
  let r = v % 360;
  if (r < 0) r += 360;
  if (r >= 360) r = 0;
  return { v: r + 0 }; // + 0: −0 → 0
}
function checkTen(v) {
  if (typeof v !== 'string') return { loi: 'ten phải là chuỗi.' };
  const s = cleanTen(v);
  if (Array.from(s).length > MAX_TEN) return { loi: `ten tối đa ${MAX_TEN} ký tự.` };
  return { v: s };
}
function checkLo(v, lotIds) {
  if (!Array.isArray(v) || v.some(x => typeof x !== 'string')) return { loi: 'lo phải là mảng id (chuỗi).' };
  if (v.length > MAX_LO) return { loi: `lo tối đa ${MAX_LO} phần tử.` };
  const seen = new Set();
  for (const id of v) if (lotIds?.has(id)) seen.add(id);
  return { v: [...seen] };
}
function checkThuocTinh(v) {
  if (!isObj(v)) return { loi: 'thuocTinh phải là object.' };
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return { loi: 'thuocTinh phải là object thường.' };
  const keys = Object.keys(v);
  if (keys.length > MAX_TT_KEYS) return { loi: `thuocTinh tối đa ${MAX_TT_KEYS} khoá.` };
  for (const k of keys) {
    if (BAD_KEYS.has(k) || k.length > MAX_TT_KEY_LEN) return { loi: `thuocTinh có tên khoá không hợp lệ: ${k.slice(0, 20)}.` };
    const x = v[k];
    if (!(typeof x === 'string' || typeof x === 'boolean' || num(x))) return { loi: `thuocTinh.${k} phải là chuỗi, số hoặc boolean.` };
  }
  if (Buffer.byteLength(JSON.stringify(v)) > MAX_TT_BYTES) return { loi: `thuocTinh vượt ${MAX_TT_BYTES} byte.` };
  return { v: { ...v } };
}
function checkTrangThai(v) {
  return TRANG_THAI.includes(v) ? { v } : { loi: `trangThai phải là ${TRANG_THAI.join(' hoặc ')}.` };
}

/** Kiểm trường `k` của input (nếu có, khác undefined) → gán vào out. Trả lỗi hoặc null. */
function take(input, out, k, check) {
  if (input[k] === undefined) return null;
  const r = check(input[k]);
  if (r.loi) return r.loi;
  out[k] = r.v;
  return null;
}

/** Đầy đủ (POST / việc 'them'): trả value gồm moHinh, ten, trangThai, lon, lat, z, xoay, tiLe, lo, thuocTinh. */
export function validatePlacement(input, ctx) {
  if (!isObj(input)) return fail('Thân phải là object.');
  const asset = findAsset(ctx?.assets, input.moHinh);
  if (!asset) return fail('Mô hình không có trong thư viện.', 'MO_HINH');
  const out = { moHinh: input.moHinh };
  const checks = [
    ['ten', v => checkTen(v)],
    ['trangThai', checkTrangThai],
    ['lon', v => checkNum('lon', v, -180, 180)],
    ['lat', v => checkNum('lat', v, -90, 90)],
    ['z', v => checkNum('z', v, -Z_MAX, Z_MAX)],
    ['xoay', checkXoay],
    ['tiLe', v => checkNum('tiLe', v, 0.01, 100)],
    ['lo', v => checkLo(v, ctx?.lotIds)],
    ['thuocTinh', checkThuocTinh],
  ];
  for (const [k, fn] of checks) {
    const loi = take(input, out, k, fn);
    if (loi) return fail(loi);
  }
  if (out.lon === undefined) return fail('Thiếu lon.');
  if (out.lat === undefined) return fail('Thiếu lat.');
  if (out.ten === undefined || out.ten === '') out.ten = typeof asset.ten === 'string' && asset.ten ? asset.ten : 'Công trình';
  return {
    ok: true,
    value: {
      moHinh: out.moHinh, ten: out.ten, trangThai: out.trangThai ?? 'da-dat',
      lon: out.lon, lat: out.lat, z: out.z ?? 0, xoay: out.xoay ?? 0, tiLe: out.tiLe ?? 1,
      lo: out.lo ?? [], thuocTinh: out.thuocTinh ?? {},
    },
  };
}

/** Một phần (PATCH / việc 'sua'): chỉ PATCH_KEYS; khoá khác bỏ qua. Trả value chỉ chứa khoá được gửi. */
export function validatePatch(input, ctx) {
  if (!isObj(input)) return fail('Thân phải là object.');
  const out = {};
  const checks = {
    ten: v => { const r = checkTen(v); return r.loi || r.v ? r : { loi: 'ten không được trống.' }; },
    lon: v => checkNum('lon', v, -180, 180),
    lat: v => checkNum('lat', v, -90, 90),
    z: v => checkNum('z', v, -Z_MAX, Z_MAX),
    xoay: checkXoay,
    tiLe: v => checkNum('tiLe', v, 0.01, 100),
    lo: v => checkLo(v, ctx?.lotIds),
    thuocTinh: checkThuocTinh,
    trangThai: checkTrangThai,
  };
  for (const k of PATCH_KEYS) {
    const loi = take(input, out, k, checks[k]);
    if (loi) return fail(loi);
  }
  return { ok: true, value: out };
}
