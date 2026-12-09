#!/usr/bin/env node
// Ảnh vệ tinh (Apple — mới nhất; --nguon esri) theo CỤM mặt nước quy hoạch, vẽ chồng từng mảng nước có NHÃN khoá
// ('lo:K-45', 'nuoc:12') để khảo sát "nước có thật hay chưa đào". Cụm = lưới ô vuông --o m (mặc định 600) trong ranh khu.
//   node scripts/saban/nuoc/chup-nuoc.mjs --liet-ke                 # in các ô + số mảng nước
//   node scripts/saban/nuoc/chup-nuoc.mjs <ô…> [--o 600] [--k 2]    # ô dạng "i:j" (chỉ số lưới) → tests/out/nuoc/o_i_j.png
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { makeEllipsoidProjection } from '../../../src/saban/proj.js';
import { lotToLocal } from '../../../src/saban/lots.js';
import { pointInRing } from '../../../src/geo.js';
import { nen, nenApple, dongApple, luoiSvg, polySvg, ghiPng } from '../lo-anh/anh.mjs';

const { values: o, positionals } = parseArgs({ allowPositionals: true, options: {
  'may-chu': { type: 'string', default: 'http://127.0.0.1:8090' }, 'du-an': { type: 'string', default: 'songkhoai' },
  o: { type: 'string', default: '600' }, k: { type: 'string', default: '2' }, nguon: { type: 'string', default: 'apple' },
  'liet-ke': { type: 'boolean', default: false }, ra: { type: 'string', default: 'tests/out/nuoc' },
} });
const canh = await (await fetch(`${o['may-chu']}/api/du-an/${o['du-an']}/canh`)).json();
const proj = makeEllipsoidProjection(canh.duAn.goc.lat, canh.duAn.goc.lon);
const S = Number(o.o);
const ranh = (canh.nen.ranh.type === 'Polygon' ? [canh.nen.ranh.coordinates] : canh.nen.ranh.coordinates).map(p => p[0].map(c => proj.toXY(c[0], c[1])));
const items = [];
for (const l of canh.lo) if (/Songsuoi|Honuoc/.test(l.chiTieu?.phanLop || '')) for (const p of lotToLocal(l, proj).rings) items.push({ k: `lo:${l.ma}`, r: p[0] });
(canh.nen.nuoc.features || []).forEach((f, i) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).forEach(poly => items.push({ k: `nuoc:${i}`, r: poly[0].map(c => proj.toXY(c[0], c[1])) })));
for (const it of items) { it.c = [it.r.reduce((a, p) => a + p[0], 0) / it.r.length, it.r.reduce((a, p) => a + p[1], 0) / it.r.length]; it.in = ranh.some(r => pointInRing(it.c[0], it.c[1], r)); }
const cell = it => [Math.floor(it.c[0] / S), Math.floor(it.c[1] / S)];
const cells = new Map();
for (const it of items.filter(i => i.in)) { const key = cell(it).join(':'); (cells.get(key) || cells.set(key, []).get(key)).push(it); }
if (o['liet-ke']) { for (const [k, v] of [...cells].sort()) console.log(k.padEnd(8), String(v.length).padStart(3), 'mảng:', [...new Set(v.map(i => i.k))].join(' ')); process.exit(0); }
await fs.mkdir(o.ra, { recursive: true });
const cols = ['#ff3b30', '#ffcc00', '#34c759', '#00c7ff', '#ff2d92', '#af52de', '#ff9500'];
for (const key of positionals) {
  const [i, j] = key.split(':').map(Number);
  const org = [(i + 0.5) * S, (j + 0.5) * S], half = S / 2 + 40, box = [-half, -half, half, half];
  const N = o.nguon === 'apple' ? await nenApple(proj, org, box, { k: Number(o.k) }) : await nen(proj, org, box, { k: Number(o.k) });
  let svg = luoiSvg(N, box, { buoc: 50, dam: 100 });
  const rel = r => r.map(p => [p[0] - org[0], p[1] - org[1]]);
  const inBox = items.filter(it => Math.abs(it.c[0] - org[0]) < half && Math.abs(it.c[1] - org[1]) < half);
  inBox.forEach((it, n) => {
    const c = cols[n % cols.length];
    svg += polySvg(N, rel(it.r), `fill="${c}" fill-opacity="0.14" stroke="${c}" stroke-width="2"`);
    const q = N.toPx([it.c[0] - org[0], it.c[1] - org[1]]);
    svg += `<text x="${q[0].toFixed(0)}" y="${q[1].toFixed(0)}" font-size="14" font-family="Arial" font-weight="bold" fill="#fff" stroke="#000" stroke-width="3" paint-order="stroke" text-anchor="middle">${it.k}</text>`;
  });
  await ghiPng(N, svg, path.join(o.ra, `o_${i}_${j}.png`));
  console.log(`${key}: ${inBox.length} mảng → ${o.ra}/o_${i}_${j}.png`);
}
await dongApple();
