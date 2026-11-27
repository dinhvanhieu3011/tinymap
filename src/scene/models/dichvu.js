// Mẫu lô dịch vụ (CC-*): nhà dịch vụ / văn phòng 3–6 tầng (đế 1 tầng rộng hơn + thân), bãi xe có mái,
// cổng + nhà bảo vệ, thảm cỏ, sân trước có cây, dải cây viền. Diện tích xây ≤ params.coverage × lô, lùi ranh ≥ 6 m.
import { frame, rect, empty, FLOOR_H } from './kit.js';
import { rng, hashSeed } from '../../geo.js';
import { GRASS, CONCRETE, site, maker, entrance, parking, edgeStrips } from './factory.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export function dichvu(lot, ctx) {
  const out = empty();
  out.greens.push({ kind: 'lawn', color: GRASS, rings: [lot.ring] });
  const f = frame(lot.ring);
  const cov = lot.params?.coverage ?? 0.7;
  if (!f || f.lu < 24 || f.lv < 24 || !cov) return out;
  const r = rng(hashSeed(`${lot.key}:${lot.part || 0}:${ctx?.seed ?? 0}`));
  const st = site(lot, f), mk = maker(lot, out, cov * lot.areaM2);
  const lv = 3 + Math.floor(r() * 4); // 3–6 tầng
  const H = Math.max(lot.params?.height || 0, 4.6 + (lv - 1) * FLOOR_H + 0.6); // đế 4,6 m + các tầng trên
  const wall = ['#eef0f2', '#f1e9dc', '#e3ecf1'][Math.floor(r() * 3)], glass = '#9fc8d8';

  // toà nhà: chiếm ~35% lô (không quá trần mật độ), dài theo trục u, lùi ranh 6 m, lệch về phía sau để có sân trước
  const share = Math.min(0.35, cov * 0.8);
  const w = clamp(f.lu * 0.6, 16, f.lu - 16), d = clamp(share * lot.areaM2 / w, 12, Math.min(26, f.lv * 0.4));
  let main = null;
  for (const k of [1, 0.85, 0.7, 0.55]) {
    main = st.find(w * k, d, 0, f.lv * 0.12, 6, 3);
    if (main) { main.w = w * k; break; }
  }
  if (main) {
    st.add(main.ring);
    const md = d, realW = main.w;
    // đế 1 tầng kính (sảnh, dịch vụ) + thân nhiều tầng lùi vào
    mk.b({ kind: 'service', rings: [main.ring], h: 4.6, levels: 1, plain: false, color: glass, roof: '#dfe2e4', name: 'Sảnh dịch vụ' });
    mk.b({ kind: 'service', rings: [rect(f, main.a, main.b + md * 0.1, realW * 0.82, md * 0.7)], h0: 4.6, h: H, levels: lv, plain: false, color: wall, roof: '#d4d8db', name: 'Nhà dịch vụ' });
    // sân trước: lát + bồn cỏ có cây
    const yard = st.find(realW * 0.8, 10, main.a, main.b - md / 2 - 7, 3, 1.5);
    if (yard) {
      st.add(yard.ring, st.gnd);
      out.greens.push({ kind: 'pad', color: CONCRETE, rings: [yard.ring] });
      for (const s of [-1, 1]) out.greens.push({ kind: 'park', color: GRASS, rings: [rect(f, yard.a + s * realW * 0.25, yard.b, realW * 0.18, 5)] });
    }
  }

  const g = entrance(lot, st, mk, out, r);
  const [pa, pb] = g ? st.ab(g.at(0, 20)) : [0, -f.lv / 2 + 12];
  const pw = clamp(f.lu * 0.35, 20, 50);
  const ps = r() < 0.5 ? 1 : -1;
  for (const [k, rows] of [[1, f.lv > 60 ? 2 : 1], [0.7, 1], [0.5, 1], [0.35, 1]]) if (parking(st, mk, out, Math.max(10, pw * k), pa + ps * 15, pb, rows)) break;
  out.greens.push(...edgeStrips(lot, st, g));
  return out;
}
