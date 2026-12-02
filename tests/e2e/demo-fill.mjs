// Kiểm thử trang demo tự điền trên DỮ LIỆU THẬT (bản chép của data/; không có data/ → bỏ qua, thoát 0).
//   node tests/e2e/demo-fill.mjs
// Chép data/ sang thư mục tạm, chạy máy chủ riêng (cổng 0), chạy scripts/saban/auto-fill.mjs --don-thu-vien qua HTTP, mở
// /saban.html?du-an=songkhoai (MẶC ĐỊNH = nền Sơ đồ, chặn mạng ngoài) rồi &nen=ve-tinh (cố gắng — ảnh Esri cần Internet).
// Ảnh ra tests/out/: demo2-tong.png (toàn cảnh, cùng họ góc nhìn với ref-tong.png), demo2-gan.png (cận cảnh lô xưởng, như
// ref-gan.png), demo2-duong.png (một nút giao), demo2-nuoc.png (kênh nước cạnh trục chính), demo2-ve-tinh.png.
// Thoát ≠ 0 nếu kiểm hỏng, có pageerror hoặc console.error (trừ lỗi tải ô ảnh Esri khi bị chặn).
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
const hex = c => '#' + c.slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('');
const near = (px, ref, tol) => px.slice(0, 3).every((v, i) => Math.abs(v - ref[i]) <= tol);
const rgbOf = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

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
  const before = await (await fetch(`${base}/api/du-an/songkhoai/canh`)).json();
  const untaggedBefore = before.congTrinh.filter(c => c.thuocTinh?.nguon !== NGUON).map(c => c.id).sort();
  const origBefore = before.thuVien.filter(a => !/\(demo\)\s*$/.test(a.ten)).map(a => a.id).sort();
  const t0 = Date.now();
  const fill = await runAutoFill({ base, duAn: 'songkhoai', cfg, donThuVien: true, khaoSat: featuresOf(ks.congtrinh).filter(f => f.properties?.loai === 'san_bong'), log: () => {} });
  report.fillMs = Date.now() - t0;
  const s = fill.summary;
  const trees = s.cay.duong + s.cay.loXanh + s.cay.vienLo + s.cay.ranh;
  console.log(`  tự điền ${(report.fillMs / 1000).toFixed(1)} s: ${fill.blocks.length} khối, ${s.dacBiet.length} mẫu thật, ${trees} cây, ${s.den} đèn, bỏ qua ${s.boQua.length}; thư viện ${fill.libBefore} → ${fill.libAfter} (xoá ${fill.deletedModels})`);
  Object.assign(report, { khoi: fill.blocks.length, dacBiet: s.dacBiet, cay: trees, cayChiTiet: s.cay, den: s.den, boQua: s.boQua, chuaCoMau: s.chuaCoMau, density: { min: fill.density.min, avg: fill.density.avg, max: fill.density.max, over: fill.density.over, overTay: fill.density.overTay }, libBefore: fill.libBefore, libAfter: fill.libAfter, deletedModels: fill.deletedModels });
  const canh = await (await fetch(`${base}/api/du-an/songkhoai/canh`)).json();
  const lib = new Map(canh.thuVien.map(a => [a.id, a]));
  check(JSON.stringify(canh.congTrinh.filter(c => c.thuocTinh?.nguon !== NGUON).map(c => c.id).sort()) === JSON.stringify(untaggedBefore), `chỗ đặt tay còn nguyên (${untaggedBefore.length})`);
  check(origBefore.every(id => lib.has(id)), `mẫu gốc còn đủ (${origBefore.length})`);
  check(!canh.thuVien.some(a => a.ten.includes(' · ') && /^Xưởng mẫu/.test(a.ten)), 'không còn phần "Xưởng mẫu · … (demo)" trong thư viện');
  const blocks = canh.congTrinh.filter(c => c.thuocTinh?.nguon === NGUON && /^khoi:/.test(c.thuocTinh.quyTac || ''));
  const cnLots = canh.lo.filter(l => /^CN-/.test(l.ma));
  const skipped = new Set(s.boQua.map(b => b.ma));
  const perLot = cnLots.map(l => ({ ma: l.ma, n: blocks.filter(b => b.lo?.[0] === l.id).length }));
  const bad = perLot.filter(p => (skipped.has(p.ma) ? p.n !== 0 : p.n !== 1));
  check(bad.length === 0, `mỗi lô CN đúng 1 khối (trừ lô bỏ qua có lý do: ${[...skipped].join(', ') || 'không'}; sai: ${bad.map(b => `${b.ma}=${b.n}`).join(', ') || 'không'})`);
  const covs = fill.blocks.map(b => b.coverage);
  const handLots = new Set(fill.blocks.filter(b => b.hand).map(b => b.ma));
  const covBad = fill.blocks.filter(b => !handLots.has(b.ma) && (b.coverage < 0.3 || b.coverage > 0.56));
  check(covBad.length === 0, `phủ mỗi khối trong [0,30; 0,56] trừ lô có công trình đặt tay (min ${Math.min(...covs).toFixed(3)}, max ${Math.max(...covs).toFixed(3)}; sai: ${covBad.map(b => b.ma).join(', ') || 'không'})`);
  check(fill.density.over.length === 0, `không lô nào vượt chỉ tiêu mật độ do chỗ đặt demo (${fill.density.over.join(', ') || 'không'})`);
  check(trees >= 2000 && trees <= 4000, `cây 2000–4000: ${trees}`);
  check(s.den === 0, 'không cột đèn mặc định');

  // ===== 2. trang, mặc định nền Sơ đồ (chặn mạng ngoài) =====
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
    await page.waitForFunction(() => { const st = window.saban.layer.stats(); return st.loading === 0 && Object.values(st.instanced).every(g => g.state !== 'loading'); }, null, { timeout: 240_000 });
    await page.evaluate(() => new Promise(r => { let k = 0; const f = () => (++k >= 3 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
    return { page, blocked, tReady, tStable: Date.now() - tGo };
  };
  const settle = page => page.evaluate(() => new Promise(r => { let k = 0; const f = () => (++k >= 4 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
  const shot = (page, name) => page.screenshot({ path: path.join(OUT, name), timeout: 180_000 });
  // đọc điểm ảnh khung vẽ thật tại toạ độ client (vẽ lại cảnh rồi readPixels trong cùng lượt JS)
  const pixels = (page, pts) => page.evaluate(pts => {
    const st = window.saban.stage, r = st.renderer, gl = r.getContext(), cv = r.domElement, rect = cv.getBoundingClientRect();
    r.render(st.scene, st.camera);
    return pts.map(([x, y]) => { const px = new Uint8Array(4); gl.readPixels(Math.floor(((x - rect.left) * cv.width) / rect.width), Math.floor(cv.height - ((y - rect.top) * cv.height) / rect.height), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return [...px]; });
  }, pts);
  const screenOf = (page, x, y) => page.evaluate(([x, y]) => {
    const st = window.saban.stage, v = st.camera.position.clone().set(x, 0, -y).project(st.camera), r = st.renderer.domElement.getBoundingClientRect();
    return Math.abs(v.x) < 0.98 && Math.abs(v.y) < 0.98 && v.z < 1 ? [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height] : null;
  }, [x, y]);
  const view = (page, x, y, d, tilt, az) => page.evaluate(([x, y, d, tilt, az]) => {
    const st = window.saban.stage; st._fly?.done();
    st.controls.target.set(x, 0, -y);
    st.camera.position.set(x + d * Math.sin(tilt) * Math.sin(az), d * Math.cos(tilt), -y + d * Math.sin(tilt) * Math.cos(az));
    st.camera.lookAt(x, 0, -y); st.controls.update();
  }, [x, y, d, tilt, az]);

  console.log('== nền Sơ đồ (mặc định) ==');
  {
    const { page, tReady, tStable } = await openPage('', { offline: true });
    await settle(page);
    const st = await page.evaluate(() => ({
      calls: window.saban.stage.renderer.info.render.calls, tris: window.saban.stage.renderer.info.render.triangles,
      setPlacementsMs: window.saban.timing?.setPlacementsMs, n: window.saban.state.cts.length, stats: window.saban.layer.stats(),
      nen: window.saban.nen, note: !document.getElementById('demo-note').hidden, noteText: document.getElementById('demo-note').textContent,
      attrHidden: document.getElementById('nen-attr').hidden, flat: window.saban.built.flatStats,
    }));
    Object.assign(report, { tReady, tStable, calls: st.calls, tris: st.tris, setPlacementsMs: st.setPlacementsMs, shown: st.n, flat: st.flat });
    console.log(`  /canh→sẵn sàng ${tReady} ms, mọi mẫu nạp + khung ổn định ${tStable} ms, setPlacements ${st.setPlacementsMs?.toFixed(0)} ms; lệnh vẽ ${st.calls}, tam giác ${st.tris}; mặt đường/nước ${st.flat?.ms} ms`);
    check(st.nen === 'so-do', 'mặc định (không ?nen) → nền Sơ đồ');
    check(st.calls < 1500, `lệnh vẽ ở toàn cảnh < 1500: ${st.calls}`);
    check(st.stats.errors === 0, `không mẫu nào lỗi (${st.stats.errors})`);
    check(st.note && /khối nhà dựng tự động theo hình lô/.test(st.noteText) && !/Esri/.test(st.noteText) && st.attrHidden, `dòng ghi chú demo mới, không nhắc Esri khi tắt vệ tinh: "${st.noteText}"`);

    // không vật liệu trong suốt nào trong cảnh (nền, lô, đường, nước, nhà, cây)
    const tr = await page.evaluate(() => {
      const out = [], names = new Set();
      window.saban.stage.model.traverse(o => {
        if (!(o.isMesh || o.isLine || o.isLineSegments) || !o.visible) return;
        let vis = true; for (let p = o.parent; p; p = p.parent) if (!p.visible) vis = false;
        if (!vis) return;
        for (const m of [].concat(o.material || [])) {
          names.add(o.name || o.parent?.name || '?');
          if (m.transparent || m.opacity !== 1) out.push(`${o.name || o.parent?.name}: transparent=${m.transparent} opacity=${m.opacity}`);
        }
      });
      return { bad: [...new Set(out)], n: names.size };
    });
    check(tr.bad.length === 0, `0 vật liệu trong suốt trong cảnh Sơ đồ (${tr.n} nhóm đã duyệt; sai: ${tr.bad.slice(0, 8).join(' | ') || 'không'})`);
    report.transparent = tr.bad;

    // toàn cảnh: cùng họ góc nhìn với ref-tong.png (nghiêng, nhìn về phía Bắc, lệch Tây — bản tham chiếu chụp nửa Tây khu)
    await page.evaluate(() => window.saban.built.home());
    await settle(page);
    await shot(page, 'demo2-home.png');
    // khung như ref-tong.png: nửa Tây khu, nhìn từ Nam lên Bắc, nghiêng ~50°
    await view(page, -1500, 0, 2300, 0.9, -0.05);
    await settle(page);
    await shot(page, 'demo2-tong.png');
    await page.evaluate(() => window.saban.built.home());
    await settle(page);

    // màu điểm ảnh: nền trống (ngoài ranh, phía Bắc khu), lô CN, lô nước
    const probes = await page.evaluate(() => {
      const s = window.saban, ll = s.built.localLots, lots = s.canh.lo;
      const i_ = l => lots.indexOf(l);
      const cn = lots.findIndex((l, i) => l.chiTieu?.phanLop === 'DAT_SX_Congnghiep_HT' && ll[i].size > 300);
      const wa = lots.findIndex((l, i) => /DAT_KHAC_(Honuoc|Songsuoi)/.test(l.chiTieu?.phanLop || '') && ll[i].size > 150);
      let maxY = -Infinity, cx = 0; for (const l of ll) if (l.bbox[3] > maxY) { maxY = l.bbox[3]; cx = (l.bbox[0] + l.bbox[2]) / 2; }
      return { cn: { id: lots[cn].id, ma: lots[cn].ma, c: ll[cn].center }, wa: { id: lots[wa].id, ma: lots[wa].ma, c: ll[wa].center }, ground: [cx, maxY + 350] };
    });
    const pts = {};
    for (const [k, xy] of [['ground', probes.ground], ['cn', probes.cn.c], ['wa', probes.wa.c]]) pts[k] = await screenOf(page, xy[0], xy[1]);
    // lô CN: lấy điểm trong lô nhưng ngoài khối (gần cạnh lô): dò vài điểm quanh tâm, chọn điểm màu kem
    const px = await pixels(page, [pts.ground, pts.wa].filter(Boolean));
    report.pixels = { ground: px[0] && hex(px[0]), water: px[1] && hex(px[1]) };
    check(!!pts.ground && near(px[0], rgbOf('#aa9f7f'), 12), `nền trống ≈ #aa9f7f ±12: ${px[0] && hex(px[0])}`);
    const wpx = px[1];
    check(!!pts.wa && wpx && wpx[2] > wpx[0] + 15 && wpx[1] > wpx[0] && near(wpx, rgbOf('#5c8b95'), 25), `lô nước ${probes.wa.ma} xanh xám ≈ #5c8b95: ${wpx && hex(wpx)}`);
    // lô CN: điểm cách cạnh lô 3 m (ngoài khối lùi ≥ 6 m) phía camera
    const cnPt = await page.evaluate(id => {
      const s = window.saban, ll = s.built.localLots.find(l => l.id === id), r = ll.rings[0][0];
      // điểm giữa cạnh Nam nhất, dịch vào trong 3 m
      let best = null;
      for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; if (!best || m[1] < best[1]) best = m; }
      const c = ll.center, L = Math.hypot(c[0] - best[0], c[1] - best[1]);
      return [best[0] + ((c[0] - best[0]) / L) * 3, best[1] + ((c[1] - best[1]) / L) * 3];
    }, probes.cn.id);
    await view(page, cnPt[0], cnPt[1], 260, 0.5, 0);
    await settle(page);
    const cnS = await screenOf(page, cnPt[0], cnPt[1]);
    const [cpx] = await pixels(page, [cnS]);
    report.pixels.cn = hex(cpx);
    check(near(cpx, rgbOf('#e1d5b9'), 20), `lô công nghiệp ${probes.cn.ma} màu kem ≈ #e1d5b9: ${hex(cpx)}`);

    // cận cảnh một lô xưởng (như ref-gan.png): khối theo hình lô, cây viền lô xanh, ranh đỏ
    const gan = await page.evaluate(() => {
      const s = window.saban, lot = s.canh.lo.find(l => l.ma === 'CN-XL-01') || s.canh.lo.find(l => /^CN-XL/.test(l.ma));
      const ll = s.built.localLots.find(l => l.id === lot.id);
      return { ma: lot.ma, c: ll.center, size: ll.size };
    });
    await view(page, gan.c[0], gan.c[1], gan.size * 1.25, 0.95, -0.35);
    await settle(page);
    await shot(page, 'demo2-gan.png');
    report.ganLot = gan.ma;

    // nút giao: điểm chung của nhiều tim đường gần trục chính
    const junction = await page.evaluate(() => {
      const s = window.saban, P = s.built.proj, ends = [];
      for (const f of s.canh.nen.duong.features || []) {
        const g = f.geometry, lines = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
        for (const cs of lines) for (const c of [cs[0], cs[cs.length - 1]]) ends.push(P.toXY(c[0], c[1]));
      }
      let best = null, bn = 0;
      for (const e of ends) { const n = ends.filter(q => Math.hypot(q[0] - e[0], q[1] - e[1]) < 25).length; if (n > bn && Math.abs(e[0]) < 2500) { bn = n; best = e; } }
      return { p: best, n: bn };
    });
    await view(page, junction.p[0], junction.p[1], 330, 0.75, -0.4);
    await settle(page);
    await shot(page, 'demo2-duong.png');
    report.junction = junction;

    // kênh nước cạnh trục chính: lô sông/suối dài nhất
    const nuoc = await page.evaluate(() => {
      const s = window.saban;
      let best = null;
      s.canh.lo.forEach((l, i) => { if (l.chiTieu?.phanLop === 'DAT_KHAC_Songsuoi_HT') { const ll = s.built.localLots[i]; if (!best || ll.size > best.size) best = { ma: l.ma, c: ll.center, size: ll.size }; } });
      return best;
    });
    await view(page, nuoc.c[0], nuoc.c[1], 420, 0.85, 0.3);
    await settle(page);
    await shot(page, 'demo2-nuoc.png');
    report.nuocLot = nuoc.ma;

    // chọn một khối → thẻ "Khối xưởng CN-… (demo)", thuộc tính cao_m; thẻ lô: mật độ ≈ 35–55 %
    const pick = await page.evaluate(() => {
      const s = window.saban, ct = s.state.cts.find(c => /^khoi:M$/.test(c.thuocTinh?.quyTac || '') && /^CN-M/.test(c.thuocTinh.lo));
      return ct ? { id: ct.id, lo: ct.lo[0], ten: ct.ten } : null;
    });
    check(!!pick, 'có khối CN-M');
    if (pick) {
      await page.evaluate(id => { window.saban.layer.select(id); return window.saban.layer.focus(id); }, pick.id);
      await settle(page);
      const card = await page.evaluate(() => ({ open: !document.getElementById('pc-card').hidden, text: document.getElementById('pc-card').innerText }));
      check(card.open && /Khối xưởng CN-M-\d+ \(demo\)/.test(card.text) && /cao_m/.test(card.text), `chọn khối → thẻ "${pick.ten}" có cao_m`);
      // giá trị mật độ tính được (không phải dòng chỉ tiêu "Mật độ XD 70%")
      const lc = await page.evaluate(() => document.querySelector('#lot-card .lc-density__n')?.textContent || '');
      const m = /(\d+(?:,\d+)?)\s*%/.exec(lc);
      const v = m ? Number(m[1].replace(',', '.')) : NaN;
      check(v >= 30 && v <= 56, `thẻ lô: mật độ khối ${v} % trong 30–56 %`);
      report.cardDensity = v;
    }
    await page.close();
  }

  // ===== 3. nền Vệ tinh (tuỳ chọn; cần Internet; bị chặn → trang về Sơ đồ, ghi nhận) =====
  console.log('== nền Vệ tinh ==');
  {
    const { page, blocked } = await openPage('&nen=ve-tinh', { offline: false });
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
    await shot(page, 'demo2-ve-tinh.png');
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
