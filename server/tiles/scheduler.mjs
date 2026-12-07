// Lịch dựng tile tự động (spec 5.4). Thuần: mọi việc với đĩa / tiến trình con do người gọi tiêm vào (server/index.mjs nối `run` với
// worker chạy bằng fork) — module này không import publish.mjs hay node:child_process, chạy được với hẹn giờ giả trong test.
//
// Quy tắc:
// - touch(relPath): `du-an/<id>/…` (id theo ID_RE của store) → dự án <id>; `mo-hinh/thu-vien.json` → mọi dự án (listProjects);
//   còn lại (kể cả `mo-hinh/<sha>.glb`, đường dẫn rác) → bỏ qua.
// - Gộp: mỗi touch đặt lại hẹn giờ `quietMs` của dự án; sửa liên tục không làm hoãn mãi — tính từ touch ĐẦU của đợt, quá `maxWaitMs`
//   (mặc định 10 × quietMs) thì chạy luôn.
// - Mỗi dự án tối đa một `run` cùng lúc; hẹn giờ đến hạn khi dự án đang chạy → đúng MỘT lần chạy thêm ngay sau khi xong.
// - Toàn lịch tối đa MỘT `run` cùng lúc (mọi dự án chung một hàng FIFO): VPS dùng chung, mỗi lần dựng là một tiến trình con nặng
//   (vài trăm MB). Dự án đang chờ trong hàng mà bị touch tiếp → giữ nguyên chỗ (lúc chạy nó đọc tệp mới nhất).
// - run → { loi: DANG_DUNG } (khoá đang bị nơi khác giữ, vd. lệnh tay): không tính là lỗi, hẹn lại sau `quietMs`.
// - run ném lỗi / trả { loi } khác: ghi log một lần, lịch vẫn sống. Không tự chạy lại ngay; touch sau đó (sửa thật) chạy như thường;
//   poll gặp dự án vẫn cũ (meta.dauVao lệch) chỉ thử lại khi lần hỏng gần nhất đã cách ≥ pollMs → tối đa một lần thử lại tự động
//   mỗi pollMs cho mỗi dự án (lỗi dai dẳng không thành vòng lặp nóng). Lần chạy thành công xoá dấu hỏng.
// - poll(): mọi dự án đang rảnh (không hẹn, không chờ, không chạy) có inputs ≠ last (khác khoá hoặc giá trị; last rỗng = chưa có
//   bản công bố) → lên lịch như touch (gộp, không chạy ngay).
// - start(): poll ngay một lần (máy chủ khởi động lại thì dựng mọi thứ đã cũ) và mỗi pollMs; stop(): huỷ mọi hẹn giờ + hàng chờ,
//   touch/poll sau đó không làm gì (lần chạy dở tự xong — người gọi giết tiến trình con nếu cần).
// - onPending(duAn): gọi khi dự án có lịch mới (chưa có hẹn giờ / chưa trong hàng), và sau mỗi lần chạy mà dự án vẫn còn lịch
//   (server ghi trang-thai.json { dangDung: true } ở đây để trang sửa hiện "đang cập nhật" suốt thời gian chờ + dựng).
// - run → undefined | { rev } = thành công.
import { ID_RE } from '../store.mjs';
import { DANG_DUNG } from './io.mjs';

const sameInputs = (a, b) => {
  const ka = Object.keys(a ?? {}), kb = Object.keys(b ?? {});
  return ka.length > 0 && ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && a[k] === b[k]);
};

export function createScheduler({
  run, inputs, last, listProjects,
  quietMs = 90_000, pollMs = 300_000, maxWaitMs = 10 * quietMs,
  setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now,
  log = () => {}, onPending = () => {},
} = {}) {
  const projects = new Map(); // duAn → { timer, firstAt, queued, running, rerun }
  const failedAt = new Map(); // duAn → thời điểm lần chạy hỏng gần nhất
  const queue = [];
  let busy = false, stopped = false, started = false, pollTimer = null, polls = 0;
  let waiters = [];

  const state = id => {
    let s = projects.get(id);
    if (!s) { s = { timer: null, firstAt: null, queued: false, running: false, rerun: false }; projects.set(id, s); }
    return s;
  };
  const isFree = s => !s || (!s.timer && !s.queued && !s.running);
  const isIdle = () => !busy && !queue.length && polls === 0 && [...projects.values()].every(s => !s.timer);
  const checkIdle = () => {
    if (!isIdle()) return;
    const w = waiters; waiters = [];
    for (const r of w) r();
  };
  const safe = (fn, ...a) => { try { fn(...a); } catch (e) { log(`[3d] lịch dựng: ${e?.message ?? e}`); } };

  function arm(id, delay) {
    const s = state(id);
    if (s.timer) clearTimer(s.timer);
    s.timer = setTimer(() => fire(id), Math.max(0, delay));
  }

  function schedule(id) {
    if (stopped) return;
    const s = state(id);
    if (s.queued) return;
    if (!s.timer) safe(onPending, id);
    if (s.firstAt == null) s.firstAt = now();
    arm(id, Math.min(quietMs, s.firstAt + maxWaitMs - now()));
  }

  function fire(id) {
    const s = state(id);
    s.timer = null;
    s.firstAt = null;
    if (stopped) return;
    if (s.running) s.rerun = true;
    else enqueue(id);
    checkIdle();
  }

  function enqueue(id) {
    const s = state(id);
    if (s.queued) return;
    s.queued = true;
    queue.push(id);
    pump();
  }

  function pump() {
    if (busy || stopped || !queue.length) return;
    const id = queue.shift();
    const s = state(id);
    s.queued = false;
    s.running = true;
    busy = true;
    let r, err, threw = false;
    Promise.resolve()
      .then(() => run(id))
      .then(v => { r = v; }, e => { threw = true; err = e; })
      .then(() => {
        s.running = false;
        busy = false;
        if (threw) {
          failedAt.set(id, now());
          log(`[3d] dựng ${id} lỗi: ${err?.message ?? err}`);
        } else if (typeof r?.loi === 'string') {
          if (r.loi === DANG_DUNG) {
            // khoá do nơi khác giữ: hẹn lại sau quietMs (không tính là hỏng, không chạy ngay)
            s.rerun = false;
            log(`[3d] ${id}: ${DANG_DUNG} ở nơi khác — thử lại sau ${quietMs} ms`);
            if (!stopped) { s.firstAt = null; arm(id, quietMs); }
          } else {
            failedAt.set(id, now());
            log(`[3d] dựng ${id} lỗi: ${r.loi}`);
          }
        } else {
          failedAt.delete(id);
        }
        if (s.rerun && !stopped) { s.rerun = false; enqueue(id); }
        // còn lịch sau lần chạy này: worker vừa ghi dangDung: false → báo lại "đang chờ"
        if (!stopped && (s.timer || s.queued)) safe(onPending, id);
        pump();
        checkIdle();
      });
  }

  function touch(relPath) {
    if (stopped) return;
    const p = String(relPath ?? '').replace(/\\/g, '/');
    const seg = p.split('/');
    if (seg[0] === 'du-an' && seg.length >= 3 && ID_RE.test(seg[1]) && seg[2] !== '') { schedule(seg[1]); return; }
    if (p === 'mo-hinh/thu-vien.json') {
      polls++;
      Promise.resolve()
        .then(() => listProjects())
        .then(ids => { for (const id of ids ?? []) if (typeof id === 'string' && ID_RE.test(id)) schedule(id); },
          e => log(`[3d] lịch dựng: không liệt kê được dự án: ${e?.message ?? e}`))
        .finally(() => { polls--; checkIdle(); });
    }
  }

  async function poll() {
    if (stopped) return;
    polls++;
    try {
      let ids;
      try { ids = await listProjects(); } catch (e) { log(`[3d] lịch dựng: không liệt kê được dự án: ${e?.message ?? e}`); return; }
      for (const id of ids ?? []) {
        if (stopped) return;
        if (typeof id !== 'string' || !ID_RE.test(id) || !isFree(projects.get(id))) continue;
        let a, b;
        try { [a, b] = await Promise.all([inputs(id), last(id)]); } catch (e) { log(`[3d] lịch dựng: không so được đầu vào ${id}: ${e?.message ?? e}`); continue; }
        if (sameInputs(a, b)) continue;
        const f = failedAt.get(id);
        if (f != null && now() - f < pollMs) continue; // vừa hỏng: chờ đủ pollMs mới thử lại
        if (isFree(projects.get(id))) schedule(id);
      }
    } finally {
      polls--;
      checkIdle();
    }
  }

  function tick() {
    pollTimer = null;
    poll().catch(e => log(`[3d] lịch dựng: poll hỏng: ${e?.message ?? e}`)).finally(() => {
      if (!stopped) pollTimer = setTimer(tick, pollMs);
    });
  }

  function start() {
    if (started || stopped) return;
    started = true;
    tick();
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    if (pollTimer) { clearTimer(pollTimer); pollTimer = null; }
    for (const s of projects.values()) {
      if (s.timer) { clearTimer(s.timer); s.timer = null; }
      s.queued = false;
      s.rerun = false;
    }
    queue.length = 0;
    checkIdle();
  }

  function idle() {
    return new Promise(resolve => { waiters.push(resolve); checkIdle(); });
  }

  return { touch, poll, start, stop, idle };
}
