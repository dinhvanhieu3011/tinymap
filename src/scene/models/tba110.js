// Mẫu trạm biến áp 110/22 kV ngoài trời (lô HT-06, HT-08).
// Sân thiết bị nền sỏi: khung giàn cổng thép, trụ đỡ thiết bị, máy biến áp lực (cánh tản nhiệt, sứ, bình dầu phụ),
// tường ngăn cháy, mương cáp; nhà điều hành 2 tầng, nhà xe, nhà bảo vệ, nhà bơm; hàng rào, cổng, đường nội bộ.
// Có spec (GPXD): diện tích, chiều cao đúng theo spec. Vị trí từng hạng mục là ước lượng (giấy phép không có mặt bằng):
// nhà điều hành + bảo vệ sát cạnh dài nhất của lô (coi là phía đường), sân TBA phía trong.
import { frame, rect, circle, block, fence, empty } from './kit.js';
import { hashSeed, rng, pointInPolygon } from '../../geo.js';

const COL = {
  gravel: '#a9a79f', road: '#6c6f73', lawn: '#8dbf62', steel: '#9ba4ab', beam: '#8e979e',
  trafo: '#79828a', fin: '#69727a', porcelain: '#a5714f', concrete: '#c6c2b8',
  white: '#f3f2ec', roof: '#c3c7cb', carRoof: '#5f7f9c', post: '#8a9096',
};

// ---------- công cụ bố trí dùng chung (trambom.js dùng lại) ----------

/** Khung cục bộ của lô: trục a dọc chiều dài, trục t vuông góc, t dương về phía cạnh dọc dài nhất (coi là phía đường). */
export function localFrame(ring) {
  const f = frame(ring);
  if (!f) return null;
  const n = ring.length;
  let edge = 0, best = -1;
  for (let i = 0; i < n; i++) { // cạnh dài nhất tính theo hình chiếu lên trục u (cạnh dọc lô)
    const p = ring[i], q = ring[(i + 1) % n], sc = Math.abs((q[0] - p[0]) * f.u[0] + (q[1] - p[1]) * f.u[1]);
    if (sc > best) { best = sc; edge = i; }
  }
  const ab = p => [(p[0] - f.c[0]) * f.u[0] + (p[1] - f.c[1]) * f.u[1], (p[0] - f.c[0]) * f.v[0] + (p[1] - f.c[1]) * f.v[1]];
  const s = ab(ring[edge])[1] + ab(ring[(edge + 1) % n])[1] >= 0 ? 1 : -1;
  const loc = p => { const [a, b] = ab(p); return [a, s * b]; };
  return {
    f, s, edge, ring, poly: ring.map(loc), loc,
    at: (a, t) => f.at(a, s * t),
    R: (a, t, w, d) => rect(f, a, s * t, w, d),
  };
}

// đoạn giao dài nhất của đường t = const với đa giác (toạ độ cục bộ)
function span(poly, t) {
  const xs = [];
  for (let i = 0, n = poly.length; i < n; i++) {
    const [a0, t0] = poly[i], [a1, t1] = poly[(i + 1) % n];
    if ((t0 > t) !== (t1 > t)) xs.push(a0 + ((t - t0) / (t1 - t0)) * (a1 - a0));
  }
  xs.sort((x, y) => x - y);
  let best = null;
  for (let i = 0; i + 1 < xs.length; i += 2) if (!best || xs[i + 1] - xs[i] > best[1] - best[0]) best = [xs[i], xs[i + 1]];
  return best;
}

/** Hình chữ nhật (theo trục a, t) gần lớn nhất nằm trong lô, lùi m mét. null nếu không có. */
export function innerBox(L, m) {
  const ts = L.poly.map(p => p[1]), lo = Math.min(...ts), hi = Math.max(...ts), N = 24;
  let best = null;
  for (let i = 0; i <= N; i++) for (let j = i + 1; j <= N; j++) {
    const t0 = lo + m + ((hi - lo - 2 * m) * i) / N, t1 = lo + m + ((hi - lo - 2 * m) * j) / N;
    if (t1 - t0 < 1) continue;
    let a0 = -Infinity, a1 = Infinity, ok = true;
    for (let k = 0; k <= 6; k++) {
      const t = Math.min(hi - 1e-6, Math.max(lo + 1e-6, t0 - m + ((t1 - t0 + 2 * m) * k) / 6));
      const sp = span(L.poly, t);
      if (!sp) { ok = false; break; }
      a0 = Math.max(a0, sp[0] + m); a1 = Math.min(a1, sp[1] - m);
    }
    if (!ok || a1 - a0 < 1) continue;
    const area = (a1 - a0) * (t1 - t0);
    if (!best || area > best.area) best = { a0, a1, t0, t1, area };
  }
  return best;
}

/**
 * Hàng rào quanh lô, chừa cổng rộng 2·half trên cạnh dài nhất tại toạ độ cục bộ a = gA.
 * Trả { barrier, road(w, tEnd): vòng đường vào cổng tới t = tEnd, pillars: [p, p] chân trụ cổng }.
 */
export function fenceGate(L, gA, half = 4, height = 2.4) {
  // hàng rào co ~0,8 m vào trong ranh lô (đỉnh trên ranh / góc nhọn không chờm ra ngoài, không đè hàng rào lô bên cạnh)
  const c0 = L.ring.reduce((s, q) => [s[0] + q[0] / L.ring.length, s[1] + q[1] / L.ring.length], [0, 0]);
  const R0 = Math.max(10, ...L.ring.map(q => Math.hypot(q[0] - c0[0], q[1] - c0[1]))), kk0 = 1 - 0.8 / R0;
  const ring = L.ring.map(q => [c0[0] + (q[0] - c0[0]) * kk0, c0[1] + (q[1] - c0[1]) * kk0]), n = ring.length, i = L.edge;
  const p = ring[i], q = ring[(i + 1) % n], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
  if (len < 2 * half + 4) return { barrier: fence(ring, height), road: () => null, pillars: [] };
  const pl = L.loc(p), ql = L.loc(q), da = ql[0] - pl[0];
  const d = half / len;
  const k = Math.min(1 - d - 0.02, Math.max(d + 0.02, Math.abs(da) < 1e-6 ? 0.5 : (gA - pl[0]) / da));
  const nx = -(q[1] - p[1]) / len, ny = (q[0] - p[0]) / len; // pháp tuyến vào trong (vòng CCW)
  const on = (kk, inset = 0) => [p[0] + (q[0] - p[0]) * kk + nx * inset, p[1] + (q[1] - p[1]) * kk + ny * inset];
  const pts = [on(k + d)];
  for (let j = 1; j <= n; j++) pts.push(ring[(i + j) % n]);
  pts.push(on(k - d));
  const road = (w, tEnd) => {
    const e = (w / 2) / len, A = on(k - e, 0.3), B = on(k + e, 0.3);
    const tm = L.loc(on(k, 0.3))[1], depth = tm - tEnd;
    if (depth <= 0.5) return null;
    return [A, B, [B[0] + nx * depth, B[1] + ny * depth], [A[0] + nx * depth, A[1] + ny * depth]];
  };
  return { barrier: { kind: 'fence', height, pts }, road, pillars: [on(k - d - 0.02, 0.7), on(k + d + 0.02, 0.7)] };
}

/** Bỏ khối / vùng có đỉnh ra ngoài lô (lưới an toàn cho lô méo). */
export function keepIn(lot, out) {
  const P = [lot.ring], ok = r => r.every(([x, y]) => pointInPolygon(x, y, P));
  out.buildings = out.buildings.filter(b => ok(b.rings[0]));
  out.greens = out.greens.filter(g => ok(g.rings[0]));
  out.waters = out.waters.filter(w => ok(w.rings[0]));
  return out;
}

// ---------- mẫu TBA ----------

/** Chương trình hạng mục: theo spec GPXD nếu có, không thì tỉ lệ theo diện tích lô. */
function program(lot, spec) {
  if (spec) {
    const it = Object.fromEntries(spec.items.map(x => [x.id, x]));
    const pick = id => it[id] && { id, name: it[id].name, area: it[id].areaM2, h: it[id].heightM, levels: it[id].levels || 1, src: true };
    return {
      dh: pick('nha-dieu-hanh'),
      xe: ['nha-xe-1', 'nha-xe-2'].map(pick).filter(Boolean),
      bv: pick('nha-bao-ve'),
      bom: pick('nha-bom'),
      yards: spec.items.filter(x => x.kind === 'yard').map(x => ({ id: x.id, name: x.name, area: x.areaM2, H: x.heightM, n: 2, src: true })),
    };
  }
  const A = lot.areaM2, clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  return {
    dh: { id: 'nha-dieu-hanh', name: 'Nhà điều hành', area: clamp(A * 0.025, 160, 400), h: 8.6, levels: 2 },
    xe: [{ id: 'nha-xe-1', name: 'Nhà để xe', area: clamp(A * 0.008, 48, 132), h: 3.3, levels: 1 }],
    bv: { id: 'nha-bao-ve', name: 'Nhà bảo vệ', area: 24, h: 4, levels: 1 },
    bom: { id: 'nha-bom', name: 'Nhà bơm', area: 20, h: 4, levels: 1 },
    yards: [{ id: 'san-tba-1', name: 'Sân trạm biến áp', area: A * 0.3, H: 16, n: A >= 12000 ? 3 : 2 }],
  };
}

export function tba110(lot, ctx = {}) {
  const out = empty();
  const L = localFrame(lot.ring);
  if (!L) return out;
  const box = innerBox(L, 3);
  if (!box || box.a1 - box.a0 < 30 || box.t1 - box.t0 < 26) return out;
  const r = rng(hashSeed(`${lot.key}:${ctx.seed ?? 0}`));
  const P = program(lot, ctx.specs?.[lot.spec]);

  // lật trục a theo seed: cổng ở đầu này hay đầu kia của lô
  const m = r() < 0.5 ? 1 : -1;
  const A0 = m > 0 ? box.a0 : -box.a1, A1 = m > 0 ? box.a1 : -box.a0, T0 = box.t0, T1 = box.t1;
  const R = (a, t, w, d) => L.R(m * a, t, w, d);
  const Rb = (a0, a1, t0, t1) => R((a0 + a1) / 2, (t0 + t1) / 2, a1 - a0, t1 - t0);
  let n = 0;
  const add = o => { out.buildings.push(block({ lot: lot.key, id: `${lot.key}#tba-${n++}`, ...o })); };
  const pole = (a, t, s, h0, h, color, name) => add({ rings: [R(a, t, s, s)], h0, h, color, roof: color, name });

  // --- dải phía đường: cổng, nhà bảo vệ, nhà điều hành, nhà xe ---
  const D = T1 - T0, U = A1 - A0;
  const bldD = Math.min(14, Math.max(8, D * 0.2));
  const tRow = T1 - 1;                    // mép trước dãy nhà
  const tR = tRow - bldD - 3 - 3;         // tim đường nội bộ (rộng 6 m) sau dãy nhà
  const gA = A0 + 6;                      // tim cổng

  const g = fenceGate(L, m * gA, 4);
  out.barriers.push(g.barrier);
  for (const p of g.pillars) add({ rings: [circle(p, 0.45, 8)], h: 2.9, color: COL.concrete, roof: COL.concrete, name: 'Trụ cổng' });
  const gr = g.road(6, tR);
  if (gr) out.greens.push({ kind: 'paved', color: COL.road, rings: [gr] });

  let a = gA + 4;
  const house = (it, d, opts = {}) => {
    if (!it) return;
    const w = it.area / d;
    if (a + w > A1) return;
    add({ rings: [R(a + w / 2, tRow - d / 2, w, d)], h: it.h, levels: it.levels, color: COL.white, roof: opts.roof || COL.roof,
      plain: opts.plain ?? false, name: it.name, kind: it.id, estimated: !it.src });
    a += w + (opts.gap ?? 5);
  };
  house(P.bv, Math.min(5, bldD), { gap: 6 });
  // nhà điều hành: mái hiên sảnh (minHeight > 0, không tính diện tích xây)
  const dhW = P.dh.area / bldD;
  if (a + dhW <= A1) add({ rings: [R(a + dhW / 2, tRow + 1, Math.min(6, dhW * 0.3), 2)], h0: 3.4, h: 3.7, color: COL.roof, roof: COL.roof, name: 'Mái sảnh' });
  house(P.dh, bldD, { gap: 5 });
  // nhà xe: cột thép + mái tôn đúng diện tích spec
  for (const it of P.xe) {
    const d = Math.min(8, bldD), w = it.area / d, ca = a + w / 2, ct = tRow - d / 2;
    if (a + w > A1) break;
    for (const [x, y] of [[-1, -1], [0, -1], [1, -1], [-1, 1], [0, 1], [1, 1]]) pole(ca + x * (w / 2 - 0.3), ct + y * (d / 2 - 0.3), 0.25, 0, it.h - 0.3, COL.post, 'Cột nhà xe');
    add({ rings: [R(ca, ct, w, d)], h0: it.h - 0.3, h: it.h, color: COL.carRoof, roof: COL.carRoof, name: it.name, kind: it.id, estimated: !it.src });
    a += w + 4;
  }

  // --- đường nội bộ dọc trước các sân ---
  const tY1 = tR - 3 - 2, Ymax = tY1 - T0;
  if (Ymax < 14) return keepIn(lot, out);
  const Y = Math.min(Ymax, 50);
  const gap = 6, room = U - 4 - 16;
  let lens = P.yards.map(y => y.area / Y);
  const need = lens.reduce((s, x) => s + x, 0) + gap * (lens.length - 1);
  if (need > room) lens = lens.map(x => (x * (room - gap * (lens.length - 1))) / (need - gap * (lens.length - 1)));
  let ya = A0 + 2;
  P.yards.forEach((y, i) => { yard(y, ya, ya + lens[i], tY1 - Y, tY1); ya += lens[i] + gap; });
  const yEnd = ya - gap;
  out.greens.push({ kind: 'paved', color: COL.road, rings: [Rb(A0, Math.min(A1, yEnd + 14), tR - 3, tR + 3)] });

  // nhà bơm + bể nước PCCC sau sân cuối
  if (P.bom) {
    const d = 4.5, w = P.bom.area / d;
    add({ rings: [R(yEnd + 4 + w / 2, tY1 - d / 2, w, d)], h: P.bom.h, color: COL.white, roof: COL.roof, plain: false, name: P.bom.name, kind: P.bom.id, estimated: !P.bom.src });
    add({ rings: [R(yEnd + 4 + 4, tY1 - d - 2 - 3, 8, 6)], h: 0.6, color: COL.concrete, roof: '#9aa7ad', name: 'Bể nước PCCC' });
  }
  // đất dự trữ (giai đoạn sau): cỏ
  if (A1 - (yEnd + 16) > 6) out.greens.push({ kind: 'lawn', color: COL.lawn, rings: [Rb(yEnd + 16, A1, T0, tY1)] });
  if (tY1 - Y - T0 > 4) out.greens.push({ kind: 'lawn', color: COL.lawn, rings: [Rb(A0, Math.min(A1, yEnd + 14), T0, tY1 - Y - 1)] });
  return keepIn(lot, out);

  /** Sân thiết bị [a0, a1] × [t0, t1] (t1 sát đường nội bộ), khung giàn cao nhất = y.H. */
  function yard(y, a0, a1, t0, t1) {
    const Ly = a1 - a0, Dy = t1 - t0, H = y.H;
    out.greens.push({ kind: 'paved', color: COL.gravel, rings: [Rb(a0, a1, t0, t1)] });
    out.barriers.push(fence(Rb(a0 - 0.6, a1 + 0.6, t0 - 0.6, t1 + 0.6), 2.2));

    // khung giàn cổng: hàng cột thép + xà ngang gần đỉnh; giàn đường dây (cao = H) và giàn thanh cái (thấp hơn)
    const nb = Math.max(2, Math.round((Ly - 4) / 8));
    const cols = Array.from({ length: nb + 1 }, (_, k) => a0 + 2 + ((Ly - 4) * k) / nb);
    const gantry = (t, h) => {
      for (const c of cols) pole(c, t, 0.5, 0, h, COL.steel, 'Cột cổng');
      for (let k = 0; k < nb; k++) add({ rings: [R((cols[k] + cols[k + 1]) / 2, t, cols[k + 1] - cols[k] - 0.5, 0.4)], h0: h - 1.0, h: h - 0.3, color: COL.beam, roof: COL.beam, name: 'Xà giàn' });
    };
    const tL = t0 + 2.5, tT = t1 - 6;
    gantry(tL, H);
    const tB = Math.min(tL + Math.max(7, (tT - tL) * 0.3), tT - 4);
    if (tB - tL > 2) gantry(tB, Math.min(H * 0.65, 11));
    if (tT - tB > 9) {
      // trụ đỡ thiết bị (máy cắt, dao cách ly, TU/TI): mỗi ngăn 3 pha, đầu sứ trên đỉnh
      for (let t = tB + 3, row = 0; t < tT - 5.5 && row < 4; t += 3.5, row++) {
        const hs = 4 + r() * 1;
        for (let k = 0; k < nb; k++) {
          const ac = (cols[k] + cols[k + 1]) / 2;
          for (const ph of [-2, 0, 2]) {
            pole(ac + ph, t, 0.4, 0, hs, COL.steel, 'Trụ đỡ thiết bị');
            pole(ac + ph, t, 0.28, hs, hs + 1.4, COL.porcelain, 'Sứ thiết bị');
          }
        }
      }
    }

    // máy biến áp lực hàng sát đường (dễ vận chuyển), tường ngăn cháy giữa các máy, mương cáp dọc mép sân
    const nT = Dy >= 14 ? y.n : 0;
    for (let i = 0; i < nT; i++) {
      transformer(a0 + (Ly * (i + 0.5)) / nT, tT);
      if (i > 0 && Ly / nT > 10.5) add({ rings: [R(a0 + (Ly * i) / nT, tT, 0.4, 8)], h: 6.5, color: COL.concrete, roof: COL.concrete, name: 'Tường ngăn cháy' });
    }
    add({ rings: [R((a0 + a1) / 2, t1 - 1.2, Ly - 3, 0.8)], h: 0.25, color: '#9b978f', roof: '#9b978f', name: 'Mương cáp' });
    add({ rings: [R(a0 + 2, (tL + tT) / 2, 0.8, Math.max(1, tT - tL - 6))], h: 0.25, color: '#9b978f', roof: '#9b978f', name: 'Mương cáp' });
  }

  /** Máy biến áp lực: bệ + hố dầu, thân 6 × 4 × 4 m, cánh tản nhiệt hai bên, bình dầu phụ, sứ cao áp (về phía giàn) và hạ áp trên nóc. */
  function transformer(ac, tc) {
    add({ rings: [R(ac, tc, 9, 7)], h: 0.3, color: COL.concrete, roof: '#8f8c86', name: 'Bệ máy biến áp' });
    add({ rings: [R(ac, tc, 6, 4)], h0: 0.3, h: 4.3, color: COL.trafo, roof: COL.trafo, name: 'Máy biến áp', kind: 'may-bien-ap' });
    for (const side of [-1, 1]) for (let k = 0; k < 6; k++) {
      add({ rings: [R(ac + side * 3.6, tc - 1.6 + k * 0.64, 1.1, 0.16)], h0: 0.8, h: 3.9, color: COL.fin, roof: COL.fin, name: 'Cánh tản nhiệt' });
    }
    // bình dầu phụ trên giá
    for (const x of [-1.2, 1.2]) pole(ac + x, tc + 1.5, 0.2, 4.3, 4.9, COL.post, 'Giá bình dầu');
    add({ rings: [R(ac, tc + 1.5, 3.2, 0.9)], h0: 4.9, h: 5.7, color: COL.trafo, roof: COL.trafo, name: 'Bình dầu phụ' });
    for (const x of [-1.6, 0, 1.6]) pole(ac + x, tc - 1.1, 0.36, 4.3, 6.6, COL.porcelain, 'Sứ cao áp');
    for (const x of [-1.8, -0.6, 0.6, 1.8]) pole(ac + x, tc + 0.4, 0.24, 4.3, 5.3, COL.porcelain, 'Sứ hạ áp');
  }
}
