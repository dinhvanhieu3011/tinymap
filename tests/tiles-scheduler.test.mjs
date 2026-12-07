// scheduler.mjs: gộp touch, một lần chạy/dự án + một lần chạy toàn lịch, poll mtime, lỗi không giết lịch, stop. Hẹn giờ giả tiêm vào.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScheduler } from '../server/tiles/scheduler.mjs';
import { DANG_DUNG } from '../server/tiles/io.mjs';

/** Đồng hồ + hẹn giờ giả: advance(ms) chạy các hẹn giờ đến hạn theo thứ tự, xả microtask giữa chừng. */
function fakeClock() {
  let t = 0, seq = 0;
  const timers = new Map();
  const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };
  return {
    now: () => t,
    setTimer: (fn, ms) => { const id = ++seq; timers.set(id, { at: t + Math.max(0, ms), fn }); return id; },
    clearTimer: id => { timers.delete(id); },
    pending: () => timers.size,
    async advance(ms) {
      const end = t + ms;
      await flush();
      for (;;) {
        let next = null;
        for (const [id, x] of timers) if (x.at <= end && (!next || x.at < next[1].at || (x.at === next[1].at && id < next[0]))) next = [id, x];
        if (!next) break;
        timers.delete(next[0]);
        t = next[1].at;
        next[1].fn();
        await flush();
      }
      t = end;
      await flush();
    },
    flush,
  };
}

/** run giả: ghi lại lần gọi; mỗi lần trả một promise do test điều khiển (auto: xong ngay). */
function fakeRun({ auto = true, result } = {}) {
  const calls = [], open = [];
  let active = 0, maxActive = 0;
  const fn = duAn => {
    calls.push(duAn);
    active++; maxActive = Math.max(maxActive, active);
    const done = v => { active--; return v; };
    if (auto) return Promise.resolve().then(() => (typeof result === 'function' ? result(duAn, calls.length) : result)).then(done, e => { done(); throw e; });
    return new Promise((resolve, reject) => open.push({ duAn, resolve: v => resolve(done(v)), reject: e => { done(); reject(e); } }));
  };
  return { fn, calls, open, get maxActive() { return maxActive; } };
}

function make(opts = {}) {
  const c = fakeClock();
  const r = opts.run ?? fakeRun();
  const logs = [];
  const pend = [];
  const ins = opts.ins ?? {};
  const lasts = opts.lasts ?? {};
  const s = createScheduler({
    run: r.fn,
    inputs: async id => ins[id] ?? {},
    last: async id => lasts[id] ?? {},
    listProjects: async () => opts.projects ?? ['mau'],
    quietMs: 90_000, pollMs: 300_000,
    setTimer: c.setTimer, clearTimer: c.clearTimer, now: c.now,
    log: m => logs.push(m), onPending: id => pend.push(id),
    ...opts.extra,
  });
  return { c, r, s, logs, pend, ins, lasts };
}

test('(a) 5 lần touch cách nhau 30 s → run đúng 1 lần, 90 s sau lần cuối', async () => {
  const { c, r, s } = make();
  for (let i = 0; i < 5; i++) { s.touch('du-an/mau/cong-trinh.json'); await c.advance(30_000); }
  // lần touch cuối ở t=120 s; t hiện tại 150 s
  assert.deepEqual(r.calls, []);
  await c.advance(59_999);
  assert.deepEqual(r.calls, []);
  await c.advance(1);
  assert.deepEqual(r.calls, ['mau']);
  assert.equal(c.now(), 210_000);
  await c.advance(1_000_000);
  assert.deepEqual(r.calls, ['mau']);
  await s.idle();
});

test('(b) touch khi đang run → đúng 1 run kế tiếp, không song song; nhiều touch trong lúc chạy vẫn chỉ 1', async () => {
  const r = fakeRun({ auto: false });
  const { c, s } = make({ run: r });
  s.touch('du-an/mau/lo.json');
  await c.advance(90_000);
  assert.deepEqual(r.calls, ['mau']);
  // đang chạy: touch 3 lần, hẹn giờ đến hạn trong lúc vẫn chạy
  s.touch('du-an/mau/lo.json'); s.touch('du-an/mau/nen.json');
  await c.advance(90_000);
  s.touch('du-an/mau/du-an.json');
  await c.advance(90_000);
  assert.deepEqual(r.calls, ['mau'], 'không chạy chồng');
  r.open.shift().resolve({ rev: 1 });
  await c.flush();
  assert.deepEqual(r.calls, ['mau', 'mau'], 'đúng một lần chạy thêm ngay sau khi xong');
  r.open.shift().resolve({ rev: 2 });
  await c.advance(1_000_000);
  assert.deepEqual(r.calls, ['mau', 'mau']);
  assert.equal(r.maxActive, 1);
  await s.idle();
});

test('(c) touch mo-hinh/thu-vien.json → run cho mọi dự án (lần lượt)', async () => {
  const { c, r, s } = make({ projects: ['a', 'b', 'c'] });
  s.touch('mo-hinh/thu-vien.json');
  await c.advance(90_000);
  assert.deepEqual(r.calls, ['a', 'b', 'c']);
  await s.idle();
});

test('(d) poll: mtime khác → run (sau quietMs); bằng → không; chưa có meta (last rỗng) → run; khác khoá → run', async () => {
  const same = { 'du-an/a/lo.json': 1, 'mo-hinh/thu-vien.json': 2 };
  const { c, r, s, ins, lasts } = make({ projects: ['a', 'b', 'c', 'd'] });
  ins.a = { ...same }; lasts.a = { ...same };
  ins.b = { 'du-an/b/lo.json': 5 }; lasts.b = { 'du-an/b/lo.json': 4 };
  ins.c = { 'du-an/c/lo.json': 1 }; // không last
  ins.d = { 'du-an/d/lo.json': 1, 'du-an/d/khao-sat.json': 3 }; lasts.d = { 'du-an/d/lo.json': 1 };
  await s.poll();
  assert.deepEqual(r.calls, [], 'lên lịch, không chạy ngay');
  await c.advance(90_000);
  assert.deepEqual(r.calls, ['b', 'c', 'd']);
  // đã khớp → poll không lên lịch nữa
  lasts.b = ins.b; lasts.c = ins.c; lasts.d = ins.d;
  await s.poll();
  await c.advance(1_000_000);
  assert.deepEqual(r.calls, ['b', 'c', 'd']);
  await s.idle();
});

test('(e) run ném lỗi / trả loi → log một lần, lịch không chết: touch sau vẫn chạy', async () => {
  const r = fakeRun({ result: (id, n) => { if (n === 1) throw new Error('sập'); if (n === 2) return { loi: 'kiểm tile: 1 lỗi' }; return { rev: 3 }; } });
  const { c, s, logs } = make({ run: r });
  s.touch('du-an/mau/lo.json');
  await c.advance(90_000);
  assert.deepEqual(r.calls, ['mau']);
  assert.deepEqual(logs, ['[3d] dựng mau lỗi: sập']);
  s.touch('du-an/mau/lo.json');
  await c.advance(90_000);
  assert.deepEqual(r.calls, ['mau', 'mau']);
  assert.deepEqual(logs, ['[3d] dựng mau lỗi: sập', '[3d] dựng mau lỗi: kiểm tile: 1 lỗi']);
  s.touch('du-an/mau/lo.json');
  await c.advance(90_000);
  assert.equal(r.calls.length, 3);
  assert.equal(logs.length, 2, 'thành công không log lỗi');
  await s.idle();
});

test('(f) stop() huỷ mọi hẹn giờ (dự án + poll); không còn hẹn giờ nào', async () => {
  const { c, r, s } = make({ projects: ['a', 'b'] });
  s.start();
  await c.flush();
  s.touch('du-an/a/lo.json');
  s.touch('du-an/b/lo.json');
  assert.ok(c.pending() >= 3, 'poll + hai dự án');
  s.stop();
  assert.equal(c.pending(), 0);
  await c.advance(10_000_000);
  assert.deepEqual(r.calls, []);
  await s.idle();
});

test('(g) sửa liên tục không hoãn mãi: maxWaitMs (mặc định 10 × quietMs) tính từ touch đầu', async () => {
  const { c, r, s } = make();
  // touch mỗi 60 s (< quietMs) suốt 30 phút: chạy ở t=900 s và t=1800 s (không có trần thì chưa lần nào)
  const at = [];
  for (let i = 0; i < 30; i++) {
    const n = r.calls.length;
    s.touch('du-an/mau/cong-trinh.json');
    await c.advance(60_000);
    if (r.calls.length > n) at.push(c.now());
  }
  assert.deepEqual(r.calls, ['mau', 'mau']);
  // lần chạy rơi vào khoảng 60 s vừa trôi: tại 900 s (ghi nhận ở 900 s) và 1800 s
  assert.deepEqual(at, [900_000, 1_800_000], 'mỗi 900 s (10 × quietMs) một lần');
  // tuỳ chọn maxWaitMs
  const m = make({ extra: { maxWaitMs: 200_000 } });
  for (let i = 0; i < 5; i++) { m.s.touch('du-an/mau/lo.json'); await m.c.advance(60_000); }
  assert.deepEqual(m.r.calls, ['mau']);
  assert.equal(m.c.now(), 300_000);
  // hẹn giờ của touch cuối vẫn chờ → idle() chỉ xong sau khi nó chạy
  await c.advance(90_000); await m.c.advance(90_000);
  await s.idle(); await m.s.idle();
});

test('(h) run trả "đang dựng" (khoá do nơi khác giữ) → không tính là lỗi, hẹn lại sau quietMs, không lặp nóng', async () => {
  const r = fakeRun({ result: (id, n) => (n <= 2 ? { loi: DANG_DUNG } : { rev: 1 }) });
  const { c, s, logs, pend } = make({ run: r });
  s.touch('du-an/mau/lo.json');
  await c.advance(90_000);
  assert.deepEqual(r.calls, ['mau']);
  await c.advance(89_999);
  assert.equal(r.calls.length, 1, 'không chạy lại ngay');
  await c.advance(1);
  assert.equal(r.calls.length, 2);
  await c.advance(90_000);
  assert.equal(r.calls.length, 3);
  await c.advance(1_000_000);
  assert.equal(r.calls.length, 3);
  assert.ok(logs.every(l => !l.includes('lỗi')), logs.join('\n'));
  assert.deepEqual(pend, ['mau', 'mau', 'mau'], 'onPending: lịch đầu + mỗi lần hẹn lại (trang-thai vẫn dangDung)');
  await s.idle();
});

test('(i) lần chạy hỏng: poll không thử lại trước pollMs, sau đó tối đa một lần mỗi pollMs; touch vẫn chạy ngay sau quietMs', async () => {
  const r = fakeRun({ result: () => ({ loi: 'hỏng dai dẳng' }) });
  const { c, s, ins, logs } = make({ run: r });
  ins.mau = { 'du-an/mau/lo.json': 2 }; // last rỗng → luôn cũ
  s.start(); // poll ngay ở t=0
  await c.advance(90_000);
  assert.equal(r.calls.length, 1); // hỏng ở t=90 s
  await c.advance(209_999); // t=300 s - 1: poll kế tiếp chưa tới
  assert.equal(r.calls.length, 1);
  await c.advance(1); // t=300 s: poll, nhưng mới hỏng 210 s trước (< pollMs) → bỏ
  await c.advance(90_000);
  assert.equal(r.calls.length, 1, 'chưa đủ pollMs kể từ lần hỏng');
  await c.advance(210_000); // t=600 s: poll, hỏng cách 510 s → thử lại (sau quietMs)
  await c.advance(90_000);
  assert.equal(r.calls.length, 2);
  // hai giờ tiếp: số lần thử ≤ số chu kỳ poll
  await c.advance(7_200_000);
  const n = r.calls.length - 2;
  assert.ok(n >= 1 && n <= 7_200_000 / 300_000, `thử lại ${n} lần`);
  // touch (sửa thật) không bị chặn bởi dấu hỏng
  const before = r.calls.length;
  s.touch('du-an/mau/lo.json');
  await c.advance(90_000);
  assert.equal(r.calls.length, before + 1);
  assert.equal(logs.filter(l => l.includes('hỏng dai dẳng')).length, r.calls.length, 'mỗi lần hỏng log đúng một dòng');
  s.stop();
  await s.idle();
});

test('(j) start() poll ngay (dự án cũ được lên lịch), rồi mỗi pollMs; start lần hai không nhân đôi', async () => {
  let polled = 0;
  const { c, r, s, ins } = make({ projects: ['a'] });
  ins.a = { x: 1 };
  const s2 = createScheduler({ run: async () => {}, inputs: async () => ({}), last: async () => ({}), listProjects: async () => { polled++; return []; }, setTimer: c.setTimer, clearTimer: c.clearTimer, now: c.now });
  s2.start(); s2.start();
  await c.flush();
  assert.equal(polled, 1, 'poll ngay khi start');
  await c.advance(300_000);
  assert.equal(polled, 2);
  await c.advance(600_000);
  assert.equal(polled, 4);
  s2.stop();
  s.start();
  await c.advance(90_000);
  assert.deepEqual(r.calls, ['a'], 'khởi động lại → dựng dự án cũ');
  s.stop();
  assert.equal(c.pending(), 0);
});

test('(k) touch id sai / mo-hinh/<sha>.glb / đường dẫn lạ → bỏ qua; touch có "\\\\" vẫn nhận', async () => {
  const { c, r, s, pend } = make({ projects: ['a'] });
  for (const p of ['du-an/../x/lo.json', 'du-an/A B/lo.json', 'du-an/a', 'du-an/a/', 'mo-hinh/abc.glb', 'mo-hinh/thu-vien.json.tmp', 'tiles/a/x', '', null, undefined, 42, 'du-an/-x/lo.json']) s.touch(p);
  await c.advance(1_000_000);
  assert.deepEqual(r.calls, []);
  assert.deepEqual(pend, []);
  assert.equal(c.pending(), 0);
  s.touch('du-an\\a\\lo.json');
  await c.advance(90_000);
  assert.deepEqual(r.calls, ['a']);
  await s.idle();
});

test('(l) stop() làm touch/poll sau đó thành no-op; idle() xong khi không còn gì', async () => {
  const { c, r, s, ins } = make({ projects: ['a'] });
  ins.a = { x: 1 };
  s.stop();
  s.touch('du-an/a/lo.json');
  s.touch('mo-hinh/thu-vien.json');
  await s.poll();
  s.start();
  assert.equal(c.pending(), 0);
  await c.advance(1_000_000);
  assert.deepEqual(r.calls, []);
  await s.idle();
});

test('(m) nhiều dự án: hàng chung — tối đa MỘT run cùng lúc trên toàn lịch, FIFO, không trùng', async () => {
  const r = fakeRun({ auto: false });
  const { c, s } = make({ run: r, projects: ['a', 'b', 'c'] });
  s.touch('du-an/a/lo.json');
  s.touch('du-an/b/lo.json');
  s.touch('du-an/c/lo.json');
  await c.advance(90_000);
  assert.deepEqual(r.calls, ['a']);
  s.touch('mo-hinh/thu-vien.json'); // a đang chạy, b/c đang chờ trong hàng → b, c giữ chỗ; a chạy thêm một lần sau quietMs
  await c.advance(90_000);
  assert.deepEqual(r.calls, ['a']);
  r.open.shift().resolve({ rev: 1 });
  await c.flush();
  assert.deepEqual(r.calls, ['a', 'b']);
  r.open.shift().resolve({ rev: 1 });
  await c.flush();
  assert.deepEqual(r.calls, ['a', 'b', 'c']);
  r.open.shift().resolve({ rev: 1 });
  await c.flush();
  assert.deepEqual(r.calls, ['a', 'b', 'c', 'a']);
  r.open.shift().reject(new Error('x'));
  await c.advance(1_000_000);
  assert.deepEqual(r.calls, ['a', 'b', 'c', 'a']);
  assert.equal(r.maxActive, 1);
  await s.idle();
});

test('onPending: gọi một lần khi có lịch mới (không mỗi touch); lỗi trong onPending không làm hỏng lịch', async () => {
  const { c, r, s, pend } = make();
  s.touch('du-an/mau/lo.json'); s.touch('du-an/mau/lo.json'); s.touch('du-an/mau/nen.json');
  assert.deepEqual(pend, ['mau']);
  await c.advance(90_000);
  assert.deepEqual(r.calls, ['mau']);
  const logs = [];
  const c2 = fakeClock();
  const calls = [];
  const s2 = createScheduler({ run: async id => { calls.push(id); }, inputs: async () => ({}), last: async () => ({}), listProjects: async () => [],
    setTimer: c2.setTimer, clearTimer: c2.clearTimer, now: c2.now, log: m => logs.push(m), onPending: () => { throw new Error('đĩa đầy'); } });
  s2.touch('du-an/x/lo.json');
  await c2.advance(90_000);
  assert.deepEqual(calls, ['x']);
  assert.deepEqual(logs, ['[3d] lịch dựng: đĩa đầy']);
  await s.idle(); await s2.idle();
});

test('idle() chờ lần chạy đang dở và hẹn giờ đang chờ', async () => {
  const r = fakeRun({ auto: false });
  const { c, s } = make({ run: r });
  let done = false;
  s.touch('du-an/mau/lo.json');
  s.idle().then(() => { done = true; });
  await c.advance(90_000);
  assert.equal(done, false, 'đang chạy');
  r.open.shift().resolve({ rev: 1 });
  await c.flush();
  assert.equal(done, true);
});
