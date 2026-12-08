import { test } from 'node:test';
import assert from 'node:assert/strict';
import { banXemText, formatNgayDung, createBanXemPoller } from '../src/saban/ban-xem.js';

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
  assert.deepEqual(banXemText({ ...base, rev: 2, ngayDung: '2026-12-01T10:05:00Z', dangDung: true }), { text: P + 'đang cập nhật…', title: null, hidden: false, kieu: 'dang' });
  assert.deepEqual(banXemText({ ...base, dangDung: true, chuaCoBan: true }), { text: P + 'đang dựng lần đầu…', title: null, hidden: false, kieu: 'dang' });
});

test('lỗi dựng: chữ cố định, loi nằm ở title (đã gọn)', () => {
  const r = banXemText({ ...base, rev: 1, ngayDung: '2026-12-01T10:05:00Z', loi: 'validator báo\nlỗi' });
  assert.equal(r.text, P + 'lỗi dựng — xem nhật ký');
  assert.equal(r.title, 'validator báo lỗi');
  assert.equal(r.hidden, false);
  assert.equal(r.kieu, 'loi');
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
  assert.deepEqual(banXemText({ ...base, chuaCoBan: true }), { text: P + 'chưa có bản dựng', title: null, hidden: false, kieu: 'chua' });
});

test('lỗi mạng / dữ liệu lạ → ẩn', () => {
  assert.deepEqual(banXemText({ rev: null, ngayDung: null, dangDung: false, loi: null, chuaCoBan: null, loiMang: true }), { text: '', title: null, hidden: true, kieu: null });
  assert.equal(banXemText(null).hidden, true);
  assert.equal(banXemText(undefined).hidden, true);
  assert.equal(banXemText({ ...base }).hidden, true);
});

// ---- createBanXemPoller: đồng hồ giả ----
function harness({ visible = true, ...opt } = {}) {
  let now = 0, seq = 0;
  const q = new Map();
  const timers = { set: (fn, ms) => { const id = ++seq; q.set(id, { fn, at: now + ms }); return id; }, clear: id => q.delete(id) };
  const h = { calls: [], seen: [], visible, answers: [], fail: false };
  h.advance = async ms => {
    const end = now + ms;
    for (;;) {
      const next = [...q.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      now = next[1].at; q.delete(next[0]); next[1].fn();
      await flush();
    }
    now = end;
  };
  const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  h.flush = flush;
  h.pending = () => q.size;
  h.poller = createBanXemPoller({
    fetchStatus: async id => { h.calls.push(id); if (h.fail) return { loiMang: true }; return h.answers.shift() ?? { rev: 1, loiMang: undefined }; },
    onStatus: s => h.seen.push(s),
    isVisible: () => h.visible, timers, ...opt,
  });
  return h;
}

test('poller: hỏi ngay khi start rồi mỗi 15 s; stop dừng hẳn', async () => {
  const h = harness();
  h.poller.start('mau'); await h.flush();
  assert.equal(h.calls.length, 1);
  await h.advance(14_999); assert.equal(h.calls.length, 1);
  await h.advance(1); assert.equal(h.calls.length, 2);
  await h.advance(30_000); assert.equal(h.calls.length, 4);
  h.poller.stop(); await h.advance(120_000);
  assert.equal(h.calls.length, 4);
  assert.equal(h.pending(), 0);
});

test('poller: trang ẩn thì ngừng; hiện lại thì hỏi ngay', async () => {
  const h = harness();
  h.poller.start('mau'); await h.flush();
  h.visible = false; h.poller.visibilityChanged();
  await h.advance(100_000); assert.equal(h.calls.length, 1);
  h.visible = true; h.poller.visibilityChanged(); await h.flush();
  assert.equal(h.calls.length, 2);
  await h.advance(15_000); assert.equal(h.calls.length, 3);
});

test('poller: sau mỗi lần lưu hỏi lại sau 1,5 s; lưu liền nhau gộp một', async () => {
  const h = harness();
  h.poller.start('mau'); await h.flush();
  await h.advance(5_000);
  h.poller.afterSave(); await h.advance(1_000); h.poller.afterSave();
  await h.advance(1_499); assert.equal(h.calls.length, 1);
  await h.advance(1); assert.equal(h.calls.length, 2);
});

test('poller: 3 lần loiMang liên tiếp → giãn 60 s; thành công → về 15 s', async () => {
  const h = harness();
  h.fail = true;
  h.poller.start('mau'); await h.flush();           // lần 1 (fails 1)
  await h.advance(15_000);                           // lần 2
  await h.advance(15_000);                           // lần 3 (fails 3)
  assert.equal(h.calls.length, 3);
  await h.advance(59_999); assert.equal(h.calls.length, 3);
  await h.advance(1); assert.equal(h.calls.length, 4);
  h.fail = false;
  await h.advance(60_000); assert.equal(h.calls.length, 5); // lần này thành công
  assert.equal(h.poller.fails, 0);
  await h.advance(15_000); assert.equal(h.calls.length, 6);
});

test('poller: đổi dự án bỏ kết quả cũ; fetchStatus ném / onStatus ném không làm trôi lời hứa', async () => {
  const h = harness();
  let release;
  const slowP = createBanXemPoller({
    fetchStatus: id => (id === 'a' ? new Promise(r => { release = () => r({ rev: 1 }); }) : Promise.resolve({ rev: 2 })),
    onStatus: s => h.seen.push(s.rev), isVisible: () => true,
    timers: { set: () => 1, clear: () => {} },
  });
  slowP.start('a'); slowP.start('b'); await h.flush();
  release(); await h.flush();
  assert.deepEqual(h.seen, [2]); // kết quả của 'a' bị bỏ

  const bad = createBanXemPoller({ fetchStatus: async () => { throw new Error('x'); }, onStatus: () => { throw new Error('y'); }, timers: { set: () => 1, clear: () => {} } });
  bad.start('a'); await h.flush(); // không có unhandledRejection (node:test sẽ làm hỏng test nếu có)
  assert.equal(bad.fails, 1);
});

test('poller: start cùng dự án không tạo thêm hẹn giờ', async () => {
  const h = harness();
  h.poller.start('mau'); await h.flush();
  h.poller.start('mau'); await h.flush();
  assert.equal(h.pending(), 1);
});

test('poller: hẹn giờ mặc định là setTimeout thật (không Illegal invocation)', async () => {
  const seen = [];
  const p = createBanXemPoller({ fetchStatus: async () => ({ rev: 1 }), onStatus: s => seen.push(s), interval: 5 });
  p.start('mau');
  await new Promise(r => setTimeout(r, 60));
  p.stop();
  assert.ok(seen.length >= 3, `đã hỏi ${seen.length} lần`);
  const n = seen.length;
  await new Promise(r => setTimeout(r, 30));
  assert.equal(seen.length, n);
});

test('poller: stop → start(dự án mới) → lượt cũ xong muộn: không xoá cờ running của lượt mới, không chồng yêu cầu', async () => {
  const pend = {};
  const seen = [];
  let inflight = 0, maxInflight = 0;
  const p = createBanXemPoller({
    fetchStatus: id => { inflight++; maxInflight = Math.max(maxInflight, inflight); return new Promise(r => { pend[id] = () => { inflight--; r({ rev: id === 'a' ? 1 : 2 }); }; }); },
    onStatus: s => seen.push(s.rev), isVisible: () => true, timers: { set: () => 1, clear: () => {} },
  });
  p.start('a'); await Promise.resolve();
  p.stop();
  p.start('b'); await Promise.resolve();       // lượt của b đang bay
  pend.a(); for (let i = 0; i < 10; i++) await Promise.resolve(); // lượt cũ (a) xong muộn
  p.refresh(); await Promise.resolve();         // nếu cờ running bị xoá nhầm, dòng này sẽ gửi yêu cầu thứ hai chồng lên b
  assert.equal(Object.keys(pend).length, 2, 'chỉ có a và b, không có yêu cầu thứ ba chồng lên');
  assert.equal(inflight, 1, 'chỉ một yêu cầu đang bay (của b)');
  pend.b(); for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.deepEqual(seen, [2]); // kết quả của a bị bỏ
  p.stop();
});
