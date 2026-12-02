// Kiểm thử trang demo tự điền trên DỮ LIỆU THẬT (bản chép chỉ đọc của data/; không có data/ → bỏ qua, thoát 0).
//   node tests/e2e/demo-fill.mjs
// Chép data/ sang thư mục tạm, chạy máy chủ riêng (cổng 0), chạy scripts/saban/auto-fill.mjs qua HTTP, mở
// /saban.html?du-an=songkhoai&nen=so-do (không mạng) rồi &nen=ve-tinh (cố gắng — ảnh Esri cần Internet). Ảnh ra tests/out/:
//   demo-so-do.png, demo-ve-tinh.png, demo-xuong-gan.png (một lô xưởng cận cảnh), demo-cam-nhin.png (góc thấp xiên).
// Thoát ≠ 0 nếu kiểm hỏng, có pageerror hoặc console.error (trừ lỗi tải ô ảnh Esri khi bị chặn — đã ghim bên dưới).
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../server/index.mjs';
import { runAutoFill } from '../../scripts/saban/auto-fill.mjs';
import { mergeConfig, featuresOf, NGUON } from '../../scripts/saban/auto-fill-lib.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OUT = path.join(ROOT, 'tests/out');
const REAL = path.join(ROOT, 'data');
mkdirSync(OUT, { recursive: true });

if (!existsSync(path.join(REAL, 'du-an/songkhoai')) || !existsSync(path.join(REAL, 'mo-hinh/thu-vien.json'))) {
  console.log('== demo-fill: bỏ qua (không có data/du-an/songkhoai hoặc data/mo-hinh — dữ liệu của chủ dự án, không có trong git) ==');
  process.exit(0);
}

execFileSync(process.execPath, ['build.mjs'], { cwd: ROOT, stdio: 'inherit' });

const errors = [];
const fail = msg => { errors.push(msg); console.error('LỖI:', msg); };
const check = (ok, msg) => { if (ok) console.log('  ✓', msg); else fail(msg); };
const report = {};

const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-demo-fill-'));
await fs.cp(REAL, dataRoot, { recursive: true }); // bản chép: data/ thật không bị đụng
const server = createServer({ dataRoot, distRoot: path.join(ROOT, 'dist'), log: m => console.warn('[máy chủ]', m) });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  // ===== 1. tự điền qua HTTP =====
  console.log('== tự điền ==');
  const cfg = mergeConfig(JSON.parse(await fs.readFile(path.join(ROOT, 'scripts/saban/demo-quy-tac.json'), 'utf8')));
  const ks = JSON.parse(await fs.readFile(path.join(ROOT, 'src/assets/songkhoai.json'), 'utf8'));
  const t0 = Date.now();
  const fill = await runAutoFill({ base, duAn: 'songkhoai', cfg, khaoSat: featuresOf(ks.congtrinh).filter(f => f.properties?.loai === 'san_bong'), log: () => {} });
  report.fillMs = Date.now() - t0;
  const s = fill.summary;
  const trees = s.cay.duong + s.cay.loXanh + s.cay.vienLo;
  console.log(`  tự điền ${(report.fillMs / 1000).toFixed(1)} s: ${s.congTrinh} công trình (${s.choDat} chỗ đặt khối/phần), ${trees} cây, ${s.den} đèn, bỏ qua ${s.boQua.length}`);
  Object.assign(report, { congTrinh: s.congTrinh, choDatCongTrinh: s.choDat, cay: trees, den: s.den, boQua: s.boQua, mau: s.mau, density: fill.density });
  check(s.choDat > 300, `> 300 chỗ đặt công trình (khối nhà + sân của mẫu): ${s.choDat}`);
  check(trees > 1000, `> 1000 cây: ${trees}`);
  check(s.den > 100, `> 100 cột đèn: ${s.den}`);
  check(fill.density.over.length === 0, `không lô nào vượt chỉ tiêu mật độ do chỗ đặt demo (${fill.density.over.join(', ') || 'không'})`);
  const canh = await (await fetch(`${base}/api/du-an/songkhoai/canh`)).json();
  const lib = new Map(canh.thuVien.map(a => [a.id, a]));
  const cnLots = canh.lo.filter(l => /^CN-/.test(l.ma));
  const skipped = new Set(s.boQua.map(b => b.ma));
  const demoBld = canh.congTrinh.filter(c => c.thuocTinh?.nguon === NGUON && lib.get(c.moHinh)?.loai === 'cong-trinh');
  const missing = cnLots.filter(l => !skipped.has(l.ma) && !demoBld.some(c => c.lo?.includes(l.id)));
  check(missing.length === 0, `mọi lô CN có ≥ 1 công trình trừ lô bỏ qua có lý do (${cnLots.length - skipped.size} lô có; thiếu: ${missing.map(l => l.ma).join(', ') || 'không'})`);

  // ===== 2. trang, nền Sơ đồ (không mạng) =====
  const openPage = async (nen, { offline }) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 });
    const blocked = [];
    page.on('pageerror', e => fail(`pageerror (${nen}): ${e.stack || e.message}`));
    page.on('console', m => {
      if (m.type() !== 'error') return;
      // ghim: ô ảnh Esri không tải được (mạng bị chặn) — trang tự chuyển về Sơ đồ, không phải lỗi của trang
      if (!offline && /Failed to load resource/.test(m.text())) { blocked.push(m.text()); return; }
      fail(`console.error (${nen}): ${m.text()}`);
    });
    if (offline) await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    else await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    const tGo = Date.now();
    await page.goto(`${base}/saban.html?du-an=songkhoai&nen=${nen}`);
    await page.waitForFunction(() => window.saban?.ready === true, null, { timeout: 120_000 });
    const tReady = Date.now() - tGo;
    await page.waitForFunction(() => { const st = window.saban.layer.stats(); return st.loading === 0 && Object.values(st.instanced).every(g => g.state !== 'loading'); }, null, { timeout: 240_000 });
    // khung ổn định: 3 khung liên tiếp sau khi mọi mẫu đã nạp
    await page.evaluate(() => new Promise(r => { let k = 0; const f = () => (++k >= 3 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
    const tStable = Date.now() - tGo;
    return { page, blocked, tReady, tStable };
  };
  const settle = page => page.evaluate(() => new Promise(r => { let k = 0; const f = () => (++k >= 4 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
  const shot = (page, name) => page.screenshot({ path: path.join(OUT, name), timeout: 180_000 });

  console.log('== nền Sơ đồ ==');
  {
    const { page, tReady, tStable } = await openPage('so-do', { offline: true });
    const st = await page.evaluate(() => ({
      calls: window.saban.stage.renderer.info.render.calls, tris: window.saban.stage.renderer.info.render.triangles,
      setPlacementsMs: window.saban.timing?.setPlacementsMs, n: window.saban.state.cts.length, stats: window.saban.layer.stats(),
      nen: window.saban.nen, note: !document.getElementById('demo-note').hidden,
    }));
    Object.assign(report, { tReady, tStable, calls: st.calls, tris: st.tris, setPlacementsMs: st.setPlacementsMs, shown: st.n });
    console.log(`  /canh→sẵn sàng ${tReady} ms, mọi mẫu nạp + khung ổn định ${tStable} ms, setPlacements ${st.setPlacementsMs?.toFixed(0)} ms; lệnh vẽ ${st.calls}, tam giác ${st.tris}`);
    check(st.nen === 'so-do', '?nen=so-do → nền Sơ đồ');
    check(st.calls < 1500, `lệnh vẽ ở toàn cảnh < 1500: ${st.calls}`);
    check(st.stats.errors === 0, `không mẫu nào lỗi (${st.stats.errors})`);
    check(st.note, 'dòng "Dữ liệu demo…" hiện');
    await shot(page, 'demo-so-do.png');

    // thẻ lô CN có nhiều chỗ đặt: danh sách gọn (≤ 50 nút; cây/đèn chỉ đếm)
    const big = await page.evaluate(() => {
      const by = new Map();
      for (const c of window.saban.state.cts) for (const id of c.lo || []) by.set(id, (by.get(id) || 0) + 1);
      return [...by].sort((a, b) => b[1] - a[1])[0];
    });
    await page.evaluate(id => window.saban.select(id), big[0]);
    await settle(page);
    const lc = await page.evaluate(() => ({ btn: document.querySelectorAll('#lot-card .lc-ct').length, counts: [...document.querySelectorAll('#lot-card .lc-count')].map(e => e.textContent), more: document.querySelector('#lot-card .lc-more')?.textContent ?? null }));
    check(lc.btn <= 50, `thẻ lô ${big[1]} chỗ đặt: ${lc.btn} nút (≤ 50), đếm: ${lc.counts.join(' | ')}${lc.more ? ', ' + lc.more : ''}`);
    await page.evaluate(() => window.saban.select(null));

    // chọn một công trình trong nhóm instanced → thẻ mở; Delete → hỏi → xác nhận → máy chủ bớt
    const pick = await page.evaluate(() => {
      const s = window.saban, inst = s.layer.stats().instanced;
      // chỉ chỗ đặt demo: dữ liệu thật có công trình đặt tay chồng đúng một chỗ (pickAt sẽ trúng bản khác cùng vị trí)
      const isDemo = c => c.thuocTinh?.nguon === 'demo-tu-dong';
      const aid = Object.keys(inst).find(id => s.state.assets.get(id)?.loai === 'cong-trinh' && inst[id].count >= 6
        && s.state.cts.some(c => c.moHinh === id && isDemo(c)) && /nhà xưởng/.test(s.state.assets.get(id)?.ten || ''));
      const ct = s.state.cts.find(c => c.moHinh === aid && isDemo(c));
      return { aid, id: ct?.id, n: inst[aid]?.count };
    });
    check(!!pick.id, `có nhóm công trình instanced (${pick.aid}, ${pick.n} bản)`);
    if (pick.id) {
      await page.evaluate(id => { window.saban.layer.select(id); return window.saban.layer.focus(id); }, pick.id);
      await settle(page);
      const card = await page.evaluate(id => ({ open: !document.getElementById('pc-card').hidden, sel: window.saban.state.selectedCt === id, single: !!window.saban.layer.objectOf(id) }), pick.id);
      check(card.open && card.sel && card.single, `chọn công trình instanced → thẻ mở, tách khỏi nhóm (${JSON.stringify(card)})`);
      // bấm thật lên đối tượng → vẫn chọn nó (pickAt qua tia)
      const scr = await page.evaluate(id => {
        const s = window.saban, o = s.layer.objectOf(id);
        const THREEv = o.position.clone();
        const box = { x: 0, y: 0, z: 0, n: 0 };
        o.updateWorldMatrix(true, true);
        o.traverse(m => { if (m.isMesh) { m.geometry.computeBoundingSphere(); const c = m.geometry.boundingSphere.center.clone().applyMatrix4(m.matrixWorld); box.x += c.x; box.y += c.y; box.z += c.z; box.n++; } });
        THREEv.set(box.x / box.n, box.y / box.n, box.z / box.n).project(s.stage.camera);
        const r = s.stage.renderer.domElement.getBoundingClientRect();
        return { x: r.left + ((THREEv.x + 1) / 2) * r.width, y: r.top + ((1 - THREEv.y) / 2) * r.height };
      }, pick.id);
      const hit = await page.evaluate(([x, y]) => window.saban.layer.pickAt(x, y), [scr.x, scr.y]);
      check(hit === pick.id, `pickAt tâm công trình đang chọn → ${hit}`);
      const before = (await (await fetch(`${base}/api/du-an/songkhoai/canh`)).json()).congTrinh.length;
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Delete');
      await page.waitForSelector('#pc-card .pc-actions.is-confirm', { timeout: 5000 }).catch(() => {});
      check(await page.locator('#pc-card .pc-actions.is-confirm').isVisible(), 'Delete → thẻ hỏi xoá');
      await page.locator('#pc-card .pc-btn--danger').click();
      await page.waitForFunction(id => !window.saban.state.cts.some(c => c.id === id), pick.id, { timeout: 15_000 }).catch(() => {});
      const after = (await (await fetch(`${base}/api/du-an/songkhoai/canh`)).json()).congTrinh;
      check(after.length === before - 1 && !after.some(c => c.id === pick.id), `xác nhận → máy chủ bớt đúng chỗ đặt đó (${before} → ${after.length})`);
    }

    // cận cảnh một lô xưởng (cây viền, đèn đường) + góc thấp
    const lotView = await page.evaluate(() => {
      const s = window.saban, by = new Map();
      for (const c of s.state.cts) if (c.thuocTinh?.quyTac?.startsWith('xuong:')) for (const id of c.lo || []) by.set(id, 1);
      const lot = s.canh.lo.find(l => l.ma === 'CN-M-12' && by.has(l.id)) || s.canh.lo.find(l => by.has(l.id));
      const ll = s.built.localLots.find(l => l.id === lot.id);
      return { ma: lot.ma, c: ll.center, size: ll.size };
    });
    const view = (x, y, d, tilt, az) => page.evaluate(([x, y, d, tilt, az]) => {
      const st = window.saban.stage; st._fly?.done();
      st.controls.target.set(x, 0, -y);
      st.camera.position.set(x + d * Math.sin(tilt) * Math.sin(az), d * Math.cos(tilt), -y + d * Math.sin(tilt) * Math.cos(az));
      st.camera.lookAt(x, 0, -y); st.controls.update();
    }, [x, y, d, tilt, az]);
    await view(lotView.c[0], lotView.c[1], Math.max(320, lotView.size * 1.9), 0.8, -0.35);
    await settle(page);
    await shot(page, 'demo-xuong-gan.png');
    report.closeLot = lotView.ma;
    await view(lotView.c[0], lotView.c[1] - 40, 260, 1.28, 0.5);
    await settle(page);
    await shot(page, 'demo-cam-nhin.png');
    await page.close();
  }

  // ===== 3. nền Vệ tinh (cần Internet; bị chặn → trang về Sơ đồ, ghi nhận) =====
  console.log('== nền Vệ tinh ==');
  {
    const { page, blocked } = await openPage('ve-tinh', { offline: false });
    await page.waitForFunction(() => window.saban.stage.basemap.group.children.length >= 20 || window.saban.nen === 'so-do', null, { timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(4000);
    const st = await page.evaluate(() => ({ nen: window.saban.nen, tiles: window.saban.stage.basemap.group.children.length, attr: document.getElementById('nen-attr').textContent, attrShown: !document.getElementById('nen-attr').hidden, toast: document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent, ground: window.saban.stage.model.getObjectByName('Nền')?.visible }));
    report.veTinh = { ...st, blocked: blocked.length };
    if (st.nen === 've-tinh' && st.tiles > 0) {
      check(st.attrShown && /Esri/.test(st.attr) && st.ground === false, `vệ tinh: ${st.tiles} ô ảnh, dòng nguồn "${st.attr}", ẩn nền đặc`);
    } else {
      console.log(`  (ảnh Esri không tải được trong môi trường này: nen=${st.nen}, ${st.tiles} ô, ${blocked.length} yêu cầu lỗi; băng báo: "${st.toast}")`);
      check(st.nen === 'so-do' && /vệ tinh/.test(st.toast), 'không tải được ảnh → báo một lần, về Sơ đồ');
    }
    await page.evaluate(() => window.saban.built.home());
    await settle(page);
    await shot(page, 'demo-ve-tinh.png');
    await page.close();
  }
} finally {
  await browser.close();
  await new Promise(r => { server.closeAllConnections?.(); server.close(() => r()); });
  await fs.rm(dataRoot, { recursive: true, force: true });
}

await fs.writeFile(path.join(OUT, 'demo-fill.json'), JSON.stringify(report, null, 2));
console.log('báo cáo số liệu: tests/out/demo-fill.json');
if (errors.length) { console.error(`THẤT BẠI: ${errors.length} lỗi`); process.exit(1); }
console.log('ĐẠT');
