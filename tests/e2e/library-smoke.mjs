// Kiểm thử khói thư viện GLB (src/saban/library.js) trên Chromium thật + máy chủ thật + api.js thật.
//   node tests/e2e/library-smoke.mjs   -> tests/out/library-smoke.png (+ library-smoke-600.png)
// Máy chủ thử ở thư mục tạm (chép fixture saban), harness tests/e2e/harness/library-harness.js đóng gói bằng esbuild.
// Thoát mã ≠ 0 nếu có pageerror, console.error bất ngờ hoặc kiểm tra hỏng.
import { chromium } from 'playwright';
import * as esbuild from 'esbuild';
import fs from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../server/index.mjs';
import { createStore } from '../../server/store.mjs';
import { saveModel } from '../../server/models.mjs';
import { makeTiny, toGlb } from '../helpers/make-glb.mjs';
import { describeUploadError } from '../../src/saban/assets.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OUT = path.join(ROOT, 'tests/out');
mkdirSync(OUT, { recursive: true });

const errors = [];
const fail = msg => { errors.push(msg); console.error('LỖI:', msg); };
const check = (ok, msg) => { if (ok) console.log('  ✓', msg); else fail(msg); };

const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'library-e2e-'));
await fs.cp(path.join(ROOT, 'tests/fixtures/saban'), dataRoot, { recursive: true });

const bundle = await esbuild.build({
  entryPoints: [path.join(ROOT, 'tests/e2e/harness/library-harness.js')], absWorkingDir: ROOT,
  bundle: true, format: 'iife', write: false, target: ['es2020'], logLevel: 'warning',
});
const js = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = await fs.readFile(path.join(ROOT, 'src/saban/saban.css'), 'utf8');
const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Thử thư viện</title>
<style>${css}</style><style>html,body{height:100%}#lib{height:100vh;border-right:1px solid #333}</style></head>
<body><div id="lib"></div><script>${js}</script></body></html>`;
const harnessRoute = {
  method: 'GET', match: s => s.length === 1 && s[0] === 'library-harness.html',
  handler: (req, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(html); },
};
const server = createServer({ dataRoot, distRoot: path.join(ROOT, 'dist'), extraRoutes: [harnessRoute], log: m => console.warn('[máy chủ]', m) });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const glbOf = async dims => ({ name: 'x.glb', mimeType: 'model/gltf-binary', buffer: await toGlb(makeTiny(dims)) });
const named = (f, name) => ({ ...f, name });
const getModels = async () => (await (await fetch(`${base}/api/mo-hinh`)).json());

let expected4xx = 0;
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', e => fail('pageerror: ' + (e.stack || e.message)));
  page.on('console', m => {
    if (m.type() === 'warning') console.log('  (cảnh báo trang)', m.text());
    if (m.type() !== 'error') return;
    // trình duyệt tự ghi 4xx của fetch; các lần 409/422 là chủ ý của kịch bản (đếm để chắc đúng số lần)
    if (/Failed to load resource.*\b(409|422)\b/.test(m.text())) { expected4xx++; return; }
    fail('console.error: ' + m.text());
  });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.fulfill({ status: 200, body: '' }));
  // kho phiên bị chặn: setItem ném lỗi — thư viện vẫn phải chạy
  await page.addInitScript(() => { Storage.prototype.setItem = function () { throw new DOMException('chặn', 'QuotaExceededError'); }; });
  await page.goto(`${base}/library-harness.html?w=320`);
  await page.waitForFunction(() => window.harness?.ready || window.harness?.error, null, { timeout: 60_000 });
  const herr = await page.evaluate(() => window.harness.error);
  if (herr) throw new Error('harness: ' + herr);

  const cards = () => page.locator('.lib-card');
  const rowsText = () => page.locator('.lib-row').allInnerTexts();
  check(await cards().count() === 0 && (await page.locator('.lib-empty').innerText()).includes('trống'), 'thư viện trống: báo "Thư viện trống"');
  check(await page.evaluate(() => window.harness.layers.length === 1), 'onLayers gọi một lần lúc gắn');

  // ===== nhập =====
  console.log('== nhập ==');
  const okFile = named(await glbOf([10, 4, 20]), 'Nha-thu.glb');
  await page.locator('.lib-file').setInputFiles(okFile);
  await page.waitForFunction(() => document.querySelector('.lib-row[data-state="xong"]'), null, { timeout: 60_000 });
  check(await cards().count() === 1, 'tải GLB hợp lệ: thẻ xuất hiện');
  check((await rowsText())[0].includes('Nha-thu.glb') && (await rowsText())[0].includes('xong'), `dòng tiến độ "xong": ${(await rowsText())[0].replace(/\n/g, ' ')}`);
  await page.waitForFunction(() => document.querySelector('.lib-card img'), null, { timeout: 30_000 });
  const lib1 = (await getModels()).mh;
  check(lib1.length === 1 && /^[0-9a-f]{64}\.png$/.test(lib1[0].anh || ''), `ảnh xem trước dựng + lưu: anh=${lib1[0]?.anh?.slice(0, 12)}…`);
  const pr = await fetch(`${base}/files/mo-hinh/${lib1[0].anh}`);
  check(pr.status === 200 && pr.headers.get('content-type') === 'image/png', `GET /files/mo-hinh/<sha>.png → ${pr.status}`);
  check(await page.evaluate(() => window.harness.changed.length >= 1), 'onChanged được gọi');
  check(await cards().first().locator('.lib-name').innerText() === 'Nha-thu', 'tên thẻ lấy từ tên tệp bỏ .glb');
  const meta = await cards().first().innerText();
  check(/KB|MB|B →/.test(meta) && meta.includes('chưa đặt') && meta.includes('Công trình'), `thẻ có loại, dung lượng, "chưa đặt": ${meta.replace(/\n/g, ' | ')}`);
  const ia = await page.locator('.lib-card img').first().evaluate(i => ({ alt: i.alt, lazy: i.loading, ok: i.complete && i.naturalWidth > 0 }));
  check(ia.alt === '' && ia.lazy === 'lazy' && ia.ok, `ảnh: alt="", loading=lazy, tải được (${JSON.stringify(ia)})`);

  // GLB rác
  await page.locator('.lib-file').setInputFiles({ name: 'rac.glb', mimeType: 'model/gltf-binary', buffer: Buffer.from('đây không phải glb, chỉ là rác') });
  await page.waitForSelector('.lib-row[data-state="loi"]', { timeout: 30_000 });
  const rowRac = (await rowsText()).find(t => t.includes('rac.glb'));
  const junk = Buffer.from('đây không phải glb, chỉ là rác');
  const jres = await fetch(`${base}/api/mo-hinh`, { method: 'POST', headers: { 'Content-Type': 'model/gltf-binary' }, body: junk });
  const jbody = await jres.json();
  const expectJunk = describeUploadError(Object.assign(new Error(jbody.loi), { status: jres.status, ma: jbody.ma }));
  console.log('  (máy chủ trả cho GLB rác:', jres.status, jbody.ma, '→', expectJunk, ')');
  check(jres.status === 422 && jbody.ma === 'BAD_GLB' && expectJunk === 'Không phải tệp GLB hợp lệ.', `máy chủ: GLB rác → 422 ${jbody.ma}`);
  const rowTextRac = rowRac?.replace(/\n/g, ' ').replace(/\s*×\s*$/, '').trim();
  check(rowTextRac === `rac.glb lỗi: ${expectJunk}`, `GLB rác: dòng chính xác "${rowTextRac}"`);
  check(await cards().count() === 1 && (await getModels()).mh.length === 1, 'GLB rác: không thêm thẻ, thư viện không đổi');

  // .txt
  await page.locator('.lib-file').setInputFiles({ name: 'ghi-chu.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  const rowTxt = (await rowsText()).find(t => t.includes('ghi-chu.txt'));
  check(/Chỉ nhận \.glb/.test(rowTxt || ''), `.txt: "${rowTxt?.replace(/\n/g, ' ')}"`);
  check(await cards().count() === 1, '.txt: không có thẻ mới');
  await page.locator('.lib-row[data-state="loi"] .lib-x').first().click();
  await page.locator('.lib-row[data-state="loi"] .lib-x').first().click();
  check(await page.locator('.lib-row[data-state="loi"]').count() === 0, 'nút × bỏ dòng lỗi');

  // thêm cây + đèn để thử lọc: tên qua ?ten bằng cách đổi sau
  const treeF = named(await glbOf([2, 6, 2]), 'Cay-thu.glb');
  const lampF = named(await glbOf([1, 5, 1]), 'Den-duong.glb');
  await page.locator('.lib-file').setInputFiles([treeF, lampF]);
  await page.waitForFunction(() => document.querySelectorAll('.lib-row[data-state="xong"]').length >= 3, null, { timeout: 60_000 });
  check(await cards().count() === 3, 'nhiều tệp một lần: đủ 3 thẻ');

  // ===== đổi tên / loại =====
  console.log('== đổi tên ==');
  const cardOf = name => page.locator('.lib-item', { has: page.locator('.lib-name', { hasText: new RegExp(`^${name}$`) }) });
  await cardOf('Cay-thu').locator('.lib-menu-btn').click();
  check(await page.locator('.lib-menu [role=menuitem]').count() === 3 && await cardOf('Cay-thu').locator('.lib-menu-btn').getAttribute('aria-haspopup') === 'menu', 'menu thẻ: 3 mục, aria-haspopup=menu');
  await page.keyboard.press('Escape');
  check(await page.locator('.lib-menu').count() === 0 && await page.evaluate(() => document.activeElement.classList.contains('lib-menu-btn')), 'Esc đóng menu, tiêu điểm về nút menu');
  await cardOf('Cay-thu').locator('.lib-menu-btn').click();
  await page.locator('.lib-mi', { hasText: 'Đổi tên' }).click();
  await page.locator('.lib-form input[type=text]').fill('Cây xanh');
  await page.locator('.lib-form select').selectOption('cay');
  await page.locator('.lib-form button[type=submit]').click();
  await page.waitForSelector('.lib-form', { state: 'detached' });
  check(await cardOf('Cây xanh').count() === 1 && (await cardOf('Cây xanh').locator('.lib-loai').innerText()) === 'Cây', 'đổi tên + loại: thẻ cập nhật');
  const m2 = (await getModels()).mh.find(a => a.ten === 'Cây xanh');
  check(m2?.loai === 'cay', 'máy chủ lưu tên/loại mới');
  check(await page.evaluate(() => document.activeElement.classList.contains('lib-menu-btn')), 'tiêu điểm về nút menu sau khi lưu');
  await cardOf('Den-duong').locator('.lib-menu-btn').click();
  await page.locator('.lib-mi', { hasText: 'Đổi tên' }).click();
  await page.locator('.lib-form input[type=text]').fill('Đèn đường');
  await page.locator('.lib-form select').selectOption('den');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.lib-form', { state: 'detached' });
  check(await cardOf('Đèn đường').count() === 1, 'Enter trong biểu mẫu = Lưu');
  await cardOf('Nha-thu').locator('.lib-menu-btn').click();
  await page.locator('.lib-mi', { hasText: 'Đổi tên' }).click();
  await page.locator('.lib-form input[type=text]').fill('Nhà thử');
  await page.keyboard.press('Escape');
  check(await page.locator('.lib-form').count() === 0 && (await cardOf('Nhà thử').count()) === 0, 'Esc huỷ biểu mẫu, không lưu');

  // ===== lọc =====
  console.log('== lọc ==');
  const names = () => page.locator('.lib-name').allInnerTexts();
  await page.locator('.lib-chip', { hasText: 'Cây' }).click();
  check(JSON.stringify(await names()) === '["Cây xanh"]' && await page.locator('.lib-chip', { hasText: 'Cây' }).getAttribute('aria-pressed') === 'true', 'chip Cây: một thẻ, aria-pressed');
  await page.locator('.lib-chip', { hasText: 'Khác' }).click();
  check(await cards().count() === 0 && await page.locator('.lib-empty').isVisible(), 'chip Khác: trống, báo không khớp');
  await page.locator('.lib-chip', { hasText: 'Tất cả' }).click();
  check(await cards().count() === 3, 'chip Tất cả: đủ 3');
  await page.locator('.lib-search').fill('den duong');
  check(JSON.stringify(await names()) === '["Đèn đường"]', 'tìm "den duong" thấy "Đèn đường" (không dấu)');
  await page.locator('.lib-search').fill('xanh');
  check(JSON.stringify(await names()) === '["Cây xanh"]', 'tìm "xanh" thấy "Cây xanh"');
  await page.locator('.lib-search').fill('');
  check(JSON.stringify(await names()) === JSON.stringify(['Cây xanh', 'Đèn đường', 'Nha-thu']), `sắp theo tên: ${JSON.stringify(await names())}`);

  // ===== bàn phím =====
  console.log('== bàn phím ==');
  const tabs = await page.locator('.lib-card[tabindex="0"]').count();
  check(tabs === 1 && await cards().count() === 3, `tabindex lăn: đúng 1 thẻ tabindex=0 (${tabs})`);
  await cards().first().focus();
  await page.keyboard.press('ArrowDown');
  check(await page.evaluate(() => document.activeElement.querySelector?.('.lib-name')?.textContent) === 'Đèn đường', 'ArrowDown: tiêu điểm xuống thẻ 2');
  check(await page.locator('.lib-card[tabindex="0"]').count() === 1 && await page.evaluate(() => document.activeElement.tabIndex === 0), 'roving: thẻ có tiêu điểm giữ tabindex=0');
  await page.keyboard.press('ArrowUp');
  check(await page.evaluate(() => document.activeElement.querySelector?.('.lib-name')?.textContent) === 'Cây xanh', 'ArrowUp: về thẻ 1');
  await page.keyboard.press('End');
  check(await page.evaluate(() => document.activeElement.querySelector?.('.lib-name')?.textContent) === 'Nha-thu', 'End: thẻ cuối');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  const used1 = await page.evaluate(() => window.harness.used.slice());
  check(used1.length === 1 && used1[0] === m2.id, `Enter: onUse(asset) với id ${used1[0]}`);
  check(await cards().first().getAttribute('aria-selected') === 'true' && await page.evaluate(() => document.activeElement.classList.contains('lib-card')), 'thẻ đang dùng được đánh dấu, tiêu điểm giữ nguyên');
  await page.keyboard.press(' ');
  const used2 = await page.evaluate(() => window.harness.used.slice());
  check(used2.length === 2 && used2[1] === null && await cards().first().getAttribute('aria-selected') === 'false', 'Space lần hai: bỏ dùng → onUse(null)');
  await cards().nth(1).click();
  check((await page.evaluate(() => window.harness.used.slice())).at(-1) !== null, 'bấm chuột = dùng mẫu');
  await page.evaluate(() => window.harness.lib.setActive(null));
  check(await page.locator('.lib-card[aria-selected="true"]').count() === 0, 'setActive(null) bỏ đánh dấu');

  // ===== sai đơn vị =====
  console.log('== sai đơn vị ==');
  const bigF = named(await glbOf([3000, 10, 10]), 'Khu-3000.glb');
  await page.locator('.lib-file').setInputFiles(bigF);
  await page.waitForSelector('.lib-unit', { timeout: 60_000 });
  // nút hệ số khoá trong lúc còn dựng ảnh; chờ dòng xong rồi mới đọc máy chủ (tránh đọc trùng lúc rename trên Windows)
  await page.waitForSelector('.lib-row[data-state="xong"] .lib-unit', { timeout: 60_000 });
  const unitTxt = await page.locator('.lib-unit').innerText();
  check(/Kích thước .*3[.,]?000.*m có vẻ sai đơn vị/.test(unitTxt), `hộp sai đơn vị: ${unitTxt.replace(/\n/g, ' ')}`);
  const sug = await page.locator('.lib-unit .is-sug').getAttribute('data-he-so');
  check(sug === '0.001' && await page.locator('.lib-unit button').count() === 3, `3 nút hệ số, gợi ý ${sug} (3000 m → 0,001 cho 3 m)`);
  const before = (await getModels()).mh.find(a => a.ten === 'Khu-3000');
  await page.locator('.lib-unit button[data-he-so="0.01"]').click();
  await page.waitForFunction(() => !document.querySelector('.lib-unit'), null, { timeout: 30_000 });
  const after = (await getModels()).mh.find(a => a.ten === 'Khu-3000');
  check(before.bbox.x > 2900 && Math.abs(after.bbox.x - 30) < 0.5 && after.id === before.id && after.heSo === 0.01, `bbox ${before.bbox.x.toFixed(0)} → ${after.bbox.x.toFixed(2)} m, cùng id, heSo ${after.heSo}`);
  check((await getModels()).mh.length === 4, 'sửa hệ số tại chỗ, không thêm mô hình');
  await page.waitForFunction(id => { const c = document.querySelector(`.lib-card[data-id="${id}"] img`); return !!c; }, after.id, { timeout: 30_000 });

  // ===== xoá có chỗ đặt =====
  console.log('== xoá ==');
  const { rev: ctRev } = await (await fetch(`${base}/api/du-an/mau/canh`)).json().then(c => ({ rev: c.revCongTrinh }));
  const lib = (await getModels()).mh;
  const target = lib.find(a => a.ten === 'Cây xanh');
  const pres = await fetch(`${base}/api/du-an/mau/cong-trinh`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ moHinh: target.id, ten: 'Cây 1', lon: 106.81, lat: 20.975, z: 0, xoay: 0, tiLe: 1, rev: ctRev }),
  });
  check(pres.status === 201 || pres.status === 200, `tạo chỗ đặt qua API → ${pres.status}`);
  await cardOf('Cây xanh').locator('.lib-menu-btn').click();
  await page.locator('.lib-mi', { hasText: 'Xoá' }).click();
  check(await page.locator('.lib-confirm__q').innerText() === 'Xoá «Cây xanh»?', 'hộp xác nhận: Xoá «Cây xanh»?');
  await page.locator('.lib-confirm button', { hasText: /^Huỷ$/ }).click();
  check(await cardOf('Cây xanh').count() === 1 && await page.evaluate(() => document.activeElement.classList.contains('lib-menu-btn')), 'Huỷ: thẻ còn, tiêu điểm về nút menu');
  await cardOf('Cây xanh').locator('.lib-menu-btn').click();
  await page.locator('.lib-mi', { hasText: 'Xoá' }).click();
  await page.locator('.lib-confirm button', { hasText: /^Xoá$/ }).click();
  await page.waitForFunction(() => /Đang đặt ở 1 chỗ/.test(document.querySelector('.lib-confirm__q')?.textContent || ''), null, { timeout: 15_000 });
  check(await page.locator('.lib-confirm__q').innerText() === 'Đang đặt ở 1 chỗ — xoá cả các chỗ đặt?', '409 soCho: hỏi "Đang đặt ở 1 chỗ — xoá cả các chỗ đặt?"');
  check(await cardOf('Cây xanh').count() === 1, 'chưa xoá khi chưa xác nhận lần hai');
  await page.locator('.lib-confirm button', { hasText: /Xoá cả/ }).click();
  await page.waitForFunction(() => ![...document.querySelectorAll('.lib-name')].some(n => n.textContent === 'Cây xanh'), null, { timeout: 15_000 });
  check(await page.evaluate(() => document.activeElement.classList.contains('lib-card') && document.activeElement.querySelector('.lib-name').textContent) === 'Đèn đường', 'xoá xong: tiêu điểm sang thẻ kế bên (Đèn đường)');
  const canh2 = await (await fetch(`${base}/api/du-an/mau/canh`)).json();
  check(canh2.congTrinh.length === 0 && !canh2.thuVien.some(a => a.id === target.id), 'thẻ biến mất; chỗ đặt và mô hình đã xoá trên máy chủ');
  check(await page.evaluate(() => window.harness.conflicts.length === 0), 'không có xung đột rev giả');

  // ===== thay file =====
  console.log('== thay file ==');
  await cardOf('Đèn đường').locator('.lib-menu-btn').click();
  await page.locator('.lib-mi', { hasText: 'Thay file' }).click();
  await page.locator('.lib-form input[type=file]').setInputFiles(named(await glbOf([1, 8, 1]), 'moi.glb'));
  await page.waitForFunction(() => !document.querySelector('.lib-form'), null, { timeout: 30_000 });
  const den = (await getModels()).mh.find(a => a.ten === 'Đèn đường');
  check(Math.abs(den.bbox.y - 8) < 0.05, `thay file: bbox cao ${den.bbox.y.toFixed(2)} m (mong 8)`);

  // ===== số chỗ đã đặt + lớp =====
  console.log('== lớp ==');
  await page.evaluate(id => window.harness.lib.setCounts(new Map([[id, 3], ['mo-hinh-mat', 2]])), den.id);
  check((await cardOf('Đèn đường').locator('.lib-used').innerText()) === 'đã đặt 3 chỗ', 'setCounts: "đã đặt 3 chỗ"');
  const lay = await page.locator('.lib-lay').evaluateAll(rs => rs.map(r => r.querySelector('.lib-lay__name').textContent + '=' + r.querySelector('.lib-lay__n').textContent));
  check(JSON.stringify(lay) === JSON.stringify(['Công trình=0', 'Cây=0', 'Đèn=3', 'Khác=2']), `số đối tượng theo lớp (mô hình mất → Khác): ${lay}`);
  await page.locator('.lib-sw[data-lop="cay"][data-kind="visible"]').click();
  await page.locator('.lib-sw[data-lop="den"][data-kind="locked"]').click();
  const ls = await page.evaluate(() => window.harness.layers.at(-1));
  check(ls.visible.cay === false && ls.visible['cong-trinh'] === true && ls.locked.den === true && ls.locked.cay === false, `onLayers: ${JSON.stringify(ls)}`);
  check(await page.locator('.lib-sw[data-lop="cay"][data-kind="visible"]').getAttribute('aria-checked') === 'false', 'công tắc cập nhật aria-checked');
  check(await page.evaluate(() => window.harness.layers.length) === 3, 'storage bị chặn: vẫn chạy bình thường (3 lần onLayers)');

  // ===== ảnh chụp 320 / 600 =====
  await page.screenshot({ path: path.join(OUT, 'library-smoke.png') });
  const w320 = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, host: document.getElementById('lib').scrollWidth }));
  check(w320.host <= 322, `không tràn ngang ở 320 px (${JSON.stringify(w320)})`);
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.evaluate(() => { document.getElementById('lib').style.width = '600px'; });
  await page.screenshot({ path: path.join(OUT, 'library-smoke-600.png') });

  // ===== xung đột rev: tab khác sửa thư viện =====
  console.log('== xung đột ==');
  await page.evaluate(() => { document.getElementById('lib').style.width = '320px'; });
  const cur = (await getModels());
  const r0 = await fetch(`${base}/api/mo-hinh/${cur.mh[0].id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ten: 'Đổi từ nơi khác', rev: cur.rev }) });
  check(r0.ok, 'tab khác sửa thư viện (rev tăng)');
  await cardOf('Đèn đường').locator('.lib-menu-btn').click();
  await page.locator('.lib-mi', { hasText: 'Đổi tên' }).click();
  await page.locator('.lib-form input[type=text]').fill('Đèn mới');
  await page.locator('.lib-form button[type=submit]').click();
  await page.waitForSelector('.lib-banner:not([hidden])', { timeout: 15_000 });
  check((await page.locator('.lib-banner').innerText()).includes('Dữ liệu vừa thay đổi ở nơi khác') && await page.evaluate(() => window.harness.conflicts.length === 1), 'xung đột rev: biểu ngữ + onConflict');
  check((await getModels()).mh.every(a => a.ten !== 'Đèn mới'), 'dữ liệu nơi khác giữ nguyên');

  // ===== ảnh tự dựng cho mẫu chưa có ảnh (nạp thẳng vào đĩa, như 13 mẫu seed) =====
  console.log('== ảnh tự động ==');
  const seeded = await saveModel({ store: createStore(dataRoot), buf: await toGlb(makeTiny([6, 3, 6])), ten: 'Mẫu nạp sẵn', loai: 'khac' });
  check(seeded.anh == null, 'mẫu nạp sẵn chưa có ảnh');
  await page.reload();
  await page.waitForFunction(() => window.harness?.ready, null, { timeout: 60_000 });
  await page.waitForFunction(() => { const c = [...document.querySelectorAll('.lib-card')]; return c.length >= 4 && c.every(x => x.querySelector('img')); }, null, { timeout: 60_000 });
  check((await getModels()).mh.every(a => a.anh), 'nền tự dựng ảnh cho mẫu chưa có ảnh (lần lượt, không lỗi)');

  // ===== thư viện giả: tiêu điểm/biểu mẫu không bị dựng lại khi nền cập nhật =====
  console.log('== biểu mẫu giữ nguyên khi nền cập nhật ==');
  const png = (await getModels()).mh.find(a => a.anh).anh;
  const mkA = n => ({ id: `f${n}`, ten: `Mẫu ${n}`, loai: 'khac', file: `f${n}.glb`, anh: null, heSo: 1, bbox: { x: 1, y: 1, z: 1, min: [0, 0, 0], max: [1, 1, 1] }, dungLuong: { goc: 100, toiUu: 50 } });
  await page.evaluate(([a, png]) => { window.harness.fakeLib('fk1', { assets: a, png, mode: { preview: 'slow', patch: 'hold' } }); }, [[mkA(1), mkA(2)], png]);
  await page.locator('#fk1 .lib-item', { has: page.locator('.lib-name', { hasText: /^Mẫu 2$/ }) }).locator('.lib-menu-btn').click();
  await page.locator('#fk1 .lib-mi', { hasText: 'Đổi tên' }).click();
  const fkInput = page.locator('#fk1 .lib-form input[type=text]');
  await fkInput.fill('Tên đang gõ');
  await fkInput.focus();
  await page.evaluate(() => window.harness.fk.fk1.lib.setCounts(new Map([['f2', 4]])));
  await page.waitForFunction(() => window.harness.fk.fk1.calls.uploadPreview >= 2 && document.querySelectorAll('#fk1 .lib-card img').length === 2, null, { timeout: 30_000 });
  const fk1 = await page.evaluate(() => { const a = document.activeElement; return { inForm: !!a.closest('#fk1 .lib-form'), tag: a.tagName, value: a.value, used: document.querySelector('#fk1 [data-id="f2"] .lib-used').textContent }; });
  check(fk1.inForm && fk1.tag === 'INPUT' && fk1.value === 'Tên đang gõ', `nền dựng ảnh + setCounts: ô tên giữ tiêu điểm và chữ đã gõ (${JSON.stringify(fk1)})`);
  check(fk1.used === 'đã đặt 4 chỗ', 'thẻ vẫn cập nhật số chỗ khi biểu mẫu mở');
  await page.locator('#fk1 .lib-form select').focus();
  await page.locator('#fk1 .lib-form select').selectOption('den');
  await page.evaluate(() => window.harness.fk.fk1.lib.setCounts(new Map([['f2', 5]])));
  check(await page.evaluate(() => document.activeElement === document.querySelector('#fk1 .lib-form select') && document.querySelector('#fk1 .lib-form select').value === 'den'), 'select loại giữ tiêu điểm và giá trị sau repaint');
  await page.locator('#fk1 .lib-form button[type=submit]').click();
  await page.waitForFunction(() => window.harness.fk.fk1.calls.patchModel === 1);
  const allLocked = () => page.evaluate(() => [...document.querySelectorAll('#fk1 .lib-form input, #fk1 .lib-form select, #fk1 .lib-form button')].every(c => c.disabled));
  check(await allLocked(), 'đang gửi: biểu mẫu bị khoá');
  await page.evaluate(() => { const l = window.harness.fk.fk1.lib; l.setCounts(new Map([['f2', 6]])); l.setActive('f1'); });
  check(await allLocked(), 'repaint khi đang gửi: biểu mẫu VẪN khoá (không gửi đúp)');
  await page.evaluate(() => window.harness.fk.fk1.hold());
  await page.waitForFunction(() => !document.querySelector('#fk1 .lib-form'));
  check((await page.locator('#fk1 .lib-name').allInnerTexts()).includes('Tên đang gõ'), 'giải phóng gửi: đổi tên xong');
  check(await page.evaluate(() => window.harness.fk.fk1.calls.patchModel) === 1, 'patchModel đúng 1 lần');

  // ===== vòng ảnh nền dừng sau xung đột =====
  console.log('== xung đột trong vòng ảnh nền ==');
  await page.evaluate(([a, png]) => { window.harness.fakeLib('fk2', { assets: a, png, mode: { preview: 'conflict' } }); }, [[mkA(1), mkA(2), mkA(3)], png]);
  await page.waitForFunction(() => window.harness.fk.fk2.conflicts.length >= 1, null, { timeout: 15_000 });
  await page.waitForTimeout(1200);
  const fk2 = await page.evaluate(() => { const f = window.harness.fk.fk2; return { up: f.calls.uploadPreview, render: f.calls.render, conf: f.conflicts.length }; });
  check(fk2.up === 1 && fk2.render === 1 && fk2.conf === 1, `xung đột: vòng nền dừng — 1 render, 1 uploadPreview, 1 onConflict (${JSON.stringify(fk2)})`);
  check(await page.locator('#fk2 .lib-banner:not([hidden])').count() === 1, 'biểu ngữ xung đột hiện');
  await page.evaluate(() => { const f = window.harness.fk.fk2; f.mode.preview = 'ok'; f.lib.setAssets([1, 2, 3].map(n => ({ id: `f${n}`, ten: `Mẫu ${n}`, loai: 'khac', file: `f${n}.glb`, anh: null, heSo: 1, bbox: { x: 1, y: 1, z: 1, min: [0, 0, 0], max: [1, 1, 1] }, dungLuong: { goc: 1, toiUu: 1 } }))); });
  await page.waitForFunction(() => document.querySelectorAll('#fk2 .lib-card img').length === 3, null, { timeout: 30_000 });
  const fk2b = await page.evaluate(() => ({ up: window.harness.fk.fk2.calls.uploadPreview, conf: window.harness.fk.fk2.conflicts.length }));
  check(fk2b.up === 4 && fk2b.conf === 1, `setAssets của chủ: vòng nền chạy tiếp cho cả 3 mẫu (uploadPreview ${fk2b.up}, onConflict ${fk2b.conf})`);

  // ===== sửa đơn vị lỗi (trùng), dọn dòng, kéo thả =====
  console.log('== sửa đơn vị lỗi, dòng, kéo thả ==');
  await page.evaluate(([png]) => { window.harness.fakeLib('fk3', { assets: [], png, mode: { replace: 'trung' } }); }, [png]);
  await page.locator('#fk3 .lib-file').setInputFiles([named(await glbOf([1, 1, 1]), 'a.glb')]);
  await page.waitForSelector('#fk3 .lib-row[data-state="xong"] .lib-unit', { timeout: 15_000 });
  await page.locator('#fk3 .lib-unit button[data-he-so="0.01"]').click();
  await page.waitForFunction(() => document.querySelector('#fk3 .lib-row[data-state="loi"]'), null, { timeout: 15_000 });
  const fk3 = await page.locator('#fk3 .lib-row').first().innerText();
  check(/lỗi: Tệp này đã có trong thư viện/.test(fk3) && !/xong/.test(fk3), `fixUnit trùng: dòng "lỗi: …" không phải "xong" (${fk3.replace(/\n/g, ' ')})`);
  check(await page.locator('#fk3 .lib-unit button:not([disabled])').count() === 3, 'fixUnit lỗi: ba nút hệ số còn, bấm lại được');
  check(await page.evaluate(() => window.harness.fk.fk3.conflicts.length) === 0, 'trungVoi không gọi onConflict');
  const many = n => Array.from({ length: n }, (_, i) => named({ name: 'x', mimeType: 'model/gltf-binary', buffer: Buffer.from('x') }, `t${i}.glb`));
  await page.locator('#fk3 .lib-file').setInputFiles(many(22));
  await page.waitForFunction(() => document.querySelectorAll('#fk3 .lib-row[data-state="xong"]').length >= 22, null, { timeout: 30_000 });
  await page.locator('#fk3 .lib-file').setInputFiles([named({ name: 'x', mimeType: 'model/gltf-binary', buffer: Buffer.from('x') }, 'them.glb')]);
  await page.waitForFunction(() => document.querySelector('#fk3 .lib-row[data-state="xong"] .lib-row__name[title="them.glb"]'), null, { timeout: 30_000 });
  const nRows = await page.locator('#fk3 .lib-row').count();
  check(nRows <= 20 && await page.locator('#fk3 .lib-unit').count() === 1 && /a\.glb/.test(await page.locator('#fk3 .lib-row').first().innerText()), `dọn dòng >20 bỏ qua dòng còn hộp sai đơn vị (${nRows} dòng, dòng a.glb còn)`);

  const dragTest = await page.evaluate(() => {
    const host = document.getElementById('fk3');
    const drop = host.querySelector('.lib-drop'), child = drop.querySelector('.lib-drop__text');
    const mkDt = () => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'a.glb')); return dt; };
    const ev = (type, target) => { const e = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: mkDt() }); target.dispatchEvent(e); return e; };
    const out = {};
    out.winDrop = ev('drop', document.body).defaultPrevented;
    out.winOver = ev('dragover', document.body).defaultPrevented;
    ev('dragenter', drop); ev('dragenter', child); ev('dragleave', drop);
    out.afterLeaveParent = drop.classList.contains('is-over');
    ev('dragleave', child);
    out.afterLeaveAll = drop.classList.contains('is-over');
    const plain = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() });
    document.body.dispatchEvent(plain);
    out.plainPrevented = plain.defaultPrevented;
    return out;
  });
  check(dragTest.winDrop && dragTest.winOver, 'thả/kéo tệp ngoài vùng thả: preventDefault (không điều hướng trang)');
  check(dragTest.afterLeaveParent === true && dragTest.afterLeaveAll === false, `is-over không chớp khi dragleave có relatedTarget null (${JSON.stringify(dragTest)})`);
  check(dragTest.plainPrevented === false, 'kéo không phải tệp: không chặn');

  await page.evaluate(([png]) => { window.harness.fakeLib('fk4', { assets: [{ id: 's1', ten: 'Solo', loai: 'khac', file: 's.glb', anh: png, heSo: 1, bbox: { x: 1, y: 1, z: 1, min: [0, 0, 0], max: [1, 1, 1] }, dungLuong: { goc: 1, toiUu: 1 } }], png }); }, [png]);
  await page.locator('#fk4 .lib-menu-btn').click();
  await page.locator('#fk4 .lib-mi', { hasText: 'Xoá' }).click();
  await page.locator('#fk4 .lib-confirm button', { hasText: /^Xoá$/ }).click();
  await page.waitForFunction(() => !document.querySelector('#fk4 .lib-card'));
  check(await page.evaluate(() => document.activeElement === document.querySelector('#fk4 .lib-search')), 'xoá thẻ cuối: tiêu điểm về ô tìm');

  const disp = await page.evaluate(() => {
    const mkDt = () => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'a.glb')); return dt; };
    const fire = () => { const e = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: mkDt() }); document.body.dispatchEvent(e); return e.defaultPrevented; };
    const before = fire();
    for (const k of ['fk1', 'fk2', 'fk3', 'fk4']) window.harness.fk[k].lib.dispose();
    const mainPrev = fire(); // thư viện chính vẫn gắn → vẫn chặn
    window.harness.lib.dispose();
    const after = fire();
    return { before, mainPrev, after, emptied: window.harness.fk.fk4.host.children.length };
  });
  check(disp.before && disp.mainPrev && disp.after === false && disp.emptied === 0, `dispose: gỡ trình nghe kéo thả của cửa sổ khi thư viện cuối gỡ (${JSON.stringify(disp)})`);
  check(await page.locator('.lib-card').count() === 0, 'dispose: gỡ DOM');

  // ===== sessionStorage: khôi phục + giá trị hỏng (trang mới, kho không bị chặn) =====
  console.log('== sessionStorage ==');
  const KEY = 'saban.thu-vien.lop';
  const ctx2 = await browser.newContext({ viewport: { width: 700, height: 700 } });
  await ctx2.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.fulfill({ status: 200, body: '' }));
  const openWith = async stored => {
    const pg = await ctx2.newPage();
    pg.on('pageerror', e => fail('pageerror (kho): ' + (e.stack || e.message)));
    pg.on('console', m => { if (m.type() === 'error') fail('console.error (kho): ' + m.text()); });
    await pg.addInitScript(([k, v]) => { if (!sessionStorage.getItem('__seeded')) { sessionStorage.setItem(k, v); sessionStorage.setItem('__seeded', '1'); } }, [KEY, stored]);
    await pg.goto(`${base}/library-harness.html`);
    await pg.waitForFunction(() => window.harness?.ready || window.harness?.error, null, { timeout: 60_000 });
    return pg;
  };
  const saved = JSON.stringify({ visible: { 'cong-trinh': true, cay: false, den: true, khac: true }, locked: { 'cong-trinh': false, cay: false, den: true, khac: false } });
  let pg = await openWith(saved);
  check(await pg.evaluate(() => window.harness.error) === null, 'kho hợp lệ: gắn được');
  const st = await pg.evaluate(() => window.harness.layers[0]);
  check(st.visible.cay === false && st.locked.den === true && st.visible['cong-trinh'] === true, `khôi phục trạng thái lớp từ sessionStorage (${JSON.stringify(st)})`);
  check(await pg.locator('.lib-sw[data-lop="cay"][data-kind="visible"]').getAttribute('aria-checked') === 'false' && await pg.locator('.lib-sw[data-lop="den"][data-kind="locked"]').getAttribute('aria-checked') === 'true', 'công tắc phản ánh trạng thái khôi phục');
  await pg.locator('.lib-sw[data-lop="khac"][data-kind="visible"]').click();
  const persisted = await pg.evaluate(k => JSON.parse(sessionStorage.getItem(k)), KEY);
  check(persisted.visible.khac === false && persisted.visible.cay === false, 'bấm công tắc: ghi lại vào sessionStorage');
  await pg.close();
  for (const bad of ['{bad', '[]', '123', 'null', '"x"', '{"visible":{"cay":"no"},"locked":[]}']) {
    pg = await openWith(bad);
    const err = await pg.evaluate(() => window.harness.error);
    const d0 = await pg.evaluate(() => window.harness.layers[0]);
    const allDefault = d0 && ['cong-trinh', 'cay', 'den', 'khac'].every(k => d0.visible[k] === true && d0.locked[k] === false);
    check(err === null && allDefault, `kho hỏng ${bad}: gắn được, dùng mặc định`);
    await pg.close();
  }
  await ctx2.close();

  // ===== cuối cùng: số lỗi 4xx chủ ý =====
  check(expected4xx === 3, `đúng 3 lỗi 4xx chủ ý trên trang chính (422 GLB rác, 409 soCho, 409 rev): ${expected4xx}`);
  await page.close();
} finally {
  await browser.close();
  await new Promise(r => { server.closeAllConnections?.(); server.close(() => r()); });
  await fs.rm(dataRoot, { recursive: true, force: true });
}

if (errors.length) { console.error(`THẤT BẠI: ${errors.length} lỗi`); process.exit(1); }
console.log('ĐẠT');
