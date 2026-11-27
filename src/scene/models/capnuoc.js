// Mẫu Nhà máy nước cấp (lô HT-02, HT-03, HT-05; HT-05 tới ~5 ha): bể trộn / phản ứng / lắng, dãy bể lọc nhanh
// chữ nhật, 2 bể chứa nước sạch (bể ngầm nổi, nắp bê tông có ống thông hơi), đài nước (trụ cao + bồn),
// nhà bơm cấp II, nhà điều hành mái xanh, nhà hoá chất. Kích thước ước lượng, co giãn theo diện tích lô.
// Mặt nước trong bể: khối mỏng màu riêng (như xlnt.js, lý do ghi ở đó).
import { rect, circle } from './kit.js';
import { placeholder } from './placeholder.js';
import { khungLo, beChuNhat, beTron, lanCan, nha, GRASS_ROOF } from './xlnt.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const WATER = { raw: '#7f8a6a', settle: '#5f8f86', filter: '#4f9aa8', clear: '#3f9db8' };

export function capnuoc(lot, ctx) {
  const S = khungLo(lot, ctx, { tag: 'capnuoc', gateA: -0.35 });
  if (!S) return placeholder(lot);
  const { f, CA, CB, r } = S;
  const s = clamp(Math.sqrt(lot.areaM2 / 25000), 0.6, 1.5);
  S.green('paved', rect(f, 0, 0, 2 * CA, 2 * CB), '#c4c1b6');

  // Phía sau (b dương), từ tây sang đông: bể trộn + phản ứng, bể lắng ngang, dãy bể lọc
  const Lb = clamp(Math.min(2 * CB * 0.45, 40 * s), 12, 56), bB = CB - Lb / 2 - 0.5;
  let x = -CA + 0.5;
  const wr = clamp(10 * s, 6, 13);
  if (beChuNhat(S, x + wr / 2, bB, wr, Lb, { name: 'Bể trộn, phản ứng', water: WATER.raw }))
    for (let j = 1; j < 5; j++) S.add({ id: 'vach', rings: [rect(f, x + wr / 2 + (j % 2 ? 1 : -1), bB - Lb / 2 + j * Lb / 5, wr - 2.5, 0.25)], h0: 2.6, h: 4.0, color: '#b9b8b1', roof: '#a3a29b', name: 'Vách ngăn', levels: 1 });
  x += wr + 0.6;
  const wl = clamp(2 * CA * 0.22, 12, 40 * s);
  if (beChuNhat(S, x + wl / 2, bB, wl, Lb, { name: 'Bể lắng ngang', water: WATER.settle }))
    for (let j = 1; j < 6; j++) S.add({ id: 'mang', rings: [rect(f, x + wl - 4, bB - Lb / 2 + j * Lb / 6, 6, 0.5)], h0: 3.5, h: 4.0, color: '#a3a29b', roof: '#a3a29b', name: 'Máng thu', levels: 1 });
  x += wl + 5;
  // dãy bể lọc nhanh: 2 hàng ngăn lọc hai bên hành lang ống (nhà che hành lang)
  const nf = clamp(Math.round(4 + r() * 2 + (s - 1) * 4), 4, 8), wf = clamp(6 * s, 4.5, 8);
  const df = (Lb - 4) / 2, filtersA0 = x;
  let placed = 0;
  for (let i = 0; i < nf && x + wf < CA * 0.55; i++, x += wf + 0.5)
    for (const sg of [-1, 1])
      if (beChuNhat(S, x + wf / 2, bB + sg * (df / 2 + 2), wf, df, { name: 'Bể lọc nhanh', water: WATER.filter, h: 4.6 })) placed++;
  const WF = x - filtersA0;
  if (placed) {
    S.add({ id: 'hanhlang', rings: [rect(f, filtersA0 + WF / 2, bB, WF, 3.6)], h: 6.2, color: '#eef0ec', roof: '#2f7fb8', roofShape: 'gabled', roofHeight: 1.1, name: 'Hành lang ống bể lọc', plain: false, levels: 1 });
    lanCan(S, filtersA0 + WF / 2, bB, WF + 0.1, Lb - 0.2, 4.6);
  }

  // Phía trước (b âm): 2 bể chứa nước sạch (nắp kín, cỏ phủ), nhà bơm cấp II, nhà hoá chất
  const dc = clamp(Math.min(2 * CB - Lb - 8, 30 * s), 10, 40), wc = clamp(2 * CA * 0.2, 14, 40 * s), bF = -CB + dc / 2 + 0.5;
  let xf = -CA + 0.5;
  for (let k = 0; k < 2; k++, xf += wc + 3) {
    const ring = rect(f, xf + wc / 2, bF, wc, dc);
    if (!S.add({ id: 'bechua', kind: 'be-chua', rings: [ring], h: 3.2, color: '#b5b4ad', roof: '#a9b59a', name: 'Bể chứa nước sạch', levels: 1 })) continue;
    for (let i = 0; i < 4; i++) { // ống thông hơi, cửa thăm trên nắp
      const p = f.at(xf + wc * (0.2 + 0.2 * i), bF + (i % 2 ? 0.25 : -0.25) * dc);
      S.add({ id: 'thonghoi', rings: [circle(p, 0.35, 10)], h0: 3.2, h: 4.4, color: '#e6e8e8', roof: '#e6e8e8', name: 'Ống thông hơi', levels: 1 });
    }
    lanCan(S, xf + wc / 2, bF, wc, dc, 3.2);
  }
  const wp = clamp(14 * s, 9, 20), dpump = clamp(10 * s, 7, 13);
  nha(S, xf + wp / 2, -CB + dpump / 2 + 0.5, wp, dpump, 6.5, '#2f7fb8', 'Nhà bơm cấp II', { id: 'nhabom', levels: 1 });
  xf += wp + 4;
  const wh = clamp(12 * s, 8, 16);
  if (xf + wh < CA * 0.55) { nha(S, xf + wh / 2, -CB + 5, wh, 8, 5, '#2f8a6a', 'Nhà hoá chất, kho', { id: 'hoachat', levels: 1 }); xf += wh + 4; }

  // Phía đông: nhà điều hành (2 tầng, mái xanh), đài nước (cao nhất), bể nước thô tròn
  const a3 = Math.max(xf, filtersA0 + WF + 5), W3 = CA - a3;
  if (W3 >= 12) {
    const ac = a3 + W3 / 2, wo = Math.min(W3 - 2, 24 * s), dop = clamp(12 * s, 8, 15);
    S.green('lawn', rect(f, ac, -CB + dop / 2 + 3, Math.min(W3 - 0.5, wo + 4), dop + 5));
    nha(S, ac, -CB + dop / 2 + 4, wo, dop, 7.4, GRASS_ROOF, 'Nhà điều hành', { id: 'dieuhanh', levels: 2 });
    // đài nước: trụ bê tông cao, chân đế, bồn hình trụ có nắp, lan can quanh bồn
    const Ht = clamp(22 + 6 * s, 24, 32), Rb = clamp(4.5 * s, 3.5, 6.5), rt = Rb * 0.42;
    const bt = Math.min(CB - Rb - 1, -CB + dop + 9 + Rb + 3), at = CA - Rb - 1;
    const p = f.at(at, bt);
    if (S.fits(circle(p, Rb + 0.6, 24))) {
      S.add({ id: 'daichan', rings: [circle(p, rt + 1.4, 20)], h: 1.2, color: '#b5b4ad', roof: '#a3a29b', name: 'Chân đài nước', levels: 1 });
      S.add({ id: 'daitru', kind: 'dai-nuoc', rings: [circle(p, rt, 20)], h0: 1.2, h: Ht - 4, color: '#e9e7df', roof: '#d6d4cc', name: 'Thân đài nước', levels: 1 });
      S.add({ id: 'daicon', rings: [circle(p, Rb * 0.8, 28)], h0: Ht - 5, h: Ht - 4, color: '#d6d4cc', roof: '#d6d4cc', name: 'Đáy bồn', levels: 1 });
      S.add({ id: 'daibon', kind: 'dai-nuoc', rings: [circle(p, Rb, 32)], h0: Ht - 4, h: Ht, color: '#dfe9ee', roof: '#6f8f9f', name: 'Bồn đài nước', levels: 1 });
      S.add({ id: 'dailan', rings: [circle(p, Rb + 0.5, 32), circle(p, Rb + 0.42, 32)], h0: Ht - 4, h: Ht - 2.9, color: '#e2e5e6', roof: '#e2e5e6', name: 'Lan can đài nước', levels: 1 });
      S.add({ id: 'daisan', rings: [circle(p, Rb + 0.5, 32), circle(p, Rb, 32)], h0: Ht - 4.15, h: Ht - 4, color: '#c9c9c4', roof: '#c9c9c4', name: 'Sàn công tác', levels: 1 });
    }
    // bể nước thô tròn phía sau
    const Rr = clamp(Math.min(W3 / 2 - 2, 9 * s), 4, 12);
    beTron(S, ac, CB - Rr - 1, Rr, { name: 'Bể nước thô', water: WATER.raw, h: 4.5 });
  }
  return S.out;
}

