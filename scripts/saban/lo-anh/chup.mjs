#!/usr/bin/env node
// Ảnh vệ tinh của một lô + lưới mét cục bộ (gốc = trọng tâm lô) để khoanh công trình:
//   node scripts/saban/lo-anh/chup.mjs <MA_LO> [--may-chu http://127.0.0.1:8090] [--ra tests/out/lo-anh] [--le 25] [--spec]
// --nguon 360<số>: ảnh 360 flycam (tour khảo sát, vd. 3604 = 'Ảnh 4'), chiếu xuống mặt đất phẳng — nhà cao bị nghiêng.
// --nguon apple: ảnh Apple Maps (mới/nét hơn Esri — chỉ để THAM KHẢO khi khoanh; màu mái trong GLB vẫn lấy từ Esri).
// --spec: vẽ thêm các vành trong scripts/saban/lo-anh/spec/<MA_LO>.json (kiểm bản khoanh).
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { taiCanh, loTheoMa } from './canh.mjs';
import { nen, nenApple, nen360, dongApple, luoiSvg, polySvg, ghiPng } from './anh.mjs';
import { vanhSpec } from './dung.mjs';

const { values: o, positionals } = parseArgs({ allowPositionals: true, options: {
  'may-chu': { type: 'string', default: 'http://127.0.0.1:8090' }, 'du-an': { type: 'string', default: 'songkhoai' },
  ra: { type: 'string', default: 'tests/out/lo-anh' }, le: { type: 'string', default: '25' }, spec: { type: 'boolean', default: false },
  k: { type: 'string', default: '4' }, nguon: { type: 'string', default: 'esri' }, truc: { type: 'string' }, buoc: { type: 'string', default: '10' }, cat: { type: 'string' }, ten: { type: 'string' }, dam: { type: 'string', default: '50' },
} });
const C = await taiCanh(o['may-chu'], o['du-an']);
await fs.mkdir(o.ra, { recursive: true });
for (const ma of positionals) {
  const L = loTheoMa(C, ma);
  const le = Number(o.le);
  const spec0 = await fs.readFile(`scripts/saban/lo-anh/spec/${ma}.json`, 'utf8').then(JSON.parse, () => null);
  const truc = o.truc != null ? Number(o.truc) : spec0?.truc ?? L.truc;
  const uvLo = L.local.map(p => { const c = Math.cos(truc * Math.PI / 180), s = Math.sin(truc * Math.PI / 180); return [p[0] * c + p[1] * s, -p[0] * s + p[1] * c]; });
  const bb = [Math.min(...uvLo.map(p => p[0])), Math.min(...uvLo.map(p => p[1])), Math.max(...uvLo.map(p => p[0])), Math.max(...uvLo.map(p => p[1]))];
  const box = o.cat ? o.cat.split(",").map(Number) : [bb[0] - le, bb[1] - le, bb[2] + le, bb[3] + le].map(v => Math.round(v));
  const N = o.nguon === 'apple' ? await nenApple(C.proj, L.org, box, { k: Number(o.k), truc })
    : o.nguon.startsWith('360') ? await nen360(C.proj, L.org, box, { k: Number(o.k), truc, anh: 'Ảnh ' + (o.nguon.slice(3) || '4') })
    : await nen(C.proj, L.org, box, { k: Number(o.k), truc });
  let svg = luoiSvg(N, box, { buoc: Number(o.buoc), dam: Number(o.dam) }) + polySvg(N, L.local, 'fill="none" stroke="#ff2020" stroke-width="2.5"');
  if (o.spec) {
    const spec = spec0;
    for (const v of vanhSpec(spec)) svg += polySvg(N, v.ring, `fill="${v.mau}" fill-opacity="0.25" stroke="${v.mau}" stroke-width="1.6"`);
  }
  const out = path.join(o.ra, `${ma}${o.nguon !== 'esri' ? '-' + o.nguon : ''}${o.spec ? '-spec' : ''}${o.ten ? '-' + o.ten : ''}.png`);
  await ghiPng(N, svg, out);
  console.log(`${ma}: trục ${truc.toFixed(1)}°, khung u/v [${box.join(', ')}] → ${out}`);
}

await dongApple();
