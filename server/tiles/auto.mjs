// Dựng tile tự động trong máy chủ (spec 5.4): nối lịch dựng (scheduler.mjs) với worker chạy trong tiến trình con.
// Chỉ import module nhẹ (built-in + scheduler/io) — máy chủ không nạp three / gltf-transform; mọi việc dựng nằm trong tiến trình con.
//
// - Tối đa MỘT tiến trình con trên toàn máy chủ: hàng FIFO chung nằm trong scheduler (một `run` cùng lúc cho mọi dự án), và `run`
//   ở đây chỉ trả kết quả sau khi tiến trình con đã thoát hẳn (kể cả khi bị giết vì quá giờ) → không bao giờ có hai worker sống.
// - Tiến trình con: `--max-old-space-size=1024` (heap V8 tối đa 1 GB — lần dựng chạy hoang không chiếm hết VPS dùng chung),
//   os.setPriority(pid, 10) (ưu tiên thấp, như `nice 10`; hệ không hỗ trợ / không được phép → bỏ qua), trần thời gian
//   `timeoutMs` (mặc định 20 phút) rồi SIGKILL.
// - trang-thai.json: { dangDung: true, batDau } ghi ngay khi dự án vào lịch (onPending) để trang sửa hiện "đang cập nhật" suốt thời
//   gian chờ + dựng; worker ghi khi lấy được khoá và khi xong. Worker chết không kịp báo / quá giờ → ghi ở đây
//   { dangDung: false, loi: 'worker …' } (thông điệp cố định, không có đường dẫn). Worker báo { loi } → không ghi gì thêm (worker đã ghi
//   bản đã làm sạch; với 'đang dựng' giữ nguyên dangDung: true). Ghi nguyên tử, bên ghi sau thắng (xem io.mjs writeTrangThai).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createScheduler } from './scheduler.mjs';
import { inputMtimes, lastDauVao, writeTrangThai } from './io.mjs';

export const WORKER_TIMEOUT_MS = 20 * 60_000;
export const WORKER_EXEC_ARGV = Object.freeze(['--max-old-space-size=1024']);
export const WORKER_NICE = 10;
const SRC_WORKER = fileURLToPath(new URL('./worker.mjs', import.meta.url));

/**
 * Điểm vào worker: `<distRoot>/tiles-worker.mjs` (bản đóng gói của task 13) nếu có, ngược lại `server/tiles/worker.mjs` (mã nguồn).
 * `exists` chỉ cho test.
 */
export function resolveWorkerEntry(distRoot, { exists = fs.existsSync, srcWorker = SRC_WORKER } = {}) {
  if (distRoot) {
    const bundled = path.resolve(distRoot, 'tiles-worker.mjs');
    if (exists(bundled)) return bundled;
  }
  return srcWorker;
}

const validMsg = m => m != null && typeof m === 'object' && (Number.isInteger(m.rev) || typeof m.loi === 'string');

/**
 * Chạy worker cho `duAn` trong tiến trình con (fork `entry --du-an <duAn> --data <dataRoot>`).
 * → { promise, kill() }. promise → { rev } | { loi } (tin nhắn đầu tiên của worker) — hoặc, khi worker không báo gì:
 * { loi: 'worker thoát mã N', khongBao: true } / { loi: 'worker quá thời gian', khongBao: true } / { loi: 'không chạy được worker', khongBao: true }.
 * Luôn resolve SAU khi tiến trình con đã thoát. stdout/stderr của worker chuyển qua `log` (tiền tố `[3d] <duAn>:`).
 */
export function forkWorker(entry, duAn, {
  dataRoot, timeoutMs = WORKER_TIMEOUT_MS, execArgv = WORKER_EXEC_ARGV, nice = WORKER_NICE,
  setPriority = os.setPriority, forkImpl = fork, log = () => {},
} = {}) {
  let child, timer = null, timedOut = false, settled = false;
  let resolveP;
  const promise = new Promise(r => { resolveP = r; });
  const done = v => { if (settled) return; settled = true; if (timer) clearTimeout(timer); resolveP(v); };
  try {
    child = forkImpl(entry, ['--du-an', duAn, '--data', path.resolve(dataRoot)], {
      execArgv: [...execArgv], stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
    });
  } catch (e) {
    log(`[3d] ${duAn}: không chạy được worker: ${e?.code ?? e?.message ?? e}`);
    done({ loi: 'không chạy được worker', khongBao: true });
    return { promise, kill() {} };
  }
  let msg = null;
  child.on('message', m => { if (!msg && validMsg(m)) msg = m.loi !== undefined ? { loi: m.loi } : { rev: m.rev }; });
  for (const s of [child.stdout, child.stderr]) {
    if (!s) continue;
    let buf = '';
    s.setEncoding('utf8');
    s.on('data', d => {
      buf += d;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (const l of lines) if (l) log(`[3d] ${duAn}: ${l}`);
    });
    s.on('end', () => { if (buf) log(`[3d] ${duAn}: ${buf}`); buf = ''; });
  }
  child.on('error', e => {
    log(`[3d] ${duAn}: worker lỗi: ${e?.code ?? e?.message ?? e}`);
    // spawn hỏng: không có 'exit' → kết thúc ở đây
    if (child.pid === undefined) done({ loi: 'không chạy được worker', khongBao: true });
  });
  child.on('exit', (code, signal) => {
    if (timedOut) done({ loi: 'worker quá thời gian', khongBao: true });
    else if (msg) done(msg);
    else done({ loi: `worker thoát mã ${code ?? signal}`, khongBao: true });
  });
  if (child.pid !== undefined) {
    try { setPriority(child.pid, nice); } catch { /* không hỗ trợ / không được phép: chạy ưu tiên thường */ }
  }
  if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timer = setTimeout(() => { timedOut = true; log(`[3d] ${duAn}: worker quá ${timeoutMs} ms — giết`); child.kill('SIGKILL'); }, timeoutMs);
  }
  return {
    promise,
    kill() { if (!settled && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); },
  };
}

/**
 * Bộ dựng tự động của máy chủ: scheduler + worker tiến trình con + trang-thai.json.
 * `store`: createStore của máy chủ (listProjects). `run(duAn)`: thay worker thật (test). Các tuỳ chọn còn lại chuyển cho
 * createScheduler / forkWorker.
 * → { scheduler, touch(relPath), start(), stop(), idle() }. stop(): dừng lịch và giết worker đang chạy (nếu có).
 */
export function createTilesAuto({
  dataRoot, distRoot, store, log = console.error, run, quietMs, pollMs, timeoutMs,
  resolveEntry = resolveWorkerEntry, setTimer, clearTimer,
} = {}) {
  let live = null; // { kill } của worker đang chạy
  const status = (duAn, value) => writeTrangThai(dataRoot, duAn, value).catch(e => log(`[3d] ${duAn}: không ghi được trang-thai.json: ${e?.code ?? e?.message}`));

  async function forkRun(duAn) {
    const h = forkWorker(resolveEntry(distRoot), duAn, { dataRoot, timeoutMs, log });
    live = h;
    try { return await h.promise; } finally { if (live === h) live = null; }
  }

  async function runOne(duAn) {
    const r = await (run ?? forkRun)(duAn);
    if (r?.khongBao) await status(duAn, { dangDung: false, loi: r.loi, rev: null, ketThuc: new Date().toISOString() });
    return r;
  }

  const scheduler = createScheduler({
    run: runOne,
    inputs: duAn => inputMtimes(dataRoot, duAn),
    last: duAn => lastDauVao(dataRoot, duAn),
    listProjects: async () => (await store.listProjects()).map(p => p.id),
    onPending: duAn => { status(duAn, { dangDung: true, batDau: new Date().toISOString() }); },
    log,
    ...(quietMs !== undefined ? { quietMs } : {}),
    ...(pollMs !== undefined ? { pollMs } : {}),
    ...(setTimer ? { setTimer } : {}),
    ...(clearTimer ? { clearTimer } : {}),
  });

  return {
    scheduler,
    touch: p => scheduler.touch(p),
    start: () => scheduler.start(),
    stop() { scheduler.stop(); live?.kill(); },
    idle: () => scheduler.idle(),
  };
}
