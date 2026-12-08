// Kiểm thử đầu-cuối công trình GLB của sa bàn Sông Khoai (Chromium headless, chặn mạng ngoài, phục vụ GLB từ dist/).
// npm run build && node test/songkhoai-glb-e2e.mjs
import { chromium } from 'playwright';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';

const OUT = 'test/out';
mkdirSync(OUT, { recursive: true });
const html = readFileSync('dist/index.html');
const LOTS = ['HT-06', 'HT-08', 'HT-01', 'HT-07', 'HT-02', 'CC-01', 'CX-14', 'CN-XL-09'];

async function open({ blockGlb = null } = {}) {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith('http://tinymap.test/models/songkhoai/')) {
      const f = decodeURIComponent(url.split('/').pop());
      if (blockGlb && f === blockGlb + '.glb') return route.fulfill({ status: 404, body: 'x' });
      if (existsSync('dist/models/songkhoai/' + f)) return route.fulfill({ body: readFileSync('dist/models/songkhoai/' + f), contentType: 'model/gltf-binary' });
      return route.fulfill({ status: 404, body: 'x' });
    }
    if (url.startsWith('http://tinymap.test/')) return route.fulfill({ body: html, contentType: 'text/html; charset=utf-8' });
    return route.abort('internetdisconnected');
  });
  await page.goto('http://tinymap.test/?noauto&test');
  await page.waitForTimeout(800);
  await page.click('#btnExampleSK');
  await page.waitForSelector('.saban', { timeout: 240000 });
  await page.waitForTimeout(2500);
  return { browser, page, errors };
}
const realErrors = errors => errors.filter(e => !/net::ERR_|Failed to load resource|Open-Meteo|Failed to fetch|404/i.test(e));
const glbLots = page => page.evaluate(() => { const r = window.tinymap.world.glbRoot; return r ? r.children.map(g => g.userData.lot) : []; });
const step = m => console.log('·', m);

step('8 lô dựng bằng GLB, lô khác không có');
{
  const { browser, page, errors } = await open();
  const lots = await glbLots(page);
  assert.deepEqual([...lots].sort(), [...LOTS].sort(), 'tập lô dựng bằng GLB');
  step('LOD chi tiết nhỏ: xa ẩn bớt mesh, gần hiện nhiều hơn, ngưỡng 0 hiện hết, xuất GLB không ẩn');
  const lod = await page.evaluate(() => {
    const w = window.tinymap.world, t = w.controls.target.clone(), d0 = w.camera.position.clone().sub(t);
    const at = (f, px) => { w.setGlbDetailPx(px); w.camera.position.copy(t).addScaledVector(d0, f); w.controls.update(); w._updateGlbLod(); return w.glbLod.filter(i => i.mesh.visible).length; };
    const out = { total: w.glbLod.length, far: at(1, 4), near: at(0.04, 4), off: at(1, 0) };
    w.setGlbDetailPx(4); w.camera.position.copy(t).addScaledVector(d0, 1); w.controls.update(); w._updateGlbLod();
    return out;
  });
  console.log('  LOD:', JSON.stringify(lod));
  assert.ok(lod.total > 8, 'mesh GLB tách theo cỡ');
  assert.ok(lod.far < lod.near, `xa (${lod.far}) phải ít mesh hơn gần (${lod.near})`);
  assert.equal(lod.off, lod.total, 'ngưỡng 0 hiện hết');
  const info = await page.evaluate(() => {
    const w = window.tinymap.world; let meshes = 0, tris = 0;
    w.glbRoot.traverse(o => { if (o.isMesh) { meshes++; tris += o.geometry.index.count / 3; } });
    return { meshes, tris, calls: (w.renderer.render(w.scene, w.camera), w.renderer.info.render.calls) };
  });
  console.log('  GLB:', JSON.stringify(info));
  await page.screenshot({ path: `${OUT}/songkhoai-glb-overview.png` });

  step('bản vẽ tay của lô có GLB không còn trong cảnh (không nhà code nào mang mã lô HT-06)');
  const hasCodeBuilding = await page.evaluate(() => window.tinymap.world.buildings.some(b => b.lot === 'HT-06'));
  assert.equal(hasCodeBuilding, false, 'HT-06 vẫn còn nhà dựng bằng code');

  step('bấm vào GLB mở đúng thẻ lô, có dòng Mô hình 3D');
  await page.evaluate(() => { // đưa camera tới sát GLB của HT-06
    const w = window.tinymap.world, g = w.glbRoot.children.find(c => c.userData.lot === 'HT-06');
    w.controls.target.copy(g.position); w.camera.position.set(g.position.x + 70, 90, g.position.z + 110); w.controls.update(); w.renderer.render(w.scene, w.camera);
  });
  await page.waitForTimeout(800);
  const click = await page.evaluate(() => {
    const w = window.tinymap.world, g = w.glbRoot.children.find(c => c.userData.lot === 'HT-06');
    const v = g.position.clone(); v.y = 6; v.project(w.camera);
    const r = w.renderer.domElement.getBoundingClientRect();
    return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height];
  });
  await page.mouse.click(click[0], click[1]);
  await page.waitForTimeout(500);
  const card = await page.textContent('.saban-card');
  assert.match(card, /HT-06/, 'thẻ lô HT-06');
  assert.match(card, /Mô hình 3Dsubstation_110kv_02\.glb, thu nhỏ \d+%/, 'dòng Mô hình 3D');
  await page.screenshot({ path: `${OUT}/songkhoai-glb-ht06.png` });

  assert.deepEqual(realErrors(errors), [], 'lỗi console: ' + realErrors(errors).join(' | '));
  await browser.close();
}

step('một file GLB bị chặn (404): lô đó về bản vẽ tay, các lô khác vẫn GLB, không lỗi');
{
  const { browser, page, errors } = await open({ blockGlb: 'substation_110kv_02' });
  const lots = await glbLots(page);
  assert.ok(!lots.includes('HT-06'), 'HT-06 không được có GLB');
  assert.equal(lots.length, 7, 'bảy lô còn lại vẫn có GLB');
  const hasCode = await page.evaluate(() => window.tinymap.world.buildings.some(b => b.lot === 'HT-06'));
  assert.equal(hasCode, true, 'HT-06 phải về bản vẽ tay');
  assert.deepEqual(realErrors(errors), [], 'lỗi console: ' + realErrors(errors).join(' | '));
  await browser.close();
}

console.log('songkhoai glb e2e OK');
