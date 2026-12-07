// Trạng thái bản xem công khai cho trang sửa (spec §5.7): GET /api/du-an/<id>/ban-xem → chỉ đọc.
//   { rev: số|null, ngayDung: chuỗi|null, dangDung: bool, loi: chuỗi|null, chuaCoBan: bool }
// Lấy từ data/tiles/<id>/hien-hanh.json (rev, ngayDung) và trang-thai.json (dangDung, loi). Khác /3d/<id>/ (danh mục): danh mục 404 khi
// chưa công bố lần nào hoặc khi người gọi không có quyền công khai — cả hai là thường ngày của trang sửa. Tuyến này KHÔNG trả khoá, đường
// dẫn, danh sách lớp hay quyền; `loi` do bộ dựng làm sạch trước khi ghi, ở đây chỉ cắt còn MAX_LOI ký tự (phòng thủ thêm).
// An toàn đường dẫn: id qua ID_RE của store ([a-z0-9-], không có '.', '/', '\') và phải là dự án có thật (du-an/<id>/ là thư mục) rồi mới
// ghép `<tilesRoot>/<id>/<tên cố định>.json`; chỉ đọc đúng hai tệp, mỗi tệp ≤ 64 KB, rồi lấy từng trường theo kiểu — không trả nguyên
// nội dung tệp. Thư mục tile là symlink thì cũng chỉ đọc hai tên cố định đó và chỉ lộ năm trường trên.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ID_RE, StoreError } from '../store.mjs';
import { MAX_LOI } from './io.mjs';

const MAX_FILE = 64 * 1024;
const MAX_NGAY = 64;

async function readJsonOpt(file) {
  try {
    const st = await fsp.stat(file);
    if (!st.isFile() || st.size > MAX_FILE) return null;
    const v = JSON.parse(await fsp.readFile(file, 'utf8'));
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null; // thiếu / hỏng / không đọc được: coi như không có
  }
}

export function statusRoutes(ctx, { tilesRoot } = {}) {
  if (!tilesRoot) throw new TypeError('statusRoutes cần tilesRoot');
  const { store, sendJson } = ctx;
  const root = path.resolve(tilesRoot);

  async function ban(duAn) {
    const [ptr, tt] = await Promise.all([
      readJsonOpt(path.join(root, duAn, 'hien-hanh.json')),
      readJsonOpt(path.join(root, duAn, 'trang-thai.json')),
    ]);
    const rev = Number.isInteger(ptr?.rev) && ptr.rev > 0 ? ptr.rev : null;
    const ngayDung = rev !== null && typeof ptr.ngayDung === 'string' ? ptr.ngayDung.slice(0, MAX_NGAY) : null;
    return {
      rev,
      ngayDung,
      dangDung: tt?.dangDung === true,
      loi: typeof tt?.loi === 'string' && tt.loi ? tt.loi.slice(0, MAX_LOI) : null,
      chuaCoBan: rev === null,
    };
  }

  return [{
    method: 'GET',
    match: s => s.length === 4 && s[0] === 'api' && s[1] === 'du-an' && s[3] === 'ban-xem',
    handler: async (req, res, c, s) => {
      const id = s[2];
      if (typeof id !== 'string' || !ID_RE.test(id)) throw new StoreError('BAD_ID', `id không hợp lệ: ${id}`);
      const st = await store.statPath(`du-an/${id}`);
      if (!st?.isDirectory()) throw new StoreError('NOT_FOUND', `không có dự án ${id}`);
      return sendJson(req, res, 200, await ban(id));
    },
  }];
}
