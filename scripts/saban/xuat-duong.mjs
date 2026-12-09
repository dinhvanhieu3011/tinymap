#!/usr/bin/env node
// Xuất ảnh CHỈ có đường + mặt nước của sa bàn (nền trắng, không nhà/cây) để người dùng vẽ lại; kèm tệp định vị.
//   node scripts/saban/xuat-duong.mjs [--may-chu http://127.0.0.1:8090] [--du-an songkhoai] [--ra tests/out/duong-ve] [--px-m 0.5] [--khong-lo]
// Ra: duong-nuoc.png (cả khu), duong-nuoc-xem.png (thu nhỏ), duong-nuoc.json (px ↔ mét cục bộ ↔ lon/lat).
// Trục ảnh: x Đông → phải, y Bắc → lên. Mét cục bộ = phép chiếu dự án quanh `goc`.
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { buildEngineModel } from '../../src/saban/engine-model.js';
import { makeEllipsoidProjection } from '../../src/saban/proj.js';
import { lotToLocal } from '../../src/saban/lots.js';

const { values: o } = parseArgs({ options: {
  'may-chu': { type: 'string', default: 'http://127.0.0.1:8090' }, 'du-an': { type: 'string', default: 'songkhoai' },
  ra: { type: 'string', default: 'tests/out/duong-ve' }, 'px-m': { type: 'string', default: '0.5' }, 'khong-lo': { type: 'boolean', default: false },
} });
const r = await fetch(new URL(`/api/du-an/${encodeURIComponent(o['du-an'])}/canh`, o['may-chu']));
if (!r.ok) throw new Error(`GET /canh: HTTP ${r.status}`);
const canh = await r.json();
const M = buildEngineModel(canh, { surveyed: null, density: 0 });
const proj = makeEllipsoidProjection(canh.duAn.goc.lat, canh.duAn.goc.lon);

// khung: ranh khu + lề 150 m
const ranh = (canh.nen.ranh?.coordinates || []).flat(2).map(c => proj.toXY(c[0], c[1]));
const all = ranh.concat(M.osm.roads.flatMap(x => x.pts));
const lề = 150;
const box = [Math.floor(Math.min(...all.map(p => p[0])) - lề), Math.floor(Math.min(...all.map(p => p[1])) - lề), Math.ceil(Math.max(...all.map(p => p[0])) + lề), Math.ceil(Math.max(...all.map(p => p[1])) + lề)];
const k = 1 / Number(o['px-m']); // px / m
const W = Math.round((box[2] - box[0]) * k), H = Math.round((box[3] - box[1]) * k);
const P = ([x, y]) => `${((x - box[0]) * k).toFixed(1)},${((box[3] - y) * k).toFixed(1)}`;
const path_ = (rings) => rings.map(r => 'M' + r.map(P).join('L') + 'Z').join('');

let s = `<rect width="${W}" height="${H}" fill="#ffffff"/>`;
if (!o['khong-lo']) {
  for (const l of canh.lo) for (const part of lotToLocal(l, proj).rings) s += `<path d="${path_(part)}" fill="none" stroke="#c8c8c8" stroke-width="1" fill-rule="evenodd"/>`;
}
s += `<path d="${path_((canh.nen.ranh?.coordinates || []).flatMap(poly => poly.map(rg => rg.map(c => proj.toXY(c[0], c[1])))))}" fill="none" stroke="#9a9a9a" stroke-width="2" stroke-dasharray="14 8"/>`;
for (const w of M.osm.waterAreas) s += `<path d="${path_(w.rings)}" fill="#3a8fd8" fill-rule="evenodd"/>`;
for (const rd of M.osm.roads) s += `<polyline points="${rd.pts.map(P).join(' ')}" fill="none" stroke="#303030" stroke-width="${(rd.width * k).toFixed(1)}" stroke-linejoin="round"/>`;
for (const j of M.osm.junctions) if (j.rings) s += `<path d="${path_(j.rings)}" fill="#303030" fill-rule="evenodd"/>`;
// lưới 500 m + nhãn để đối chiếu toạ độ
for (let x = Math.ceil(box[0] / 500) * 500; x <= box[2]; x += 500) s += `<line x1="${((x - box[0]) * k).toFixed(1)}" y1="0" x2="${((x - box[0]) * k).toFixed(1)}" y2="${H}" stroke="#e08080" stroke-width="1" stroke-opacity="0.6"/><text x="${((x - box[0]) * k + 4).toFixed(1)}" y="16" font-size="16" font-family="Arial" fill="#c04040">x${x}</text>`;
for (let y = Math.ceil(box[1] / 500) * 500; y <= box[3]; y += 500) s += `<line x1="0" y1="${((box[3] - y) * k).toFixed(1)}" x2="${W}" y2="${((box[3] - y) * k).toFixed(1)}" stroke="#e08080" stroke-width="1" stroke-opacity="0.6"/><text x="4" y="${((box[3] - y) * k - 4).toFixed(1)}" font-size="16" font-family="Arial" fill="#c04040">y${y}</text>`;

await fs.mkdir(o.ra, { recursive: true });
const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${s}</svg>`);
const out = path.join(o.ra, 'duong-nuoc.png');
await sharp(svg, { limitInputPixels: false }).png().toFile(out);
await sharp(out, { limitInputPixels: false }).resize({ width: 2400 }).png().toFile(path.join(o.ra, 'duong-nuoc-xem.png'));
const lonlat = ([x, y]) => proj.toLL(x, y);
await fs.writeFile(path.join(o.ra, 'duong-nuoc.json'), JSON.stringify({
  ghiChu: 'px = ((x - box[0]) * pxPerM, (box[3] - y) * pxPerM); x Đông, y Bắc, mét cục bộ quanh goc',
  duAn: o['du-an'], goc: canh.duAn.goc, box, pxPerM: k, rong: W, cao: H,
  goc_tren_trai_lonlat: lonlat([box[0], box[3]]), goc_duoi_phai_lonlat: lonlat([box[2], box[1]]),
  mau: { duong: '#303030', nuoc: '#3a8fd8', ranhKhu: '#9a9a9a nét đứt', lo: '#c8c8c8', luoi500m: '#e08080' },
  soLieu: { duong: M.osm.roads.length, nganGiao: M.osm.junctions.length, nuoc: M.osm.waterAreas.length },
}, null, 2));
console.log(`${out} ${W}x${H}px, ${o['px-m']} m/px, đường ${M.osm.roads.length}, nước ${M.osm.waterAreas.length}`);
