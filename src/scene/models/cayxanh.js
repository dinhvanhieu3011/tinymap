// Mẫu lô cây xanh (CX-*, CD-*): không có nhà. Thảm cỏ cả lô, cây theo mật độ params.density:
//   'thua' (mặc định): vài khóm cây nhỏ rải trên cỏ + hàng cây dọc ranh;
//   'kin': rừng cây ('wood') phủ gần hết lô, chừa viền cỏ 1 m.
// Lô hẹp dài (dải cách ly): cỏ + hàng cây chạy dọc trục dài.
import { frame, rect, circle, empty } from './kit.js';
import { rng, hashSeed, pointInRing, ensureCCW } from '../../geo.js';
import { GRASS, within } from './factory.js';

/** Vành lô co vào d mét theo khung (đúng cho lô gần chữ nhật; lô méo thì thử co ít hơn). */
function shrink(lot, f, d) {
  for (let k = d; k >= 0.5; k *= 0.6) {
    const s = 1 - 2 * k / Math.max(1, f.lv); // co theo cạnh ngắn
    const t = 1 - 2 * k / Math.max(1, f.lu);
    const q = ensureCCW(lot.ring.map(p => {
      const x = p[0] - f.c[0], y = p[1] - f.c[1], a = x * f.u[0] + y * f.u[1], b = x * f.v[0] + y * f.v[1];
      return f.at(a * t, b * s);
    }));
    if (q.every(p => pointInRing(p[0], p[1], lot.ring))) return q;
  }
  return null;
}

export function cayxanh(lot, ctx) {
  const out = empty();
  out.greens.push({ kind: 'lawn', color: GRASS, rings: [lot.ring] });
  const f = frame(lot.ring);
  if (!f) return out;
  const r = rng(hashSeed(`${lot.key}:${lot.part || 0}:${ctx?.seed ?? 0}`));
  const dense = lot.params?.density === 'kin';

  if (dense) {
    const q = shrink(lot, f, 1);
    out.greens.push({ kind: 'wood', rings: [q || lot.ring] });
    return out;
  }

  if (f.lv < 30) {
    // dải hẹp: một (hoặc hai) hàng cây dọc trục dài, đứt đoạn mỗi ~40 m
    const rows = f.lv >= 16 ? [-f.lv / 4, f.lv / 4] : [0];
    const wd = Math.min(4, f.lv * 0.35);
    for (const b of rows) for (let a = -f.lu / 2 + 3; a < f.lu / 2 - 3; a += 40) {
      const w = Math.min(34, f.lu / 2 - 3 - a);
      if (w < 6) continue;
      const q = rect(f, a + w / 2, b, w, wd);
      if (within(q, lot.ring)) out.greens.push({ kind: 'wood', rings: [q] });
    }
    return out;
  }

  // lô rộng: khóm cây tròn rải trên cỏ (~12% diện tích) + hàng cây dọc cạnh dài
  const want = 0.12 * lot.areaM2;
  let got = 0;
  const spots = [];
  for (let i = 0; i < 400 && got < want; i++) {
    const rr = 6 + r() * 9, a = (r() - 0.5) * (f.lu - 2 * rr - 6), b = (r() - 0.5) * (f.lv - 2 * rr - 6);
    if (spots.some(s => Math.hypot(s[0] - a, s[1] - b) < s[2] + rr + 8)) continue;
    const q = circle(f.at(a, b), rr, 14);
    if (!within(q, lot.ring)) continue;
    spots.push([a, b, rr]);
    out.greens.push({ kind: 'wood', rings: [q] });
    got += Math.PI * rr * rr;
  }
  for (const b of [-f.lv / 2 + 4, f.lv / 2 - 4]) {
    const q = rect(f, 0, b, f.lu - 12, 3);
    if (within(q, lot.ring) && !spots.some(s => Math.abs(s[1] - b) < s[2] + 3)) out.greens.push({ kind: 'park', rings: [q] });
  }
  return out;
}
