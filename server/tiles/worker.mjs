// Điểm vào dựng tile (spec 5.4): CLI `node server/tiles/worker.mjs --du-an <id> [--data <dir>]` hoặc tiến trình con (fork).
// Thư mục dữ liệu mặc định: SABAN_DATA hoặc `data`. In một dòng tóm tắt ra stdout; nhật ký dựng ra stderr.
// Ghi data/tiles/<duAn>/trang-thai.json: { dangDung: true, batDau } khi bắt đầu, { dangDung: false, loi, rev, ketThuc } khi xong.
// Thoát 0 khi công bố được, 1 khi lỗi; chạy dưới fork thì gửi { rev } | { loi } trước khi thoát.
import path from 'node:path';
import { parseArgs } from 'node:util';
import { buildProject, cleanTmp, writeJsonAtomic } from './publish.mjs';
import { ID_RE } from '../store.mjs';

const fmtMb = b => (b / 1048576).toFixed(1) + ' MB';

async function writeStatus(file, value) {
  try { await writeJsonAtomic(file, value); } catch (e) { console.error(`không ghi được ${file}: ${e.message}`); }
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
  const dataRoot = args.data ?? process.env.SABAN_DATA ?? 'data';
  const tilesDir = path.join(dataRoot, 'tiles', duAn);
  const status = path.join(tilesDir, 'trang-thai.json');
  for (const n of await cleanTmp(tilesDir)) console.error(`dọn ${n} còn sót`);
  await writeStatus(status, { dangDung: true, batDau: new Date().toISOString() });
  let r;
  try {
    r = await buildProject({ dataRoot, duAn, log: m => console.error(m) });
  } catch (e) {
    r = { loi: e?.message ?? String(e) };
  }
  await writeStatus(status, { dangDung: false, loi: r.loi ?? null, rev: r.rev ?? null, ketThuc: new Date().toISOString() });
  if (r.loi) return r;
  const meta = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(r.dir, 'meta.json'), 'utf8'));
  const lops = Object.entries(meta.layers).map(([l, x]) => `${l} ${fmtMb(x.bytes)}/${x.files} tệp`).join(', ');
  const peak = process.resourceUsage().maxRSS * 1024;
  console.log(`${duAn}: v${r.rev} — ${(meta.thoiGianMs / 1000).toFixed(1)} s, RSS đỉnh ${fmtMb(peak)}; ${lops}; bỏ ${meta.boQua} chỗ đặt; cảnh báo ${meta.canhBao.length}`);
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
  result = { loi: e?.message ?? String(e) };
}
if (result.loi) console.log(`lỗi: ${result.loi}`);
await send(result.loi ? { loi: result.loi } : { rev: result.rev });
process.exitCode = result.loi ? 1 : 0;
if (typeof process.disconnect === 'function' && process.connected) process.disconnect();
