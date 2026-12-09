#!/usr/bin/env node
// Lô CHƯA XÂY (khoanh ảnh không có nhà): đặt MỘT công trình demo = xưởng mẫu khớp lô (scripts/saban/fit-template.mjs: hướng ra đường,
// đường nội bộ, rào, cây) thay vì để đất trống / ao. Mẫu chọn theo hạng lô (CN-S/M/L/XL, không thì theo diện tích), thử hạng nhỏ hơn
// nếu không vừa. Thuộc tính thuocTinh.nguon = 'demo-lo-trong' để phân biệt với công trình khoanh từ ảnh.
//   node scripts/saban/lo-anh/demo-lo-trong.mjs <MA…> [--ghi] [--may-chu http://127.0.0.1:8090]
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fitTemplateGlb } from '../fit-template.mjs';
import { roadLines } from '../auto-fill-lib.mjs';
import { factoryClassesFor, factoryClassesForArea, FACTORY_TEMPLATES, assetByName, fittedName } from '../fit-template-lib.mjs';
import { ringWidthOf } from '../../../src/saban/duong-noi-bo.js';
import { ringArea } from '../../../src/geo.js';
import { taiCanh, loTheoMa } from './canh.mjs';

const { values: o, positionals } = parseArgs({ allowPositionals: true, options: {
  'may-chu': { type: 'string', default: 'http://127.0.0.1:8090' }, 'du-an': { type: 'string', default: 'songkhoai' }, ghi: { type: 'boolean', default: false },
  ra: { type: 'string', default: 'tests/out/lo-anh' },
} });
const base = o['may-chu'];
const api = async (method, url, body, type) => {
  const r = await fetch(base + url, { method, headers: body ? { 'Content-Type': type } : {}, body });
  const t = await r.text(); if (!r.ok) throw new Error(`${method} ${url}: HTTP ${r.status} ${t.slice(0, 200)}`); return JSON.parse(t);
};
const C = await taiCanh(base, o['du-an']);
const lib = (await api('GET', '/api/mo-hinh')).mh;
const roads = roadLines(C.canh.nen, C.proj, { rongMacDinh: 12, heSoLoGioi: 1, rongMin: 6, rongMax: 120 });
await fs.mkdir(o.ra, { recursive: true });
for (const ma of positionals) {
  const L = loTheoMa(C, ma);
  const area = Math.abs(ringArea(L.rings[0]));
  const cls = factoryClassesFor(ma).length ? factoryClassesFor(ma) : factoryClassesForArea(area);
  let done = null; const lyDo = [];
  for (let k = 0; k < cls.length && !done; k++) {
    const a = assetByName(lib, FACTORY_TEMPLATES[cls[k]]);
    if (!a) { lyDo.push(`thiếu mẫu ${cls[k]}`); continue; }
    const buf = Buffer.from(await (await fetch(`${base}/files/mo-hinh/${a.file}`)).arrayBuffer());
    const r = await fitTemplateGlb(buf, { ma, rings: L.rings }, roads, { mauGoc: a.ten, noScale: k < cls.length - 1, duongNoiBo: ringWidthOf(ma) });
    if (r.ok) done = { a, r }; else lyDo.push(`${a.ten}: ${r.lyDo}`);
  }
  if (!done) { console.log(`${ma}: KHÔNG khớp được (${lyDo.join('; ')})`); continue; }
  const { a, r } = done;
  await fs.writeFile(path.join(o.ra, `${ma}-demo.glb`), r.buf);
  console.log(`${ma}: ${Math.round(area / 100) / 100} ha → ${a.ten}, xoay ${r.extras.xoay}°, tỉ lệ ${r.extras.tiLe}${r.bo.nha.length ? ', bỏ ' + r.bo.nha.join(',') : ''}`);
  if (!o.ghi) continue;
  const up = (await api('POST', `/api/mo-hinh?ten=${encodeURIComponent(fittedName(a.ten, ma))}&loai=cong-trinh`, r.buf, 'model/gltf-binary')).mh;
  const canh = (await taiCanh(base, o['du-an'])).canh;
  const [lon, lat] = C.proj.toLL(r.origin[0], r.origin[1]);
  const viec = canh.congTrinh.filter(c => c.lo?.includes(L.lot.id)).map(c => ({ op: 'xoa', id: c.id }));
  viec.push({ op: 'them', moHinh: up.id, ten: up.ten, lon, lat, z: Math.min(0, Math.round((up.bbox?.min?.[1] ?? 0) * 100) / 100) + 0, xoay: 0, tiLe: 1, lo: [L.lot.id],
    thuocTinh: { nguon: 'demo-lo-trong', thayLo: true, lo: ma, quyTac: `demo-lo-trong:${cls[0]}`, mau_goc: a.ten, xoay_mau: Math.round(r.extras.xoay * 10) / 10, tiLe_mau: r.extras.tiLe } });
  const res = await api('POST', `/api/du-an/${o['du-an']}/cong-trinh/lo-loat`, JSON.stringify({ rev: canh.revCongTrinh, viec }), 'application/json');
  console.log(`  ghi: ${up.id}, thay ${viec.length - 1} chỗ đặt, rev ${res.rev}`);
}
