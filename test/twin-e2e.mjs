// Kiểm thử đầu-cuối chế độ twin (Chromium headless, chặn mọi mạng ngoài, không cần fixture).
// npm run build && node test/twin-e2e.mjs
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const OUT = 'test/out';
mkdirSync(OUT, { recursive: true });
const html = readFileSync('dist/index.html');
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
// mọi module dựng được, không tràn
for (const m of ['lease', 'energy', 'env', 'ghg', 'security', 'traffic']) {
  await page.click(`.twin-modules [data-module="${m}"]`);
  await page.waitForTimeout(1100);
  await check('twin-1366-' + m);
}
await page.click('.twin-modules [data-module="overview"]');
await page.setViewportSize({ width: 1920, height: 1080 });
await page.waitForTimeout(1500);
await check('twin-1920');

// đồng hồ chạy theo giây
const c1 = await page.textContent('.twin-clock b');
await page.waitForTimeout(1300);
assert.notEqual(await page.textContent('.twin-clock b'), c1, 'đồng hồ không chạy');

// Esc thoát, nút Twin hiện lại và vào lại được
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
assert.ok(await page.$eval('#twinHud', e => e.hidden), 'Esc không thoát twin');
assert.ok(await page.$eval('#btnTwin', e => !e.hidden), 'nút Twin không hiện');
await page.click('#btnTwin');
await page.waitForSelector('#twinHud:not([hidden]) .twin-panel');
await page.click('#twinExit');
assert.ok(await page.$eval('#twinHud', e => e.hidden), 'nút Thoát twin không chạy');

assert.deepEqual(real(), [], 'lỗi console');
await browser.close();
console.log('twin e2e: PASS');
