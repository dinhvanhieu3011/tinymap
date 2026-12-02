// Kiểm thử khói lớp công trình (src/saban/placement.js) trên WebGL thật (Chromium + SwiftShader).
//   node tests/e2e/placement-smoke.mjs   -> tests/out/placement-smoke.png (+ placement-smoke-*.png)
// Chép fixture saban vào thư mục tạm, nạp 2 GLB dựng sẵn qua saveModel (nhà 40×20 m có tháp ở góc Đông-Bắc; cây 2×6×2 m),
// đóng gói tests/e2e/harness/placement-harness.js bằng esbuild, phục vụ ở /placement-harness.html qua extraRoutes.
// Thoát mã ≠ 0 nếu có pageerror, console.error (trừ 404 mong đợi của mẫu hỏng) hoặc kiểm tra hỏng.
import { chromium } from 'playwright';
import * as esbuild from 'esbuild';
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

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OUT = path.join(ROOT, 'tests/out');
mkdirSync(OUT, { recursive: true });

const errors = [];
const fail = msg => { errors.push(msg); console.error('LỖI:', msg); };
const check = (ok, msg) => { if (ok) console.log('  ✓', msg); else fail(msg); };

// nhà: đế 40 (Đông) × 20 (Bắc) × 8 m, gốc = góc tây-nam (z ∈ [−20, 0]); tháp 4×20×4 ở góc Đông-Bắc; đáy đế ở y = −1
// (để kiểm độ nâng groundOffset: mô hình phải được nâng 1 m cho đáy chạm đất)
function makeHouse() {
  const doc = new Document();
  doc.setLogger(new Logger(Logger.Verbosity.SILENT));
  const buf = doc.createBuffer();
  const de = doc.createNode('De').setMesh(addBox(doc, buf, [40, 8, 20], 'de')).setTranslation([0, -1, -20]);
  const thap = doc.createNode('Thap').setMesh(addBox(doc, buf, [4, 20, 4], 'thap')).setTranslation([36, -1, -20]);
  doc.createScene('s').addChild(doc.createNode('Nha').addChild(de).addChild(thap));
  return doc;
}
function makeTree() {
  const doc = new Document();
  doc.setLogger(new Logger(Logger.Verbosity.SILENT));
  const buf = doc.createBuffer();
  doc.createScene('s').addChild(doc.createNode('Cay').setMesh(addBox(doc, buf, [2, 6, 2], 'cay')).setTranslation([-1, 0, -1]));
  return doc;
}

const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'placement-e2e-'));
await fs.cp(path.join(ROOT, 'tests/fixtures/saban'), dataRoot, { recursive: true });
const store = createStore(dataRoot);
const houseBuf = await toGlb(makeHouse());
const house = await saveModel({ store, buf: houseBuf, ten: 'Nhà thử', loai: 'cong-trinh' });
const tree = await saveModel({ store, buf: await toGlb(makeTree()), ten: 'Cây thử', loai: 'cay' });
console.log('mẫu:', house.id, JSON.stringify(house.bbox), '|', tree.id, JSON.stringify(tree.bbox));

const bundle = await esbuild.build({
  entryPoints: [path.join(ROOT, 'tests/e2e/harness/placement-harness.js')], absWorkingDir: ROOT,
  bundle: true, format: 'iife', write: false, target: ['es2020'], logLevel: 'warning',
});
const js = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Thử lớp công trình</title>
<style>html,body{margin:0;height:100%;overflow:hidden;font-family:sans-serif}#stage{position:absolute;inset:0}
.saban-labels{position:absolute;inset:0;pointer-events:none;overflow:hidden}.saban-label{position:absolute;left:0;top:0;font:11px monospace;background:#111c;color:#fff;padding:1px 4px;border-radius:4px}
#txt{position:absolute;left:8px;top:8px;z-index:9}</style></head>
<body><div id="stage"></div><input id="txt" placeholder="gõ thử"><script>${js}</script></body></html>`;
const harnessRoute = {
  method: 'GET', match: s => s.length === 1 && s[0] === 'placement-harness.html',
  handler: (req, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(html); },
};
const server = createServer({ dataRoot, distRoot: path.join(ROOT, 'dist'), extraRoutes: [harnessRoute], log: m => console.warn('[máy chủ]', m) });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let allow404 = false;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  page.on('pageerror', e => fail('pageerror: ' + (e.stack || e.message)));
  page.on('console', m => {
    if (m.type() === 'warning' && /\[placement\]/.test(m.text())) console.log('  (cảnh báo trang)', m.text());
    if (m.type() !== 'error') return;
    if (allow404 && /Failed to load resource.*404/.test(m.text())) return;
    fail('console.error: ' + m.text());
  });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.fulfill({ status: 200, body: '' }));
  await page.goto(`${base}/placement-harness.html?du-an=mau`);
  await page.waitForFunction(() => window.harness?.ready || window.harness?.error, null, { timeout: 60_000 });
  const herr = await page.evaluate(() => window.harness.error);
  if (herr) throw new Error('harness: ' + herr);

  const settle = () => page.evaluate(() => new Promise(r => { let k = 0; const f = () => (++k >= 4 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
  const loaded = () => page.waitForFunction(() => { const s = window.harness.layer.stats(); return s.loading === 0 && Object.values(s.instanced).every(g => g.state !== 'loading'); }, null, { timeout: 30_000 });
  const events = () => page.evaluate(() => window.harness.events.splice(0));
  // điểm cục bộ (x Đông, y Bắc, cao h) → toạ độ client
  const screenOf = (x, y, h = 0) => page.evaluate(([x, y, h]) => {
    const { stage } = window.harness;
    stage.camera.updateMatrixWorld();
    const cv = stage.renderer.domElement, r = cv.getBoundingClientRect();
    const v = stage.camera.position.clone().set(x, h, -y).project(stage.camera);
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height, z: v.z };
  }, [x, y, h]);
  const lookAt = (x, y, dist, tilt = 0.6) => page.evaluate(([x, y, dist, tilt]) => {
    const { stage } = window.harness;
    stage._fly?.done();
    stage.controls.target.set(x, 0, -y);
    stage.camera.position.set(x, dist * Math.cos(tilt), -y + dist * Math.sin(tilt)); // nhìn từ phía Nam, Bắc lên trên
    stage.camera.lookAt(x, 0, -y);
    stage.controls.update();
  }, [x, y, dist, tilt]);

  const { kx, ky, P0 } = await page.evaluate(() => {
    const p = window.harness.built.proj;
    return { kx: p.kx, ky: p.ky, P0: p.toXY(106.8093, 20.9742) };
  });

  // ===== 1. dựng một nhà, đáy chạm đất, đúng hướng =====
  console.log('== dựng ==');
  const ct1 = { id: 'ct-1', moHinh: house.id, ten: 'Nhà 1', trangThai: 'da-dat', lon: 106.8093, lat: 20.9742, z: 0, xoay: 0, tiLe: 1, lo: [], thuocTinh: {} };
  await page.evaluate(ct => window.harness.layer.setPlacements([ct]), ct1);
  await loaded();
  let geo = await page.evaluate(() => {
    const { layer } = window.harness;
    const o = layer.objectOf('ct-1');
    o.updateWorldMatrix(true, true);
    const box = (obj) => { const b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }; obj.traverse(m => { if (!m.isMesh) return; m.geometry.computeBoundingBox(); const g = m.geometry.boundingBox; for (const cx of [g.min.x, g.max.x]) for (const cy of [g.min.y, g.max.y]) for (const cz of [g.min.z, g.max.z]) { const v = g.min.clone().set(cx, cy, cz).applyMatrix4(m.matrixWorld); ['x', 'y', 'z'].forEach((k, i) => { b.min[i] = Math.min(b.min[i], v[k]); b.max[i] = Math.max(b.max[i], v[k]); }); } }); return b; };
    return {
      cong: layer.layers['cong-trinh'].children.length, stats: layer.stats(),
      all: box(o), thap: box(o.getObjectByName('Thap')), pos: o.position.toArray(),
    };
  });
  check(geo.cong === 1 && geo.stats.single === 1 && geo.stats.errors === 0, `một chỗ đặt trong lớp cong-trinh (${JSON.stringify(geo.stats)})`);
  const near = (a, b, eps) => Math.abs(a - b) < eps;
  check(near(geo.all.min[1], 0, 1e-3), `đáy mô hình chạm đất y = ${geo.all.min[1].toFixed(4)} (đế GLB ở −1 → nâng 1 m)`);
  // GLB qua tối ưu meshopt (lượng tử hoá đỉnh) ⇒ sai số cỡ mm: dung sai 1 cm
  check(near(geo.all.min[0], P0[0], 0.01) && near(-geo.all.max[2], P0[1], 0.01), `góc tây-nam đúng điểm đặt (x ${geo.all.min[0].toFixed(3)} vs ${P0[0].toFixed(3)}, Bắc ${(-geo.all.max[2]).toFixed(3)} vs ${P0[1].toFixed(3)})`);
  check(near(geo.all.max[0] - geo.all.min[0], 40, 0.01) && near(geo.all.max[2] - geo.all.min[2], 20, 0.01), `xoay 0: dài ${(geo.all.max[0] - geo.all.min[0]).toFixed(3)} m Đông, ${(geo.all.max[2] - geo.all.min[2]).toFixed(3)} m Bắc`);
  const thapC = [(geo.thap.min[0] + geo.thap.max[0]) / 2 - P0[0], -(geo.thap.min[2] + geo.thap.max[2]) / 2 - P0[1]];
  check(near(thapC[0], 38, 0.01) && near(thapC[1], 18, 0.01), `tháp ở góc Đông-Bắc (Đông ${thapC[0].toFixed(2)}, Bắc ${thapC[1].toFixed(2)}) — không bị lật`);

  // setPlacements cùng danh sách: không dựng lại
  const same = await page.evaluate(ct => { const { layer } = window.harness; const a = layer.objectOf('ct-1'); layer.setPlacements([{ ...ct }]); layer.setPlacements([{ ...ct, ten: 'đổi tên' }]); return a === layer.objectOf('ct-1'); }, ct1);
  check(same, 'setPlacements lặp lại cùng hình: giữ nguyên đối tượng');

  // ===== 1b. đổi heSo qua API thật (PUT /file cùng byte) → cùng `file`, bbox mới: dựng lại, nhỏ 100×, vẫn chạm đất =====
  console.log('== đổi heSo ==');
  {
    const sizeNow = () => page.evaluate(() => {
      const o = window.harness.layer.objectOf('ct-1');
      o.updateWorldMatrix(true, true);
      let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      o.traverse(m => { if (!m.isMesh) return; m.geometry.computeBoundingBox(); const b = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld); mn = mn.map((v, i) => Math.min(v, b.min.getComponent(i))); mx = mx.map((v, i) => Math.max(v, b.max.getComponent(i))); });
      return { w: mx[0] - mn[0], h: mx[1] - mn[1], d: mx[2] - mn[2], minY: mn[1], obj: o.uuid };
    });
    const before = await sizeNow();
    const lib = await (await fetch(`${base}/api/mo-hinh`)).json();
    const put = async heSo => {
      const r = await fetch(`${base}/api/mo-hinh/${house.id}/file?rev=${(await (await fetch(`${base}/api/mo-hinh`)).json()).rev}&heSo=${heSo}`, {
        method: 'PUT', headers: { 'Content-Type': 'model/gltf-binary' }, body: houseBuf,
      });
      return { status: r.status, body: await r.json() };
    };
    const r1 = await put(0.01);
    check(r1.status === 200 && r1.body.mh.file === lib.mh.find(a => a.id === house.id).file && r1.body.mh.heSo === 0.01, `PUT /file cùng byte, heSo 0,01 → cùng file (${r1.status})`);
    // làm mới nguồn asset (như onChanged của thư viện trong main.js) rồi setPlacements CÙNG danh sách
    await page.evaluate(([mh, ct]) => { window.harness.assets.set(mh.id, mh); window.harness.layer.setPlacements([ct]); }, [r1.body.mh, ct1]);
    await loaded();
    const after = await sizeNow();
    check(after.obj !== before.obj, 'heSo đổi (cùng file) → đối tượng dựng lại');
    check(near(after.w * 100, before.w, 0.05) && near(after.h * 100, before.h, 0.05) && near(after.d * 100, before.d, 0.05),
      `kích thước nhỏ 100× (${before.w.toFixed(2)}×${before.h.toFixed(2)}×${before.d.toFixed(2)} → ${after.w.toFixed(4)}×${after.h.toFixed(4)}×${after.d.toFixed(4)})`);
    check(near(after.minY, 0, 1e-4), `đáy vẫn chạm đất sau đổi heSo (y = ${after.minY.toFixed(5)})`);
    // trả về heSo 1 cho các bước sau
    const r2 = await put(1);
    await page.evaluate(([mh, ct]) => { window.harness.assets.set(mh.id, mh); window.harness.layer.setPlacements([ct]); }, [r2.body.mh, ct1]);
    await loaded();
    const back = await sizeNow();
    check(r2.status === 200 && near(back.w, before.w, 0.01) && near(back.minY, 0, 1e-3), `heSo về 1 → kích thước cũ (${back.w.toFixed(3)})`);
  }

  // xoay 90 (chiều kim đồng hồ từ Bắc): Bắc mẫu → Đông, Đông mẫu → Nam ⇒ tháp ở (Đông 18, Bắc −38)
  await page.evaluate(() => window.harness.layer.update('ct-1', { xoay: 90 }));
  geo = await page.evaluate(() => {
    const o = window.harness.layer.objectOf('ct-1');
    o.updateWorldMatrix(true, true);
    const t = o.getObjectByName('Thap'); t.geometry.computeBoundingBox();
    const c = t.geometry.boundingBox.getCenter(t.position.clone()).applyMatrix4(t.matrixWorld);
    return [c.x, c.z];
  });
  check(near(geo[0] - P0[0], 18, 0.01) && near(-geo[1] - P0[1], -38, 0.01), `update xoay 90: tháp ở Đông ${(geo[0] - P0[0]).toFixed(2)}, Bắc ${(-geo[1] - P0[1]).toFixed(2)} (mong 18, −38)`);
  check((await events()).length === 0, 'update() không phát sự kiện');
  await page.evaluate(() => window.harness.layer.update('ct-1', { xoay: 0 }));

  // ===== 2. chọn + pickAt + khung chọn =====
  console.log('== chọn ==');
  const cxy = [P0[0] + 20, P0[1] + 10];
  await lookAt(cxy[0], cxy[1], 140);
  await settle();
  const sc = await screenOf(cxy[0], cxy[1], 4);
  const picked = await page.evaluate(([x, y]) => window.harness.layer.pickAt(x, y), [sc.x, sc.y]);
  check(picked === 'ct-1', `pickAt tâm nhà → ${picked}`);
  const offPick = await page.evaluate(([x, y]) => window.harness.layer.pickAt(x, y), [(await screenOf(cxy[0] - 60, cxy[1])).x, sc.y]);
  check(offPick === null, 'pickAt đất trống → null');
  await page.evaluate(() => window.harness.layer.select('ct-1'));
  let ev = await events();
  check(ev.length === 1 && ev[0].kieu === 'chon' && ev[0].id === 'ct-1', `select phát chon: ${JSON.stringify(ev)}`);
  await settle();
  const selState = await page.evaluate(() => { const { layer } = window.harness; const h = layer.root.getObjectByName('Khung chọn'); return { helper: h.visible, gizmo: layer.gizmo.object === layer.objectOf('ct-1'), size: h.box.getSize(h.position.clone()).toArray() }; });
  check(selState.helper && selState.gizmo, `khung chọn hiện + tay nắm gắn (${JSON.stringify(selState)})`);
  check(near(selState.size[0], 40, 0.01) && near(selState.size[1], 20, 0.01), 'khung chọn ôm mô hình (40 × 20 cao)');
  await page.screenshot({ path: path.join(OUT, 'placement-smoke.png') });

  // khoá lớp → không chọn được; mở lại → chọn được
  await page.evaluate(() => window.harness.layer.setLocked({ 'cong-trinh': true }));
  const lockedPick = await page.evaluate(([x, y]) => window.harness.layer.pickAt(x, y), [sc.x, sc.y]);
  const lockedGizmo = await page.evaluate(() => window.harness.layer.gizmo.object == null);
  await page.evaluate(() => window.harness.layer.setLocked({ 'cong-trinh': false }));
  check(lockedPick === null && lockedGizmo, 'lớp khoá: pickAt null, gỡ tay nắm');
  check(await page.evaluate(([x, y]) => window.harness.layer.pickAt(x, y), [sc.x, sc.y]) === 'ct-1', 'mở khoá: pickAt lại trúng');

  // ===== 3. tay nắm: đặt biến đổi bằng mã + phát dragging-changed =====
  console.log('== tay nắm ==');
  ev = await page.evaluate(() => {
    const { layer } = window.harness;
    const o = layer.objectOf('ct-1');
    o.position.x += 10;
    o.rotation.y = -Math.PI / 2; // xoay la bàn 90
    layer.gizmo.dispatchEvent({ type: 'dragging-changed', value: true });
    const dis = window.harness.stage.controls.enabled;
    layer.gizmo.dispatchEvent({ type: 'dragging-changed', value: false });
    return { ev: window.harness.events.splice(0), dis, en: window.harness.stage.controls.enabled };
  });
  const s1 = ev.ev[0];
  check(ev.dis === false && ev.en === true, 'đang kéo tắt MapControls, thả bật lại');
  check(ev.ev.length === 1 && s1.kieu === 'sua' && s1.id === 'ct-1', `phát sua: ${JSON.stringify(ev.ev)}`);
  if (s1) {
    check(near((s1.lon - ct1.lon) * kx, 10, 1e-6) && near((s1.lat - ct1.lat) * ky, 0, 1e-6), `dời 10 m Đông: Δlon·kx = ${((s1.lon - ct1.lon) * kx).toFixed(6)} m, Δlat·ky = ${((s1.lat - ct1.lat) * ky).toExponential(2)} m`);
    check(near(s1.xoay, 90, 1e-9) && s1.z === 0 && s1.tiLe === 1, `xoay ${s1.xoay}, z ${s1.z}, tiLe ${s1.tiLe}`);
  }
  // xoay 225 qua quaternion (Euler y của three gập về [−90°, 90°] khi |góc| > 90 → phải đọc góc từ quaternion)
  ev = await page.evaluate(() => {
    const { layer } = window.harness;
    const o = layer.objectOf('ct-1');
    o.rotation.y = -225 * Math.PI / 180;
    o.position.y = 3; // nâng 3 m (Shift)
    layer.gizmo.dispatchEvent({ type: 'dragging-changed', value: false });
    return window.harness.events.splice(0);
  });
  check(ev.length === 1 && near(ev[0].xoay, 225, 1e-6) && near(ev[0].z, 3, 1e-9), `xoay 225 + nâng 3 m → xoay ${ev[0]?.xoay}, z ${ev[0]?.z}`);
  // về chỗ cũ
  await page.evaluate(ct => window.harness.layer.setPlacements([ct]), ct1);
  await settle();

  // kéo thật bằng chuột trên mũi tên X của tay nắm
  {
    await page.evaluate(() => window.harness.layer.setMode('translate'));
    await settle();
    const h = await page.evaluate(() => {
      const { layer, stage } = window.harness;
      const helper = layer.gizmo.getHelper();
      helper.updateMatrixWorld(true);
      // hình học tay nắm đã nướng sẵn phép dời (position = 0): lấy điểm (0,3; 0; 0) trong hệ của mũi tên X
      const pick = helper.children[0].picker.translate.children.find(c => c.name === 'X');
      const p = pick.localToWorld(pick.position.clone().set(0.3, 0, 0));
      const o = layer.objectOf('ct-1').position.clone();
      const cv = stage.renderer.domElement.getBoundingClientRect();
      const toS = v => { const q = v.clone().project(stage.camera); return [cv.left + ((q.x + 1) / 2) * cv.width, cv.top + ((1 - q.y) / 2) * cv.height]; };
      return { a: toS(p), o: toS(o) };
    });
    const dir = [h.a[0] - h.o[0], h.a[1] - h.o[1]], len = Math.hypot(...dir);
    await page.mouse.move(h.a[0], h.a[1]);
    await page.mouse.down();
    for (let k = 1; k <= 6; k++) await page.mouse.move(h.a[0] + (dir[0] / len) * 15 * k, h.a[1] + (dir[1] / len) * 15 * k);
    const midDrag = await page.evaluate(() => ({ dragging: window.harness.layer.gizmo.dragging, controls: window.harness.stage.controls.enabled }));
    await page.mouse.up();
    ev = await events();
    const s = ev.find(e => e.kieu === 'sua');
    check(midDrag.dragging && !midDrag.controls, `chuột kéo mũi tên X: gizmo.dragging, MapControls tắt (${JSON.stringify(midDrag)})`);
    check(!!s && (s.lon - ct1.lon) * kx > 5 && near((s.lat - ct1.lat) * ky, 0, 1e-6) && s.xoay === 0 && s.z === 0,
      `kéo X thật → sua dời ${s ? ((s.lon - ct1.lon) * kx).toFixed(2) : '?'} m Đông, Bắc ${s ? ((s.lat - ct1.lat) * ky).toExponential(1) : '?'}, xoay ${s?.xoay}`);
    check(await page.evaluate(() => window.harness.stage.controls.enabled), 'thả chuột: MapControls bật lại');
    await page.evaluate(ct => window.harness.layer.setPlacements([ct]), ct1);
  }

  // ===== 4. phím =====
  console.log('== phím ==');
  await page.evaluate(() => { window.addEventListener('keydown', e => { window.harness.lastPrevented = e.defaultPrevented; }); });
  await page.locator('#txt').click();
  await page.evaluate(() => window.harness.layer.select('ct-1'));
  await events();
  await page.evaluate(() => window.harness.layer.setMode('rotate'));
  await page.keyboard.press('g');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Control+d');
  check(await page.evaluate(() => window.harness.layer.getMode()) === 'rotate' && (await events()).length === 0, 'gõ trong <input>: G/Delete/Ctrl+D không làm gì');
  await page.locator('#txt').blur();
  await page.keyboard.press('g');
  check(await page.evaluate(() => window.harness.layer.getMode()) === 'translate', 'G (ngoài input) → dời');
  await page.keyboard.press('r');
  check(await page.evaluate(() => window.harness.layer.getMode()) === 'rotate', 'R → xoay');
  await page.keyboard.press('Delete');
  ev = await events();
  check(ev.length === 1 && ev[0].kieu === 'xoa' && ev[0].id === 'ct-1', `Delete → xoa: ${JSON.stringify(ev)}`);
  check(await page.evaluate(() => !!window.harness.layer.objectOf('ct-1')), 'xoa: lớp không tự xoá');
  await page.keyboard.press('Control+d');
  ev = await events();
  check(ev.length === 1 && ev[0].kieu === 'nhan-ban' && !('id' in ev[0].body) && near((ev[0].body.lon - ct1.lon) * kx, 10, 1e-6), `Ctrl+D → nhan-ban lệch 10 m Đông: ${JSON.stringify(ev[0]?.body)}`);
  check(await page.evaluate(() => window.harness.lastPrevented === true), 'Ctrl+D: preventDefault');
  await page.keyboard.press('Escape');
  ev = await events();
  check(ev.length === 1 && ev[0].kieu === 'chon' && ev[0].id === null && await page.evaluate(() => window.harness.layer.getSelected() === null), 'Esc bỏ chọn');

  // ===== 5. chế độ đặt =====
  console.log('== đặt ==');
  await page.evaluate(id => window.harness.layer.beginPlacing(window.harness.assets.get(id)), house.id);
  await page.waitForFunction(() => { const g = window.harness.stage.scene.getObjectByName('Bóng đặt'); return g && g.getObjectByName('Thap'); }, null, { timeout: 30_000 });
  const tgt = [P0[0] - 30, P0[1] + 40];
  const st = await screenOf(tgt[0], tgt[1]);
  await page.mouse.move(st.x - 30, st.y - 30);
  await page.mouse.move(st.x, st.y);
  const ghost = await page.evaluate(() => { const g = window.harness.stage.scene.getObjectByName('Bóng đặt'); let op = null; g.traverse(m => { if (m.isMesh) op = [m.material.transparent, m.material.opacity, m.material.depthWrite]; }); return { vis: g.visible, pos: [g.position.x, -g.position.z], op }; });
  check(ghost.vis && near(ghost.pos[0], tgt[0], 0.5) && near(ghost.pos[1], tgt[1], 0.5), `bóng đặt bám con trỏ (${ghost.pos.map(v => v.toFixed(2))} vs ${tgt.map(v => v.toFixed(2))})`);
  check(JSON.stringify(ghost.op) === '[true,0.45,false]', `bóng mờ trong suốt 0,45, không ghi độ sâu: ${JSON.stringify(ghost.op)}`);
  await page.screenshot({ path: path.join(OUT, 'placement-smoke-ghost.png') });
  await page.mouse.click(st.x, st.y);
  ev = await events();
  const d1 = ev[0];
  check(ev.length === 1 && d1.kieu === 'dat' && d1.moHinh === house.id && d1.xoay === 0, `bấm → dat: ${JSON.stringify(ev)}`);
  if (d1) {
    const [ex, ey] = await page.evaluate(([lon, lat]) => window.harness.built.proj.toXY(lon, lat), [d1.lon, d1.lat]);
    check(Math.hypot(ex - tgt[0], ey - tgt[1]) < 0.5, `điểm dat lệch ${Math.hypot(ex - tgt[0], ey - tgt[1]).toFixed(3)} m so với điểm đất bấm`);
  }
  check(await page.evaluate(() => window.harness.layer.isPlacing()), 'sau một lần bấm vẫn ở chế độ đặt');
  await page.mouse.click(st.x + 40, st.y);
  check((await events()).filter(e => e.kieu === 'dat').length === 1, 'bấm lần hai → thêm một dat');
  await page.mouse.click(st.x, st.y, { button: 'right' });
  await page.mouse.click(st.x, st.y, { button: 'middle' });
  await page.mouse.move(st.x, st.y); await page.mouse.down(); await page.mouse.move(st.x + 20, st.y + 10, { steps: 4 }); await page.mouse.up();
  check((await events()).length === 0, 'chuột phải/giữa/kéo không đặt');
  await page.mouse.move(st.x, st.y);
  await page.locator('#txt').hover();
  check(await page.evaluate(() => !window.harness.stage.scene.getObjectByName('Bóng đặt').visible), 'con trỏ rời canvas (lên ô nhập) → ẩn bóng');
  await page.mouse.move(st.x, st.y);
  await page.keyboard.press('Escape');
  ev = await events();
  check(ev.length === 1 && ev[0].kieu === 'huy-dat' && !(await page.evaluate(() => window.harness.layer.isPlacing())) && !(await page.evaluate(() => window.harness.stage.scene.getObjectByName('Bóng đặt'))), `Esc → huy-dat, thoát chế độ đặt: ${JSON.stringify(ev)}`);

  // ===== 6. instancing 25 cây =====
  console.log('== instanced ==');
  const trees = await page.evaluate(([tid, P0]) => {
    const { proj } = window.harness.built, out = [];
    for (let i = 0; i < 25; i++) {
      const [lon, lat] = proj.toLL(P0[0] - 10 + (i % 5) * 8, P0[1] - 20 - Math.floor(i / 5) * 8);
      out.push({ id: `cay-${i}`, moHinh: tid, ten: 'Cây', trangThai: 'da-dat', lon, lat, z: 0, xoay: 0, tiLe: 1, lo: [], thuocTinh: {} });
    }
    return out;
  }, [tree.id, P0]);
  const all = [ct1, ...trees];
  await page.evaluate(list => window.harness.layer.setPlacements(list), all);
  await loaded();
  const countInst = () => page.evaluate(() => { let n = 0, c = []; window.harness.layer.root.traverse(o => { if (o.isInstancedMesh) { n++; c.push(o.count); } }); return { n, c, single: window.harness.layer.stats().single }; });
  let inst = await countInst();
  check(inst.n >= 1 && inst.c.every(c => c === 25) && inst.single === 1, `25 cây → InstancedMesh (${JSON.stringify(inst)})`);
  // bấm vào một cây → pickAt trả id của bản
  await lookAt(P0[0] + 6, P0[1] - 36, 120);
  await settle();
  const t7 = trees[7], t7xy = await page.evaluate(([lon, lat]) => window.harness.built.proj.toXY(lon, lat), [t7.lon, t7.lat]);
  const t7s = await screenOf(t7xy[0], t7xy[1], 5.5);
  check(await page.evaluate(([x, y]) => window.harness.layer.pickAt(x, y), [t7s.x, t7s.y]) === 'cay-7', 'pickAt trên bản instanced → cay-7');
  await page.evaluate(() => window.harness.layer.select('cay-7'));
  await loaded();
  inst = await countInst();
  check(inst.c.every(c => c === 24) && inst.single === 2 && await page.evaluate(() => window.harness.layer.gizmo.object === window.harness.layer.objectOf('cay-7')), `chọn cây → tách riêng (${JSON.stringify(inst)})`);
  await page.screenshot({ path: path.join(OUT, 'placement-smoke-cay.png') });
  await page.evaluate(() => window.harness.layer.select(null));
  inst = await countInst();
  check(inst.c.every(c => c === 25) && inst.single === 1, `bỏ chọn → trả về nhóm (${JSON.stringify(inst)})`);
  await page.evaluate(list => window.harness.layer.setPlacements(list), all.slice(0, 20)); // 19 cây
  inst = await countInst();
  check(inst.n === 0 && inst.single === 20, `19 cây → bản sao đơn (${JSON.stringify(inst)})`);
  await page.evaluate(list => window.harness.layer.setPlacements(list.map((c, i) => (i === 0 ? { ...c, trangThai: 'cho-dat' } : c))), all.slice(0, 20));
  check(await page.evaluate(() => !window.harness.layer.objectOf('ct-1')), 'cho-dat: không hiển thị');

  // ===== 6b. công trình instanced (ngưỡng của trang: mọi lớp từ 6 chỗ cùng mẫu) =====
  console.log('== công trình instanced ==');
  {
    await page.evaluate(() => window.harness.recreate({ page: true }));
    const houses = await page.evaluate(([hid, P0]) => {
      const { proj } = window.harness.built, out = [];
      for (let i = 0; i < 6; i++) {
        const [lon, lat] = proj.toLL(P0[0] - 120 + (i % 3) * 60, P0[1] + 60 + Math.floor(i / 3) * 40);
        out.push({ id: `nha-${i}`, moHinh: hid, ten: `Nhà ${i}`, trangThai: 'da-dat', lon, lat, z: 0, xoay: 0, tiLe: 1, lo: [], thuocTinh: {} });
      }
      return out;
    }, [house.id, P0]);
    await page.evaluate(list => window.harness.layer.setPlacements(list), houses);
    await loaded();
    inst = await countInst();
    const g = await page.evaluate(() => {
      const meshes = [];
      window.harness.layer.layers['cong-trinh'].traverse(o => { if (o.isInstancedMesh) meshes.push({ count: o.count, culled: o.frustumCulled, r: o.boundingSphere?.radius ?? 0 }); });
      return meshes;
    });
    check(inst.single === 0 && g.length === 2 && g.every(m => m.count === 6 && m.culled && m.r > 60), `6 nhà cùng mẫu → 2 InstancedMesh (đế + tháp), mỗi cái 6 bản, khối cầu bao phủ cả nhóm (${JSON.stringify(g)})`);
    // pickAt trên bản instanced → đúng id
    const h4 = houses[4], h4xy = await page.evaluate(([lon, lat]) => window.harness.built.proj.toXY(lon, lat), [h4.lon, h4.lat]);
    await lookAt(h4xy[0] + 20, h4xy[1] + 10, 160);
    await settle();
    const s4 = await screenOf(h4xy[0] + 20, h4xy[1] + 10, 6);
    check(await page.evaluate(([x, y]) => window.harness.layer.pickAt(x, y), [s4.x, s4.y]) === 'nha-4', 'pickAt trên nhà instanced → nha-4');
    await page.evaluate(() => window.harness.layer.select('nha-4'));
    await loaded();
    await events();
    inst = await countInst();
    check(inst.c.every(c => c === 5) && inst.single === 1 && await page.evaluate(() => window.harness.layer.gizmo.object === window.harness.layer.objectOf('nha-4')), `chọn nhà → tách riêng, tay nắm gắn (${JSON.stringify(inst)})`);
    await page.screenshot({ path: path.join(OUT, 'placement-smoke-nha-inst.png') });
    await page.locator('#txt').blur();
    await page.keyboard.press('Delete');
    ev = await events();
    check(ev.length === 1 && ev[0].kieu === 'xoa' && ev[0].id === 'nha-4', `Delete trên nhà (từ nhóm) → xoa: ${JSON.stringify(ev)}`);
    await page.keyboard.press('Control+d');
    ev = await events();
    check(ev.length === 1 && ev[0].kieu === 'nhan-ban' && ev[0].body.moHinh === house.id, `Ctrl+D → nhan-ban: ${JSON.stringify(ev[0]?.body)}`);
    // chủ xoá thật (setPlacements không còn nha-4) → nhóm còn 5 = dưới ngưỡng → về chỗ đặt đơn, bỏ chọn
    await page.evaluate(list => window.harness.layer.setPlacements(list), houses.filter(h => h.id !== 'nha-4'));
    await loaded();
    inst = await countInst();
    ev = await events();
    check(inst.n === 0 && inst.single === 5 && ev.some(e => e.kieu === 'chon' && e.id === null), `xoá còn 5 nhà → dưới ngưỡng 6, vẽ đơn, bỏ chọn (${JSON.stringify(inst)})`);
    await page.evaluate(() => window.harness.recreate());
    await page.evaluate(list => window.harness.layer.setPlacements(list), all.slice(0, 20));
    await loaded();
    await events();
  }

  // ===== 7. mẫu hỏng: hộp lỗi, không chặn chỗ khác =====
  console.log('== mẫu hỏng ==');
  allow404 = true;
  await page.evaluate(() => window.harness.assets.set('mh-hong', { id: 'mh-hong', ten: 'Hỏng', loai: 'cong-trinh', file: '0'.repeat(64) + '.glb', heSo: 1, bbox: { x: 10, y: 10, z: 10, min: [0, 0, -10], max: [10, 10, 0] } }));
  await page.evaluate(([list, P0]) => {
    const { proj } = window.harness.built;
    const [lon, lat] = proj.toLL(P0[0] + 60, P0[1]);
    window.harness.layer.setPlacements([...list, { id: 'ct-hong', moHinh: 'mh-hong', trangThai: 'da-dat', lon, lat, z: 0, xoay: 0, tiLe: 1 }, { id: 'ct-mat', moHinh: 'khong-co', trangThai: 'da-dat', lon, lat: lat + 0.0003, z: 0, xoay: 0, tiLe: 1 }]);
  }, [all.slice(0, 20), P0]);
  await loaded();
  const st7 = await page.evaluate(() => ({ s: window.harness.layer.stats(), wire: window.harness.layer.objectOf('ct-hong').getObjectByName('Lỗi tải mô hình')?.material.wireframe }));
  check(st7.s.errors === 2 && st7.wire === true && st7.s.single === 22, `mẫu hỏng/thiếu → hộp lưới đỏ, chỗ khác vẫn dựng (${JSON.stringify(st7)})`);
  allow404 = false;

  // ===== 8. camera trực giao =====
  await page.evaluate(() => { window.harness.layer.setPlacements([]); });
  await page.evaluate(ct => { window.harness.layer.setPlacements([ct]); window.harness.layer.select('ct-1'); window.harness.stage.setStyle('isometric'); }, ct1);
  await loaded();
  await settle();
  check(await page.evaluate(() => window.harness.layer.gizmo.camera === window.harness.stage.camera && window.harness.stage.camera.isOrthographicCamera), 'đổi sang isometric: tay nắm theo camera trực giao');
  await page.screenshot({ path: path.join(OUT, 'placement-smoke-iso.png') });
  await page.evaluate(() => window.harness.stage.setStyle('default'));
  await events();

  // ===== 9. dispose =====
  console.log('== dispose ==');
  const disp = await page.evaluate(() => {
    const { layer, stage } = window.harness;
    layer.dispose();
    return { root: !!stage.model.getObjectByName('Công trình'), helper: stage.scene.children.includes(layer.gizmo.getHelper()), tick: Object.hasOwn(stage, 'tick') };
  });
  await page.keyboard.press('Delete');
  await page.keyboard.press('Escape');
  check(!disp.root && !disp.helper && !disp.tick && (await events()).length === 0, `dispose: gỡ nhóm, tay nắm, móc tick, trình nghe phím (${JSON.stringify(disp)})`);
  await settle();
  await page.close();
} finally {
  await browser.close();
  await new Promise(r => { server.closeAllConnections?.(); server.close(() => r()); });
  await fs.rm(dataRoot, { recursive: true, force: true });
}

if (errors.length) { console.error(`THẤT BẠI: ${errors.length} lỗi`); process.exit(1); }
console.log('ĐẠT');
