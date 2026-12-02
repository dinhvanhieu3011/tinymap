// Kiểm thử đầu-cuối trang sa bàn đợt 2 (saban.html đã nối thư viện + lớp công trình + thẻ công trình + bảng lô mở rộng).
//   node tests/e2e/saban-dat.mjs   -> tests/out/saban-dat.png, saban-dat-600.png (+ saban-dat-*.png phụ)
// Tự dựng máy chủ cổng 0 trên bản chép tests/fixtures/saban + thư viện nạp sẵn bằng saveModel (nhà 40×20×8 m, cây 2×6×2 m).
// Không phụ thuộc data/ hay models/. Thoát mã ≠ 0 nếu có pageerror, console.error ngoài các lỗi HTTP CỐ Ý (409 của tab cũ,
// 422 của tệp rác — được đếm và so ở cuối) hoặc kiểm tra hỏng.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, Logger } from '@gltf-transform/core';
import { createServer } from '../../server/index.mjs';
import { createStore } from '../../server/store.mjs';
import { saveModel } from '../../server/models.mjs';
import { addBox, toGlb } from '../helpers/make-glb.mjs';
import { makeEllipsoidProjection } from '../../src/saban/proj.js';
import { lonLatToVn2000, vn2000ToLonLat, VN2000_GIA_DINH } from '../../src/saban/vn2000.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OUT = path.join(ROOT, 'tests/out');
mkdirSync(OUT, { recursive: true });
execFileSync(process.execPath, ['build.mjs'], { cwd: ROOT, stdio: 'inherit' });

const errors = [];
const fail = msg => { errors.push(msg); console.error('LỖI:', msg); };
const check = (ok, msg) => { if (ok) console.log('  ✓', msg); else fail(msg); };
const near = (a, b, eps) => Math.abs(a - b) <= eps;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function doc() { const d = new Document(); d.setLogger(new Logger(Logger.Verbosity.SILENT)); return d; }
function makeHouse() { // đế 40 (Đông) × 8 × 20 (Bắc), gốc góc tây-nam, tháp ở góc Đông-Bắc
  const d = doc(); const buf = d.createBuffer();
  const de = d.createNode('De').setMesh(addBox(d, buf, [40, 8, 20], 'de')).setTranslation([0, 0, -20]);
  const thap = d.createNode('Thap').setMesh(addBox(d, buf, [4, 20, 4], 'thap')).setTranslation([36, 0, -20]);
  d.createScene('s').addChild(d.createNode('Nha').addChild(de).addChild(thap));
  return d;
}
function makeTree() {
  const d = doc(); const buf = d.createBuffer();
  d.createScene('s').addChild(d.createNode('Cay').setMesh(addBox(d, buf, [2, 6, 2], 'cay')).setTranslation([-1, 0, -1]));
  return d;
}
function makeLamp() { // đèn 0,4 × 8 × 0,4 — nạp thẳng vào thư viện giữa chừng (chưa có ảnh xem trước)
  const d = doc(); const buf = d.createBuffer();
  d.createScene('s').addChild(d.createNode('Den').setMesh(addBox(d, buf, [0.4, 8, 0.4], 'den')).setTranslation([-0.2, 0, -0.2]));
  return d;
}
function makeKho() { // tệp nhập qua giao diện: kho 12 × 6 × 8
  const d = doc(); const buf = d.createBuffer();
  d.createScene('s').addChild(d.createNode('Kho').setMesh(addBox(d, buf, [12, 6, 8], 'kho')).setTranslation([0, 0, -8]));
  return d;
}

const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-dat-e2e-'));
await fs.cp(path.join(ROOT, 'tests/fixtures/saban'), dataRoot, { recursive: true });
const store = createStore(dataRoot);
const houseBuf = await toGlb(makeHouse());
const house = await saveModel({ store, buf: houseBuf, ten: 'Nhà thử', loai: 'cong-trinh' });
const tree = await saveModel({ store, buf: await toGlb(makeTree()), ten: 'Cây thử', loai: 'cay' });
const khoBuf = await toGlb(makeKho());

const duAn = JSON.parse(await fs.readFile(path.join(dataRoot, 'du-an/mau/du-an.json'), 'utf8'));
const proj = makeEllipsoidProjection(duAn.goc.lat, duAn.goc.lon);
const LOT1 = 'lo-0001', LOT2 = 'lo-0002';
const P_A = [106.8093, 20.9742];   // trong CN-01: đáy 40×20 m nằm trọn trong lô
const P_B = [106.8107, 20.9742];   // trong CN-02 (phần 1)

const server = createServer({ dataRoot, distRoot: path.join(ROOT, 'dist'), log: m => console.warn('[máy chủ]', m) });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const canhNow = async () => (await fetch(`${base}/api/du-an/mau/canh`)).json();
const waitServer = async (pred, what, ms = 20_000) => {
  const t0 = Date.now();
  for (;;) {
    const c = await canhNow();
    if (pred(c)) return c;
    if (Date.now() - t0 > ms) { fail(`hết giờ chờ máy chủ: ${what}`); return c; }
    await sleep(150);
  }
};

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const expectedHttp = []; // lỗi HTTP cố ý (409/422) đã thấy trong console
let allowHttp = null;    // RegExp các mã đang được phép
const writes = [];       // lệnh ghi công trình (POST/PATCH/DELETE) tới máy chủ, theo trang
const anhPuts = [];      // PUT /api/mo-hinh/:id/anh (ảnh xem trước dựng ở nền), theo trang

async function openPage(name, url, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', e => fail(`[${name}] pageerror: ${e.stack || e.message}`));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (allowHttp && /Failed to load resource/.test(t) && allowHttp.test(t)) { expectedHttp.push(`[${name}] ${t}`); return; }
    fail(`[${name}] console.error: ${t}`);
  });
  page.on('request', r => {
    if (r.method() !== 'GET' && /\/cong-trinh/.test(r.url())) writes.push({ page: name, method: r.method(), url: r.url(), body: r.postData() });
    if (r.method() === 'PUT' && /\/api\/mo-hinh\/[^/]+\/anh/.test(r.url())) anhPuts.push({ page: name, url: r.url() });
  });
  page.on('popup', p => p.close().catch(() => {}));
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  // cảnh dùng bộ dựng World (nhiều shader vá): SwiftShader biên dịch lâu ở vài khung đầu, tab thứ hai mở khi tab A đang vẽ
  await page.goto(url, { timeout: 120_000 });
  await page.waitForFunction(() => window.saban?.ready === true, null, { timeout: 120_000 });
  return page;
}

const settle = page => page.evaluate(() => new Promise(r => { let k = 0; const f = () => (++k >= 4 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
const lookAt = (page, x, y, dist, tilt = 0.55) => page.evaluate(([x, y, dist, tilt]) => {
  const { stage } = window.saban;
  stage._fly?.done();
  stage.controls.target.set(x, 0, -y);
  stage.camera.position.set(x, dist * Math.cos(tilt), -y + dist * Math.sin(tilt));
  stage.camera.lookAt(x, 0, -y);
  stage.controls.update();
}, [x, y, dist, tilt]);
// lon/lat → điểm client trên canvas (null nếu bị phần tử khác che)
const screenOfLL = (page, lon, lat, h = 0) => page.evaluate(([lon, lat, h]) => {
  const { stage, built } = window.saban;
  const [x, y] = built.proj.toXY(lon, lat);
  stage.camera.updateMatrixWorld();
  const cv = stage.renderer.domElement, r = cv.getBoundingClientRect();
  const v = stage.camera.position.clone().set(x, h, -y).project(stage.camera);
  if (v.z >= 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return null;
  const sx = r.left + ((v.x + 1) / 2) * r.width, sy = r.top + ((1 - v.y) / 2) * r.height;
  return document.elementFromPoint(sx, sy) === cv ? { x: sx, y: sy } : null;
}, [lon, lat, h]);
const loaded = page => page.waitForFunction(() => { const s = window.saban.layer.stats(); return s.loading === 0; }, null, { timeout: 30_000 });
const ctOf = (c, id) => c.congTrinh.find(x => x.id === id);
const mOf = (a, b) => { const [x0, y0] = proj.toXY(a.lon, a.lat), [x1, y1] = proj.toXY(b.lon, b.lat); return [x1 - x0, y1 - y0]; };
const writesOf = name => writes.filter(w => w.page === name).length;

let pageA, pageB;
try {
  // ================= tab A =================
  console.log('== nạp ==');
  pageA = await openPage('A', `${base}/saban.html?du-an=mau&nen=so-do`);
  const page = pageA;
  check(await page.locator('[role=tablist] [role=tab]').count() === 2, 'có hai tab Lô | Thư viện');
  check(await page.locator('#tab-lo').getAttribute('aria-selected') === 'true' && await page.locator('#tp-tv').isHidden(), 'mặc định tab Lô');
  await page.locator('#tab-tv').click();
  check(await page.locator('#tp-tv').isVisible() && await page.locator('#tp-lo').isHidden(), 'bấm tab Thư viện → hiện thư viện');
  await page.waitForFunction(() => document.querySelectorAll('#library .lib-card').length === 2, null, { timeout: 10_000 });
  check(true, 'thư viện hiện 2 mẫu');
  // ảnh xem trước tự dựng ở nền (2 mẫu chưa có ảnh) — chờ xong để tab B mở sau có rev thư viện mới nhất
  await waitServer(c => c.thuVien.every(a => a.anh), 'ảnh xem trước của 2 mẫu', 60_000);
  check(true, 'nền đã dựng + gửi ảnh xem trước cho 2 mẫu');
  await page.waitForFunction(() => document.querySelectorAll('#library .lib-thumb img').length === 2, null, { timeout: 10_000 }).catch(() => {});

  // ================= tab B (mở sớm, sẽ cũ) =================
  pageB = await openPage('B', `${base}/saban.html?du-an=mau&nen=so-do`);
  check(await pageB.evaluate(() => window.saban.placements().length) === 0, 'tab B: chưa có công trình');

  // ================= đặt bằng bấm =================
  console.log('== đặt ==');
  const [ax, ay] = proj.toXY(...P_A);
  await lookAt(page, ax + 20, ay + 10, 260);
  await settle(page);
  await page.locator('#library .lib-card', { hasText: 'Nhà thử' }).click();
  check(await page.evaluate(() => window.saban.layer.isPlacing()), 'chọn thẻ → chế độ đặt');
  check(await page.locator('#placing').isVisible() && (await page.locator('#placing-name').textContent()) === 'Nhà thử', 'thanh "Đặt mẫu: Nhà thử" hiện');
  const ptA = await screenOfLL(page, ...P_A);
  check(!!ptA, 'điểm đặt trong CN-01 thấy trên màn hình');
  const w0 = writesOf('A');
  await page.mouse.move(ptA.x - 30, ptA.y - 10);
  await page.mouse.move(ptA.x, ptA.y);
  await page.mouse.click(ptA.x, ptA.y);
  let c = await waitServer(x => x.congTrinh.length === 1, 'công trình mới');
  const ct1 = c.congTrinh[0];
  check(writesOf('A') === w0 + 1, 'đúng một lệnh ghi (POST)');
  check(ct1 && ct1.moHinh === house.id && ct1.lo.includes(LOT1) && ct1.lo.length === 1, `máy chủ có công trình, lo = ${JSON.stringify(ct1?.lo)}`);
  if (ct1) {
    const d = mOf({ lon: P_A[0], lat: P_A[1] }, ct1);
    check(Math.hypot(...d) < 1.5, `vị trí đặt lệch ${Math.hypot(...d).toFixed(2)} m so với điểm nhắm (bấm theo điểm ảnh)`);
    check(ct1.ten === 'Nhà thử' && ct1.xoay === 0 && ct1.z === 0 && ct1.tiLe === 1, 'ten/xoay/z/tiLe mặc định');
  }
  await page.waitForFunction(id => window.saban.state.selectedCt === id, ct1.id, { timeout: 5000 });
  check(await page.locator('#pc-card').isVisible(), 'thẻ công trình mở');
  check((await page.locator('#pc-card .pc-lo').textContent()).includes('CN-01'), 'thẻ công trình: lô CN-01');
  check(await page.locator('#lot-card').isVisible() && (await page.locator('#lot-card .lp-card__ma').textContent()) === 'CN-01', 'thẻ lô CN-01 mở theo');
  const dens = await page.locator('#lot-card .lc-density__n').textContent();
  const densV = Number(dens.replace('%', '').replace(',', '.'));
  check(densV > 8 && densV < 9.5, `mật độ CN-01 = ${dens} (≈ 800 m² / lô)`);
  check(/Công trình \(1\)/.test(await page.locator('#lot-card').innerText()), 'thẻ lô: Công trình (1)');
  check((await page.locator('#library .lib-card', { hasText: 'Nhà thử' }).innerText()).includes('đã đặt 1 chỗ'), 'thư viện: đã đặt 1 chỗ');
  await loaded(page);
  await settle(page);
  // ảnh desktop: nhà trong lô, thẻ mở
  await lookAt(page, ax + 20, ay + 5, 170, 0.75);
  await settle(page);
  await page.screenshot({ path: path.join(OUT, 'saban-dat.png') });
  const geo = await page.evaluate(id => {
    const o = window.saban.layer.objectOf(id);
    o.updateWorldMatrix(true, true);
    let minY = Infinity, maxY = -Infinity;
    o.traverse(m => { if (!m.isMesh) return; m.geometry.computeBoundingBox(); const b = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld); minY = Math.min(minY, b.min.y); maxY = Math.max(maxY, b.max.y); });
    return { minY, maxY };
  }, ct1.id);
  check(near(geo.minY, 0, 0.01) && near(geo.maxY, 20, 0.02), `mô hình đứng trên đất: y ${geo.minY.toFixed(3)} → ${geo.maxY.toFixed(3)}`);

  // ================= Esc =================
  console.log('== Esc ==');
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Escape');
  check(!(await page.evaluate(() => window.saban.layer.isPlacing())) && await page.locator('#placing').isHidden(), 'Esc lần 1: thoát chế độ đặt');
  check(await page.locator('#library .lib-card.is-sel').count() === 0, 'Esc: thẻ thư viện bỏ đánh dấu');
  check(await page.evaluate(() => window.saban.state.selectedCt) === ct1.id, 'Esc lần 1: vẫn giữ chọn công trình');
  await page.keyboard.press('Escape');
  check(await page.evaluate(() => window.saban.state.selectedCt) === null && await page.locator('#pc-card').isHidden(), 'Esc lần 2: bỏ chọn công trình');
  check(writesOf('A') === w0 + 1, 'Esc không ghi gì');

  // ================= chọn bằng bấm công trình =================
  console.log('== chọn ==');
  await lookAt(page, ax + 20, ay + 10, 200, 0.5);
  await settle(page);
  const ptRoof = await screenOfLL(page, ...proj.toLL(ax + 10, ay + 10), 8);
  if (ptRoof) await page.mouse.click(ptRoof.x, ptRoof.y);
  await settle(page);
  check(await page.evaluate(() => window.saban.state.selectedCt) === ct1.id, 'bấm mái nhà → chọn công trình');
  check(!(await page.locator('#mode-g').isDisabled()) && await page.locator('#mode-g').getAttribute('aria-pressed') === 'true', 'nút "Dời (G)" bật khi đang chọn');

  // ================= tay nắm: bấm không kéo → không ghi =================
  console.log('== tay nắm ==');
  const handle = await page.evaluate(() => {
    const { layer, stage } = window.saban;
    const helper = layer.gizmo.getHelper();
    helper.updateMatrixWorld(true);
    const pick = helper.children[0].picker.translate.children.find(c => c.name === 'X');
    const p = pick.localToWorld(pick.position.clone().set(0.3, 0, 0));
    const cv = stage.renderer.domElement.getBoundingClientRect();
    const q = p.clone().project(stage.camera);
    return { x: cv.left + ((q.x + 1) / 2) * cv.width, y: cv.top + ((1 - q.y) / 2) * cv.height };
  });
  const w1 = writesOf('A');
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  const dragOn = await page.evaluate(() => window.saban.layer.gizmo.dragging);
  await page.mouse.up();
  await sleep(400);
  check(dragOn, 'bấm trúng tay nắm (gizmo.dragging)');
  check(writesOf('A') === w1, 'bấm tay nắm không dời → không ghi');
  check(await page.evaluate(() => window.saban.state.selectedCt) === ct1.id, 'bấm tay nắm không bỏ chọn');
  // nhiễu số: xoay 29.99999999999999 khi đang 0 → không; dời 1e-7 m → không ghi
  const noise = await page.evaluate(id => {
    const { layer } = window.saban;
    const o = layer.objectOf(id);
    o.position.x += 1e-7;
    o.rotation.y = -1e-13;
    layer.gizmo.dispatchEvent({ type: 'dragging-changed', value: true });
    layer.gizmo.dispatchEvent({ type: 'dragging-changed', value: false });
    return window.saban.writes;
  }, ct1.id);
  await sleep(400);
  check(writesOf('A') === w1 && noise === (await page.evaluate(() => window.saban.writes)), 'nhiễu số (1e-7 m, 1e-13 rad) → không ghi');

  // kéo (giả lập cuối lần kéo) sang CN-02
  const [bx, by] = proj.toXY(...P_B);
  await page.evaluate(([id, dx, dy]) => {
    const { layer } = window.saban;
    const o = layer.objectOf(id);
    o.position.x += dx; o.position.z -= dy;
    layer.gizmo.dispatchEvent({ type: 'dragging-changed', value: true });
    layer.gizmo.dispatchEvent({ type: 'dragging-changed', value: false });
  }, [ct1.id, bx - ax, by - ay]);
  c = await waitServer(x => ctOf(x, ct1.id)?.lo?.[0] === LOT2, 'lo đổi sang CN-02');
  let cur = ctOf(c, ct1.id);
  check(JSON.stringify(cur.lo) === JSON.stringify([LOT2]), `kéo sang CN-02: lo = ${JSON.stringify(cur.lo)}`);
  check(writesOf('A') === w1 + 1, 'một lệnh PATCH');
  await page.waitForFunction(() => (document.querySelector('#pc-card .pc-lo')?.textContent || '').includes('CN-02'), null, { timeout: 5000 }).catch(() => {});
  check((await page.locator('#pc-card .pc-lo').textContent()).includes('CN-02'), 'thẻ công trình: lô CN-02');
  check((await page.locator('#lot-card .lp-card__ma').textContent()) === 'CN-02', 'thẻ lô theo lô chính mới (CN-02)');

  // xoay bằng tay nắm có nhiễu: −45.0000000001° → lưu đúng 45
  await page.evaluate(id => {
    const { layer } = window.saban;
    const o = layer.objectOf(id);
    o.rotation.y = -45.0000000001 * Math.PI / 180;
    layer.gizmo.dispatchEvent({ type: 'dragging-changed', value: true });
    layer.gizmo.dispatchEvent({ type: 'dragging-changed', value: false });
  }, ct1.id);
  c = await waitServer(x => ctOf(x, ct1.id)?.xoay !== 0, 'xoay đổi');
  cur = ctOf(c, ct1.id);
  check(cur.xoay === 45, `xoay bằng tay nắm lưu ${cur.xoay} (đúng 45, không nhiễu)`);

  // ================= bảng số: E / N / xoay =================
  console.log('== bảng số ==');
  const before = ctOf(await canhNow(), ct1.id);
  const vn = lonLatToVn2000(before.lon, before.lat, VN2000_GIA_DINH);
  const eIn = page.locator('#pc-card [data-field="e"] input');
  const eTxt = await eIn.inputValue();
  check(near(Number(eTxt), vn.x, 0.001), `ô E = ${eTxt}`);
  const eNew = Math.round((vn.x + 15) * 1000) / 1000;
  await eIn.fill(String(eNew).replace('.', ','));
  await eIn.press('Enter');
  c = await waitServer(x => ctOf(x, ct1.id)?.lon !== before.lon, 'E đổi');
  cur = ctOf(c, ct1.id);
  const ll = vn2000ToLonLat(eNew, vn.y, VN2000_GIA_DINH);
  const dm = mOf(before, cur);
  check(near(cur.lon, Math.round(ll.lon * 1e9) / 1e9, 1e-9) && near(cur.lat, Math.round(ll.lat * 1e9) / 1e9, 1e-9), 'E +15 m: lon/lat máy chủ khớp phép đổi VN2000');
  check(near(Math.hypot(...dm), 15, 0.05) && dm[0] > 14.9, `dời ${dm[0].toFixed(3)} m Đông, ${dm[1].toFixed(3)} m Bắc (hội tụ kinh tuyến)`);
  const nIn = page.locator('#pc-card [data-field="n"] input');
  const vn2 = lonLatToVn2000(cur.lon, cur.lat, VN2000_GIA_DINH);
  await nIn.fill(String(Math.round((vn2.y - 10) * 1000) / 1000));
  await nIn.press('Enter');
  const before2 = cur;
  c = await waitServer(x => ctOf(x, ct1.id)?.lat !== before2.lat, 'N đổi');
  cur = ctOf(c, ct1.id);
  const dn = mOf(before2, cur);
  check(near(Math.hypot(...dn), 10, 0.05) && dn[1] < -9.9, `N −10 m: dời ${dn[1].toFixed(3)} m Bắc`);
  const xIn = page.locator('#pc-card [data-field="xoay"] input');
  await xIn.fill('37,12345678');
  await xIn.press('Enter');
  c = await waitServer(x => ctOf(x, ct1.id)?.xoay !== 45, 'xoay đổi');
  cur = ctOf(c, ct1.id);
  {
    const sent = JSON.parse(writes.filter(w => w.page === 'A' && w.method === 'PATCH').at(-1).body);
    check(sent.xoay === 37.123457, `gõ xoay 37,12345678 → trang gửi ${sent.xoay}`);
    check(cur.xoay === 37.123457, `máy chủ lưu đúng ${cur.xoay} (không nhiễu khi chuẩn hoá)`);
  }
  const wE = writesOf('A');
  await xIn.fill('37,123457');
  await xIn.press('Enter');
  await sleep(400);
  check(writesOf('A') === wE, 'gõ lại cùng giá trị → không ghi');
  const objRot = await page.evaluate(id => -window.saban.layer.objectOf(id).rotation.y * 180 / Math.PI, ct1.id);
  check(near(objRot, 37.123457, 1e-6), `cảnh xoay theo bảng số (${objRot.toFixed(6)}°)`);

  // ================= kéo P0 → P1 → P0 khi PATCH đầu còn bay (trả lời bị giữ lại) =================
  console.log('== kéo về trước khi lệnh đầu trả lời ==');
  {
    const P0 = ctOf(await canhNow(), ct1.id);
    let release;
    const gate = new Promise(r => { release = r; });
    let held = 0;
    const hold = async route => {
      if (route.request().method() === 'PATCH' && held === 0) { held++; await gate; }
      await route.continue();
    };
    await page.route('**/api/du-an/mau/cong-trinh/*', hold);
    const w0p = writesOf('A');
    const drag = (dx, dy) => page.evaluate(([id, dx, dy]) => {
      const { layer } = window.saban;
      const o = layer.objectOf(id);
      o.position.x += dx; o.position.z -= dy;
      layer.gizmo.dispatchEvent({ type: 'dragging-changed', value: true });
      layer.gizmo.dispatchEvent({ type: 'dragging-changed', value: false });
    }, [ct1.id, dx, dy]);
    await drag(25, 0);                 // P0 → P1 (PATCH 1 bị giữ)
    for (let k = 0; k < 40 && held === 0; k++) await sleep(50);
    check(held === 1, 'PATCH thứ nhất đang bị giữ');
    await drag(-25, 0);                // P1 → P0 trong lúc PATCH 1 chưa trả lời
    await sleep(300);
    const midX = await page.evaluate(id => window.saban.layer.objectOf(id).position.x, ct1.id);
    const [x0] = proj.toXY(P0.lon, P0.lat);
    check(near(midX, x0, 0.01), `trong lúc chờ: đối tượng ở P0 (không bị kéo về bản đã xác nhận cũ) — x ${midX.toFixed(3)} vs ${x0.toFixed(3)}`);
    release();
    await waitServer(() => writesOf('A') === w0p + 2, 'hai PATCH');
    await sleep(600);
    const fin = ctOf(await canhNow(), ct1.id);
    const d = mOf(P0, fin);
    check(writesOf('A') === w0p + 2, `gửi đủ 2 PATCH (P1 rồi P0): ${writesOf('A') - w0p}`);
    check(Math.hypot(...d) < 1e-3, `máy chủ kết thúc ở P0 (lệch ${Math.hypot(...d).toExponential(2)} m)`);
    const ui = await page.evaluate(id => { const o = window.saban.layer.objectOf(id); const c = window.saban.state.cts.find(c => c.id === id); return { x: o.position.x, z: o.position.z, lon: c.lon, lat: c.lat }; }, ct1.id);
    const [fx, fy] = proj.toXY(fin.lon, fin.lat);
    check(near(ui.x, fx, 0.01) && near(-ui.z, fy, 0.01) && ui.lon === fin.lon && ui.lat === fin.lat, 'giao diện cũng ở P0 (đối tượng + state)');
    await page.unroute('**/api/du-an/mau/cong-trinh/*', hold);
    cur = fin;
  }

  // ================= Ctrl+D =================
  console.log('== nhân bản ==');
  await page.evaluate(() => document.activeElement?.blur());
  const nBefore = (await canhNow()).congTrinh.length;
  await page.keyboard.press('Control+d');
  c = await waitServer(x => x.congTrinh.length === nBefore + 1, 'nhân bản');
  const dup = c.congTrinh.find(x => x.id !== ct1.id);
  const dd = dup ? mOf(cur, dup) : [NaN, NaN];
  check(!!dup && near(dd[0], 10, 0.01) && near(dd[1], 0, 0.01) && dup.xoay === cur.xoay && dup.moHinh === house.id, `Ctrl+D → bản sao +${dd[0].toFixed(3)} m Đông, ${dd[1].toFixed(3)} m Bắc`);
  check(Array.isArray(dup?.lo), `bản sao có lo ${JSON.stringify(dup?.lo)}`);
  await page.waitForFunction(id => window.saban.state.selectedCt === id, dup.id, { timeout: 5000 }).catch(() => {});
  check(await page.evaluate(() => window.saban.state.selectedCt) === dup.id, 'bản sao được chọn');

  // ================= Delete: trong thư viện → không xoá; trên cảnh + xác nhận → xoá =================
  console.log('== xoá ==');
  await page.locator('#library .lib-chip').first().focus();
  const nDel = (await canhNow()).congTrinh.length;
  const wD = writesOf('A');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Backspace');
  await sleep(300);
  check(writesOf('A') === wD && (await canhNow()).congTrinh.length === nDel, 'Delete/Backspace khi tiêu điểm ở thư viện: không xoá');
  check(!(await page.locator('#pc-card .pc-actions.is-confirm').isVisible()), '…và không mở hỏi xoá');
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Delete');
  await page.waitForSelector('#pc-card .pc-actions.is-confirm', { timeout: 3000 }).catch(() => {});
  check(await page.locator('#pc-card .pc-actions.is-confirm').isVisible(), 'Delete trên cảnh → thẻ hỏi "Xoá …?"');
  check(writesOf('A') === wD, 'chưa xoá trước khi xác nhận');
  await page.locator('#pc-card .pc-btn--danger').click();
  c = await waitServer(x => x.congTrinh.length === nDel - 1, 'xoá');
  check(!c.congTrinh.some(x => x.id === dup.id), 'xác nhận → máy chủ bớt một công trình (bản sao)');
  // máy chủ đã bớt trước khi trang nhận 204 và đóng thẻ: chờ (tối đa 5 s) thay vì kiểm ngay
  await page.locator('#pc-card').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  check(await page.locator('#pc-card').isHidden(), 'thẻ đóng sau khi xoá');

  // ================= nhập GLB qua thư viện + tệp rác =================
  console.log('== nhập GLB ==');
  await page.locator('#tab-tv').click();
  await page.locator('#library .lib-file').setInputFiles({ name: 'kho-moi.glb', mimeType: 'model/gltf-binary', buffer: khoBuf });
  await page.waitForFunction(() => document.querySelectorAll('#library .lib-card').length === 3, null, { timeout: 60_000 });
  check(true, 'nhập kho-moi.glb → thẻ thứ 3');
  await page.waitForSelector('#library .lib-row[data-state="xong"]', { timeout: 60_000 }).catch(() => {});
  allowHttp = /422/;
  await page.locator('#library .lib-file').setInputFiles({ name: 'rac.glb', mimeType: 'model/gltf-binary', buffer: Buffer.from('không phải glb') });
  await page.waitForSelector('#library .lib-row[data-state="loi"]', { timeout: 30_000 });
  check(/GLB/.test(await page.locator('#library .lib-row[data-state="loi"]').innerText()), 'tệp rác → dòng báo lỗi');
  await sleep(300);
  allowHttp = null;

  // ================= tab B cũ đặt tiếp → 409 =================
  console.log('== hai tab ==');
  await pageB.locator('#tab-tv').click();
  await pageB.waitForFunction(() => document.querySelectorAll('#library .lib-card').length === 2, null, { timeout: 10_000 });
  await lookAt(pageB, ax + 20, ay + 10, 260);
  await settle(pageB);
  await pageB.locator('#library .lib-card', { hasText: 'Cây thử' }).click();
  const ptB = await screenOfLL(pageB, ...proj.toLL(ax + 5, ay + 60));
  const nB0 = (await canhNow()).congTrinh.length;
  // mẫu thứ 4 nạp thẳng (không qua trang, chưa có ảnh): sau khi B nạp lại vì xung đột, vòng ảnh nền của B phải chạy tiếp và dựng nó
  const lamp = await saveModel({ store, buf: await toGlb(makeLamp()), ten: 'Đèn thử', loai: 'den' });
  const anhB0 = anhPuts.filter(a => a.page === 'B').length;
  allowHttp = /409/;
  if (ptB) await pageB.mouse.click(ptB.x, ptB.y);
  await pageB.waitForFunction(() => /Có người vừa sửa/.test(document.getElementById('toast')?.textContent || '') && !document.getElementById('toast').hidden, null, { timeout: 10_000 }).catch(() => {});
  check(/Có người vừa sửa/.test(await pageB.locator('#toast').textContent()), 'tab B: băng "Có người vừa sửa — đã tải lại dữ liệu"');
  await pageB.waitForFunction(n => window.saban.placements().length === n, nB0, { timeout: 10_000 }).catch(() => {});
  const bIds = await pageB.evaluate(() => window.saban.placements().map(c => c.id).sort());
  check(JSON.stringify(bIds) === JSON.stringify((await canhNow()).congTrinh.map(x => x.id).sort()) && bIds.includes(ct1.id), `tab B nạp lại có công trình của tab A (${bIds.length})`);
  check((await canhNow()).congTrinh.length === nB0, 'cú đặt bị xung đột của B không ghi (đã báo, không im lặng)');
  check(!(await pageB.evaluate(() => window.saban.layer.isPlacing())) && await pageB.locator('#placing').isHidden() && await pageB.locator('#library .lib-card.is-sel').count() === 0, 'tab B: thoát chế độ đặt, không kẹt');
  await pageB.waitForFunction(() => document.querySelectorAll('#library .lib-card').length === 4, null, { timeout: 10_000 }).catch(() => {});
  check(await pageB.locator('#library .lib-card').count() === 4, 'tab B: thư viện nạp lại có mẫu tab A vừa nhập + mẫu mới');
  {
    const c4 = await waitServer(x => !!x.thuVien.find(a => a.id === lamp.id)?.anh, 'B dựng ảnh cho mẫu mới', 30_000);
    const byB = anhPuts.filter(a => a.page === 'B').slice(anhB0);
    check(!!c4.thuVien.find(a => a.id === lamp.id)?.anh && byB.some(a => a.url.includes(`/${lamp.id}/anh`)), `tab B: vòng ảnh nền chạy tiếp sau khi nạp lại — PUT /anh cho ${lamp.id}`);
  }
  await sleep(300);
  allowHttp = null;
  // B thử lại → được
  await pageB.locator('#library .lib-card', { hasText: 'Cây thử' }).click();
  const ptB2 = await screenOfLL(pageB, ...proj.toLL(ax + 5, ay + 60));
  if (ptB2) await pageB.mouse.click(ptB2.x, ptB2.y);
  c = await waitServer(x => x.congTrinh.length === nB0 + 1, 'B đặt lại');
  const treeCt = c.congTrinh.find(x => x.moHinh === tree.id);
  check(!!treeCt, `tab B đặt lại thành công (cây, lo ${JSON.stringify(treeCt?.lo)})`);
  await pageB.keyboard.press('Escape');

  // A thấy dữ liệu mới khi tải lại trang
  console.log('== tải lại ==');
  const serverIds = (await canhNow()).congTrinh.map(x => x.id).sort();
  await page.reload();
  await page.waitForFunction(() => window.saban?.ready === true, null, { timeout: 60_000 });
  const aIds = await page.evaluate(() => window.saban.placements().map(c => c.id).sort());
  check(JSON.stringify(aIds) === JSON.stringify(serverIds), `tải lại trang: ${aIds.length} công trình như máy chủ`);
  await loaded(page);
  const objOk = await page.evaluate(id => !!window.saban.layer.objectOf(id), ct1.id);
  check(objOk, 'công trình dựng lại trên cảnh');
  check(await page.locator('#library .lib-card').count() === 4, 'thư viện còn 4 mẫu');
  // ngoài lô
  const outText = await page.locator('#outside-sum').textContent();
  check(/Ngoài lô \(\d+\)/.test(outText), `mục ${outText}`);
  // lô CN-02 có công trình, mật độ
  await page.locator('.lp-row[data-id="lo-0002"]').click();
  check(/Công trình \(1\)/.test(await page.locator('#lot-card').innerText()), 'thẻ lô CN-02: Công trình (1)');
  // bấm công trình trong thẻ lô → chọn
  await page.locator('#lot-card .lc-ct').first().click();
  check(await page.evaluate(() => window.saban.state.selectedCt) === ct1.id, 'bấm tên công trình trong thẻ lô → chọn');
  // Xem chi tiết → chitiet.html?du-an=&ct=
  const [popup] = await Promise.all([page.waitForEvent('popup', { timeout: 30_000 }).catch(() => null), page.locator('#pc-card .pc-btn--primary').click()]);
  check(!!popup, 'Xem chi tiết mở tab mới');
  if (popup) {
    // trình nghe 'popup' trong openPage đóng nó; chỉ kiểm URL
    const u = popup.url();
    check(/chitiet\.html\?du-an=mau&ct=/.test(u), `URL chi tiết ${u}`);
  }
  {
    const p2 = await pageA.context().newPage();
    await p2.goto(`${base}/chitiet.html?du-an=mau&ct=${ct1.id}`);
    check((await p2.locator('#ct').textContent()) === ct1.id && (await p2.locator('#du-an').textContent()) === 'mau', 'chitiet.html hiện du-an/ct');
    await p2.close();
  }

  // ================= đổi hệ số trong thư viện (thay file CÙNG byte) → công trình đã đặt đổi cỡ, không cần tải lại =================
  console.log('== đổi hệ số ==');
  {
    const sizeOf = id => page.evaluate(id => {
      const o = window.saban.layer.objectOf(id);
      o.updateWorldMatrix(true, true);
      let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      o.traverse(m => { if (!m.isMesh) return; m.geometry.computeBoundingBox(); const b = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld); mn = mn.map((v, i) => Math.min(v, b.min.getComponent(i))); mx = mx.map((v, i) => Math.max(v, b.max.getComponent(i))); });
      return { w: mx[0] - mn[0], h: mx[1] - mn[1], minY: mn[1] };
    }, id);
    const replaceVia = async heSo => {
      await page.locator('#tab-tv').click();
      await page.locator('#library .lib-item', { has: page.locator('.lib-name', { hasText: /^Nhà thử$/ }) }).locator('.lib-menu-btn').click();
      await page.locator('#library .lib-mi', { hasText: 'Thay file' }).click();
      await page.locator('#library .lib-form select').selectOption(String(heSo));
      await page.locator('#library .lib-form input[type=file]').setInputFiles({ name: 'nha-thu.glb', mimeType: 'model/gltf-binary', buffer: houseBuf });
      await page.waitForFunction(() => !document.querySelector('#library .lib-form'), null, { timeout: 30_000 });
      await waitServer(c => c.thuVien.find(a => a.id === house.id)?.heSo === heSo, `heSo ${heSo} trên máy chủ`);
      await page.waitForFunction(([id, h]) => window.saban.state.assets.get(id)?.heSo === h, [house.id, heSo], { timeout: 10_000 });
      await loaded(page);
      await settle(page);
    };
    const fileBefore = (await canhNow()).thuVien.find(a => a.id === house.id).file;
    const s0 = await sizeOf(ct1.id);
    await replaceVia(0.01);
    const s1 = await sizeOf(ct1.id);
    check((await canhNow()).thuVien.find(a => a.id === house.id).file === fileBefore, 'thay cùng byte: file (sha) không đổi');
    check(near(s1.w * 100, s0.w, 0.05) && near(s1.h * 100, s0.h, 0.05), `heSo 0,01 → công trình đã đặt nhỏ 100× ngay (cao ${s0.h.toFixed(2)} → ${s1.h.toFixed(4)} m, không tải lại)`);
    check(near(s1.minY, 0, 1e-3), `đáy vẫn chạm đất (y ${s1.minY.toFixed(5)})`);
    await replaceVia(1);
    const s2 = await sizeOf(ct1.id);
    check(near(s2.h, s0.h, 0.02) && near(s2.minY, 0, 0.01), `heSo về 1 → cỡ cũ (cao ${s2.h.toFixed(2)} m)`);
  }

  // ================= thẻ công trình nổi trên màn rộng: góc phải trên, trong khung, không đè thẻ lô =================
  console.log('== vị trí thẻ công trình ==');
  const rectOf = sel => page.locator(sel).evaluate(e => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, h: r.height, w: r.width, vw: innerWidth, vh: innerHeight }; });
  const overlap = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
  const checkCard = async (what, { lotShown }) => {
    await settle(page);
    const pc = await rectOf('#pc-card');
    const st = await rectOf('#stage');
    check(pc.t >= 0 && pc.l >= 0 && pc.r <= pc.vw + 0.5 && pc.b <= pc.vh + 0.5, `${what}: thẻ trong khung (${JSON.stringify(pc)})`);
    check(pc.h >= 200, `${what}: thẻ cao ${pc.h.toFixed(0)} px ≥ 200`);
    check(near(pc.r, st.r - 12, 2) && near(pc.t, st.t + 12, 2), `${what}: góc phải trên của cảnh (phải ${pc.r.toFixed(0)} vs ${(st.r - 12).toFixed(0)}, trên ${pc.t.toFixed(0)} vs ${(st.t + 12).toFixed(0)})`);
    if (lotShown) {
      check(await page.locator('#lot-card').isVisible(), `${what}: thẻ lô đang hiện`);
      const lc = await rectOf('#lot-card');
      check(!overlap(pc, lc), `${what}: không chồng thẻ lô (${JSON.stringify(lc)})`);
    }
    for (const name of ['Xem chi tiết', 'Nhân bản', 'Xoá']) {
      const b = page.locator('#pc-card .pc-actions button', { hasText: name }).first();
      await b.scrollIntoViewIfNeeded();
      const ok = await b.evaluate(el => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.height > 0 && r.bottom <= innerHeight && (top === el || el.contains(top)); });
      check(ok, `${what}: nút "${name}" bấm được (cuộn trong thẻ)`);
    }
    await page.locator('#pc-card').evaluate(e => { e.scrollTop = 0; });
  };
  // (a) công trình ngoài mọi lô → thẻ lô ẩn
  const outId = await page.evaluate(([aid, lon, lat]) => window.saban.place(aid, lon, lat), [house.id, 106.8072, 20.9742]);
  check(JSON.stringify((ctOf(await canhNow(), outId) || {}).lo) === '[]', 'đặt ngoài mọi lô → lo = []');
  check(await page.locator('#lot-card').isHidden(), 'ngoài lô: thẻ lô ẩn');
  check(/Ngoài lô \(1\)/.test(await page.locator('#outside-sum').textContent()), 'mục Ngoài lô (1)');
  await checkCard('1440×900 ngoài lô', { lotShown: false });
  // (b) công trình trong lô, thẻ lô hiện
  await page.evaluate(id => window.saban.layer.select(id), ct1.id);
  await checkCard('1440×900 trong lô', { lotShown: true });
  await page.setViewportSize({ width: 1024, height: 700 });
  await checkCard('1024×700 trong lô', { lotShown: true });
  await page.evaluate(id => window.saban.layer.select(id), outId);
  await checkCard('1024×700 ngoài lô', { lotShown: false });
  await page.screenshot({ path: path.join(OUT, 'saban-dat-1024.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(id => window.saban.layer.select(id), ct1.id);
  await settle(page);

  // ================= màn hẹp 600 px =================
  console.log('== 600 px ==');
  await page.setViewportSize({ width: 600, height: 860 });
  await settle(page);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  const visibleSheets = () => page.evaluate(() => ['lot-card', 'pc-card'].filter(id => { const e = document.getElementById(id); const r = e.getBoundingClientRect(); return !e.hidden && getComputedStyle(e).display !== 'none' && r.height > 0; }));
  check(await page.locator('#btn-panel').isVisible(), '600 px: nút mở bảng');
  await page.locator('#btn-panel').click();
  await page.waitForTimeout(300);
  await page.locator('#tab-lo').click();
  await page.locator('.lp-row[data-id="lo-0001"]').click();
  await page.waitForTimeout(400);
  check(JSON.stringify(await visibleSheets()) === '["lot-card"]', `chọn lô: chỉ thẻ lô (${JSON.stringify(await visibleSheets())})`);
  await page.evaluate(id => window.saban.layer.select(id), ct1.id);
  await page.waitForTimeout(200);
  check(JSON.stringify(await visibleSheets()) === '["pc-card"]', `chọn công trình: chỉ thẻ công trình (${JSON.stringify(await visibleSheets())})`);
  const sheet = await page.locator('#pc-card').evaluate(e => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth }; });
  check(sheet.l >= 0 && sheet.r <= sheet.vw && sheet.b <= sheet.vh + 0.5 && sheet.t > 0 && sheet.sw <= sheet.vw, `thẻ công trình là tấm đáy trong khung (${JSON.stringify(sheet)})`);
  check(near(sheet.l, 8, 1) && near(sheet.r, sheet.vw - 8, 1) && near(sheet.b, sheet.vh - 8, 1), 'tấm đáy trải đủ ngang (lề 8 px) và sát đáy');
  await lookAt(page, bx + 20, by + 5, 220, 0.7);
  await settle(page);
  await page.screenshot({ path: path.join(OUT, 'saban-dat-600.png') });
  await page.locator('#btn-panel').click();
  await page.waitForTimeout(300);
  await page.locator('.lp-row[data-id="lo-0001"]').click();
  await page.waitForTimeout(300);
  check(JSON.stringify(await visibleSheets()) === '["lot-card"]', 'chọn lô lại: thẻ công trình ẩn, thẻ lô hiện');
  await page.locator('#btn-panel').click();
  await page.waitForTimeout(300);
  await page.locator('#tab-tv').click();
  check(await page.locator('#tp-tv').isVisible(), '600 px: tab Thư viện dùng được');
  await page.locator('#library .lib-card', { hasText: 'Nhà thử' }).click();
  await page.waitForTimeout(300);
  const ind = await page.locator('#placing').evaluate(e => { const r = e.getBoundingClientRect(); return { vis: !e.hidden && r.width > 0, r: r.right, vw: innerWidth, top: document.elementFromPoint(r.left + 10, r.top + r.height / 2) === e || e.contains(document.elementFromPoint(r.left + 10, r.top + r.height / 2)) }; });
  check(ind.vis && ind.r <= ind.vw && ind.top && !(await page.locator('#panel').isVisible()), `600 px: chọn mẫu → ngăn kéo thu, thanh "Đặt mẫu" thấy được (${JSON.stringify(ind)})`);
  await page.screenshot({ path: path.join(OUT, 'saban-dat-600-dat.png') });
  await page.locator('#placing-x').click();
  check(!(await page.evaluate(() => window.saban.layer.isPlacing())), '✕ thoát chế độ đặt');
} catch (e) {
  fail('ngoại lệ: ' + (e.stack || e));
} finally {
  await browser.close();
  await new Promise(r => { server.closeAllConnections?.(); server.close(() => r()); });
  await fs.rm(dataRoot, { recursive: true, force: true });
}

// lỗi HTTP cố ý: một 409 (tab B) + một 422 (tệp rác)
console.log('lỗi HTTP cố ý trong console:', expectedHttp);
check(expectedHttp.filter(t => /409/.test(t)).length === 1 && expectedHttp.filter(t => /422/.test(t)).length === 1, `đúng 1 dòng 409 và 1 dòng 422 (${expectedHttp.length} dòng)`);
console.log('lệnh ghi công trình:', writes.map(w => `${w.page} ${w.method}`).join(', '));
if (errors.length) { console.error(`THẤT BẠI: ${errors.length} lỗi`); process.exit(1); }
console.log('ĐẠT');
