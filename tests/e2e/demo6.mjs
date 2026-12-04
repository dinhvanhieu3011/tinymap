// Đợt 6 — ĐƯỜNG NỘI BỘ trong lô nhà xưởng (chủ dự án 04/12/2026: "nhà xưởng thường có đường bao quanh, không chỉ là cây").
//   node tests/e2e/demo6.mjs [--dist .superpowers/dist-demo6] [--may-chu http://127.0.0.1:8080 --tien-to demo6-that-]
// Mặc định: chép data/ → thư mục tạm, máy chủ riêng (cổng 0), tự điền (--don-thu-vien: GLB khớp lô có site/internal_road), mở
// /saban.html?du-an=songkhoai. Với --may-chu: chỉ chụp (không tự điền, không ghi gì).
// Ảnh: demo6-tong.png (Vệ tinh, toàn cảnh), demo6-lo-s.png (lô CN-S khớp mẫu, gần), demo6-lo-xl.png (lô CN-XL khớp mẫu),
//   demo6-lo-khao-sat.png (CN-XL-11 nền Sơ đồ — đường nội bộ dựng từ lô − nhà khảo sát), demo6-ve-tinh.png (CN-XL-11 nền Vệ tinh —
//   không vẽ đường nội bộ khảo sát).
// Kiểm: số GLB có internal_road; Sơ đồ có lưới 'Đường nội bộ' hiện, Vệ tinh ẩn; không cây ngoài ranh (+5 m); lệnh vẽ < 1500.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../server/index.mjs';
import { runAutoFill, readKhaoSat } from '../../scripts/saban/auto-fill.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OUT = path.join(ROOT, 'tests/out');
const REAL = path.join(ROOT, 'data');
mkdirSync(OUT, { recursive: true });
const argv = process.argv.slice(2);
const arg = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const REMOTE = arg('--may-chu');
const PREFIX = arg('--tien-to') || 'demo6-';
const DIST = path.join(ROOT, arg('--dist') || 'dist');
const ONLY_SHOTS = argv.includes('--khong-dien');

if (!REMOTE && (!existsSync(path.join(REAL, 'du-an/songkhoai')) || !existsSync(path.join(REAL, 'mo-hinh/thu-vien.json')))) {
  console.log('== demo6: bỏ qua (không có data/ của chủ dự án) ==');
  process.exit(0);
}
if (!REMOTE && !argv.includes('--khong-build')) execFileSync(process.execPath, ['build.mjs', '--out', DIST], { cwd: ROOT, stdio: 'inherit' });

const errors = [], notes = [];
const fail = msg => { errors.push(msg); console.error('LỖI:', msg); };
const check = (ok, msg) => { if (ok) console.log('  ✓', msg); else fail(msg); };
const report = { prefix: PREFIX };

let dataRoot = null, server = null, base = REMOTE;
if (!REMOTE) {
  dataRoot = arg('--data') ? path.resolve(arg('--data')) : await fs.mkdtemp(path.join(os.tmpdir(), 'saban-demo6-'));
  if (!arg('--data')) await fs.cp(REAL, dataRoot, { recursive: true });
  server = createServer({ dataRoot, distRoot: DIST, log: m => console.warn('[máy chủ]', m) });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
}

let online = false;
try {
  const r = await fetch('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/18/115445/208845', { signal: AbortSignal.timeout(15000) });
  online = r.ok && /image/.test(r.headers.get('content-type') || '');
} catch { online = false; }
report.online = online;
console.log(online ? '== có mạng (ảnh Esri) ==' : '== KHÔNG tải được ảnh Esri — ảnh Vệ tinh sẽ thiếu nền ảnh ==');

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  if (!REMOTE && !ONLY_SHOTS) {
    console.log('== tự điền (mẫu khớp lô + đường nội bộ) ==');
    const lines = [];
    const fill = await runAutoFill({ base, duAn: 'songkhoai', donThuVien: true, khaoSat: await readKhaoSat(path.join(ROOT, 'src/assets/songkhoai.json')), log: m => lines.push(m) });
    await fs.writeFile(path.join(OUT, PREFIX + 'fill.log'), lines.join('\n'));
    const dn = fill.fitted.filter(f => f.duong);
    const st = { lo: dn.length, vong: dn.filter(f => f.duong.kieu === 'vong' && !f.duong.giam).length, vongHep: dn.filter(f => f.duong.kieu === 'vong' && f.duong.giam).length, chuU: dn.filter(f => f.duong.kieu === 'chu-U').length, cong: dn.filter(f => f.duong.kieu === 'cong').length, khong: dn.filter(f => !f.duong.kieu).length };
    report.fill = { fitted: fill.fitted.length, skipped: fill.skipped.length, ms: fill.ms, duong: st, perLot: dn.map(f => `${f.ma} ${f.duong.kieu} ${f.duong.rong_m}${f.duong.giam ? ' hẹp' : ''}`) };
    check(fill.fitted.length >= 80, `${fill.fitted.length} GLB khớp lô (${(fill.ms / 1000).toFixed(0)} s)`);
    check(dn.length >= 70 && st.khong === 0, `đường nội bộ ${JSON.stringify(st)}`);
  }

  const openPage = async (q, { offline }) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 });
    page.on('pageerror', e => fail(`pageerror (${q}): ${e.stack || e.message}`));
    page.on('console', m => {
      if (m.type() !== 'error') return;
      if (/Failed to load resource/.test(m.text()) && !/127\.0\.0\.1/.test(m.text())) return;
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
  const calls = page => page.evaluate(() => { const st = window.saban.stage; st.renderer.render(st.scene, st.camera); return st.renderer.info.render.calls; });
  const noiBo = page => page.evaluate(() => { const m = window.saban.stage.model.getObjectByName('Đường nội bộ'); return { has: !!m, visible: !!m?.visible, lots: m?.userData.lots || [], ms: window.saban.built.engine.noiBo?.ms ?? null }; });
  /** Nút internal_road trong các GLB khớp lô đã nạp (đếm theo tên nút trong cảnh lớp công trình). */
  // lớp công trình gộp lưới theo vật liệu (mất tên nút) → đếm lưới mang vật liệu đường nội bộ của GLB khớp lô
  const glbRoads = page => page.evaluate(() => { let n = 0; window.saban.stage.model.traverse(o => { if (o.isMesh && [].concat(o.material).some(m => m?.name === 'khop_lo_duong_noi_bo')) n++; }); return n; });
  const pick = (page, re, prefer) => page.evaluate(([src, prefer]) => {
    const re = new RegExp(src), cts = window.saban.state.cts.filter(c => c.thuocTinh?.thayLo && re.test(c.thuocTinh.lo || ''));
    const p = cts.find(c => c.thuocTinh.lo === prefer) || cts.find(c => c.thuocTinh.tiLe_mau === 1) || cts[0];
    return p ? p.thuocTinh.lo : null;
  }, [re.source, prefer]);

  // ---------- Vệ tinh (mặc định) ----------
  {
    const page = await openPage('', { offline: !online });
    await page.evaluate(() => window.saban.built.home());
    await ready(page);
    report.callsHome = await calls(page);
    check(report.callsHome < 1500, `lệnh vẽ toàn cảnh ${report.callsHome} < 1500`);
    const nb = await noiBo(page);
    check(!nb.visible, `Vệ tinh: đường nội bộ lô khảo sát KHÔNG vẽ (${JSON.stringify({ has: nb.has, visible: nb.visible })})`);
    report.glbInternalRoads = await glbRoads(page);
    check(report.glbInternalRoads > 0, `lưới vật liệu khop_lo_duong_noi_bo trong cảnh: ${report.glbInternalRoads}`);
    await shot(page, 'tong.png');
    const xl = await lotView(page, 'CN-XL-11');
    await view(page, xl.c[0], xl.c[1], xl.size * 1.1, 0.75, -0.35);
    await ready(page);
    await shot(page, 've-tinh.png');
    // lô CN-S khớp mẫu và lô CN-XL khớp mẫu (gần)
    for (const [re, prefer, name] of [[/^CN-S-/, 'CN-S-03', 'lo-s.png'], [/^CN-XL-/, 'CN-XL-07', 'lo-xl.png']]) {
      const ma = await pick(page, re, prefer);
      if (!ma) { fail(`không thấy lô khớp mẫu ${re}`); continue; }
      const v = await lotView(page, ma);
      // nhìn chéo vừa (0,6 rad), đủ gần để thấy dải 6–9 m quanh nhà
      await view(page, v.c[0], v.c[1], v.size * 0.95, 0.6, -0.35);
      await ready(page);
      await shot(page, name);
      report[name] = ma;
      console.log(`  ${name}: ${ma}`);
    }
    // cây trong lô mẫu: không cây nào ngoài ranh (+5 m) — tính trên cảnh bộ dựng (cây GLB đã kiểm ở test đơn vị: trong lô)
    const trees = await page.evaluate(() => {
      const s = window.saban, st = s.stage, proj = s.built.proj, ranh = s.canh.nen?.ranh;
      const polys = !ranh ? [] : (ranh.type === 'Polygon' ? [ranh.coordinates] : ranh.type === 'MultiPolygon' ? ranh.coordinates : (ranh.features || []).flatMap(f => f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates))
        .map(p => p.map(r => r.map(c => proj.toXY(c[0], c[1]))));
      const inR = (x, y, r) => { let o = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) o = !o; } return o; };
      const seg = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy; let t = l ? ((x - a[0]) * dx + (y - a[1]) * dy) / l : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y); };
      const out = t => !polys.some(p => inR(t.x, t.y, p[0]) && !p.slice(1).some(h => inR(t.x, t.y, h))) && !polys.some(p => p.some(r => r.some((a, i) => seg(t.x, t.y, a, r[(i + 1) % r.length]) <= 5)));
      const tp = st.treePositions || [];
      return { n: tp.length, out: tp.filter(out).length };
    });
    check(trees.n > 1000 && trees.out === 0, `cây bộ dựng: ${trees.n}, ngoài ranh (+5 m): ${trees.out}`);
    await page.close();
  }

  // ---------- Sơ đồ: đường nội bộ lô khảo sát ----------
  {
    const page = await openPage('&nen=so-do', { offline: true });
    await page.evaluate(() => window.saban.built.home());
    await ready(page);
    const nb = await noiBo(page);
    report.noiBoKhaoSat = nb;
    check(nb.has && nb.visible && nb.lots.length >= 8, `Sơ đồ: lưới 'Đường nội bộ' hiện, ${nb.lots.length} lô khảo sát (${nb.ms} ms)`);
    console.log(nb.lots.map(l => `    ${l.ma.padEnd(9)} ${l.kieu} ${l.rong_m} m${l.giam ? ' (hẹp)' : ''} ${l.lyDo}`).join('\n'));
    report.callsSoDo = await calls(page);
    check(report.callsSoDo < 1500, `lệnh vẽ Sơ đồ ${report.callsSoDo} < 1500`);
    await shot(page, 'so-do-tong.png');
    const xl = await lotView(page, 'CN-XL-11');
    await view(page, xl.c[0], xl.c[1], xl.size * 0.95, 0.55, -0.35);
    await ready(page);
    await shot(page, 'lo-khao-sat.png');
    // chuyển sang Vệ tinh ngay trên trang: lưới ẩn
    const hid = await page.evaluate(() => { window.saban.setNen?.('ve-tinh'); const m = window.saban.stage.model.getObjectByName('Đường nội bộ'); return m ? m.visible : null; });
    check(hid === false, `đổi sang Vệ tinh: lưới đường nội bộ ẩn (${hid})`);
    await page.close();
  }
} finally {
  await browser.close();
  if (server) await new Promise(r => { server.closeAllConnections?.(); server.close(() => r()); });
  if (dataRoot && !arg('--data')) await fs.rm(dataRoot, { recursive: true, force: true });
  report.errors = errors; report.notes = notes;
  await fs.writeFile(path.join(OUT, PREFIX + 'ket-qua.json'), JSON.stringify(report, null, 1));
}
console.log(errors.length ? `== demo6: ${errors.length} LỖI ==` : '== demo6: ĐẠT ==');
process.exit(errors.length ? 1 : 0);
