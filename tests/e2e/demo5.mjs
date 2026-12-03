// Đợt 5 — như demo4 (nền ảnh vệ tinh thật, mái theo màu ảnh) sau khi SỬA LỆCH công trình khoanh + lấy lại màu mái + chặn cây ngoài
// khu; thêm: demo5-lech.png (vành đáy nhà khảo sát vẽ đỏ trên ảnh, nhìn thẳng), kiểm không cây nào ngoài ranh (+5 m).
// Gốc: Đợt 4 — nền ẢNH VỆ TINH THẬT (mặc định), mái theo màu ảnh, mẫu khớp lô có sân xám vừa / cỏ — trên DỮ LIỆU THẬT (bản chép data/;
// không có data/ → bỏ qua, thoát 0). Cần Internet (ảnh Esri); mạng bị chặn → nói rõ, phần Vệ tinh bỏ qua (thoát ≠ 0 nếu
// SABAN_E2E_CAN_MANG=1).
//   node tests/e2e/demo4.mjs [--may-chu http://127.0.0.1:8080 --tien-to demo4-that-]   (chỉ chụp, không tự điền, không ghi gì)
// Mặc định: chép data/ → thư mục tạm, máy chủ riêng (cổng 0), tự điền (--don-thu-vien), mở /saban.html?du-an=songkhoai:
//   - không ?nen (mặc định = Vệ tinh): demo4-tong.png, demo4-xl11.png (CN-XL-11 gần), demo4-glb.png (lô mẫu khớp lô),
//     demo4-canh-bac.png (mép bắc/đông vùng dựng — không sọc trắng), demo4-mai-xanh.png (cụm bồn xanh CN-XL-06, mái từ ảnh);
//   - ?nen=so-do (chặn mạng ngoài): demo4-so-do.png.
// Kiểm tự động (đọc điểm ảnh canvas):
//   - Vệ tinh là mặc định; ô ảnh z18 đã tải quanh điểm nhìn gần; số yêu cầu ô ở toàn cảnh < 250;
//   - nhà khảo sát mái xanh (Cụm bồn xanh): điểm ảnh giữa mái có B trội (xanh dương);
//   - mái nhà khảo sát vs nền ngay cạnh: chênh độ chói ≥ 40 hoặc chênh sắc độ ≥ 40°;
//   - mái trắng mẫu khớp lô vs sân của nó: chênh ≥ 40;
//   - mép bắc/đông: không vùng trắng (≥ 245) liền khối ngoài nhà;
//   - nền Vệ tinh: không mesh 'Nền'/'Mảng xanh' hiện; Sơ đồ: có.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../server/index.mjs';
import { runAutoFill, readKhaoSat } from '../../scripts/saban/auto-fill.mjs';
import { contrastOf, isBlueish, luma } from '../../scripts/saban/mau-mai-lib.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OUT = path.join(ROOT, 'tests/out');
const REAL = path.join(ROOT, 'data');
mkdirSync(OUT, { recursive: true });
const argv = process.argv.slice(2);
const arg = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const REMOTE = arg('--may-chu');
const PREFIX = arg('--tien-to') || 'demo5-';
const DIST = path.join(ROOT, arg('--dist') || 'dist');

if (!REMOTE && (!existsSync(path.join(REAL, 'du-an/songkhoai')) || !existsSync(path.join(REAL, 'mo-hinh/thu-vien.json')))) {
  console.log('== demo5: bỏ qua (không có data/du-an/songkhoai hoặc data/mo-hinh — dữ liệu của chủ dự án, không có trong git) ==');
  process.exit(0);
}
if (!REMOTE && !argv.includes('--khong-build')) execFileSync(process.execPath, ['build.mjs', '--out', DIST], { cwd: ROOT, stdio: 'inherit' });

const errors = [], notes = [];
const fail = msg => { errors.push(msg); console.error('LỖI:', msg); };
const check = (ok, msg) => { if (ok) console.log('  ✓', msg); else fail(msg); };
const report = { prefix: PREFIX };

let dataRoot = null, server = null, base = REMOTE;
if (!REMOTE) {
  dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-demo5-'));
  await fs.cp(REAL, dataRoot, { recursive: true });
  server = createServer({ dataRoot, distRoot: DIST, log: m => console.warn('[máy chủ]', m) });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
}

// mạng ra ngoài có không (Esri)?
let online = false;
try {
  const r = await fetch('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/18/115445/208845', { signal: AbortSignal.timeout(15000) });
  online = r.ok && /image/.test(r.headers.get('content-type') || '');
} catch { online = false; }
report.online = online;
console.log(online ? '== có mạng: kiểm nền Vệ tinh ==' : '== KHÔNG tải được ảnh Esri (mạng bị chặn?) — phần Vệ tinh bỏ qua ==');

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  if (!REMOTE) {
    console.log('== tự điền (mẫu khớp lô, sân mới) ==');
    const fill = await runAutoFill({ base, duAn: 'songkhoai', donThuVien: true, khaoSat: await readKhaoSat(path.join(ROOT, 'src/assets/songkhoai.json')), log: () => {} });
    report.fill = { fitted: fill.fitted.length, skipped: fill.skipped.length, ms: fill.ms };
    check(fill.fitted.length >= 80, `${fill.fitted.length} GLB khớp lô`);
  }

  const openPage = async (q, { offline }) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 });
    page.on('pageerror', e => fail(`pageerror (${q}): ${e.stack || e.message}`));
    page.on('console', m => {
      if (m.type() !== 'error') return;
      if (/Failed to load resource/.test(m.text()) && !/127\.0\.0\.1/.test(m.text())) return; // ô ảnh lỗi lẻ tẻ / bị chặn
      fail(`console.error (${q}): ${m.text()}`);
    });
    if (offline) await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    else await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    await page.goto(`${base}/saban.html?du-an=songkhoai${q}`);
    await page.waitForFunction(() => window.saban?.ready === true, null, { timeout: 180_000 });
    await page.waitForFunction(() => { const st = window.saban.layer.stats(); return st.loading === 0 && Object.values(st.instanced).every(g => g.state !== 'loading'); }, null, { timeout: 400_000 });
    return page;
  };
  const settle = page => page.evaluate(() => new Promise(r => { window.saban.stage.buildAllChunks(); let k = 0; const f = () => (++k >= 4 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
  const tilesIdle = page => page.waitForFunction(() => { const s = window.saban.imagery?.stats; return !s || (s.queued === 0 && s.inflight === 0); }, null, { timeout: 180_000 }).catch(() => notes.push('ô ảnh chưa tải xong sau 180 s'));
  const ready = async page => { await settle(page); await page.waitForTimeout(600); await tilesIdle(page); await settle(page); };
  const shot = (page, name) => page.screenshot({ path: path.join(OUT, PREFIX + name), timeout: 180_000 });
  const view = (page, x, y, d, tilt, az) => page.evaluate(([x, y, d, tilt, az]) => {
    const st = window.saban.stage; st._fly?.done();
    st.controls.target.set(x, 0, -y);
    st.camera.position.set(x + d * Math.sin(tilt) * Math.sin(az), d * Math.cos(tilt), -y + d * Math.sin(tilt) * Math.cos(az));
    st.camera.lookAt(x, 0, -y); st.controls.update();
  }, [x, y, d, tilt, az]);
  const lotView = (page, ma) => page.evaluate(ma => { const s = window.saban, l = s.canh.lo.find(x => x.ma === ma), ll = s.built.localLots.find(x => x.id === l.id); return { id: l.id, c: ll.center, size: ll.size }; }, ma);
  /**
   * Đọc điểm ảnh canvas (sau một lần vẽ) tại các điểm thế giới [x Đông, y Bắc, cao] → [[r, g, b]…] (trung bình 3×3 điểm ảnh).
   * Ẩn nhãn lô (DOM, không vẽ vào canvas — không ảnh hưởng) — đọc thẳng từ WebGL.
   */
  const sampleWorld = (page, pts) => page.evaluate(pts => {
    const s = window.saban, st = s.stage, r = st.renderer, gl = r.getContext(), cv = r.domElement;
    st.camera.updateMatrixWorld();
    r.render(st.scene, st.camera);
    const out = [];
    for (const [x, y, h] of pts) {
      const v = new st.camera.position.constructor(x, h, -y).project(st.camera);
      const px = Math.round(((v.x + 1) / 2) * cv.width), py = Math.round(((v.y + 1) / 2) * cv.height);
      const buf = new Uint8Array(9 * 4);
      gl.readPixels(px - 1, py - 1, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      const c = [0, 0, 0];
      for (let i = 0; i < 9; i++) for (let k = 0; k < 3; k++) c[k] += buf[i * 4 + k] / 9;
      out.push({ rgb: c.map(Math.round), on: v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1 });
    }
    return out;
  }, pts);

  if (online) {
    console.log('== nền Vệ tinh (mặc định) ==');
    const page = await openPage('', { offline: false });
    const st0 = await page.evaluate(() => ({ nen: window.saban.nen, exposure: window.saban.exposure }));
    report.exposure = st0.exposure;
    check(st0.nen === 've-tinh', `mặc định (không ?nen) → Vệ tinh (${st0.nen}); phơi sáng ${JSON.stringify(st0.exposure)}`);
    await page.evaluate(() => window.saban.built.home());
    await ready(page);
    const home = await page.evaluate(() => ({
      img: window.saban.imagery.stats, attr: document.getElementById('nen-attr').textContent, attrShown: !document.getElementById('nen-attr').hidden,
      flat: window.saban.stage.model.children.filter(o => (o.name === 'Nền' || o.name === 'Mảng xanh') && o.visible).length,
      calls: (window.saban.stage.renderer.render(window.saban.stage.scene, window.saban.stage.camera), window.saban.stage.renderer.info.render.calls),
    }));
    report.home = home;
    check(home.attrShown && /Esri/.test(home.attr), `dòng nguồn ảnh "${home.attr}"`);
    check(home.flat === 0, 'Vệ tinh: khối nền sáng + mảng xanh/sân của bộ dựng ẩn (ảnh là mặt đất)');
    check(home.img.loaded > 50 && home.img.requested < 250, `toàn cảnh: ${home.img.loaded} ô (yêu cầu ${home.img.requested}, lỗi ${home.img.failed}, z tối đa ${home.img.maxZ})`);
    await shot(page, 'tong.png');

    // CN-XL-11: nhà khảo sát mái theo ảnh; tương phản mái / nền cạnh
    const xl = await lotView(page, 'CN-XL-11');
    await view(page, xl.c[0], xl.c[1], xl.size * 1.05, 0.9, -0.35);
    await ready(page);
    const z18 = await page.evaluate(() => window.saban.imagery.tilesAt(18));
    report.z18AtXl11 = z18;
    check(z18 > 20, `nhìn gần: ${z18} ô z18 đã tải`);
    await shot(page, 'xl11.png');
    // đo tương phản ở góc nhìn gần như thẳng đứng (ít bị che)
    await view(page, xl.c[0], xl.c[1], xl.size * 1.3, 0.12, -0.35);
    await ready(page);
    // từng nhà khảo sát trong lô: tâm mái vs điểm nền cách mép 6 m ra ngoài (phía có nền trống)
    // điểm nền: giữa cạnh dài, ra ngoài 6 m, KHÔNG nằm trong (hoặc sát 2 m) nhà nào khác của cảnh — điểm nền rơi lên nhà bên cạnh
    // thì không phải "nền cạnh nhà"
    const pairs = await page.evaluate(id => {
      const all = window.saban.built.model.buildings;
      const inRing = (x, y, r) => { let o = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) o = !o; } return o; };
      const onAny = (x, y) => all.some(o => x > o.bbox[0] - 2 && x < o.bbox[2] + 2 && y > o.bbox[1] - 2 && y < o.bbox[3] + 2 && [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]].some(([dx, dy]) => inRing(x + dx, y + dy, o.rings[0])));
      return window.saban.built.buildingsInLot(id).filter(b => b.source === 'survey' && b.area > 400).map(b => {
        const main = /^(xuong|kho)$/.test(b.surveyType);
        const ring = b.rings[0], cand = [];
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i], c = ring[(i + 1) % ring.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 8) continue;
          const nx = (c[1] - a[1]) / L, ny = -(c[0] - a[0]) / L; // ra ngoài (vành CCW)
          for (const f of [0.5, 0.3, 0.7]) cand.push({ p: [a[0] + (c[0] - a[0]) * f + nx * 6, a[1] + (c[1] - a[1]) * f + ny * 6], L });
        }
        cand.sort((u, v) => v.L - u.L);
        // điểm nền phải THẤY được từ camera (không bị chính nhà/nhà khác che): tia camera → điểm không chạm nhà nào trước
        const st = window.saban.stage, cam = st.camera.position, V = cam.constructor;
        const ray = st._ray(0, 0);
        const visible = (x, y) => {
          const p = new V(x, 0.05, -y), dir = p.clone().sub(cam), dist = dir.length();
          ray.set(cam.clone(), dir.normalize()); ray.far = dist - 0.5;
          const meshes = [...(st.buildingMeshes || [])];
          st.model.traverse(o => { if (o.isMesh && o.parent?.name?.startsWith?.('Lớp ')) meshes.push(o); });
          return !ray.intersectObjects(meshes, true).length;
        };
        const best = cand.find(q => !onAny(q.p[0], q.p[1]) && visible(q.p[0], q.p[1]));
        return { name: b.name, main, roof: [b.c[0], b.c[1], b.height + 0.3], ground: best ? [best.p[0], best.p[1], 0.05] : null, col: b.roofColor };
      }).filter(p => p.ground);
    }, xl.id);
    const samp = await sampleWorld(page, pairs.flatMap(p => [p.roof, p.ground]));
    const rows = pairs.map((p, i) => ({ name: p.name, main: p.main, roof: samp[2 * i].rgb, ground: samp[2 * i + 1].rgb, on: samp[2 * i].on && samp[2 * i + 1].on, ...contrastOf(samp[2 * i].rgb, samp[2 * i + 1].rgb) })).filter(r => r.on);
    report.xl11Contrast = rows;
    // xưởng/kho (khối chính): phải tách khỏi nền cạnh; bãi thiết bị / nhà phụ (mái tối trên nền tối ở ảnh thật) chỉ báo cáo
    const mainRows = rows.filter(r => r.main), okN = mainRows.filter(r => r.ok).length;
    console.log(rows.map(r => `    ${r.main ? '*' : ' '} ${r.name.slice(0, 34).padEnd(34)} mái ${r.roof} nền ${r.ground} ΔL ${r.dL} Δhue ${r.dHue}${r.ok ? '' : '  (không đạt)'}`).join('\n'));
    report.xl11ContrastAll = `${rows.filter(r => r.ok).length}/${rows.length}`;
    check(mainRows.length >= 3 && okN / mainRows.length >= 0.75, `mái xưởng/kho khảo sát (*) tách khỏi nền cạnh (ΔL ≥ 40 hoặc Δsắc ≥ 40°): ${okN}/${mainRows.length}; mọi nhà: ${report.xl11ContrastAll}`);

    // mái xanh dương từ ảnh: Cụm bồn xanh (CN-XL-06)
    const blue = await page.evaluate(() => { const bs = []; for (const id of window.saban.built.localLots.map(l => l.id)) for (const b of window.saban.built.buildingsInLot(id)) if (b.name === 'Cụm bồn xanh') bs.push(b); const b = bs[0]; return b ? { c: b.c, h: b.height, col: b.roofColor, size: Math.sqrt(b.area) } : null; });
    if (!blue) fail('không thấy nhà "Cụm bồn xanh" trong cảnh');
    else {
      await view(page, blue.c[0], blue.c[1], 120, 0.5, -0.3);
      await ready(page);
      const [m] = await sampleWorld(page, [[blue.c[0], blue.c[1], blue.h + 0.3]]);
      report.blueRoof = { data: blue.col, rendered: m.rgb };
      check(isBlueish(m.rgb), `mái "Cụm bồn xanh" (mau_mai ${blue.col}) vẽ ra xanh dương: rgb(${m.rgb})`);
      await shot(page, 'mai-xanh.png');
    }

    // lô mẫu khớp lô: mái trắng vs sân của mẫu
    const glbLot = await page.evaluate(() => {
      const s = window.saban;
      const ct = s.state.cts.find(c => c.thuocTinh?.thayLo && /Xưởng mẫu S/.test(c.thuocTinh.mau_goc || '') && c.thuocTinh.tiLe_mau === 1 && /^CN-M/.test(c.thuocTinh.lo));
      return ct ? { ma: ct.thuocTinh.lo, id: ct.id } : null;
    });
    if (!glbLot) fail('không thấy lô mẫu khớp lô CN-M (mẫu S, tỉ lệ 1)');
    else {
      const gl = await lotView(page, glbLot.ma);
      await view(page, gl.c[0], gl.c[1], gl.size * 1.5, 0.85, -0.3);
      await ready(page);
      await shot(page, 'glb.png');
      // mái: tia từ trên xuống ở tâm đáy lõi lớn nhất; sân: điểm giữa mép lõi và ranh lô (y = 0.1)
      const pts = await page.evaluate(({ id, lot }) => {
        const s = window.saban, layer = s.layer, ct = s.state.cts.find(c => c.id === id);
        const days = (ct.thuocTinh.day || '').split('|').map(r => r.split(';').map(p => p.split(',').map(Number)));
        const big = days.sort((a, b) => b.length - a.length)[0];
        const [ox, oy] = s.built.proj.toXY(ct.lon, ct.lat);
        let cx = 0, cy = 0; for (const [x, y] of big) { cx += x; cy += y; } cx /= big.length; cy /= big.length;
        // cao mái: tia dọc
        const st = s.stage, T = st.camera.position.constructor;
        const rc = new (Object.getPrototypeOf(st._ray(0, 0)).constructor)(new T(ox + cx, 500, -(oy + cy)), new T(0, -1, 0));
        const root = st.model.children.find(o => o.name === 'Công trình');
        const hit = rc.intersectObject(root, true)[0];
        const ll = s.built.localLots.find(l => l.ma === lot || l.id === s.canh.lo.find(x => x.ma === lot).id);
        // sân: từ tâm lõi đi về phía tâm lô quá mép lõi: lấy điểm 70 % đường từ tâm lõi tới đỉnh lô xa nhất
        const ring = ll.rings[0][0]; let far = ring[0], fd = 0;
        for (const p of ring) { const d = Math.hypot(p[0] - ox - cx, p[1] - oy - cy); if (d > fd) { fd = d; far = p; } }
        const g = [ox + cx + (far[0] - ox - cx) * 0.82, oy + cy + (far[1] - oy - cy) * 0.82];
        return { roof: [ox + cx, oy + cy, (hit?.point.y ?? 10) + 0.05], yard: [g[0], g[1], 0.15], hitName: hit?.object?.name || '' };
      }, { id: glbLot.id, lot: glbLot.ma });
      const [r, y] = await sampleWorld(page, [pts.roof, pts.yard]);
      const c = contrastOf(r.rgb, y.rgb);
      report.glbContrast = { lot: glbLot.ma, roof: r.rgb, yard: y.rgb, ...c, hit: pts.hitName };
      check(c.ok, `${glbLot.ma}: mái mẫu rgb(${r.rgb}) vs sân/nền rgb(${y.rgb}) — ΔL ${c.dL}, Δsắc ${c.dHue}°`);
    }

    // mép bắc/đông vùng dựng: không sọc trắng
    const edge = await page.evaluate(() => { const r = window.saban.built.areaRing; let b = r[0]; for (const q of r) if (q[0] * 0.5 + q[1] * 0.866 > b[0] * 0.5 + b[1] * 0.866) b = q; return b; });
    await view(page, edge[0], edge[1], 900, 0.95, -(150 * Math.PI) / 180 + Math.PI);
    await ready(page);
    await shot(page, 'canh-bac.png');
    // đếm điểm ảnh gần trắng (≥ 245 cả 3 kênh) trên lưới thưa của canvas — sọc trắng cũ chiếm hàng nghìn điểm ảnh liền dải
    const white = await page.evaluate(() => {
      const st = window.saban.stage, r = st.renderer, gl = r.getContext(), cv = r.domElement;
      r.render(st.scene, st.camera);
      const W = cv.width, H = cv.height, buf = new Uint8Array(W * H * 4);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      let n = 0, tot = 0;
      for (let y = 0; y < H; y += 4) for (let x = 0; x < W; x += 4) { const i = (y * W + x) * 4; tot++; if (buf[i + 3] > 200 && buf[i] >= 245 && buf[i + 1] >= 245 && buf[i + 2] >= 245) n++; }
      return { n, tot };
    });
    report.edgeWhite = white;
    check(white.n / white.tot < 0.01, `mép bắc/đông: điểm ảnh trắng cháy ${white.n}/${white.tot} (< 1 %)`);
    // không cây nào ngoài ranh khu (+5 m) — cụm cây trên làng/ruộng tây-bắc (demo4-canh-bac.png) phải hết
    const trees = await page.evaluate(() => {
      const s = window.saban, st = s.stage, proj = s.built.proj, ranh = s.canh.nen?.ranh;
      const polys = !ranh ? [] : (ranh.type === 'Polygon' ? [ranh.coordinates] : ranh.type === 'MultiPolygon' ? ranh.coordinates : (ranh.features || []).flatMap(f => f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates))
        .map(p => p.map(r => r.map(c => proj.toXY(c[0], c[1]))));
      const inR = (x, y, r) => { let o = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) o = !o; } return o; };
      const seg = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy; let t = l ? ((x - a[0]) * dx + (y - a[1]) * dy) / l : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y); };
      const out = t => !polys.some(p => inR(t.x, t.y, p[0]) && !p.slice(1).some(h => inR(t.x, t.y, h))) && !polys.some(p => p.some(r => r.some((a, i) => seg(t.x, t.y, a, r[(i + 1) % r.length]) <= 5)));
      const tp = st.treePositions || [];
      const bad = tp.filter(out);
      return { n: tp.length, out: bad.length, sample: bad.slice(0, 5).map(t => [Math.round(t.x), Math.round(t.y), t.kind]), ranhParts: polys.length };
    });
    report.trees = trees;
    check(trees.ranhParts > 0 && trees.n > 1000 && trees.out === 0, `cây: ${trees.n} cây, ngoài ranh (+5 m): ${trees.out} ${JSON.stringify(trees.sample)}`);

    // vành đáy nhà khảo sát trên ảnh (nhìn gần thẳng đứng, ẩn khối nhà/cây/đèn) — vành chiếu ra màn hình, vẽ đỏ lên ảnh chụp
    {
      const v = await page.evaluate(() => {
        const bs = window.saban.built.model?.buildings || [];
        const b = bs.find(x => x.source === 'survey' && /xanh dương/.test(x.name)) || bs.find(x => x.source === 'survey');
        return b ? { c: b.c } : null;
      });
      if (!v) fail('không thấy nhà khảo sát để chụp demo5-lech.png');
      else {
        await view(page, v.c[0] + 60, v.c[1] - 60, 520, 0.02, 0);
        await page.evaluate(() => { const st = window.saban.stage; window.__lechHide = [st.chunkRoot, ...st.model.children.filter(o => o.name === 'Công trình')].filter(Boolean); for (const o of window.__lechHide) o.visible = false; });
        await ready(page);
        await page.evaluate(() => { for (const o of window.__lechHide) o.visible = false; });
        const rings = await page.evaluate(() => {
          const s = window.saban, st = s.stage, cv = st.renderer.domElement, rect = cv.getBoundingClientRect(), V = st.camera.position.constructor;
          st.camera.updateMatrixWorld();
          return s.built.model.buildings.filter(b => b.source === 'survey').map(b => b.rings[0].map(([x, y]) => {
            const q = new V(x, 0, -y).project(st.camera);
            return [rect.left + ((q.x + 1) / 2) * rect.width, rect.top + ((1 - q.y) / 2) * rect.height];
          }));
        });
        const raw = await page.screenshot({ timeout: 180_000 });
        await page.evaluate(() => { for (const o of window.__lechHide) o.visible = true; });
        const ov = await browser.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 });
        const png = await ov.evaluate(async ({ b64, rings }) => {
          const img = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type: 'image/png' }));
          const cv = new OffscreenCanvas(img.width, img.height), g = cv.getContext('2d');
          g.drawImage(img, 0, 0);
          g.strokeStyle = '#ff2020'; g.lineWidth = 1.6;
          for (const r of rings) { g.beginPath(); r.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.stroke(); }
          const a = new Uint8Array(await (await cv.convertToBlob({ type: 'image/png' })).arrayBuffer());
          let t = ''; for (let i = 0; i < a.length; i += 0x8000) t += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
          return btoa(t);
        }, { b64: raw.toString('base64'), rings });
        await ov.close();
        await fs.writeFile(path.join(OUT, PREFIX + 'lech.png'), Buffer.from(png, 'base64'));
        console.log(`  ảnh vành khảo sát trên ảnh vệ tinh: tests/out/${PREFIX}lech.png (${rings.length} vành)`);
      }
    }
    report.imgFinal = await page.evaluate(() => window.saban.imagery.stats);
    await page.close();
  } else if (process.env.SABAN_E2E_CAN_MANG === '1') fail('cần mạng (SABAN_E2E_CAN_MANG=1) nhưng không tải được ảnh Esri');

  console.log('== nền Sơ đồ (chặn mạng) ==');
  {
    const page = await openPage('&nen=so-do', { offline: true });
    await page.evaluate(() => window.saban.built.home());
    await ready(page);
    const s = await page.evaluate(() => ({ nen: window.saban.nen, flat: window.saban.stage.model.children.filter(o => o.name === 'Nền' && o.visible).length, img: window.saban.imagery.stats }));
    check(s.nen === 'so-do' && s.flat === 1 && s.img.requested === 0, `Sơ đồ: nền sáng hiện, không tải ô ảnh (${JSON.stringify(s)})`);
    await shot(page, 'so-do.png');
    await page.close();
  }
} finally {
  await browser.close();
  if (server) await new Promise(r => { server.closeAllConnections?.(); server.close(() => r()); });
  if (dataRoot) await fs.rm(dataRoot, { recursive: true, force: true });
}

report.notes = notes;
await fs.writeFile(path.join(OUT, PREFIX + 'ket-qua.json'), JSON.stringify(report, null, 2));
console.log(`số liệu: tests/out/${PREFIX}ket-qua.json${notes.length ? '\nghi chú: ' + notes.join('; ') : ''}`);
if (errors.length) { console.error(`THẤT BẠI: ${errors.length} lỗi`); process.exit(1); }
console.log('ĐẠT');
