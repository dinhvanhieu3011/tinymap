// Kiểm thử đầu-cuối chế độ twin (Chromium headless, chặn mọi mạng ngoài, không cần fixture).
// npm run build && node test/twin-e2e.mjs
import { chromium } from 'playwright';
import { readFileSync, mkdirSync, statSync } from 'node:fs';
import assert from 'node:assert/strict';

const OUT = 'test/out';
mkdirSync(OUT, { recursive: true });
const html = readFileSync('dist/index.html');
const size = statSync('dist/index.html').size;
console.log('dist/index.html', (size / 1048576).toFixed(2), 'MB');
assert.ok(size < 3 * 1024 * 1024, 'dist/index.html ≥ 3 MB');
const CAMS = JSON.parse(readFileSync('src/assets/phuha-twin.json', 'utf8')).cameras;
const errors = [];

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
await page.route('**/*', route => {
  const url = route.request().url();
  if (url.startsWith('http://tinymap.test/')) return route.fulfill({ body: html, contentType: 'text/html; charset=utf-8' });
  return route.abort('internetdisconnected'); // ô nền, Overpass, Nominatim, Open-Meteo, font...
});

await page.goto('http://tinymap.test/?noauto&test');
// app thường (chưa nạp Phú Hà): nút Twin và HUD ẩn, không lỗi console
await page.waitForTimeout(800);
assert.ok(await page.$eval('#btnTwin', e => e.hidden) && await page.$eval('#twinHud', e => e.hidden), 'nút Twin hiện ở app thường');
assert.deepEqual(errors.filter(e => !/net::ERR_|Failed to load resource|Open-Meteo|Failed to fetch/i.test(e)), [], 'lỗi console ở app thường');
await page.click('#btnExamplePh');
await page.waitForSelector('#twinHud:not([hidden]) .twin-panel', { timeout: 120000 });
await page.waitForTimeout(2500); // để đồng hồ chạy vài nhịp

// lỗi mạng bị chặn là chủ ý, không tính là lỗi trang
const real = () => errors.filter(e => !/net::ERR_|Failed to load resource|Open-Meteo|Failed to fetch/i.test(e));

async function check(name) {
  const r = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('.twin-panel, .twin-strip, .twin-cam, .twin-modules, .twin-levels, .twin-hdr')]
      .filter(e => e.offsetParent).map(e => { const b = e.getBoundingClientRect(); return { c: e.className, l: b.left, t: b.top, r: b.right, b: b.bottom }; });
    const hit = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5) hit.push(a.c + ' × ' + b.c);
    }
    const bigs = [...document.querySelectorAll('.twin-big, .twin-val')].map(e => parseFloat(getComputedStyle(e).fontSize));
    // chữ bị cắt trong bảng (nội dung tràn khung)
    const clipped = [...document.querySelectorAll('.twin-panel')].filter(p => p.scrollHeight > p.clientHeight + 1).map(p => p.querySelector('h3').textContent);
    return {
      hit, clipped, panels: document.querySelectorAll('.twin-panel').length,
      maxPerCol: Math.max(...[...document.querySelectorAll('.twin-col')].map(c => c.children.length)),
      scroll: document.documentElement.scrollWidth, inner: innerWidth,
      minBig: Math.min(...bigs), nBig: document.querySelectorAll('.twin-big').length,
      clock: document.querySelector('.twin-clock b').textContent,
      alarms: [...document.querySelectorAll('.twin-alarm:not([hidden])')].length,
      wx: document.querySelector('.twin-wx').textContent,
      twin: !!window.__twin, mapHidden: getComputedStyle(document.getElementById('paneMap')).visibility === 'hidden',
    };
  });
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log(name, JSON.stringify(r));
  assert.deepEqual(r.hit, [], `${name}: khối HUD chồng nhau`);
  assert.deepEqual(r.clipped, [], `${name}: bảng bị tràn`);
  assert.ok(r.scroll <= r.inner, `${name}: cuộn ngang`);
  assert.ok(r.nBig > 0 && r.minBig >= 14, `${name}: chữ số < 14px`);
  assert.ok(r.maxPerCol <= 3, `${name}: quá 3 bảng một cột`);
  assert.equal(r.panels, 6);
  assert.match(r.clock, /^\d\d:\d\d:\d\d$/);
  assert.ok(r.alarms > 0, `${name}: dải cảnh báo trống`);
  assert.ok(r.twin && r.mapHidden);
}

await check('twin-1366');
// fps 5 s ở Tổng quan: chỉ ghi log (SwiftShader chậm, không fail); đo lại trên laptop demo thật, mục tiêu ≥ 30
const fps = await page.evaluate(() => new Promise(res => {
  let n = 0; const t0 = performance.now();
  const f = () => { n++; performance.now() - t0 < 5000 ? requestAnimationFrame(f) : res(n / ((performance.now() - t0) / 1000)); };
  requestAnimationFrame(f);
}));
console.log('fps Tổng quan (SwiftShader, 5 s):', fps.toFixed(1));
// mọi module dựng được, không tràn
for (const m of ['lease', 'energy', 'env', 'ghg', 'security', 'traffic']) {
  await page.click(`.twin-modules [data-module="${m}"]`);
  await page.waitForTimeout(1100);
  await check('twin-1366-' + m);
}
// Task 6: tô màu lô theo module, ghim, bay máy quay
await page.click('.twin-modules [data-module="lease"]');
await page.waitForTimeout(1500);
const tint = await page.evaluate(() => {
  const w = window.__twin.world, m = w.model.getObjectByName('_lotTint');
  return { tris: m ? m.geometry.index.count / 3 : 0, lots: Object.keys(w._tint?.map || {}).length, pins: document.querySelectorAll('.pin').length };
});
console.log('lease tint', JSON.stringify(tint));
assert.ok(tint.tris > 0 && tint.lots > 0, 'không tô màu lô');
assert.ok(tint.pins >= 8, 'thiếu ghim');
await page.screenshot({ path: `${OUT}/twin-lease.png` });
const fly = await page.evaluate(async () => {
  const tw = window.__twin, [x, y] = tw.lotCenter(tw.sim.lots.find(l => l.leasable).key);
  const t0 = performance.now();
  await tw.world.flyTo({ x, y, dist: 300, pitch: 45, ms: 800 }); // swiftshader: khung hình tới ~0.5 s, chừa lề cho mốc < 2 s
  const tg = tw.world.controls.target;
  return { ms: performance.now() - t0, dx: Math.hypot(tg.x - x, -tg.z - y) };
});
console.log('flyTo', JSON.stringify(fly));
// thời gian thật dưới SwiftShader (~0,5 s/khung) dao động, kể cả bản trước Task 8 ⇒ chỉ chặn treo; kiểm tra chính là tới đúng chỗ
assert.ok(fly.dx < 1, 'flyTo lệch');
assert.ok(fly.ms <= 5000, 'flyTo treo');
await page.click('.twin-levels [data-level="zone"]');
await page.waitForTimeout(1400);
await page.screenshot({ path: `${OUT}/twin-zone.png` });
await page.click('.twin-modules [data-module="ghg"]');
await page.waitForTimeout(1200);
assert.ok(await page.evaluate(() => !!window.__twin.world.model.getObjectByName('_lotEdge')), 'thiếu viền lô KNK');
await page.screenshot({ path: `${OUT}/twin-ghg.png` });
await page.click('.twin-levels [data-level="site"]');
await page.click('.twin-modules [data-module="overview"]');
await page.setViewportSize({ width: 1920, height: 1080 });
await page.waitForTimeout(1500);
await check('twin-1920');

// đồng hồ chạy theo giây
const c1 = await page.textContent('.twin-clock b');
await page.waitForTimeout(1300);
assert.notEqual(await page.textContent('.twin-clock b'), c1, 'đồng hồ không chạy');

// Task 7: bấm sự kiện ⇒ bay tới, camera gần nhất, thẻ "Đã tiếp nhận"; "Đã xử lý" ⇒ mờ
const cam0 = await page.textContent('.twin-cam__name');
// chọn mục cảnh báo đầu tiên có camera gần nhất khác camera đang xem (để thấy tên đổi)
const pick = await page.evaluate(cams => {
  const tw = window.__twin, slots = tw.hud.slots.filter(s => s.b.offsetParent && s.b._ev); // ô thứ 5 ẩn bằng CSS ở 1366
  const near = xy => cams.map(c => [c, Math.hypot(...tw.proj.toXY(...c.c).map((v, i) => v - xy[i]))]).sort((a, b) => a[1] - b[1])[0][0];
  const xyOf = e => e.at.lot ? tw.lotCenter(e.at.lot) : (cams.find(c => c.id === e.at.site)?.c && tw.proj.toXY(...cams.find(c => c.id === e.at.site).c));
  for (const { b } of slots) {
    const e = b._ev, xy = xyOf(e), i = tw.hud.slots.findIndex(s => s.b === b);
    if (xy && near(xy).name !== document.querySelector('.twin-cam__name').textContent) return { i, name: near(xy).name, id: e.id };
  }
  return { i: tw.hud.slots.findIndex(s => s === slots[0]), name: null, id: slots[0].b._ev.id };
}, CAMS);
console.log('alarm pick', JSON.stringify(pick));
await page.locator('.twin-alarm').nth(pick.i).click();
await page.waitForTimeout(1600);
const ev = await page.evaluate(id => ({
  cam: document.querySelector('.twin-cam__name').textContent, state: document.querySelector('.twin-evcard__state').textContent,
  card: !document.querySelector('.twin-evcard').hidden, st: window.__twin.events.find(e => e.id === id).state,
}), pick.id);
console.log('event click', JSON.stringify(ev));
assert.ok(ev.card && ev.state === 'Đã tiếp nhận' && ev.st === 'ack', 'thẻ sự kiện không "Đã tiếp nhận"');
if (pick.name) assert.ok(ev.cam === pick.name && ev.cam !== cam0, 'ô camera không đổi sang camera gần nhất');
await page.screenshot({ path: `${OUT}/twin-event.png` });
await page.click('.twin-evcard .twin-btn');
assert.equal(await page.textContent('.twin-evcard__state'), 'Đã xử lý');
assert.ok(await page.evaluate(id => window.__twin.events.find(e => e.id === id).state === 'done', pick.id));

// Task 8: đếm sự kiện theo loại+chỗ trước vòng tua (để so sau "Trực tiếp")
const byPlace = () => page.evaluate(() => {
  const c = {};
  for (const e of window.__twin.events) { const k = e.kind + ':' + (e.at.lot ?? e.at.site); c[k] = (c[k] || 0) + 1; }
  return c;
});
const before = await byPlace(), pickT = await page.evaluate(id => window.__twin.events.find(e => e.id === id).t, pick.id);
// tua về 02:00 hôm nay (giờ VN) ⇒ điện mặt trời 0, viền hổ phách + "XEM LẠI 02:00", đồng hồ 3D theo; "Trực tiếp" ⇒ về giờ máy
const seek = async t => page.$eval('.twin-seek', (el, t) => {
  const now = Date.now(), step = 300e3;
  el.value = String(Math.round((t - Math.floor(now / step) * step) / step));
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, t);
const day = 864e5, vn2 = Math.floor((Date.now() + 7 * 3600e3) / day) * day + 2 * 3600e3 - 7 * 3600e3;
await seek(vn2 > Date.now() ? vn2 - day : vn2);
await page.waitForTimeout(300);
const rp = await page.evaluate(() => ({
  solar: [...document.querySelectorAll('.twin-panel')].find(p => p.querySelector('h3').textContent === 'Điện mặt trời').querySelector('.twin-big').textContent,
  tag: document.querySelector('.twin-replay-tag').hidden ? null : document.querySelector('.twin-replay-tag').textContent,
  amber: document.getElementById('twinHud').classList.contains('twin--replay'),
  clock: document.querySelector('.twin-clock b').textContent, clock3d: document.getElementById('tClock').textContent,
  alarms: document.querySelectorAll('.twin-alarm:not([hidden])').length,
  late: window.__twin.events.filter(e => e.t > window.__twin.hud.last[0].t).length,
}));
console.log('replay 02:00', JSON.stringify(rp));
assert.equal(parseFloat(rp.solar.replace(',', '.')), 0, 'điện mặt trời lúc 02:00 khác 0');
assert.ok(rp.tag === 'XEM LẠI 02:00' && rp.amber, 'thiếu nhãn/viền XEM LẠI');
assert.ok(rp.clock.startsWith('02:00') && rp.clock3d === '02:00', 'đồng hồ HUD/3D không theo giờ tua');
assert.equal(rp.late, 0, 'danh sách cảnh báo có sự kiện sau giờ tua');
await page.screenshot({ path: `${OUT}/twin-replay.png` });
// tua tới ngay sau sự kiện đã chọn: vẫn "Đã xử lý"
await seek(pickT + 5 * 60e3);
await page.waitForTimeout(300);
const kept = await page.evaluate(({ id, t }) => {
  const [kind, site] = id.split(':'); // sự kiện dựng lại cho cửa sổ tua có thể lệch phút trong id ⇒ tìm theo loại+chỗ quanh t
  return window.__twin.events.find(e => e.kind === kind && (e.at.lot ?? e.at.site) === site && (e.seed || Math.abs(e.t - t) <= 120e3))?.state ?? 'absent';
}, { id: pick.id, t: pickT });
assert.equal(kept, 'done', 'trạng thái sự kiện mất khi tua');
// phát: 1 giờ / 2 giây
await seek(Date.now() - 20 * 3600e3);
const p0 = await page.evaluate(() => window.__twin.hud.last[0].t);
await page.click('.twin-replay .twin-btn');
await page.waitForTimeout(2100);
const dp = (await page.evaluate(() => window.__twin.hud.last[0].t)) - p0;
await page.click('.twin-replay .twin-btn');
console.log('play advanced min', dp / 60e3);
assert.ok(dp >= 30 * 60e3 && dp <= 90 * 60e3, 'tốc độ phát sai');
await page.click('.twin-live');
await page.waitForTimeout(1200);
const lv = await page.evaluate(id => {
  const [h, m] = document.querySelector('.twin-clock b').textContent.split(':').map(Number);
  const n = new Date(Date.now() + 7 * 3600e3), diff = Math.abs((h * 60 + m) - (n.getUTCHours() * 60 + n.getUTCMinutes()));
  const ids = window.__twin.events.map(e => e.id);
  return { tag: document.querySelector('.twin-replay-tag').hidden, amber: document.getElementById('twinHud').classList.contains('twin--replay'),
    diff: Math.min(diff, 1440 - diff), dup: ids.length - new Set(ids).size, st: window.__twin.events.find(e => e.id === id)?.state };
}, pick.id);
// điều kiện kéo dài (KNK bắt buộc không bao giờ đổi) phải giữ đúng số; chỗ khác chỉ được thêm chuyển trạng thái thật lúc tua (≤ 1)
const after = await byPlace(), grew = Object.keys(before).filter(k => (after[k] ?? 0) > before[k] + (k.startsWith('mandatory:') ? 0 : 1));
console.log('places grew', JSON.stringify(grew));
assert.deepEqual(grew, [], 'sự kiện kéo dài bị nhân đôi sau vòng tua');
console.log('live', JSON.stringify(lv));
assert.ok(lv.tag && !lv.amber, 'nhãn XEM LẠI còn sau Trực tiếp');
assert.ok(lv.diff < 2, 'đồng hồ HUD lệch giờ máy');
assert.equal(lv.dup, 0, 'sự kiện trùng id sau Trực tiếp');
assert.equal(lv.st, 'done', 'mất trạng thái Đã xử lý sau Trực tiếp');
// camera phóng to; Esc thu lại mà không thoát twin
await page.click('.twin-cam');
await page.waitForTimeout(400);
assert.ok(await page.$eval('.twin-cam', e => e.classList.contains('twin-cam--big')), 'camera không phóng to');
await page.screenshot({ path: `${OUT}/twin-cam-big.png` });
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
assert.ok(await page.$eval('.twin-cam', e => !e.classList.contains('twin-cam--big')), 'Esc không thu camera');
// bấm nền tối ngoài ô camera phóng to ⇒ thu lại, không thoát twin
await page.click('.twin-cam');
await page.waitForTimeout(300);
await page.mouse.click(20, 400);
await page.waitForTimeout(200);
assert.ok(await page.$eval('.twin-cam', e => !e.classList.contains('twin-cam--big')) && await page.$eval('#twinHud', e => !e.hidden), 'bấm nền tối không thu camera');
assert.ok(await page.$eval('#twinHud', e => !e.hidden), 'Esc khi camera phóng to lại thoát twin');
// camera offline ⇒ khung "MẤT TÍN HIỆU"
await page.evaluate(() => { // ép camera đang xem offline qua các nhịp tick
  const hud = window.__twin.hud, render = hud.render.bind(hud);
  hud.render = (s, ev, c) => render({ ...s, security: { ...s.security, offline: [...s.security.offline, hud.cam.id] } }, ev, c);
  hud.render(...hud.last);
});
assert.ok(await page.$eval('.twin-cam', e => e.classList.contains('twin-cam--off') && getComputedStyle(e.querySelector('.twin-cam__off')).display !== 'none'), 'thiếu khung mất tín hiệu');
await page.screenshot({ path: `${OUT}/twin-cam-off.png`, clip: await page.$eval('.twin-cam', e => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; }) });

// Esc thoát, nút Twin hiện lại và vào lại được
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
assert.ok(await page.$eval('#twinHud', e => e.hidden), 'Esc không thoát twin');
assert.ok(await page.$eval('#btnTwin', e => !e.hidden), 'nút Twin không hiện');
await page.click('#btnTwin');
await page.waitForSelector('#twinHud:not([hidden]) .twin-panel');
await page.click('#twinExit');
assert.ok(await page.$eval('#twinHud', e => e.hidden), 'nút Thoát twin không chạy');
assert.equal(await page.$$eval('.pin', e => e.length), 0, 'ghim còn sau khi thoát');

// Task 9: thẻ lô → Sửa → số tầng 6 + "Trống" → Lưu ⇒ điện 0; tải lại vẫn giữ; bảng cấu hình mẫu có ảnh
await page.click('#btnTwin');
await page.waitForSelector('#twinHud:not([hidden]) .twin-panel');
await page.waitForTimeout(1200);
// CN-01 vốn "Trống" trong sim ⇒ lấy lô CN đang chạy đầu tiên để thấy điện về 0
const LOT = await page.evaluate(() => { const tw = window.__twin, s = tw.hud.last[0]; return tw.sim.lots.find(l => l.key.startsWith('CN') && s.lots[l.key].powerMW > 0).key; });
await page.evaluate(k => window.__twin.selectLot(k), LOT);
await page.waitForTimeout(1100);
const card0 = await page.evaluate(() => ({ title: document.querySelector('.twin-lotcard h3').textContent, rows: document.querySelectorAll('.twin-lotcard .twin-row').length, mw: +document.querySelector('.twin-lotcard [data-mw]').dataset.mw }));
console.log('lot card', LOT, JSON.stringify(card0));
assert.ok(card0.title === 'Lô ' + LOT && card0.rows >= 12 && card0.mw > 0, 'thẻ lô thiếu');
await page.screenshot({ path: `${OUT}/twin-lotcard.png` });
await page.click('.twin-lotcard .ed-actions .twin-btn');
await page.selectOption('.ed-form select', 'vacant');
await page.fill('.ed-form input[type=number]', '6');
await page.waitForFunction(() => document.querySelectorAll('.ed-form img[src^="data:image/jpeg"]').length >= 5, null, { timeout: 90000 });
await page.screenshot({ path: `${OUT}/twin-lotform.png` });
await page.click('.ed-form .ed-save');
await page.waitForTimeout(2500); // tick + dựng lại cảnh
const saved = await page.evaluate(k => ({
  mw: +document.querySelector('.twin-lotcard [data-mw]').dataset.mw, st: [...document.querySelectorAll('.twin-lotcard .twin-row')].find(r => r.firstChild.textContent === 'Trạng thái').lastChild.textContent,
  ov: window.__twin.rec.overrides[k], maxH: Math.max(0, ...window.__twin.world.buildings.filter(b => b.lot === k && b.levels === 6).map(b => b.height)),
}), LOT);
console.log('saved', JSON.stringify(saved));
assert.ok(saved.mw === 0 && saved.st === 'Trống', 'điện chưa về 0 sau khi đặt Trống');
assert.ok(saved.ov.status === 'vacant' && saved.ov.levels === 6, 'chưa ghi overrides');
assert.ok(saved.maxH >= 6 * 3.2, 'chưa dựng lại số tầng');
// bấm một nhà ⇒ form rút gọn, đổi mẫu riêng công trình đó
const obj = await page.evaluate(k => { const tw = window.__twin, b = tw.world.buildings.find(x => x.lot === k && x.kind === 'factory'); tw.selectLot(k, b); return b.objId; }, LOT);
await page.click('.ed-obj .ed-tile:has-text("Kho")');
await page.click('.ed-obj .twin-btn');
await page.waitForTimeout(2000);
const objR = await page.evaluate(({ k, id }) => ({ ov: window.__twin.rec.overrides[k].objects, b: window.__twin.world.buildings.find(x => x.objId === id) }), { k: LOT, id: obj });
console.log('object', obj, JSON.stringify(objR.ov), objR.b.kind);
assert.ok(objR.ov[obj].house === 'kho' && objR.b.kind === 'warehouse', 'mẫu riêng công trình chưa áp');
await page.screenshot({ path: `${OUT}/twin-object.png` });
// Esc đóng thẻ trước, twin vẫn mở
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
assert.ok(await page.$eval('.twin-lotcard', e => e.hidden) && await page.$eval('#twinHud', e => !e.hidden), 'Esc thoát twin khi thẻ lô đang mở');
// bảng cấu hình mẫu
await page.click('#twinCatalogBtn');
await page.waitForFunction(() => document.querySelectorAll('.twin-catalog img[src^="data:image/jpeg"]').length >= 5, null, { timeout: 90000 });
const cat = await page.evaluate(() => ({ imgs: document.querySelectorAll('.twin-catalog img[src^="data:image/jpeg"]').length, rows: document.querySelectorAll('.ed-catrow').length,
  scroll: document.documentElement.scrollWidth <= innerWidth }));
console.log('catalog', JSON.stringify(cat));
assert.ok(cat.imgs >= 5 && cat.rows >= 5 && cat.scroll, 'bảng cấu hình thiếu ảnh/hàng');
await page.screenshot({ path: `${OUT}/twin-catalog.png` });
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
assert.ok(await page.$eval('.twin-catalog', e => e.hidden) && await page.$eval('#twinHud', e => !e.hidden), 'Esc không đóng bảng cấu hình trước');
// tải lại trang, vào twin: chỉnh tay còn nguyên
await page.reload();
await page.click('#btnExamplePh');
await page.waitForSelector('#twinHud:not([hidden]) .twin-panel', { timeout: 120000 });
await page.waitForTimeout(1500);
const after9 = await page.evaluate(k => ({
  st: window.__twin.sim.lots.find(l => l.key === k).status, mw: window.__twin.hud.last[0].lots[k].powerMW,
  maxH: Math.max(0, ...window.__twin.world.buildings.filter(b => b.lot === k && b.levels === 6).map(b => b.height)),
}), LOT);
console.log('after reload', JSON.stringify(after9));
assert.ok(after9.st === 'vacant' && after9.mw === 0 && after9.maxH >= 6 * 3.2, 'chỉnh tay mất sau tải lại');

// Task 10: Tự chạy (điểm dừng rút ngắn qua móc kiểm thử) — đổi module, chạm chuột ⇒ dừng; Esc dừng trước khi thoát; phím H ẩn bảng
const mod = () => page.evaluate(() => window.__twin.module);
await page.evaluate(() => { window.__twin.tourMs = 1500; });
// form sửa đang mở ⇒ không chạy, nhắc; form giữ nguyên
await page.evaluate(k => window.__twin.selectLot(k), LOT);
await page.click('.twin-lotcard .ed-actions .twin-btn');
await page.click('#twinTourBtn');
const refused = await page.evaluate(() => ({ t: window.__twin.touring, hint: document.querySelector('.twin-hint').textContent, form: !document.querySelector('.ed-form').hidden }));
console.log('refused', JSON.stringify(refused));
assert.ok(!refused.t && refused.form && /Đóng form sửa/.test(refused.hint), 'tour chạy khi form sửa đang mở');
await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
const acks0 = await page.evaluate(() => window.__twin.events.filter(e => e.state === 'ack').length);
await page.click('#twinTourBtn');
assert.equal(await page.textContent('#twinTourBtn'), '■ Dừng');
await page.waitForFunction(() => window.__twin.module !== 'overview', null, { timeout: 10000 });
await page.waitForFunction(() => window.__twin.module === 'lease' && !document.querySelector('.twin-lotcard').hidden, null, { timeout: 15000 });
await page.screenshot({ path: `${OUT}/twin-tour.png` });
await page.keyboard.press('Shift');
assert.ok(await page.evaluate(() => window.__twin.touring), 'phím Shift dừng tour');
await page.waitForFunction(() => window.__twin.module === 'security', null, { timeout: 20000 }).catch(() => {}); // có sự kiện đỏ thì qua bước này
await page.mouse.click(683, 470);
const m0 = await mod();
await page.waitForTimeout(2000);
assert.ok(await mod() === m0 && !(await page.evaluate(() => window.__twin.touring)), 'chạm chuột không dừng tour');
assert.equal(await page.textContent('#twinTourBtn'), '▶ Tự chạy');
assert.equal(await page.evaluate(() => window.__twin.events.filter(e => e.state === 'ack').length), acks0, 'tour đánh dấu đã tiếp nhận');
assert.ok(await page.$eval('.twin-evcard', e => e.hidden), 'thẻ sự kiện còn sau khi dừng tour');
await page.click('#twinTourBtn');
await page.waitForTimeout(500);
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
assert.ok(!(await page.evaluate(() => window.__twin.touring)) && await page.$eval('#twinHud', e => !e.hidden), 'Esc không dừng tour / thoát twin luôn');
await page.keyboard.press('h');
const bare = await page.evaluate(() => ({
  on: document.getElementById('twinHud').classList.contains('twin--bare'), panel: !!document.querySelector('.twin-panel')?.offsetParent,
  alarms: getComputedStyle(document.querySelector('.twin-alarms')).visibility, clock: !!document.querySelector('.twin-clock').offsetParent, title: !!document.querySelector('.twin-title').offsetParent,
}));
console.log('bare', JSON.stringify(bare));
assert.ok(bare.on && !bare.panel && bare.alarms === 'hidden' && bare.clock && bare.title, 'phím H không ẩn bảng');
await page.screenshot({ path: `${OUT}/twin-bare.png` });
await page.keyboard.press('h');
assert.ok(await page.$eval('#twinHud', e => !e.classList.contains('twin--bare')) && await page.$eval('.twin-panel', e => !!e.offsetParent), 'phím H không hiện lại bảng');
// H/Esc vẫn chạy sau khi kéo thanh tua / đang chọn ô phân khu (chỉ ô chữ mới tính là đang gõ)
await page.focus('.twin-seek');
await page.keyboard.press('ArrowLeft');
await page.waitForTimeout(200);
assert.ok(await page.evaluate(() => document.activeElement.classList.contains('twin-seek') && document.getElementById('twinHud').classList.contains('twin--replay')), 'thanh tua không nhận phím');
await page.keyboard.press('h');
assert.ok(await page.$eval('#twinHud', e => e.classList.contains('twin--bare')), 'H không chạy khi thanh tua đang focus');
await page.keyboard.press('h');
assert.ok(await page.$eval('#twinHud', e => !e.classList.contains('twin--bare')), 'H lần hai không hiện lại bảng');
await page.click('.twin-live');
await page.focus('.twin-zone');
await page.keyboard.press('Escape'); // không tour, không form/thẻ, camera nhỏ ⇒ lớp cuối: thoát twin
await page.waitForTimeout(300);
assert.ok(await page.$eval('#twinHud', e => e.hidden), 'Esc không thoát twin khi ô phân khu đang focus');
// Isometric (máy quay trực giao) ⇒ twin tạm dùng phối cảnh để bay được, thoát thì trả lại
await page.selectOption('#styleSel', 'isometric');
await page.click('#btnTwin');
await page.waitForSelector('#twinHud:not([hidden]) .twin-panel');
assert.ok(await page.evaluate(() => window.__twin.world.camera === window.__twin.world.persp), 'twin không chuyển máy quay phối cảnh');
await page.click('#twinExit');
assert.ok(await page.evaluate(() => window.tinymap.world.camera === window.tinymap.world.ortho), 'thoát twin không trả lại Isometric');
await page.selectOption('#styleSel', 'default');

assert.deepEqual(real(), [], 'lỗi console');
await browser.close();
console.log('twin e2e: PASS');
