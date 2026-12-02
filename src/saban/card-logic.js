// Phần thuần (không DOM) của thẻ công trình + bảng số: đọc số, kiểm miền, đổi E/N ↔ lon/lat, URL chi tiết, thuộc tính tự do.
import { lonLatToVn2000, vn2000ToLonLat, VN2000_GIA_DINH } from './vn2000.js';

export const MAX_PROPS = 50;
export const MAX_KEY = 64;
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const round = (v, d) => { const k = 10 ** d; return Math.round(v * k) / k + 0; }; // + 0: −0 thành 0

/** '12,5' / '12.5' → 12.5; rỗng, chữ, tràn (1e999), NaN, hai dấu phân cách → null. */
export function parseNum(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim().replace(/[−–‒—]/g, '-').replace(',', '.'); // dấu trừ Unicode → '-'
  if (!NUM_RE.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

/** Góc → [0, 360). */
export function normaliseXoay(v) {
  let r = round(((v % 360) + 360) % 360, 6);
  if (r >= 360) r = 0; // sau làm tròn: −1e-12 và 359,9999999 đều về 0, không bao giờ 360
  return r;
}

const RANGES = {
  lon: [-180, 180, 'Kinh độ phải trong [−180; 180].'],
  lat: [-90, 90, 'Vĩ độ phải trong [−90; 90].'],
  tiLe: [0.01, 100, 'Tỉ lệ phải trong [0,01; 100].'],
};
/** value là số đã đọc. → { ok, value } hoặc { ok:false, loi }. xoay được chuẩn hoá. */
export function validateField(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, loi: 'Cần một số hữu hạn.' };
  if (name === 'z') return { ok: true, value };
  if (name === 'xoay') return { ok: true, value: normaliseXoay(value) };
  const r = RANGES[name];
  if (!r) return { ok: false, loi: 'Trường không hợp lệ.' };
  if (value < r[0] || value > r[1]) return { ok: false, loi: r[2] };
  return { ok: true, value };
}

// độ chính xác hiển thị (chữ số thập phân) — cũng là ngưỡng "có đổi thật không"
const DEC = { e: 3, n: 3, lon: 7, lat: 7, z: 3, xoay: 3, tiLe: 4 };
const cur = ct => ({ lon: ct.lon, lat: ct.lat, z: ct.z ?? 0, xoay: normaliseXoay(ct.xoay ?? 0), tiLe: ct.tiLe ?? 1 });

/** lon/lat → VN2000 hoặc null khi không hữu hạn / cách kinh tuyến trục từ 6° trở lên (ngoài miền đúng của hệ giả định). */
function vnOf(lon, lat, params) {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon - params.lon0) >= 6 || Math.abs(lat) > 90) return null;
  const v = lonLatToVn2000(lon, lat, params);
  return Number.isFinite(v.x) && Number.isFinite(v.y) ? v : null;
}

/** Chuỗi hiển thị cho các ô số. */
export function fieldsFromPlacement(ct, params = VN2000_GIA_DINH) {
  const c = cur(ct);
  const s = (x, d) => String(round(x, d));
  const hasPos = Number.isFinite(c.lon) && Number.isFinite(c.lat); // cho-dat: chưa có vị trí
  const v = hasPos ? vnOf(c.lon, c.lat, params) : null; // ngoài miền hợp lệ: để trống, không in "NaN"
  return {
    e: v ? v.x.toFixed(DEC.e) : '', n: v ? v.y.toFixed(DEC.n) : '',
    lon: hasPos ? c.lon.toFixed(DEC.lon) : '', lat: hasPos ? c.lat.toFixed(DEC.lat) : '',
    z: s(c.z, DEC.z), xoay: s(c.xoay, DEC.xoay), tiLe: s(c.tiLe, DEC.tiLe),
  };
}

/**
 * Chữ người dùng gõ vào ô `name` (e|n|lon|lat|z|xoay|tiLe) → { patch } (patch null = không đổi) hoặc { loi }.
 * E/N đổi thành { lon, lat } (làm tròn 1e-9°); nửa còn lại của cặp lấy từ vị trí chính xác của ct (không trôi theo số hiển thị).
 */
export function patchFromEdit(name, text, ct, params = VN2000_GIA_DINH) {
  const num = parseNum(text);
  if (num === null) return { loi: 'Nhập một số (vd 12,5).' };
  const c = cur(ct);
  const r9 = v => Math.round(v * 1e9) / 1e9;
  if (name === 'e' || name === 'n') {
    const v = vnOf(c.lon, c.lat, params);
    if (!v) return { loi: 'Vị trí hiện tại ngoài miền VN2000 (giả định) — sửa bằng kinh/vĩ độ.' };
    if (round(num, DEC.e) === round(name === 'e' ? v.x : v.y, DEC.e)) return { patch: null };
    const ll = vn2000ToLonLat(name === 'e' ? num : v.x, name === 'n' ? num : v.y, params);
    if (!Number.isFinite(ll.lon) || !Number.isFinite(ll.lat) || Math.abs(ll.lon - params.lon0) >= 6 || Math.abs(ll.lat) > 90) {
      return { loi: 'Toạ độ ngoài miền hợp lệ của hệ VN2000 (giả định).' };
    }
    for (const k of ['lon', 'lat']) { const ok = validateField(k, ll[k]); if (!ok.ok) return { loi: ok.loi }; }
    return { patch: { lon: r9(ll.lon), lat: r9(ll.lat) } };
  }
  const val = validateField(name, num);
  if (!val.ok) return { loi: val.loi };
  if (round(val.value, DEC[name]) === round(c[name], DEC[name])) return { patch: null };
  if (name === 'lon') return { patch: { lon: r9(val.value), lat: c.lat } };
  if (name === 'lat') return { patch: { lon: c.lon, lat: r9(val.value) } };
  return { patch: { [name]: val.value } };
}

/** URL trang chi tiết (tương đối) — mã hoá cả hai tham số. */
export function detailUrl(duAnId, ctId) {
  return `chitiet.html?du-an=${encodeURIComponent(duAnId)}&ct=${encodeURIComponent(ctId)}`;
}

/** "CN-M-04, CN-M-05" hoặc "Ngoài lô". */
export function lotsLabel(ct, lotTitleFn) {
  return ct?.lo?.length ? ct.lo.map(id => lotTitleFn(id)).join(', ') : 'Ngoài lô';
}

/** Kiểm khoá thuộc tính tự do. existingKeys: các khoá đang có (không gồm khoá này). */
export function validateProp(key, _value, existingKeys = []) {
  const k = typeof key === 'string' ? key.trim() : '';
  if (!k) return { ok: false, loi: 'Khoá không được để trống.' };
  if (k.length > MAX_KEY) return { ok: false, loi: `Khoá tối đa ${MAX_KEY} ký tự.` };
  if (FORBIDDEN.has(k)) return { ok: false, loi: 'Khoá này không được dùng.' };
  if (existingKeys.includes(k)) return { ok: false, loi: 'Khoá đã có.' };
  if (existingKeys.length >= MAX_PROPS) return { ok: false, loi: `Tối đa ${MAX_PROPS} thuộc tính.` };
  return { ok: true };
}

const CLEAN_NUM = /^-?(0|[1-9]\d*)(\.\d+)?$/;
/** Chữ → số nếu viết sạch kiểu 12 / -3.5 (không mất thông tin); còn lại giữ chữ. */
export function parsePropValue(text) {
  if (typeof text === 'string' && CLEAN_NUM.test(text)) {
    const v = Number(text);
    if (Number.isFinite(v) && String(v) === text) return v;
  }
  return text;
}
/** Giá trị lưu → chữ để sửa. */
export function propValueText(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  try { return JSON.stringify(v); } catch { return ''; }
}
