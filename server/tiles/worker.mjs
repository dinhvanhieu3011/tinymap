// Điểm vào dựng tile (spec 5.4): CLI `node server/tiles/worker.mjs --du-an <id> [--data <dir>]` hoặc tiến trình con (fork).
// Thư mục dữ liệu mặc định: SABAN_DATA (rỗng = không đặt) hoặc `data`. In một dòng tóm tắt ra stdout; nhật ký dựng ra stderr.
// Ghi data/tiles/<duAn>/trang-thai.json: { dangDung: true, batDau } khi bắt đầu, { dangDung: false, loi, rev, ketThuc } khi xong —
// CHỈ khi lấy được khoá dựng (lần dựng đang giữ khoá sở hữu tệp này; không lấy được khoá → thoát 1, không đụng trang-thai.json).
// `loi` trong trang-thai.json đã qua sanitizeLoi (danh mục /3d/ công khai nó: không lộ đường dẫn máy chủ, tối đa 300 ký tự); thông
// điệp đầy đủ ở nhat-ky-dung.jsonl và stdout. Chưa có phiên bản công bố → thêm `chuaCoBan: true` (writeTrangThai).
// Dọn `.tmp-*` còn sót do buildProject làm, bên trong khoá.
// Thoát 0 khi công bố được, 1 khi lỗi; chạy dưới fork thì gửi { rev } | { loi } trước khi thoát.
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { buildProject } from './publish.mjs';
import { writeTrangThai, sanitizeLoi } from './io.mjs';
import { ID_RE } from '../store.mjs';

const fmtMb = b => (b / 1048576).toFixed(1) + ' MB';

async function writeStatus(dataRoot, duAn, value) {
  try { await writeTrangThai(dataRoot, duAn, value); } catch (e) { console.error(`không ghi được trang-thai.json: ${e.message}`); }
}

async function main(argv) {
  let args;
  try {
    args = parseArgs({ args: argv, options: { 'du-an': { type: 'string' }, data: { type: 'string' } } }).values;
  } catch (e) {
    return { loi: e.message };
  }
  const duAn = args['du-an'];
  if (!duAn || !ID_RE.test(duAn)) return { loi: 'dùng: node server/tiles/worker.mjs --du-an <id> [--data <dir>]' };
  const dataRoot = args.data || process.env.SABAN_DATA || 'data';
  let locked = false;
  let r;
  try {
    r = await buildProject({
      dataRoot, duAn, log: m => console.error(m),
      hooks: { onLocked: async () => { locked = true; await writeStatus(dataRoot, duAn, { dangDung: true, batDau: new Date().toISOString() }); } },
    });
  } catch (e) {
    r = { loi: e?.message ?? String(e) }; if (process.env.TILES_STACK) console.error(e?.stack);
  }
  if (locked) await writeStatus(dataRoot, duAn, { dangDung: false, loi: sanitizeLoi(r.loi, [dataRoot, process.cwd()]), rev: r.rev ?? null, ketThuc: new Date().toISOString() });
  if (r.loi) return r;
  // đã công bố: tóm tắt hỏng không làm lần dựng thất bại
  try {
    const meta = JSON.parse(await fs.readFile(path.join(r.dir, 'meta.json'), 'utf8'));
    const lops = Object.entries(meta.layers).map(([l, x]) => `${l} ${fmtMb(x.bytes)}/${x.files} tệp`).join(', ');
    const peak = process.resourceUsage().maxRSS * 1024;
    console.log(`${duAn}: v${r.rev} — ${(meta.thoiGianMs / 1000).toFixed(1)} s, RSS đỉnh ${fmtMb(peak)}; ${lops}; bỏ ${meta.boQua} chỗ đặt; cảnh báo ${meta.canhBao.length}`);
  } catch (e) {
    console.log(`${duAn}: v${r.rev} (không đọc được meta.json để tóm tắt: ${e.message})`);
  }
  return { rev: r.rev };
}

const send = msg => new Promise(resolve => {
  if (typeof process.send !== 'function') { resolve(); return; }
  process.send(msg, () => resolve());
});

let result;
try {
  result = await main(process.argv.slice(2));
} catch (e) {
  result = { loi: e?.message ?? String(e) }; if (process.env.TILES_STACK) console.log(e?.stack);
}
if (result.loi) console.log(`lỗi: ${result.loi}`);
await send(result.loi ? { loi: result.loi } : { rev: result.rev });
process.exitCode = result.loi ? 1 : 0;
if (typeof process.disconnect === 'function' && process.connected) process.disconnect();
