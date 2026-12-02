// Kiểm thử trang demo (đợt 3) trên DỮ LIỆU THẬT (bản chép của data/; không có data/ → bỏ qua, thoát 0).
//   node tests/e2e/demo-fill.mjs
// Chép data/ sang thư mục tạm, chạy máy chủ riêng (cổng 0), chạy scripts/saban/auto-fill.mjs --don-thu-vien qua HTTP (mẫu GLB khớp
// lô), mở /saban.html?du-an=songkhoai (nền Sơ đồ, chặn mạng ngoài) rồi &nen=ve-tinh (cố gắng — ảnh Esri cần Internet).
// Ảnh ra tests/out/: demo3-tong.png (toàn cảnh), demo3-xl11.png (CN-XL-11: nhiều nhà khảo sát), demo3-glb.png (lô CN không khảo
// sát với mẫu xưởng khớp lô), demo3-duong.png (nút giao: vạch, cây, đèn), demo3-ve-tinh.png. So với tests/out/phuha-2.png.
// Thoát ≠ 0 nếu kiểm hỏng, có pageerror hoặc console.error (trừ lỗi tải ô ảnh Esri khi bị chặn).
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../server/index.mjs';
import { runAutoFill, readKhaoSat } from '../../scripts/saban/auto-fill.mjs';
import { NGUON } from '../../scripts/saban/auto-fill-lib.mjs';
import { getIO } from '../../scripts/saban/fit-template.mjs';
import { inspectGlb } from '../../server/models.mjs';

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
  console.log('== tự điền (mẫu khớp lô) ==');
  const before = await (await fetch(`${base}/api/du-an/songkhoai/canh`)).json();
  const untaggedBefore = before.congTrinh.filter(c => c.thuocTinh?.nguon !== NGUON).map(c => c.id).sort();
  const isGen = t => /\(demo\)\s*$/.test(t) || / — [A-Z]/.test(t);
  const origBefore = before.thuVien.filter(a => !isGen(a.ten)).map(a => a.id).sort();
  const t0 = Date.now();
  const fill = await runAutoFill({ base, duAn: 'songkhoai', donThuVien: true, khaoSat: await readKhaoSat(path.join(ROOT, 'src/assets/songkhoai.json')), log: () => {} });
  report.fillMs = Date.now() - t0;
  console.log(`  tự điền ${(report.fillMs / 1000).toFixed(1)} s: ${fill.fitted.length} GLB khớp lô, bỏ qua ${fill.skipped.length}; thư viện ${fill.libBefore} → ${fill.libAfter} (xoá ${fill.deletedModels})`);
  Object.assign(report, { fitted: fill.fitted.map(({ modelId, ...f }) => f), skipped: fill.skipped, surveyedLots: fill.surveyedLots, libBefore: fill.libBefore, libAfter: fill.libAfter, deletedModels: fill.deletedModels });
  const canh = await (await fetch(`${base}/api/du-an/songkhoai/canh`)).json();
  const lib = new Map(canh.thuVien.map(a => [a.id, a]));
  check(JSON.stringify(canh.congTrinh.filter(c => c.thuocTinh?.nguon !== NGUON).map(c => c.id).sort()) === JSON.stringify(untaggedBefore), `chỗ đặt tay còn nguyên (${untaggedBefore.length})`);
  check(origBefore.every(id => lib.has(id)), `mẫu gốc còn đủ (${origBefore.length})`);
  check(!canh.thuVien.some(a => /\(demo\)\s*$/.test(a.ten) && !canh.congTrinh.some(c => c.moHinh === a.id && c.thuocTinh?.nguon !== NGUON)), 'không còn mẫu "(demo)" cũ không dùng');
  const demo = canh.congTrinh.filter(c => c.thuocTinh?.nguon === NGUON);
  check(!demo.some(c => /^(cay|den)/.test(c.thuocTinh.quyTac || '')), 'không cây/đèn GLB (bộ dựng tự vẽ)');
  const surveyed = new Set(fill.surveyedLots);
  const skipped = new Map(fill.skipped.map(s => [s.ma, s.lyDo]));
  const cnNo = canh.lo.filter(l => /^CN-/.test(l.ma) && !surveyed.has(l.ma));
  const bad = cnNo.map(l => ({ ma: l.ma, n: demo.filter(c => c.lo?.[0] === l.id).length })).filter(p => (skipped.has(p.ma) ? p.n !== 0 : p.n !== 1));
  check(bad.length === 0, `mỗi lô CN không khảo sát (${cnNo.length}) có đúng 1 GLB khớp lô hoặc bỏ qua có lý do (${[...skipped].map(([m, l]) => `${m}: ${l}`).join('; ') || 'không bỏ'}; sai: ${bad.map(b => `${b.ma}=${b.n}`).join(', ') || 'không'})`);
  const cnSurv = canh.lo.filter(l => surveyed.has(l.ma) && /^CN-/.test(l.ma));
  check(cnSurv.every(l => !demo.some(c => c.lo?.[0] === l.id)), `lô CN có khảo sát (${cnSurv.length}) không có GLB`);
  // GLB khớp lô giữ tên nút lõi của mẫu gốc
  const io = await getIO();
  const names = async buf => { const d = await io.readBinary(buf); return new Set(d.getRoot().listNodes().map(n => n.getName())); };
  const origNames = new Map();
  let nameBad = [], inspBad = [];
  for (const f of fill.fitted) {
    const a = lib.get(f.modelId), g = [...lib.values()].find(x => x.ten === f.mau);
    const buf = Buffer.from(await (await fetch(`${base}/files/mo-hinh/${a.file}`)).arrayBuffer());
    try { inspectGlb(buf); } catch (e) { inspBad.push(`${f.ma}: ${e.message}`); }
    if (!origNames.has(g.id)) origNames.set(g.id, await names(Buffer.from(await (await fetch(`${base}/files/mo-hinh/${g.file}`)).arrayBuffer())));
    const on = await names(buf), gn = origNames.get(g.id);
    const miss = f.coreNames.filter(n => !on.has(n) || !gn.has(n));
    if (miss.length) nameBad.push(`${f.ma}: ${miss.join(',')}`);
  }
  check(nameBad.length === 0, `GLB khớp lô giữ tên nút lõi của mẫu (${fill.fitted.length}; sai: ${nameBad.join(' | ') || 'không'})`);
  check(inspBad.length === 0, `inspectGlb đạt mọi GLB khớp lô (${inspBad.join(' | ') || 'không lỗi'})`);

  // ===== 2. trang =====
  const openPage = async (q, { offline }) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 });
    const blocked = [];
    page.on('pageerror', e => fail(`pageerror (${q}): ${e.stack || e.message}`));
    page.on('console', m => {
      if (m.type() !== 'error') return;
      if (!offline && /Failed to load resource/.test(m.text())) { blocked.push(m.text()); return; }
      fail(`console.error (${q}): ${m.text()}`);
    });
    if (offline) await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    else await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    const tGo = Date.now();
    await page.goto(`${base}/saban.html?du-an=songkhoai${q}`);
    await page.waitForFunction(() => window.saban?.ready === true, null, { timeout: 120_000 });
    const tReady = Date.now() - tGo;
    await page.waitForFunction(() => { const st = window.saban.layer.stats(); return st.loading === 0 && Object.values(st.instanced).every(g => g.state !== 'loading'); }, null, { timeout: 400_000 });
    await page.evaluate(() => new Promise(r => { let k = 0; const f = () => (++k >= 3 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
    return { page, blocked, tReady, tStable: Date.now() - tGo };
  };
  const settle = page => page.evaluate(() => new Promise(r => { window.saban.stage.buildAllChunks(); let k = 0; const f = () => (++k >= 4 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
  const shot = (page, name) => page.screenshot({ path: path.join(OUT, name), timeout: 180_000 });
  const view = (page, x, y, d, tilt, az) => page.evaluate(([x, y, d, tilt, az]) => {
    const st = window.saban.stage; st._fly?.done();
    st.controls.target.set(x, 0, -y);
    st.camera.position.set(x + d * Math.sin(tilt) * Math.sin(az), d * Math.cos(tilt), -y + d * Math.sin(tilt) * Math.cos(az));
    st.camera.lookAt(x, 0, -y); st.controls.update();
  }, [x, y, d, tilt, az]);
  const lotView = (page, ma) => page.evaluate(ma => { const s = window.saban, l = s.canh.lo.find(x => x.ma === ma), ll = s.built.localLots.find(x => x.id === l.id); return { id: l.id, c: ll.center, size: ll.size }; }, ma);

  console.log('== nền Sơ đồ (mặc định) ==');
  {
    const { page, tReady, tStable } = await openPage('', { offline: true });
    await page.evaluate(() => window.saban.built.home());
    await settle(page);
    const st = await page.evaluate(() => {
      const s = window.saban, r = s.stage.renderer; r.render(s.stage.scene, s.stage.camera);
      return { calls: r.info.render.calls, tris: r.info.render.triangles, timing: s.timing, engine: s.built.engine, n: s.state.cts.length, stats: s.layer.stats(), nen: s.nen, note: !document.getElementById('demo-note').hidden, noteText: document.getElementById('demo-note').textContent };
    });
    Object.assign(report, { tReady, tStable, calls: st.calls, tris: st.tris, timing: st.timing, engine: st.engine, shown: st.n });
    console.log(`  /canh→sẵn sàng ${tReady} ms, mọi mẫu nạp + khung ổn định ${tStable} ms; dựng cảnh ${st.timing.buildMs} ms; lệnh vẽ ${st.calls}, tam giác ${st.tris}; bộ dựng: ${JSON.stringify(st.engine)}`);
    check(st.nen === 'so-do', 'mặc định (không ?nen) → nền Sơ đồ');
    check(st.calls < 1500, `lệnh vẽ ở toàn cảnh < 1500: ${st.calls}`);
    check(st.stats.errors === 0, `không mẫu nào lỗi (${st.stats.errors})`);
    check(st.note && /khảo sát/.test(st.noteText), `dòng ghi chú demo: "${st.noteText}"`);
    await shot(page, 'demo3-tong.png');

    // CN-XL-11: nhiều nhà khảo sát (bộ dựng), không phải một khối
    const xl = await lotView(page, 'CN-XL-11');
    const nXl = await page.evaluate(id => window.saban.built.buildingsInLot(id).filter(b => b.source === 'survey').length, xl.id);
    report.xl11Buildings = nXl;
    check(nXl >= 15, `CN-XL-11 có ≥ 15 nhà khảo sát dựng trong lô: ${nXl}`);
    await view(page, xl.c[0], xl.c[1], xl.size * 1.05, 0.9, -0.35);
    await settle(page);
    await shot(page, 'demo3-xl11.png');

    // lô CN không khảo sát có mẫu xưởng khớp lô (ưu tiên mẫu M không thu nhỏ)
    const pick = fill.fitted.find(f => /^CN-M/.test(f.ma) && f.tiLe === 1 && /Xưởng mẫu S/.test(f.mau)) || fill.fitted.find(f => /^CN-/.test(f.ma));
    const gl = await lotView(page, pick.ma);
    await view(page, gl.c[0], gl.c[1], gl.size * 1.5, 0.85, -0.3);
    await settle(page);
    await shot(page, 'demo3-glb.png');
    report.glbLot = pick;
    // chọn được (thẻ công trình) và thẻ lô có mật độ
    const ct = await page.evaluate(id => window.saban.state.cts.find(c => c.lo?.[0] === id && c.thuocTinh?.thayLo)?.id, gl.id);
    check(!!ct, `${pick.ma}: có chỗ đặt mẫu khớp lô`);
    if (ct) {
      await page.evaluate(id => window.saban.layer.select(id), ct);
      await settle(page);
      const card = await page.evaluate(() => ({ open: !document.getElementById('pc-card').hidden, text: document.getElementById('pc-card').innerText, lc: document.querySelector('#lot-card .lc-density__n')?.textContent || '' }));
      check(card.open && new RegExp(`— ${pick.ma}`).test(card.text), `chọn → thẻ công trình "${pick.mau.replace(/\s*\(.*/, '')} — ${pick.ma}"`);
      const m = /(\d+(?:,\d+)?)\s*%/.exec(card.lc), v = m ? Number(m[1].replace(',', '.')) : NaN;
      report.cardDensity = v;
      check(v > 10 && v < 80, `thẻ lô: mật độ (lõi GLB) ${v} %`);
      await page.evaluate(() => window.saban.layer.select(null));
    }
    // mật độ lô khảo sát tính từ nhà khảo sát
    const dXl = await page.evaluate(id => { window.saban.select(id); return document.querySelector('#lot-card .lc-density__n')?.textContent || ''; }, xl.id);
    report.xl11Density = dXl;
    check(/\d/.test(dXl) && !/^0(,0)?\s*%/.test(dXl), `thẻ lô CN-XL-11: mật độ từ nhà khảo sát ${dXl}`);
    await page.evaluate(() => window.saban.select(null));

    // nút giao: nút bộ dựng có nhiều nhánh nhất gần trục chính
    const j = await page.evaluate(() => { const js = window.saban.stage.junctions || []; let b = null; for (const x of js) if (!b || x.r > b.r) b = x; return b; });
    report.junction = j;
    await view(page, j.x, j.y, 260, 0.8, -0.4);
    await settle(page);
    await shot(page, 'demo3-duong.png');
    const near = await page.evaluate(() => { const s = window.saban.stage; return { trees: s.treeCount, lamps: s.lampCount }; });
    check(near.trees > 5000 && near.lamps > 300, `cây/đèn của bộ dựng: ${near.trees} cây, ${near.lamps} đèn`);
    await page.close();
  }

  // ===== 3. nền Vệ tinh (tuỳ chọn; cần Internet) =====
  console.log('== nền Vệ tinh ==');
  {
    const { page, blocked } = await openPage('&nen=ve-tinh', { offline: false });
    await page.waitForFunction(() => window.saban.stage.basemap.group.children.length >= 20 || window.saban.nen === 'so-do', null, { timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(4000);
    const st = await page.evaluate(() => ({ nen: window.saban.nen, tiles: window.saban.stage.basemap.group.children.length, attr: document.getElementById('nen-attr').textContent, attrShown: !document.getElementById('nen-attr').hidden, toast: document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent }));
    report.veTinh = { ...st, blocked: blocked.length };
    if (st.nen === 've-tinh' && st.tiles > 0) check(st.attrShown && /Esri/.test(st.attr), `vệ tinh: ${st.tiles} ô ảnh, dòng nguồn "${st.attr}"`);
    else {
      console.log(`  (ảnh Esri không tải được: nen=${st.nen}, ${st.tiles} ô, ${blocked.length} yêu cầu lỗi; băng báo: "${st.toast}")`);
      check(st.nen === 'so-do' && /vệ tinh/.test(st.toast), 'không tải được ảnh → báo một lần, về Sơ đồ');
    }
    await page.evaluate(() => window.saban.built.home());
    await settle(page);
    await shot(page, 'demo3-ve-tinh.png');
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
