// Kiểm thử khói trang OSM (index): build, mở dist/index.html, chờ ví dụ Sông Khoai dựng xong, chụp ảnh, thử tương tác.
//   node tests/e2e/osm-smoke.mjs <nhãn>   -> tests/out/osm-<nhãn>.png (khung 3D) + osm-<nhãn>-canvas.png (chỉ canvas WebGL)
// Mạng ngoài được chặn và trả dữ liệu cố định (ô ảnh nền = 1 điểm ảnh trong suốt, thời tiết rỗng) để hai lần chạy so được với nhau.
// Có osm-truoc-canvas.png và nhãn khác "truoc" thì in tỉ lệ điểm ảnh khác nhau.
// Thoát mã ≠ 0 nếu có pageerror, lỗi console, hoặc tương tác hỏng.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const label = process.argv[2] || 'chay';
const OUT = ROOT + 'tests/out/';
mkdirSync(OUT, { recursive: true });

execFileSync(process.execPath, ['build.mjs'], { cwd: ROOT, stdio: 'inherit' });

const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==', 'base64');
const WEATHER = JSON.stringify({ timezone: 'Asia/Bangkok', utc_offset_seconds: 25200, hourly: { time: [], temperature_2m: [], weather_code: [], relative_humidity_2m: [], wind_speed_10m: [], cloud_cover: [] } });
const CORS = { 'access-control-allow-origin': '*' };

const errors = [];
const fail = msg => { errors.push(msg); console.error('LỖI:', msg); };

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
  page.on('pageerror', e => fail('pageerror: ' + (e.stack || e.message)));
  page.on('console', m => { if (m.type() === 'error') fail('console.error: ' + m.text()); });
  await page.route(/^https?:/, route => {
    const url = route.request().url();
    if (/open-meteo\.com/.test(url)) return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: WEATHER });
    if (/fonts\.googleapis\.com/.test(url)) return route.fulfill({ status: 200, contentType: 'text/css', headers: CORS, body: '' });
    if (route.request().resourceType() === 'image' || /arcgisonline|cartocdn|tile/.test(url)) return route.fulfill({ status: 200, contentType: 'image/png', headers: CORS, body: PNG1 });
    console.warn('chặn yêu cầu mạng lạ:', url);
    return route.fulfill({ status: 200, headers: CORS, body: '' });
  });

  await page.goto(pathToFileURL(ROOT + 'dist/index.html').href);
  await page.waitForFunction(() => window.tinymap?.world?.chunks?.length > 0, null, { timeout: 120_000 });
  await page.waitForFunction(() => window.tinymap.state.model && !window.tinymap.state.building, null, { timeout: 120_000 });

  // khung hình cố định: dựng hết ô, góc nhìn mặc định, giờ cố định, dừng vòng lặp, xe ẩn, uTime = 0
  const info = await page.evaluate(async () => {
    const { world, state } = window.tinymap;
    world.buildAllChunks();
    world.setStyle('default');
    world.setWeather({ kind: 'clear', cloud: 0 });
    world.resetView();
    const c = state.center;
    const t = world.setTime({ utcMs: Date.UTC(2026, 5, 21, 3, 0), lat: c.lat, lon: c.lon, hour: 10 });
    for (let i = 0; i < 3; i++) await new Promise(r => requestAnimationFrame(r));
    world.renderer.setAnimationLoop(null);
    if (world.traffic) world.traffic.group.visible = false;
    world.scene.traverse(o => { for (const m of [].concat(o.material || [])) { const u = world.renderer.properties.get(m).uniforms; if (u?.uTime) u.uTime.value = 0; } });
    world.controls.update();
    world.renderer.render(world.scene, world.camera);
    world._updateLabels();
    document.getElementById('toast').hidden = true;
    return { chunks: world.chunks.length, built: world.chunks.filter(k => k.built).length, buildings: world.buildings.length, meshes: world.buildingMeshes.length, radius: world.radius, sun: t };
  });
  console.log('mô hình:', JSON.stringify(info));
  await page.locator('#pane3d').screenshot({ path: OUT + `osm-${label}.png` });
  const b64 = await page.evaluate(async () => {
    const blob = await window.tinymap.world.exportPNG();
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(s);
  });
  writeFileSync(OUT + `osm-${label}-canvas.png`, Buffer.from(b64, 'base64'));
  console.log(`ảnh: tests/out/osm-${label}.png, tests/out/osm-${label}-canvas.png`);

  // so với ảnh "truoc"
  const ref = OUT + 'osm-truoc-canvas.png';
  if (label !== 'truoc' && existsSync(ref)) {
    const d = await page.evaluate(async ([a, b]) => {
      const load = async s => { const im = new Image(); im.src = 'data:image/png;base64,' + s; await im.decode(); const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height; const g = cv.getContext('2d'); g.drawImage(im, 0, 0); return g.getImageData(0, 0, im.width, im.height); };
      const A = await load(a), B = await load(b);
      if (A.width !== B.width || A.height !== B.height) return { sizeMismatch: [A.width, A.height, B.width, B.height] };
      let diff = 0, max = 0;
      for (let i = 0; i < A.data.length; i += 4) {
        const m = Math.max(Math.abs(A.data[i] - B.data[i]), Math.abs(A.data[i + 1] - B.data[i + 1]), Math.abs(A.data[i + 2] - B.data[i + 2]));
        if (m > 8) diff++; max = Math.max(max, m);
      }
      return { pixels: A.width * A.height, diff, pct: (100 * diff) / (A.width * A.height), max };
    }, [readFileSync(ref).toString('base64'), b64]);
    console.log('so với osm-truoc-canvas.png:', JSON.stringify(d));
  }

  // tương tác: chạy lại vòng lặp, bấm một nhà, mưa, isometric, chế độ ngầm
  await page.evaluate(() => { const w = window.tinymap.world; if (w.traffic) w.traffic.group.visible = true; w.renderer.setAnimationLoop(() => w.frame()); });
  const pt = await page.evaluate(() => {
    const { world } = window.tinymap;
    const cv = world.renderer.domElement, r = cv.getBoundingClientRect();
    const v = new world.camera.position.constructor();
    const list = world.buildings.slice().sort((a, b) => Math.hypot(...a.c) - Math.hypot(...b.c));
    for (const b of list) {
      v.set(b.c[0], b.height, -b.c[1]).project(world.camera);
      const x = r.left + ((v.x + 1) / 2) * r.width, y = r.top + ((1 - v.y) / 2) * r.height;
      if (v.z < 1 && document.elementFromPoint(x, y) === cv) return { x, y };
    }
    return null;
  });
  if (!pt) fail('không tìm được nhà nào để bấm');
  else {
    await page.mouse.click(pt.x, pt.y);
    const tip = await page.evaluate(() => { const t = document.getElementById('tip'); return { hidden: t.hidden, text: t.textContent }; });
    if (tip.hidden || !tip.text) fail('bấm nhà không hiện tooltip');
    else console.log('tooltip:', tip.text.slice(0, 120));
  }
  const frames = n => page.evaluate(n => new Promise(r => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
  const steps = [
    ['mưa', () => window.tinymap.world.setWeather({ kind: 'rain', cloud: 80 })],
    ['isometric', () => window.tinymap.world.setStyle('isometric')],
    ['mặc định', () => window.tinymap.world.setStyle('default')],
    ['ngầm bật', () => window.tinymap.world.setUnderground(true)],
    ['ngầm tắt', () => window.tinymap.world.setUnderground(false)],
    ['trời quang', () => window.tinymap.world.setWeather({ kind: 'clear', cloud: 0 })],
  ];
  // nhãn địa điểm bám theo camera (Sông Khoai không có POI: gắn tạm một nhãn ở gốc toạ độ)
  const lab = await page.evaluate(async () => {
    const { world } = window.tinymap;
    const el = document.createElement('div'); el.className = 'poi'; el.textContent = 'thử'; world.labelsEl.appendChild(el);
    const pos = world.camera.position.clone().set(0, 12, 0);
    world.labels.push({ el, pos });
    world.rotate(30);
    for (let i = 0; i < 3; i++) await new Promise(r => requestAnimationFrame(r));
    const v = pos.clone().project(world.camera);
    const want = [((v.x + 1) / 2) * world.host.clientWidth, ((1 - v.y) / 2) * world.host.clientHeight];
    const got = (/translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(el.style.transform) || []).slice(1).map(Number);
    world.labels.pop(); el.remove(); world.rotate(-30);
    return { ok: got.length === 2 && Math.hypot(got[0] - want[0], got[1] - want[1]) < 0.5, got, want };
  });
  if (!lab.ok) fail('nhãn không bám camera: ' + JSON.stringify(lab)); else console.log('nhãn:', lab.got);
  for (const [name, fn] of steps) {
    await page.evaluate(fn);
    await frames(5);
    const st = await page.evaluate(() => { const w = window.tinymap.world; return { rain: w.rain.visible, ortho: w.camera === w.ortho, under: !!w.undergroundOn, chunkRoot: w.chunkRoot?.visible }; });
    console.log(`  ${name}:`, JSON.stringify(st));
  }
} finally {
  await browser.close();
}

if (errors.length) { console.error(`THẤT BẠI: ${errors.length} lỗi`); process.exit(1); }
console.log('ĐẠT');
