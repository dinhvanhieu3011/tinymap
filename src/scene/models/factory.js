// Mẫu nhà máy trong lô công nghiệp (1–20 ha), theo ảnh drone KCN: xưởng mái trắng rất lớn, văn phòng kính 2–3 tầng
// ở đầu xưởng, dãy bồn / tháp giải nhiệt cạnh xưởng, bãi xe có mái, cổng + nhà bảo vệ, dải cây viền lô, thảm cỏ.
// Lô có khối mái ảnh (lot.roofs): thân xưởng đúng các khối đó, phụ trợ đặt vào phần lô trống.
// Không có: xưởng sinh theo quy hoạch (trục dài lô, mật độ params.coverage, lùi ranh ≥ 6 m).
// Phía trước lô quy ước là phía -v của khung (cổng mở trên cạnh hướng về phía đó).
// Các hàm dựng chung (site, entrance, parking, edgeStrips) được dichvu.js dùng lại.
import { frame, rect, circle, block, empty } from './kit.js';
import { rng, hashSeed, pointInRing, ringArea, ringCentroid, bboxOf, bboxIntersects, orientedRect, ensureCCW } from '../../geo.js';

export const GRASS = '#8cc46a', CONCRETE = '#d3d0c8';
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// ---------- hình học ----------
const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
const segX = (a, b, c, d) => cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
function edgesCross(A, B) {
  for (let i = 0; i < A.length; i++) {
    const a = A[i], b = A[(i + 1) % A.length];
    for (let j = 0; j < B.length; j++) if (segX(a, b, B[j], B[(j + 1) % B.length])) return true;
  }
  return false;
}
/** Vành A nằm trọn trong vành B. */
export const within = (A, B) => A.every(p => pointInRing(p[0], p[1], B)) && !edgesCross(A, B);
/** Hai vành chồng nhau. */
export const overlaps = (A, B) => bboxIntersects(bboxOf(A), bboxOf(B)) &&
  (edgesCross(A, B) || pointInRing(A[0][0], A[0][1], B) || pointInRing(B[0][0], B[0][1], A));

/** Hình chữ nhật bao có hướng của vành, nới thêm e mét mỗi phía. */
function obbGrow(ring, e) {
  const ob = orientedRect(ring);
  if (!ob) return null;
  const [c0, c1, , c3] = ob.corners;
  const c = ob.corners.reduce((s, q) => [s[0] + q[0] / 4, s[1] + q[1] / 4], [0, 0]);
  const A = [c1[0] - c0[0], c1[1] - c0[1]], B = [c3[0] - c0[0], c3[1] - c0[1]];
  const la = Math.hypot(...A) || 1, lb = Math.hypot(...B) || 1, ua = [A[0] / la, A[1] / la], ub = [B[0] / lb, B[1] / lb];
  const ha = la / 2 + e, hb = lb / 2 + e;
  return ensureCCW([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([s, t]) => [c[0] + ua[0] * ha * s + ub[0] * hb * t, c[1] + ua[1] * ha * s + ub[1] * hb * t]));
}

// ---------- mặt bằng lô ----------
/** Mặt bằng lô: khung f, danh sách khối đã chiếm (occ) và nền cứng (gnd), tìm chỗ trống cho chữ nhật theo khung. */
export function site(lot, f) {
  const occ = [], gnd = [];
  const hit = (R, list) => { const bb = bboxOf(R); return list.some(o => bboxIntersects(bb, o.bb) && overlaps(R, o.ring)); };
  const add = (ring, list = occ) => { list.push({ ring, bb: bboxOf(ring) }); return ring; };
  /** Chữ nhật w×d tâm (a, b): cách mép lô m, cách khối đã có g, cách nền cứng gg (null: bỏ qua). null nếu không vừa. */
  const fits = (w, d, a, b, m = 3, g = 3, gg = null) => {
    if (!within(rect(f, a, b, w + 2 * m, d + 2 * m), lot.ring)) return null;
    if (hit(rect(f, a, b, w + 2 * g, d + 2 * g), occ)) return null;
    if (gg != null && hit(rect(f, a, b, w + 2 * gg, d + 2 * gg), gnd)) return null;
    return rect(f, a, b, w, d);
  };
  const step = Math.max(3, Math.sqrt(lot.areaM2) / 60);
  /** Quét lưới, lấy chỗ vừa gần điểm ưu tiên (pa, pb) nhất. */
  const find = (w, d, pa, pb, m = 3, g = 3, gg = null) => {
    const cand = [];
    for (let a = -f.lu / 2 + w / 2 + m; a <= f.lu / 2 - w / 2 - m; a += step)
      for (let b = -f.lv / 2 + d / 2 + m; b <= f.lv / 2 - d / 2 - m; b += step) cand.push([a, b, (a - pa) ** 2 + (b - pb) ** 2]);
    cand.sort((x, y) => x[2] - y[2]);
    for (const [a, b] of cand) { const ring = fits(w, d, a, b, m, g, gg); if (ring) return { a, b, ring }; }
    return null;
  };
  /** Toạ độ khung (a, b) của điểm mét. */
  const ab = p => { const x = p[0] - f.c[0], y = p[1] - f.c[1]; return [x * f.u[0] + y * f.u[1], x * f.v[0] + y * f.v[1]]; };
  return { f, occ, gnd, add, hit, fits, find, ab };
}

/** Bộ tạo khối của một lô: id theo lô, cộng dồn diện tích xây (khối chạm đất), bỏ khối vượt trần limit. */
export function maker(lot, out, limit = Infinity) {
  const pre = `${lot.key}${lot.part ? '~' + lot.part : ''}`;
  let n = 0;
  const m = {
    used: 0,
    b(o) {
      const b = block({ lot: lot.key, ...o, id: `${pre}#${o.kind || 'b'}${n++}` });
      if (!(b.minHeight > 0)) { if (m.used + b.area > limit) return null; m.used += b.area; }
      out.buildings.push(b);
      return b;
    },
  };
  return m;
}

/** Cổng: trên cạnh lô hướng về phía trước (-v), dài ≥ 22 m; vị trí dọc cạnh theo rng. */
export function gateOf(lot, f, r, width = 10) {
  const R = lot.ring, n = R.length;
  let best = null, score = -Infinity;
  for (let i = 0; i < n; i++) {
    const a = R[i], b = R[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < width + 12) continue;
    const dir = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], nIn = [-dir[1], dir[0]]; // vành CCW: pháp tuyến vào trong
    const s = L * (nIn[0] * f.v[0] + nIn[1] * f.v[1]) + L * 1e-3;
    if (s > score) { score = s; best = { i, a, L, dir, nIn }; }
  }
  if (!best) return null;
  const { a, L, dir, nIn } = best, t = 0.3 + 0.4 * r(), hw = width / 2;
  const at = (s, k) => [a[0] + dir[0] * (t * L + s) + nIn[0] * k, a[1] + dir[1] * (t * L + s) + nIn[1] * k];
  return { ...best, t, hw, at, G0: at(-hw, 0), G1: at(hw, 0) };
}

/** Hàng rào quanh lô, hở ở cổng. */
export function fenceGap(lot, g, height = 2.2) {
  // co ~0,8 m vào trong ranh: hai lô kề nhau không có hai hàng rào trùng một đường (nhấp nháy), đỉnh không nằm trên ranh
  const c = lot.ring.reduce((s, q) => [s[0] + q[0] / lot.ring.length, s[1] + q[1] / lot.ring.length], [0, 0]);
  const R0 = Math.max(10, ...lot.ring.map(q => Math.hypot(q[0] - c[0], q[1] - c[1]))), k0 = 1 - 0.8 / R0;
  const shrink = q => [c[0] + (q[0] - c[0]) * k0, c[1] + (q[1] - c[1]) * k0];
  const R = lot.ring.map(shrink), n = R.length;
  if (!g) return { kind: 'fence', height, pts: [...R, R[0]] };
  const pts = [shrink(g.G1)];
  for (let k = 1; k <= n; k++) pts.push(R[(g.i + k) % n]);
  pts.push(shrink(g.G0));
  return { kind: 'fence', height, pts };
}

/** Chữ nhật quanh điểm p theo hướng dir (nửa dài hu dọc dir, nửa rộng hv dọc pháp tuyến). */
const box = (p, dir, hu, hv) => ensureCCW([[-1, -1], [1, -1], [1, 1], [-1, 1]]
  .map(([s, t]) => [p[0] + dir[0] * hu * s - dir[1] * hv * t, p[1] + dir[1] * hu * s + dir[0] * hv * t]));

/** Cổng vào: hàng rào hở cổng, 2 trụ cổng, đường bê tông vào lô, nhà bảo vệ. Trả về cổng (hoặc null). */
export function entrance(lot, st, mk, out, r, { fenceH = 2.2, guard = true } = {}) {
  const g = gateOf(lot, st.f, r);
  out.barriers.push(fenceGap(lot, g, fenceH));
  if (!g) return null;
  for (const s of [-1, 1]) mk.b({ kind: 'gate', rings: [box(g.at(s * (g.hw + 0.6), 1.1), g.dir, 0.5, 0.5)], h: 2.8, color: '#d9dbdc', roof: '#b9bcbf', name: 'Trụ cổng' });
  // đường vào: từ cổng tới sát khối đầu tiên
  for (let dep = 44; dep >= 8; dep -= 4) {
    const q = ensureCCW([g.at(-g.hw, 0.6), g.at(g.hw, 0.6), g.at(g.hw, dep), g.at(-g.hw, dep)]);
    if (within(q, lot.ring) && !st.hit(q, st.occ)) { st.add(q); st.add(q, st.gnd); out.greens.push({ kind: 'pad', color: CONCRETE, rings: [q] }); break; }
  }
  if (guard) {
    const side = r() < 0.5 ? 1 : -1;
    for (const s of [side, -side]) {
      const [pa, pb] = st.ab(g.at(s * (g.hw + 5), 5));
      const p = st.find(4.5, 4, pa, pb, 1, 1.5);
      if (p && Math.hypot(p.a - pa, p.b - pb) < 30) {
        st.add(p.ring);
        mk.b({ kind: 'guard', rings: [p.ring], h: 3.4, levels: 1, plain: false, color: '#eef0f1', roof: '#c9ced2', name: 'Nhà bảo vệ' });
        break;
      }
    }
  }
  return g;
}

/** Bãi xe có mái: nền bê tông + rows dãy mái trắng mỏng (h0 2,6 – 2,9 m) trên hàng cột. */
export function parking(st, mk, out, w, pa, pb, rows = 2) {
  const d = rows === 1 ? 9 : 17;
  const p = st.find(w, d, pa, pb, 3, 3);
  if (!p) return null;
  st.add(p.ring); st.add(p.ring, st.gnd);
  out.greens.push({ kind: 'pad', color: CONCRETE, rings: [p.ring] });
  const f = st.f, cw = w - 2, offs = rows === 1 ? [d / 2 - 3.25] : [-(d / 2 - 2.75), d / 2 - 2.75];
  for (const ob of offs) {
    const bb = p.b + ob;
    mk.b({ kind: 'canopy', rings: [rect(f, p.a, bb, cw, 5.5)], h0: 2.6, h: 2.9, color: '#f3f4f4', roof: '#f6f7f7', name: 'Mái che bãi xe' });
    const back = bb + Math.sign(ob || 1) * 2.4; // cột ở mép ngoài của dãy
    for (let s = -cw / 2 + 1; s <= cw / 2 - 1 + 1e-6; s += Math.max(6, (cw - 2) / Math.max(1, Math.round((cw - 2) / 7.5)))) mk.b({ kind: 'post', rings: [rect(f, p.a + s, back, 0.3, 0.3)], h: 2.6, color: '#9aa1a6' });
  }
  return p;
}

/** Dải cây ('wood' hẹp) dọc ranh lô, cách ranh w0..w1 m, chừa cổng; bỏ đoạn chạm khối hoặc nền cứng. */
export function edgeStrips(lot, st, g, { w0 = 1, w1 = 4.5, kind = 'wood' } = {}) {
  const out = [], R = lot.ring, n = R.length;
  for (let i = 0; i < n; i++) {
    const a = R[i], b = R[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 14) continue;
    const dir = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], nIn = [-dir[1], dir[0]];
    const P = (s, k) => [a[0] + dir[0] * s + nIn[0] * k, a[1] + dir[1] * s + nIn[1] * k];
    let spans = [[w1 + 1, L - w1 - 1]];
    if (g && g.i === i) spans = [[spans[0][0], g.t * L - g.hw - 8], [g.t * L + g.hw + 8, spans[0][1]]];
    for (const [s0, s1] of spans) {
      const k = Math.ceil((s1 - s0) / 30);
      for (let j = 0; j < k; j++) {
        const u0 = s0 + (s1 - s0) * j / k, u1 = s0 + (s1 - s0) * (j + 1) / k;
        if (u1 - u0 < 5) continue;
        const q = ensureCCW([P(u0, w0), P(u1, w0), P(u1, w1), P(u0, w1)]);
        if (q.every(p => pointInRing(p[0], p[1], R)) && !st.hit(q, st.occ) && !st.hit(q, st.gnd)) out.push({ kind, rings: [q] });
      }
    }
  }
  return out;
}

/** Nền bê tông quanh khối (sân, đường nội bộ): nới e m, giữ cách ranh 5 m cho dải cây. */
function apron(lot, st, out, ring) {
  for (const e of [7, 5, 3]) {
    const big = obbGrow(ring, e + 5), q = obbGrow(ring, e);
    if (big && within(big, lot.ring)) { st.add(q, st.gnd); out.greens.push({ kind: 'pad', color: CONCRETE, rings: [q] }); return; }
  }
}

// ---------- mẫu ----------
export function factory(lot, ctx) {
  const out = empty();
  out.greens.push({ kind: 'lawn', color: GRASS, rings: [lot.ring] });
  const f = frame(lot.ring);
  const cov = lot.params?.coverage ?? 0.7;
  if (!f || f.lu < 20 || f.lv < 20 || !cov) return out;
  const r = rng(hashSeed(`${lot.key}:${lot.part || 0}:${ctx?.seed ?? 0}`));
  const st = site(lot, f), limit = cov * lot.areaM2;
  const roofs = (lot.roofs || []).filter(q => q.length >= 3);
  const mk = maker(lot, out, roofs.length ? Infinity : limit);
  const H = lot.params?.height || 12;
  const wall = ['#e6e9ec', '#dfe5ea', '#d9dfe4'][Math.floor(r() * 3)], roofCol = '#f1f3f3';
  const shed = ring => {
    const area = Math.abs(ringArea(ring));
    const saw = area > 15000;
    return mk.b({ kind: 'factory', rings: [ring], h: H, levels: 1, plain: true, color: wall, roof: roofCol,
      roofShape: saw ? 'sawtooth' : 'gabled', roofHeight: saw ? 2.6 : 2, name: 'Nhà xưởng', estimated: !roofs.length });
  };
  const U = f.lu / 2, V = f.lv / 2;
  const fd = clamp(f.lv * 0.24, 28, 45); // dải trước: văn phòng, bãi xe, cổng
  const techW = f.lu >= 120 ? 20 : 0;     // đầu +u chừa cho khối kỹ thuật
  const sheds = [];

  if (roofs.length) {
    for (const q of roofs) { const ring = ensureCCW(q); st.add(ring); shed(ring); sheds.push(ring); }
  } else {
    const officeA = clamp(f.lu * 0.16, 24, 50) * 15;
    const target = limit - officeA - 450 - 0.01 * lot.areaM2; // chừa diện tích cho văn phòng, kỹ thuật, bảo vệ
    const zw = f.lu - 16 - techW, zd = f.lv - 8 - fd, gap = 16;
    if (zw >= 20 && zd >= 15 && target > 300) {
      const nu = Math.max(1, Math.round(zw / 170)), nv = Math.max(1, Math.round(zd / 150));
      let w = (zw - (nu - 1) * gap) / nu, d = (zd - (nv - 1) * gap) / nv;
      const k0 = Math.min(1, Math.sqrt(target / (nu * nv * w * d)));
      const a0 = -U + 8 + w / 2, b0 = -V + fd + d / 2;
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        const a = a0 + i * (w + gap), b = b0 + j * (d + gap);
        for (let k = k0; k >= 0.5 * k0; k -= 0.08 * k0) {
          const ring = st.fits(w * k, d * k, a, b, 6, 6);
          if (ring) { st.add(ring); if (shed(ring)) sheds.push(ring); break; }
        }
      }
    }
    // lô méo: không xếp được theo lưới thì tìm chỗ vừa nhất quanh tâm lô
    for (let k = 0.8; !sheds.length && k >= 0.3; k -= 0.1) {
      const w = f.lu * k * 0.8, d = f.lv * k * 0.7;
      if (w * d > target || w < 15 || d < 12) continue;
      const p = st.find(w, d, 0, fd / 2, 6, 6);
      if (p) { st.add(p.ring); if (shed(p.ring)) sheds.push(p.ring); }
    }
  }
  for (const s of sheds) apron(lot, st, out, s);

  // cổng, đường vào, nhà bảo vệ, hàng rào
  const g = entrance(lot, st, mk, out, r);
  const side = r() < 0.5 ? 1 : -1;
  const pref = (s, k) => (g ? st.ab(g.at(s, k)) : [s, -V + k]);

  // văn phòng kính 2–3 tầng ở đầu xưởng, phía trước
  const ow = clamp(f.lu * 0.16, 24, 50), od = 15, lv = r() < 0.5 ? 2 : 3;
  let office = null;
  for (const k of [1, 0.8, 0.6]) {
    const [pa, pb] = pref(side * (ow * k / 2 + 14), 20);
    office = st.find(ow * k, od, pa, pb, 4, 4);
    if (office) break;
  }
  if (office) {
    st.add(office.ring);
    mk.b({ kind: 'office', rings: [office.ring], h: lv * 3.6 + 0.6, levels: lv, plain: false, color: '#a9d3e0', roof: '#e6e8ea', name: 'Văn phòng điều hành' });
    // thảm cỏ có cây trước văn phòng
    const pk = st.find(Math.min(ow, 20), 8, office.a, office.b - od / 2 - 8, 4, 2, 1);
    if (pk) out.greens.push({ kind: 'park', color: GRASS, rings: [pk.ring] });
  }

  // bãi xe có mái gần văn phòng
  const pw = clamp(f.lu * 0.2, 24, 60);
  for (const k of [1, 0.7, 0.5]) {
    const [pa, pb] = pref(-side * (pw * k / 2 + 12), 14);
    if (parking(st, mk, out, pw * k, pa, pb, f.lv > 70 ? 2 : 1)) break;
  }

  // khối kỹ thuật: tháp giải nhiệt + bồn tròn trắng, sát đầu xưởng lớn nhất
  const big = sheds.slice().sort((x, y) => Math.abs(ringArea(y)) - Math.abs(ringArea(x)))[0];
  if (big) {
    const pts = big.map(st.ab), aMax = Math.max(...pts.map(p => p[0])), bc = st.ab(ringCentroid(big))[1];
    const tw = 12;
    for (const td of [clamp(f.lv * 0.3, 22, 38), 16]) {
      const p = st.find(tw, td, aMax + tw / 2 + 4, bc, 3, 3);
      if (!p) continue;
      st.add(p.ring);
      let b = p.b - td / 2;
      for (let i = 0; i < 2 && b + 7 <= p.b + td / 2; i++, b += 7.5) { // tháp giải nhiệt: hộp + sàn quạt
        mk.b({ kind: 'cooling', rings: [rect(f, p.a, b + 3.5, 6, 6)], h: 5.5, levels: 1, color: '#cfd8dc', roof: '#b7c2c7', name: 'Tháp giải nhiệt' });
        mk.b({ kind: 'cooling', rings: [rect(f, p.a, b + 3.5, 4.4, 4.4)], h0: 5.5, h: 6.4, levels: 1, color: '#7d8a91', roof: '#56626a', name: 'Quạt tháp giải nhiệt' });
      }
      b += 1;
      while (true) { // bồn trắng
        const rr = 3 + r() * 1.2;
        if (b + 2 * rr > p.b + td / 2) break;
        mk.b({ kind: 'tank', rings: [circle(f.at(p.a, b + rr), rr, 20)], h: 7 + r() * 4, levels: 1, color: '#f4f5f5', roof: '#e9ebec', name: 'Bồn chứa' });
        b += 2 * rr + 1.5;
      }
      break;
    }
  }

  out.greens.push(...edgeStrips(lot, st, g));
  return out;
}
