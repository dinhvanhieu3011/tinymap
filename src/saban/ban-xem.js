// Dòng trạng thái "Bản xem công khai" ở trang sửa (task 12): chữ hiển thị từ kết quả getTileStatus. Thuần — không DOM.
// Chữ trả về là văn bản thường: nơi gắn vào DOM phải dùng textContent / setAttribute('title', …), không innerHTML.

const PREFIX = 'Bản xem công khai: ';
const MAX_TITLE = 300;

/** ISO → "HH:MM dd/MM" theo múi giờ `timeZone` (mặc định: múi giờ của trình duyệt/máy). Sai ngày → null. */
export function formatNgayDung(iso, timeZone) {
  if (typeof iso !== 'string') return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const parts = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', hourCycle: 'h23', ...(timeZone ? { timeZone } : {}) })
    .formatToParts(new Date(t));
  const g = type => parts.find(p => p.type === type)?.value ?? '';
  return `${g('hour')}:${g('minute')} ${g('day')}/${g('month')}`;
}

// bỏ ký tự điều khiển (kể cả xuống dòng) khỏi chú thích; cắt độ dài
const cleanTitle = s => String(s).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, MAX_TITLE);

/**
 * status: kết quả getTileStatus. → { text, title, hidden, kieu } (kieu: 'dang' | 'loi' | 'ok' | 'chua' | null khi ẩn). Thứ tự ưu tiên: lỗi mạng (ẩn) > đang dựng > lỗi dựng > có bản > chưa có bản.
 * `timeZone`: chỉ để test cho xác định (mặc định múi giờ địa phương).
 */
export function banXemText(status, { timeZone } = {}) {
  const s = status && typeof status === 'object' ? status : {};
  const out = (kieu, text, title = null) => ({ text: PREFIX + text, title, hidden: false, kieu });
  const an = { text: '', title: null, hidden: true, kieu: null };
  if (s.loiMang) return an;
  if (s.dangDung) return out('dang', s.chuaCoBan ? 'đang dựng lần đầu…' : 'đang cập nhật…');
  if (typeof s.loi === 'string' && s.loi) return out('loi', 'lỗi dựng — xem nhật ký', cleanTitle(s.loi) || null);
  if (s.rev != null) {
    const when = formatNgayDung(s.ngayDung, timeZone);
    return out('ok', when ? `cập nhật lúc ${when}` : 'đã có bản dựng');
  }
  if (s.chuaCoBan) return out('chua', 'chưa có bản dựng');
  return an;
}

/**
 * Vòng làm tươi trạng thái: hỏi ngay khi start, rồi mỗi `interval` ms khi trang đang hiện; ẩn thì ngừng, hiện lại thì hỏi ngay;
 * sau mỗi lần lưu (afterSave) hỏi lại sau `saveDelay` ms; ≥ `maxFails` lần liên tiếp loiMang thì giãn ra `slow` ms, thành công thì về
 * `interval`. Không bao giờ ném / để lời hứa bị từ chối trôi ra ngoài. Đổi dự án (start id khác) bỏ kết quả của dự án cũ.
 * Phụ thuộc truyền vào (fetchStatus, onStatus, isVisible, timers) để kiểm bằng Node với đồng hồ giả.
 */
export function createBanXemPoller({
  fetchStatus, onStatus, isVisible = () => true, timers = { set: (fn, ms) => setTimeout(fn, ms), clear: id => clearTimeout(id) }, // bọc: gọi setTimeout như phương thức của đối tượng khác → Illegal invocation
  interval = 15_000, slow = 60_000, saveDelay = 1_500, maxFails = 3,
} = {}) {
  let id = null, gen = 0, fails = 0, running = false, pending = false, pollTimer = null, saveTimer = null;
  const clearPoll = () => { if (pollTimer !== null) { timers.clear(pollTimer); pollTimer = null; } };
  const schedule = () => {
    clearPoll();
    if (id === null || !isVisible()) return;
    pollTimer = timers.set(() => { pollTimer = null; void run(); }, fails >= maxFails ? slow : interval);
  };
  async function run() {
    if (id === null || !isVisible()) return;
    if (running) { pending = true; return; }
    running = true;
    clearPoll();
    const my = gen;
    try {
      const st = await fetchStatus(id);
      if (my !== gen) return; // đã đổi dự án / dừng: bỏ kết quả cũ
      fails = st?.loiMang ? fails + 1 : 0;
      try { onStatus(st); } catch { /* giao diện hỏng không làm sập vòng */ }
    } catch {
      if (my === gen) fails += 1;
    } finally {
      // stop() đã đặt running=false và có thể đã có lượt mới (start đổi dự án) đang chạy: lượt cũ không được xoá cờ của lượt mới
      if (my === gen) running = false;
      if (my === gen) {
        if (pending) { pending = false; void run(); } else schedule();
      }
    }
  }
  return {
    start(duAn) {
      if (duAn === id) { void run(); return; }
      this.stop();
      id = duAn ?? null;
      void run();
    },
    stop() {
      gen += 1; id = null; fails = 0; pending = false; running = false;
      clearPoll();
      if (saveTimer !== null) { timers.clear(saveTimer); saveTimer = null; }
    },
    /** Hỏi ngay (nếu trang đang hiện). */
    refresh() { void run(); },
    /** Gọi sau mỗi lần lưu thành công: hỏi lại sau saveDelay (lần lưu liền nhau gộp thành một). */
    afterSave() {
      if (id === null) return;
      if (saveTimer !== null) timers.clear(saveTimer);
      saveTimer = timers.set(() => { saveTimer = null; void run(); }, saveDelay);
    },
    /** Gọi khi visibilityState đổi: hiện → hỏi ngay; ẩn → ngừng hẹn giờ. */
    visibilityChanged() { if (isVisible()) void run(); else clearPoll(); },
    get duAn() { return id; },
    get fails() { return fails; },
  };
}
