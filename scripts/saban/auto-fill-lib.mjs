// Phần thuần (không THREE, không DOM, không mạng) của script tự điền trang demo sa bàn (auto-fill.mjs).
// Mọi hình học ở mét cục bộ (x Đông, y Bắc) theo phép chiếu của trang (makeEllipsoidProjection quanh duAn.goc).
// Quy ước mẫu: xoay = độ theo chiều kim đồng hồ từ Bắc; mặt tiền mẫu hướng Nam ở xoay 0 (xem footprintRing trong lots.js).
// Test: tests/auto-fill.test.mjs.
import polygonClipping from 'polygon-clipping';
import { orientedRect, pointInPolygon, ringArea, distToSegment, hashSeed, rng, Grid, cleanRing } from '../../src/geo.js';
import { lotToLocal, lotAt, lotsOfFootprint, footprintRing, multiPolygonArea } from '../../src/saban/lots.js';
import { makeEllipsoidProjection } from '../../src/saban/proj.js';
import { insetToCoverage, massingParams, lotClass, centroid, MASSING_DEFAULTS } from './massing.mjs';
export { insetToCoverage, massingParams, lotClass, MASSING_DEFAULTS };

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
  // mẫu thật ở lô đặc biệt/sân bóng: thu nhỏ đều tới tiLeToiThieu cho vừa lô (≥ tyLeTrongLoDacBiet đáy trong lô)
  tiLeToiThieu: 0.5,
  tamagawa: { mau: 'Nhà máy Tamagawa', lo: null },
  sanBong: { mau: 'Sân bóng đá 7 người', phanLop: 'DAT_HTXH_CayxanhCC_HT' },
  duong: { rongMacDinh: 12, heSoLoGioi: 0.6, rongMin: 6, rongMax: 48 },
  // khối theo hình lô (massing.mjs): mật độ/chiều cao theo hạng lô, khoảng lùi tối thiểu, rút gọn
  khoi: structuredClone(MASSING_DEFAULTS),
  cay: {
    mau: 'Cây tạm (demo)',
    cachToiThieu: 5,
    duong: { buoc: 22, cachMep: 4, tranhMaLo: '^(CN|CC|HT)-' },
    loXanh: { phanLop: ['DAT_Cayxanhchuyendung_HT', 'DAT_HTXH_CayxanhCC_HT'], buoc: 26, rung: 4, tyLe: 0.25, vien: { buoc: 11, lui: 3 } },
    ranh: { buoc: 12, lui: 4 },
    vienLo: null,
    toiDaMoiLo: 160,
    toiDa: 3400,
    tiLe: [0.8, 1.2],
  },
  den: { mau: 'Cột đèn tạm (demo)', buoc: 40, cachMep: 2, toiDa: 1200 },
};

const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);
/** Trộn cấu hình người dùng lên mặc định (đệ quy theo object; mảng/giá trị thay hẳn; khoá bắt đầu bằng _ bỏ qua). */
export function mergeConfig(user = {}, base = DEFAULTS) {
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(user || {})) {
    if (k.startsWith('_')) continue;
    out[k] = isObj(v) && isObj(out[k]) && k !== 'loDacBiet' && k !== 'mauXuong' && k !== 'matDo' && k !== 'cao' ? mergeConfig(v, out[k]) : structuredClone(v);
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
const r2 = v => Math.round(v * 100) / 100 + 0;

/** Chỉ mục đáy đa giác (khối nhà theo hình lô) để cây/đèn tránh: hit(x, y, m) = trong đa giác hoặc cách biên < m. */
function polyIndex() {
  const grid = new Grid(100);
  return {
    add(ring) { const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]); grid.insert(ring, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]); },
    hit(x, y, m = 0) {
      for (const r of grid.query([x - m, y - m, x + m, y + m])) {
        if (pointInPolygon(x, y, [r])) return true;
        for (let i = 0, n = r.length, j = n - 1; i < n; j = i++) if (distToSegment(x, y, r[j][0], r[j][1], r[i][0], r[i][1]) < m) return true;
      }
      return false;
    },
  };
}

/**
 * Tỉ lệ thu nhỏ lớn nhất s ∈ [minScale, 1] để mẫu (hộp bbox, phủ `cover` m² khi s = 1) đặt được trong lô ll với ≥ minInside
 * đáy trong lô (packLot một công trình, căn giữa, khung theo cạnh lô). Tìm nhị phân `iters` bước. → { s, item } | null.
 */
export function fitScale(ll, unit, opts) {
  const { minScale = 0.5, iters = 10, minInside = 0.98, cap = 10, roadIdx, radius = 150, obstacles = [] } = opts;
  const bb0 = unit.bbox ?? unit.asset.bbox, cov0 = unit.cover ?? bb0.x * bb0.z;
  const tryS = s => {
    const bb = { x: bb0.x * s, y: bb0.y * s, z: bb0.z * s, min: bb0.min.map(v => v * s), max: bb0.max.map(v => v * s) };
    const r = packLot(ll, [{ ...unit, bbox: bb, cover: cov0 * s * s }], { front: 0, side: 0, gap: 0, minInside, cap, capOne: cap, roadIdx, radius, obstacles, single: true });
    return r.items.length ? r.items[0] : null;
  };
  const at1 = tryS(1);
  if (at1) return { s: 1, item: at1 };
  let ok = tryS(minScale);
  if (!ok) return null;
  let lo = minScale, hi = 1;
  for (let k = 0; k < iters; k++) { const m = (lo + hi) / 2, it = tryS(m); if (it) { lo = m; ok = it; } else hi = m; }
  // item của lần thử đạt cuối cùng ứng với lo; làm tròn xuống 3 chữ số (≤ lo) rồi đặt lại cho khớp
  const s = Math.floor(lo * 1000) / 1000;
  return { s, item: tryS(s) ?? ok };
}

/**
 * Lập kế hoạch tự điền cho một dự án. canh = GET /canh; assets = thư viện (mảng Asset); cfg = mergeConfig(...).
 * flags: { cay = true, den = false, khaoSat (GeoJSON features sân bóng khảo sát), units (Map id mẫu → phần đã tách) }.
 * → { items: [{ op:'them', … }] (mẫu có sẵn: lô đặc biệt, sân bóng, cây, đèn),
 *     blocks: [{ lotId, ma, cls, ring (cục bộ, CCW), origin [x, y], height, coverage, setback, method }] (khối theo hình lô:
 *       script dựng GLB riêng rồi đặt một chỗ ở origin), summary, proj, localLots, industrial, service }.
 * Không dùng Math.random: mọi biến thiên theo PRNG gieo từ id lô / số thứ tự đường.
 */
export function planFill(canh, assets, cfg = DEFAULTS, flags = {}) {
  const { cay = true, den = false, khaoSat = [] } = flags;
  const proj = makeEllipsoidProjection(canh.duAn.goc.lat, canh.duAn.goc.lon);
  const lots = canh.lo || [];
  const localLots = lots.map(l => lotToLocal(l, proj));
  const llById = new Map(localLots.map(l => [l.id, l]));
  const byName = new Map();
  for (const a of assets || []) if (a?.ten && !byName.has(a.ten)) byName.set(a.ten, a);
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
  const blockIdx = polyIndex();
  const items = [], blocks = [];
  const summary = { mau: {}, khoi: 0, dacBiet: [], boQua: [], chuaCoMau: [], cay: { duong: 0, loXanh: 0, vienLo: 0, ranh: 0, tia: 0 }, den: 0, tam: 0 };
  const assetsById = new Map((assets || []).map(a => [a.id, a]));

  // công trình người dùng đặt tay (không nhãn demo): vật cản
  const obstacles = [], handRings = [];
  for (const ct of canh.congTrinh || []) {
    if (isDemo(ct) || ct.trangThai === 'cho-dat' || !Number.isFinite(ct.lon)) continue;
    const a = assetsById.get(ct.moHinh);
    if (!okBbox(a)) continue;
    const ring = footprintRing(ct, a.bbox, proj);
    const R = rectInfo(ring);
    obstacles.push(R);
    if (a.loai === 'cong-trinh') { fps.add(R); handRings.push(ring); }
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
  const units = flags.units instanceof Map ? flags.units : new Map();
  const unitOf = a => {
    const u = units.get(a.id);
    return u ? { asset: a, id: a.id, bbox: u.partsBbox, cover: u.cover, parts: u.parts } : { asset: a, id: a.id };
  };
  const limitOf = lot => { const m = Number(lot?.chiTieu?.matDo); return lot?.chiTieu?.matDo == null || lot.chiTieu.matDo === '' || !Number.isFinite(m) ? null : m / 100; };

  /** Mẫu thật (có thể đã tách phần) thu nhỏ vừa lô → đặt mọi phần cùng điểm/xoay/tiLe. → { s } | null. */
  const placeModel = (lot, a, quyTac) => {
    const ll = llById.get(lot.id), u = unitOf(a), lim = limitOf(lot);
    const fit = fitScale(ll, u, { minScale: cfg.tiLeToiThieu, minInside: cfg.tyLeTrongLoDacBiet, cap: cfg.dacBietVuotMatDo ? 10 : (lim ?? 1) - 0.005, roadIdx, radius: cfg.banKinhTimDuong, obstacles });
    if (!fit) return null;
    const it = fit.item, s = fit.s;
    fps.add(rectInfo(it.ring));
    obstacles.push(rectInfo(it.ring));
    const parts = u.parts?.length ? u.parts : [a];
    for (const p of parts) push(p, it.x, it.y, it.xoay, s, quyTac, loOfFootprint(footprintAt(it.x, it.y, it.xoay, p.bbox, s)));
    summary.mau[a.ten] = (summary.mau[a.ten] || 0) + 1;
    summary.tam += parts.reduce((t, p) => t + (p.tris || 0), 0);
    summary.dacBiet.push({ ma: lot.ma, mau: a.ten, tiLe: s });
    return { s };
  };

  // 1) lô đặc biệt theo mã: mẫu thật của chủ dự án, thu nhỏ đều (tiLe) cho vừa lô nếu cần — chỗ DUY NHẤT được đổi tỉ lệ
  const specialDone = new Set();
  for (const [ma, mauTen] of Object.entries(cfg.loDacBiet || {})) {
    const lot = lots.find(l => l.ma === ma);
    if (!lot) continue;
    if (!mauTen) { if (lotClass(ma) !== 'CC') summary.chuaCoMau.push(ma); continue; } // CC-* không mẫu → khối theo hình lô
    const a = assetBy(mauTen);
    if (!okBbox(a)) { summary.boQua.push({ ma, lyDo: `không có mẫu "${mauTen}" trong thư viện` }); continue; }
    if (placeModel(lot, a, `lo-dac-biet:${ma}`)) specialDone.add(ma);
    else summary.boQua.push({ ma, lyDo: `${mauTen} không vừa lô kể cả thu nhỏ còn ${Math.round(cfg.tiLeToiThieu * 100)} %${lotClass(ma) === 'CC' ? ' → khối theo hình lô' : ''}` });
  }

  // 2) sân bóng: lô CXCC (ưu tiên lô chứa sân khảo sát), rồi lô lớn nhất vừa
  {
    const a = assetBy(cfg.sanBong?.mau);
    if (okBbox(a)) {
      const cands = lots.filter(l => l.chiTieu?.phanLop === cfg.sanBong.phanLop && !(l.ma in (cfg.loDacBiet || {})));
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
      for (const lot of order) if (placeModel(lot, a, `san-bong:${lot.ma}`)) { done = true; break; }
      if (!done) summary.boQua.push({ ma: '(sân bóng)', lyDo: 'không lô cây xanh công cộng nào vừa sân' });
    }
  }

  // 3) khối theo hình lô: mọi lô CN-* và CC-* (trừ lô đặc biệt đã có mẫu thật)
  const cnRe = new RegExp(cfg.maCongNghiep);
  const K = { ...MASSING_DEFAULTS, ...(cfg.khoi || {}) };
  const industrial = lots.filter(l => (l.chiTieu?.phanLop === cfg.phanLopCongNghiep || cnRe.test(String(l.ma ?? ''))) && !specialDone.has(l.ma));
  const service = lots.filter(l => lotClass(l.ma) === 'CC' && !specialDone.has(l.ma) && !industrial.includes(l));
  for (const lot of [...industrial, ...service]) {
    const ll = llById.get(lot.id);
    if (!ll?.rings.length) { summary.boQua.push({ ma: lot.ma, lyDo: 'lô rỗng' }); continue; }
    let part = ll.rings[0], pa = -1;
    for (const p of ll.rings) { const ar = Math.abs(ringArea(p[0])); if (ar > pa) { pa = ar; part = p; } }
    const cls = lotClass(lot.ma) ?? 'M';
    const { coverage, height } = massingParams(lot.id, cls, K);
    const lim = limitOf(lot);
    const target = Math.min(coverage, lim != null ? lim - 0.005 : coverage);
    // công trình đặt tay giao lô: trừ khỏi lô (nới thêm khoảng lùi) trước khi co
    const obs = [];
    const e = K.luiToiThieu, b = ll.bbox;
    for (const hr of handRings) {
      const xs = hr.map(p => p[0]), ys = hr.map(p => p[1]);
      if (Math.max(...xs) < b[0] - e || Math.min(...xs) > b[2] + e || Math.max(...ys) < b[1] - e || Math.min(...ys) > b[3] + e) continue;
      const R = rectInfo(hr);
      const big = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [R.c[0] + u * (R.h1 + e) * R.e1[0] + v * (R.h2 + e) * R.e2[0], R.c[1] + u * (R.h1 + e) * R.e1[1] + v * (R.h2 + e) * R.e2[1]]);
      obs.push([[...big, big[0]]]);
    }
    const r = insetToCoverage(part, target, { minSetback: K.luiToiThieu, tol: K.saiSoRutGon, maxVerts: K.toiDaDinh, obstacles: obs });
    if (!r.ring) { summary.boQua.push({ ma: lot.ma, lyDo: r.lyDo + (obs.length ? ' (lô có công trình đặt tay)' : '') }); continue; }
    if (obs.length && r.coverage < (K.matDoToiThieuTay ?? 0.15)) {
      summary.boQua.push({ ma: lot.ma, lyDo: `công trình đặt tay chiếm gần hết lô (khối còn lại chỉ ${(r.coverage * 100).toFixed(0)} %) — để trống` });
      continue;
    }
    const ring = r.ring.map(([x, y]) => [r2(x), r2(y)]);
    const origin = centroid(ring).map(r2);
    blocks.push({ lotId: lot.id, ma: lot.ma, cls, ring, origin, height, coverage: r.coverage, target, setback: r.setback, method: r.method, hand: obs.length > 0 });
    blockIdx.add(ring);
    summary.khoi++;
  }

  // 4) đèn đường (mặc định tắt: bản tham chiếu không có đèn; bật bằng --den)
  const builtSet = new Set(canh.duAn?.loXayDung || []);
  const builtIdx = lotIndex(localLots.filter((l, i) => builtSet.has(lots[i].chiTieu?.phanLop)));
  const lamps = [];
  const lampA = assetBy(cfg.den?.mau);
  if (den && lampA) {
    roads.forEach((r, ri) => {
      for (const s of sampleAlong(r.pts, cfg.den.buoc, r.width / 2 + cfg.den.cachMep, { alternate: true })) {
        if (builtIdx.at(s.x, s.y) || water.has(s.x, s.y) || fps.hit(s.x, s.y, 1) || blockIdx.hit(s.x, s.y, 1)) continue;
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

  // 5) cây: lô cây xanh (hàng viền + lưới so le), dọc đường, dọc ranh khu; tuỳ chọn hàng viền trong lô CN
  const treeA = assetBy(cfg.cay?.mau);
  if (cay && treeA) {
    const C = cfg.cay, trees = [];
    const sp = spacing(C.cachToiThieu ?? 5);
    for (const l of lamps) sp.add(l.x, l.y);
    const avoidRe = new RegExp(C.duong.tranhMaLo);
    const avoidIdx = lotIndex(localLots.filter((l, i) => avoidRe.test(String(lots[i].ma ?? ''))));
    const waterLots = lotIndex(localLots.filter((l, i) => /^DAT_KHAC_(Honuoc|Songsuoi)/.test(lots[i].chiTieu?.phanLop || '')));
    const ok = (x, y) => !water.has(x, y) && !waterLots.at(x, y) && !fps.hit(x, y, 3) && !blockIdx.hit(x, y, 3) && !roadIdx.onCarriageway(x, y, 1) && sp.free(x, y);
    const add = (x, y, rnd, rule, perLot) => {
      if (perLot && perLot.n >= perLot.max) return;
      if (!ok(x, y)) return;
      sp.add(x, y);
      trees.push({ x, y, xoay: Math.round(rnd() * 360 * 1000) / 1000 % 360, tiLe: Math.round((C.tiLe[0] + rnd() * (C.tiLe[1] - C.tiLe[0])) * 1000) / 1000, rule });
      if (perLot) perLot.n++;
    };
    const ringRow = (ring, step, inset, rnd, rule, inside, perLot) => {
      const r = ringArea(ring) < 0 ? ring.slice().reverse() : ring;
      for (const s of sampleAlong([...r, r[0]], step, inset)) {
        if (s.side !== 1) continue; // CCW: bên trái = phía trong
        if (inside && !inside(s.x, s.y)) continue;
        add(s.x, s.y, rnd, rule, perLot);
      }
    };
    // (a) lô cây xanh: hàng viền + lưới thưa bên trong
    const green = new Set(C.loXanh.phanLop);
    lots.forEach((lot, i) => {
      if (!green.has(lot.chiTieu?.phanLop)) return;
      const ll = localLots[i], rnd = rng(hashSeed(lot.id));
      const per = { n: 0, max: Math.min(C.toiDaMoiLo, Math.max(0, Math.floor((C.loXanh.tyLe * lotArea(ll)) / (Math.PI * 9)))) };
      const inLot = (x, y) => ll.rings.some(part => pointInPolygon(x, y, part));
      if (C.loXanh.vien?.buoc) for (const part of ll.rings) ringRow(part[0], C.loXanh.vien.buoc, C.loXanh.vien.lui, rnd, 'cay-lo-xanh', inLot, per);
      const step = C.loXanh.buoc, j = C.loXanh.rung;
      const [x0, y0, x1, y1] = ll.bbox;
      for (let y = y0 + step / 2, row = 0; y < y1; y += step, row++) {
        for (let x = x0 + step / 2 + (row % 2 ? step / 2 : 0); x < x1; x += step) {
          if (per.n >= per.max) break;
          const px = x + (rnd() * 2 - 1) * j, py = y + (rnd() * 2 - 1) * j;
          if (!inLot(px, py)) continue;
          add(px, py, rnd, 'cay-lo-xanh', per);
        }
      }
    });
    // (b) dọc đường: lệch theo bề rộng MẶT ĐƯỜNG TRANG VẼ (lộ giới đầy đủ, như src/saban/scene.js); trong ranh chỉ trồng trên
    // lô cây xanh (phần còn lại trong ranh là mặt nhựa); ngoài ranh không trồng (bản tham chiếu để đất trống)
    const ranhPolys = featuresOf(canh.nen?.ranh).flatMap(f => {
      const gm = f.geometry;
      return gm?.type === 'Polygon' ? [gm.coordinates] : gm?.type === 'MultiPolygon' ? gm.coordinates : [];
    }).map(p => p.map(r => cleanRing(r.map(c => proj.toXY(c[0], c[1])))).filter(r => r.length >= 3));
    const inRanh = (x, y) => ranhPolys.some(p => pointInPolygon(x, y, p));
    const greenIdx = lotIndex(localLots.filter((l, i) => green.has(lots[i].chiTieu?.phanLop)));
    const drawn = roadLines(canh.nen, proj, { rongMacDinh: 12, heSoLoGioi: 1, rongMin: 6, rongMax: 120 });
    drawn.forEach((r, ri) => {
      const rnd = rng(hashSeed('duong-' + ri));
      for (const s of sampleAlong(r.pts, C.duong.buoc, r.width / 2 + C.duong.cachMep)) {
        if (avoidIdx.at(s.x, s.y)) continue;
        if (!inRanh(s.x, s.y) || !greenIdx.at(s.x, s.y)) continue; // ngoài ranh: đất trống như bản tham chiếu
        if (drawn.some(q => q !== r && q.pts.some((p, k) => k > 0 && distToSegment(s.x, s.y, q.pts[k - 1][0], q.pts[k - 1][1], p[0], p[1]) < q.width / 2 + 1))) continue;
        add(s.x, s.y, rnd, 'cay-duong');
      }
    });
    // (c) dọc ranh khu, phía trong, ngoài lô xây dựng
    if (C.ranh?.buoc) {
      const rnd = rng(hashSeed('ranh'));
      for (const g of featuresOf(canh.nen?.ranh)) {
        const gm = g.geometry, polys = gm?.type === 'Polygon' ? [gm.coordinates] : gm?.type === 'MultiPolygon' ? gm.coordinates : [];
        for (const poly of polys) {
          const ring = cleanRing(poly[0].map(c => proj.toXY(c[0], c[1])));
          if (ring.length >= 3) ringRow(ring, C.ranh.buoc, C.ranh.lui, rnd, 'cay-ranh', (x, y) => !builtIdx.at(x, y));
        }
      }
    }
    // (d) hàng cây viền trong lô CN (mặc định tắt — bản tham chiếu để lô xưởng trống)
    if (C.vienLo?.buoc) for (const lot of industrial) {
      const ll = llById.get(lot.id), rnd = rng(hashSeed('vien-' + lot.id)), per = { n: 0, max: C.toiDaMoiLo };
      for (const part of ll.rings) ringRow(part[0], C.vienLo.buoc, C.vienLo.lui, rnd, 'cay-vien-lo', (x, y) => pointInPolygon(x, y, part) && !blockIdx.hit(x, y, C.vienLo.tranhNha), per);
    }
    const kept = thin(trees, C.toiDa);
    summary.cay.tia = trees.length - kept.length;
    const key = { 'cay-duong': 'duong', 'cay-lo-xanh': 'loXanh', 'cay-vien-lo': 'vienLo', 'cay-ranh': 'ranh' };
    for (const t of kept) {
      const id = lotAt(t.x, t.y, localLots);
      push(treeA, t.x, t.y, t.xoay, t.tiLe, t.rule, id ? [id] : []);
      summary.cay[key[t.rule]]++;
    }
  }

  summary.congTrinh = Object.values(summary.mau).reduce((s, n) => s + n, 0) + summary.khoi;
  return { items, blocks, summary, proj, localLots, industrial, service };
}

/** Khối → việc 'them' (sau khi tải GLB khối lên thư viện). thuocTinh.day = đáy quanh gốc, mét Đông/Bắc "dx,dy;…". */
export function blockItem(b, asset, proj) {
  const [lon, lat] = proj.toLL(b.origin[0], b.origin[1]);
  const day = b.ring.map(([x, y]) => `${r2(x - b.origin[0])},${r2(y - b.origin[1])}`).join(';');
  return {
    op: 'them', moHinh: asset.id, ten: asset.ten, lon, lat, z: 0, xoay: 0, tiLe: 1, lo: [b.lotId],
    thuocTinh: { nguon: NGUON, quyTac: `khoi:${b.cls}`, lo: b.ma, cao_m: b.height, mat_do_pct: Math.round(b.coverage * 1000) / 10, day },
  };
}
export const blockName = ma => `Khối xưởng ${ma} (demo)`;
