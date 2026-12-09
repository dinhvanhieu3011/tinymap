// Ảnh vệ tinh Esri quanh một lô + lưới mét cục bộ của lô (gốc = trọng tâm lô, x Đông, y Bắc) — để khoanh công trình bằng mắt
// và để kiểm GLB dựng ra (vẽ đáy/khối chồng lên ảnh). Ô ảnh đệm ở tools/cache/esri/<z>/<x>/<y>.jpg (cùng bộ đệm mau-mai-tu-anh.mjs).
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { lonLatToPixel } from '../mau-mai-lib.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CACHE = path.join(ROOT, 'tools/cache/esri');
const URL_T = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

export async function tile(z, x, y) {
  const f = path.join(CACHE, String(z), String(x), `${y}.jpg`);
  if (existsSync(f)) return fs.readFile(f);
  const r = await fetch(URL_T.replace('{z}', z).replace('{x}', x).replace('{y}', y), { headers: { 'User-Agent': 'tinymap-saban/1.0' } });
  if (!r.ok) return null;
  const b = Buffer.from(await r.arrayBuffer());
  await fs.mkdir(path.dirname(f), { recursive: true });
  await fs.writeFile(f, b);
  return b;
}

/**
 * Ảnh nền theo khung [u0, v0, u1, v1] (m) của hệ trục lô: u = trục xoay `truc` độ (ngược kim đồng hồ từ Đông), v ⟂ u; gốc = `org`
 * (cục bộ dự án). Ảnh ra: u sang phải, v lên trên, `k` px/m (lấy mẫu song tuyến từ ô Esri z).
 * → { raw: RGB, w, h, k, toPx([x, y]) (m cục bộ quanh org → px), uv([x, y]) → [u, v], xy([u, v]) → [x, y] }.
 */
export async function nen(proj, org, box, { z = 18, k = 4, truc = 0 } = {}) {
  const c = Math.cos(truc * Math.PI / 180), s = Math.sin(truc * Math.PI / 180);
  const xy = ([u, v]) => [u * c - v * s, u * s + v * c];
  const uv = ([x, y]) => [x * c + y * s, -x * s + y * c];
  const G = p => { const q = xy(p); const [lo, la] = proj.toLL(org[0] + q[0], org[1] + q[1]); return lonLatToPixel(lo, la, z); };
  const cs = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(G);
  const gx0 = Math.floor(Math.min(...cs.map(p => p[0]))) - 2, gy0 = Math.floor(Math.min(...cs.map(p => p[1]))) - 2;
  const gx1 = Math.ceil(Math.max(...cs.map(p => p[0]))) + 2, gy1 = Math.ceil(Math.max(...cs.map(p => p[1]))) + 2;
  const tx0 = Math.floor(gx0 / 256), tx1 = Math.floor(gx1 / 256), ty0 = Math.floor(gy0 / 256), ty1 = Math.floor(gy1 / 256);
  const comps = [];
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
    const b = await tile(z, tx, ty);
    if (b) comps.push({ input: b, left: (tx - tx0) * 256, top: (ty - ty0) * 256 });
  }
  const MW = (tx1 - tx0 + 1) * 256, MH = (ty1 - ty0 + 1) * 256;
  const M = await sharp({ create: { width: MW, height: MH, channels: 3, background: '#000' } }).composite(comps).removeAlpha().raw().toBuffer();
  const w = Math.round((box[2] - box[0]) * k), h = Math.round((box[3] - box[1]) * k);
  const raw = Buffer.alloc(w * h * 3);
  // ánh xạ affine (u, v) → px Mercator (tuyến tính đủ chính xác trong vài trăm mét)
  const P0 = G([box[0], box[3]]), Pu = G([box[0] + 1, box[3]]), Pv = G([box[0], box[3] - 1]);
  const du = [Pu[0] - P0[0], Pu[1] - P0[1]], dv = [Pv[0] - P0[0], Pv[1] - P0[1]];
  const ox = tx0 * 256, oy = ty0 * 256;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const a = (i + 0.5) / k, b = (j + 0.5) / k;
    const X = P0[0] + du[0] * a + dv[0] * b - ox - 0.5, Y = P0[1] + du[1] * a + dv[1] * b - oy - 0.5;
    const x0 = Math.floor(X), y0 = Math.floor(Y), fx = X - x0, fy = Y - y0;
    if (x0 < 0 || y0 < 0 || x0 + 1 >= MW || y0 + 1 >= MH) continue;
    for (let ch = 0; ch < 3; ch++) {
      const q = (yy, xx) => M[(yy * MW + xx) * 3 + ch];
      raw[(j * w + i) * 3 + ch] = Math.round(q(y0, x0) * (1 - fx) * (1 - fy) + q(y0, x0 + 1) * fx * (1 - fy) + q(y0 + 1, x0) * (1 - fx) * fy + q(y0 + 1, x0 + 1) * fx * fy);
    }
  }
  const toPx = p => { const [u, v] = uv(p); return [(u - box[0]) * k, (box[3] - v) * k]; };
  return { raw, w, h, k, toPx, uv, xy, box, truc };
}

/** Màu trung vị (sRGB '#rrggbb') của ảnh trong vành (m cục bộ lô), co vào `inset` m. null nếu ít điểm. */
export function mauTrongVanh(N, ring, inset = 1.5) {
  const px = ring.map(N.toPx);
  const xs = px.map(p => p[0]), ys = px.map(p => p[1]);
  const inside = (x, y, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
  const dSeg = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L)); return Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y); };
  const R = [], G = [], B = [];
  const ins = inset * N.k;
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(N.h - 1, Math.ceil(Math.max(...ys))); y++)
    for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(N.w - 1, Math.ceil(Math.max(...xs))); x++) {
      if (!inside(x + 0.5, y + 0.5, px)) continue;
      let d = Infinity; for (let i = 0; i < px.length; i++) d = Math.min(d, dSeg(x + 0.5, y + 0.5, px[i], px[(i + 1) % px.length]));
      if (d < ins) continue;
      const o = (y * N.w + x) * 3; R.push(N.raw[o]); G.push(N.raw[o + 1]); B.push(N.raw[o + 2]);
    }
  if (R.length < 6) return null;
  const med = a => a.sort((p, q) => p - q)[a.length >> 1];
  return '#' + [med(R), med(G), med(B)].map(v => v.toString(16).padStart(2, '0')).join('');
}

/** SVG lưới mét theo trục u/v của ảnh (mỗi `buoc` m, đậm + nhãn mỗi `dam` m). */
export function luoiSvg(N, box, { buoc = 10, dam = 50 } = {}) {
  let s = '';
  const X = u => ((u - N.box[0]) * N.k).toFixed(1), Y = v => ((N.box[3] - v) * N.k).toFixed(1);
  const st = t => (Math.abs(t % dam) < 1e-6 ? 'stroke="#00e5ff" stroke-width="1.1" stroke-opacity="0.95"' : 'stroke="#00e5ff" stroke-width="0.6" stroke-opacity="0.5"');
  for (let u = Math.ceil(N.box[0] / buoc) * buoc; u <= N.box[2]; u += buoc) s += `<line x1="${X(u)}" y1="0" x2="${X(u)}" y2="${N.h}" ${st(u)}/>`;
  for (let v = Math.ceil(N.box[1] / buoc) * buoc; v <= N.box[3]; v += buoc) s += `<line x1="0" y1="${Y(v)}" x2="${N.w}" y2="${Y(v)}" ${st(v)}/>`;
  const t = (x, y, txt) => `<text x="${x}" y="${y}" font-size="12" font-family="Arial" font-weight="bold" fill="#fff" stroke="#000" stroke-width="3" paint-order="stroke">${txt}</text>`;
  for (let u = Math.ceil(N.box[0] / dam) * dam; u <= N.box[2]; u += dam) { s += t(+X(u) + 2, 13, u); s += t(+X(u) + 2, N.h - 3, u); }
  for (let v = Math.ceil(N.box[1] / dam) * dam; v <= N.box[3]; v += dam) { s += t(2, +Y(v) - 3, v); s += t(N.w - 30, +Y(v) - 3, v); }
  return s;
}

export const polySvg = (N, ring, st) => `<polygon points="${ring.map(N.toPx).map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}" ${st}/>`;

export async function ghiPng(N, svg, out) {
  const over = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${N.w}" height="${N.h}">${svg}</svg>`);
  await sharp(N.raw, { raw: { width: N.w, height: N.h, channels: 3 } }).composite([{ input: over, top: 0, left: 0 }]).png().toFile(out);
}

/** Ảnh kiểm 3 khung cạnh nhau: ảnh gốc | GLB (đặc) | GLB 50 % chồng ảnh — cùng lưới + ranh lô. */
export async function ghiKiem(N, glbSvg, overSvg, out) {
  const mk = async (svg) => sharp(N.raw, { raw: { width: N.w, height: N.h, channels: 3 } }).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${N.w}" height="${N.h}">${svg}</svg>`), top: 0, left: 0 }]).png().toBuffer();
  const a = await mk(overSvg), b = await mk(`<rect width="${N.w}" height="${N.h}" fill="#000" fill-opacity="0.55"/>${glbSvg}${overSvg}`), c = await mk(`<g opacity="0.5">${glbSvg}</g>${overSvg}`);
  const g = 6;
  await sharp({ create: { width: N.w * 3 + 2 * g, height: N.h, channels: 3, background: '#fff' } })
    .composite([{ input: a, left: 0, top: 0 }, { input: b, left: N.w + g, top: 0 }, { input: c, left: 2 * (N.w + g), top: 0 }]).png().toFile(out);
}

// ───────── nguồn Apple Maps (vệ tinh, thường mới/nét hơn Esri) — CHỈ để tham khảo khi khoanh, không đưa vào sản phẩm ─────────
let appleBr = null;
export async function dongApple() { if (appleBr) { await appleBr.close(); appleBr = null; } }
/**
 * Như nen() nhưng lấy ảnh từ trang Apple Maps (playwright chụp màn hình bản đồ ở khung lô, nắn về hệ u/v).
 * Cache PNG chụp ở tools/cache/apple/<lat>_<lon>_<span>.png (+ .json phép chiếu).
 */
export async function nenApple(proj, org, box, { k = 4, truc = 0, dpr = 2 } = {}) {
  const c = Math.cos(truc * Math.PI / 180), s = Math.sin(truc * Math.PI / 180);
  const xy = ([u, v]) => [u * c - v * s, u * s + v * c];
  const uv = ([x, y]) => [x * c + y * s, -x * s + y * c];
  const LL = p => { const q = xy(p); return proj.toLL(org[0] + q[0], org[1] + q[1]); };
  const cs = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(LL);
  const lo0 = Math.min(...cs.map(p => p[0])), lo1 = Math.max(...cs.map(p => p[0])), la0 = Math.min(...cs.map(p => p[1])), la1 = Math.max(...cs.map(p => p[1]));
  const cLat = (la0 + la1) / 2, cLon = (lo0 + lo1) / 2, sLat = (la1 - la0) * 1.08, sLon = (lo1 - lo0) * 1.08;
  const key = `${cLat.toFixed(6)}_${cLon.toFixed(6)}_${sLat.toFixed(6)}_${sLon.toFixed(6)}_${dpr}`;
  const dir = path.join(ROOT, 'tools/cache/apple');
  const fPng = path.join(dir, key + '.png'), fJs = path.join(dir, key + '.json');
  let shot, meta;
  if (existsSync(fPng) && existsSync(fJs)) { shot = await fs.readFile(fPng); meta = JSON.parse(await fs.readFile(fJs, 'utf8')); }
  else {
    const { chromium } = await import('playwright');
    appleBr ??= await chromium.launch();
    // khung nhìn: tỉ lệ theo khung lô, cạnh dài ~1400 px CSS; chừa 230 px trái (thanh bên) + 60 px phải
    const mx = 1 / Math.cos(cLat * Math.PI / 180);
    const ar = (sLon / mx) / sLat;
    const H = ar >= 1 ? Math.round(1300 / ar) : 1300, Wm = ar >= 1 ? 1300 : Math.round(1300 * ar);
    const page = await appleBr.newPage({ viewport: { width: Wm + 290, height: H + 40 }, deviceScaleFactor: dpr });
    const url = `https://maps.apple.com/frame?map=satellite&center=${cLat}%2C${cLon}&span=${sLat}%2C${sLon}`;
    await page.goto(url, { waitUntil: 'networkidle', timeout: 90000 }).catch(() => {});
    await page.waitForFunction(() => window.mapkit?.maps?.[0], null, { timeout: 30000 });
    // đặt lại vùng cho khít phần nhìn được (phải thanh bên), chờ ô tải xong
    await page.evaluate(({ cLat, cLon, sLat, sLon }) => {
      const mk = window.mapkit, m = mk.maps[0];
      m.padding = new mk.Padding(20, 60, 20, 230);
      m.setRegionAnimated(new mk.CoordinateRegion(new mk.Coordinate(cLat, cLon), new mk.CoordinateSpan(sLat, sLon)), false);
      for (const el of document.querySelectorAll('body *')) { const st = getComputedStyle(el); if ((st.position === 'fixed' || st.position === 'absolute') && !el.closest('.mk-map-view') && el.getBoundingClientRect().width < 500) el.style.visibility = 'hidden'; }
    }, { cLat, cLon, sLat, sLon });
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(6000);
    meta = await page.evaluate(() => {
      const mk = window.mapkit, m = mk.maps[0];
      const r = m.region, pts = [[r.center.latitude, r.center.longitude], [r.center.latitude + r.span.latitudeDelta / 4, r.center.longitude], [r.center.latitude, r.center.longitude + r.span.longitudeDelta / 4]];
      return { ctrl: pts.map(([la, lo]) => { const q = m.convertCoordinateToPointOnPage(new mk.Coordinate(la, lo)); return [lo, la, q.x, q.y]; }), rot: m.rotation };
    });
    shot = await page.screenshot();
    await page.close();
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(fPng, shot); await fs.writeFile(fJs, JSON.stringify(meta));
  }
  const { data: S, info } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const SW = info.width, SH = info.height;
  // affine (lon, lat) → px màn hình (CSS × dpr)
  const [[l0, a0, x0, y0], [, a1, , y1], [l2, , x2]] = meta.ctrl;
  const ky = (y1 - y0) / (a1 - a0), kx = (x2 - x0) / (l2 - l0);
  const scr = ([lo, la]) => [(x0 + (lo - l0) * kx) * dpr, (y0 + (la - a0) * ky) * dpr];
  const w = Math.round((box[2] - box[0]) * k), h = Math.round((box[3] - box[1]) * k);
  const raw = Buffer.alloc(w * h * 3);
  const P0 = scr(LL([box[0], box[3]])), Pu = scr(LL([box[0] + 1, box[3]])), Pv = scr(LL([box[0], box[3] - 1]));
  const du = [Pu[0] - P0[0], Pu[1] - P0[1]], dv = [Pv[0] - P0[0], Pv[1] - P0[1]];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const a = (i + 0.5) / k, b = (j + 0.5) / k;
    const X = P0[0] + du[0] * a + dv[0] * b - 0.5, Y = P0[1] + du[1] * a + dv[1] * b - 0.5;
    const xi = Math.floor(X), yi = Math.floor(Y), fx = X - xi, fy = Y - yi;
    if (xi < 0 || yi < 0 || xi + 1 >= SW || yi + 1 >= SH) continue;
    for (let ch = 0; ch < 3; ch++) {
      const q = (yy, xx) => S[(yy * SW + xx) * 3 + ch];
      raw[(j * w + i) * 3 + ch] = Math.round(q(yi, xi) * (1 - fx) * (1 - fy) + q(yi, xi + 1) * fx * (1 - fy) + q(yi + 1, xi) * (1 - fx) * fy + q(yi + 1, xi + 1) * fx * fy);
    }
  }
  const toPx = p => { const [u, v] = uv(p); return [(u - box[0]) * k, (box[3] - v) * k]; };
  return { raw, w, h, k, toPx, uv, xy, box, truc, nguon: 'apple' };
}

// ───────── nguồn ảnh 360 flycam (tour khảo sát 3DVista, đã hiệu chỉnh vị trí/hướng/độ cao ở tools/out/vr360/hieu_chinh.json) ─────────
// Chiếu mỗi điểm mặt đất (giả định phẳng, cao 0) ngược lên ảnh equirect: tia từ máy bay (cao H) tới điểm → (yaw, pitch) → pixel.
// Nhà cao bị nghiêng ra xa tâm chụp (chụp xiên) — chỉ dùng để nhận dạng / hiểu hình khối, toạ độ đáy vẫn bám ảnh vệ tinh.
const VR = 'E:/Work/tinymap/tinymap/tools/out/vr360';
export async function nen360(proj, org, box, { k = 3, truc = 0, anh = 'Ảnh 4' } = {}) {
  const hc = JSON.parse(await fs.readFile(path.join(VR, 'hieu_chinh.json'), 'utf8'))[anh];
  if (!hc) throw new Error(`không có hiệu chỉnh cho ${anh}`);
  const { data: E, info } = await sharp(path.join(VR, anh.replace(' ', '_') + '.jpg')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const EW = info.width, EH = info.height;
  const c = Math.cos(truc * Math.PI / 180), s = Math.sin(truc * Math.PI / 180);
  const xy = ([u, v]) => [u * c - v * s, u * s + v * c];
  const uv = ([x, y]) => [x * c + y * s, -x * s + y * c];
  const cam = proj.toXY(hc.lon, hc.lat), H = hc.do_cao_m, h0 = hc.heading_yaw0;
  const w = Math.round((box[2] - box[0]) * k), h = Math.round((box[3] - box[1]) * k);
  const raw = Buffer.alloc(w * h * 3);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const q = xy([box[0] + (i + 0.5) / k, box[3] - (j + 0.5) / k]);
    const dx = org[0] + q[0] - cam[0], dy = org[1] + q[1] - cam[1];
    const bearing = Math.atan2(dx, dy) * 180 / Math.PI;              // độ từ Bắc, chiều kim đồng hồ
    const yaw = ((bearing - h0) % 360 + 540) % 360 - 180;           // so với yaw 0 của ảnh
    const pitch = -Math.atan2(H, Math.hypot(dx, dy)) * 180 / Math.PI; // âm = nhìn xuống
    const X = (yaw / 360 + 0.5) * EW - 0.5, Y = (0.5 - pitch / 180) * EH - 0.5;
    const xi = Math.floor(X), yi = Math.floor(Y), fx = X - xi, fy = Y - yi;
    if (yi < 0 || yi + 1 >= EH) continue;
    const x0 = (xi + EW) % EW, x1 = (xi + 1 + EW) % EW;
    for (let ch = 0; ch < 3; ch++) {
      const g = (yy, xx) => E[(yy * EW + xx) * 3 + ch];
      raw[(j * w + i) * 3 + ch] = Math.round(g(yi, x0) * (1 - fx) * (1 - fy) + g(yi, x1) * fx * (1 - fy) + g(yi + 1, x0) * (1 - fx) * fy + g(yi + 1, x1) * fx * fy);
    }
  }
  const toPx = p => { const [u, v] = uv(p); return [(u - box[0]) * k, (box[3] - v) * k]; };
  return { raw, w, h, k, toPx, uv, xy, box, truc, nguon: anh };
}
