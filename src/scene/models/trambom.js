// Mẫu trạm bơm (thoát nước mưa / tiêu): nhà trạm 1 tầng mái dốc, bể hút (thành hộp thấp, có lỗ), cửa xả,
// cửa phai trên khung thép, sân bê tông, hàng rào và cổng. Co theo lô (lô có thể < 2.000 m²).
// Vị trí hạng mục là ước lượng: nhà trạm sát phía đường (cạnh dọc dài nhất), bể hút và cửa xả phía trong.
import { block, circle, empty } from './kit.js';
import { hashSeed, rng } from '../../geo.js';
import { localFrame, innerBox, fenceGate, keepIn } from './tba110.js';

const COL = {
  yard: '#bdb9b0', road: '#6c6f73', lawn: '#8dbf62', wall: '#f1efe7', roof: '#3f6f9a',
  concrete: '#c6c2b8', basin: '#a7a39a', steel: '#7f8a92', gate: '#5d6a73',
};

export function trambom(lot, ctx = {}) {
  const out = empty();
  const L = localFrame(lot.ring);
  if (!L) return out;
  const box = innerBox(L, 1.5);
  if (!box || box.a1 - box.a0 < 12 || box.t1 - box.t0 < 9) return out;
  const r = rng(hashSeed(`${lot.key}:${ctx.seed ?? 0}`));
  const m = r() < 0.5 ? 1 : -1;
  const A0 = m > 0 ? box.a0 : -box.a1, A1 = m > 0 ? box.a1 : -box.a0, T0 = box.t0, T1 = box.t1;
  const U = A1 - A0, D = T1 - T0;
  const R = (a, t, w, d) => L.R(m * a, t, w, d);
  const Rb = (a0, a1, t0, t1) => R((a0 + a1) / 2, (t0 + t1) / 2, a1 - a0, t1 - t0);
  let n = 0;
  const add = o => { out.buildings.push(block({ lot: lot.key, id: `${lot.key}#tb-${n++}`, ...o })); };

  // sân bê tông toàn khu
  out.greens.push({ kind: 'paved', color: COL.yard, rings: [Rb(A0, A1, T0, T1)] });

  // hàng rào + cổng (đầu lô), đường vào
  const gHalf = Math.min(3, U * 0.1), gA = A0 + gHalf + 1;
  const g = fenceGate(L, m * gA, gHalf, 2.2);
  out.barriers.push(g.barrier);
  for (const p of g.pillars) add({ rings: [circle(p, 0.35, 8)], h: 2.6, color: COL.concrete, roof: COL.concrete, name: 'Trụ cổng' });

  // nhà trạm: sát phía đường, sau làn cổng; cỡ theo lô
  const hw = Math.min(24, Math.max(6, U * 0.42)), hd = Math.min(12, Math.max(5, D * 0.34));
  const ha0 = gA + gHalf + 1.5, hT = T1 - 0.5 - hd / 2;
  const hc = Math.min(ha0 + hw / 2, A1 - hw / 2);
  add({ rings: [R(hc, hT, hw, hd)], h: hd > 8 ? 6.5 : 5, color: COL.wall, roof: COL.roof, roofShape: 'gabled',
    roofHeight: Math.min(2.4, hd * 0.22), plain: false, name: 'Nhà trạm bơm', kind: 'nha-tram-bom', levels: 1 });
  const gr = g.road(Math.min(5, 2 * gHalf), hT - hd / 2 - 1);
  if (gr) out.greens.push({ kind: 'paved', color: COL.road, rings: [gr] });

  // bể hút: thành bể bê tông (khối có lỗ), nước trong bể là vùng nước
  const tIn = hT - hd / 2 - 1.5;                 // mép trong cụm bể (phía sau nhà trạm)
  const bd = Math.min(tIn - T0 - 0.5, Math.max(4, D * 0.4));
  if (bd >= 3) {
    const bw = Math.min(hw, U - 4), bc = hc, bt = tIn - bd / 2, th = 0.4;
    add({ rings: [R(bc, bt, bw, bd), R(bc, bt, bw - 2 * th, bd - 2 * th)], h: 1.2, color: COL.basin, roof: COL.concrete, name: 'Bể hút', kind: 'be-hut' });
    out.waters.push({ rings: [R(bc, bt, bw - 2 * th - 0.1, bd - 2 * th - 0.1)] });
    // vách chia ngăn + cửa phai: khung thép trên thành bể, tấm phai nâng/hạ
    const nG = Math.max(1, Math.min(4, Math.floor(bw / 5)));
    for (let k = 1; k <= nG; k++) {
      const ga = bc - bw / 2 + (bw * k) / (nG + 1);
      add({ rings: [R(ga, bt, 0.4, bd - 2 * th)], h: 1.2, color: COL.basin, roof: COL.concrete, name: 'Vách ngăn bể' });
      for (const s of [-1, 1]) add({ rings: [R(ga + s * 0.6, bt, 0.25, 0.25)], h0: 1.2, h: 4.2, color: COL.steel, roof: COL.steel, name: 'Khung cửa phai' });
      add({ rings: [R(ga, bt, 1.6, 0.3)], h0: 4.0, h: 4.4, color: COL.steel, roof: COL.steel, name: 'Dầm cửa phai' });
      add({ rings: [R(ga, bt - 0.3, 1.0, 0.12)], h0: 1.4, h: 2.6 + r() * 1.2, color: COL.gate, roof: COL.gate, name: 'Cửa phai', kind: 'cua-phai' });
    }
    // cửa xả: hộp thấp ở mép trong lô (phía kênh), ống xả từ nhà trạm
    const xw = Math.min(6, bw * 0.4), xd = Math.min(2.5, Math.max(1, bt - bd / 2 - T0 - 0.3));
    if (xd >= 1) add({ rings: [R(bc, bt - bd / 2 - xd / 2 - 0.1, xw, xd)], h: 0.8, color: COL.concrete, roof: COL.basin, name: 'Cửa xả', kind: 'cua-xa' });
    // ống đẩy trên giá đỡ (minHeight > 0)
    for (const s of [-1, 1]) add({ rings: [R(bc + s * Math.min(2, bw / 5), (tIn + hT - hd / 2) / 2, 0.5, hT - hd / 2 - tIn + 0.8)], h0: 0.8, h: 1.3, color: COL.steel, roof: COL.steel, name: 'Ống đẩy' });
  }

  // cỏ phần còn lại phía sau nhà trạm (nếu có chỗ)
  const rest0 = hc + hw / 2 + 2;
  if (A1 - rest0 > 3) out.greens.push({ kind: 'lawn', color: COL.lawn, rings: [Rb(rest0, A1, T0 + 1, T1 - 1)] });
  return keepIn(lot, out);
}
