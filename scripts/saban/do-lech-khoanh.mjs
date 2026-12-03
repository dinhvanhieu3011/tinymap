// ĐO ĐỘ LỆCH đáy công trình khoanh tay (src/assets/songkhoai.json → congtrinh) so với ảnh vệ tinh Esri z18 (ô lưu đệm
// tools/cache/esri/18/x/y.jpg — cùng bộ đệm với mau-mai-tu-anh.mjs; thiếu thì tải).
//   node scripts/saban/do-lech-khoanh.mjs [--z 18] [--tam 12] [--anh lech-] [--lo-shp data/du-an/songkhoai/lo.json] [--json out.json]
// Mỗi nhà: dò dịch chuyển (dx Đông, dy Bắc, mét) trong cửa sổ ±tam m (bước 1 m) làm cực đại điểm tương phản dọc cạnh vành
// (do-lech-lib.mjs edgeScore); in bảng, trung vị + độ tản toàn cục; ảnh kiểm tests/out/<anh>*.png: vành gốc ĐỎ, vành dời theo kết quả
// dò XANH LÁ (chỉ vẽ khi dò tin cậy). --lo-shp: đo cùng cách cho lô SHP (mặt nước, hạ tầng) — mốc kiểm lớp ảnh với dữ liệu SHP.
// Không ghi gì vào dữ liệu (chỉ đọc); áp dịch chuyển: xem --ap-dung trong README/báo cáo (scripts/saban/ap-lech-khoanh.mjs).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tileBytes, makeDecoder, isPlaceholder } from './mau-mai-tu-anh.mjs';
import { lonLatToPixel, metersPerPixel, tilesOf, TILE } from './mau-mai-lib.mjs';
import { searchShift, searchRegion, decide, robustShift } from './do-lech-lib.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OUT = path.join(ROOT, 'tests/out');

const ringOf = g => (g?.type === 'Polygon' ? g.coordinates[0] : g?.type === 'MultiPolygon' ? g.coordinates[0][0] : null);

export async function measure({ z = 18, rangeM = 12, features, lots = [], log = console.log, debugPrefix = null, onlyOk = false, nhom = 'nha' } = {}) {
  const dec = await makeDecoder();
  const decoded = new Map();
  const getTile = async (x, y) => {
    const k = `${x}/${y}`;
    if (!decoded.has(k)) { const b = await tileBytes(z, x, y); const t = b ? await dec.decode(b) : null; decoded.set(k, t && !isPlaceholder(t) ? t : null); }
    return decoded.get(k);
  };
  const getPixel = (ix, iy) => {
    const t = decoded.get(`${Math.floor(ix / TILE)}/${Math.floor(iy / TILE)}`);
    if (!t) return null;
    const x = ix - Math.floor(ix / TILE) * TILE, y = iy - Math.floor(iy / TILE) * TILE, o = (y * t.w + x) * 3;
    return [t.rgb[o], t.rgb[o + 1], t.rgb[o + 2]];
  };
  const items = [
    ...features.map(f => ({ kind: 'khoanh', ten: f.properties?.ten || '(không tên)', nhom: f.properties?.nhom, lo: f.properties?.lo || '', ring: ringOf(f.geometry), f })),
    ...lots.map(l => ({ kind: 'shp', ten: l.ma, nhom: l.cat, lo: l.ma, ring: l.ring })),
  ].filter(it => it.ring?.length >= 4);
  try {
    for (const it of items) {
      it.ringPx = it.ring.map(([lo, la]) => lonLatToPixel(lo, la, z));
      const pad = (rangeM + 4) / metersPerPixel(it.ring[0][1], z);
      for (const [tx, ty] of tilesOf(it.ringPx, pad)) await getTile(tx, ty);
    }
    for (const it of items) {
      const lat = it.ring.reduce((s, p) => s + p[1], 0) / it.ring.length, mpp = metersPerPixel(lat, z);
      let per = 0; for (let i = 1; i < it.ringPx.length; i++) per += Math.hypot(it.ringPx[i][0] - it.ringPx[i - 1][0], it.ringPx[i][1] - it.ringPx[i - 1][1]);
      const stepPx = Math.max(1, per / 1500);
      it.r = searchShift(it.ringPx, getPixel, { mpp, rangeM, stepM: 1, stepPx });
      it.r2 = searchShift(it.ringPx, getPixel, { mpp, rangeM, stepM: 1, stepPx, dPx: 2.2 });
      it.reg = searchRegion(it.ringPx, getPixel, { mpp, rangeM, stepM: 1 });
      it.d = decide(it.r, it.r2, it.reg);
      it.ok = it.d.ok;
      it.mpp = mpp;
    }
    if (debugPrefix) {
      await drawMosaics(dec, items.filter(it => it.kind === 'khoanh' && (nhom === '*' || it.nhom === nhom) && (!onlyOk || it.ok)), z, debugPrefix, log);
      const shp = items.filter(it => it.kind === 'shp' && /^(HT|K-[0-9]$|K-1[0-9]$|HC)/.test(it.ten));
      if (shp.length) await drawMosaics(dec, shp, z, debugPrefix + 'shp-', log, 60);
    }
  } finally { await dec.close(); }
  return items;
}

/** Ảnh kiểm: mỗi ô một nhà (đệm 18 m), vành gốc đỏ, vành dời xanh lá (khi tin cậy); 24 ô / ảnh. */
async function drawMosaics(dec, list0, z, prefix, log, padM = 18) {
  const CELL = 300, COLS = 6, PER = 24;
  const list = list0.slice().sort((a, b) => b.r.best.score - a.r.best.score);
  const pages = [];
  for (let p = 0; p * PER < list.length; p++) pages.push(list.slice(p * PER, (p + 1) * PER));
  let k = 0;
  for (const pg of pages) {
    const cells = [];
    for (const it of pg) {
      const pad = padM / it.mpp;
      const xs = it.ringPx.map(q => q[0]), ys = it.ringPx.map(q => q[1]);
      const box = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
      const tiles = [];
      for (let ty = Math.floor(box[1] / TILE); ty <= Math.floor(box[3] / TILE); ty++) for (let tx = Math.floor(box[0] / TILE); tx <= Math.floor(box[2] / TILE); tx++) {
        const b = await tileBytes(z, tx, ty); tiles.push({ x: tx * TILE, y: ty * TILE, b64: b ? b.toString('base64') : null });
      }
      const sx = it.d.dx / it.mpp, sy = -it.d.dy / it.mpp;
      cells.push({
        box, tiles, red: it.ringPx, green: it.ok && (it.d.dx || it.d.dy) ? it.ringPx.map(([x, y]) => [x + sx, y + sy]) : null,
        label: `${it.ten.slice(0, 30)}${it.d.by === '2 cạnh' ? ' [2c]' : ''}`, sub: `cạnh ${it.r.best.dx},${it.r.best.dy} vùng ${it.reg ? it.reg.dx + ',' + it.reg.dy : '-'} ×${it.r.gain.toFixed(2)}${it.ok ? ' ✓' : ' ?'}`,
      });
    }
    const png = await dec.page.evaluate(async ({ cells, CELL, COLS }) => {
      const rows = Math.ceil(cells.length / COLS);
      const cv = new OffscreenCanvas(COLS * CELL, rows * (CELL + 30)), g = cv.getContext('2d');
      g.fillStyle = '#111'; g.fillRect(0, 0, cv.width, cv.height);
      const img = async b64 => createImageBitmap(new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type: 'image/jpeg' }));
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i], ox = (i % COLS) * CELL, oy = Math.floor(i / COLS) * (CELL + 30);
        const [x0, y0, x1, y1] = c.box, s = Math.min(CELL / (x1 - x0), CELL / (y1 - y0));
        g.save(); g.beginPath(); g.rect(ox, oy, CELL, CELL); g.clip();
        g.imageSmoothingEnabled = true;
        for (const t of c.tiles) if (t.b64) g.drawImage(await img(t.b64), ox + (t.x - x0) * s, oy + (t.y - y0) * s, 256 * s, 256 * s);
        const ring = (pts, col, w) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); pts.forEach(([x, y], k) => { const X = ox + (x - x0) * s, Y = oy + (y - y0) * s; k ? g.lineTo(X, Y) : g.moveTo(X, Y); }); g.closePath(); g.stroke(); };
        ring(c.red, '#ff2a2a', 1.5);
        if (c.green) ring(c.green, '#3cff5a', 1.5);
        g.restore();
        g.fillStyle = '#eee'; g.font = '12px sans-serif'; g.fillText(c.label, ox + 4, oy + CELL + 12); g.fillStyle = '#9cf'; g.fillText(c.sub, ox + 4, oy + CELL + 26);
      }
      const a = new Uint8Array(await (await cv.convertToBlob({ type: 'image/png' })).arrayBuffer());
      let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
      return btoa(s);
    }, { cells, CELL, COLS });
    const f = path.join(OUT, `${prefix}${++k}.png`);
    await fs.writeFile(f, Buffer.from(png, 'base64'));
    log(`ảnh kiểm: ${path.relative(ROOT, f)} (${pg.length} nhà)`);
  }
}

export function table(items, log = console.log) {
  const w = 46;
  log(`${'Tên'.padEnd(w)} ${'nhóm'.padEnd(8)} ${'Lô'.padEnd(9)} cạnh1(dx,dy) cạnh2(dx,dy) vùng(dx,dy)  ×tăng ×đỉnh  → dx    dy   tin cậy`);
  const f = (a) => (a ? `${a.dx},${a.dy}` : '-').padStart(9);
  for (const it of items) {
    const r = it.r;
    log(`${it.ten.slice(0, w).padEnd(w)} ${String(it.nhom).slice(0, 8).padEnd(8)} ${String(it.lo).slice(0, 9).padEnd(9)} ${f(r.best)}    ${f(it.r2.best)}    ${f(it.reg)}   ${r.gain.toFixed(2).padStart(5)} ${r.peak.toFixed(2).padStart(5)}  ${String(it.d.dx).padStart(5)} ${String(it.d.dy).padStart(5)}  ${it.ok ? 'CÓ' : 'không (' + it.d.why.join('; ') + ')'}`);
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const arg = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const z = Number(arg('--z') || 18), rangeM = Number(arg('--tam') || 12);
  const data = JSON.parse(await fs.readFile(path.join(ROOT, arg('--du-lieu') || 'src/assets/songkhoai.json'), 'utf8'));
  const feats = data.congtrinh.filter(f => ringOf(f.geometry));
  let lots = [];
  const loShp = arg('--lo-shp');
  if (loShp) {
    const j = JSON.parse(await fs.readFile(path.resolve(ROOT, loShp), 'utf8'));
    const re = new RegExp(arg('--lo-loc') || 'Songsuoi|Honuoc|Hatangkhac');
    for (const l of j.lo ?? j) {
      if (!re.test(l.chiTieu?.phanLop || '')) continue;
      const polys = l.geom.type === 'Polygon' ? [l.geom.coordinates] : l.geom.coordinates;
      polys.forEach((p, i) => lots.push({ ma: polys.length > 1 ? `${l.ma}#${i}` : l.ma, cat: (l.chiTieu.phanLop || '').replace(/^DAT_(KHAC_|HTKT_)?/, '').slice(0, 8), ring: p[0] }));
    }
  }
  const items = await measure({ z, rangeM, features: feats, lots, debugPrefix: arg('--anh') ?? 'lech-', onlyOk: argv.includes('--chi-tin-cay'), nhom: arg('--nhom') || 'nha' });
  table(items);
  const groups = [
    ['khoanh — nhà (nhom nha)', items.filter(i => i.kind === 'khoanh' && i.nhom === 'nha')],
    ['khoanh — mặt đất', items.filter(i => i.kind === 'khoanh' && i.nhom !== 'nha')],
    ['lô SHP (mốc)', items.filter(i => i.kind === 'shp')],
  ];
  const summary = {};
  for (const [name, g] of groups) {
    if (!g.length) continue;
    const ok = g.filter(i => i.ok);
    const all = robustShift(g.map(i => i.d)), conf = robustShift(ok.map(i => i.d));
    const zero = ok.filter(i => Math.hypot(i.d.dx, i.d.dy) <= 1).length;
    console.log(`\n${name}: ${g.length} vành, tin cậy ${ok.length}; |dời| ≤ 1 m: ${zero}/${ok.length}`);
    console.log(`  trung vị (mọi vành)   dx ${all.dx} dy ${all.dy}  tản x ${all.sx.toFixed(2)} y ${all.sy.toFixed(2)} → ${all.spread.toFixed(2)} m`);
    console.log(`  trung vị (tin cậy)    dx ${conf.dx} dy ${conf.dy}  tản x ${conf.sx?.toFixed(2)} y ${conf.sy?.toFixed(2)} → ${conf.spread?.toFixed(2)} m`);
    summary[name] = { n: g.length, nTinCay: ok.length, khongLech: zero, tatCa: all, tinCay: conf };
  }
  const jf = arg('--json');
  if (jf) await fs.writeFile(path.resolve(ROOT, jf), JSON.stringify({ z, rangeM, summary, items: items.map(i => ({ kind: i.kind, ten: i.ten, nhom: i.nhom, lo: i.lo, dx: i.d.dx, dy: i.d.dy, ok: i.ok, why: i.d.why, canh1: i.r.best, canh2: i.r2.best, vung: i.reg, s0: i.r.s0, gain: i.r.gain, peak: i.r.peak, atEdge: i.r.atEdge })) }, null, 1));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(e => { console.error('lỗi:', e?.stack ?? e); process.exit(1); });
}
