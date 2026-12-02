// Phần thuần (không THREE, không DOM, không mạng) của script tự điền trang demo sa bàn (auto-fill.mjs).
// Mọi hình học ở mét cục bộ (x Đông, y Bắc) theo phép chiếu của trang (makeEllipsoidProjection quanh duAn.goc).
// Quy ước mẫu: xoay = độ theo chiều kim đồng hồ từ Bắc; mặt tiền mẫu hướng Nam ở xoay 0 (xem footprintRing trong lots.js).
// Test: tests/auto-fill.test.mjs.
import polygonClipping from 'polygon-clipping';
import { orientedRect, pointInPolygon, ringArea, distToSegment, hashSeed, rng, Grid, cleanRing } from '../../src/geo.js';
import { lotToLocal, lotAt, lotsOfFootprint, footprintRing, multiPolygonArea } from '../../src/saban/lots.js';
import { makeEllipsoidProjection } from '../../src/saban/proj.js';

export const NGUON = 'demo-tu-dong';
/** Dấu ngăn trong tên mẫu-phần: "<tên mẫu> · <phần> (demo)". */
export const PART_SEP = ' · ';
const D2R = Math.PI / 180;

export const DEFAULTS = {
  matDoToiDa: 0.55,
  luiTruoc: 12,
  luiBen: 8,
  khoangCach: 15,
  khoangKhung: 2,
  tyLeTrongLo: 0.98,
  // mẫu đã tách phần: khung lô của mẫu (hàng rào) được tràn tối đa 4 % ra ngoài lô; nhà luôn phải trong lô ≥ tyLeTrongLo
  tyLeTrongLoKhung: 0.96,
  tyLeTrongLoDacBiet: 0.9,
  banKinhTimDuong: 150,
  phanLopCongNghiep: 'DAT_SX_Congnghiep_HT',
  maCongNghiep: '^CN-',
  mauXuong: { S: 'Xưởng mẫu S', M: 'Xưởng mẫu M', L: 'Xưởng mẫu L', XL: 'Xưởng mẫu XL' },
  loDacBiet: {
    'HT-01': 'Trạm xử lý nước thải số 2', 'HT-04': 'Trạm xử lý nước thải số 1', 'HT-06': 'Trạm biến áp 110 kV số 2',
    'HT-08': 'Trạm biến áp 110 kV số 1', 'HT-02': 'Trạm cấp nước sạch', 'HT-03': null, 'HT-05': null, 'HT-07': null,
    'CC-01': 'Nhà điều hành Amata', 'CC-02': null, 'CC-03': null,
  },
  luiDacBiet: 0,
  dacBietVuotMatDo: false,
  tamagawa: { mau: 'Nhà máy Tamagawa', lo: null },
  sanBong: { mau: 'Sân bóng đá 7 người', phanLop: 'DAT_HTXH_CayxanhCC_HT' },
  duong: { rongMacDinh: 12, heSoLoGioi: 0.6, rongMin: 6, rongMax: 48 },
  cay: {
    mau: 'Cây tạm (demo)',
    duong: { buoc: 16, cachMep: 4, tranhMaLo: '^(CN|CC)-' },
    loXanh: { phanLop: ['DAT_Cayxanhchuyendung_HT', 'DAT_HTXH_CayxanhCC_HT'], buoc: 14, rung: 3, tyLe: 0.6 },
    vienLo: { buoc: 12, lui: 5, tranhNha: 3 },
    toiDaMoiLo: 400,
    toiDa: 9000,
    tiLe: [0.8, 1.25],
  },
  den: { mau: 'Cột đèn tạm (demo)', buoc: 40, cachMep: 2, toiDa: 1200 },
};

const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);
/** Trộn cấu hình người dùng lên mặc định (đệ quy theo object; mảng/giá trị thay hẳn; khoá bắt đầu bằng _ bỏ qua). */
export function mergeConfig(user = {}, base = DEFAULTS) {
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(user || {})) {
    if (k.startsWith('_')) continue;
    out[k] = isObj(v) && isObj(out[k]) && k !== 'loDacBiet' && k !== 'mauXuong' ? mergeConfig(v, out[k]) : structuredClone(v);
  }
  return out;
}

// ───────── hình học cơ bản ─────────
const ID = { toXY: (x, y) => [x, y], toLL: (x, y) => [x, y] };
/** Đáy (4 điểm, mét cục bộ) của mẫu bbox đặt tại (x, y) cục bộ, xoay độ, tiLe — cùng công thức footprintRing. */
export function footprintAt(x, y, xoay, bbox, tiLe = 1) {
  return footprintRing({ lon: x, lat: y, xoay, tiLe }, bbox, ID);
}

/** Bao lồi (chuỗi đơn điệu), CCW. */
export function convexHull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

/** Hình chữ nhật bao nhỏ nhất có hướng của tập điểm (qua bao lồi): { corners (CCW), lenU, lenV, angle (độ, hướng cạnh dài từ Bắc) }. */
export function orientedRectOf(points) {
  const hull = convexHull(points);
  const r = orientedRect(hull);
  if (!r) return null;
  let c = r.corners;
  if (ringArea(c) < 0) c = c.slice().reverse();
  const long = r.lenU >= r.lenV ? [c[1][0] - c[0][0], c[1][1] - c[0][1]] : [c[2][0] - c[1][0], c[2][1] - c[1][1]];
  let angle = (Math.atan2(long[0], long[1]) / D2R) % 180;
  if (angle < 0) angle += 180;
  return { corners: c, lenU: r.lenU, lenV: r.lenV, angle };
}

/**
 * Bốn khung của hình chữ nhật (một khung cho mỗi cạnh làm "mặt tiền"): { O, ea, eb, A, B, mid, side }.
 * ea chạy dọc cạnh mặt tiền, eb vuông góc hướng VÀO trong; A = dài cạnh mặt tiền, B = chiều sâu.
 * Điểm khung (a, b) → O + a·ea + b·eb.
 */
export function framesOf(corners) {
  const out = [];
  for (let i = 0; i < 4; i++) {
    const p = corners[i], q = corners[(i + 1) % 4], r = corners[(i + 2) % 4];
    const A = Math.hypot(q[0] - p[0], q[1] - p[1]), B = Math.hypot(r[0] - q[0], r[1] - q[1]);
    if (A < 1e-6 || B < 1e-6) continue;
    const ea = [(q[0] - p[0]) / A, (q[1] - p[1]) / A];
    const eb = [-ea[1], ea[0]]; // CCW: pháp tuyến trái = hướng vào trong
    out.push({ O: p, ea, eb, A, B, mid: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], side: i });
  }
  return out;
}
const fpt = (f, a, b) => [f.O[0] + a * f.ea[0] + b * f.eb[0], f.O[1] + a * f.ea[1] + b * f.eb[1]];
/** Hình chữ nhật [a0,a1]×[b0,b1] của khung → vành 4 điểm. */
const frameRect = (f, a0, a1, b0, b1) => [fpt(f, a0, b0), fpt(f, a1, b0), fpt(f, a1, b1), fpt(f, a0, b1)];

/** Xoay (độ) để mặt tiền mẫu (hướng Nam ở xoay 0) nhìn ra ngoài cạnh mặt tiền của khung: (sinθ, cosθ) = eb. */
export function xoayOfFrame(f) {
  let d = Math.atan2(f.eb[0], f.eb[1]) / D2R;
  d = ((d % 360) + 360) % 360;
  d = Math.round(d * 1e6) / 1e6;
  return d >= 360 ? 0 : d + 0;
}

/** Đáy mẫu có góc dưới-trái (a, b) trong khung → điểm đặt { x, y, xoay } (gốc mẫu theo bbox.min). */
export function placeInFrame(f, bbox, a, b) {
  const oa = a - bbox.min[0], ob = b + bbox.max[2];
  const [x, y] = fpt(f, oa, ob);
  return { x, y, xoay: xoayOfFrame(f) };
}

const closed = r => [...r.map(p => [p[0], p[1]]), [r[0][0], r[0][1]]];
const lotMulti = ll => ll.rings.map(part => part.map(closed));
export function lotArea(ll) {
  let t = 0;
  for (const part of ll.rings) part.forEach((r, i) => { t += (i === 0 ? 1 : -1) * Math.abs(ringArea(r)); });
  return t;
}
/** Tỉ lệ diện tích vành nằm trong lô (có lỗ). */
export function insideShare(ring, mp) {
  const a = Math.abs(ringArea(ring));
  if (!(a > 0)) return 0;
  try {
    return multiPolygonArea(polygonClipping.intersection([closed(ring)], mp)) / a;
  } catch {
    // polygon-clipping đôi khi hỏng với cạnh gần trùng (sai số 1e-13): ước lượng bằng lưới điểm 24×24 trên hình chữ nhật
    const n = 24, [p, q, , s] = ring;
    let hit = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const u = (i + 0.5) / n, v = (j + 0.5) / n;
      const x = p[0] + (q[0] - p[0]) * u + (s[0] - p[0]) * v, y = p[1] + (q[1] - p[1]) * u + (s[1] - p[1]) * v;
      if (mp.some(poly => pointInPolygon(x, y, poly))) hit++;
    }
    return hit / (n * n);
  }
}
const inLotFast = (ring, ll) => ring.every(([x, y]) => ll.rings.some(part => pointInPolygon(x, y, part)));

/** Hộp chữ nhật có hướng từ vành 4 điểm: { c, e1, e2, h1, h2, box }. */
export function rectInfo(r) {
  const l1 = Math.hypot(r[1][0] - r[0][0], r[1][1] - r[0][1]) || 1, l2 = Math.hypot(r[3][0] - r[0][0], r[3][1] - r[0][1]) || 1;
  const c = [(r[0][0] + r[2][0]) / 2, (r[0][1] + r[2][1]) / 2];
  const xs = r.map(p => p[0]), ys = r.map(p => p[1]);
  return {
    c, h1: l1 / 2, h2: l2 / 2,
    e1: [(r[1][0] - r[0][0]) / l1, (r[1][1] - r[0][1]) / l1], e2: [(r[3][0] - r[0][0]) / l2, (r[3][1] - r[0][1]) / l2],
    box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], ring: r,
  };
}
export const inRect = (R, x, y, m = 0) => {
  const dx = x - R.c[0], dy = y - R.c[1];
  return Math.abs(dx * R.e1[0] + dy * R.e1[1]) <= R.h1 + m && Math.abs(dx * R.e2[0] + dy * R.e2[1]) <= R.h2 + m;
};
/** Hai hình chữ nhật có hướng chồng nhau (định lý trục tách), nới thêm m mét. */
export function rectsOverlap(P, Q, m = 0) {
  for (const ax of [P.e1, P.e2, Q.e1, Q.e2]) {
    const proj = R => {
      const c = R.c[0] * ax[0] + R.c[1] * ax[1];
      const r = R.h1 * Math.abs(R.e1[0] * ax[0] + R.e1[1] * ax[1]) + R.h2 * Math.abs(R.e2[0] * ax[0] + R.e2[1] * ax[1]);
      return [c - r, c + r];
    };
    const [p0, p1] = proj(P), [q0, q1] = proj(Q);
    if (p1 + m <= q0 || q1 + m <= p0) return false;
  }
  return true;
}

// ───────── xếp công trình trong lô ─────────
/**
 * Xếp lưới đáy mẫu trong một khung. Trả mảng ô { a, b } (góc dưới-trái đáy). Mỗi đáy nới lùi (trước `front`, bên/sau `side`)
 * phải nằm trong lô ≥ minInside; không chồng `obstacles` (rectInfo, nới `gap`); tối đa maxN ô; giữa các ô cách `gap`.
 * center: 'a' (căn giữa theo bề ngang) | 'ab' (căn giữa cả hai chiều, cho công trình đơn).
 */
export function packFrame(f, ll, mp, bbox, { front, side, gap, minInside, maxN, obstacles = [], center = 'a' }) {
  const fw = bbox.x, fd = bbox.z;
  if (maxN < 1) return [];
  let aMin = side, aMax = f.A - side - fw, bMin = front, bMax = f.B - side - fd;
  // thiếu chút ít (≤ 1 − minInside của cạnh, vd. lô rộng 99,9 m cho khung 100 m): căn giữa, để phép kiểm minInside quyết định
  const tol = (1 - minInside) * 2;
  if (aMax < aMin) { if (aMin - aMax <= tol * fw) aMin = aMax = (f.A - fw) / 2; else return []; }
  if (bMax < bMin) { if (bMin - bMax <= tol * fd) bMin = bMax = (f.B - fd) / 2; else return []; }
  const ok = (a, b) => {
    const infl = frameRect(f, a - side, a + fw + side, b - front, b + fd + side);
    if (!inLotFast([fpt(f, a + fw / 2, b + fd / 2)], ll)) return false;
    if (insideShare(infl, mp) < minInside) return false;
    if (obstacles.length) {
      const R = rectInfo(frameRect(f, a, a + fw, b, b + fd));
      if (obstacles.some(o => rectsOverlap(R, o, gap))) return false;
    }
    return true;
  };
  const sa = fw + gap, sb = fd + gap;
  let best = [];
  if (maxN === 1) {
    // một công trình: dò lưới mịn, lấy chỗ hợp lệ gần tâm nhất (giữa bề ngang; sát mặt tiền nếu center = 'a')
    const na = Math.max(1, Math.min(30, Math.ceil((aMax - aMin) / 5))), nb = Math.max(1, Math.min(30, Math.ceil((bMax - bMin) / 5)));
    const ca = (aMin + aMax) / 2, cb = center === 'ab' ? (bMin + bMax) / 2 : bMin;
    const cand = [];
    for (let i = 0; i <= na; i++) for (let j = 0; j <= nb; j++) {
      const a = aMax > aMin ? aMin + ((aMax - aMin) * i) / na : aMin, b = bMax > bMin ? bMin + ((bMax - bMin) * j) / nb : bMin;
      cand.push({ a, b, d: Math.hypot(a - ca, (b - cb) * (center === 'ab' ? 1 : 0.5)) });
    }
    cand.sort((p, q) => p.d - q.d || p.b - q.b || p.a - q.a);
    for (const c of cand) if (ok(c.a, c.b)) return [{ a: c.a, b: c.b }];
    return [];
  }
  for (const fb of [0, 1 / 3, 2 / 3]) for (const fa of [0, 1 / 3, 2 / 3]) {
    const cells = [];
    for (let b = bMin + fb * sb; b <= bMax + 1e-6; b += sb) for (let a = aMin + fa * sa; a <= aMax + 1e-6; a += sa) if (ok(a, b)) cells.push({ a, b });
    if (cells.length > best.length) best = cells;
    if (best.length >= maxN && fa === 0 && fb === 0) break;
  }
  best.sort((p, q) => p.b - q.b || p.a - q.a);
  best = best.slice(0, maxN);
  // căn giữa theo bề ngang (dịch đều cả nhóm) nếu mọi ô vẫn hợp lệ
  if (best.length) {
    const s0 = Math.min(...best.map(c => c.a)), s1 = Math.max(...best.map(c => c.a)) + fw;
    const shift = ((aMin + aMax + fw) - (s0 + s1)) / 2;
    if (Math.abs(shift) > 0.5) {
      const moved = best.map(c => ({ a: c.a + shift, b: c.b }));
      if (moved.every(c => c.a >= aMin - 1e-6 && c.a <= aMax + 1e-6 && ok(c.a, c.b))) best = moved;
    }
  }
  return best;
}

/** Thứ tự khung: cạnh gần tim đường nhất (trong bán kính) trước; còn lại cạnh hướng Nam trước. */
export function orderFrames(frames, roadIdx, radius) {
  return frames.map(f => {
    const d = roadIdx ? roadIdx.dist(f.mid[0], f.mid[1], radius) : Infinity;
    return { f, d: d <= radius ? d : Infinity, south: f.eb[1] };
  }).sort((p, q) => (p.d === q.d ? 0 : p.d - q.d) || (q.f.A - p.f.A) || (q.south - p.south)).map(x => x.f);
}

/**
 * Xếp công trình cho một lô cục bộ ll. templates: [{ asset, id, bbox?, cover? }] — bbox = hộp xếp (mặc định asset.bbox, mét),
 * cover = m² tính vào mật độ (mặc định đáy hộp xếp); preferId: mẫu ưu tiên khi bằng điểm.
 * opts: { front, side, gap, minInside, cap (tỉ lệ phủ tối đa khi xếp nhiều), capOne (trần khi chỉ một công trình, mặc định = cap),
 *   roadIdx, radius, obstacles, single (một công trình, căn giữa) }.
 * → { items: [{ asset, x, y, xoay, ring }], cover, frame } | { items: [], ly do }.
 */
export function packLot(ll, templates, opts) {
  const { front, side, gap, minInside, cap, roadIdx, radius = 150, obstacles = [], single = false, preferId = null } = opts;
  if (!ll.rings.length) return { items: [], lyDo: 'lô rỗng' };
  let part = ll.rings[0], pa = -1;
  for (const p of ll.rings) { const a = Math.abs(ringArea(p[0])); if (a > pa) { pa = a; part = p; } }
  const rect = orientedRectOf(part[0]);
  if (!rect) return { items: [], lyDo: 'lô suy biến' };
  const mp = lotMulti(ll), area = lotArea(ll);
  const frames = orderFrames(framesOf(rect.corners), roadIdx, radius);
  let reason = 'mẫu nhỏ nhất không vừa lô';
  // mọi khung đều thử; khung đứng trước (mặt tiền ra đường gần nhất) thắng trừ khi khung sau xếp được nhiều hơn rõ rệt (> 15 %)
  let pick = null;
  for (const f of frames) {
    let best = null;
    for (const t of templates) {
      const bb = t.bbox ?? t.asset.bbox;
      const fa = t.cover ?? bb.x * bb.z; // diện tích tính vào mật độ (mặc định = đáy hộp xếp)
      const capOne = opts.capOne ?? cap;
      let maxN = single ? 1 : Math.floor((cap * area) / fa + 1e-9);
      if (maxN < 1 && fa <= capOne * area + 1e-9) maxN = 1; // một công trình được phép tới capOne
      if (maxN < 1 || (single && fa > capOne * area + 1e-9)) { reason = `vượt mật độ ${Math.round(capOne * 100)}% ngay với 1 công trình`; continue; }
      const cells = packFrame(f, ll, mp, bb, {
        front: t.front ?? front, side: t.side ?? side, gap: t.gap ?? gap, minInside: t.minInside ?? minInside,
        maxN, obstacles, center: single ? 'ab' : 'a',
      });
      if (!cells.length) { if (!/vượt/.test(reason) || maxN >= 1) reason = 'mẫu nhỏ nhất không vừa lô'; continue; }
      const score = cells.length * fa;
      if (!best || score > best.score + 1e-6 || (Math.abs(score - best.score) <= 1e-6 && t.id === preferId && best.t.id !== preferId)) best = { t, cells, score };
    }
    if (best && (!pick || best.score > pick.score * 1.15 + 1e-6)) pick = { ...best, f };
    if (single && pick) break;
  }
  if (!pick) return { items: [], lyDo: reason };
  const bb = pick.t.bbox ?? pick.t.asset.bbox;
  const items = pick.cells.map(c => {
    const p = placeInFrame(pick.f, bb, c.a, c.b);
    return { asset: pick.t.asset, unit: pick.t, ...p, ring: footprintAt(p.x, p.y, p.xoay, bb) };
  });
  return { items, cover: pick.score / area, frame: pick.f };
}

// ───────── đường, nước, chỉ mục ─────────
export function featuresOf(x) {
  if (!x) return [];
  if (Array.isArray(x)) return x.flatMap(featuresOf);
  if (x.type === 'FeatureCollection') return x.features || [];
  if (x.type === 'Feature') return [x];
  return x.type && x.coordinates ? [{ type: 'Feature', properties: {}, geometry: x }] : [];
}

/** Tim đường (nen.duong) → [{ pts (cục bộ), width (lòng đường, m) }]: lộ giới × heSoLoGioi, thiếu → rongMacDinh. */
export function roadLines(nen, proj, cfgDuong = DEFAULTS.duong) {
  const out = [];
  for (const f of featuresOf(nen?.duong)) {
    const g = f.geometry;
    const parts = g?.type === 'LineString' ? [g.coordinates] : g?.type === 'MultiLineString' ? g.coordinates : [];
    const lg = +f.properties?.logioi;
    const w = Number.isFinite(lg) && lg > 0 ? Math.max(cfgDuong.rongMin, Math.min(cfgDuong.rongMax, lg * cfgDuong.heSoLoGioi)) : cfgDuong.rongMacDinh;
    for (const cs of parts) {
      const pts = cleanRing(cs.map(c => proj.toXY(c[0], c[1])));
      if (pts.length >= 2) out.push({ pts, width: w });
    }
  }
  return out;
}

/** Chỉ mục đoạn đường: dist(x, y, r) = khoảng cách tới tim gần nhất (≤ r, không thì Infinity); onCarriageway(x, y, m). */
export function roadIndex(roads, cell = 100) {
  const grid = new Grid(cell), segs = [];
  roads.forEach((r, ri) => {
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i];
      const s = { a, b, w: r.width, ri };
      segs.push(s);
      grid.insert(s, [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]);
    }
  });
  const near = (x, y, r) => grid.query([x - r, y - r, x + r, y + r]);
  return {
    dist(x, y, r = 150) {
      let d = Infinity;
      for (const s of near(x, y, r)) d = Math.min(d, distToSegment(x, y, s.a[0], s.a[1], s.b[0], s.b[1]));
      return d;
    },
    /** Điểm nằm trên lòng đường nào đó (khoảng cách tới tim < nửa bề rộng + m). */
    onCarriageway(x, y, m = 1) {
      for (const s of near(x, y, 30)) if (distToSegment(x, y, s.a[0], s.a[1], s.b[0], s.b[1]) < s.w / 2 + m) return true;
      return false;
    },
  };
}

/** Mặt nước (nen.nuoc, đa giác) → kiểm điểm trong nước. */
export function waterIndex(nen, proj) {
  const polys = [];
  for (const f of featuresOf(nen?.nuoc)) {
    const g = f.geometry;
    const ps = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
    for (const poly of ps) {
      const rings = poly.map(r => cleanRing(r.map(c => proj.toXY(c[0], c[1])))).filter(r => r.length >= 3);
      if (!rings.length) continue;
      const xs = rings[0].map(p => p[0]), ys = rings[0].map(p => p[1]);
      polys.push({ rings, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
    }
  }
  const grid = new Grid(200);
  for (const p of polys) grid.insert(p, p.box);
  return { has: (x, y) => { for (const p of grid.query([x, y, x, y])) if (pointInPolygon(x, y, p.rings)) return true; return false; } };
}

/** Lô chứa điểm trong một tập con lô (cục bộ). */
function lotIndex(localLots) {
  const grid = new Grid(200);
  for (const l of localLots) if (l.rings.length) grid.insert(l, l.bbox);
  return { at: (x, y) => { for (const l of grid.query([x, y, x, y])) for (const part of l.rings) if (pointInPolygon(x, y, part)) return l; return null; } };
}

/** Chỉ mục đáy công trình (rectInfo) để cây/đèn tránh. */
function footprintIndex() {
  const grid = new Grid(100), all = [];
  return {
    add(R) { all.push(R); grid.insert(R, R.box); },
    hit(x, y, m = 0) { for (const R of grid.query([x - m, y - m, x + m, y + m])) if (inRect(R, x, y, m)) return true; return false; },
    all,
  };
}

/** Tập điểm cách nhau tối thiểu (chống trùng cây hai tim đường chồng nhau). */
function spacing(minD) {
  const grid = new Grid(Math.max(4, minD * 2)), pts = [];
  return {
    free(x, y) { for (const p of grid.query([x - minD, y - minD, x + minD, y + minD])) if (Math.hypot(p[0] - x, p[1] - y) < minD) return false; return true; },
    add(x, y) { const p = [x, y]; pts.push(p); grid.insert(p, [x, y, x, y]); },
  };
}

/**
 * Mẫu điểm dọc tim đường: mỗi `step` mét (bắt đầu step/2), lệch `offset` sang hai bên (sides: [1, −1]) hoặc xen kẽ.
 * → [{ x, y, nx, ny, side, k }] với (nx, ny) = pháp tuyến đơn vị phía đặt (từ tim ra điểm).
 */
export function sampleAlong(pts, step, offset, { alternate = false } = {}) {
  const out = [];
  let k = 0, next = step / 2, acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-9) continue;
    const tx = (b[0] - a[0]) / L, ty = (b[1] - a[1]) / L, nx = -ty, ny = tx;
    while (next <= acc + L + 1e-9) {
      const t = next - acc, px = a[0] + tx * t, py = a[1] + ty * t;
      const sides = alternate ? [k % 2 === 0 ? 1 : -1] : [1, -1];
      for (const s of sides) out.push({ x: px + nx * s * offset, y: py + ny * s * offset, nx: nx * s, ny: ny * s, side: s, k });
      k++;
      next += step;
    }
    acc += L;
  }
  return out;
}

/** Xoay cột đèn để cần (+x của mẫu) chỉ theo hướng (dx, dy): (cosθ, −sinθ) = (dx, dy). */
export function lampXoay(dx, dy) {
  let d = Math.atan2(-dy, dx) / D2R;
  d = ((d % 360) + 360) % 360;
  d = Math.round(d * 1e6) / 1e6;
  return d >= 360 ? 0 : d + 0;
}

/** Tỉa đều còn `cap` phần tử (giữ thứ tự, tất định). */
export function thin(list, cap) {
  if (list.length <= cap) return list;
  const n = list.length, out = [];
  for (let i = 0; i < n; i++) if (Math.floor(((i + 1) * cap) / n) > Math.floor((i * cap) / n)) out.push(list[i]);
  return out;
}

// ───────── nhãn demo ─────────
export const isDemo = ct => ct?.thuocTinh?.nguon === NGUON;
/** Chia công trình: { demo: id[] (của script, sẽ xoá), giu: ct[] (người dùng đặt tay — không đụng) }. */
export function splitTagged(cts) {
  const demo = [], giu = [];
  for (const ct of cts || []) (isDemo(ct) ? demo.push(ct.id) : giu.push(ct));
  return { demo, giu };
}

// ───────── kế hoạch tự điền ─────────
const r7 = v => Math.round(v * 1e7) / 1e7;

/**
 * Lập kế hoạch tự điền cho một dự án. canh = GET /canh; assets = thư viện (mảng Asset); cfg = mergeConfig(...).
 * flags: { cay = true, den = true, khaoSat (GeoJSON features khảo sát sân bóng, tuỳ chọn) }.
 * → { items: [{ op:'them', moHinh, ten, lon, lat, z, xoay, tiLe, lo, thuocTinh }], summary }.
 * Không dùng Math.random: mọi biến thiên theo PRNG gieo từ id lô / số thứ tự đường.
 */
export function planFill(canh, assets, cfg = DEFAULTS, flags = {}) {
  const { cay = true, den = true, khaoSat = [] } = flags;
  const proj = makeEllipsoidProjection(canh.duAn.goc.lat, canh.duAn.goc.lon);
  const lots = canh.lo || [];
  const localLots = lots.map(l => lotToLocal(l, proj));
  const llById = new Map(localLots.map(l => [l.id, l]));
  const byName = new Map();
  for (const a of assets || []) if (a?.ten && !byName.has(a.ten)) byName.set(a.ten, a);
  // tên khớp đúng, hoặc tên thư viện bắt đầu bằng tên cấu hình + " (" (vd. "Xưởng mẫu S" ↔ "Xưởng mẫu S (100×150 m)")
  const assetBy = name => {
    if (!name) return undefined;
    if (byName.has(name)) return byName.get(name);
    for (const [ten, a] of byName) if (ten.startsWith(name + ' (') && !ten.includes(PART_SEP)) return a;
    return undefined;
  };
  const okBbox = a => a?.bbox && Number.isFinite(a.bbox.x) && Number.isFinite(a.bbox.z) && Array.isArray(a.bbox.min) && Array.isArray(a.bbox.max);

  const roads = roadLines(canh.nen, proj, cfg.duong);
  const roadIdx = roadIndex(roads);
  const water = waterIndex(canh.nen, proj);
  const fps = footprintIndex();
  const items = [];
  const summary = { mau: {}, boQua: [], chuaCoMau: [], cay: { duong: 0, loXanh: 0, vienLo: 0, tia: 0 }, den: 0, matDo: [], tam: 0 };
  const assetsById = new Map((assets || []).map(a => [a.id, a]));

  // công trình người dùng đặt tay (không nhãn demo): là vật cản
  const obstacles = [];
  for (const ct of canh.congTrinh || []) {
    if (isDemo(ct) || ct.trangThai === 'cho-dat' || !Number.isFinite(ct.lon)) continue;
    const a = assetsById.get(ct.moHinh);
    if (!okBbox(a)) continue;
    const R = rectInfo(footprintRing(ct, a.bbox, proj));
    obstacles.push(R);
    if (a.loai === 'cong-trinh') fps.add(R);
  }

  const push = (asset, x, y, xoay, tiLe, quyTac, lo) => {
    const [lon, lat] = proj.toLL(x, y);
    items.push({ op: 'them', moHinh: asset.id, ten: asset.ten, lon, lat, z: 0, xoay, tiLe, lo, thuocTinh: { nguon: NGUON, quyTac } });
  };
  const loOfFootprint = ring => {
    try { return lotsOfFootprint(ring, localLots).map(r => r.id); } catch {
      const c = [(ring[0][0] + ring[2][0]) / 2, (ring[0][1] + ring[2][1]) / 2], id = lotAt(c[0], c[1], localLots);
      return id ? [id] : [];
    }
  };
  // mẫu tách phần (flags.units: Map id mẫu → { parts: Asset[], bbox, cover }): đặt chồng mọi phần cùng điểm/xoay
  const units = flags.units instanceof Map ? flags.units : new Map();
  // xưởng: xếp theo khung lô của mẫu (hàng rào ở mép lô, mẫu đã có khoảng lùi trong); lô đặc biệt: theo hộp bao các phần
  const unitOf = (a, kind = 'xuong') => {
    const u = units.get(a.id);
    if (!u) return { asset: a, id: a.id };
    const bbox = kind === 'xuong' ? (u.lotBbox ?? u.partsBbox) : u.partsBbox;
    return { asset: a, id: a.id, bbox, cover: u.cover, parts: u.parts };
  };
  const addBuilding = (it, quyTac) => {
    // vật cản cho chỗ sau: khung lô của mẫu "đủ lô" chỉ tính phần khối nhà (hàng rào hai lô kề nhau được phép sát nhau)
    const ob = it.unit?.bien === 'du-lo' && units.get(it.asset.id)?.bldBbox;
    const R = rectInfo(ob ? footprintAt(it.x, it.y, it.xoay, ob) : it.ring);
    fps.add(R);
    obstacles.push(R);
    const parts = it.unit?.parts?.length ? it.unit.parts : [it.asset];
    for (const p of parts) {
      const ring = footprintAt(it.x, it.y, it.xoay, p.bbox);
      push(p, it.x, it.y, it.xoay, 1, quyTac, loOfFootprint(ring));
    }
    summary.mau[it.asset.ten] = (summary.mau[it.asset.ten] || 0) + 1;
    summary.tam += parts.reduce((s, p) => s + (p.tris || 0), 0);
  };
  const limitOf = lot => { const m = Number(lot?.chiTieu?.matDo); return lot?.chiTieu?.matDo == null || lot.chiTieu.matDo === '' || !Number.isFinite(m) ? null : m / 100; };

  // 1) lô đặc biệt theo mã (+ Tamagawa nếu cấu hình có lô)
  const special = Object.entries(cfg.loDacBiet || {});
  if (cfg.tamagawa?.lo) special.push([cfg.tamagawa.lo, cfg.tamagawa.mau]);
  const specialCodes = new Set(special.map(([k]) => k));
  for (const [ma, mauTen] of special) {
    const lot = lots.find(l => l.ma === ma);
    if (!lot) continue;
    if (!mauTen) { summary.chuaCoMau.push(ma); continue; }
    const a = assetBy(mauTen);
    if (!okBbox(a)) { summary.boQua.push({ ma, lyDo: `không có mẫu "${mauTen}" trong thư viện` }); continue; }
    const lim = limitOf(lot);
    const cap = cfg.dacBietVuotMatDo ? 10 : (lim ?? 1) - 0.005;
    const u = unitOf(a, 'dac-biet');
    const r = packLot(llById.get(lot.id), [u], {
      front: cfg.luiDacBiet, side: cfg.luiDacBiet, gap: cfg.khoangCach, minInside: u.parts ? cfg.tyLeTrongLoDacBiet : cfg.tyLeTrongLo, cap,
      roadIdx, radius: cfg.banKinhTimDuong, obstacles, single: true,
    });
    if (!r.items.length) {
      const pct = Math.round((u.cover ?? a.bbox.x * a.bbox.z) / Math.max(1, lotArea(llById.get(lot.id))) * 100);
      summary.boQua.push({ ma, lyDo: `${mauTen} không vừa lô (${r.lyDo}; đáy mẫu = ${pct}% diện tích lô${lim != null ? `, chỉ tiêu ${Math.round(lim * 100)}%` : ''})` });
      continue;
    }
    addBuilding(r.items[0], `lo-dac-biet:${ma}`);
  }

  // 2) sân bóng: lô CXCC (ưu tiên lô chứa sân khảo sát từ ảnh), rồi lô lớn nhất vừa
  {
    const a = assetBy(cfg.sanBong?.mau);
    if (okBbox(a)) {
      const cands = lots.filter(l => l.chiTieu?.phanLop === cfg.sanBong.phanLop && !specialCodes.has(l.ma));
      const ks = [];
      for (const f of khaoSat) {
        const ring = f.geometry?.type === 'Polygon' ? f.geometry.coordinates[0] : null;
        if (!ring) continue;
        const xy = ring.slice(0, -1).map(c => proj.toXY(c[0], c[1]));
        const c = [xy.reduce((s, p) => s + p[0], 0) / xy.length, xy.reduce((s, p) => s + p[1], 0) / xy.length];
        const id = lotAt(c[0], c[1], cands.map(l => llById.get(l.id)));
        if (id) ks.push(id);
      }
      const order = cands.slice().sort((p, q) => (ks.includes(q.id) - ks.includes(p.id)) || lotArea(llById.get(q.id)) - lotArea(llById.get(p.id)));
      let done = false;
      for (const lot of order) {
        const u = unitOf(a, 'dac-biet');
        const r = packLot(llById.get(lot.id), [u], {
          front: cfg.luiDacBiet, side: cfg.luiDacBiet, gap: cfg.khoangCach, minInside: u.parts ? cfg.tyLeTrongLoDacBiet : cfg.tyLeTrongLo, cap: (limitOf(lot) ?? 1) - 0.005,
          roadIdx, radius: cfg.banKinhTimDuong, obstacles, single: true,
        });
        if (r.items.length) { addBuilding(r.items[0], `san-bong:${lot.ma}`); done = true; break; }
      }
      if (!done) summary.boQua.push({ ma: '(sân bóng)', lyDo: 'không lô cây xanh công cộng nào vừa sân' });
    }
  }

  // 3) lô công nghiệp
  const cnRe = new RegExp(cfg.maCongNghiep);
  const tplNames = cfg.mauXuong || {};
  // Mỗi mẫu xưởng có tối đa hai biến thể (thử theo thứ tự, cùng điểm thì biến thể trước thắng):
  //  1) "đủ lô" (mẫu đã tách phần): khung = khung lô của mẫu (hàng rào; mẫu có sẵn khoảng lùi 9–12 m bên trong) → đặt khung sát
  //     ranh lô (lùi 0), hai khung cạnh nhau cách khoangKhung; đủ nhà + sân/cổng/cây;
  //  2) "gọn": chỉ các khối nhà, khung = hộp bao khối nhà, lùi luiTruoc/luiBen, cách khoangCach (lô nhỏ/hẹp hơn khung lô mẫu).
  // Mẫu chưa tách: một biến thể, nguyên mẫu, lùi theo cấu hình.
  const templates = [];
  for (const a of [...new Set(Object.values(tplNames))].map(n => assetBy(n)).filter(okBbox)) {
    const u = units.get(a.id);
    if (!u) { templates.push({ asset: a, id: a.id }); continue; }
    if (u.lotBbox) templates.push({ asset: a, id: a.id, bbox: u.lotBbox, cover: u.cover, parts: u.parts, front: 0, side: 0, gap: cfg.khoangKhung, minInside: cfg.tyLeTrongLoKhung, bien: 'du-lo' });
    const bld = u.parts.filter(p => p.loai === 'cong-trinh');
    if (bld.length && u.bldBbox) templates.push({ asset: a, id: a.id, bbox: u.bldBbox, cover: u.cover, parts: bld, bien: 'gon' });
    // 3) "chỉ nhà xưởng": khối lớn nhất (lô hẹp/nhỏ không chứa nổi văn phòng + nhà bảo vệ phía trước)
    const big = bld.slice().sort((p, q) => q.bbox.x * q.bbox.z - p.bbox.x * p.bbox.z)[0];
    if (big && bld.length > 1) templates.push({ asset: a, id: a.id, bbox: big.bbox, cover: big.bbox.x * big.bbox.z, parts: [big], bien: 'nha-xuong' });
  }
  const tArea = t => (t.bbox ?? t.asset.bbox).x * (t.bbox ?? t.asset.bbox).z;
  const BIEN = { 'du-lo': 0, gon: 1, 'nha-xuong': 2 };
  templates.sort((p, q) => (q.cover ?? tArea(q)) - (p.cover ?? tArea(p)) || (BIEN[p.bien] ?? 0) - (BIEN[q.bien] ?? 0));
  summary.bienThe = { 'du-lo': 0, gon: 0, 'nha-xuong': 0 };
  const hasOwnTrees = new Set();
  const industrial = lots.filter(l => (l.chiTieu?.phanLop === cfg.phanLopCongNghiep || cnRe.test(String(l.ma ?? ''))) && !specialCodes.has(l.ma));
  for (const lot of industrial) {
    const ll = llById.get(lot.id);
    if (!templates.length) { summary.boQua.push({ ma: lot.ma, lyDo: 'thư viện thiếu mẫu xưởng' }); continue; }
    const cls = /^CN-(XL|L|M|S)-/i.exec(String(lot.ma ?? ''))?.[1]?.toUpperCase();
    const pref = cls ? assetBy(tplNames[cls]) : null;
    const lim = limitOf(lot);
    const cap = Math.min(cfg.matDoToiDa, lim != null ? lim - 0.005 : cfg.matDoToiDa);
    // "ít nhất 1 công trình khi đặt vừa": công trình đầu tiên được tới sát chỉ tiêu lô (−0,5 %); từ cái thứ hai giữ ≤ matDoToiDa
    const capOne = lim != null ? lim - 0.005 : cap;
    // thử từng bậc biến thể: đủ lô → chỉ khối nhà → chỉ nhà xưởng (bậc trước xếp được thì dùng, kể cả ít diện tích hơn)
    let r = { items: [], lyDo: 'thư viện thiếu mẫu xưởng' };
    for (const tier of [...new Set(templates.map(t => t.bien ?? ''))].sort((p, q) => (BIEN[p] ?? 0) - (BIEN[q] ?? 0))) {
      r = packLot(ll, templates.filter(t => (t.bien ?? '') === tier), {
        front: cfg.luiTruoc, side: cfg.luiBen, gap: cfg.khoangCach, minInside: cfg.tyLeTrongLo, cap, capOne,
        roadIdx, radius: cfg.banKinhTimDuong, obstacles, preferId: pref?.id ?? null,
      });
      if (r.items.length) break;
    }
    if (!r.items.length) { summary.boQua.push({ ma: lot.ma, lyDo: r.lyDo }); continue; }
    for (const it of r.items) {
      addBuilding(it, `xuong:${cls ?? '?'}${it.unit?.bien ? ':' + it.unit.bien : ''}`);
      if (it.unit?.bien) summary.bienThe[it.unit.bien]++;
      if (it.unit?.bien === 'du-lo') hasOwnTrees.add(lot.id); // mẫu đủ lô đã có hàng rào + hàng cây riêng
    }
  }

  // 4) đèn đường (trước cây để cây tránh cột)
  const builtSet = new Set(canh.duAn?.loXayDung || []);
  const builtIdx = lotIndex(localLots.filter((l, i) => builtSet.has(lots[i].chiTieu?.phanLop)));
  const lamps = [];
  const lampA = assetBy(cfg.den?.mau);
  if (den && lampA) {
    roads.forEach((r, ri) => {
      for (const s of sampleAlong(r.pts, cfg.den.buoc, r.width / 2 + cfg.den.cachMep, { alternate: true })) {
        if (builtIdx.at(s.x, s.y) || water.has(s.x, s.y) || fps.hit(s.x, s.y, 1)) continue;
        if (roadIdx.onCarriageway(s.x, s.y, 0.5)) continue;
        if (lamps.some(l => Math.abs(l.x - s.x) < 8 && Math.abs(l.y - s.y) < 8)) continue;
        lamps.push({ x: s.x, y: s.y, xoay: lampXoay(-s.nx, -s.ny), ri });
      }
    });
    for (const l of thin(lamps, cfg.den.toiDa)) {
      const id = lotAt(l.x, l.y, localLots);
      push(lampA, l.x, l.y, l.xoay, 1, 'den-duong', id ? [id] : []);
    }
    summary.den = Math.min(lamps.length, cfg.den.toiDa);
  }

  // 5) cây
  const treeA = assetBy(cfg.cay?.mau);
  if (cay && treeA) {
    const C = cfg.cay, trees = [];
    const sp = spacing(5);
    for (const l of lamps) sp.add(l.x, l.y);
    const avoidRe = new RegExp(C.duong.tranhMaLo);
    const avoidIdx = lotIndex(localLots.filter((l, i) => avoidRe.test(String(lots[i].ma ?? ''))));
    const ok = (x, y) => !water.has(x, y) && !fps.hit(x, y, 3) && !roadIdx.onCarriageway(x, y, 1) && sp.free(x, y);
    const add = (x, y, rnd, rule, perLot) => {
      if (perLot && perLot.n >= C.toiDaMoiLo) return;
      if (!ok(x, y)) return;
      sp.add(x, y);
      trees.push({ x, y, xoay: Math.round(rnd() * 360 * 1000) / 1000 % 360, tiLe: Math.round((C.tiLe[0] + rnd() * (C.tiLe[1] - C.tiLe[0])) * 1000) / 1000, rule });
      if (perLot) perLot.n++;
    };
    // (a) dọc đường
    roads.forEach((r, ri) => {
      const rnd = rng(hashSeed('duong-' + ri));
      for (const s of sampleAlong(r.pts, C.duong.buoc, r.width / 2 + C.duong.cachMep)) {
        if (avoidIdx.at(s.x, s.y)) continue;
        add(s.x, s.y, rnd, 'cay-duong');
      }
    });
    // (b) lô cây xanh: lưới so le có rung
    const green = new Set(C.loXanh.phanLop);
    lots.forEach((lot, i) => {
      if (!green.has(lot.chiTieu?.phanLop)) return;
      const ll = localLots[i], rnd = rng(hashSeed(lot.id)), per = { n: 0 };
      const step = C.loXanh.buoc, j = C.loXanh.rung;
      const area = lotArea(ll), maxN = Math.max(0, Math.floor((C.loXanh.tyLe * area) / (Math.PI * 9)));
      const [x0, y0, x1, y1] = ll.bbox;
      for (let y = y0 + step / 2, row = 0; y < y1; y += step, row++) {
        for (let x = x0 + step / 2 + (row % 2 ? step / 2 : 0); x < x1; x += step) {
          const px = x + (rnd() * 2 - 1) * j, py = y + (rnd() * 2 - 1) * j;
          if (per.n >= maxN) break;
          if (!ll.rings.some(part => pointInPolygon(px, py, part))) continue;
          add(px, py, rnd, 'cay-lo-xanh', per);
        }
      }
    });
    // (c) hàng cây viền trong lô công nghiệp
    for (const lot of industrial) {
      if (hasOwnTrees.has(lot.id)) continue;
      const ll = llById.get(lot.id), rnd = rng(hashSeed('vien-' + lot.id)), per = { n: 0 };
      for (const part of ll.rings) {
        let ring = part[0];
        if (ringArea(ring) < 0) ring = ring.slice().reverse();
        for (const s of sampleAlong([...ring, ring[0]], C.vienLo.buoc, C.vienLo.lui)) {
          if (s.side !== 1) continue; // CCW: bên trái = trong lô
          if (!pointInPolygon(s.x, s.y, part)) continue;
          let dmin = Infinity;
          for (const r of part) for (let k = 0, n = r.length, m = n - 1; k < n; m = k++) dmin = Math.min(dmin, distToSegment(s.x, s.y, r[m][0], r[m][1], r[k][0], r[k][1]));
          if (dmin < C.vienLo.lui - 0.5) continue;
          if (fps.hit(s.x, s.y, C.vienLo.tranhNha)) continue;
          add(s.x, s.y, rnd, 'cay-vien-lo', per);
        }
      }
    }
    const kept = thin(trees, C.toiDa);
    summary.cay.tia = trees.length - kept.length;
    for (const t of kept) {
      const id = lotAt(t.x, t.y, localLots);
      push(treeA, t.x, t.y, t.xoay, t.tiLe, t.rule, id ? [id] : []);
      summary.cay[t.rule === 'cay-duong' ? 'duong' : t.rule === 'cay-lo-xanh' ? 'loXanh' : 'vienLo']++;
    }
  }

  summary.congTrinh = Object.values(summary.mau).reduce((s, n) => s + n, 0);
  summary.choDat = items.filter(it => it.thuocTinh.quyTac !== 'den-duong' && !String(it.thuocTinh.quyTac).startsWith('cay-')).length;
  return { items, summary, proj, localLots, industrial };
}
