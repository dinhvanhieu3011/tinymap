// Đọc gói /canh của dự án (từ máy chủ sa bàn đang chạy) + hàm lấy lô ở hệ mét cục bộ của lô (gốc = trọng tâm vành lớn nhất).
import { makeEllipsoidProjection } from '../../../src/saban/proj.js';
import { lotToLocal } from '../../../src/saban/lots.js';
import { ringArea } from '../../../src/geo.js';
import { originOf, lotEdges } from '../fit-template-lib.mjs';

export async function taiCanh(base, duAn) {
  const r = await fetch(new URL(`/api/du-an/${encodeURIComponent(duAn)}/canh`, base));
  if (!r.ok) throw new Error(`GET /canh: HTTP ${r.status}`);
  const canh = await r.json();
  const proj = makeEllipsoidProjection(canh.duAn.goc.lat, canh.duAn.goc.lon);
  return { canh, proj };
}

/** Lô theo mã → { lot, rings (cục bộ dự án, vành lớn nhất + lỗ), org (trọng tâm), local (vành ngoài quanh org), box }. */
export function loTheoMa({ canh, proj }, ma) {
  const lot = canh.lo.find(l => String(l.ma) === ma);
  if (!lot) throw new Error(`không có lô ${ma}`);
  const ll = lotToLocal(lot, proj);
  let part = ll.rings[0];
  for (const p of ll.rings) if (Math.abs(ringArea(p[0])) > Math.abs(ringArea(part[0]))) part = p;
  const org = originOf(part[0]);
  const local = part[0].map(([x, y]) => [x - org[0], y - org[1]]);
  const xs = local.map(p => p[0]), ys = local.map(p => p[1]);
  // trục lô: hướng cạnh dài của hình chữ nhật bao nhỏ nhất, quy về (−45°, 135°]
  const E = lotEdges(local);
  const e = E.edges.find(x => x.len >= E.long - 1e-6);
  let truc = Math.atan2(e.t[1], e.t[0]) * 180 / Math.PI;
  while (truc > 135) truc -= 180; while (truc <= -45) truc += 180;
  return { lot, rings: part, org, local, truc, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
}
