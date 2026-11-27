// Mẫu Văn phòng Amata: toà văn phòng hiện đại 3–5 tầng mặt kính, sảnh đón có mái đua, khung trang trí
// (lam đứng, khung viền mái), sân trước có cột cờ, bãi xe có mái che, cảnh quan nhiều cây. Kích thước ước lượng.
import { rect, circle } from './kit.js';
import { placeholder } from './placeholder.js';
import { khungLo } from './xlnt.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const GLASS = '#5d8fa8', FRAME = '#eceeee', CORE = '#d9d6cf';

export function vanphong(lot, ctx) {
  const S = khungLo(lot, ctx, { tag: 'vanphong', gateA: 0, strip: 6, road: 6, roadColor: '#8f918d' });
  if (!S) return placeholder(lot);
  const { f, CA, CB, r } = S;
  const s = clamp(Math.sqrt(lot.areaM2 / 14000), 0.6, 1.5);
  const floors = 3 + Math.floor(r() * 3), FH = 3.8, H = floors * FH;

  // toà nhà: khối kính chính phía sau, lõi thang đặc hai đầu, khối đế sảnh nhô ra phía trước
  const W = clamp(2 * CA * 0.55, 24, 70 * s), D = clamp(2 * CB * 0.3, 14, 22), bT = CB * 0.35;
  S.green('lawn', rect(f, 0, bT, W + 8, D + 8), '#a9cf88');
  S.add({ id: 'than', kind: 'van-phong', rings: [rect(f, 0, bT, W, D)], h: H, color: GLASS, roof: '#cfd2d3', plain: false, name: 'Toà văn phòng Amata', levels: floors, estimated: true });
  for (const sg of [-1, 1]) S.add({ id: 'loi', rings: [rect(f, sg * (W / 2 - 3), bT, 6.4, D + 0.6)], h: H + 3.2, color: CORE, roof: '#c4c1b9', plain: false, name: 'Lõi thang', levels: floors });
  // khung viền mái (mái đua) và sàn đua từng tầng
  S.add({ id: 'maidua', rings: [rect(f, 0, bT, W + 3, D + 3), rect(f, 0, bT, W - 1, D - 1)], h0: H + 0.4, h: H + 1.4, color: FRAME, roof: FRAME, name: 'Khung mái đua', levels: 1 });
  for (let k = 1; k < floors; k++) S.add({ id: 'sandua', rings: [rect(f, 0, bT, W + 1.2, D + 1.2), rect(f, 0, bT, W, D)], h0: k * FH - 0.3, h: k * FH, color: FRAME, roof: FRAME, name: 'Sàn đua', levels: 1 });
  // lam đứng mặt tiền (phía trước, b âm)
  const nl = Math.floor((W - 14) / 3);
  for (let i = 0; i <= nl; i++) S.add({ id: 'lam', rings: [rect(f, -W / 2 + 7 + i * (W - 14) / nl, bT - D / 2 - 0.45, 0.35, 0.8)], h0: FH, h: H + 0.4, color: FRAME, roof: FRAME, name: 'Lam trang trí', levels: 1 });
  // sảnh: khối kính 1 tầng + mái đua lớn trên cột
  const ws = clamp(W * 0.35, 10, 20), ds = 8, bS = bT - D / 2 - ds / 2;
  S.add({ id: 'sanh', rings: [rect(f, 0, bS, ws, ds)], h: FH + 0.6, color: '#6fa3bb', roof: '#e3e4e2', plain: false, name: 'Sảnh', levels: 1 });
  const dc = 7, bC = bS - ds / 2 - dc / 2 + 1;
  S.add({ id: 'maisanh', rings: [rect(f, 0, bC, ws + 6, dc)], h0: FH + 0.9, h: FH + 1.5, color: FRAME, roof: '#e8e9e7', name: 'Mái đón sảnh', levels: 1 });
  for (const sg of [-1, 1]) S.add({ id: 'cot', rings: [circle(f.at(sg * (ws / 2 + 1.5), bC - dc / 2 + 1), 0.35, 12)], h: FH + 0.9, color: FRAME, roof: FRAME, name: 'Cột sảnh', levels: 1 });

  // sân trước: quảng trường lát đá, bồn hoa tròn, 3 cột cờ
  const bP = (bC - dc / 2 - (-CB)) / 2 - CB, dP = bC - dc / 2 - (-CB) - 1;
  if (dP > 6) {
    S.green('plaza', rect(f, 0, bP, ws + 14, dP), '#ddd4c2');
    S.green('park', circle(f.at(0, bP), Math.min(dP / 2 - 1, 5), 24), '#8fc56c');
    for (const k of [-1, 0, 1]) S.add({ id: 'cotco', kind: 'cot-co', rings: [circle(f.at(k * 3, bP - Math.min(dP / 2 - 1, 5) - 1.5), 0.16, 8)], h: k ? 10 : 12, color: '#e9ecec', roof: '#e9ecec', name: 'Cột cờ', levels: 1 });
  }
  // bãi xe hai bên sân trước: nền nhựa, vạch, mái che ô tô (mái bằng mỏng trên cột)
  const wP = CA - (ws / 2 + 8), dPk = Math.max(10, bT - D / 2 - 3 + CB);
  for (const sg of [-1, 1]) if (wP > 12) {
    const aP = sg * (CA - wP / 2);
    S.green('paved', rect(f, aP, -CB + dPk / 2, wP, dPk), '#7d7f7c');
    const nC = Math.floor((wP - 2) / 2.6);
    S.add({ id: 'maixe', rings: [rect(f, aP, -CB + 3, nC * 2.6, 5.6)], h0: 2.4, h: 2.6, color: '#dfe3e4', roof: '#cfd6da', name: 'Mái che xe', levels: 1 });
    for (let i = 0; i <= nC; i += 2) S.add({ id: 'cotxe', rings: [rect(f, aP - nC * 1.3 + i * 2.6, -CB + 3, 0.2, 0.2)], h: 2.4, color: '#9aa0a4', roof: '#9aa0a4', name: 'Cột mái xe', levels: 1 });
    for (let i = 0; i <= nC; i++) S.green('pad', rect(f, aP - nC * 1.3 + i * 2.6, -CB + 11, 0.15, 5), '#f0f0ea');
  }
  // cảnh quan: vườn sau toà nhà (cây dày), dải cỏ hai bên
  const bG = (bT + D / 2 + 4 + CB) / 2, dG = CB - (bT + D / 2 + 4);
  if (dG > 4) S.green('wood', rect(f, 0, bG, 2 * CA - 2, dG));
  for (const sg of [-1, 1]) {
    const a0 = W / 2 + 5, wq = CA - a0;
    if (wq > 4) S.green('park', rect(f, sg * (a0 + wq / 2), bT, wq, D + 6));
  }
  return S.out;
}
