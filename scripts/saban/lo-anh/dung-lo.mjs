#!/usr/bin/env node
// Dựng GLB "theo ảnh" cho lô từ bản khoanh scripts/saban/lo-anh/spec/<MA>.json, vẽ ảnh kiểm (GLB nhìn từ trên chồng ảnh vệ tinh),
// và (--ghi) tải lên thư viện + thay chỗ đặt của lô trên máy chủ sa bàn.
//   node scripts/saban/lo-anh/dung-lo.mjs <MA…> [--ghi] [--may-chu http://127.0.0.1:8090] [--ra tests/out/lo-anh]
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { getIO } from '../fit-template.mjs';
import { taiCanh, loTheoMa } from './canh.mjs';
import { nen, polySvg, ghiKiem, mauTrongVanh, luoiSvg } from './anh.mjs';
import { dungGlb } from './dung.mjs';

const { values: o, positionals } = parseArgs({ allowPositionals: true, options: {
  'may-chu': { type: 'string', default: 'http://127.0.0.1:8090' }, 'du-an': { type: 'string', default: 'songkhoai' },
  ra: { type: 'string', default: 'tests/out/lo-anh' }, ghi: { type: 'boolean', default: false }, le: { type: 'string', default: '20' },
} });
const NGUON = 'khoanh-tu-anh';

/** Tam giác GLB (toạ độ thế giới GLB: x Đông, −z Bắc) → SVG nhìn từ trên (tô theo màu vật liệu, cao hơn vẽ sau). */
async function svgTuGlb(buf, N) {
  const io = await getIO();
  const doc = await io.readBinary(buf);
  const tris = [];
  doc.getRoot().listScenes()[0].traverse(n => {
    const mesh = n.getMesh(); if (!mesh) return;
    const M = n.getWorldMatrix();
    for (const p of mesh.listPrimitives()) {
      const a = p.getAttribute('POSITION'), ix = p.getIndices();
      const f = p.getMaterial()?.getBaseColorFactor() || [0.6, 0.6, 0.6, 1];
      const col = f.slice(0, 3).map(v => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)));
      const V = []; const e = [];
      for (let i = 0; i < a.getCount(); i++) { a.getElement(i, e); V.push([M[0] * e[0] + M[4] * e[1] + M[8] * e[2] + M[12], M[1] * e[0] + M[5] * e[1] + M[9] * e[2] + M[13], M[2] * e[0] + M[6] * e[1] + M[10] * e[2] + M[14]]); }
      const n3 = ix ? ix.getCount() : V.length;
      for (let i = 0; i < n3; i += 3) { const t = [0, 1, 2].map(k => V[ix ? ix.getScalar(i + k) : i + k]); tris.push({ t, col, y: Math.max(t[0][1], t[1][1], t[2][1]) }); }
    }
  });
  tris.sort((p, q) => p.y - q.y);
  let s = '';
  for (const { t, col } of tris) {
    const P = t.map(v => N.toPx([v[0], -v[2]]));
    if (Math.abs((P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[1][1] - P[0][1]) * (P[2][0] - P[0][0])) < 0.02) continue;
    s += `<polygon points="${P.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}" fill="rgb(${col})"/>`;
  }
  return s;
}

async function api(method, url, body, type) {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': type } : {}, body });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${url}: HTTP ${r.status} ${t.slice(0, 200)}`);
  return JSON.parse(t);
}

const C = await taiCanh(o['may-chu'], o['du-an']);
await fs.mkdir(o.ra, { recursive: true });
for (const ma of positionals) {
  const spec = JSON.parse(await fs.readFile(`scripts/saban/lo-anh/spec/${ma}.json`, 'utf8'));
  const L = loTheoMa(C, ma);
  const le = Number(o.le), truc = spec.truc ?? L.truc;
  const cs = Math.cos(truc * Math.PI / 180), sn = Math.sin(truc * Math.PI / 180);
  const uvLo = L.local.map(p => [p[0] * cs + p[1] * sn, -p[0] * sn + p[1] * cs]);
  const box = [Math.min(...uvLo.map(p => p[0])) - le, Math.min(...uvLo.map(p => p[1])) - le, Math.max(...uvLo.map(p => p[0])) + le, Math.max(...uvLo.map(p => p[1])) + le].map(v => Math.round(v));
  const N = await nen(C.proj, L.org, box, { k: 4, truc });
  const buf = await dungGlb(spec, L.local, { mauTuAnh: ring => mauTrongVanh(N, ring) });
  await fs.writeFile(path.join(o.ra, `${ma}.glb`), buf);
  // ảnh kiểm: trái = ảnh + lưới + ranh lô; phải = GLB chồng ảnh (mờ 85 %)
  const lot = polySvg(N, L.local, 'fill="none" stroke="#ff2020" stroke-width="2"');
  
  await ghiKiem(N, await svgTuGlb(buf, N), luoiSvg(N, box, { buoc: 10, dam: 50 }) + lot, path.join(o.ra, `${ma}-kiem.png`));
  console.log(`${ma}: GLB ${(buf.length / 1024).toFixed(0)} KB, ${spec.khoi?.length || 0} khối, ${spec.ghep?.length || 0} phần ghép → ${o.ra}/${ma}-kiem.png`);
  if (!o.ghi) continue;
  const base = o['may-chu'];
  const ten = `${spec.ten || 'Hiện trạng'} — ${ma}`;
  const up = (await api('POST', `${base}/api/mo-hinh?ten=${encodeURIComponent(ten)}&loai=cong-trinh`, buf, 'model/gltf-binary')).mh;
  const canh = (await taiCanh(base, o['du-an'])).canh;
  const [lon, lat] = C.proj.toLL(L.org[0], L.org[1]);
  const viec = canh.congTrinh.filter(c => c.lo?.includes(L.lot.id)).map(c => ({ op: 'xoa', id: c.id }));
  viec.push({ op: 'them', moHinh: up.id, ten: up.ten, lon, lat, z: Math.min(0, Math.round((up.bbox?.min?.[1] ?? 0) * 100) / 100) + 0, xoay: 0, tiLe: 1, lo: [L.lot.id],
    thuocTinh: { nguon: NGUON, thayLo: true, lo: ma, quyTac: `khoanh-tu-anh:${ma}`, anh: spec.anh || 'Esri World Imagery z18', ghiChu: spec.ghiChu || '' } });
  const r = await api('POST', `${base}/api/du-an/${o['du-an']}/cong-trinh/lo-loat`, JSON.stringify({ rev: canh.revCongTrinh, viec }), 'application/json');
  console.log(`  ghi: ${up.id} "${ten}", thay ${viec.length - 1} chỗ đặt cũ, rev ${r.rev}`);
}
