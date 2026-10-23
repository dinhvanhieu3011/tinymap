// Kiểm thử đầu-cuối bằng Chromium headless, giả lập 4 máy chủ ngoài bằng dữ liệu fixture.
// node test/run.mjs <outdir> [--fast]
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { readFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const OUT = process.argv[2] || 'test/out';
const FAST = process.argv.includes('--fast');
mkdirSync(OUT, { recursive: true });
const html = readFileSync('dist/index.html');
const overpass = readFileSync('test/fixtures/overpass.json');
const parquet = readFileSync('test/fixtures/3545740281624133632.parquet');
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges' };
let parquetBytes = 0, parquetRequests = 0;
const log = [];

function png(r, g, b) { // ô bản đồ 1 màu 256x256
  const W = 256, raw = Buffer.alloc((W * 3 + 1) * W);
  for (let y = 0; y < W; y++) { raw[y * (W * 3 + 1)] = 0; for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3; const line = (x % 64 === 0 || y % 64 === 0); raw[o] = line ? r + 14 : r; raw[o + 1] = line ? g + 14 : g; raw[o + 2] = line ? b + 14 : b; } }
  const crc = (buf) => { let c, crcT = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; } let x = 0xffffffff; for (const v of buf) x = crcT[(x ^ v) & 0xff] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(W, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const tile = png(30, 32, 36);

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 });
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') log.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => log.push('[pageerror] ' + e.message));

await page.route('**/*', async route => {
  const req = route.request(), url = req.url();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
  if (url.startsWith('http://tinymap.test/')) return route.fulfill({ body: html, contentType: 'text/html; charset=utf-8' });
  if (url.includes('fonts.g')) return route.fulfill({ body: '', contentType: 'text/css' });
  if (url.includes('cartocdn.com')) return route.fulfill({ body: tile, contentType: 'image/png' });
  if (url.includes('overpass-api.de')) {
    await new Promise(r => setTimeout(r, FAST ? 300 : 9000));
    return route.fulfill({ body: overpass, contentType: 'application/json', headers: CORS }).catch(() => {});
  }
  if (url.includes('overpass.private.coffee')) { await new Promise(r => setTimeout(r, 900)); return route.fulfill({ body: overpass, contentType: 'application/json', headers: CORS }).catch(() => {}); }
  if (url.includes('maps.mail.ru')) return route.fulfill({ status: 429, body: 'rate limited', headers: CORS });
  if (url.includes('nominatim.openstreetmap.org/reverse')) return route.fulfill({ json: { display_name: 'Khương Thượng, Đống Đa, Hà Nội, Việt Nam', address: { quarter: 'Khương Thượng', city_district: 'Đống Đa', city: 'Hà Nội', country: 'Việt Nam', country_code: 'vn' } }, headers: CORS });
  if (url.includes('nominatim.openstreetmap.org/search')) return route.fulfill({ json: [{ name: 'Ngã Tư Sở', display_name: 'Ngã Tư Sở, Đống Đa, Hà Nội, Việt Nam', lat: '21.0030', lon: '105.8200', boundingbox: ['21.002', '21.004', '105.819', '105.821'] }], headers: CORS });
  if (url.includes('data.source.coop') && url.includes('list-type=2')) {
    const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>vida</Name><IsTruncated>false</IsTruncated>
      <Contents><Key>google-microsoft-open-buildings/geoparquet/by_country_s2/country_iso=VNM/3545740281624133632.parquet</Key><Size>${parquet.length}</Size></Contents>
      <Contents><Key>google-microsoft-open-buildings/geoparquet/by_country_s2/country_iso=VNM/3563754680133615616.parquet</Key><Size>1104781099</Size></Contents></ListBucketResult>`;
    return route.fulfill({ body: xml, contentType: 'application/xml', headers: CORS });
  }
  if (url.includes('data.source.coop') && url.endsWith('.parquet')) {
    const range = req.headers()['range'];
    parquetRequests++;
    if (!range) { parquetBytes += parquet.length; return route.fulfill({ body: parquet, headers: { ...CORS, 'Content-Length': String(parquet.length), 'Accept-Ranges': 'bytes' } }); }
    const m = /bytes=(\d+)-(\d*)/.exec(range);
    const start = +m[1], end = m[2] ? Math.min(+m[2], parquet.length - 1) : parquet.length - 1;
    const body = parquet.subarray(start, end + 1);
    parquetBytes += body.length;
    return route.fulfill({ status: 206, body, headers: { ...CORS, 'Content-Range': `bytes ${start}-${end}/${parquet.length}`, 'Accept-Ranges': 'bytes', 'Content-Type': 'application/octet-stream' } });
  }
  if (url.includes('rsapi.goong.io/Place/AutoComplete')) return route.fulfill({ json: { status: 'OK', predictions: [
    { description: 'Ngõ 150 Trường Chinh, Phường Khương Thượng, Quận Đống Đa, Thành phố Hà Nội', place_id: 'p1', structured_formatting: { main_text: 'Ngõ 150 Trường Chinh', secondary_text: 'Phường Khương Thượng, Quận Đống Đa, Thành phố Hà Nội' } },
    { description: '15 Phố Khương Thượng, Kim Liên, Hà Nội', place_id: 'p2', structured_formatting: { main_text: '15 Phố Khương Thượng', secondary_text: 'Kim Liên, Hà Nội' } } ] }, headers: CORS });
  if (url.includes('rsapi.goong.io/Place/Detail')) return route.fulfill({ status: 400, json: { error: 'x' }, headers: CORS });
  if (url.includes('rsapi.goong.io/geocode')) return route.fulfill({ json: { status: 'OK', results: [{ geometry: { location: { lat: 20.99946, lng: 105.83492 } } }] }, headers: CORS });
  if (url.includes('rsapi.goong.io/Geocode')) return route.fulfill({ json: { status: 'OK', results: [{ compound: { district: 'Đống Đa', commune: 'Khương Thượng', province: 'Hà Nội' } }] }, headers: CORS });
  if (url.includes('api.open-meteo.com')) {
    const time = [], temperature_2m = [], weather_code = [], relative_humidity_2m = [], wind_speed_10m = [], cloud_cover = [];
    const start = Date.UTC(2026, 9, 15);
    for (let h = 0; h < 24 * 16; h++) {
      const d = new Date(start + h * 3600e3); const hh = d.getUTCHours();
      time.push(d.toISOString().slice(0, 13) + ':00');
      temperature_2m.push(24 + 5 * Math.sin((hh - 9) / 24 * 2 * Math.PI)); weather_code.push(hh >= 14 && hh <= 15 ? 61 : hh < 6 ? 0 : 1);
      relative_humidity_2m.push(75); wind_speed_10m.push(8); cloud_cover.push(20);
    }
    return route.fulfill({ json: { utc_offset_seconds: 25200, timezone: 'Asia/Bangkok', hourly: { time, temperature_2m, weather_code, relative_humidity_2m, wind_speed_10m, cloud_cover } }, headers: CORS });
  }
  log.push('[unmocked] ' + url);
  return route.abort();
});

const t0 = Date.now();
await page.goto('http://tinymap.test/');
await page.waitForTimeout(1500);
await page.screenshot({ path: `${OUT}/01-building.png` });
await page.waitForFunction(() => document.getElementById('progress').hidden && !/Đang/.test(document.getElementById('infoTitle').textContent), null, { timeout: 90000 });
const buildMs = Date.now() - t0;
await page.waitForTimeout(1500);
const info = await page.evaluate(() => ({ title: infoTitle.textContent, line: infoLine.textContent, traffic: infoTrafficText.textContent, detail: infoDetail.innerText, log: [...pgLog.children].map(li => li.textContent) }));

async function setTime(min) {
  await page.evaluate(m => { const s = document.getElementById('tSlider'); s.value = String(m); s.dispatchEvent(new Event('input')); }, min);
  await page.waitForTimeout(1200);
}
await page.evaluate(() => { const d = document.getElementById('tDate'); d.value = '2026-10-22'; d.dispatchEvent(new Event('change')); });
await setTime(8 * 60 + 2);
await page.screenshot({ path: `${OUT}/02-day.png` });
await setTime(23 * 60 + 24);
await page.screenshot({ path: `${OUT}/03-night.png` });
await page.click('#btnTraffic');
await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/04-night-traffic.png` });
await page.click('#btnTraffic');
await setTime(15 * 60);
await page.screenshot({ path: `${OUT}/05-rain.png` });
await setTime(9 * 60);
await page.selectOption('#styleSel', 'illustration');
await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/06-illustration.png` });
await page.selectOption('#styleSel', 'isometric');
await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/07-isometric.png` });
await page.selectOption('#styleSel', 'pixel');
await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/08-pixel.png` });
await page.selectOption('#styleSel', 'default');
await page.click('#full3d');
await page.waitForTimeout(600);
// phóng sát vào để xem chi tiết
await page.click('#zIn'); await page.click('#zIn'); await page.click('#zIn');
await page.waitForTimeout(1000);
await page.screenshot({ path: `${OUT}/09-close.png` });
// bấm vào một ngôi nhà
const hit = await page.evaluate(() => { const w = tinymap.world; const b = w.buildings.reduce((a, x) => x.height > a.height ? x : a); const v = { x: b.c[0], y: b.height * 0.6, z: -b.c[1] }; const p = w.camera.position.clone().set(v.x, v.y, v.z).project(w.camera); const r = w.renderer.domElement.getBoundingClientRect(); return [r.left + (p.x + 1) / 2 * r.width, r.top + (1 - p.y) / 2 * r.height]; });
await page.mouse.click(hit[0], hit[1]);
await page.waitForTimeout(400);
const tip = await page.evaluate(() => !document.getElementById('tip').hidden && document.getElementById('tip').innerText);
await page.screenshot({ path: `${OUT}/10-tip.png` });
// tìm kiếm + vẽ đa giác
await page.click('#full3d');
await page.waitForTimeout(500);
await page.fill('#q', 'ngõ 150 Trường Chinh');
await page.waitForTimeout(1200);
await page.screenshot({ path: `${OUT}/11-search.png` });
await page.keyboard.press('Enter');
await page.waitForTimeout(800);
await page.click('#toolRect');
const mapBox = await page.locator('#map').boundingBox();
await page.mouse.move(mapBox.x + 80, mapBox.y + 120); await page.mouse.down();
await page.mouse.move(mapBox.x + 250, mapBox.y + 300, { steps: 6 });
await page.mouse.move(mapBox.x + 330, mapBox.y + 420, { steps: 6 });
await page.screenshot({ path: `${OUT}/12-drawing.png` });
await page.mouse.up();
await page.waitForTimeout(300);
const status = await page.evaluate(() => stTitle.textContent + ' | ' + stSub.textContent + ' | pin: ' + (document.querySelector('.place-pin__name')?.textContent || '-'));
// màn hình điện thoại
await page.setViewportSize({ width: 400, height: 820 });
await page.waitForTimeout(1200);
await page.screenshot({ path: `${OUT}/13-mobile.png` });

console.log(JSON.stringify({ buildMs, info, tip, status, parquetBytes, parquetRequests, parquetSize: parquet.length, log: log.slice(0, 40) }, null, 2));
await browser.close();
