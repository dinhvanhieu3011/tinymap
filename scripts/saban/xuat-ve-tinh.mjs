#!/usr/bin/env node
// Xuất ảnh vệ tinh Esri z18 phủ khu (cùng khung với xuat-duong.mjs) để vẽ đè đường/nước; kèm bản có đường-nước hiện tại phủ mờ.
//   node scripts/saban/xuat-ve-tinh.mjs [--may-chu ...] [--du-an songkhoai] [--ra tests/out/duong-ve] [--z 18]
// --nen <ảnh>: dùng ảnh có sẵn (cùng khung, vd ghép từ Apple) thay cho ô Esri; --ten: tiền tố tệp ra. Ra: ve-tinh.jpg (sạch), ve-tinh-hien-tai.jpg (đường đen, nước xanh phủ), ve-tinh-xem.jpg (thu nhỏ), ve-tinh.json (px ↔ lon/lat).
// Lưới ảnh = Web Mercator z: pixel toàn cầu (X, Y) = lonLatToPixel(lon, lat, z); pixel ảnh = (X − gx0, Y − gy0).
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { tile } from './lo-anh/anh.mjs';
import { lonLatToPixel } from './mau-mai-lib.mjs';
import { buildEngineModel } from '../../src/saban/engine-model.js';
import { makeEllipsoidProjection } from '../../src/saban/proj.js';

const { values: o } = parseArgs({ options: {
  'may-chu': { type: 'string', default: 'http://127.0.0.1:8090' }, 'du-an': { type: 'string', default: 'songkhoai' },
  ra: { type: 'string', default: 'tests/out/duong-ve' }, z: { type: 'string', default: '18' },
  nen: { type: 'string' }, ten: { type: 'string', default: 've-tinh' },
} });
const z = Number(o.z);
const canh = await (await fetch(new URL(`/api/du-an/${encodeURIComponent(o['du-an'])}/canh`, o['may-chu']))).json();
const M = buildEngineModel(canh, { surveyed: null, density: 0 });
const proj = makeEllipsoidProjection(canh.duAn.goc.lat, canh.duAn.goc.lon);
const ranh = (canh.nen.ranh?.coordinates || []).flat(2).map(c => proj.toXY(c[0], c[1]));
const all = ranh.concat(M.osm.roads.flatMap(x => x.pts));
const le = 150;
const box = [Math.min(...all.map(p => p[0])) - le, Math.min(...all.map(p => p[1])) - le, Math.max(...all.map(p => p[0])) + le, Math.max(...all.map(p => p[1])) + le];
const PX = ([x, y]) => { const [lo, la] = proj.toLL(x, y); return lonLatToPixel(lo, la, z); };
const c = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(PX);
const gx0 = Math.floor(Math.min(...c.map(p => p[0]))), gy0 = Math.floor(Math.min(...c.map(p => p[1])));
const gx1 = Math.ceil(Math.max(...c.map(p => p[0]))), gy1 = Math.ceil(Math.max(...c.map(p => p[1])));
const tx0 = Math.floor(gx0 / 256), tx1 = Math.floor(gx1 / 256), ty0 = Math.floor(gy0 / 256), ty1 = Math.floor(gy1 / 256);
const nx = tx1 - tx0 + 1, ny = ty1 - ty0 + 1;
const W = gx1 - gx0, H = gy1 - gy0;
await fs.mkdir(o.ra, { recursive: true });
let base, f1 = path.join(o.ra, o.ten + '.jpg');
if (o.nen) {
  const m = await sharp(o.nen, { limitInputPixels: false }).metadata();
  if (m.width !== W || m.height !== H) throw new Error(`--nen phải đúng ${W}x${H}, có ${m.width}x${m.height}`);
  base = () => sharp(o.nen, { limitInputPixels: false });
} else {
console.log(`z${z}: ${gx1 - gx0}x${gy1 - gy0}px, ${nx}x${ny}=${nx * ny} ô`);
const jobs = []; for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) jobs.push([tx, ty]);
const comps = []; let miss = 0, done = 0, next = 0;
await Promise.all(Array.from({ length: 6 }, async () => {
  while (next < jobs.length) {
    const [tx, ty] = jobs[next++];
    let b = null;
    for (let t = 0; t < 3 && !b; t++) { try { b = await tile(z, tx, ty); } catch {} }
    if (b) comps.push({ input: b, left: (tx - tx0) * 256, top: (ty - ty0) * 256 }); else miss++;
    if (++done % 200 === 0) console.log(`  ${done}/${jobs.length}`);
  }
}));
console.log(`thiếu ${miss} ô`);
const { data: mosaic, info: mi } = await sharp({ create: { width: nx * 256, height: ny * 256, channels: 3, background: '#000' }, limitInputPixels: false })
  .composite(comps).removeAlpha().raw().toBuffer({ resolveWithObject: true });
base = () => sharp(mosaic, { raw: { width: mi.width, height: mi.height, channels: mi.channels }, limitInputPixels: false }).extract({ left: gx0 - tx0 * 256, top: gy0 - ty0 * 256, width: W, height: H });
await base().jpeg({ quality: 88 }).toFile(f1);
}

// bản có đường + nước hiện tại phủ lên (đường đen mờ, nước xanh mờ)
const P = ([x, y]) => { const q = PX([x, y]); return `${(q[0] - gx0).toFixed(1)},${(q[1] - gy0).toFixed(1)}`; };
const mpp = 156543.03392 * Math.cos(canh.duAn.goc.lat * Math.PI / 180) / 2 ** z; // m / px
const d = rings => rings.map(r => 'M' + r.map(P).join('L') + 'Z').join('');
let s = '';
for (const w of M.osm.waterAreas) s += `<path d="${d(w.rings)}" fill="#2f80ff" fill-opacity="0.45" fill-rule="evenodd"/>`;
for (const r of M.osm.roads) s += `<polyline points="${r.pts.map(P).join(' ')}" fill="none" stroke="#ff2a2a" stroke-opacity="0.8" stroke-width="${Math.max(2, r.width / mpp).toFixed(1)}" stroke-linejoin="round"/>`;
const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${s}</svg>`);
const f2 = path.join(o.ra, o.ten + '-hien-tai.jpg');
await sharp(await base().jpeg({ quality: 92 }).toBuffer(), { limitInputPixels: false }).composite([{ input: svg, top: 0, left: 0 }]).jpeg({ quality: 88 }).toFile(f2);
await sharp(f1, { limitInputPixels: false }).resize({ width: 3000 }).jpeg({ quality: 85 }).toFile(path.join(o.ra, o.ten + '-xem.jpg'));
await fs.writeFile(path.join(o.ra, o.ten + '.json'), JSON.stringify({
  ghiChu: 'Lưới Web Mercator (EPSG:3857) mức z. Pixel toàn cầu X = (lon+180)/360·256·2^z; Y = (1−ln(tan φ+sec φ)/π)/2·256·2^z. Pixel ảnh = (X−gx0, Y−gy0). Ngược lại: X = px+gx0.',
  duAn: o['du-an'], z, gx0, gy0, rong: W, cao: H, mPerPx: mpp, nguon: 'Esri World Imagery',
  goc: canh.duAn.goc, boxMetCucBo: box,
  trenTrai: proj.toLL(box[0], box[3]), duoiPhai: proj.toLL(box[2], box[1]),
  hienTrai: { mauDuong: 'đỏ', mauNuoc: 'xanh dương', soDuong: M.osm.roads.length, soNuoc: M.osm.waterAreas.length },
}, null, 2));
console.log('xong', f1, `${W}x${H}`, `${mpp.toFixed(3)} m/px`);
