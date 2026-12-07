import { test } from 'node:test';
import assert from 'node:assert/strict';
import { banXemText, formatNgayDung } from '../src/saban/ban-xem.js';

const base = { rev: null, ngayDung: null, dangDung: false, loi: null, chuaCoBan: false };
const P = 'Bản xem công khai: ';

test('formatNgayDung: HH:MM dd/MM theo múi giờ chỉ định, 24 giờ', () => {
  assert.equal(formatNgayDung('2026-12-01T10:05:00.000Z', 'UTC'), '10:05 01/12');
  assert.equal(formatNgayDung('2026-12-01T10:05:00.000Z', 'Asia/Ho_Chi_Minh'), '17:05 01/12');
  assert.equal(formatNgayDung('2026-12-31T17:30:00.000Z', 'Asia/Ho_Chi_Minh'), '00:30 01/01'); // qua nửa đêm: 00, không 24
  assert.equal(formatNgayDung('2026-03-09T00:00:00.000Z', 'UTC'), '00:00 09/03');
  assert.equal(formatNgayDung('không phải ngày', 'UTC'), null);
  assert.equal(formatNgayDung(null, 'UTC'), null);
  assert.equal(formatNgayDung(123, 'UTC'), null);
});

test('đang cập nhật / đang dựng lần đầu', () => {
  assert.deepEqual(banXemText({ ...base, rev: 2, ngayDung: '2026-12-01T10:05:00Z', dangDung: true }), { text: P + 'đang cập nhật…', title: null, hidden: false });
  assert.deepEqual(banXemText({ ...base, dangDung: true, chuaCoBan: true }), { text: P + 'đang dựng lần đầu…', title: null, hidden: false });
});

test('lỗi dựng: chữ cố định, loi nằm ở title (đã gọn)', () => {
  const r = banXemText({ ...base, rev: 1, ngayDung: '2026-12-01T10:05:00Z', loi: 'validator báo\nlỗi' });
  assert.equal(r.text, P + 'lỗi dựng — xem nhật ký');
  assert.equal(r.title, 'validator báo lỗi');
  assert.equal(r.hidden, false);
  assert.equal(banXemText({ ...base, loi: 'x'.repeat(900) }).title.length, 300);
  assert.equal(banXemText({ ...base, loi: '\n\n' }).title, null);
});

test('loi chứa HTML: chữ không bị đổi (nơi gắn vào DOM dùng textContent/title) và text không chứa loi', () => {
  const loi = '<img src=x onerror=alert(1)>"&';
  const r = banXemText({ ...base, loi });
  assert.equal(r.title, loi); // nguyên văn: an toàn vì chỉ gắn bằng setAttribute('title')
  assert.ok(!r.text.includes('<'));
});

test('dangDung thắng loi cũ; loi thắng bản có sẵn', () => {
  assert.equal(banXemText({ ...base, dangDung: true, loi: 'cũ' }).text, P + 'đang cập nhật…');
});

test('có bản: cập nhật lúc HH:MM dd/MM; thiếu ngày → đã có bản dựng', () => {
  assert.equal(banXemText({ ...base, rev: 4, ngayDung: '2026-12-01T10:05:00Z' }, { timeZone: 'UTC' }).text, P + 'cập nhật lúc 10:05 01/12');
  assert.equal(banXemText({ ...base, rev: 4, ngayDung: null }).text, P + 'đã có bản dựng');
  assert.equal(banXemText({ ...base, rev: 4, ngayDung: 'rác' }).text, P + 'đã có bản dựng');
});

test('chưa có bản dựng', () => {
  assert.deepEqual(banXemText({ ...base, chuaCoBan: true }), { text: P + 'chưa có bản dựng', title: null, hidden: false });
});

test('lỗi mạng / dữ liệu lạ → ẩn', () => {
  assert.deepEqual(banXemText({ rev: null, ngayDung: null, dangDung: false, loi: null, chuaCoBan: null, loiMang: true }), { text: '', title: null, hidden: true });
  assert.equal(banXemText(null).hidden, true);
  assert.equal(banXemText(undefined).hidden, true);
  assert.equal(banXemText({ ...base }).hidden, true);
});
