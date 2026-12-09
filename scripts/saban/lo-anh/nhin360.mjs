#!/usr/bin/env node
// Ảnh phối cảnh từ ảnh 360 flycam (tour khảo sát, đã hiệu chỉnh vị trí / hướng / độ cao) nhìn về một lô, vẽ chồng:
//   ranh lô (đỏ, mặt đất) + đáy (vàng mảnh) và ĐỈNH (vàng đậm, ở cao `cao`) của các khối nhà trong spec → soát chiều cao và
//   hình khối: đỉnh vẽ trùng mép mái trên ảnh = cao đúng.
//   node scripts/saban/lo-anh/nhin360.mjs <MA…> [--anh 4] [--rong 1600] [--fov auto]
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { taiCanh, loTheoMa } from './canh.mjs';
import { chuanHoa } from './dung.mjs';

const VR = 'E:/Work/tinymap/tinymap/tools/out/vr360';
const { values: o, positionals } = parseArgs({ allowPositionals: true, options: {
  'may-chu': { type: 'string', default: 'http://127.0.0.1:8090' }, 'du-an': { type: 'string', default: 'songkhoai' },
  anh: { type: 'string', default: '4' }, rong: { type: 'string', default: '1600' }, fov: { type: 'string' }, ra: { type: 'string', default: 'tests/out/lo-anh' },
} });
const ten = 'Ảnh ' + o.anh;
const hc = JSON.parse(await fs.readFile(path.join(VR, 'hieu_chinh.json'), 'utf8'))[ten];
const { data: E, info } = await sharp(path.join(VR, ten.replace(' ', '_') + '.jpg')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const EW = info.width, EH = info.height;
const C = await taiCanh(o['may-chu'], o['du-an']);
const cam = C.proj.toXY(hc.lon, hc.lat), H = hc.do_cao_m;
const D2R = Math.PI / 180;
// hệ thế giới: x Đông, y Bắc, z lên; máy ảnh tại (cam, H)
const dirOf = (yawDeg, pitchDeg) => { const b = (hc.heading_yaw0 + yawDeg) * D2R, p = pitchDeg * D2R; return [Math.cos(p) * Math.sin(b), Math.cos(p) * Math.cos(b), Math.sin(p)]; };
const angOf = ([x, y, z]) => { const b = Math.atan2(x, y) / D2R; return [((b - hc.heading_yaw0) % 360 + 540) % 360 - 180, Math.atan2(z, Math.hypot(x, y)) / D2R]; };
await fs.mkdir(o.ra, { recursive: true });
for (const ma of positionals) {
  const L = loTheoMa(C, ma);
  const spec = await fs.readFile(`scripts/saban/lo-anh/spec/${ma}.json`, 'utf8').then(JSON.parse, () => null);
  const ringW = L.local.map(([x, y]) => [L.org[0] + x, L.org[1] + y]);
  // hướng nhìn: tâm lô; fov phủ lô + 25 %
  const rel = p => [p[0] - cam[0], p[1] - cam[1], (p[2] ?? 0) - H];
  const [yc, pc] = angOf(rel([L.org[0], L.org[1], 0]));
  const fw = Math.hypot(...rel([L.org[0], L.org[1], 0]).slice(0, 2));
  // trục máy ảnh
  const f3 = dirOf(yc, pc), up0 = [0, 0, 1];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const nrm = a => { const l = Math.hypot(...a); return a.map(v => v / l); };
  const R = nrm(cross(f3, up0)), U = cross(R, f3);
  const W = Number(o.rong);
  // fov tự động: góc lớn nhất của đỉnh lô (kể cả ở cao 40 m) so với trục
  let half = 5;
  for (const p of ringW) for (const z of [0, 40]) { const d = rel([p[0], p[1], z]); const x = d[0] * R[0] + d[1] * R[1] + d[2] * R[2], y = d[0] * U[0] + d[1] * U[1] + d[2] * U[2], zz = d[0] * f3[0] + d[1] * f3[1] + d[2] * f3[2]; half = Math.max(half, Math.abs(Math.atan2(x, zz)) / D2R, Math.abs(Math.atan2(y, zz)) / D2R * 1.25); }
  const hfov = o.fov ? Number(o.fov) : Math.min(100, half * 2 * 1.2);
  const fpx = (W / 2) / Math.tan(hfov / 2 * D2R);
  // khung cao theo tỉ lệ nội dung
  let vmax = 0;
  for (const p of ringW) for (const z of [0, 40]) { const d = rel([p[0], p[1], z]); const y = d[0] * U[0] + d[1] * U[1] + d[2] * U[2], zz = d[0] * f3[0] + d[1] * f3[1] + d[2] * f3[2]; vmax = Math.max(vmax, Math.abs(y / zz) * fpx); }
  const Hh = Math.min(W, Math.max(400, Math.round(vmax * 2 * 1.15)));
  const raw = Buffer.alloc(W * Hh * 3);
  for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
    const x = i + 0.5 - W / 2, y = Hh / 2 - (j + 0.5);
    const d = [f3[0] * fpx + R[0] * x + U[0] * y, f3[1] * fpx + R[1] * x + U[1] * y, f3[2] * fpx + R[2] * x + U[2] * y];
    const [yw, pt] = angOf(d);
    const X = (yw / 360 + 0.5) * EW - 0.5, Y = (0.5 - pt / 180) * EH - 0.5;
    const xi = Math.floor(X), yi = Math.floor(Y), fx = X - xi, fy = Y - yi;
    if (yi < 0 || yi + 1 >= EH) continue;
    const x0 = (xi + EW) % EW, x1 = (xi + 1 + EW) % EW;
    for (let ch = 0; ch < 3; ch++) { const g = (yy, xx) => E[(yy * EW + xx) * 3 + ch]; raw[(j * W + i) * 3 + ch] = Math.round(g(yi, x0) * (1 - fx) * (1 - fy) + g(yi, x1) * fx * (1 - fy) + g(yi + 1, x0) * (1 - fx) * fy + g(yi + 1, x1) * fx * fy); }
  }
  const P = ([x, y], z = 0) => { const d = rel([x, y, z]); const a = d[0] * R[0] + d[1] * R[1] + d[2] * R[2], b = d[0] * U[0] + d[1] * U[1] + d[2] * U[2], c = d[0] * f3[0] + d[1] * f3[1] + d[2] * f3[2]; return [W / 2 + a / c * fpx, Hh / 2 - b / c * fpx]; };
  const pl = (pts, st) => `<polygon points="${pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}" ${st}/>`;
  let svg = pl(ringW.map(p => P(p)), 'fill="none" stroke="#ff2020" stroke-width="2"');
  if (spec) for (const k of chuanHoa(spec)) {
    if (!(k.kieu === 'nha' || k.kieu === 'mai_che' || k.kieu?.startsWith('be'))) continue;
    const w = k.vanh.map(([x, y]) => [L.org[0] + x, L.org[1] + y]), h = k.cao ?? 3;
    svg += pl(w.map(p => P(p, 0)), 'fill="none" stroke="#ffe000" stroke-width="0.8" stroke-opacity="0.7"');
    svg += pl(w.map(p => P(p, h)), `fill="none" stroke="${k.kieu === 'nha' || k.kieu === 'mai_che' ? '#ffe000' : '#40c4ff'}" stroke-width="1.8"`);
  }
  const out = path.join(o.ra, `${ma}-360-${o.anh}.png`);
  await sharp(raw, { raw: { width: W, height: Hh, channels: 3 } }).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Hh}">${svg}</svg>`), top: 0, left: 0 }]).png().toFile(out);
  console.log(`${ma}: ${ten}, cách ${Math.round(fw)} m, nhìn xuống ${(-pc).toFixed(1)}°, hfov ${hfov.toFixed(1)}° → ${out}`);
}
