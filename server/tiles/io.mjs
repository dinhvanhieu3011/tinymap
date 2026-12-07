// Phần nhỏ dùng chung giữa bộ dựng (publish.mjs, worker.mjs) và máy chủ (lịch dựng, server/index.mjs). Chỉ dùng built-in của Node
// + store.mjs — máy chủ import tệp này mà không kéo three / gltf-transform của bộ dựng vào tiến trình chính.
import fs from 'node:fs/promises';
import path from 'node:path';
import { renameWithRetry } from '../store.mjs';

/** `loi` khi dự án đang có lần dựng khác giữ khoá. */
export const DANG_DUNG = 'đang dựng';
/** Độ dài tối đa của `loi` ghi vào trang-thai.json (danh mục /3d/ công khai trường này). */
export const MAX_LOI = 300;

/** Các tệp đầu vào của dự án (đường dẫn tương đối dataRoot, '/'), theo thứ tự cố định. Nguồn duy nhất của danh sách này. */
export function inputRels(duAn) {
  return ['du-an.json', 'nen.json', 'lo.json', 'cong-trinh.json', 'khao-sat.json'].map(f => `du-an/${duAn}/${f}`).concat('mo-hinh/thu-vien.json');
}

/** mtimeMs của các tệp đầu vào (khoá: inputRels); tệp không có bị bỏ. Đây là `meta.json.dauVao` của mỗi phiên bản. */
export async function inputMtimes(dataRoot, duAn) {
  const out = {};
  for (const rel of inputRels(duAn)) {
    try { out[rel] = (await fs.stat(path.join(dataRoot, ...rel.split('/')))).mtimeMs; } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  return out;
}

const readJsonOr = async (p, dflt) => { try { return JSON.parse(await fs.readFile(p, 'utf8')); } catch { return dflt; } };
const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);

/** `dauVao` của phiên bản hiện hành (hien-hanh.json → v<rev>/meta.json); chưa có / hỏng → {}. */
export async function lastDauVao(dataRoot, duAn) {
  const dir = path.join(dataRoot, 'tiles', duAn);
  const ptr = await readJsonOr(path.join(dir, 'hien-hanh.json'), null);
  if (!Number.isInteger(ptr?.rev) || ptr.rev < 1) return {};
  const meta = await readJsonOr(path.join(dir, `v${ptr.rev}`, 'meta.json'), null);
  if (!isObj(meta?.dauVao)) return {};
  return Object.fromEntries(Object.entries(meta.dauVao).filter(([, v]) => Number.isFinite(v)));
}

/** Ghi JSON nguyên tử: tệp tạm cùng thư mục + rename (thử lại EPERM/EBUSY của Windows như store.mjs). */
export async function writeJsonAtomic(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    await fs.writeFile(tmp, JSON.stringify(value, null, 2));
    await renameWithRetry(tmp, file);
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

/**
 * Ghi data/tiles/<duAn>/trang-thai.json = value (+ `chuaCoBan: true` khi chưa có phiên bản công bố nào, tức chưa có hien-hanh.json —
 * /3d/<duAn>/ còn 404 nên trang sửa đọc cờ này). Hai nơi ghi: worker (lúc lấy được khoá và lúc xong) và lịch dựng của máy chủ (lúc
 * xếp lịch, và lúc worker chết không kịp báo). Mỗi lần ghi là tệp tạm + rename nên người đọc không bao giờ thấy tệp dở; hai bên ghi
 * cùng lúc thì bên ghi sau thắng — chấp nhận: đó chỉ là dòng trạng thái, lần ghi kế tiếp của worker sửa lại.
 */
export async function writeTrangThai(dataRoot, duAn, value) {
  const dir = path.join(dataRoot, 'tiles', duAn);
  const coBan = await fs.stat(path.join(dir, 'hien-hanh.json')).then(() => true, () => false);
  await writeJsonAtomic(path.join(dir, 'trang-thai.json'), coBan ? value : { ...value, chuaCoBan: true });
}

const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// đường dẫn tuyệt đối còn lại: ổ đĩa Windows (C:\… C:/…), UNC (\\máy\…), POSIX (/…) không đứng sau chữ/số/./~/-/>/: (tránh
// a/b tương đối, 3/4, phần đuôi sau <…>, và http://)
const ABS_WIN = /(?<![\p{L}\p{N}_])[A-Za-z]:[\\/][^\s'"`<>|,;()]*/gu;
const ABS_UNC = /\\\\[^\s'"`<>|,;()\\]+\\[^\s'"`<>|,;()]*/gu;
const ABS_POSIX = /(?<![\p{L}\p{N}_.~>:\\/-])\/[^\s'"`<>|,;()/][^\s'"`<>|,;()]*/gu;
// URL file: mọi dạng (file:///usr/…, file:///E:/…, file://máy/chia-sẻ/…) → bỏ cả URL (ABS_POSIX không bắt vì đứng sau ':' / '/')
const FILE_URL = /file:\/\/[^\s'"`<>|,;()]*/giu;
// đường dẫn tuyệt đối trong nháy (dạng `open '…'` của Node): thay tới nháy đóng → đường dẫn có khoảng trắng không lộ phần đuôi
const QUOTED_ABS = /(['"`])(?:file:\/\/|[A-Za-z]:[\\/]|\\\\|\/)[^'"`\r\n]*\1/giu;
// đường dẫn không nháy có khoảng trắng (C:\Program Files\nodejs\x.js): các mẫu trên dừng ở khoảng trắng, còn ' Files\nodejs\x.js'
// → nuốt tiếp mọi từ liền sau '<…>' (cách bằng khoảng trắng) có chứa '\' hoặc '/'. Có thể nuốt thừa một từ như 'và/hoặc' đứng
// ngay sau đường dẫn — chấp nhận (thừa an toàn hơn lộ).
const TAIL = /<…>(?:[ \t]+[^\s'"`<>]*[\\/][^\s'"`<>]*)+/gu;

/**
 * Làm sạch `loi` trước khi ra trang-thai.json (danh mục /3d/ công khai nó): mọi gốc trong `roots` (dataRoot, cwd… — cả dạng '/' lẫn
 * '\', không phân biệt hoa thường) và mọi đường dẫn tuyệt đối khác (kể cả URL file:, đường dẫn trong nháy tới nháy đóng, phần
 * đuôi có khoảng trắng của đường dẫn không nháy) → '<…>'; cắt còn MAX_LOI ký tự SAU khi thay. null/undefined → null; kiểu
 * khác → String. Thông điệp đầy đủ vẫn ở nhat-ky-dung.jsonl (chỉ đọc được trên máy chủ).
 */
export function sanitizeLoi(msg, roots = []) {
  if (msg == null) return null;
  let s = typeof msg === 'string' ? msg : String(msg);
  const rs = [...new Set(roots.filter(r => typeof r === 'string' && r.length > 1).map(r => path.resolve(r)))]
    .flatMap(r => [r, r.replace(/\\/g, '/'), r.replace(/\//g, '\\')])
    .map(r => r.replace(/[\\/]+$/, ''))
    .filter(r => r.length > 2) // bỏ gốc ổ đĩa trần ('C:') và '/'
    .sort((a, b) => b.length - a.length);
  for (const r of new Set(rs)) s = s.replace(new RegExp(escRe(r), 'gi'), '<…>');
  s = s.replace(QUOTED_ABS, '$1<…>$1').replace(FILE_URL, '<…>');
  s = s.replace(ABS_UNC, '<…>').replace(ABS_WIN, '<…>').replace(ABS_POSIX, '<…>').replace(TAIL, '<…>');
  return s.length > MAX_LOI ? s.slice(0, MAX_LOI - 1) + '…' : s;
}
