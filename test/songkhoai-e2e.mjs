// Kiểm thử đầu-cuối twin KCN Sông Khoai (Chromium headless, chặn mọi mạng ngoài).
// npm run build && node test/songkhoai-e2e.mjs
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const OUT = 'test/out';
mkdirSync(OUT, { recursive: true });
const html = readFileSync('dist/index.html');
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
await page.route('**/*', route => {
  const url = route.request().url();
  if (url.startsWith('http://tinymap.test/')) return route.fulfill({ body: html, contentType: 'text/html; charset=utf-8' });
  return route.abort('internetdisconnected'); // ô nền, WMS, Overpass, Nominatim, Open-Meteo, font...
});
const step = m => console.log('·', m);

await page.goto('http://tinymap.test/?noauto&test');
await page.waitForTimeout(800);

step('nạp KCN Sông Khoai, dựng cả khu, vào twin');
await page.click('#btnExampleSK');
await page.waitForSelector('#twinHud:not([hidden]) .twin-panel', { timeout: 240000 });
await page.waitForTimeout(1500);
assert.match(await page.textContent('#twinHud .twin-title'), /SÔNG KHOAI/);
assert.match(await page.textContent('#twinHud .twin-sim-tag'), /GIẢ LẬP/);
await page.screenshot({ path: `${OUT}/songkhoai-twin.png` });

step('ghim VR360: 18 ảnh 360 mở đúng ảnh trong tour; ô camera phát video drone');
const vr = await page.$$eval('a.pin--link', as => as.map(a => ({ href: a.href, label: a.textContent })));
assert.equal(vr.length, 18, 'số ghim VR360');
assert.ok(vr.every(v => v.href.startsWith('https://khaosat.datvangvietnam.net/amata/#media-name=')), 'link ghim VR360');
assert.ok(vr.some(v => /360° Ảnh 1$/.test(v.label)));
assert.equal(await page.$eval('.twin-cam', e => e.hidden), false, 'ô video drone bị ẩn');
assert.match(await page.$eval('.twin-cam video', v => v.src), /amata\/media\/video_.+_en\.mp4$/);
assert.match(await page.textContent('.twin-cam__name'), /không trực tiếp/);

step('An ninh: Chưa có dữ liệu, không camera giả');
await page.click('.twin-modules [data-module="security"]');
await page.waitForTimeout(1500);
const sec = await page.textContent('#twinHud');
assert.match(sec, /Chưa có dữ liệu/, 'An ninh: thiếu Chưa có dữ liệu');
assert.ok(!/\bC-\d\d\b/.test(sec), 'An ninh: có mã camera giả');
assert.ok(!/Báo khói tại lô/.test(await page.textContent('.twin-strip')), 'có cảnh báo khói dù không có đầu báo');
await page.screenshot({ path: `${OUT}/songkhoai-security.png` });

step('Giao thông: bãi đỗ và cổng Chưa có dữ liệu');
await page.click('.twin-modules [data-module="traffic"]');
await page.waitForTimeout(1500);
const tr = await page.textContent('#twinHud');
assert.ok((tr.match(/Chưa có dữ liệu/g) || []).length >= 2, 'Giao thông: thiếu Chưa có dữ liệu cho bãi đỗ và cổng');
await page.screenshot({ path: `${OUT}/songkhoai-traffic.png` });

step('Năng lượng: có 16 trạm biến áp');
await page.click('.twin-modules [data-module="energy"]');
await page.waitForTimeout(1500);
assert.equal(await page.$$eval('.twin-tba__r', rs => rs.length), 16, 'Năng lượng: số TBA');
await page.screenshot({ path: `${OUT}/songkhoai-energy.png` });

step('Môi trường, Cho thuê, KNK, Tổng quan chạy không lỗi');
for (const m of ['env', 'lease', 'ghg', 'overview']) {
  await page.click(`.twin-modules [data-module="${m}"]`);
  await page.waitForTimeout(800);
}
await page.screenshot({ path: `${OUT}/songkhoai-overview.png` });

step('thoát twin, nút Twin Sông Khoai hiện lại');
await page.click('#twinExit');
await page.waitForTimeout(500);
assert.ok(await page.$eval('#twinHud', e => e.hidden), 'Thoát twin không chạy');
assert.equal((await page.textContent('#btnTwin')).trim(), 'Twin Sông Khoai');

const real = errors.filter(e => !/net::ERR_|Failed to load resource|Open-Meteo|Failed to fetch/i.test(e));
assert.deepEqual(real, [], 'lỗi console: ' + real.join(' | '));
console.log('songkhoai e2e OK');
await browser.close();
