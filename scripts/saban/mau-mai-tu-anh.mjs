// Màu mái công trình khảo sát lấy từ ẢNH VỆ TINH THẬT (Esri World Imagery) → ghi vào src/assets/songkhoai.json (congtrinh,
// nhom 'nha'): mau_mai = trung vị điểm ảnh trong mái (đáy co 1,5 m, bỏ vành điểm ảnh ngoài cùng), mau_mai_cu = giá trị trước đó,
// nguon_mau = 'Esri World Imagery z18, trung vị điểm ảnh trong mái'.
//   node scripts/saban/mau-mai-tu-anh.mjs [--z 18] [--thu-z19] [--khong-ghi] [--debug "<phần tên nhà>|<…>"]
// Ô ảnh lưu đệm ở tools/cache/esri/<z>/<x>/<y>.jpg (git bỏ qua); tải tuần tự, nghỉ 150 ms giữa các lần tải mạng, ô đã có thì dùng lại.
// Giải mã JPEG bằng Chromium của Playwright (devDependency sẵn có — không thêm gói): createImageBitmap → canvas → getImageData.
// --debug: ghép các ô quanh nhà, vẽ đáy (đỏ) + điểm ảnh lấy mẫu (vàng) → tools/cache/esri/debug-<tên>.png để kiểm phép chiếu.
// Phần thuần (toán ô, chọn điểm ảnh, trung vị): mau-mai-lib.mjs (tests/mau-mai.test.mjs).
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { lonLatToPixel, tilesOf, pixelsInside, metersPerPixel, roofColor, fromHex, isBlueish, TILE } from './mau-mai-lib.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CACHE = path.join(ROOT, 'tools/cache/esri');
const DATA = path.join(ROOT, 'src/assets/songkhoai.json');
const URL_T = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
export const NGUON_MAU = z => `Esri World Imagery z${z}, trung vị điểm ảnh trong mái`;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const stats = { cached: 0, fetched: 0, failed: 0 };

/** Ô (z, x, y) → Buffer JPEG (đệm đĩa trước, mạng sau). null nếu lỗi. */
export async function tileBytes(z, x, y) {
  const f = path.join(CACHE, String(z), String(x), `${y}.jpg`);
  if (existsSync(f)) { stats.cached++; return fs.readFile(f); }
  await sleep(150);
  try {
    const r = await fetch(URL_T.replace('{z}', z).replace('{x}', x).replace('{y}', y), { headers: { 'User-Agent': 'tinymap-saban/1.0 (mau mai)' } });
    if (!r.ok) { stats.failed++; return null; }
    const buf = Buffer.from(await r.arrayBuffer());
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, buf);
    stats.fetched++;
    return buf;
  } catch { stats.failed++; return null; }
}

/** Bộ giải mã JPEG trong Chromium (headless). decode(buf) → { w, h, rgb: Uint8Array (RGB) }. */
export async function makeDecoder() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent('<html><body></body></html>');
  const decode = async buf => {
    const b64 = await page.evaluate(async src => {
      const bin = Uint8Array.from(atob(src), c => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bin], { type: 'image/jpeg' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      const cv = new OffscreenCanvas(bmp.width, bmp.height), g = cv.getContext('2d');
      g.drawImage(bmp, 0, 0);
      const d = g.getImageData(0, 0, bmp.width, bmp.height).data, out = new Uint8Array(bmp.width * bmp.height * 3);
      for (let i = 0, j = 0; i < d.length; i += 4, j += 3) { out[j] = d[i]; out[j + 1] = d[i + 1]; out[j + 2] = d[i + 2]; }
      let s = ''; for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
      return bmp.width + ',' + bmp.height + ',' + btoa(s);
    }, buf.toString('base64'));
    const [w, h, data] = b64.split(',');
    return { w: +w, h: +h, rgb: new Uint8Array(Buffer.from(data, 'base64')) };
  };
  /** Ảnh PNG kiểm tra: lưới ô (tx0..tx1, ty0..ty1) đã giải mã, vẽ vành đỏ + điểm vàng (toạ độ điểm ảnh trong khung). */
  const debugPng = async (tiles, cols, rows, ring, pts) => {
    const b64 = await page.evaluate(async ({ tiles, cols, rows, ring, pts, T }) => {
      const cv = new OffscreenCanvas(cols * T, rows * T), g = cv.getContext('2d');
      for (const t of tiles) {
        if (!t.b64) continue;
        const bin = Uint8Array.from(atob(t.b64), c => c.charCodeAt(0));
        g.drawImage(await createImageBitmap(new Blob([bin], { type: 'image/jpeg' })), t.i * T, t.j * T);
      }
      g.fillStyle = 'rgba(255,230,0,0.95)';
      for (const [x, y] of pts) if (x % 8 === 0 && y % 8 === 0) g.fillRect(x, y, 1, 1); // lưới thưa: vẫn thấy màu mái thật
      g.strokeStyle = '#ff2020'; g.lineWidth = 1; g.beginPath();
      ring.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.stroke();
      const blob = await cv.convertToBlob({ type: 'image/png' });
      const a = new Uint8Array(await blob.arrayBuffer());
      let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
      return btoa(s);
    }, { tiles, cols, rows, ring, pts, T: TILE });
    return Buffer.from(b64, 'base64');
  };
  return { decode, debugPng, page, close: () => browser.close() };
}

/** Ô giữ chỗ "Map data not yet available" (xám đều): độ lệch chuẩn độ chói rất nhỏ. */
export function isPlaceholder({ rgb }) {
  let s = 0, s2 = 0; const n = rgb.length / 3;
  for (let i = 0; i < rgb.length; i += 3) { const l = (rgb[i] + rgb[i + 1] + rgb[i + 2]) / 3; s += l; s2 += l * l; }
  return Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2)) < 6;
}

const ringOf = g => (g?.type === 'Polygon' ? g.coordinates[0] : g?.type === 'MultiPolygon' ? g.coordinates[0][0] : null);
const slug = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 60);

async function main() {
  const argv = process.argv.slice(2);
  const arg = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  let z = Number(arg('--z') || 18);
  const write = !argv.includes('--khong-ghi');
  const text = await fs.readFile(DATA, 'utf8');
  const data = JSON.parse(text);
  const all = data.congtrinh;
  const nha = all.filter(f => f.properties?.nhom === 'nha' && ringOf(f.geometry));
  console.log(`${nha.length} công trình khảo sát (nhom 'nha') trong ${path.relative(ROOT, DATA)}`);
  const dec = await makeDecoder();
  const decoded = new Map(); // `${z}/${x}/${y}` → { w, h, rgb } | null
  const getTile = async (zz, x, y) => {
    const k = `${zz}/${x}/${y}`;
    if (!decoded.has(k)) { const b = await tileBytes(zz, x, y); decoded.set(k, b ? await dec.decode(b) : null); }
    return decoded.get(k);
  };
  try {
    if (argv.includes('--thu-z19')) {
      // thử z19 tại nhà đầu tiên: ô giữ chỗ → dùng z18
      const [lon, lat] = ringOf(nha[0].geometry)[0];
      const [px, py] = lonLatToPixel(lon, lat, 19);
      const t = await getTile(19, Math.floor(px / TILE), Math.floor(py / TILE));
      console.log(`thử z19: ${!t ? 'không tải được' : isPlaceholder(t) ? 'ô giữ chỗ "Map data not yet available" — dùng z18' : 'có ảnh — dùng z19'}`);
      if (t && !isPlaceholder(t)) z = 19;
    }
    // tải trước mọi ô cần (tuần tự)
    const need = new Set();
    for (const f of nha) for (const [tx, ty] of tilesOf(ringOf(f.geometry).map(([lo, la]) => lonLatToPixel(lo, la, z)), 2)) need.add(`${tx},${ty}`);
    console.log(`cần ${need.size} ô z${z}…`);
    for (const k of need) { const [tx, ty] = k.split(',').map(Number); await getTile(z, tx, ty); }
    console.log(`ô ảnh: ${stats.cached} có sẵn trong đệm, ${stats.fetched} tải mới, ${stats.failed} lỗi`);
    const placeholders = [...decoded.values()].filter(t => t && isPlaceholder(t)).length;
    if (placeholders) console.log(`cảnh báo: ${placeholders} ô là ô giữ chỗ (không có ảnh)`);

    const getPixel = (ix, iy) => {
      const t = decoded.get(`${z}/${Math.floor(ix / TILE)}/${Math.floor(iy / TILE)}`);
      if (!t || isPlaceholder(t)) return null;
      const x = ix - Math.floor(ix / TILE) * TILE, y = iy - Math.floor(iy / TILE) * TILE, o = (y * t.w + x) * 3;
      return [t.rgb[o], t.rgb[o + 1], t.rgb[o + 2]];
    };

    const rows = [];
    for (const f of nha) {
      const p = f.properties, ring = ringOf(f.geometry);
      const r = roofColor(ring, z, getPixel, { insetM: 1.5 });
      const cu = p.mau_mai_cu ?? p.mau_mai ?? null;
      rows.push({ f, ten: p.ten || '(không tên)', lo: p.lo || '', cu, moi: r?.hex ?? null, n: r?.n ?? 0, inset: r?.insetM ?? null });
    }
    const w = Math.min(58, Math.max(...rows.map(r => r.ten.length)));
    console.log(`\n${'Tên'.padEnd(w)}  ${'Lô'.padEnd(9)} cũ       → mới      điểm ảnh  co(m)`);
    for (const r of rows) console.log(`${r.ten.slice(0, w).padEnd(w)}  ${r.lo.padEnd(9)} ${String(r.cu).padEnd(8)} → ${String(r.moi ?? '(không đủ điểm)').padEnd(8)} ${String(r.n).padStart(7)}  ${r.inset ?? ''}`);
    const blueNamed = rows.filter(r => /xanh dương/i.test(r.ten));
    const blueOk = blueNamed.filter(r => r.moi && isBlueish(fromHex(r.moi)));
    const blueAll = rows.filter(r => r.moi && isBlueish(fromHex(r.moi)));
    console.log(`\nTổng ${rows.length} nhà, ${rows.filter(r => r.moi).length} có màu mới; xanh dương (B trội): ${blueAll.length}. Tên có "xanh dương": ${blueNamed.length}, ra xanh dương: ${blueOk.length}.`);
    for (const r of blueNamed) console.log(`  ${r.ten}: ${r.moi} ${r.moi && isBlueish(fromHex(r.moi)) ? 'ĐẠT' : 'KHÔNG xanh dương — kiểm phép chiếu (--debug)'}`);

    const dbg = arg('--debug');
    if (dbg) {
      const keys = dbg.toLowerCase().split('|');
      for (const r of rows.filter(x => keys.some(k => x.ten.toLowerCase().includes(k))).slice(0, 8)) {
        const ringPx = ringOf(r.f.geometry).map(([lo, la]) => lonLatToPixel(lo, la, z));
        const ts = tilesOf(ringPx, 24);
        const tx0 = Math.min(...ts.map(t => t[0])), ty0 = Math.min(...ts.map(t => t[1]));
        const cols = Math.max(...ts.map(t => t[0])) - tx0 + 1, rws = Math.max(...ts.map(t => t[1])) - ty0 + 1;
        const tiles = [];
        for (const [tx, ty] of ts) { const b = await tileBytes(z, tx, ty); tiles.push({ i: tx - tx0, j: ty - ty0, b64: b ? b.toString('base64') : null }); }
        const lat = ringOf(r.f.geometry)[0][1];
        const pts = pixelsInside(ringPx, r.inset / metersPerPixel(lat, z)).map(([x, y]) => [x - tx0 * TILE, y - ty0 * TILE]);
        const out = path.join(CACHE, `debug-${slug(r.ten)}.png`);
        await fs.writeFile(out, await dec.debugPng(tiles, cols, rws, ringPx.map(([x, y]) => [x - tx0 * TILE, y - ty0 * TILE]), pts));
        console.log(`ảnh kiểm: ${path.relative(ROOT, out)} (${r.ten})`);
      }
    }

    if (write) {
      let changed = 0;
      for (const r of rows) {
        if (!r.moi) continue;
        const p = r.f.properties;
        // giữ thứ tự khoá: mau_mai tại chỗ, thêm mau_mai_cu + nguon_mau ngay sau
        const next = {};
        for (const [k, v] of Object.entries(p)) {
          if (k === 'mau_mai_cu' || k === 'nguon_mau') continue;
          next[k] = k === 'mau_mai' ? r.moi : v;
          if (k === 'mau_mai') { next.mau_mai_cu = r.cu; next.nguon_mau = NGUON_MAU(z); }
        }
        if (!('mau_mai' in next)) Object.assign(next, { mau_mai: r.moi, mau_mai_cu: null, nguon_mau: NGUON_MAU(z) });
        if (JSON.stringify(next) !== JSON.stringify(p)) changed++;
        r.f.properties = next;
      }
      // chỉ thay đoạn congtrinh trong tệp (phần còn lại giữ nguyên từng byte, vd. "42.0")
      const oldSeg = JSON.stringify(JSON.parse(text).congtrinh);
      if (!text.includes(oldSeg)) throw new Error('không tìm thấy đoạn congtrinh nguyên văn trong tệp — không ghi');
      await fs.writeFile(DATA, text.replace(oldSeg, () => JSON.stringify(all)));
      console.log(`\nđã ghi ${changed} nhà vào ${path.relative(ROOT, DATA)}`);
    }
  } finally {
    await dec.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(e => { console.error('lỗi:', e?.message ?? e); process.exit(1); });
}
