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
import { makeEllipsoidProjection } from '../../src/saban/proj.js';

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

// Trang được phép lỗi tải tài nguyên NGOÀI máy chủ thử (ô ảnh vệ tinh khi mất mạng / bị từ chối).
const allowExternalErrors = new WeakSet();

// Mở trang mới; ghi lỗi trang/console (trừ lỗi HTTP mong đợi khi kiểm khung báo lỗi).
async function openPage(browser, url, { allowHttpErrors = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 });
  const pageErrors = [];
  page.on('pageerror', e => { pageErrors.push(e); fail('pageerror: ' + (e.stack || e.message)); });
  page.on('console', m => {
    if (m.type() !== 'error') return;
    if (allowHttpErrors && /Failed to load resource/.test(m.text())) return;
    if (allowExternalErrors.has(page) && /Failed to load resource/.test(m.text()) && !/127\.0\.0\.1/.test(m.location()?.url || '127.0.0.1')) return;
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

// Hướng Bắc/Nam: vẽ RIÊNG lô id (móc built.probe: trắng trên nền đen) rồi đọc điểm ảnh tại tâm mong đợi (x, y)
// và tại ảnh đối xứng Bắc–Nam (x, my). Vị trí màn hình tính ở đây từ toạ độ cục bộ (quy ước three: z = −Bắc),
// không qua mã dựng cảnh — lô vẽ ngược hướng sẽ sáng ở chỗ đối xứng thay vì ở tâm.
async function checkOrientation(page, name, id, [x, y], my) {
  const a = await screenOf(page, x, y), b = await screenOf(page, x, my);
  check(!!a && !!b, `${name}: tâm và điểm đối xứng đều trong khung nhìn`);
  if (!a || !b) return;
  const [pa, pb] = await page.evaluate(([id, a, b]) => window.saban.built.probe(id, [[a.x, a.y], [b.x, b.y]]), [id, a, b]);
  const lit = p => p[0] > 200 && p[1] > 200 && p[2] > 200 && p[3] > 200;
  check(lit(pa), `${name}: điểm ảnh tại tâm lô sáng (rgba ${pa.join(',')})`);
  check(!lit(pb) && pb[3] < 50, `${name}: điểm đối xứng Bắc–Nam tối (rgba ${pb.join(',')})`);
}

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
    const { page } = await openPage(browser, `${base}/saban.html?du-an=mau&nen=so-do`);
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

    // hướng Bắc/Nam trên fixture (chạy ở mọi bản checkout): phần 2 của CN-02 không đối xứng qua tâm các lô
    {
      const duAn = JSON.parse(await fs.readFile(path.join(ROOT, 'tests/fixtures/saban/du-an/mau/du-an.json'), 'utf8'));
      const pj = makeEllipsoidProjection(duAn.goc.lat, duAn.goc.lon);
      const c = pj.toXY((106.8118 + 106.8125) / 2, 20.9744);
      const yMid = (pj.toXY(106.81, 20.974)[1] + pj.toXY(106.81, 20.976)[1]) / 2; // tâm khung bao các lô theo Bắc–Nam
      await checkOrientation(page, 'mau CN-02 phần 2', 'lo-0002', c, 2 * yMid - c[1]);
    }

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
      check(/1,57 ha/.test(card) && /tính từ hình/.test(card) && /60%/.test(card) && /Công trình \(0\)/.test(card), 'thẻ có diện tích, mật độ, số công trình');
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

    // chuột phải không chọn lô (kéo dời)
    await page.keyboard.press('Escape');
    check(await page.locator('#lot-card').isHidden(), 'Esc: đóng thẻ');
    await page.evaluate(() => window.saban.built.home());
    await settle(page);
    {
      const p = await screenOf(page, c2[0], c2[1]);
      if (p) await page.mouse.click(p.x, p.y, { button: 'right' });
      await settle(page);
      check(!!p && await page.locator('#lot-card').isHidden(), 'chuột phải trên lô: không chọn');
    }

    // ===== màn hẹp 600 px: bảng thu thành ngăn kéo, thẻ chi tiết là tấm đáy ngoài ngăn kéo =====
    await page.setViewportSize({ width: 600, height: 800 });
    await settle(page);
    check(!(await page.locator('#panel').isVisible()) && await page.locator('#btn-panel').isVisible(), '600 px: bảng thu lại, có nút mở');
    await page.evaluate(() => window.saban.built.home());
    await settle(page);
    const cardShown = async (ma, what) => {
      const st = await page.evaluate(() => {
        const el = document.getElementById('lot-card'), r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(20, r.height / 2));
        return { inView: r.width > 0 && r.top >= 0 && r.bottom <= innerHeight + 1, onTop: !!top && el.contains(top), ma: el.querySelector('.lp-card__ma')?.textContent };
      });
      check(await page.locator('#lot-card').isVisible() && st.inView && st.onTop && st.ma === ma, `${what}: thẻ ${ma} hiện, không bị che (${JSON.stringify(st)})`);
    };
    {
      const p = await screenOf(page, c2[0], c2[1]);
      check(!!p, '600 px: CN-02 phần 2 trong khung nhìn');
      if (p) {
        await page.mouse.click(p.x, p.y);
        await settle(page);
        await cardShown('CN-02', '600 px bấm cảnh');
        await page.screenshot({ path: path.join(OUT, 'saban-mau-600.png') });
      }
    }
    await page.locator('#btn-panel').click();
    await page.waitForTimeout(300);
    check(await page.locator('#panel').isVisible(), '600 px: bấm nút, ngăn kéo mở');
    await page.screenshot({ path: path.join(OUT, 'saban-mau-hep.png') });
    await page.locator('.lp-row[data-id="lo-0001"]').click();
    await page.waitForTimeout(400);
    check(!(await page.locator('#panel').isVisible()), '600 px: chọn trong danh sách thu ngăn kéo');
    await cardShown('CN-01', '600 px chọn danh sách');
    await page.locator('.lp-close').click();
    check(await page.locator('#lot-card').isHidden() && await page.evaluate(() => document.querySelectorAll('.lp-row.is-sel').length === 0 && !window.saban.stage.model.getObjectByName('Lô chọn')), '600 px: ✕ đóng thẻ và bỏ chọn');
    await page.close();

    // dự án không tồn tại → khung báo lỗi + nút thử lại
    console.log('== khong-co ==');
    const before = errors.length;
    const { page: p2, pageErrors } = await openPage(browser, `${base}/saban.html?du-an=khong-co&nen=so-do`, { allowHttpErrors: true });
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
      const { page } = await openPage(browser, `${base}/saban.html?du-an=songkhoai&nen=so-do`);
      await page.waitForFunction(() => window.saban?.ready === true, null, { timeout: 60_000 });
      console.log(`  sẵn sàng sau ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      await setOnly(page, false);
      const n = await listCount(page);
      check(n === 293, `tắt lọc: ${n} dòng (mong 293)`);
      await setOnly(page, true);
      // đo khung hình 3 s ở toàn cảnh
      const fps = await page.evaluate(() => new Promise(r => { let k = 0; const t0 = performance.now(); const f = () => { k++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else r(k / ((performance.now() - t0) / 1000)); }; requestAnimationFrame(f); }));
      console.log(`  FPS toàn cảnh (SwiftShader, không đặt ngưỡng): ${fps.toFixed(1)}`);
      await page.screenshot({ path: path.join(OUT, 'saban-songkhoai.png'), timeout: 180_000 }); // cảnh World: SwiftShader ~1 khung/s ở toàn khu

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
      // hướng Bắc/Nam: chỉ HT-01 sáng; ảnh đối xứng qua tâm khung bao các lô phải tối
      {
        const yMid = await page.evaluate(() => { let a = Infinity, b = -Infinity; for (const l of window.saban.built.localLots) { a = Math.min(a, l.bbox[1]); b = Math.max(b, l.bbox[3]); } return (a + b) / 2; });
        await lookDown(page, ht.c[0], yMid, Math.max(1200, Math.abs(ht.c[1] - yMid) * 4)); // tâm và ảnh đối xứng cách đều tâm khung
        await settle(page);
        await checkOrientation(page, 'songkhoai HT-01', ht.id, ht.c, 2 * yMid - ht.c[1]);
        await lookDown(page, ht.c[0], ht.c[1], Math.max(300, ht.size * 2.5));
        await settle(page);
      }
      await page.screenshot({ path: path.join(OUT, 'saban-songkhoai-ht01.png'), timeout: 180_000 });

      // ===== mạng đường (spec §8 "Nhìn tận mắt"): 4 cảnh × nền Sơ đồ / Vệ tinh =====
      {
        const rn = await page.evaluate(() => window.saban.built?.model?.roadnet ?? null);
        check(!!rn && rn.junctions >= 10, `mạng đường: ${rn ? `${rn.junctions} ngã giao, ${rn.lanes} lòng (${rn.built} đã xây), ${Math.round(rn.ms)} ms` : 'không có số liệu roadnet'} (mong ≥ 10 ngã giao)`);
        const views = [
          ['saban-duong-nga4-tay', -2470, 460, 260],   // ngã giao trục chính × ĐT 338 / tim 1–6 phía Tây
          ['saban-duong-truc-hao', -700, -360, 220],   // trục chính: hào giữa, hai đường gom
          ['saban-duong-cua-12-14', -1130, 300, 200],  // khúc cua tim 12/14
          ['saban-duong-nga3-15-17', -560, -110, 200], // ngã 3 tim 15/16/17/18
        ];
        const shoot = async suffix => {
          for (const [name, x, y, d] of views) {
            await lookDown(page, x, y, d);
            await settle(page);
            await page.waitForTimeout(300);
            await settle(page);
            await page.screenshot({ path: path.join(OUT, `${name}-${suffix}.png`), timeout: 180_000 });
          }
        };
        await shoot('sodo');
        // Vệ tinh: ảnh Esri cần mạng — cho ô ảnh đi qua (route đăng ký sau chạy trước); mất mạng thì trang tự về nền Sơ đồ
        // (onNenError, không phải lỗi) và ảnh vẫn chụp, chỉ ghi chú.
        await page.route(/server\.arcgisonline\.com|arcgis/, route => route.continue().catch(() => {}));
        allowExternalErrors.add(page);
        await page.evaluate(() => window.saban.setNen('ve-tinh'));
        await page.waitForFunction(() => { const s = window.saban.imagery?.stats; return window.saban.nen !== 've-tinh' || (s && s.requested > 0 && s.queued === 0 && s.inflight === 0); }, null, { timeout: 120_000 })
          .catch(() => console.log('  (ghi chú) ô ảnh vệ tinh chưa tải xong sau 120 s'));
        const img = await page.evaluate(() => ({ nen: window.saban.nen, ...window.saban.imagery?.stats }));
        console.log(`  nền vệ tinh: ${img.nen}, ô ảnh tải ${img.loaded ?? 0}/${img.requested ?? 0}, lỗi ${img.failed ?? 0}${img.nen !== 've-tinh' ? ' (mất mạng? ảnh -ve-tinh là nền Sơ đồ)' : ''}`);
        const shootSat = async () => {
          for (const [name, x, y, d] of views) {
            await lookDown(page, x, y, d);
            await settle(page);
            await page.waitForFunction(() => { const s = window.saban.imagery?.stats; return window.saban.nen !== 've-tinh' || (s && s.queued === 0 && s.inflight === 0); }, null, { timeout: 60_000 }).catch(() => {});
            await settle(page);
            await page.screenshot({ path: path.join(OUT, `${name}-ve-tinh.png`), timeout: 180_000 });
          }
        };
        await shootSat();
      }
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
