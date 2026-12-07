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
 * status: kết quả getTileStatus. → { text, title, hidden }. Thứ tự ưu tiên: lỗi mạng (ẩn) > đang dựng > lỗi dựng > có bản > chưa có bản.
 * `timeZone`: chỉ để test cho xác định (mặc định múi giờ địa phương).
 */
export function banXemText(status, { timeZone } = {}) {
  const s = status && typeof status === 'object' ? status : {};
  const out = (text, title = null) => ({ text: PREFIX + text, title, hidden: false });
  if (s.loiMang) return { text: '', title: null, hidden: true };
  if (s.dangDung) return out(s.chuaCoBan ? 'đang dựng lần đầu…' : 'đang cập nhật…');
  if (typeof s.loi === 'string' && s.loi) return out('lỗi dựng — xem nhật ký', cleanTitle(s.loi) || null);
  if (s.rev != null) {
    const when = formatNgayDung(s.ngayDung, timeZone);
    return out(when ? `cập nhật lúc ${when}` : 'đã có bản dựng');
  }
  if (s.chuaCoBan) return out('chưa có bản dựng');
  return { text: '', title: null, hidden: true };
}
