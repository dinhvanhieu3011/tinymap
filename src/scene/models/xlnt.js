// Mẫu Trạm xử lý nước thải (lô HT-01, HT-04, HT-07), theo ảnh thật trạm XLNT số 1 KCN Sông Khoai:
// cụm bể bê tông xám (2 bể lắng tròn có cầu gạt, dãy bể hiếu khí nước nâu sủi bọt, bể điều hoà / khử trùng / chứa
// nước xanh lục), lối đi có lan can trên thành bể, nhà điều hành tường trắng mái tôn xanh lá, nhà hoá chất,
// nhà ép bùn, hồ sự cố lót HDPE đen, đường nội bộ, dải cây, hàng rào. Kích thước ước lượng, co giãn theo diện tích lô.
//
// Mặt nước trong bể: khối mỏng (block h0 ≈ 3.5–3.6 m, dày 6–8 cm) có màu riêng, KHÔNG dùng waters:
// buildWater chỉ có một màu nước chung (xanh dương) và đặt sát mặt đất (y ≈ 0.03), nên không vẽ được
// nước nâu bể hiếu khí / xanh lục bể khử trùng, và mặt nước sẽ nằm tận đáy thành bể cao 4 m.
import { frame, rect, circle, block, fence, empty } from './kit.js';
import { placeholder } from './placeholder.js';
import { pointInPolygon, ringCentroid, hashSeed, rng } from '../../geo.js';

export const GRASS_ROOF = '#4e9a4c';   // mái tôn xanh lá nhà điều hành
const CONCRETE = '#b9b8b1', CONCRETE_D = '#a3a29b', RAIL = '#e2e5e6', BRIDGE = '#8fcfe0';
const WATER = { aerobic: '#7a5836', foam: '#cdbfa3', clarifier: '#5f7f70', green: '#3f8d5c', eq: '#6b624a', hdpe: '#1d1f22' };

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/**
 * Khung lô dùng chung cho mẫu hạ tầng: hộp trong lô (trục theo lô), hàng rào, dải cây viền, đường vòng nội bộ, cổng.
 * Trả null nếu lô quá nhỏ / méo (khi đó mẫu dùng placeholder).
 * o: { tag, strip (dải cây, m), road (bề rộng đường vòng), gateA (vị trí cổng theo trục u, tính theo phần lõi -1..1) }
 * Lõi (core) là phần bên trong đường vòng: a ∈ [-CA, CA], b ∈ [-CB, CB]; mặt trước là phía b âm (cổng).
 */
export function khungLo(lot, ctx, o = {}) {
  let f = frame(lot.ring);
  if (!f) return null;
  const m = 1.5, strip = o.strip ?? 4, road = o.road ?? 5;
  const inLot = ([x, y]) => pointInPolygon(x, y, [lot.ring]);
  let A = 0, B = 0, ok = false;
  const probe = [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]];
  // hộp lớn nhất có tâm ở tâm khung; lô hình L/méo thì thử dời tâm hộp trên lưới 5×5 (lấy hộp diện tích lớn nhất)
  let best = null;
  for (const da of [0, -0.25, 0.25, -0.15, 0.15]) for (const db of [0, -0.25, 0.25, -0.15, 0.15]) {
    const c0 = f.at(da * f.lu, db * f.lv), g = { ...f, c: c0, at: (a2, b2) => [c0[0] + f.u[0] * a2 + f.v[0] * b2, c0[1] + f.u[1] * a2 + f.v[1] * b2] };
    for (let k = 1; k >= 0.3; k -= 0.05) {
      const a2 = (f.lu / 2 - m) * k * (1 - 2 * Math.abs(da)), b2 = (f.lv / 2 - m) * k * (1 - 2 * Math.abs(db));
      if (probe.every(([i, j]) => inLot(g.at(i * a2, j * b2)))) { if (!best || a2 * b2 > best.A * best.B) best = { A: a2, B: b2, g }; break; }
    }
    if (best && da === 0 && db === 0 && best.A >= 30 && best.B >= 25) break; // hộp giữa đủ lớn: giữ như cũ
  }
  if (best) { A = best.A; B = best.B; f = best.g; ok = true; }
  if (!ok || A < 30 || B < 25) return null;
  const out = empty();
  const r = rng(hashSeed(`${lot.key}:${lot.part ?? 0}:${ctx?.seed ?? 0}:${o.tag}`));
  const pre = `${lot.key}${lot.part ? '.' + lot.part : ''}#${o.tag}`;
  let n = 0;
  const S = {
    f, A, B, r, out, strip, road,
    CA: A - strip - road, CB: B - strip - road,
    fits: ring => ring.every(inLot),
    /** Thêm khối nếu mọi đỉnh nằm trong lô; trả khối hoặc null. */
    add(b) {
      if (!S.fits(b.rings[0])) return null;
      const k = block({ ...b, lot: lot.key, id: `${pre}-${b.id || 'k'}-${n++}` });
      out.buildings.push(k);
      return k;
    },
    green(kind, ring, color, holes = []) {
      if (!S.fits(ring)) return;
      out.greens.push({ kind, rings: [ring, ...holes], ...(color && { color }) });
    },
  };
  // hàng rào: ranh lô thu vào ~1 m về tâm
  const c = ringCentroid(lot.ring), k = 1 - 1 / Math.max(10, Math.min(f.lu, f.lv) / 2);
  out.barriers.push(fence(lot.ring.map(p => [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k]), 2.2, 'fence'));
  // đường vòng nội bộ (vành có lỗ) + đường cổng xuyên dải cây ở mặt trước
  const iA = A - strip, iB = B - strip, gA = clamp((o.gateA ?? 0) * S.CA, -S.CA + road, S.CA - road);
  S.gateA = gA;
  S.green('pad', rect(f, 0, 0, 2 * iA, 2 * iB), o.roadColor || '#9c9e99', [rect(f, 0, 0, 2 * S.CA, 2 * S.CB)]);
  S.green('pad', rect(f, gA, -B + strip / 2, road + 2, strip), o.roadColor || '#9c9e99');
  // dải cây viền: mặt trước tách hai đoạn quanh cổng; hai bên ngắn lại để không chồng góc
  const L0 = gA - road / 2 - 1 + A, L1 = A - (gA + road / 2 + 1);
  if (L0 > 3) S.green('park', rect(f, -A + L0 / 2, -B + strip / 2, L0, strip));
  if (L1 > 3) S.green('park', rect(f, A - L1 / 2, -B + strip / 2, L1, strip));
  S.green('park', rect(f, 0, B - strip / 2, 2 * A, strip));
  for (const sg of [-1, 1]) S.green('park', rect(f, sg * (A - strip / 2), 0, strip, 2 * B - 2 * strip));
  // nhà bảo vệ cạnh cổng (trên dải cây)
  S.add({ id: 'baove', rings: [rect(f, gA + road / 2 + 3.2, -B + strip / 2, 4, 3.4)], h: 3.3, color: '#f1efe8', roof: '#c9573f', roofShape: 'hipped', roofHeight: 1, plain: false, name: 'Nhà bảo vệ', levels: 1 });
  return S;
}

/** Bể tròn hở: thành bê tông (vòng ngoài r, lỗ r - 0.4), cao h. Trả tâm hoặc null nếu không vừa lô. */
export function beTron(S, a, b, R, o = {}) {
  const p = S.f.at(a, b), h = o.h ?? 4;
  if (!S.add({ id: o.id || 'betron', kind: 'be-tron', rings: [circle(p, R, 48), circle(p, R - 0.4, 48)], h, color: CONCRETE, roof: CONCRETE_D, name: o.name || 'Bể tròn', levels: 1 })) return null;
  if (o.water) S.add({ id: 'nuoc', kind: 'mat-nuoc', rings: [circle(p, R - 0.42, 48)], h0: h - 0.45, h: h - 0.38, color: o.water, roof: o.water, name: 'Mặt nước', levels: 1 });
  return p;
}

/** Bể chữ nhật hở: thành dày 0.4 m, nước khối mỏng; xoay rot. Trả true nếu đặt được. */
export function beChuNhat(S, a, b, w, d, o = {}) {
  const h = o.h ?? 4.2, rot = o.rot ?? 0;
  if (!S.add({ id: o.id || 'becn', kind: 'be-chunhat', rings: [rect(S.f, a, b, w, d, rot), rect(S.f, a, b, w - 0.8, d - 0.8, rot)], h, color: CONCRETE, roof: CONCRETE_D, name: o.name || 'Bể', levels: 1 })) return false;
  if (o.water) S.add({ id: 'nuoc', kind: 'mat-nuoc', rings: [rect(S.f, a, b, w - 0.84, d - 0.84, rot)], h0: h - 0.6, h: h - 0.54, color: o.water, roof: o.water, name: 'Mặt nước', levels: 1 });
  return true;
}

/** Lan can: khung rỗng rất mảnh quanh hình chữ nhật, trên đỉnh thành h. */
export function lanCan(S, a, b, w, d, h, rot = 0) {
  S.add({ id: 'lancan', rings: [rect(S.f, a, b, w, d, rot), rect(S.f, a, b, w - 0.12, d - 0.12, rot)], h0: h, h: h + 1.05, color: RAIL, roof: RAIL, name: 'Lan can', levels: 1 });
}

/** Nhà mái dốc (gabled) tường trắng. */
export function nha(S, a, b, w, d, h, roof, name, o = {}) {
  return S.add({ id: o.id || 'nha', rings: [rect(S.f, a, b, w, d)], h, color: o.color || '#f3f2ec', roof, roofShape: o.roofShape || 'gabled', roofHeight: o.roofHeight ?? Math.min(2.4, Math.min(w, d) * 0.16), plain: false, name, levels: o.levels });
}

export function xlnt(lot, ctx) {
  const S = khungLo(lot, ctx, { tag: 'xlnt', gateA: 0.3 });
  if (!S) return placeholder(lot);
  const { f, CA, CB, r } = S;
  const s = clamp(Math.sqrt(lot.areaM2 / 19500), 0.6, 1.4);
  // nền bê tông / sỏi trong lõi
  S.green('paved', rect(f, 0, 0, 2 * CA, 2 * CB), '#c4c1b6');

  // Vùng 1 (phía tây): 2 bể lắng tròn có cầu gạt bùn
  const R = clamp(Math.min(13.5 * s, (2 * CB - 6) / 4, CA * 0.3), 6, 18);
  const a1 = -CA + R + 0.5;
  for (const sg of [-1, 1]) {
    const b1 = sg * Math.min(R + 2, CB - R - 0.5);
    const p = beTron(S, a1, b1, R, { name: 'Bể lắng tròn', water: WATER.clarifier });
    if (!p) continue;
    // máng thu nước vòng trong, giếng phân phối giữa, trụ giữa
    S.add({ id: 'mangthu', rings: [circle(p, R - 0.42, 48), circle(p, R - 1.3, 48)], h0: 3.55, h: 3.85, color: CONCRETE_D, roof: CONCRETE_D, name: 'Máng thu', levels: 1 });
    S.add({ id: 'gieng', rings: [circle(p, 2.6, 24), circle(p, 2.35, 24)], h0: 2.6, h: 4.1, color: CONCRETE, roof: CONCRETE_D, name: 'Giếng phân phối', levels: 1 });
    S.add({ id: 'tru', rings: [circle(p, 1.1, 16)], h0: 3.6, h: 5.4, color: '#9fb0b8', roof: '#8d9ea6', name: 'Trụ giữa cầu gạt', levels: 1 });
    // cầu gạt bùn: dầm xanh nhạt từ tâm ra thành, mặt cầu + hai dầm biên, cụm động cơ ở đầu ngoài
    const th = r() * Math.PI * 2, L = R + 0.3, cs = Math.cos(th), sn = Math.sin(th);
    const mid = [a1 + cs * L / 2, b1 + sn * L / 2];
    S.add({ id: 'caugat', kind: 'cau-gat', rings: [rect(f, mid[0], mid[1], L, 1.5, th)], h0: 4.3, h: 4.55, color: BRIDGE, roof: BRIDGE, name: 'Cầu gạt bùn', levels: 1 });
    for (const e of [-0.68, 0.68]) S.add({ id: 'caugat-dam', kind: 'cau-gat', rings: [rect(f, mid[0] - sn * e, mid[1] + cs * e, L, 0.12, th)], h0: 4.55, h: 5.45, color: BRIDGE, roof: BRIDGE, name: 'Dầm cầu gạt', levels: 1 });
    S.add({ id: 'dongco', rings: [rect(f, a1 + cs * (R - 0.9), b1 + sn * (R - 0.9), 1.6, 2.2, th)], h0: 4.0, h: 5.3, color: '#3f7fb0', roof: '#3a6f9a', name: 'Động cơ cầu gạt', levels: 1 });
  }

  // Vùng 2 (giữa): dãy bể hiếu khí phía sau, dưới là bể điều hoà / khử trùng / chứa
  const a2 = -CA + 2 * R + 6;
  const avail = Math.max(20, 2 * CA - 2 * R - 6 - Math.max(24, 34 * s));
  let n = 4 + Math.floor(r() * 3);
  let wt = clamp(8.5 * s, 5, 11);
  while (n > 4 && n * wt + (n - 1) * 0.5 > avail) n--;
  wt = Math.max(4.5, Math.min(wt, (avail - (n - 1) * 0.5) / n));
  const WB = n * wt + (n - 1) * 0.5;
  const Lt = clamp(Math.min(2 * CB * 0.56, 42 * s), 12, 60);
  const bB = CB - Lt / 2 - 0.5;
  for (let i = 0; i < n; i++) {
    const a = a2 + wt / 2 + i * (wt + 0.5);
    if (!beChuNhat(S, a, bB, wt, Lt, { name: 'Bể hiếu khí (aerotank)', water: WATER.aerobic })) continue;
    // bọt sủi trên mặt nước nâu
    for (let k = 0; k < 7; k++) {
      const p = S.f.at(a + (r() - 0.5) * (wt - 2.6), bB + (r() - 0.5) * (Lt - 3));
      S.add({ id: 'bot', rings: [circle(p, 0.6 + r() * 0.7, 10)], h0: 3.66, h: 3.7, color: WATER.foam, roof: WATER.foam, name: 'Bọt khí', levels: 1 });
    }
  }
  // lối đi ngang giữa dãy bể, lan can biên dãy và hai bên lối đi
  const aB = a2 + WB / 2;
  S.add({ id: 'loidi', rings: [rect(f, aB, bB, WB, 1.4)], h0: 4.2, h: 4.4, color: '#c9c9c4', roof: '#c9c9c4', name: 'Lối đi trên bể', levels: 1 });
  lanCan(S, aB, bB, WB + 0.1, Lt + 0.1, 4.2);
  for (const e of [-0.72, 0.72]) S.add({ id: 'lancan', rings: [rect(f, aB, bB + e, WB, 0.07)], h0: 4.4, h: 5.4, color: RAIL, roof: RAIL, name: 'Lan can', levels: 1 });
  // máy thổi khí: hộp nhỏ cạnh dãy bể
  S.add({ id: 'maythoi', rings: [rect(f, aB, CB - Lt - 3.2, Math.min(WB * 0.4, 12), 3)], h: 3.2, color: '#d8dad6', roof: '#7f9cb0', name: 'Nhà máy thổi khí', plain: false, levels: 1 });

  // bể điều hoà, khử trùng, chứa sau xử lý (nước xanh lục), ống nối sang bể lắng
  const Dd = 2 * CB - Lt - 6, dd = Math.min(Dd - 2, 22 * s);
  if (dd >= 6) {
    const bF = -CB + dd / 2 + 0.5, parts = [['Bể điều hoà', 0.4, WATER.eq], ['Bể khử trùng', 0.3, WATER.green], ['Bể chứa sau xử lý', 0.3, WATER.green]];
    let x = a2;
    for (const [name, k, water] of parts) {
      const w = WB * k - 0.7;
      if (beChuNhat(S, x + w / 2, bF, w, dd, { name, water }) && name === 'Bể khử trùng')
        for (let j = 1; j < 4; j++) // vách ngăn dòng chảy zigzag
          S.add({ id: 'vach', rings: [rect(f, x + w / 2 + (j % 2 ? 0.8 : -0.8), bF - dd / 2 + j * dd / 4, w - 2.4, 0.25)], h0: 2.6, h: 4.0, color: CONCRETE, roof: CONCRETE_D, name: 'Vách ngăn', levels: 1 });
      x += w + 0.7;
    }
  }
  S.add({ id: 'ong', rings: [rect(f, a2 - 3, 0, 6.2, 1.1)], h0: 3.6, h: 4.3, color: '#7d8a92', roof: '#7d8a92', name: 'Ống / cầu ống', levels: 1 });

  // Vùng 3 (phía đông): nhà điều hành, nhà hoá chất, nhà ép bùn + bể nén bùn, hồ sự cố HDPE
  const a3 = a2 + WB + 6, W3 = CA - a3;
  if (W3 >= 14) {
    const ac = a3 + W3 / 2;
    const wo = Math.min(W3 - 3, 26 * s), dop = clamp(12 * s, 8, 15);
    let bf = -CB + 3;
    S.green('lawn', rect(f, ac, bf + dop / 2, Math.min(W3 - 0.5, wo + 4), dop + 5));
    nha(S, ac, bf + dop / 2 + 2, wo, dop, 7.4, GRASS_ROOF, 'Nhà điều hành', { levels: 2, id: 'dieuhanh' });
    bf += dop + 8;
    const wc = Math.min(W3 - 3, 15 * s), dc = clamp(9 * s, 6, 11);
    if (bf + dc < CB - 8) { nha(S, a3 + wc / 2 + 1, bf + dc / 2, wc, dc, 5, '#2f8a6a', 'Nhà hoá chất, kho', { id: 'hoachat', levels: 1 }); bf += dc + 4; }
    // nhà ép bùn (khung thép mái tôn xám) + bể nén bùn tròn
    const rt = clamp(5 * s, 3.5, 6.5);
    if (bf + 2 * rt < CB - 6 && W3 > 2 * rt + 12) {
      beTron(S, CA - rt - 1, bf + rt, rt, { name: 'Bể nén bùn', water: WATER.eq, h: 4.5 });
      S.add({ id: 'epbun', rings: [rect(f, a3 + (W3 - 2 * rt - 3) / 2 + 0.5, bf + rt, W3 - 2 * rt - 4, 2 * rt)], h: 6, color: '#dfe2e2', roof: '#8fa3ad', roofShape: 'gabled', roofHeight: 1.2, name: 'Nhà ép bùn', levels: 1 });
      bf += 2 * rt + 5;
    }
    // hồ sự cố: bờ bê tông/đất, lót HDPE đen
    const dp = Math.min(CB - bf - 0.5, 45 * s), wp = W3 - 1;
    if (dp >= 8 && wp >= 10) {
      const bp = CB - dp / 2 - 0.5;
      if (S.add({ id: 'hosuco', kind: 'ho-su-co', rings: [rect(f, ac, bp, wp, dp), rect(f, ac, bp, wp - 3, dp - 3)], h: 0.9, color: '#9a9a90', roof: '#8d8c82', name: 'Hồ sự cố (lót HDPE)', levels: 1 }))
        S.add({ id: 'hdpe', rings: [rect(f, ac, bp, wp - 3.05, dp - 3.05)], h0: 0.15, h: 0.3, color: WATER.hdpe, roof: WATER.hdpe, name: 'Màng HDPE', levels: 1 });
    }
  }
  return S.out;
}
