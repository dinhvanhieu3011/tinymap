// Khối nhà "theo hình lô" cho trang demo sa bàn — thuần (không THREE, không DOM, không mạng). Test: tests/auto-fill.test.mjs.
//
// Mỗi lô công nghiệp/dịch vụ được một KHỐI đùn đứng: đáy = lô thu vào đều một khoảng lùi d (phép co đa giác — erosion), chọn d
// bằng tìm nhị phân để diện tích đáy = mật độ mục tiêu × diện tích lô. Phép co tự làm (không thư viện offset): lô trừ đi hợp các
// "viên nang" bán kính d quanh mọi cạnh (chữ nhật dọc cạnh + đa giác ngoại tiếp đường tròn ở mỗi đỉnh) — đúng định nghĩa co
// Minkowski, không bao giờ tự cắt (khác với dời đỉnh theo phân giác), góc lồi giữ nhọn, góc lõm bo tròn. Phép toán tập hợp dùng
// polygon-clipping (đã có trong dependencies). Sau đó rút gọn Douglas–Peucker ≤ 1 m, ≤ 24 đỉnh; kiểm khoảng lùi ≥ 6 m tới mọi
// cạnh lô và ≥ 99,5 % đáy nằm trong lô. Co hỏng (lô quá mảnh) → thu nhỏ quanh trọng tâm (dự phòng), vẫn phải qua hai phép kiểm.
import polygonClipping from 'polygon-clipping';
import { hashSeed, rng } from '../../src/geo.js';

const closed = r => {
  const out = r.map(p => [p[0], p[1]]);
  const a = out[0], b = out[out.length - 1];
  if (a[0] !== b[0] || a[1] !== b[1]) out.push([a[0], a[1]]);
  return out;
};
const open = r => {
  const a = r[0], b = r[r.length - 1];
  return a[0] === b[0] && a[1] === b[1] ? r.slice(0, -1) : r.slice();
};

/** Diện tích có dấu (CCW > 0). */
export function signedArea(r) {
  let a = 0;
  for (let i = 0, n = r.length, j = n - 1; i < n; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return a / 2;
}
const absArea = r => Math.abs(signedArea(r));
const ccw = r => (signedArea(r) < 0 ? r.slice().reverse() : r);
const polyArea = poly => poly.reduce((s, r, i) => s + (i === 0 ? 1 : -1) * absArea(open(r)), 0);
const mpArea = mp => mp.reduce((s, p) => s + polyArea(p), 0);

/** Trọng tâm diện tích của vòng. */
export function centroid(r) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, n = r.length, j = n - 1; i < n; j = i++) {
    const f = r[j][0] * r[i][1] - r[i][0] * r[j][1];
    a += f; cx += (r[j][0] + r[i][0]) * f; cy += (r[j][1] + r[i][1]) * f;
  }
  if (Math.abs(a) < 1e-9) { const n = r.length; return [r.reduce((s, p) => s + p[0], 0) / n, r.reduce((s, p) => s + p[1], 0) / n]; }
  return [cx / (3 * a), cy / (3 * a)];
}

/** Khoảng cách điểm–đoạn. */
function dPS(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(ax + t * dx - px, ay + t * dy - py);
}
function segCross(a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}

/** Khoảng lùi nhỏ nhất (m) giữa biên vòng `block` và mọi vòng của `rings` (các cạnh lô); cắt nhau → 0. */
export function setbackOf(block, rings) {
  let best = Infinity;
  const B = open(block);
  for (const R0 of rings) {
    const R = open(R0);
    for (let i = 0; i < B.length; i++) {
      const a = B[i], b = B[(i + 1) % B.length];
      for (let k = 0; k < R.length; k++) {
        const c = R[k], d = R[(k + 1) % R.length];
        if (segCross(a, b, c, d)) return 0;
        best = Math.min(best, dPS(a[0], a[1], c[0], c[1], d[0], d[1]), dPS(c[0], c[1], a[0], a[1], b[0], b[1]));
      }
    }
  }
  return best;
}

/** Douglas–Peucker trên vòng kín (giữ hai đỉnh xa nhau nhất làm mốc). */
export function simplifyRing(ring, tol) {
  const r = open(ring);
  if (r.length <= 4 || tol <= 0) return r;
  // mốc: đỉnh 0 và đỉnh xa nó nhất
  let far = 0, fd = -1;
  for (let i = 1; i < r.length; i++) { const d = Math.hypot(r[i][0] - r[0][0], r[i][1] - r[0][1]); if (d > fd) { fd = d; far = i; } }
  const keep = new Uint8Array(r.length);
  keep[0] = keep[far] = 1;
  const rec = (i, j) => { // đoạn i → j (theo vòng, j có thể < i)
    const n = r.length, len = (j - i + n) % n;
    if (len < 2) return;
    let md = -1, mk = -1;
    for (let s = 1; s < len; s++) {
      const k = (i + s) % n, d = dPS(r[k][0], r[k][1], r[i][0], r[i][1], r[j][0], r[j][1]);
      if (d > md) { md = d; mk = k; }
    }
    if (md > tol) { keep[mk] = 1; rec(i, mk); rec(mk, j); }
  };
  rec(0, far); rec(far, 0);
  const out = r.filter((_, i) => keep[i]);
  return out.length >= 3 ? out : r;
}

/** Đa giác n cạnh NGOẠI TIẾP đường tròn bán kính h tâm p (mọi điểm của đĩa nằm trong). */
function discOut(p, h, n = 12) {
  const R = h / Math.cos(Math.PI / n) + 0.002, r = [];
  for (let k = 0; k < n; k++) { const a = ((k + 0.5) / n) * Math.PI * 2; r.push([mm(p[0] + R * Math.cos(a)), mm(p[1] + R * Math.sin(a))]); }
  return [closed(r)];
}

/**
 * Co đa giác (mảng vòng [ngoài, ...lỗ]) vào trong d mét → MultiPolygon polygon-clipping (có thể rỗng / nhiều mảnh).
 * Mọi điểm của kết quả cách mọi cạnh ≥ d (đĩa ngoại tiếp ⇒ lùi ở góc lõm hơi dư, không bao giờ thiếu).
 */
export function erode(part, d) {
  // polygon-clipping đôi khi hỏng ("Unable to find segment") với cạnh gần trùng: làm tròn mm; hỏng → thử lại d lệch rất nhẹ
  for (const dd of [d, d + 0.0137, d + 0.0291, d - 0.0113]) {
    try { return erodeOnce(part, dd); } catch { /* thử d khác */ }
  }
  throw new Error('erode: polygon-clipping hỏng');
}
const mm = v => Math.round(v * 1000) / 1000;
function erodeOnce(part, d) {
  const poly = part.map(r => closed(r.map(([x, y]) => [mm(x), mm(y)])));
  if (d <= 0) return [poly];
  part = poly.map(open);
  const caps = [];
  for (const ring of part) {
    const r = open(ring);
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      caps.push(discOut(a, d));
      if (L < 1e-9) continue;
      const nx = (-(b[1] - a[1]) / L) * d, ny = ((b[0] - a[0]) / L) * d;
      caps.push([closed([[a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]].map(([x, y]) => [mm(x), mm(y)]))]);
    }
  }
  // trừ lần lượt từng viên (mỗi phép nhỏ, ít hỏng); một viên hỏng → nới viên đó 3 mm rồi thử lại
  let cur = [poly];
  for (const cap of caps) {
    if (!cur.length) break;
    let done = false;
    for (const grow of [0, 0.003, 0.007]) {
      const c = grow ? [cap[0].map(([x, y], i, arr) => { const cx = arr.reduce((s, p) => s + p[0], 0) / arr.length, cy = arr.reduce((s, p) => s + p[1], 0) / arr.length, L = Math.hypot(x - cx, y - cy) || 1; return [mm(x + ((x - cx) / L) * grow), mm(y + ((y - cy) / L) * grow)]; })] : cap;
      c[0][c[0].length - 1] = c[0][0].slice();
      try { cur = polygonClipping.difference(cur, c); done = true; break; } catch { /* nới rồi thử lại */ }
    }
    if (!done) throw new Error('erode: không trừ được viên');
  }
  return cur;
}

const largest = mp => mp.reduce((b, p) => (!b || polyArea(p) > polyArea(b) ? p : b), null);

/**
 * Đáy khối cho một phần lô (part = [ngoài, ...lỗ], mét cục bộ) với mật độ mục tiêu `coverage`.
 * opts: { minSetback = 6, tol = 1, maxVerts = 24, obstacles: Polygon[] (polygon-clipping, trừ khỏi lô trước khi co) }.
 * → { ring (CCW, mở), coverage (đáy ∩ lô / lô), setback, d, method: 'co' | 'thu-nho', inside } | { ring: null, lyDo }.
 */
export function insetToCoverage(part, coverage, opts = {}) {
  const { minSetback = 6, tol = 1, maxVerts = 24, obstacles = [] } = opts;
  const lot = part.map(r => open(r));
  const lotPoly = lot.map(closed);
  const lotA = polyArea(lotPoly);
  if (!(lotA > 0)) return { ring: null, lyDo: 'lô suy biến' };
  // vùng được dùng: lô trừ vật cản (chỗ đặt tay)
  let base = [lotPoly];
  if (obstacles.length) base = polygonClipping.difference([lotPoly], ...obstacles);
  const baseParts = base.map(p => p.map(open));
  const target = coverage * lotA;
  const areaAt = d => { let best = 0, shape = null; for (const bp of baseParts) { const L = largest(erode(bp, d)); const a = L ? polyArea(L) : 0; if (a > best) { best = a; shape = L; } } return { a: best, shape }; };

  const finish = (ringIn, d, method) => {
    // rút gọn ≤ tol (tăng dần tới khi ≤ maxVerts); kiểm khoảng lùi; thiếu → lùi thêm rồi làm lại (gọi ngoài)
    let r = ccw(open(ringIn)), t = tol;
    r = simplifyRing(r, t);
    while (r.length > maxVerts && t < tol * 4) { t *= 1.5; r = simplifyRing(ccw(open(ringIn)), t); }
    if (r.length > maxVerts) return null;
    // khoảng lùi tới cạnh lô; "trong" tính theo vùng được dùng (lô trừ vật cản)
    const sb = setbackOf(r, lot);
    const inter = polygonClipping.intersection([[closed(r)]], [lotPoly]);
    const inside = obstacles.length ? mpArea(polygonClipping.intersection([[closed(r)]], base)) / absArea(r) : mpArea(inter) / absArea(r);
    return { ring: ccw(r), coverage: mpArea(inter) / lotA, setback: sb, d, method, inside, tolUsed: t };
  };

  let lo = minSetback + 0.05, { a: aLo } = areaAt(lo);
  if (aLo > 0) {
    let d;
    if (aLo <= target) d = lo; // lô mảnh: co tối thiểu vẫn dưới mục tiêu → dùng khoảng lùi tối thiểu
    else {
      let hi = lo * 2;
      while (areaAt(hi).a > target && hi < 2000) { lo = hi; hi *= 2; }
      for (let k = 0; k < 40 && hi - lo > 0.01; k++) { const m = (lo + hi) / 2; if (areaAt(m).a > target) lo = m; else hi = m; }
      d = lo; // diện tích ≥ mục tiêu, sát nhất
    }
    for (let extra = 0; extra < 6; extra++) {
      const dd = d + extra * 0.5;
      const sh = areaAt(dd).shape;
      if (!sh) break;
      const out = finish(sh[0], dd, 'co');
      if (out && out.setback >= minSetback - 1e-6 && out.inside >= 0.995) return out;
    }
  }
  // dự phòng: thu nhỏ quanh trọng tâm vành ngoài
  const outer = ccw(lot[0]), c = centroid(outer);
  for (let s = Math.sqrt(coverage); s > 0.2; s *= 0.95) {
    const r = outer.map(([x, y]) => [c[0] + (x - c[0]) * s, c[1] + (y - c[1]) * s]);
    const out = finish(r, null, 'thu-nho');
    if (out && out.setback >= minSetback - 1e-6 && out.inside >= 0.995) return out;
  }
  return { ring: null, lyDo: `lô quá mảnh: không co được ${minSetback} m mà vẫn còn đáy` };
}

/** Hạng lô theo mã: 'S' | 'M' | 'L' | 'XL' | 'CC' | null. */
export function lotClass(ma) {
  const s = String(ma ?? '');
  const m = /^CN-(XL|L|M|S)-/i.exec(s);
  if (m) return m[1].toUpperCase();
  return /^CC-/i.test(s) ? 'CC' : null;
}

export const MASSING_DEFAULTS = {
  // mật độ mục tiêu [min, max] và chiều cao [min, max] (m) theo hạng lô; trần mật độ tuyệt đối
  matDo: { S: [0.45, 0.55], M: [0.42, 0.52], L: [0.38, 0.48], XL: [0.35, 0.45], CC: [0.35, 0.5] },
  cao: { S: [10, 14], M: [12, 16], L: [14, 20], XL: [16, 24], CC: [12, 30] },
  matDoTran: 0.55,
  luiToiThieu: 6,
  saiSoRutGon: 1,
  toiDaDinh: 24,
};

/** Mật độ mục tiêu + chiều cao tất định theo id lô (PRNG gieo từ id). */
export function massingParams(lotId, cls, cfg = MASSING_DEFAULTS) {
  const r = rng(hashSeed('khoi-' + lotId));
  const [c0, c1] = cfg.matDo[cls] ?? cfg.matDo.M, [h0, h1] = cfg.cao[cls] ?? cfg.cao.M;
  const coverage = Math.min(cfg.matDoTran, c0 + r() * (c1 - c0));
  const height = Math.round((h0 + r() * (h1 - h0)) * 2) / 2; // bước 0,5 m
  return { coverage: Math.round(coverage * 1000) / 1000, height };
}
