// Quyền đọc lớp 3D Tiles (spec 5.5): tệp `data/3d-quyen.json`
//   { "congKhai": { "<duAn>": ["<lop>" | "*", …] },
//     "khoa": { "<chuỗi ≥ 32 ký tự>": { "donVi": "…", "lop": { "<duAn>": ["<lop>" | "*", …] }, "hetHan": null | "<ISO>" } } }
// - Đọc lại khi tệp đổi: mỗi lần get() gọi một fs.statSync (rẻ) và so (mtimeMs, size); chỉ đọc + phân tích lại khi khác.
// - Tệp không có → không công khai gì, không khoá nào (không phải lỗi; xoá tệp = thu hồi mọi quyền).
// - Tệp hỏng (JSON sai, sai cấu trúc, hetHan không đọc được) → GIỮ cấu hình tốt gần nhất (không bao giờ mở toang), ghi log một lần
//   cho mỗi phiên bản hỏng của tệp. Thông báo lỗi JSON.parse KHÔNG được in (Node trích nội dung tệp — có thể chứa khoá).
// - Khoá không bao giờ ra log; chỉ in tối đa 4 ký tự đầu (khoaPrefix).
// - So khoá: tra bảng băm theo sha256(khoa) — không so chuỗi bí mật kiểu thoát sớm.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

/** Bảy lớp công bố; lớp khác không bao giờ đọc được. */
export const LOP_3D = Object.freeze(['duong-nuoc', 'nha', 'cay-den', 'cong-trinh', 'mat-phang', 'lo', 'tat-ca']);
/** Lớp mà `tat-ca` tham chiếu (trùng TAT_CA_LAYERS của publish.mjs — test giữ hai danh sách bằng nhau; không import để server
 * khỏi nạp bộ dựng). Được đọc `tat-ca` thì được đọc tệp dưới `v<rev>/<lớp này>/` (tileset ngoài của tat-ca trỏ sang đó). */
export const TAT_CA_LOP = Object.freeze(['duong-nuoc', 'nha', 'cay-den', 'cong-trinh']);
/** Độ dài tối thiểu của khoá. */
export const MIN_KHOA = 32;

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStrArr = v => Array.isArray(v) && v.every(x => typeof x === 'string');
const digest = k => createHash('sha256').update(k, 'utf8').digest('hex');

/** Phần đầu của khoá được phép in ra log. */
export const khoaPrefix = k => `${String(k).slice(0, 4)}…`;

const emptyQuyen = () => Object.freeze({ congKhai: Object.freeze({}), khoa: Object.freeze({}) });

/**
 * Phân tích nội dung tệp quyền → { quyen, canhBao }. Sai cấu trúc → ném Error (thông báo không chứa khoá).
 * Khoá ngắn hơn MIN_KHOA bị bỏ (kèm cảnh báo), không làm hỏng cả tệp. Bảng dùng nguyên mẫu null (không có `constructor`…).
 */
export function parseQuyen(text) {
  let raw;
  try {
    raw = JSON.parse(String(text).replace(/^﻿/, ''));
  } catch {
    throw new Error('không phải JSON hợp lệ');
  }
  if (!isObj(raw)) throw new Error('gốc phải là đối tượng');
  const canhBao = [];
  const congKhai = Object.create(null);
  if (raw.congKhai !== undefined) {
    if (!isObj(raw.congKhai)) throw new Error('congKhai phải là đối tượng');
    for (const [duAn, lops] of Object.entries(raw.congKhai)) {
      if (!isStrArr(lops)) throw new Error(`congKhai.${duAn} phải là mảng chuỗi`);
      congKhai[duAn] = Object.freeze([...lops]);
    }
  }
  const khoa = Object.create(null);
  if (raw.khoa !== undefined) {
    if (!isObj(raw.khoa)) throw new Error('khoa phải là đối tượng');
    for (const [k, e] of Object.entries(raw.khoa)) {
      const ten = khoaPrefix(k);
      if (!isObj(e)) throw new Error(`khoa ${ten}: phải là đối tượng`);
      if (e.donVi !== undefined && typeof e.donVi !== 'string') throw new Error(`khoa ${ten}: donVi phải là chuỗi`);
      if (!isObj(e.lop)) throw new Error(`khoa ${ten}: lop phải là đối tượng`);
      const lop = Object.create(null);
      for (const [duAn, lops] of Object.entries(e.lop)) {
        if (!isStrArr(lops)) throw new Error(`khoa ${ten}: lop.${duAn} phải là mảng chuỗi`);
        lop[duAn] = Object.freeze([...lops]);
      }
      const hetHan = e.hetHan ?? null;
      if (hetHan !== null && (typeof hetHan !== 'string' || Number.isNaN(Date.parse(hetHan)))) throw new Error(`khoa ${ten}: hetHan phải là null hoặc ngày ISO`);
      if (k.length < MIN_KHOA) { canhBao.push(`khoa ${ten}: ngắn hơn ${MIN_KHOA} ký tự — bỏ qua`); continue; }
      khoa[k] = Object.freeze({ donVi: e.donVi ?? '', lop: Object.freeze(lop), hetHan });
    }
  }
  return { quyen: Object.freeze({ congKhai: Object.freeze(congKhai), khoa: Object.freeze(khoa) }), canhBao };
}

// quyen → Map(sha256(khoa) → mục). Dựng một lần cho mỗi đối tượng quyen (đối tượng đông cứng, không đổi).
const INDEX = new WeakMap();
function indexOf(quyen) {
  let m = INDEX.get(quyen);
  if (!m) {
    m = new Map();
    if (isObj(quyen.khoa)) {
      for (const [k, e] of Object.entries(quyen.khoa)) if (k.length >= MIN_KHOA && isObj(e)) m.set(digest(k), e);
    }
    INDEX.set(quyen, m);
  }
  return m;
}

const lopsOf = (map, duAn) => (isObj(map) && Object.hasOwn(map, duAn) && Array.isArray(map[duAn]) ? map[duAn] : null);

/**
 * Người gọi (khoá `khoa`, hoặc công khai khi khoa null/undefined) được đọc lớp `lop` của dự án `duAn`?
 * - Lớp ngoài LOP_3D → false.
 * - Không khoá: chỉ theo quyen.congKhai. Có khoá: CHỈ theo quyền của khoá (không cộng quyền công khai).
 * - "*" = mọi lớp. Khoá < MIN_KHOA ký tự không bao giờ hợp lệ; hetHan ≤ now → false.
 */
export function canRead(quyen, { khoa, duAn, lop } = {}, now = Date.now()) {
  if (!isObj(quyen) || typeof duAn !== 'string' || !LOP_3D.includes(lop)) return false;
  let lops;
  if (khoa === undefined || khoa === null) {
    lops = lopsOf(quyen.congKhai, duAn);
  } else {
    if (typeof khoa !== 'string' || khoa.length < MIN_KHOA) return false;
    const e = indexOf(quyen).get(digest(khoa));
    if (!e) return false;
    if (e.hetHan !== null && e.hetHan !== undefined && !(Date.parse(e.hetHan) > now)) return false;
    lops = lopsOf(e.lop, duAn);
  }
  return !!lops && (lops.includes('*') || lops.includes(lop));
}

/**
 * Nạp tệp quyền, đọc lại khi (mtimeMs, size) đổi. → { get(): Quyen } (đồng bộ: một statSync mỗi lần gọi).
 * `log(msg)`: lỗi tệp và cảnh báo, mỗi phiên bản tệp một lần; không bao giờ chứa khoá đầy đủ.
 */
export function loadQuyen(file, { log = () => {} } = {}) {
  const ten = path.basename(file);
  let good = emptyQuyen();
  let sig = null;
  function get() {
    let st;
    try {
      st = fs.statSync(file);
    } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') {
        if (sig !== 'khong-co') { sig = 'khong-co'; good = emptyQuyen(); }
        return good;
      }
      const s = `loi:${e.code}`;
      if (sig !== s) { sig = s; log(`[3d] không đọc được ${ten} (${e.code ?? 'lỗi'}) — giữ cấu hình tốt gần nhất`); }
      return good;
    }
    const s = `${st.mtimeMs}:${st.size}`;
    if (s === sig) return good;
    sig = s;
    try {
      const { quyen, canhBao } = parseQuyen(fs.readFileSync(file, 'utf8'));
      good = quyen;
      for (const w of canhBao) log(`[3d] ${ten}: ${w}`);
    } catch (e) {
      log(`[3d] ${ten} hỏng (${e.code ?? e.message}) — giữ cấu hình tốt gần nhất`);
    }
    return good;
  }
  return { get };
}
