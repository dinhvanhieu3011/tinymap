// Kiểm thử trang xem (xem.html, 3D Tiles): build, dựng tile cho fixture "mau" (buildProject) trên thư mục tạm, chạy máy chủ cổng 0,
// mở bằng Chromium (SwiftShader). Ô ảnh vệ tinh được THAY bằng một PNG cố định (không phụ thuộc Esri / mạng).
//   node tests/e2e/xem.mjs                 -> fixture mau (mặc định)
//   node tests/e2e/xem.mjs --that          -> thêm: đo trên dữ liệu thật data/tiles/songkhoai (chỉ đọc; tệp quyền tạm ngoài data/)
//   node tests/e2e/xem.mjs --chi-that      -> chỉ phần dữ liệu thật
// Ảnh ra tests/out/xem-*.png. Thoát mã ≠ 0 nếu có pageerror, console.error, hoặc kiểm tra hỏng.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../server/index.mjs';
import { buildProject } from '../../server/tiles/publish.mjs';
import { makeEllipsoidProjection } from '../../src/saban/proj.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OUT = path.join(ROOT, 'tests/out');
mkdirSync(OUT, { recursive: true });
const ONLY_REAL = process.argv.includes('--chi-that');
const REAL = ONLY_REAL || process.argv.includes('--that');

execFileSync(process.execPath, ['build.mjs'], { cwd: ROOT, stdio: 'inherit' });

const errors = [];
const fail = msg => { errors.push(msg); console.error('LỖI:', msg); };
const check = (ok, msg) => { if (ok) console.log('  ✓', msg); else fail(msg); };
const ALL = ['duong-nuoc', 'nha', 'cay-den', 'cong-trinh', 'mat-phang', 'lo', 'tat-ca'];

// PNG 256×256 một màu (xanh lục xám, giống ruộng) — ô ảnh vệ tinh giả
function solidPng(w, h, [r, g, b]) {
  const crc = buf => { let c = ~0; for (const x of buf) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const TILE_PNG = solidPng(256, 256, [118, 132, 96]);

async function startServer(dataRoot, quyenFile, tilesRoot) {
  const server = createServer({ dataRoot, distRoot: path.join(ROOT, 'dist'), quyenFile, tilesRoot, tiles: false, log: m => console.warn('[máy chủ]', m) });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}
const stopServer = s => new Promise(r => { s.closeAllConnections?.(); s.close(() => r()); });

/** Mở trang: ghi lỗi trang/console; ô ảnh Esri → PNG giả; mạng ngoài khác bị chặn. Đếm byte nhận từ máy chủ thử (/3d/). */
async function openPage(browser, url, { allowHttpErrors = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 });
  const net = { tiles: 0, other: 0, reqs: 0, imagery: 0, log: [] };
  page.on('pageerror', e => fail('pageerror: ' + (e.stack || e.message)));
  page.on('console', m => {
    if (m.type() === 'error' && !(allowHttpErrors && /Failed to load resource/.test(m.text()))) fail('console.error: ' + m.text());
    if (m.type() === 'warning' && !/tiles versions at 1\.1/.test(m.text())) console.log('  (cảnh báo trang)', m.text());
  });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => {
    const u = route.request().url();
    if (/arcgisonline\.com/.test(u)) { net.imagery++; return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: TILE_PNG }); }
    return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  const urls = new Map();
  cdp.on('Network.requestWillBeSent', e => urls.set(e.requestId, e.request.url));
  cdp.on('Network.loadingFinished', e => {
    const u = urls.get(e.requestId) || '';
    if (!u.startsWith('http://127.0.0.1')) return;
    if (/\/3d\//.test(u)) { net.tiles += e.encodedDataLength; net.reqs++; net.log.push([performance.now(), e.encodedDataLength, new URL(u).pathname]); } else net.other += e.encodedDataLength;
  });
  const t0 = Date.now();
  await page.goto(url);
  return { page, net, t0 };
}

const settle = page => page.evaluate(() => new Promise(r => { let k = 0; const f = () => (++k >= 4 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
const lookDown = (page, x, y, dist, tilt = 0.05) => page.evaluate(([x, y, dist, tilt]) => {
  const { stage } = window.xem;
  stage._fly?.done();
  stage.controls.target.set(x, 0, -y);
  stage.camera.position.set(x, dist, -y + dist * tilt);
  stage.camera.lookAt(x, 0, -y);
  stage.controls.update();
}, [x, y, dist, tilt]);
/** Chờ mọi bộ nạp tile rỗi (loadProgress 1, không tải/parse) và ảnh vệ tinh hết hàng đợi. */
const idle = (page, timeout = 180_000) => page.waitForFunction(() => {
  const x = window.xem;
  for (const t of Object.values(x.tiles)) if (t && (t.loadProgress < 1 || t.stats.downloading + t.stats.parsing + t.stats.queued > 0 || !t.root)) return false;
  const s = x.imagery?.stats;
  return !(x.nen === 've-tinh' && s && (s.queued > 0 || s.inflight > 0));
}, null, { timeout, polling: 250 });
const screenOf = (page, x, y, h = 0) => page.evaluate(([x, y, h]) => {
  const { stage } = window.xem;
  const cv = stage.renderer.domElement, r = cv.getBoundingClientRect();
  const v = stage.camera.position.clone().set(x, h, -y).project(stage.camera);
  if (v.z >= 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return null;
  return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
}, [x, y, h]);

/** Hộp bao (cảnh) của mọi mesh nhà đang hiện + số mesh; dùng kiểm "đứng trên mặt đất". */
const buildingStats = page => page.evaluate(() => {
  const x = window.xem, g = x.tiles['tat-ca'].group;
  g.updateMatrixWorld(true);
  let n = 0, minY = Infinity, maxY = -Infinity, cx = 0, cz = 0, k = 0;
  const v = g.position.clone();
  g.traverse(o => {
    if (!o.isMesh || o.material?.name !== 'nha' || !o.geometry.getAttribute('aInfo')) return;
    n++;
    const p = o.geometry.getAttribute('position');
    for (let i = 0; i < p.count; i += 7) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y); cx += v.x; cz += v.z; k++; }
  });
  return { n, minY, maxY, cx: cx / k, cz: cz / k };
});

async function runProject({ browser, base, duAn, label, views, lotPick, realMeasure = false }) {
  for (const nen of ['ve-tinh', 'so-do']) {
    console.log(`== ${label} · ${nen} ==`);
    const { page, net, t0 } = await openPage(browser, `${base}/xem.html?du-an=${duAn}&nen=${nen}`);
    await page.waitForFunction(() => window.xem?.ready === true || window.xem?.error, null, { timeout: 60_000 });
    check(await page.evaluate(() => window.xem.error) === null, 'trang sẵn sàng, không lỗi');
    check(await page.evaluate(() => document.querySelector('meta[name=referrer]')?.content) === 'no-referrer', 'meta referrer no-referrer');
    await page.waitForFunction(() => window.xem.firstBuildingFrame != null, null, { timeout: 180_000, polling: 100 });
    // byte /3d/ đã nhận XONG trước khung đầu có nhà: Resource Timing của trang (cùng đồng hồ với firstBuildingFrame), transferSize = byte qua mạng
    const first = await page.evaluate(() => {
      const t = window.xem.firstBuildingFrame;
      const rs = performance.getEntriesByType('resource').filter(e => e.name.includes('/3d/') && e.responseEnd <= t);
      const doc = performance.getEntriesByType('navigation')[0];
      const by = {};
      for (const e of rs) { const k = /\/3d\/(?:k\/[^/]+\/)?[^/]+\/(?:v\d+\/)?([^/]+)/.exec(new URL(e.name).pathname)?.[1] ?? '?'; by[k] = (by[k] || 0) + e.transferSize; }
      return { t, bytes: rs.reduce((s, e) => s + e.transferSize, 0), n: rs.length, page: doc?.transferSize ?? 0, by };
    });
    if (realMeasure) console.log('  theo lớp trước khung đầu (KB):', JSON.stringify(Object.fromEntries(Object.entries(first.by).map(([k, v]) => [k, Math.round(v / 1024)]))));
    console.log(`  khung đầu có nhà: ${(first.t / 1000).toFixed(2)} s sau điều hướng (SwiftShader); /3d/ đã nhận ${(first.bytes / 1048576).toFixed(3)} MB qua ${first.n} yêu cầu (+ trang ${(first.page / 1024).toFixed(0)} KB)`);
    await idle(page);
    const frame = await page.evaluate(() => ({ check: window.xem.frameCheck, nen: window.xem.nen }));
    check(frame.check?.ok === true, `transform gốc của tile khớp meta (lệch ${frame.check?.maxDiff})`);
    check(frame.nen === nen, `nền ${nen}`);
    const bs = await buildingStats(page);
    check(bs.n > 0, `có ${bs.n} mesh nhà đang hiện`);
    check(bs.minY > -0.05 && bs.minY < 0.6, `chân nhà sát mặt đất: y thấp nhất ${bs.minY.toFixed(3)} m (không lún −25 m, không bay)`);
    check(bs.maxY > 3 && bs.maxY < 80, `nóc nhà cao ${bs.maxY.toFixed(1)} m`);
    const layers = await page.evaluate(() => Object.fromEntries(Object.entries(window.xem.tiles).map(([k, t]) => [k, !!t])));
    check(!!layers['mat-phang'] === (nen === 'so-do'), `lớp mat-phang ${nen === 'so-do' ? 'có' : 'không'} nạp`);
    check(!!layers.lo, 'lớp lô đã nạp');
    const img = await page.evaluate(() => window.xem.imagery.stats);
    check(nen === 've-tinh' ? img.loaded > 0 : img.tiles === 0, `ảnh vệ tinh: ${img.loaded} ô (${nen})`);
    await page.waitForFunction(() => !!window.xem.traffic, null, { timeout: 60_000 }).catch(() => {});
    const tr = await page.evaluate(() => ({ on: !!window.xem.traffic, n: window.xem.traffic?.count() ?? 0, edges: window.xem.traffic?.edges.length ?? 0 }));
    check(tr.on && tr.edges > 0 && tr.n > 0, `xe chạy: ${tr.n} xe trên ${tr.edges} cạnh`);
    const total0 = net.tiles;
    await page.screenshot({ path: path.join(OUT, `xem-${label}-toan-canh-${nen}.png`), timeout: 180_000 });

    for (const [name, x, y, d, tilt] of views) {
      await lookDown(page, x, y, d, tilt);
      await settle(page);
      await idle(page);
      await settle(page);
      await page.screenshot({ path: path.join(OUT, `xem-${label}-${name}-${nen}.png`), timeout: 180_000 });
    }
    const stats = await page.evaluate(() => window.xem.stats());
    console.log(`  /3d/ toàn cảnh xong: ${(total0 / 1048576).toFixed(2)} MB; sau cảnh gần: ${(net.tiles / 1048576).toFixed(2)} MB (${net.reqs} yêu cầu); trang ${(net.other / 1024).toFixed(0)} KB; ô ảnh giả ${net.imagery}`);
    if (realMeasure) console.log('  stats', JSON.stringify(stats));

    // bấm: nhà gần tâm khung → thẻ nhà; tâm lô → thẻ lô
    if (nen === 've-tinh') {
      const [lx, ly, ma] = lotPick;
      await lookDown(page, lx, ly, 400);
      await settle(page); await idle(page); await settle(page);
      const pt = await screenOf(page, lx, ly, 0.15);
      check(!!pt, 'tâm lô trong khung');
      if (pt) {
        // bấm đúng chỗ không có nhà: nếu trúng nhà, thẻ là nhà (ưu tiên đúng); chỉ kiểm lô khi trúng lô
        await page.evaluate(([x, y]) => window.xem.pick(x, y), [pt.x, pt.y]);
        const picked = await page.evaluate(() => ({ p: window.xem.picked, t: document.getElementById('card-t').textContent, hidden: document.getElementById('card').hidden }));
        check(!picked.hidden && !!picked.p, `bấm tâm lô: thẻ "${picked.t}"`);
        if (picked.p?.cls === 'lo') check(picked.p.row.ma_lo === ma, `lô bấm trúng là ${ma} (được ${picked.p.row.ma_lo})`);
        else console.log(`  (ghi chú) tâm lô ${ma} trúng ${picked.p?.cls}: ${picked.t}`);
        await page.screenshot({ path: path.join(OUT, `xem-${label}-chon-${nen}.png`), timeout: 180_000 });
      }
      // nhà: chiếu tâm của một mesh nhà đang hiện, bấm ở nóc
      const nh = await page.evaluate(() => {
        const g = window.xem.tiles['tat-ca'].group; let best = null;
        const cam = window.xem.stage.camera, v = cam.position.clone();
        g.traverse(o => { if (best || !o.isMesh || o.material?.name !== 'nha' || !o.geometry.getAttribute('_feature_id_0')) return;
          const p = o.geometry.getAttribute('position'); o.updateWorldMatrix(true, false);
          for (let i = 0; i < p.count; i += 3) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); if (v.y > 3) { const s = v.clone().project(cam); if (Math.abs(s.x) < 0.8 && Math.abs(s.y) < 0.8) { best = [v.x, -v.z, v.y]; break; } } } });
        return best;
      });
      if (nh) {
        const p2 = await screenOf(page, nh[0], nh[1], nh[2]);
        if (p2) {
          await page.evaluate(([x, y]) => window.xem.pick(x, y), [p2.x, p2.y]);
          const c = await page.evaluate(() => ({ p: window.xem.picked, t: document.getElementById('card-t').textContent, dl: document.getElementById('card-dl').textContent }));
          check(c.p?.cls === 'nha' && /^Nhà/.test(c.t) && /Chiều cao/.test(c.dl), `bấm nóc nhà: thẻ "${c.t}" ${c.dl}`);
        }
      } else console.log('  (ghi chú) không có nhà trong khung để bấm');
    }
    // đổi nền bằng nút: Sơ đồ nạp mat-phang + gỡ ảnh; Vệ tinh gỡ mat-phang + nạp ảnh
    if (!realMeasure) {
      const other = nen === 've-tinh' ? 'so-do' : 've-tinh';
      await page.locator(`[data-nen="${other}"]`).click();
      await settle(page);
      await idle(page);
      const st = await page.evaluate(() => ({ nen: window.xem.nen, mp: !!window.xem.tiles['mat-phang'], img: window.xem.imagery.stats.tiles, pressed: document.querySelector('[data-nen][aria-pressed="true"]')?.dataset.nen }));
      check(st.nen === other && st.pressed === other && st.mp === (other === 'so-do') && (other === 'so-do' ? st.img === 0 : st.img > 0), `bấm nút ${other}: ${JSON.stringify(st)}`);
    }
    await page.close();
  }
}

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const tmpDirs = [];
try {
  // ================= fixture "mau" =================
  if (!ONLY_REAL) {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'xem-e2e-'));
  tmpDirs.push(dataRoot);
  await fs.cp(path.join(ROOT, 'tests/fixtures/saban'), dataRoot, { recursive: true });
  const t0 = Date.now();
  const r = await buildProject({ dataRoot, duAn: 'mau', validate: async () => ({ errors: [], warnings: [] }) });
  check(r.rev === 1, `dựng tile mau: ${JSON.stringify(r.loi ?? r.rev)} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  const quyenFile = path.join(dataRoot, '3d-quyen.json');
  // khoá thử (giả, chỉ trong thư mục tạm): chỉ đọc tat-ca → lớp lo, mat-phang thiếu quyền
  const KHOA_TAT_CA = 'thu-e2e-chi-tat-ca-' + 'x'.repeat(24);
  await fs.writeFile(quyenFile, JSON.stringify({ congKhai: { mau: ALL }, khoa: { [KHOA_TAT_CA]: { donVi: 'e2e', lop: { mau: ['tat-ca'] }, hetHan: null } } }));
  const { server, base } = await startServer(dataRoot, quyenFile);
  try {
    const duAn = JSON.parse(await fs.readFile(path.join(ROOT, 'tests/fixtures/saban/du-an/mau/du-an.json'), 'utf8'));
    const pj = makeEllipsoidProjection(duAn.goc.lat, duAn.goc.lon);
    const c = pj.toXY((106.8118 + 106.8125) / 2, 20.9744); // tâm phần 2 của CN-02 (như tests/e2e/saban.mjs)
    await runProject({ browser, base, duAn: 'mau', label: 'mau', views: [['gan', c[0], c[1], 260, 0.05], ['nghieng', c[0], c[1], 180, 0.9]], lotPick: [c[0], c[1], 'CN-02'] });

    // dự án không có / không có quyền → cùng một thông báo, không lỗi console ngoài 404 mong đợi
    console.log('== khong-co ==');
    const { page } = await openPage(browser, `${base}/xem.html?du-an=khong-co`, { allowHttpErrors: true });
    await page.waitForSelector('.xm-status.is-error', { timeout: 30_000 });
    const msg = await page.locator('#status-msg').textContent();
    check(/Không tìm thấy dự án hoặc không có quyền xem/.test(msg), `thông báo: ${msg}`);
    await page.close();

    // khoá: bị xoá khỏi thanh địa chỉ; khoá sai dạng → báo lỗi, không gọi máy chủ
    console.log('== khoa ==');
    const fake = 'A'.repeat(40);
    const { page: pk, net } = await openPage(browser, `${base}/xem.html?du-an=mau&khoa=${fake}&nen=so-do`, { allowHttpErrors: true });
    await pk.waitForSelector('.xm-status.is-error', { timeout: 30_000 });
    check(!(await pk.evaluate(() => location.href)).includes(fake), 'khoá bị xoá khỏi địa chỉ');
    check(!(await pk.content()).includes(fake), 'khoá không có trong DOM');
    check(net.log.every(([, , p]) => p.startsWith('/3d/k/')), 'mọi yêu cầu /3d/ đi qua tiền tố khoá');
    await pk.close();
    const { page: pb, net: nb } = await openPage(browser, `${base}/xem.html?du-an=mau&khoa=ngan`, { allowHttpErrors: true });
    await pb.waitForSelector('.xm-status.is-error', { timeout: 30_000 });
    check(/khoá xem không hợp lệ/.test(await pb.locator('#status-msg').textContent()) && nb.reqs === 0, 'khoá sai dạng: báo lỗi, không gọi /3d/');
    await pb.close();

    // khoá chỉ đọc tat-ca: trang vẫn chạy (nhà, thẻ nhà), tắt nền Sơ đồ + chọn lô, một băng báo — không sập
    console.log('== khoa-chi-tat-ca ==');
    {
      const { page: pt, net: nt } = await openPage(browser, `${base}/xem.html?du-an=mau&khoa=${KHOA_TAT_CA}&nen=so-do`);
      await pt.waitForFunction(() => window.xem?.ready === true || window.xem?.error, null, { timeout: 60_000 });
      await pt.waitForFunction(() => window.xem.firstBuildingFrame != null, null, { timeout: 120_000, polling: 100 });
      await idle(pt);
      const toastAt = await pt.evaluate(() => (document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent));
      const st = await pt.evaluate(() => ({
        error: window.xem.error, nen: window.xem.nen, degraded: window.xem.degraded, statusHidden: document.getElementById('status').hidden,
        soDoDisabled: document.querySelector('[data-nen="so-do"]').disabled,
        lo: window.xem.tiles.lo ?? null, mp: window.xem.tiles['mat-phang'] ?? null,
        roots: Object.values(window.xem.tiles).filter(Boolean).map(t => t.rootURL),
      }));
      check(st.error === null && st.statusHidden, `khoá chỉ tat-ca: trang không báo lỗi (${st.error})`);
      check(st.nen === 've-tinh' && st.soDoDisabled, `nút Sơ đồ bị tắt, nền về Vệ tinh (${st.nen})`);
      check(st.lo === null && st.mp === null && st.degraded.includes('lo') && st.degraded.includes('mat-phang'), `không tạo lớp lo/mat-phang (${st.degraded})`);
      check(/Khóa này không có quyền xem lớp/.test(toastAt) && !toastAt.includes(KHOA_TAT_CA), `băng báo: ${toastAt}`);
      check(st.roots.length > 0 && st.roots.every(u => u.includes('/3d/k/<khoa>/') && !u.includes(KHOA_TAT_CA)), `rootURL không chứa khoá: ${st.roots}`);
      check(nt.log.length > 0 && nt.log.every(([, , p]) => !/\/(lo|mat-phang)\//.test(p)), 'không yêu cầu lớp lo/mat-phang');
      const bs = await buildingStats(pt);
      check(bs.n > 0 && bs.minY > -0.05 && bs.minY < 0.6, `nhà vẫn hiện, đứng trên mặt đất (${bs.n} mesh, y thấp nhất ${bs.minY.toFixed(3)})`);
      await pt.locator('[data-nen="so-do"]').click({ force: true }).catch(() => {});
      check(await pt.evaluate(() => window.xem.nen) === 've-tinh', 'bấm Sơ đồ (đã tắt): không đổi nền');
      await pt.screenshot({ path: path.join(OUT, 'xem-mau-khoa-chi-tat-ca.png') });
      await pt.close();
    }
  } finally {
    await stopServer(server);
  }
  }

  // ================= dữ liệu thật (tuỳ chọn, --that) =================
  if (REAL) {
    const realData = path.join(ROOT, 'data');
    if (!existsSync(path.join(realData, 'tiles/songkhoai/hien-hanh.json'))) console.log('== songkhoai: bỏ qua (chưa dựng tile) ==');
    else {
      const qdir = await fs.mkdtemp(path.join(os.tmpdir(), 'xem-quyen-'));
      tmpDirs.push(qdir);
      const qf = path.join(qdir, '3d-quyen.json');
      await fs.writeFile(qf, JSON.stringify({ congKhai: { songkhoai: ALL } }));
      const { server: s2, base: b2 } = await startServer(realData, qf, path.join(realData, 'tiles'));
      try {
        const rev = JSON.parse(readFileSync(path.join(realData, 'tiles/songkhoai/hien-hanh.json'), 'utf8')).rev;
        const lot = JSON.parse(readFileSync(path.join(realData, 'du-an/songkhoai/lo.json'), 'utf8'));
        const lots = lot.lo ?? lot;
        const meta = JSON.parse(readFileSync(path.join(realData, `tiles/songkhoai/v${rev}/meta.json`), 'utf8'));
        const pj = makeEllipsoidProjection(meta.goc.lat, meta.goc.lon);
        const ht = lots.find(l => l.ma === 'HT-01');
        const ring = (ht.geom.type === 'Polygon' ? ht.geom.coordinates : ht.geom.coordinates[0])[0].map(c => pj.toXY(c[0], c[1]));
        const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
        await runProject({
          browser, base: b2, duAn: 'songkhoai', label: 'songkhoai', realMeasure: true,
          views: [['truc-hao', -700, -360, 220, 0.05], ['pho', -560, -110, 90, 1.2]],
          lotPick: [cx, cy, 'HT-01'],
        });
      } finally {
        await stopServer(s2);
      }
    }
  }
} finally {
  await browser.close();
  for (const d of tmpDirs) await fs.rm(d, { recursive: true, force: true });
}

if (errors.length) { console.error(`THẤT BẠI: ${errors.length} lỗi`); process.exit(1); }
console.log('ĐẠT');
