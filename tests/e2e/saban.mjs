// Kiểm thử trang sa bàn: build, chạy máy chủ (cổng 0) trên bản chép fixture, mở saban.html bằng Chromium (SwiftShader).
//   node tests/e2e/saban.mjs   -> tests/out/saban-mau.png (+ saban-songkhoai.png nếu có data/du-an/songkhoai)
// Thoát mã ≠ 0 nếu có pageerror, lỗi console, hoặc kiểm tra hỏng.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../server/index.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OUT = path.join(ROOT, 'tests/out');
mkdirSync(OUT, { recursive: true });

execFileSync(process.execPath, ['build.mjs'], { cwd: ROOT, stdio: 'inherit' });

const errors = [];
const fail = msg => { errors.push(msg); console.error('LỖI:', msg); };
const check = (ok, msg) => { if (ok) console.log('  ✓', msg); else fail(msg); };

async function startServer(dataRoot) {
  const server = createServer({ dataRoot, distRoot: path.join(ROOT, 'dist'), log: m => console.warn('[máy chủ]', m) });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}
const stopServer = s => new Promise(r => { s.closeAllConnections?.(); s.close(() => r()); });

// Mở trang mới; ghi lỗi trang/console (trừ lỗi HTTP mong đợi khi kiểm khung báo lỗi).
async function openPage(browser, url, { allowHttpErrors = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 });
  const pageErrors = [];
  page.on('pageerror', e => { pageErrors.push(e); fail('pageerror: ' + (e.stack || e.message)); });
  page.on('console', m => {
    if (m.type() !== 'error') return;
    if (allowHttpErrors && /Failed to load resource/.test(m.text())) return;
    fail('console.error: ' + m.text());
  });
  // chặn mạng ngoài (phông chữ Google)
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.goto(url);
  return { page, pageErrors };
}

// Toạ độ màn hình (client) của điểm cục bộ (x Đông, y Bắc), hoặc null nếu điểm bị che/khuất.
const screenOf = (page, x, y) => page.evaluate(([x, y]) => {
  const { stage } = window.saban;
  const cv = stage.renderer.domElement, r = cv.getBoundingClientRect();
  const v = stage.camera.position.clone().set(x, 0, -y).project(stage.camera);
  if (v.z >= 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return null;
  const sx = r.left + ((v.x + 1) / 2) * r.width, sy = r.top + ((1 - v.y) / 2) * r.height;
  return document.elementFromPoint(sx, sy) === cv ? { x: sx, y: sy } : null;
}, [x, y]);

const listCount = page => page.locator('.lp-list .lp-row').count();
const setOnly = (page, on) => page.locator('.lp-only').setChecked(on);
const settle = page => page.evaluate(() => new Promise(r => { let k = 0; const f = () => (++k >= 4 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
// đặt camera nhìn thẳng xuống lô để bấm chắc chắn (bay tới lô qua danh sách nhưng không chờ)
const lookDown = (page, x, y, dist) => page.evaluate(([x, y, dist]) => {
  const { stage } = window.saban;
  stage._fly?.done();
  stage.controls.target.set(x, 0, -y);
  stage.camera.position.set(x, dist, -y + dist * 0.05);
  stage.camera.lookAt(x, 0, -y);
  stage.controls.update();
}, [x, y, dist]);

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const tmpDirs = [];
try {
  // ================= fixture "mau" =================
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-e2e-'));
  tmpDirs.push(dataRoot);
  await fs.cp(path.join(ROOT, 'tests/fixtures/saban'), dataRoot, { recursive: true });
  const { server, base } = await startServer(dataRoot);
  try {
    console.log('== mau ==');
    const { page } = await openPage(browser, `${base}/saban.html?du-an=mau`);
    await page.waitForFunction(() => window.saban?.ready === true, null, { timeout: 60_000 });
    check(await page.title() === 'Khu mẫu — Sa bàn', `tiêu đề trang: ${await page.title()}`);
    check(await page.locator('#ten-du-an').textContent() === 'Khu mẫu', 'tên dự án ở thanh trên');
    check(await page.locator('.lp-only').isChecked(), '"Chỉ lô xây dựng" bật mặc định');
    check(await listCount(page) === 2, 'bật lọc: 2 lô');
    await setOnly(page, false);
    check(await listCount(page) === 3, 'tắt lọc: 3 lô');
    await setOnly(page, true);
    await page.locator('.lp-search').fill('02');
    check(await listCount(page) === 1, 'tìm "02": 1 lô');
    await page.locator('.lp-search').fill('');

    // ảnh toàn cảnh
    await settle(page);
    await page.screenshot({ path: path.join(OUT, 'saban-mau.png') });

    // bấm tâm phần thứ hai của CN-02
    const c2 = await page.evaluate(() => {
      const { proj } = window.saban.built;
      return proj.toXY((106.8118 + 106.8125) / 2, 20.9744);
    });
    const pt = await screenOf(page, c2[0], c2[1]);
    check(!!pt, 'tâm phần 2 của CN-02 nằm trong khung nhìn');
    if (pt) {
      await page.mouse.click(pt.x, pt.y);
      await settle(page);
      check(await page.locator('.lp-card').isVisible(), 'bấm lô mở thẻ chi tiết');
      check((await page.locator('.lp-card__ma').textContent()) === 'CN-02', 'thẻ hiện CN-02');
      const sel = await page.locator('.lp-row.is-sel').getAttribute('data-id').catch(() => null);
      check(sel === 'lo-0002', 'dòng CN-02 được đánh dấu trong danh sách');
      const card = await page.locator('.lp-card').innerText();
      check(/1,57 ha/.test(card) && /tính từ hình/.test(card) && /60%/.test(card) && /0 \(đợt 2\)/.test(card), 'thẻ có diện tích, mật độ, số công trình');
      await page.screenshot({ path: path.join(OUT, 'saban-mau-chon.png') });
    }

    // bấm đất trống ngoài khu → bỏ chọn
    const far = await page.evaluate(() => {
      const cv = window.saban.stage.renderer.domElement.getBoundingClientRect();
      return { x: cv.left + 12, y: cv.top + cv.height - 12 };
    });
    await page.mouse.click(far.x, far.y);
    await settle(page);
    check(await page.locator('.lp-card').isHidden(), 'bấm ngoài lô: đóng thẻ');
    check(await page.locator('.lp-row.is-sel').count() === 0, 'bấm ngoài lô: bỏ đánh dấu');

    // chọn trong danh sách → bay tới lô
    await page.locator('.lp-row[data-id="lo-0001"]').click();
    await page.waitForTimeout(1500);
    const tgt = await page.evaluate(() => { const t = window.saban.stage.controls.target; const l = window.saban.built.localLots.find(l => l.id === 'lo-0001'); return { d: Math.hypot(t.x - l.center[0], -t.z - l.center[1]) }; });
    check(tgt.d < 1, `chọn trong danh sách bay tới tâm lô (lệch ${tgt.d.toFixed(2)} m)`);
    check((await page.locator('.lp-card__ma').textContent()) === 'CN-01', 'chọn trong danh sách mở thẻ CN-01');

    // màn hẹp: bảng thu lại, nút "Danh sách lô" mở ra
    await page.setViewportSize({ width: 600, height: 800 });
    await settle(page);
    check(!(await page.locator('#panel').isVisible()) && await page.locator('#btn-panel').isVisible(), 'dưới 720 px: bảng thu lại, có nút mở');
    await page.locator('#btn-panel').click();
    await page.waitForTimeout(300);
    check(await page.locator('#panel').isVisible(), 'bấm nút: bảng mở');
    await page.screenshot({ path: path.join(OUT, 'saban-mau-hep.png') });
    await page.close();

    // dự án không tồn tại → khung báo lỗi + nút thử lại
    console.log('== khong-co ==');
    const before = errors.length;
    const { page: p2, pageErrors } = await openPage(browser, `${base}/saban.html?du-an=khong-co`, { allowHttpErrors: true });
    await p2.waitForSelector('.sb-status.is-error', { timeout: 30_000 });
    check(await p2.locator('#btn-retry').isVisible(), 'khung lỗi có nút "Thử lại"');
    const msg = await p2.locator('#status-msg').textContent();
    check(/Không tìm thấy dự án/.test(msg), `thông báo lỗi: ${msg}`);
    check(pageErrors.length === 0 && errors.length === before, 'không có pageerror');
    await p2.locator('#btn-retry').click();
    await p2.waitForSelector('.sb-status.is-error', { timeout: 30_000 });
    check(await p2.evaluate(() => window.saban.ready === false), 'thử lại vẫn báo lỗi, ready = false');
    await p2.close();
  } finally {
    await stopServer(server);
  }

  // ================= dữ liệu thật Sông Khoai (bỏ qua nếu không có) =================
  const real = path.join(ROOT, 'data/du-an/songkhoai');
  if (!existsSync(real)) console.log('== songkhoai: bỏ qua (không có data/du-an/songkhoai) ==');
  else {
    console.log('== songkhoai ==');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-e2e-sk-'));
    tmpDirs.push(root);
    await fs.cp(real, path.join(root, 'du-an/songkhoai'), { recursive: true });
    const { server, base } = await startServer(root);
    try {
      const t0 = Date.now();
      const { page } = await openPage(browser, `${base}/saban.html?du-an=songkhoai`);
      await page.waitForFunction(() => window.saban?.ready === true, null, { timeout: 60_000 });
      console.log(`  sẵn sàng sau ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      await setOnly(page, false);
      const n = await listCount(page);
      check(n === 293, `tắt lọc: ${n} dòng (mong 293)`);
      await setOnly(page, true);
      // đo khung hình 3 s ở toàn cảnh
      const fps = await page.evaluate(() => new Promise(r => { let k = 0; const t0 = performance.now(); const f = () => { k++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else r(k / ((performance.now() - t0) / 1000)); }; requestAnimationFrame(f); }));
      console.log(`  FPS toàn cảnh (SwiftShader, không đặt ngưỡng): ${fps.toFixed(1)}`);
      await page.screenshot({ path: path.join(OUT, 'saban-songkhoai.png') });

      // hướng Bắc/Nam đúng: bấm tâm HT-01 phải chọn HT-01
      const ht = await page.evaluate(() => {
        const lot = window.saban.canh.lo.find(l => l.ma === 'HT-01');
        const ll = window.saban.built.localLots.find(l => l.id === lot.id);
        return { id: lot.id, c: ll.center, size: ll.size };
      });
      await lookDown(page, ht.c[0], ht.c[1], Math.max(300, ht.size * 2.5));
      await settle(page);
      const pt = await screenOf(page, ht.c[0], ht.c[1]);
      check(!!pt, 'tâm HT-01 trong khung nhìn');
      if (pt) {
        await page.mouse.click(pt.x, pt.y);
        await settle(page);
        const ma = await page.locator('.lp-card__ma').textContent().catch(() => null);
        check(ma === 'HT-01', `bấm tâm HT-01 chọn ${ma}`);
      }
      // hình vẽ khớp toạ độ chọn: tô mọi lô đen, riêng HT-01 trắng, vẽ một khung và đọc điểm ảnh tại chỗ vừa bấm
      if (pt) {
        const px = await page.evaluate(([id, sx, sy]) => {
          const { stage, built } = window.saban;
          stage.renderer.setAnimationLoop(null);
          const e = built.lotMeshes.get(id), attr = e.mesh.geometry.getAttribute('color'), keep = attr.array.slice();
          attr.array.fill(0);
          attr.array.fill(1, e.start * 3, (e.start + e.count) * 3);
          attr.needsUpdate = true;
          const hi = stage.model.getObjectByName('Lô chọn'), edges = stage.model.getObjectByName('Viền lô');
          if (hi) hi.visible = false; edges.visible = false;
          const gl = stage.renderer.getContext(), cv = stage.renderer.domElement, r = cv.getBoundingClientRect();
          stage.renderer.render(stage.scene, stage.camera);
          const out = new Uint8Array(4);
          gl.readPixels(Math.round((sx - r.left) * cv.width / r.width), Math.round(cv.height - (sy - r.top) * cv.height / r.height), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
          attr.array.set(keep); attr.needsUpdate = true;
          if (hi) hi.visible = true; edges.visible = true;
          stage.renderer.setAnimationLoop(() => stage.frame());
          return [...out];
        }, [ht.id, pt.x, pt.y]);
        check(px[0] > 120 && px[1] > 120 && px[2] > 120, `điểm ảnh tại tâm HT-01 thuộc HT-01 khi vẽ (rgb ${px.slice(0, 3).join(',')})`);
      }
      await page.screenshot({ path: path.join(OUT, 'saban-songkhoai-ht01.png') });
      await page.close();
    } finally {
      await stopServer(server);
    }
  }
} finally {
  await browser.close();
  for (const d of tmpDirs) await fs.rm(d, { recursive: true, force: true });
}

if (errors.length) { console.error(`THẤT BẠI: ${errors.length} lỗi`); process.exit(1); }
console.log('ĐẠT');
