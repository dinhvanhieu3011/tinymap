// Kiểm thử khói thẻ công trình (card.js) + bảng lô mở rộng (panel.js) trên Chromium thật + máy chủ thật (fixture saban).
//   node tests/e2e/card-smoke.mjs   -> tests/out/card-smoke.png, card-smoke-600.png
// Thoát mã ≠ 0 nếu có pageerror, console.error hoặc kiểm tra hỏng.
import { chromium } from 'playwright';
import * as esbuild from 'esbuild';
import fs from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../server/index.mjs';
import { lonLatToVn2000 } from '../../src/saban/vn2000.js';
import { makeEllipsoidProjection } from '../../src/saban/proj.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OUT = path.join(ROOT, 'tests/out');
mkdirSync(OUT, { recursive: true });

const errors = [];
const fail = msg => { errors.push(msg); console.error('LỖI:', msg); };
const check = (ok, msg) => { if (ok) console.log('  ✓', msg); else fail(msg); };

const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'card-e2e-'));
await fs.cp(path.join(ROOT, 'tests/fixtures/saban'), dataRoot, { recursive: true });
const SHA = 'a'.repeat(64), SHA2 = 'b'.repeat(64);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
await fs.mkdir(path.join(dataRoot, 'mo-hinh'), { recursive: true });
await fs.writeFile(path.join(dataRoot, 'mo-hinh', `${SHA}.png`), PNG);

const bundle = await esbuild.build({
  entryPoints: [path.join(ROOT, 'tests/e2e/harness/card-harness.js')], absWorkingDir: ROOT,
  bundle: true, format: 'iife', write: false, target: ['es2020'], logLevel: 'warning',
});
const js = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = await fs.readFile(path.join(ROOT, 'src/saban/saban.css'), 'utf8');
const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Thử thẻ công trình</title>
<style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>`;
const harnessRoute = {
  method: 'GET', match: s => s.length === 1 && s[0] === 'card-harness.html',
  handler: (req, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(html); },
};
const server = createServer({ dataRoot, distRoot: path.join(ROOT, 'dist'), extraRoutes: [harnessRoute], log: m => console.warn('[máy chủ]', m) });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const BB = { x: 10, y: 4, z: 20, min: [0, 0, -20], max: [10, 4, 0] };
const assets = {
  a1: { id: 'a1', ten: 'Nhà xưởng', loai: 'cong-trinh', file: `${SHA}.glb`, anh: `${SHA}.png`, heSo: 1, bbox: BB },
  a2: { id: 'a2', ten: 'Cây bàng', loai: 'cay', file: `${SHA2}.glb`, anh: null, heSo: 1, bbox: BB },
};
const ct1 = { id: 'c1', moHinh: 'a1', ten: 'Xưởng A', trangThai: 'da-dat', lon: 106.8095, lat: 20.9744, z: 1.5, xoay: 30, tiLe: 1, lo: ['lo-0001'], thuocTinh: {} };

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const open = async (ctx, query = '') => {
  const page = await ctx.newPage();
  page.on('pageerror', e => fail('pageerror: ' + (e.stack || e.message)));
  page.on('console', m => { if (m.type() === 'error') fail('console.error: ' + m.text()); });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.fulfill({ status: 200, body: '' }));
  await page.goto(`${base}/card-harness.html${query}`);
  await page.waitForFunction(() => window.harness?.ready || window.harness?.error, null, { timeout: 30_000 });
  const herr = await page.evaluate(() => window.harness.error);
  if (herr) throw new Error('harness: ' + herr);
  await page.evaluate(a => { window.harness.assets = a; }, assets);
  return page;
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 }, deviceScaleFactor: 1 });
  const page = await open(ctx);
  const show = ct => page.evaluate(c => window.harness.card.show(c), ct);
  const patches = () => page.evaluate(() => window.harness.patches.slice());
  const calls = () => page.evaluate(() => JSON.parse(JSON.stringify(window.harness.calls)));
  const F = k => page.locator(`.pc-f[data-field="${k}"] input`);
  const msgOf = k => page.locator(`.pc-f[data-field="${k}"] .pc-fmsg`);
  const reset = async () => { await page.evaluate(() => { window.harness.patches.length = 0; window.harness.mode = 'ok'; window.harness.snap = null; }); };
  const activeKey = () => page.evaluate(() => document.activeElement.dataset.focusKey);

  // ===== kết xuất =====
  console.log('== kết xuất ==');
  await show(ct1);
  check(await page.locator('.pc-name').inputValue() === 'Xưởng A', 'tên: Xưởng A');
  const info = await page.locator('.pc-info').innerText();
  check(info.includes('Công trình') && info.includes('aaaaaaaa'), `loại + file rút gọn 8 hex: ${info.replace(/\n/g, ' | ')}`);
  check(await page.locator('.pc-sub').innerText() === 'Công trình · Nhà xưởng', 'dòng phụ: loại · tên mẫu');
  check(info.includes('CN-01') && !info.includes('Ngoài lô'), 'lô: CN-01');
  const img = await page.locator('.pc-thumb img').evaluate(i => ({ src: i.getAttribute('src'), alt: i.alt }));
  await page.waitForFunction(() => { const i = document.querySelector('.pc-thumb img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 10_000 });
  check(img.src === `/files/mo-hinh/${SHA}.png` && img.alt === '', `ảnh /files/mo-hinh/<sha>.png tải được (${img.src.slice(0, 24)}…)`);
  const f0 = Object.fromEntries(await Promise.all(['e', 'n', 'lon', 'lat', 'z', 'xoay', 'tiLe'].map(async k => [k, await F(k).inputValue()])));
  const v0 = lonLatToVn2000(ct1.lon, ct1.lat);
  check(f0.e === v0.x.toFixed(3) && f0.n === v0.y.toFixed(3) && f0.lon === '106.8095000' && f0.lat === '20.9744000' && f0.z === '1.5' && f0.xoay === '30' && f0.tiLe === '1', `bảng số: ${JSON.stringify(f0)}`);
  check(/giả định/.test(await page.locator('.pc-badge-sys').innerText()), 'nhãn "VN2000 (giả định)"');
  check(/X = Bắc, Y = Đông/.test(await page.locator('.pc-f[data-field="e"] label').getAttribute('title')), 'chú thích quy ước X = Bắc, Y = Đông');
  check(await page.locator('.pc-f[data-field="e"] label').innerText() === 'Đông (E) (m)' && await page.locator('.pc-f[data-field="n"] label').innerText() === 'Bắc (N) (m)', 'nhãn Đông (E) / Bắc (N)');
  await show({ ...ct1, id: 'c2', ten: 'Cây ngoài', moHinh: 'a2', lo: [] });
  check((await page.locator('.pc-info').innerText()).includes('Ngoài lô') && await page.locator('.pc-sub').innerText() === 'Cây · Cây bàng', 'lo [] → "Ngoài lô"; loại Cây');
  check(await page.locator('.pc-thumb .pc-letter').innerText() === 'C', 'không ảnh → chữ cái');
  await show({ ...ct1, id: 'c3', ten: 'Hai lô', lo: ['lo-0001', 'lo-0002'] });
  check((await page.locator('.pc-info .pc-lo').innerText()) === 'CN-01, CN-02', 'hai lô: "CN-01, CN-02"');
  await show({ ...ct1, id: 'c4', ten: 'Chờ', trangThai: 'cho-dat', lon: null, lat: null, lo: [] });
  check((await page.locator('.pc-badge').innerText()) === 'Chờ đặt lại' && await F('e').isDisabled() && await F('e').inputValue() === '', 'cho-dat: nhãn "Chờ đặt lại", ô số trống + khoá');
  await show(null);
  check(await page.locator('#pc-card').isHidden(), 'show(null) ẩn thẻ');
  await show(ct1);
  await reset();

  // ===== sửa E: đúng một patch {lon,lat} =====
  console.log('== sửa số ==');
  await F('e').fill(String((Number(f0.e) + 10).toFixed(3)));
  await F('e').press('Enter');
  let p = await patches();
  check(p.length === 1 && p[0].id === 'c1' && Object.keys(p[0].patch).sort().join() === 'lat,lon', `E +10 m: một patch {lon,lat} (${JSON.stringify(p[0]?.patch)})`);
  const pr = makeEllipsoidProjection(ct1.lat, ct1.lon);
  const dx = (p[0].patch.lon - ct1.lon) * pr.kx, dy = (p[0].patch.lat - ct1.lat) * pr.ky;
  check(Math.abs(dx - 10) < 0.01 && Math.abs(dy) < 0.1, `Δlon·kx = ${dx.toFixed(4)} m (mong 10), Δlat·ky = ${dy.toFixed(4)} m (hội tụ lưới < 0,1)`);
  const back = lonLatToVn2000(p[0].patch.lon, p[0].patch.lat);
  check(Math.abs(back.x - (Number(f0.e) + 10)) < 1e-3 && Math.abs(back.y - Number(f0.n)) < 1e-3, `khứ hồi VN2000: E ${back.x.toFixed(4)}, N ${back.y.toFixed(4)}`);
  check(await F('lon').inputValue() === p[0].patch.lon.toFixed(7) && await F('e').inputValue() === back.x.toFixed(3), 'lon/lat và E/N đồng bộ sau khi áp');
  await page.mouse.click(5, 5);
  check((await patches()).length === 1, 'Enter rồi blur: vẫn đúng 1 patch (không gửi đúp)');
  await reset(); await show(ct1);

  await F('n').fill((Number(f0.n) - 7).toFixed(3));
  await F('n').press('Tab');
  p = await patches();
  const dyN = (p[0]?.patch.lat - ct1.lat) * pr.ky;
  check(p.length === 1 && Math.abs(dyN + 7) < 0.01, `N −7 m bằng Tab (blur): 1 patch, Δlat·ky = ${dyN.toFixed(4)} m`);
  await reset(); await show(ct1);
  await F('lon').fill('106,8123456');
  await F('lon').press('Enter');
  p = await patches();
  check(p.length === 1 && p[0].patch.lon === 106.8123456 && p[0].patch.lat === ct1.lat, `lon "106,8123456": ${JSON.stringify(p[0]?.patch)}`);
  check(await F('e').inputValue() === lonLatToVn2000(106.8123456, ct1.lat).x.toFixed(3), 'E đồng bộ theo lon mới');
  await reset(); await show(ct1);
  await F('tiLe').fill('12,5');
  await F('tiLe').press('Enter');
  await F('z').fill('12,5');
  await F('z').press('Enter');
  p = await patches();
  check(p.length === 2 && p[0].patch.tiLe === 12.5 && p[1].patch.z === 12.5, `"12,5" nhận cho tiLe và z: ${JSON.stringify(p.map(x => x.patch))}`);
  await reset(); await show(ct1);
  await F('xoay').fill('-90'); await F('xoay').press('Enter');
  await F('xoay').fill('725'); await F('xoay').press('Enter');
  p = await patches();
  check(p.length === 2 && p[0].patch.xoay === 270 && p[1].patch.xoay === 5, `xoay −90 → 270, 725 → 5 (${JSON.stringify(p.map(x => x.patch))})`);
  check(await F('xoay').inputValue() === '5', 'ô xoay hiện giá trị đã chuẩn hoá');
  await reset(); await show(ct1);

  // ===== không hợp lệ =====
  console.log('== không hợp lệ ==');
  for (const [k, txt, re] of [['z', 'abc', /số/], ['tiLe', '0', /0,01/], ['tiLe', '101', /100/], ['z', '1e999', /số/], ['lat', '91', /Vĩ độ/], ['e', '  ', /số/]]) {
    await F(k).fill(txt);
    await F(k).press('Enter');
    const bad = await F(k).getAttribute('aria-invalid');
    const outline = await F(k).evaluate(i => getComputedStyle(i).outlineStyle + '|' + getComputedStyle(i).borderTopColor);
    const m = (await msgOf(k).innerText()).trim();
    check(bad === 'true' && re.test(m) && /solid/.test(outline) && /255, 85, 70/.test(outline) && !(await msgOf(k).isHidden()), `${k}="${txt}": viền đỏ + "${m}"`);
  }
  check((await patches()).length === 0, 'chuỗi sai: không có patch nào');
  const a11y = await page.evaluate(() => { const w = document.querySelector('.pc-f[data-field="e"]'); const i = w.querySelector('input'), m = w.querySelector('.pc-fmsg'); return { role: m.getAttribute('role'), desc: i.getAttribute('aria-describedby'), id: m.id, inv: i.getAttribute('aria-invalid') }; });
  check(a11y.role === 'alert' && a11y.desc === a11y.id && a11y.inv === 'true', `ô lỗi: thông báo role=alert, aria-describedby trỏ tới nó (${JSON.stringify(a11y)})`);
  await F('e').fill('1');
  check(await F('e').getAttribute('aria-describedby') === null, 'gõ lại: bỏ aria-describedby');
  await F('xoay').fill('\u221290'); await F('xoay').press('Enter');
  check((await patches()).at(-1)?.patch.xoay === 270, 'dấu trừ Unicode "−90" → xoay 270');
  await show(ct1); await reset();
  await F('z').fill('3');
  check(await F('z').getAttribute('aria-invalid') === null && await msgOf('z').isHidden(), 'gõ lại: bỏ viền đỏ + thông báo');
  await F('z').press('Escape');
  check(await F('z').inputValue() === '1.5' && (await patches()).length === 0, 'Esc: ô z trở về 1.5, không patch');
  await show(ct1);
  await F('z').fill('1,5'); await F('z').press('Enter');
  check((await patches()).length === 0, 'giá trị không đổi (1,5 = 1.5): không gửi patch');
  await F('z').fill('4'); await page.locator('.pc-name').focus();
  check((await patches()).length === 1, 'blur thật (focus sang ô khác) commit');
  await reset(); await show(ct1);

  // ===== patch đang bay / bị từ chối =====
  console.log('== đang gửi ==');
  await page.evaluate(() => { window.harness.mode = 'hold'; });
  await F('z').fill('9'); await F('z').press('Enter');
  check(await F('z').isDisabled() && await F('e').isDisabled() && await page.locator('.pc-name').isDisabled() && await page.locator('.pc-addb').isDisabled(), 'đang gửi: ô số/tên/thêm bị khoá');
  check((await patches()).length === 1, 'đang gửi: một patch');
  await page.evaluate(() => window.harness.release());
  await page.waitForFunction(() => !document.querySelector('.pc-body').disabled);
  check(!(await F('z').isDisabled()) && await F('z').inputValue() === '9' && await activeKey() === 'z', 'xong: mở khoá, z = 9, tiêu điểm về ô z');
  await reset();
  await page.evaluate(() => { window.harness.mode = 'hold'; });
  await F('z').fill('77'); await F('z').press('Enter');
  await page.evaluate(() => window.harness.release('máy chủ bận'));
  await page.waitForFunction(() => !document.querySelector('.pc-body').disabled);
  check((await page.locator('.pc-err').innerText()) === 'lỗi: máy chủ bận' && await F('z').inputValue() === '9', 'bị từ chối: "lỗi: máy chủ bận", z khôi phục 9');
  await page.evaluate(() => { window.harness.mode = 'reject'; });
  await F('tiLe').fill('2'); await F('tiLe').press('Enter');
  await page.waitForFunction(() => /lỗi: máy chủ từ chối/.test(document.querySelector('.pc-err')?.textContent || ''));
  check(await F('tiLe').inputValue() === '1' && !(await F('tiLe').isDisabled()), 'Promise từ chối: "lỗi: …", tiLe khôi phục 1, mở khoá');
  await reset(); await show(ct1);

  // ===== đổi thẻ khi còn sửa dở: không gửi cho ai =====
  console.log('== đổi thẻ giữa chừng ==');
  const ct2 = { ...ct1, id: 'c2', ten: 'Xưởng B', z: 7, tiLe: 2, thuocTinh: { Ghi: 'c2' } };
  await F('z').fill('9'); // chưa blur/Enter
  await show(ct2);
  check((await patches()).length === 0, 'gõ z=9 ở c1 (không blur) rồi show(c2): KHÔNG có patch nào');
  check(await F('z').inputValue() === '7' && await page.locator('.pc-name').inputValue() === 'Xưởng B', 'c2 hiện giá trị của chính nó (z 7), không dính chữ gõ dở của c1');
  await show(ct1);
  check(await F('z').inputValue() === '1.5' && (await patches()).length === 0, 'quay lại c1: z là 1.5 (sửa dở đã bỏ), vẫn không patch');
  await page.locator('.pc-name').fill('Tên dở'); // chưa blur
  await show(ct2);
  check((await patches()).length === 0 && await page.locator('.pc-name').inputValue() === 'Xưởng B', 'tên gõ dở ở c1 rồi show(c2): không patch, c2 giữ tên');
  await show({ ...ct1, thuocTinh: { Ghi: 'c1' } });
  await page.locator('.pc-prop__v').first().fill('sửa dở');
  await show(ct2);
  check((await patches()).length === 0 && await page.locator('.pc-prop__v').first().inputValue() === 'c2', 'giá trị thuộc tính gõ dở ở c1 rồi show(c2): không patch, c2 giữ "c2"');
  await show({ ...ct1, thuocTinh: { Ghi: 'c1' } });
  await page.locator('.pc-addk').fill('Khoá dở'); await page.locator('.pc-addv').fill('x');
  await show(null);
  check((await patches()).length === 0, 'ô thêm thuộc tính dở rồi show(null): không patch');
  await show(ct1);

  // ===== kết thúc muộn của công trình cũ không đụng thẻ mới =====
  console.log('== patch muộn của thẻ cũ ==');
  await page.evaluate(() => { window.harness.mode = 'hold'; });
  await F('z').fill('9'); await F('z').press('Enter');
  check(await F('z').isDisabled() && (await patches()).length === 1, 'c1: patch đang bay, c1 bị khoá');
  await show(ct2);
  check(!(await F('z').isDisabled()) && !(await page.locator('.pc-name').isDisabled()) && await page.locator('.pc-body').getAttribute('aria-busy') === 'false', 'show(c2) khi c1 còn bay: c2 KHÔNG bị khoá theo');
  await F('tiLe').fill('5'); // c2 sửa dở, tiêu điểm đang ở ô tiLe
  await page.evaluate(() => window.harness.release('c1 hỏng muộn'));
  await page.waitForTimeout(150);
  const late = await page.evaluate(() => ({ errHidden: document.querySelector('.pc-err').hidden, errText: document.querySelector('.pc-err').textContent, tiLe: document.querySelector('.pc-f[data-field="tiLe"] input').value, dis: document.querySelector('.pc-body').disabled, key: document.activeElement.dataset.focusKey, z: document.querySelector('.pc-f[data-field="z"] input').value, name: document.querySelector('.pc-name').value }));
  check(late.errHidden && late.errText === '' && late.tiLe === '5' && !late.dis && late.key === 'tiLe' && late.z === '7' && late.name === 'Xưởng B', `c1 bị từ chối muộn: c2 không lỗi, giữ tiLe gõ dở "5", còn mở khoá, tiêu điểm ở tiLe (${JSON.stringify(late)})`);
  check((await patches()).length === 1, 'chỉ có patch của c1, không patch cho c2');
  await show(ct1);
  check(!(await F('z').isDisabled()) && await page.locator('.pc-err').isHidden(), 'quay lại c1 sau khi patch kết thúc: mở khoá, không lỗi');
  // c1 bay, sang c2, c2 cũng bay: kết thúc của c1 không mở khoá c2
  await reset();
  await page.evaluate(() => { window.harness.mode = 'hold'; });
  await F('z').fill('8'); await F('z').press('Enter');
  await page.evaluate(() => { window.harness.c1hold = window.harness.hold; window.harness.hold = null; });
  await show(ct2);
  await F('z').fill('6'); await F('z').press('Enter');
  check(await F('z').isDisabled() && (await patches()).length === 2, 'c2 có patch bay riêng: bị khoá');
  await page.evaluate(() => window.harness.c1hold.res());
  await page.waitForTimeout(150);
  check(await F('z').isDisabled(), 'patch c1 xong muộn: c2 vẫn khoá (theo yêu cầu của chính nó)');
  await page.evaluate(() => window.harness.release());
  await page.waitForFunction(() => !document.querySelector('.pc-body').disabled);
  check(await F('z').inputValue() === '6', 'patch c2 xong: mở khoá, z = 6');
  await reset(); await show(ct1);

  // ===== tên =====
  console.log('== tên ==');
  await page.locator('.pc-name').fill('Xưởng B'); await page.locator('.pc-name').press('Enter');
  p = await patches();
  check(p.length === 1 && JSON.stringify(p[0].patch) === '{"ten":"Xưởng B"}', 'tên: Enter commit {ten}');
  await reset(); await show(ct1);
  await page.locator('.pc-name').fill('Đang gõ'); await page.locator('.pc-name').press('Escape');
  check(await page.locator('.pc-name').inputValue() === 'Xưởng A' && (await patches()).length === 0, 'Esc: tên trở về, không patch');
  await page.locator('.pc-name').fill('   '); await page.locator('.pc-name').press('Enter');
  check(await page.locator('.pc-name').getAttribute('aria-invalid') === 'true' && (await patches()).length === 0, 'tên rỗng: bị từ chối');
  await page.locator('.pc-name').press('Escape');
  await page.locator('.pc-name').fill('Tên mới'); await F('z').focus();
  p = await patches();
  check(p.length === 1 && p[0].patch.ten === 'Tên mới', 'tên: blur commit đúng một lần');
  await reset(); await show(ct1);

  // ===== thuộc tính =====
  console.log('== thuộc tính ==');
  const pmsg = () => page.locator('.pc-add ~ .pc-fmsg');
  await page.locator('.pc-addk').fill('Chủ đầu tư'); await page.locator('.pc-addv').fill('Công ty X');
  await page.locator('.pc-addb').click();
  p = await patches();
  check(p.length === 1 && JSON.stringify(p[0].patch) === '{"thuocTinh":{"Chủ đầu tư":"Công ty X"}}', `thêm thuộc tính: ${JSON.stringify(p[0]?.patch)}`);
  check(await page.locator('.pc-prop').count() === 1 && await page.locator('.pc-addk').inputValue() === '', 'dòng mới hiện, ô thêm được xoá');
  await page.locator('.pc-addk').fill('Chủ đầu tư'); await page.locator('.pc-addv').fill('khác'); await page.locator('.pc-addv').press('Enter');
  check((await pmsg().innerText()) === 'Khoá đã có.' && (await patches()).length === 1, 'khoá trùng: "Khoá đã có.", không patch');
  await page.locator('.pc-addk').fill('__proto__'); await page.locator('.pc-addb').click();
  check((await pmsg().innerText()) === 'Khoá này không được dùng.' && (await patches()).length === 1, '__proto__: bị từ chối, không patch');
  await page.locator('.pc-addk').fill('k'.repeat(80));
  check((await page.locator('.pc-addk').inputValue()).length === 64, 'khoá dài hơn 64 ký tự: ô tự cắt ở 64');
  await page.locator('.pc-addk').fill('Số tầng'); await page.locator('.pc-addv').fill('12'); await page.locator('.pc-addb').click();
  p = await patches();
  check(p.length === 2 && p[1].patch.thuocTinh['Số tầng'] === 12 && p[1].patch.thuocTinh['Chủ đầu tư'] === 'Công ty X', 'giá trị "12" lưu thành số 12, giữ khoá cũ');
  const valIn = page.locator('.pc-prop__v').first();
  await valIn.fill('Công ty Y'); await valIn.press('Enter');
  p = await patches();
  check(p.length === 3 && p[2].patch.thuocTinh['Chủ đầu tư'] === 'Công ty Y', 'sửa giá trị tại chỗ + Enter');
  await page.locator('.pc-x').first().click();
  p = await patches();
  check(p.length === 4 && !('Chủ đầu tư' in p[3].patch.thuocTinh) && p[3].patch.thuocTinh['Số tầng'] === 12, 'xoá thuộc tính: patch không còn khoá đó');
  check(await page.locator('.pc-prop').count() === 1, 'danh sách còn 1 dòng');
  await reset(); await show(ct1);

  // ===== nút =====
  console.log('== nút ==');
  const xoaBtn = () => page.locator('.pc-actions .pc-btn', { hasText: /^Xoá$/ });
  await xoaBtn().click();
  check((await page.locator('.pc-confirm__q').innerText()) === 'Xoá «Xưởng A»?' && (await calls()).del.length === 0, 'Xoá bước 1: hỏi xác nhận, chưa xoá');
  await page.locator('.pc-actions .pc-btn', { hasText: /^Huỷ$/ }).click();
  check((await calls()).del.length === 0 && await xoaBtn().count() === 1 && await activeKey() === 'del', 'Huỷ: không xoá, tiêu điểm về Xoá');
  await xoaBtn().click();
  await page.keyboard.press('Escape');
  check(await page.locator('.pc-confirm__q').count() === 0, 'Esc trong xác nhận: quay về');
  await xoaBtn().click();
  await page.locator('.pc-actions .pc-btn--danger').click();
  check(JSON.stringify((await calls()).del) === '["c1"]', 'Xoá bước 2: onDelete("c1") đúng một lần');
  await show(null); await show(ct1);
  await page.locator('.pc-actions .pc-btn', { hasText: 'Nhân bản' }).click();
  check(JSON.stringify((await calls()).dup) === '["c1"]', 'Nhân bản: onDuplicate("c1")');
  await page.locator('.pc-actions .pc-btn', { hasText: 'Xem chi tiết' }).click();
  check(JSON.stringify((await calls()).detail) === '["c1"]', 'Xem chi tiết: onOpenDetail(ct)');
  await page.locator('.pc-close').click();
  check((await calls()).close === 1, 'nút ✕: onClose');
  // bấm đúp khi Promise của chủ chưa xong: gọi đúng một lần
  await show(null); await show(ct1);
  await page.evaluate(() => { window.harness.actionMode = 'hold'; window.harness.calls.dup.length = 0; window.harness.calls.del.length = 0; });
  await page.locator('.pc-actions .pc-btn', { hasText: 'Nhân bản' }).dblclick();
  check((await calls()).dup.length === 1 && await page.locator('.pc-actions .pc-btn', { hasText: 'Nhân bản' }).isDisabled(), 'bấm đúp Nhân bản: onDuplicate gọi 1 lần, nút khoá trong lúc chờ');
  await page.evaluate(() => window.harness.releaseAction());
  await page.waitForFunction(() => !document.querySelector('.pc-actions button:disabled'));
  check(!(await page.locator('.pc-actions .pc-btn', { hasText: 'Nhân bản' }).isDisabled()), 'Promise xong: nút Nhân bản mở lại');
  await xoaBtn().click();
  await page.locator('.pc-actions .pc-btn--danger').dblclick();
  check((await calls()).del.length === 1 && await page.locator('.pc-actions .pc-btn--danger').isDisabled(), 'bấm đúp xác nhận Xoá: onDelete gọi 1 lần, nút khoá');
  await page.evaluate(() => { window.harness.releaseAction(); window.harness.actionMode = 'ok'; });
  await page.waitForFunction(() => !document.querySelector('.pc-actions button:disabled'));
  await show(null); await show(ct1);
  check(await page.locator('.pc-snap').isHidden(), 'snapAngle null: nút "Xoay song song" ẩn');
  await page.evaluate(() => { window.harness.snap = 33.5; });
  await show(ct1);
  check(await page.locator('.pc-snap').isVisible() && /33,5/.test(await page.locator('.pc-snap').innerText()), 'snapAngle 33,5: nút hiện');
  await page.locator('.pc-snap').click();
  p = await patches();
  check(p.length === 1 && JSON.stringify(p[0].patch) === '{"xoay":33.5}' && await F('xoay').inputValue() === '33.5', 'bấm "Xoay song song": patch {xoay: 33.5}, ô xoay cập nhật');
  await reset(); await show(ct1);

  // ===== an toàn DOM =====
  console.log('== an toàn DOM ==');
  const evil = '<img src=x onerror="window.__pwn=1">';
  await page.evaluate(a => { window.harness.assets = { ...a, a1: { ...a.a1, ten: '<b onclick="window.__pwn=2">đậm</b>' } }; }, assets);
  await show({ ...ct1, ten: evil, thuocTinh: { '<i>k</i>': '<script>window.__pwn=3</script>', n: 5 } });
  await page.waitForTimeout(300);
  const inert = await page.evaluate(() => ({
    pwn: window.__pwn, imgs: document.querySelectorAll('#pc-card img[src="x"]').length, scripts: document.querySelectorAll('#pc-card script').length,
    b: document.querySelectorAll('#pc-card b, #pc-card i').length, name: document.querySelector('.pc-name').value, sub: document.querySelector('.pc-sub').textContent,
    val: document.querySelector('.pc-prop__v').value, key: document.querySelector('.pc-prop__k').textContent,
  }));
  check(inert.pwn === undefined && inert.imgs === 0 && inert.scripts === 0 && inert.b === 0 && inert.name === evil && inert.val === '<script>window.__pwn=3</script>' && inert.key === '<i>k</i>' && inert.sub.includes('<b onclick'), 'tên/khoá/giá trị/tên mẫu có mã độc: hiển thị nguyên văn, không chạy');
  check(await page.locator('.pc-prop__v').nth(1).inputValue() === '5', 'giá trị số hiện "5"');
  await page.evaluate(a => { window.harness.assets = a; }, assets);
  await show(ct1);

  // ===== bàn phím =====
  console.log('== bàn phím ==');
  await page.locator('.pc-name').focus();
  const seq = [];
  for (let i = 0; i < 14; i++) { await page.keyboard.press('Tab'); seq.push(await page.evaluate(() => document.activeElement.dataset.focusKey || document.activeElement.className)); }
  console.log('  (thứ tự Tab từ tên:', seq.join(' → '), ')');
  const iE = seq.indexOf('e');
  check(iE >= 1 && seq.slice(iE, iE + 7).join() === 'e,n,lon,lat,z,xoay,tiLe' && seq.slice(iE + 7, iE + 10).join() === 'add-k,add-v,add-b', 'Tab: tên → ✕ → E → N → lon → lat → z → xoay → tiLe → khoá/giá trị/Thêm');
  check(/pc-btn--primary/.test(seq[iE + 10]) && /pc-btn/.test(seq[iE + 11]) && seq[iE + 12] === 'del', 'rồi Xem chi tiết → Nhân bản → Xoá');

  // ===== bảng lô mở rộng =====
  console.log('== bảng lô mở rộng ==');
  const ctA = { ...ct1, id: 'cA', ten: 'Xưởng A' };
  const ctB = { ...ct1, id: 'cB', ten: '<img src=x onerror="window.__pwn=9">', moHinh: 'a2' };
  const ctW = { ...ct1, id: 'cW', ten: 'Chờ 1', trangThai: 'cho-dat', lon: null, lat: null, lo: [] };
  await page.evaluate(([a, b, w]) => {
    window.harness.extras['lo-0001'] = { cts: [a, b], density: { matDo: 0.6523, vuot: true, dienTichDay: 6030, dienTichLo: 9245 }, choDat: [w] };
    window.harness.extras['lo-0002'] = { cts: [], density: { matDo: 0, vuot: null, dienTichDay: 0, dienTichLo: 15715 }, choDat: [] };
    window.harness.extras['lo-0003'] = { cts: [], density: null, choDat: [] };
    window.harness.panel.select('lo-0001');
  }, [ctA, ctB, ctW]);
  const lc = () => page.locator('.lp-card');
  check(/Công trình \(2\)/.test(await lc().innerText()) && await lc().locator('.lc-ct').count() === 2, 'thẻ lô: "Công trình (2)" + 2 nút');
  check((await lc().locator('.lc-ct').first().innerText()).replace(/\n/g, ' ') === 'Xưởng A Công trình', 'nút công trình: tên + loại');
  check(!/0 \(đợt 2\)/.test(await lc().innerText()), 'có getLotExtras: bỏ dòng "Công trình: 0 (đợt 2)"');
  const dens = await lc().locator('.lc-density__v').innerText();
  check(dens === '65,2% / 60%', `mật độ "${dens}"`);
  check((await lc().locator('.lc-density .lc-note').innerText()) === 'ước tính theo khối bao', 'chú thích "ước tính theo khối bao"');
  const warn = await lc().locator('.lc-warn').innerText();
  const border = await lc().locator('.lc-density').evaluate(e => getComputedStyle(e).borderTopColor);
  check(warn === 'Vượt chỉ tiêu mật độ' && border === 'rgb(255, 85, 70)', `vượt: cảnh báo + viền đỏ (${border})`);
  check(/Chờ đặt lại \(1\)/.test(await lc().innerText()) && await lc().locator('.lc-wait__row').count() === 1 && await lc().locator('.lc-wait button').count() === 0, '"Chờ đặt lại (1)": 1 dòng, chưa có nút hành động');
  const pwn = await page.evaluate(() => ({ p: window.__pwn, i: document.querySelectorAll('.lp-card img').length, t: document.querySelectorAll('.lc-ct')[1].textContent }));
  check(pwn.p === undefined && pwn.i === 0 && pwn.t.startsWith('<img'), 'tên công trình có mã độc trong thẻ lô: nguyên văn, không chạy');
  await lc().locator('.lc-ct').first().click();
  check(JSON.stringify((await calls()).pick) === '["cA"]', 'bấm công trình: onPickPlacement("cA")');
  await page.evaluate(() => window.harness.panel.select('lo-0002'));
  const t2 = await lc().innerText();
  check((await lc().locator('.lc-density__v').innerText()) === '0,0% / 60%' && await lc().locator('.lc-warn').count() === 0 && /Công trình \(0\)/.test(t2) && /Chờ đặt lại \(0\)/.test(t2) && /Không có/.test(await lc().locator('.lc-wait').innerText()), 'lô trống: 0,0% / 60%, không cảnh báo, "Không có"');
  await page.evaluate(() => window.harness.panel.select('lo-0003'));
  check((await lc().locator('.lc-density__n').innerText()) === '—' && await lc().locator('.lc-warn').count() === 0, 'density null → "—", không cảnh báo');
  await page.evaluate(() => { window.harness.extras['lo-0003'] = { cts: [], density: { matDo: 0.02, vuot: false }, choDat: [] }; window.harness.panel.refresh(); });
  check((await lc().locator('.lc-density__v').innerText()) === '2,0% / 5%' && await lc().locator('.lc-density.is-over').count() === 0, 'refresh() vẽ lại thẻ hiện tại: 2,0% / 5%, không đỏ');
  await page.evaluate(() => { window.harness.extras['lo-0003'] = { cts: [{ id: 'cZ', moHinh: 'khong-co', ten: 'Mồ côi' }], density: { matDo: 0.01, vuot: false, dienTichDay: 10 }, choDat: [] }; window.harness.panel.refresh(); });
  const t3 = await lc().innerText();
  check(!/NaN|undefined/.test(t3) && await lc().locator('.lc-density__a').count() === 0 && /Mồ côi/.test(t3), 'dienTichLo thiếu: không in "NaN m²"; mẫu không có trong thư viện: nút vẫn vẽ');
  await page.evaluate(() => { window.harness.panel.select(null); window.harness.panel.refresh(); });
  check(await lc().isHidden(), 'refresh() khi không chọn lô: không mở thẻ');
  await page.evaluate(() => window.harness.renderOutside([]));
  check(/Ngoài lô \(0\)/.test(await page.locator('#outside').innerText()) && /Không có/.test(await page.locator('#outside').innerText()), 'renderOutsideList rỗng');
  await page.evaluate(([a]) => window.harness.renderOutside([{ ...a, lo: [] }]), [ctA]);
  await page.locator('#outside .lc-ct').click();
  check(/Ngoài lô \(1\)/.test(await page.locator('#outside').innerText()) && (await calls()).pick.at(-1) === 'cA', 'renderOutsideList: nút → onPickPlacement');
  await page.locator('.lp-search').fill('cn-02');
  check(await page.locator('.lp-row').count() === 1, 'tìm lô vẫn chạy như đợt 1');
  await page.locator('.lp-search').fill('');

  // ===== ảnh chụp desktop =====
  await page.evaluate(() => {
    window.harness.snap = 90;
    window.harness.panel.select('lo-0001');
    window.harness.card.show({ id: 'c1', moHinh: 'a1', ten: 'Xưởng A', trangThai: 'da-dat', lon: 106.8095, lat: 20.9744, z: 1.5, xoay: 30, tiLe: 1, lo: ['lo-0001'], thuocTinh: { 'Chủ đầu tư': 'Công ty X', 'Số tầng': 3 } });
  });
  await F('tiLe').fill('abc'); await F('tiLe').press('Enter');
  await page.screenshot({ path: path.join(OUT, 'card-smoke.png') });
  await page.close();

  // ===== phiên bản cũ: không có getLotExtras =====
  console.log('== không có getLotExtras (đợt 1) ==');
  const pl = await open(ctx, '?legacy=1');
  await pl.evaluate(() => window.harness.panel.select('lo-0001'));
  const legacy = await pl.locator('.lp-card').innerText();
  check(/Công trình\s*0 \(đợt 2\)/.test(legacy) && await pl.locator('.lc-sec').count() === 0 && /Mật độ XD\s*60%/.test(legacy), `thẻ lô đợt 1 giữ nguyên: ${legacy.replace(/\n/g, ' | ')}`);
  await pl.evaluate(() => window.harness.panel.refresh());
  check(/0 \(đợt 2\)/.test(await pl.locator('.lp-card').innerText()), 'refresh() không phá thẻ đợt 1');
  await pl.close();

  // ===== màn hẹp 600: tấm đáy =====
  console.log('== 600 px ==');
  const ctxN = await browser.newContext({ viewport: { width: 600, height: 800 }, deviceScaleFactor: 1 });
  const pn = await open(ctxN, '?sheet=1');
  await pn.evaluate(() => window.harness.card.show({ id: 'c1', moHinh: 'a1', ten: 'Xưởng A', trangThai: 'da-dat', lon: 106.8095, lat: 20.9744, z: 1.5, xoay: 30, tiLe: 1, lo: ['lo-0001'], thuocTinh: { 'Chủ đầu tư': 'Công ty X' } }));
  await pn.waitForTimeout(250);
  const sheet = await pn.locator('#pc-card').evaluate(e => { const r = e.getBoundingClientRect(); return { pos: getComputedStyle(e).position, l: r.left, r: r.right, b: r.bottom, t: r.top, vh: innerHeight, vw: innerWidth, sw: document.documentElement.scrollWidth }; });
  check(sheet.pos === 'absolute' && sheet.l >= 0 && sheet.r <= sheet.vw && sheet.b <= sheet.vh + 0.5 && sheet.t >= 0 && sheet.sw <= sheet.vw, `thẻ thành tấm đáy trong khung (${JSON.stringify(sheet)})`);
  check(await pn.locator('#pc-card').evaluate(e => e.scrollHeight > e.clientHeight && getComputedStyle(e).overflowY === 'auto'), 'thẻ cuộn được khi dài');
  await pn.screenshot({ path: path.join(OUT, 'card-smoke-600.png') });
  await pn.close();
  await ctxN.close();
  await ctx.close();
} finally {
  await browser.close();
  await new Promise(r => { server.closeAllConnections?.(); server.close(() => r()); });
  await fs.rm(dataRoot, { recursive: true, force: true });
}

if (errors.length) { console.error(`THẤT BẠI: ${errors.length} lỗi`); process.exit(1); }
console.log('ĐẠT');
