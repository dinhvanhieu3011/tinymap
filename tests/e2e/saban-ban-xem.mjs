// Dòng trạng thái "Bản xem công khai" ở trang sửa (task 12): hiện đúng chữ theo data/tiles/<id>/{hien-hanh,trang-thai}.json,
// tự làm tươi sau khi lưu (~1,5 s, không đợi chu kỳ 15 s) và theo chu kỳ 15 s; không pageerror / console.error.
//   node tests/e2e/saban-ban-xem.mjs   -> tests/out/saban-ban-xem.png
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../server/index.mjs';
import { createStore } from '../../server/store.mjs';
import { saveModel } from '../../server/models.mjs';
import { addBox, toGlb } from '../helpers/make-glb.mjs';
import { Document, Logger } from '@gltf-transform/core';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OUT = path.join(ROOT, 'tests/out');
mkdirSync(OUT, { recursive: true });
execFileSync(process.execPath, ['build.mjs'], { cwd: ROOT, stdio: 'inherit' });

const errors = [];
const fail = msg => { errors.push(msg); console.error('LỖI:', msg); };
const check = (ok, msg) => { if (ok) console.log('  ✓', msg); else fail(msg); };
const writeJson = async (p, v) => { await fs.mkdir(path.dirname(p), { recursive: true }); await fs.writeFile(p, JSON.stringify(v)); };

const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-banxem-e2e-'));
await fs.cp(path.join(ROOT, 'tests/fixtures/saban'), dataRoot, { recursive: true });
const d = new Document(); d.setLogger(new Logger(Logger.Verbosity.SILENT));
const buf = d.createBuffer();
d.createScene('s').addChild(d.createNode('Cay').setMesh(addBox(d, buf, [2, 6, 2], 'cay')).setTranslation([-1, 0, -1]));
const tree = await saveModel({ store: createStore(dataRoot), buf: await toGlb(d), ten: 'Cây thử', loai: 'cay' });

const TILES = path.join(dataRoot, 'tiles', 'mau');
const server = createServer({ dataRoot, distRoot: path.join(ROOT, 'dist'), log: m => console.warn('[máy chủ]', m) });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
  const page = await ctx.newPage();
  page.on('pageerror', e => fail('pageerror: ' + (e.stack || e.message)));
  let expectNetErr = false; // bước 5 cố ý chặn /ban-xem: trình duyệt tự ghi "Failed to load resource" cho yêu cầu bị chặn đó (và chỉ nó)
  page.on('console', m => {
    if (m.type() !== 'error') return;
    if (expectNetErr && /Failed to load resource: net::ERR_FAILED/.test(m.text())) return;
    fail('console.error: ' + m.text());
  });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  let reqs = 0;
  page.on('request', r => { if (/\/api\/du-an\/mau\/ban-xem$/.test(r.url())) reqs++; });
  const el = page.locator('#ban-xem');
  const textIs = async (re, timeout) => { try { await page.waitForFunction(r => new RegExp(r).test(document.getElementById('ban-xem').textContent) && !document.getElementById('ban-xem').hidden, re.source, { timeout }); return true; } catch { return false; } };

  await page.goto(`${base}/saban.html?du-an=mau&nen=so-do`);
  await page.waitForFunction(() => window.saban?.ready === true, null, { timeout: 60_000 });

  // 1) chưa có tệp nào
  check(await textIs(/^Bản xem công khai: chưa có bản dựng$/, 5_000), `chưa có bản dựng: "${await el.textContent()}"`);
  check(reqs >= 1, `đã hỏi /ban-xem (${reqs} lần)`);
  check(await el.getAttribute('aria-live') === 'polite' && await page.evaluate(() => document.activeElement?.id !== 'ban-xem'), 'aria-live=polite, không chiếm tiêu điểm');

  // con trỏ: trạng thái KHÔNG lỗi → dòng không nhận chuột (canvas bên dưới nhận được cú bấm)
  const probe = () => page.evaluate(() => {
    const e = document.getElementById('ban-xem'), r = e.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { pe: getComputedStyle(e).pointerEvents, hitIsPill: hit === e, hitTag: hit?.tagName ?? null, w: r.width, h: r.height };
  });
  { const p0 = await probe(); check(p0.w > 10 && p0.pe === 'none' && !p0.hitIsPill, `không lỗi: pointer-events=${p0.pe}, điểm giữa dòng rơi vào <${p0.hitTag}> (không phải dòng)`); }

  // 2) có bản + đang dựng; lưu một công trình → làm tươi sau ~1,5 s (xa chu kỳ 15 s)
  await writeJson(path.join(TILES, 'hien-hanh.json'), { rev: 2, ngayDung: '2026-12-01T10:05:00.000Z' });
  await writeJson(path.join(TILES, 'trang-thai.json'), { dangDung: true, batDau: '2026-12-08T00:00:00Z' });
  const t0 = Date.now();
  await page.evaluate(id => window.saban.place(id, 106.8093, 20.9742), tree.id);
  check(await textIs(/^Bản xem công khai: đang cập nhật…$/, 8_000), `sau khi lưu: "${await el.textContent()}"`);
  const dt = Date.now() - t0;
  check(dt < 12_000, `làm tươi nhờ lần lưu, không đợi chu kỳ 15 s (${dt} ms)`);

  // 3) xong: giờ địa phương (UTC+7) 10:05Z → 17:05 01/12 — nhờ chu kỳ 15 s (không thao tác gì)
  await writeJson(path.join(TILES, 'trang-thai.json'), { dangDung: false, loi: null, rev: 2, ketThuc: '2026-12-01T10:05:01.000Z' });
  const before = reqs;
  check(await textIs(/^Bản xem công khai: cập nhật lúc 17:05 01\/12$/, 20_000), `theo chu kỳ: "${await el.textContent()}"`);
  check(reqs > before, `chu kỳ gửi thêm yêu cầu (${before} → ${reqs})`);
  await page.screenshot({ path: path.join(OUT, 'saban-ban-xem.png') });

  // 4) lỗi dựng: chữ cố định, loi ở title (không là HTML)
  await writeJson(path.join(TILES, 'trang-thai.json'), { dangDung: false, loi: '<b>hỏng</b> validator', rev: 3 });
  await page.evaluate(() => window.saban.banXem.refresh());
  check(await textIs(/^Bản xem công khai: lỗi dựng — xem nhật ký$/, 5_000), `lỗi dựng: "${await el.textContent()}"`);
  check(await el.getAttribute('title') === '<b>hỏng</b> validator' && await el.locator('b').count() === 0, 'loi ở title, không dựng thành HTML');
  {
    const p1 = await probe();
    check(p1.pe !== 'none' && p1.hitIsPill, `lỗi dựng: pointer-events=${p1.pe}, điểm giữa dòng chính là dòng (tooltip title nhận được hover)`);
    const d = await page.evaluate(() => {
      const e = document.getElementById('ban-xem'), n = document.getElementById(e.getAttribute('aria-describedby') || '__none__');
      return { text: n?.textContent ?? null, bTags: n?.querySelectorAll('b').length ?? -1, visible: n ? n.getBoundingClientRect().width > 2 : null };
    });
    check(d.text === '<b>hỏng</b> validator' && d.bTags === 0 && d.visible === false, `lỗi dựng: loi có trong aria-describedby (văn bản thường, ẩn khỏi mắt): ${JSON.stringify(d)}`);
    check(await page.evaluate(() => document.activeElement?.id !== 'ban-xem' && document.getElementById('ban-xem').tabIndex === -1), 'dòng không focus được');
    { const bb = await el.boundingBox(); await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); } // hover thật tại tâm dòng
  }
  // hết lỗi → quay về không nhận chuột, không còn mô tả
  await writeJson(path.join(TILES, 'trang-thai.json'), { dangDung: false, loi: null, rev: 3 });
  await page.evaluate(() => window.saban.banXem.refresh());
  check(await textIs(/^Bản xem công khai: cập nhật lúc /, 5_000), 'hết lỗi: về trạng thái bình thường');
  { const p2 = await probe(); check(p2.pe === 'none' && !p2.hitIsPill && !(await el.getAttribute('aria-describedby')) && !(await el.getAttribute('title')), `hết lỗi: pointer-events=${p2.pe}, không còn title/mô tả`); }
  await writeJson(path.join(TILES, 'trang-thai.json'), { dangDung: false, loi: '<b>hỏng</b> validator', rev: 3 });
  await page.evaluate(() => window.saban.banXem.refresh());
  await textIs(/^Bản xem công khai: lỗi dựng/, 5_000);

  // 5) máy chủ không trả lời → ẩn dòng, không lỗi console ngoài lỗi mạng của chính yêu cầu bị chặn
  expectNetErr = true;
  await page.route(/\/ban-xem$/, route => route.abort());
  await page.evaluate(() => window.saban.banXem.refresh());
  await page.waitForFunction(() => document.getElementById('ban-xem').hidden, null, { timeout: 5_000 }).then(() => check(true, 'mất mạng /ban-xem: dòng bị ẩn'), () => check(false, 'mất mạng /ban-xem: dòng bị ẩn'));
  await page.close();
} finally {
  await browser.close();
  server.closeAllConnections?.();
  await new Promise(r => server.close(() => r()));
  await fs.rm(dataRoot, { recursive: true, force: true });
}
if (errors.length) { console.error(`THẤT BẠI: ${errors.length} lỗi`); process.exit(1); }
console.log('ĐẠT');
