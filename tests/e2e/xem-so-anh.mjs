// So ảnh trang SỬA (saban.html, World dựng cảnh trong trình duyệt) và trang XEM (xem.html, 3D Tiles đã công bố) ở CÙNG camera,
// cả hai nền (ve-tinh, so-do) — spec §3 phản mục tiêu "chế độ xem và chế độ sửa trông khác nhau rõ rệt", §7.
//   node tests/e2e/xem-so-anh.mjs           -> fixture mau (dựng tile vào thư mục tạm), chạy HAI lần để kiểm tính tất định
//   node tests/e2e/xem-so-anh.mjs --that    -> thêm Sông Khoai (data/, chỉ đọc; bỏ qua nếu chưa có data/tiles/songkhoai) — KHÔNG
//                                              thuộc run-all mặc định
//   node tests/e2e/xem-so-anh.mjs --chi-that -> chỉ Sông Khoai
// Ảnh: tests/out/xem-so-<duAn>-<cảnh>-<nền>-{sua,xem,diff}.png (diff: đỏ = vượt dung sai, xám = khớp, xanh nhạt = trời ở cả hai)
// + tests/out/xem-so-ket-qua.json (mọi số đo). Thoát ≠ 0 nếu có pageerror / console.error / vượt ngưỡng / hai lần chạy lệch nhau.
//
// Cách chụp (tất định): performance.now đóng băng (dt = 0: sóng nước uTime, xe, bay camera đứng yên), xe ẩn ở cả hai trang, trưa
// 12:00 cả hai (setTime cùng ngày, cùng goc), ô ảnh Esri thay bằng CÙNG một PNG kẻ ô (thấy được lệch tầng/lệch vị trí ảnh), dựng mọi
// ô chi tiết của trang sửa (buildAllChunks + _lodChunk theo camera mới), chờ tile tải xong (loadProgress 1, không hàng đợi) và ảnh nền
// hết hàng đợi, rồi VẼ LẠI MỘT KHUNG và đọc canvas WebGL (toDataURL ngay sau render) — không có bảng, nhãn lô, thanh công cụ (DOM).
// Kênh alpha: trời là nền CSS sau canvas trong suốt → phủ cả hai ảnh lên cùng một màu; mặt nạ "cảnh" = điểm đục ở ít nhất một ảnh.
//
// Số đo (tests/e2e/harness/image-diff.mjs), dung sai TOL = 24/255 cho chênh kênh lớn nhất:
//   meanAbs = trung bình |Δ| mỗi kênh (0–255); pct = % điểm có chênh kênh lớn nhất > TOL. Ngưỡng đặt trên số đo TRONG MẶT NẠ CẢNH
//   (khắt khe hơn toàn ảnh: trời giống nhau làm loãng mẫu số).
//
// NGƯỠNG: bảng THRESHOLDS bên dưới — mỗi dòng ghi số đo lần đầu, ngưỡng và nguyên nhân phần lệch còn lại.
import { chromium } from 'playwright';
import sharp from 'sharp';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../server/index.mjs';
import { buildProject } from '../../server/tiles/publish.mjs';
import { decodePng, encodePng, flatten, alphaMask, compareImages, diffImage } from './harness/image-diff.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OUT = path.join(ROOT, 'tests/out');
mkdirSync(OUT, { recursive: true });
const ONLY_REAL = process.argv.includes('--chi-that');
const REAL = ONLY_REAL || process.argv.includes('--that');
const TOL = 24;
const SKY = [217, 236, 251]; // #d9ecfb: chân trời ban ngày của Stage.setTime — nền phủ chung cho cả hai ảnh
const ALL = ['duong-nuoc', 'nha', 'cay-den', 'cong-trinh', 'mat-phang', 'lo', 'tat-ca'];

/**
 * Ngưỡng theo dự án × cảnh × nền, trên số đo trong mặt nạ cảnh. Hai phép so mỗi cảnh:
 *   - đầy đủ (pct, mean): ảnh như người xem thấy;
 *   - KHÔNG CÂY (pctNoTree, meanNoTree): ẩn mọi mesh vật liệu 'cay' ở cả hai trang rồi vẽ lại cùng khung — phép kiểm hình học chặt.
 * Lý do tách: cây đúng VỊ TRÍ nhưng khác BIẾN THỂ (dáng tán, màu, hoa) giữa hai trang — buildTrees lấy hạt giống hashChunk(key ô) ^
 * seed; trang sửa dùng key ô chunkify ("i,j"), bộ dựng tile dùng id nút tile ("0-1-2…") → mọi cây đổi hình (xem báo cáo, mục "Lỗi").
 * Ngưỡng = số đo (tests/out/xem-so-ket-qua.json, 2026-12-08, SwiftShader, tất định 0 điểm lệch giữa hai lần) × 1,5 làm tròn lên,
 * tối thiểu 0,3 % / 0,3 cho phép không cây. Đo được → ngưỡng → nguyên nhân phần lệch còn lại:
 *  mau/toan-canh/ve-tinh  6,58 %/2,59 → 10/4    | không cây 0,01/0,01 → 0,3/0,3  cây khác biến thể; xe đỗ/pin (cay-den) cùng chỗ
 *  mau/trung/ve-tinh      4,46/1,77  → 7/3      | 0/0 → 0,3/0,3                   như trên
 *  mau/gan/ve-tinh       11,34/5,05  → 17/8     | 0,04/0,02 → 0,3/0,3             cận cảnh: cây chiếm nhiều điểm; nhà/đường/rào khớp tới điểm ảnh
 *  mau/toan-canh/so-do    8,94/4,40  → 14/7     | 0,29/0,16 → 0,5/0,3             + sọc z-fighting mảng xanh ↔ nền (mảng xanh 0,012–0,024 m)
 *  mau/trung/so-do       10,75/8,48  → 17/13    | 3,66/5,05 → 6/8                 + THIẾU hông khối nền phía Bắc/Nam ở trang xem
 *                                                                                  (LỖI D2, clip.mjs:126 loại sớm theo hộp — ngưỡng BAO lỗi đã biết;
 *                                                                                  sửa xong hạ về 0,5/0,3)
 *  mau/gan/so-do         12,36/6,94  → 19/11    | 0,25/0,15 → 0,4/0,3             + sọc z-fighting mảng xanh mép nhà
 * Sông Khoai (--that; dữ liệu v3 ngày 2026-12-08). Cận cảnh (gan, gan-cong-trinh) CHẶT, không nới theo lỗi: ở nền Sơ đồ hai cảnh
 * này hiện VƯỢT ngưỡng vì lỗi D3 (đường nội bộ bị mảng xanh che) và D4 (mảng phẳng chồng nhau đổi thứ tự vẽ) → `--that` thoát 1
 * cho tới khi sửa (báo cáo task 14).
 *  songkhoai/toan-canh/ve-tinh   4,98/3,57 → 8/6    | 4,41/3,37 → 7/6      hộp thô cong-trinh (thiết kế tầng thô) + cây
 *  songkhoai/trung/ve-tinh       6,32/2,75 → 10/5   | 0,18/0,26 → 0,3/0,4  cây
 *  songkhoai/gan/ve-tinh        13,81/5,25 → 21/8   | 0,05/0,08 → 0,3/0,3  cây; nhà/đất khớp
 *  songkhoai/gan-cong-trinh/ve-tinh 4,03/1,87 → 7/3 | 0,01/0,10 → 0,3/0,3  cây của bộ dựng; GLB khớp
 *  songkhoai/toan-canh/so-do    18,67/8,61 → 28/13  | 15,61/7,50 → 24/12   hộp thô + D3 + D4 (toàn cảnh: chấp nhận, ghi rõ)
 *  songkhoai/trung/so-do        13,84/8,15 → 21/13  | 9,59/6,28 → 15/10    D3 + D4 (tầm trung: bao lỗi đã biết; sửa xong hạ)
 *  songkhoai/gan/so-do          20,76/9,91 → 21/8   | 15,40/6,09 → 0,5/0,5 CHẶT — hỏng do D4
 *  songkhoai/gan-cong-trinh/so-do 8,33/6,08 → 7/3   | 4,58/4,29 → 0,5/0,5  CHẶT — hỏng do D3
 */
const THRESHOLDS = {
  'mau/toan-canh/ve-tinh': { pct: 10, mean: 4, pctNoTree: 0.3, meanNoTree: 0.3, vi: 'cây khác biến thể (hạt giống theo key ô)' },
  'mau/trung/ve-tinh': { pct: 7, mean: 3, pctNoTree: 0.3, meanNoTree: 0.3, vi: 'cây khác biến thể' },
  'mau/gan/ve-tinh': { pct: 17, mean: 8, pctNoTree: 0.3, meanNoTree: 0.3, vi: 'cận cảnh: cây khác biến thể; hình học khớp' },
  'mau/toan-canh/so-do': { pct: 14, mean: 7, pctNoTree: 0.5, meanNoTree: 0.3, vi: 'cây + z-fighting mảng xanh' },
  'mau/trung/so-do': { pct: 17, mean: 13, pctNoTree: 6, meanNoTree: 8, vi: 'cây + thiếu hông khối nền ở trang xem (lỗi clipToRing)' },
  'mau/gan/so-do': { pct: 19, mean: 11, pctNoTree: 0.4, meanNoTree: 0.3, vi: 'cây + z-fighting mảng xanh' },
  'songkhoai/toan-canh/ve-tinh': { pct: 8, mean: 6, pctNoTree: 7, meanNoTree: 6, vi: 'hộp thô cong-trinh + cây' },
  'songkhoai/trung/ve-tinh': { pct: 10, mean: 5, pctNoTree: 0.3, meanNoTree: 0.4, vi: 'cây' },
  'songkhoai/gan/ve-tinh': { pct: 21, mean: 8, pctNoTree: 0.3, meanNoTree: 0.3, vi: 'cây; hình học khớp' },
  'songkhoai/gan-cong-trinh/ve-tinh': { pct: 7, mean: 3, pctNoTree: 0.3, meanNoTree: 0.3, vi: 'cây; GLB khớp' },
  'songkhoai/toan-canh/so-do': { pct: 28, mean: 13, pctNoTree: 24, meanNoTree: 12, vi: 'hộp thô + lỗi D3, D4 (toàn cảnh)' },
  'songkhoai/trung/so-do': { pct: 21, mean: 13, pctNoTree: 15, meanNoTree: 10, vi: 'cây + lỗi D3, D4 (bao lỗi đã biết)' },
  'songkhoai/gan/so-do': { pct: 21, mean: 8, pctNoTree: 0.5, meanNoTree: 0.5, vi: 'CHẶT — vượt là lỗi D4 (mảng phẳng chồng nhau)' },
  'songkhoai/gan-cong-trinh/so-do': { pct: 7, mean: 3, pctNoTree: 0.5, meanNoTree: 0.5, vi: 'CHẶT — vượt là lỗi D3 (đường nội bộ bị che)' },
};
/** Hai lần chạy fixture (cùng trang, cùng camera): % điểm > TOL tối đa giữa lần 1 và lần 2 của cùng một trang. */
const NOISE_MAX_PCT = 0.05;

execFileSync(process.execPath, ['build.mjs'], { cwd: ROOT, stdio: 'inherit' });

const errors = [];
const fail = msg => { errors.push(msg); console.error('LỖI:', msg); };
const check = (ok, msg) => { if (ok) console.log('  ✓', msg); else fail(msg); };

// ô ảnh vệ tinh giả: kẻ ô 16 px, tương phản ~30/255 (như phép so trước/sau của Task 1) — lệch tầng/lệch vị trí ảnh sẽ hiện ra
const TILE_PNG = await (() => {
  const raw = Buffer.alloc(256 * 256 * 3);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const i = (y * 256 + x) * 3, g = ((x >> 4) + (y >> 4)) & 1;
    raw[i] = 90 + g * 30 + (x % 7); raw[i + 1] = 120 + g * 20 + (y % 5); raw[i + 2] = 80 + g * 10;
  }
  return sharp(raw, { raw: { width: 256, height: 256, channels: 3 } }).png().toBuffer();
})();

async function startServer(dataRoot, quyenFile, tilesRoot) {
  const server = createServer({ dataRoot, distRoot: path.join(ROOT, 'dist'), quyenFile, tilesRoot, tiles: false, log: m => console.warn('[máy chủ]', m) });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}
const stopServer = s => new Promise(r => { s.closeAllConnections?.(); s.close(() => r()); });

/** Mở trang với đồng hồ đóng băng; ô Esri → PNG giả; mạng ngoài khác → rỗng; mọi yêu cầu ghi tới máy chủ thử bị chặn + báo lỗi. */
async function openPage(browser, url, viewport) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  page.on('pageerror', e => fail(`pageerror (${url}): ${e.stack || e.message}`));
  page.on('console', m => { if (m.type() === 'error') fail(`console.error (${url}): ${m.text()}`); });
  await page.addInitScript(() => { performance.now = () => 1000; });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => (/arcgisonline\.com/.test(route.request().url())
    ? route.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: TILE_PNG })
    : route.fulfill({ status: 200, contentType: 'text/css', body: '' })));
  await page.route(/^http:\/\/127\.0\.0\.1/, route => {
    const m = route.request().method();
    if (m === 'GET' || m === 'HEAD') return route.continue();
    fail(`trang gửi ${m} ${new URL(route.request().url()).pathname} — phép so ảnh không được ghi dữ liệu`);
    return route.abort();
  });
  await page.goto(url);
  return page;
}

const settle = (page, n = 4) => page.evaluate(n => new Promise(r => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);

/** Đặt camera của trang (w = 'saban' | 'xem'): nhìn tâm (x Đông, y Bắc) từ khoảng cách d, nghiêng pitch (độ, 0 = thẳng xuống), phương az. */
const placeCamera = (page, w, cam) => page.evaluate(([w, { target, position }]) => {
  const { stage } = window[w];
  stage._fly?.done();
  stage.controls.target.set(...target);
  stage.camera.position.set(...position);
  stage.camera.lookAt(...target);
  stage.controls.update();
  stage.camera.updateMatrixWorld();
}, [w, cam]);
const camOf = (x, y, d, pitchDeg, azDeg = -20) => {
  const p = pitchDeg * Math.PI / 180, a = azDeg * Math.PI / 180, hd = d * Math.sin(p);
  return { target: [x, 0, -y], position: [x + hd * Math.sin(a), d * Math.cos(p), -y + hd * Math.cos(a)] };
};
const cameraState = (page, w) => page.evaluate(w => {
  const { stage } = window[w], c = stage.camera, cv = stage.renderer.domElement;
  return { m: c.matrixWorld.toArray(), p: c.projectionMatrix.toArray(), fov: c.fov, aspect: c.aspect, w: cv.width, h: cv.height, R: stage.radius, fog: [stage.scene.fog.near, stage.scene.fog.far], shadow: stage.sun.shadow.mapSize.x };
}, w);

// ---------- chờ ổn định ----------
const imageryIdle = (page, w, timeout = 180_000) => page.waitForFunction(w => {
  const x = window[w], s = x.imagery?.stats;
  return x.nen !== 've-tinh' || (x.imagery.active && s.requested > 0 && s.queued === 0 && s.inflight === 0);
}, w, { timeout, polling: 200 });
const xemIdle = (page, timeout = 300_000) => page.waitForFunction(() => {
  const x = window.xem;
  for (const t of Object.values(x.tiles)) if (t && (t.loadProgress < 1 || t.stats.downloading + t.stats.parsing + t.stats.queued > 0 || !t.root)) return false;
  return true;
}, null, { timeout, polling: 250 });
const sabanIdle = (page, timeout = 300_000) => page.waitForFunction(() => {
  const s = window.saban, st = s.layer?.stats();
  return !!st && st.loading === 0 && Object.values(st.instanced).every(g => g.state !== 'loading');
}, null, { timeout, polling: 250 });

/** Trang sửa: dựng mọi ô chi tiết, áp LOD "gần/xa" theo camera hiện tại (đồng hồ đóng băng nên _lodAcc không tự chạy), ẩn xe. */
const sabanFreeze = page => page.evaluate(() => {
  const st = window.saban.stage;
  st.buildAllChunks();
  for (const c of st.chunks || []) if (c.built) st._lodChunk(c);
  if (st.traffic) st.traffic.group.visible = false;
  if (st.trafficMesh) st.trafficMesh.visible = false;
});
const xemFreeze = page => page.evaluate(() => { if (window.xem.traffic) window.xem.traffic.group.visible = false; });

/** Nạp lại ảnh nền theo camera hiện tại từ đầu (clear + show): bỏ ô của các điểm nhìn trước để hai trang có cùng tập ô. */
const resetImagery = (page, w, nen) => page.evaluate(async ([w, nen]) => {
  if (nen !== 've-tinh') return;
  window[w].imagery.clear();
  await window[w].setNen('ve-tinh');
}, [w, nen]);

/** Đặt camera cho cả hai trang rồi chờ cả hai ổn định. */
async function frameBoth(sua, xem, cam, nen) {
  await placeCamera(sua, 'saban', cam);
  await placeCamera(xem, 'xem', cam);
  await sabanFreeze(sua);
  await resetImagery(sua, 'saban', nen);
  await resetImagery(xem, 'xem', nen);
  for (let k = 0; k < 2; k++) {
    await settle(xem); await xemIdle(xem);
    await settle(sua); await sabanIdle(sua);
  }
  await imageryIdle(sua, 'saban'); await imageryIdle(xem, 'xem');
  await sabanFreeze(sua); await xemFreeze(xem);
  await settle(sua); await settle(xem); await xemIdle(xem);
}

/** Bật/tắt mọi mesh cây (tán + thân: vật liệu tên 'cay' — builders.js buildTrees; tile giữ tên vật liệu glTF). */
// Tắt: nhớ mesh nào đang hiện (LOD "gần" của trang sửa có thể đang ẩn nửa số cây); bật: chỉ hiện lại đúng những mesh đó.
const setTrees = (page, w, on) => page.evaluate(([w, on]) => {
  if (on) { for (const o of window.__cayAn || []) o.visible = true; window.__cayAn = null; return 0; }
  const hid = [];
  window[w].stage.scene.traverse(o => { if (o.isMesh && o.material?.name === 'cay' && o.visible) { o.visible = false; hid.push(o); } });
  window.__cayAn = hid;
  return hid.length;
}, [w, on]);

/** Vẽ lại một khung và đọc canvas WebGL (RGBA, chưa phủ nền). */
async function grab(page, w) {
  const url = await page.evaluate(w => {
    const s = window[w].stage;
    s.renderer.render(s.scene, s.camera);
    return s.renderer.domElement.toDataURL('image/png');
  }, w);
  return decodePng(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
}

const r2 = v => Math.round(v * 100) / 100;
const lumaStd = img => {
  let s = 0, s2 = 0;
  const n = img.width * img.height, d = img.data;
  for (let i = 0; i < d.length; i += 4) { const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; s += y; s2 += y * y; }
  return Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
};
// lệch camera: vị trí (m, phần tử 12–14 của matrixWorld) và phần xoay + chiếu (không thứ nguyên). Toạ độ Sông Khoai tới ~3 km:
// controls.update đi vòng qua toạ độ cầu (MapControls) → hai trang lệch vài mm — dưới 1/100 điểm ảnh ở mọi cảnh ở đây.
const camDiff = (a, b) => ({
  pos: Math.max(...[12, 13, 14].map(i => Math.abs(a.m[i] - b.m[i]))),
  rot: Math.max(...a.m.map((v, i) => (i >= 12 ? 0 : Math.abs(v - b.m[i]))), ...a.p.map((v, i) => Math.abs(v - b.p[i]) / Math.max(1, Math.abs(b.p[i])))),
});

/**
 * Một dự án, một nền: mở hai trang, chụp mọi cảnh, so. Trả { [cảnh]: { cam, sua, xem, all, scene } }.
 * save: ghi PNG ra tests/out. scenes(sua) → [[tên, camera]…] (tính từ cảnh đã dựng ở trang sửa).
 */
async function runPair({ browser, base, duAn, nen, scenes, save, label }) {
  const sua = await openPage(browser, `${base}/saban.html?du-an=${duAn}&nen=${nen}`, { width: 1440, height: 860 });
  const out = {};
  let xem = null;
  try {
    await sua.waitForFunction(() => window.saban?.ready === true, null, { timeout: 180_000 });
    const cv = await sua.evaluate(() => { const c = window.saban.stage.renderer.domElement; return { w: c.clientWidth, h: c.clientHeight }; });
    // trang xem: cùng cỡ canvas (trang sửa có bảng bên 320 px → khung xem hẹp lại cho bằng); thanh trên cả hai cao 46 px
    xem = await openPage(browser, `${base}/xem.html?du-an=${duAn}&nen=${nen}`, { width: cv.w, height: cv.h + 46 });
    await xem.waitForFunction(() => window.xem?.ready === true || window.xem?.error, null, { timeout: 120_000 });
    check(await xem.evaluate(() => window.xem.error) === null, `${label}: trang xem sẵn sàng`);
    await xem.waitForFunction(() => window.xem.firstBuildingFrame != null, null, { timeout: 300_000, polling: 200 });
    await xem.waitForFunction(() => !!window.xem.traffic, null, { timeout: 120_000 }).catch(() => fail(`${label}: trang xem không dựng xe (mang-duong.json)`));
    const list = await scenes(sua);
    for (const [name, cam] of list) {
      await frameBoth(sua, xem, cam, nen);
      const cs = await cameraState(sua, 'saban'), cx = await cameraState(xem, 'xem');
      check(cs.w === cx.w && cs.h === cx.h, `${label} ${name}: canvas cùng cỡ ${cs.w}×${cs.h} / ${cx.w}×${cx.h}`);
      const cd = camDiff(cs, cx);
      check(cd.pos < 0.01 && cd.rot < 1e-5 && cs.fov === cx.fov && cs.aspect === cx.aspect, `${label} ${name}: cùng camera (lệch vị trí ${cd.pos.toExponential(1)} m, xoay/chiếu ${cd.rot.toExponential(1)})`);
      const A = await grab(sua, 'saban'), B = await grab(xem, 'xem');
      const mask = alphaMask(A, B, 8);
      const FA = flatten(A, SKY), FB = flatten(B, SKY);
      const m = compareImages(FA, FB, { tolerance: TOL, mask });
      // khung phải có nội dung (không phải một mặt phẳng đơn sắc — so như vậy là đóng dấu): độ lệch chuẩn độ sáng ảnh trang sửa
      const sd = lumaStd(FA);
      check(sd >= 10, `${label} ${name}: khung có nội dung (độ lệch chuẩn độ sáng ${sd.toFixed(1)} ≥ 10)`);
      // cùng khung, ẨN CÂY ở cả hai trang (vật liệu 'cay'): phép kiểm hình học chặt — cây khác biến thể giữa hai trang (xem báo cáo)
      await setTrees(sua, 'saban', false); await setTrees(xem, 'xem', false);
      const A2 = await grab(sua, 'saban'), B2 = await grab(xem, 'xem');
      await setTrees(sua, 'saban', true); await setTrees(xem, 'xem', true);
      const mask2 = alphaMask(A2, B2, 8), FA2 = flatten(A2, SKY), FB2 = flatten(B2, SKY);
      const m2 = compareImages(FA2, FB2, { tolerance: TOL, mask: mask2 });
      out[name] = { cam, sua: FA, xem: FB, mask, all: m, scene: m.masked, noTree: m2.masked, R: [cs.R, cx.R], fog: [cs.fog, cx.fog], shadow: [cs.shadow, cx.shadow] };
      console.log(`  ${label} ${name}: cảnh ${r2(100 * m.masked.pixels / m.pixels)} % khung · trong cảnh: ${r2(m.masked.pctOver)} % > ${TOL}, trung bình ${r2(m.masked.meanAbs)} · không cây: ${r2(m2.masked.pctOver)} %, ${r2(m2.masked.meanAbs)} · toàn ảnh: ${r2(m.pctOver)} %, ${r2(m.meanAbs)} · R sửa/xem ${Math.round(cs.R)}/${Math.round(cx.R)} m`);
      if (save) {
        const f = s => path.join(OUT, `xem-so-${duAn}-${name}-${nen}-${s}.png`);
        await fs.writeFile(f('sua'), await encodePng(FA));
        await fs.writeFile(f('xem'), await encodePng(FB));
        await fs.writeFile(f('diff'), await encodePng(diffImage(FA, FB, { tolerance: TOL, mask })));
        await fs.writeFile(f('khong-cay-diff'), await encodePng(diffImage(FA2, FB2, { tolerance: TOL, mask: mask2 })));
      }
    }
  } finally {
    await xem?.close();
    await sua.close();
  }
  return out;
}

/** Cảnh: toàn cảnh (home() của trang sửa), tầm trung nghiêng trên cụm lô, cận cảnh trên nhà lớn nhất của lô nhiều nhà nhất. */
async function scenesOf(sua) {
  const info = await sua.evaluate(() => {
    const s = window.saban, b = s.built;
    b.home();
    const c = s.stage.camera, t = s.stage.controls.target;
    let best = null;
    for (const ll of b.localLots) {
      const n = b.buildingsInLot(ll.id).length;
      if (n && (!best || n > best.n)) best = { id: ll.id, n, c: ll.center, size: ll.size };
    }
    // nhà cỡ vừa (diện tích gần 2 500 m² nhất): nhà lớn nhất ở Sông Khoai là xưởng ~300 m — ở 140 m chỉ thấy một mái phẳng
    const big = best ? b.buildingsInLot(best.id).reduce((m, x) => (!m || Math.abs(Math.log(x.area / 2500)) < Math.abs(Math.log(m.area / 2500)) ? x : m), null) : null;
    const ct = s.placements().find(p => s.state.assets.get(p.moHinh)?.loai === 'cong-trinh');
    const a = ct ? s.state.assets.get(ct.moHinh) : null;
    return {
      home: { target: t.toArray(), position: c.position.toArray() },
      lot: best && { ...best, ma: s.canh.lo.find(l => l.id === best.id)?.ma, bc: big.c, bh: big.height, ba: big.area },
      ct: ct && { xy: b.proj.toXY(ct.lon, ct.lat), ten: ct.ten, size: Math.max(a.bbox?.x || 0, a.bbox?.z || 0) },
    };
  });
  const list = [['toan-canh', info.home]];
  if (info.lot) {
    const L = info.lot;
    console.log(`  lô nhiều nhà nhất: ${L.ma} (${L.n} nhà, cỡ ${Math.round(L.size)} m); nhà cận cảnh cao ${L.bh} m, ${Math.round(L.ba)} m² tại ${L.bc.map(Math.round)}`);
    list.push(['trung', camOf(L.c[0], L.c[1], Math.min(900, Math.max(320, L.size * 3)), 55)]);
    list.push(['gan', camOf(L.bc[0], L.bc[1], 140, 62)]);
  } else fail('không có lô nào có nhà — không dựng được cảnh trung/gần');
  if (info.ct) {
    console.log(`  công trình GLB: ${info.ct.ten} (cỡ ${Math.round(info.ct.size)} m)`);
    list.push(['gan-cong-trinh', camOf(info.ct.xy[0], info.ct.xy[1], Math.min(600, Math.max(160, info.ct.size * 1.6)), 55)]);
  }
  return list;
}

function judge(duAn, nen, res, results) {
  for (const [name, r] of Object.entries(res)) {
    const key = `${duAn}/${name}/${nen}`, th = THRESHOLDS[key];
    const row = { duAn, canh: name, nen, sceneFrac: r2(100 * r.scene.pixels / r.all.pixels), pct: r2(r.scene.pctOver), mean: r2(r.scene.meanAbs), pctNoTree: r2(r.noTree.pctOver), meanNoTree: r2(r.noTree.meanAbs), pctAll: r2(r.all.pctOver), meanAll: r2(r.all.meanAbs), maxDelta: r.scene.maxDelta, R: r.R.map(Math.round), nguong: th ?? null };
    results.push(row);
    if (!th) { console.log(`  (chưa có ngưỡng) ${key}: ${row.pct} % / ${row.mean}; không cây ${row.pctNoTree} % / ${row.meanNoTree}`); continue; }
    check(r.scene.pctOver <= th.pct && r.scene.meanAbs <= th.mean, `${key}: ${row.pct} % > ${TOL} (ngưỡng ${th.pct}), trung bình ${row.mean} (ngưỡng ${th.mean}) — ${th.vi}`);
    check(r.noTree.pctOver <= th.pctNoTree && r.noTree.meanAbs <= th.meanNoTree, `${key} không cây: ${row.pctNoTree} % > ${TOL} (ngưỡng ${th.pctNoTree}), trung bình ${row.meanNoTree} (ngưỡng ${th.meanNoTree})`);
  }
}

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const tmpDirs = [];
const results = [];
const noise = [];
try {
  // ================= fixture "mau" (hai lần: tất định) =================
  if (!ONLY_REAL) {
    const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'xem-so-anh-'));
    tmpDirs.push(dataRoot);
    await fs.cp(path.join(ROOT, 'tests/fixtures/saban'), dataRoot, { recursive: true });
    const r = await buildProject({ dataRoot, duAn: 'mau', validate: async () => ({ errors: [], warnings: [] }) });
    check(r.rev === 1, `dựng tile mau: ${JSON.stringify(r.loi ?? r.rev)}`);
    const quyenFile = path.join(dataRoot, '3d-quyen.json');
    await fs.writeFile(quyenFile, JSON.stringify({ congKhai: { mau: ALL } }));
    const { server, base } = await startServer(dataRoot, quyenFile);
    try {
      for (const nen of ['ve-tinh', 'so-do']) {
        console.log(`== mau · ${nen} · lần 1 ==`);
        const a = await runPair({ browser, base, duAn: 'mau', nen, scenes: scenesOf, save: true, label: `mau/${nen}#1` });
        console.log(`== mau · ${nen} · lần 2 (tất định) ==`);
        const b = await runPair({ browser, base, duAn: 'mau', nen, scenes: scenesOf, save: false, label: `mau/${nen}#2` });
        judge('mau', nen, a, results);
        for (const name of Object.keys(a)) {
          if (!b[name]) { fail(`mau/${nen}: lần 2 thiếu cảnh ${name}`); continue; }
          const ds = compareImages(a[name].sua, b[name].sua, { tolerance: TOL });
          const dx = compareImages(a[name].xem, b[name].xem, { tolerance: TOL });
          const d0 = compareImages(a[name].sua, b[name].sua, { tolerance: 0 });
          const x0 = compareImages(a[name].xem, b[name].xem, { tolerance: 0 });
          const row = { nen, canh: name, sua: { pct: ds.pctOver, pct0: d0.pctOver, max: d0.maxDelta }, xem: { pct: dx.pctOver, pct0: x0.pctOver, max: x0.maxDelta }, soLech: Math.abs(a[name].scene.pctOver - b[name].scene.pctOver) };
          noise.push(row);
          console.log(`  tất định ${nen} ${name}: sửa ${ds.pctOver.toFixed(4)} % > ${TOL} (${d0.pctOver.toFixed(4)} % khác bất kỳ, max ${d0.maxDelta}); xem ${dx.pctOver.toFixed(4)} % (${x0.pctOver.toFixed(4)} %, max ${x0.maxDelta}); số đo sửa↔xem lệch ${row.soLech.toFixed(4)} điểm %`);
          check(ds.pctOver <= NOISE_MAX_PCT && dx.pctOver <= NOISE_MAX_PCT && row.soLech <= NOISE_MAX_PCT, `tất định mau/${name}/${nen}: hai lần chạy khớp (≤ ${NOISE_MAX_PCT} %)`);
        }
      }
    } finally {
      await stopServer(server);
    }
  }

  // ================= Sông Khoai (tuỳ chọn, --that; chỉ đọc data/) =================
  if (REAL) {
    const realData = path.join(ROOT, 'data');
    const ptr = path.join(realData, 'tiles/songkhoai/hien-hanh.json');
    if (!existsSync(ptr) || !existsSync(path.join(realData, 'du-an/songkhoai'))) console.log('== songkhoai: bỏ qua (không có data/du-an/songkhoai hoặc chưa dựng tile) ==');
    else {
      const rev = JSON.parse(readFileSync(ptr, 'utf8')).rev;
      const meta = JSON.parse(readFileSync(path.join(realData, `tiles/songkhoai/v${rev}/meta.json`), 'utf8'));
      // bản công bố phải dựng từ đúng đầu vào trang sửa đang đọc, không thì so hai dữ liệu khác nhau
      const stale = Object.entries(meta.dauVao || {}).filter(([rel, t]) => { const f = path.join(realData, rel); return !existsSync(f) || Math.abs(statSync(f).mtimeMs - t) > 1; }).map(([rel]) => rel);
      check(stale.length === 0, `songkhoai v${rev}: đầu vào khớp bản công bố${stale.length ? ` (đổi sau khi dựng: ${stale.join(', ')})` : ''}`);
      const qdir = await fs.mkdtemp(path.join(os.tmpdir(), 'xem-so-anh-quyen-'));
      tmpDirs.push(qdir);
      const qf = path.join(qdir, '3d-quyen.json');
      await fs.writeFile(qf, JSON.stringify({ congKhai: { songkhoai: ALL } }));
      const { server, base } = await startServer(realData, qf, path.join(realData, 'tiles'));
      try {
        for (const nen of ['ve-tinh', 'so-do']) {
          console.log(`== songkhoai v${rev} · ${nen} ==`);
          const a = await runPair({ browser, base, duAn: 'songkhoai', nen, scenes: scenesOf, save: true, label: `songkhoai/${nen}` });
          judge('songkhoai', nen, a, results);
        }
      } finally {
        await stopServer(server);
      }
    }
  }
} finally {
  await browser.close();
  for (const d of tmpDirs) await fs.rm(d, { recursive: true, force: true, maxRetries: 5 });
}

await fs.writeFile(path.join(OUT, 'xem-so-ket-qua.json'), JSON.stringify({ tol: TOL, results, noise }, null, 2));
console.log('\n===== số đo (trong mặt nạ cảnh) =====');
for (const r of results) console.log(`${r.duAn.padEnd(10)} ${r.canh.padEnd(15)} ${r.nen.padEnd(8)} ${String(r.pct).padStart(6)} %  ${String(r.mean).padStart(6)}  | không cây ${String(r.pctNoTree).padStart(6)} %  ${String(r.meanNoTree).padStart(6)}  (toàn ảnh ${r.pctAll} %, ${r.meanAll}; cảnh ${r.sceneFrac} % khung)`);
if (errors.length) { console.error(`THẤT BẠI: ${errors.length} lỗi`); process.exit(1); }
console.log('ĐẠT');
