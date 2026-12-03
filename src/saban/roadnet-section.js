// Mặt cắt ngang tim đường → lòng đường / dải phân cách / vỉa hè; dải hiện trạng (hào, bờ cỏ) — module THUẦN
// (không THREE/DOM/fs), toạ độ mét cục bộ (x Đông, y Bắc). Độ lệch `lech` dương = bên trái theo chiều vẽ `edge.pts`.
//
// Ý tưởng (spec §6.2): lấy mẫu mặt cắt mỗi 20 m dọc cạnh, cắt với mép lòng đường `nen.longDuong` → các độ lệch mép.
// Ứng viên lòng đường = khoảng giữa hai mép liên tiếp, hoặc (khi tim nằm trong lô/nước/dải hiện trạng — đường hai bên
// kênh) khoảng từ ranh vật cản đó tới mép đầu tiên phía ngoài. Ứng viên rộng ∉ [3, 40] m hoặc nằm trên lô/nước/dải thì
// loại; ngoài mép ngoài cùng không bao giờ là lòng đường (vỉa hè). Khoảng mép chứa tim được xếp trước (dải phân cách
// của đường đôi hay lòng của đường một lòng — `isMedian`), rồi đi ra mỗi bên: một mép chỉ thuộc một lòng, nên khoảng
// ngay sau một lòng (chung mép) là vỉa hè / khe giữa hai đường, không bao giờ là lòng.
// Ứng viên gom giữa các mẫu theo tâm (±1,5 m); nhóm có mặt ở ≥ 60% mẫu thành một lòng đường (trung vị).
import { unionAll, safeOp, polyOf, dropSlivers } from './flat.js';
import { pointInPolygon } from '../geo.js';

/** @typedef {{ id:string, tim:number, a:string, b:string, pts:number[][], logioi:number|null }} Edge */
/** @typedef {{ edge:string, lech:number, rong:number, mep:boolean }} Lane */
/** @typedef {{ kind:'nuoc'|'co', tim:number, lech:[number,number] }} Dai */

const STEP = 20;          // bước lấy mẫu mặt cắt (m)
const END_SKIP = 15;      // bỏ mẫu gần nút (m)
const MIN_W = 3, MAX_W = 40;
const GROUP_TOL = 1.5;    // gom ứng viên theo tâm (m)
const MIN_SHARE = 0.6;    // tỉ lệ mẫu tối thiểu của một nhóm
const CURB_EPS = 0.2;     // hai mép cách nhau ít hơn thế coi là một (mép vẽ trùng)
const TOUCH = 0.05;       // hai khoảng chung mép / chồng nhau
const FLANK_MAX = 16;     // lòng xe hai bên dải phân cách rộng tối đa (trục chính quy hoạch 14,7 m)
const INNER_CURB = 3;     // mép nằm trong vật cản (lô lấn mép) tối đa chừng này vẫn là mép lòng đường
const FLANK_RATIO = 2;   // hai lòng của đường đôi lệch bề rộng tối đa 2 lần (7 | 10,5 vẫn nhận)
const MIN_SEG = 0.05;    // đoạn tim ngắn hơn (m) không có hướng riêng trong offsetLine

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mm = v => Math.round(v * 1000) / 1000;
const median = a => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };

// ---------------------------------------------------------------- chỉ mục điểm-trong-đa-giác
/**
 * Chỉ mục lưới bbox cho kiểm "điểm nằm trong đa giác nào đó".
 * @param {number[][][][]} polys mảng đa giác, mỗi đa giác = [vòng ngoài, ...lỗ] (vòng mở hoặc khép)
 * @returns {{ hit(x:number, y:number): boolean, polys: number[][][][] }}
 */
export function makeIndex(polys = [], cell = 100) {
  const items = [], grid = new Map();
  for (const rings of polys) {
    if (!rings || !rings[0] || rings[0].length < 3) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of rings[0]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const it = { rings, bb: [x0, y0, x1, y1] };
    items.push(it);
    for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) for (let j = Math.floor(y0 / cell); j <= Math.floor(y1 / cell); j++) {
      const k = i + ',' + j;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(it);
    }
  }
  return {
    polys,
    hit(x, y) {
      const list = grid.get(Math.floor(x / cell) + ',' + Math.floor(y / cell));
      if (!list) return false;
      for (const { rings, bb } of list) {
        if (x < bb[0] || x > bb[2] || y < bb[1] || y > bb[3]) continue;
        if (pointInPolygon(x, y, rings)) return true;
      }
      return false;
    },
  };
}

// ---------------------------------------------------------------- đường song song
/**
 * Polyline song song lệch `lech` m (dương = trái), cùng số điểm với `pts`; góc nối kiểu miter, hệ số kẹp ≤ 2 (như `ribbon`).
 * @returns {number[][]}
 */
export function offsetLine(pts, lech) {
  const n = pts.length;
  if (!lech) return pts.map(p => [p[0], p[1]]);
  // hướng đoạn i→i+1 (đoạn ngắn hơn MIN_SEG lấy hướng đoạn kề): đỉnh số hoá trùng lệch 0,1 mm (tim 13 thật) có hướng tuỳ
  // ý — dùng nó làm miter đẩy đường lệch đi 20 m, lòng đường cắt chéo qua kênh suốt 200 m
  const dir = [];
  for (let i = 0; i + 1 < n; i++) {
    const L = dist(pts[i], pts[i + 1]);
    dir.push(L > MIN_SEG ? [(pts[i + 1][0] - pts[i][0]) / L, (pts[i + 1][1] - pts[i][1]) / L] : null);
  }
  for (let i = 1; i < dir.length; i++) if (!dir[i]) dir[i] = dir[i - 1];
  for (let i = dir.length - 2; i >= 0; i--) if (!dir[i]) dir[i] = dir[i + 1];
  if (!dir.length || !dir[0]) return pts.map(p => [p[0], p[1]]);
  const out = [];
  for (let i = 0; i < n; i++) {
    const d1 = dir[Math.max(0, i - 1)], d2 = dir[Math.min(dir.length - 1, i)];
    const n1 = [-d1[1], d1[0]], n2 = [-d2[1], d2[0]];
    let mx = n1[0] + n2[0], my = n1[1] + n2[1];
    const ml = Math.hypot(mx, my);
    if (ml < 1e-9) { mx = n2[0]; my = n2[1]; } else { mx /= ml; my /= ml; }
    const dot = mx * n1[0] + my * n1[1];
    const k = Math.min(2, 1 / Math.max(dot, 1e-9));
    out.push([pts[i][0] + mx * lech * k, pts[i][1] + my * lech * k]);
  }
  return out;
}

/** Dải giữa hai độ lệch lo < hi dọc pts → mảng Polygon (một tứ giác mỗi đoạn, nối miter nên các mảnh khít nhau). */
function bandPieces(pts, lo, hi) {
  const A = offsetLine(pts, lo), B = offsetLine(pts, hi), out = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const q = [A[i], A[i + 1], B[i + 1], B[i]].map(([x, y]) => [mm(x), mm(y)]);
    let s = 0;
    for (let j = 0; j < 4; j++) s += q[j][0] * q[(j + 1) % 4][1] - q[(j + 1) % 4][0] * q[j][1];
    if (Math.abs(s) < 1e-4) continue;
    out.push(polyOf([q]));
  }
  return out;
}

/** Bọc phép polygon-clipping: lỗi số học → trả giá trị dự phòng, không ném. */
function guard(fn, fallback) {
  try { return fn(); } catch { return fallback; }
}

// ---------------------------------------------------------------- chỉ mục đoạn mép
const curbCache = new WeakMap();
function curbIndexOf(curbs, cell = 40) {
  if (curbCache.has(curbs)) return curbCache.get(curbs);
  const segs = [], grid = new Map();
  for (const line of curbs) {
    if (!line) continue;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      if (dist(a, b) < 1e-9) continue;
      const id = segs.length;
      segs.push([a, b]);
      for (let gx = Math.floor(Math.min(a[0], b[0]) / cell); gx <= Math.floor(Math.max(a[0], b[0]) / cell); gx++)
        for (let gy = Math.floor(Math.min(a[1], b[1]) / cell); gy <= Math.floor(Math.max(a[1], b[1]) / cell); gy++) {
          const k = gx + ',' + gy;
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push(id);
        }
    }
  }
  let stamp = 0;
  const seen = new Int32Array(segs.length);
  const idx = {
    n: segs.length,
    /** Độ lệch (dọc A→B, gốc ở trung điểm) của mọi giao điểm đoạn AB với mép. */
    cross(A, B, R) {
      stamp++;
      const out = [];
      const r = [B[0] - A[0], B[1] - A[1]];
      for (let gx = Math.floor(Math.min(A[0], B[0]) / cell); gx <= Math.floor(Math.max(A[0], B[0]) / cell); gx++)
        for (let gy = Math.floor(Math.min(A[1], B[1]) / cell); gy <= Math.floor(Math.max(A[1], B[1]) / cell); gy++) {
          const list = grid.get(gx + ',' + gy);
          if (!list) continue;
          for (const id of list) {
            if (seen[id] === stamp) continue;
            seen[id] = stamp;
            const [c, d] = segs[id], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
            if (Math.abs(den) < 1e-12) continue;
            const t = ((c[0] - A[0]) * s[1] - (c[1] - A[1]) * s[0]) / den, u = ((c[0] - A[0]) * r[1] - (c[1] - A[1]) * r[0]) / den;
            if (t >= 0 && t <= 1 && u >= 0 && u <= 1) out.push(t * 2 * R - R);
          }
        }
      return out;
    },
  };
  curbCache.set(curbs, idx);
  return idx;
}

// ---------------------------------------------------------------- đo lòng đường
/** Điểm mẫu dọc cạnh: { P, n (pháp tuyến trái) }; bỏ END_SKIP m mỗi đầu, cạnh ngắn → một mẫu giữa. */
function samplesOf(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i], pts[i - 1]));
  const L = cum[cum.length - 1], ss = [];
  if (L <= 2 * END_SKIP) ss.push(L / 2);
  else for (let s = END_SKIP; s <= L - END_SKIP + 1e-9; s += STEP) ss.push(s);
  const out = [];
  let i = 1;
  for (const s of ss) {
    while (i < pts.length - 1 && cum[i] < s) i++;
    const a = pts[i - 1], b = pts[i], l = cum[i] - cum[i - 1];
    if (l < 1e-9) continue;
    const t = (s - cum[i - 1]) / l;
    const d = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    out.push({ P: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], n: [-d[1], d[0]] });
  }
  return out;
}

/**
 * Khoảng mép chứa tim có phải dải phân cách giữa hai lòng (đường đôi) không: hai khoảng sát hai bên đều hợp lệ, cỡ
 * lòng xe (≤ FLANK_MAX), không quá lệch nhau (≤ FLANK_RATIO lần), rộng hơn khoảng giữa, và nằm trong lộ giới nếu biết.
 * Một lòng 7 m có mép đường bên cạnh ở ±25 → hai khoảng 21,5 m không cỡ lòng xe → khoảng giữa là lòng đường.
 */
function isMedian(C, Lf, Rt, lg) {
  if (!Lf || !Rt) return false;
  const wl = Lf[1] - Lf[0], wr = Rt[1] - Rt[0], wc = C[1] - C[0];
  if (wl > FLANK_MAX || wr > FLANK_MAX) return false;
  if (Math.max(wl, wr) > FLANK_RATIO * Math.min(wl, wr)) return false;
  if (wc >= Math.min(wl, wr)) return false;
  if (lg && Math.max(-Lf[0], Rt[1]) > lg / 2 + 2) return false;
  return true;
}

/**
 * Đo các lòng đường thật của một cạnh tim từ mép `longDuong`.
 * @param {Edge} edge
 * @param {{ curbs?: number[][][], lotIndex?: {hit:Function}, waterIndex?: {hit:Function}, dai?: Dai[] }} ctx
 * @returns {Lane[]} thường ≥ 1 phần tử (không đo được → một lòng giữa tim rộng 0,6 × logioi hoặc 10 m, `mep: false`,
 *   `support: 0`). CÓ THỂ RỖNG: không đo được mà tim nằm trong một `dai` loại `nuoc` (hào không có lòng đường) —
 *   bước ghép (Task 6) phải chịu được cạnh 0 lòng. `support` = số mẫu mặt cắt ủng hộ lòng đó (trường phụ).
 */
export function measureLanes(edge, ctx = {}) {
  const lg = Number.isFinite(edge.logioi) && edge.logioi > 0 ? edge.logioi : null;
  const daiAll = (ctx.dai || []).filter(d => d && Number(d.tim) === edge.tim && Array.isArray(d.lech) && d.lech.length === 2
    && Number.isFinite(d.lech[0]) && Number.isFinite(d.lech[1]));
  const dai = daiAll.map(d => [Math.min(d.lech[0], d.lech[1]), Math.max(d.lech[0], d.lech[1])]);
  // lòng mặc định giữa tim — trừ khi tim nằm trong hào (dai nước) thì không có lòng nào
  const inMoat = daiAll.some(d => (d.kind ?? d.loai) === 'nuoc' && Math.min(...d.lech) <= 0 && Math.max(...d.lech) >= 0);
  const def = inMoat ? [] : [{ edge: edge.id, lech: 0, rong: lg ? mm(0.6 * lg) : 10, mep: false, support: 0 }];
  const pts = (edge.pts || []).filter(p => p && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (pts.length < 2 || !Array.isArray(ctx.curbs) || !ctx.curbs.length) return def;
  const curbIdx = curbIndexOf(ctx.curbs);
  if (!curbIdx.n) return def;
  const R = lg ? lg / 2 + 15 : 45;
  const lot = ctx.lotIndex, water = ctx.waterIndex;

  const samples = samplesOf(pts);
  if (!samples.length) return def;
  const all = []; // { s (chỉ số mẫu), lo, hi }
  samples.forEach(({ P, n }, si) => {
    const blocked = d => {
      for (const [a, b] of dai) if (d >= a && d <= b) return true;
      const x = P[0] + n[0] * d, y = P[1] + n[1] * d;
      return !!((lot && lot.hit(x, y)) || (water && water.hit(x, y)));
    };
    const raw = curbIdx.cross([P[0] - n[0] * R, P[1] - n[1] * R], [P[0] + n[0] * R, P[1] + n[1] * R], R).sort((a, b) => a - b);
    const o = [];
    for (const v of raw) if (!o.length || v - o[o.length - 1] > CURB_EPS) o.push(v);
    if (!o.length) return;
    const lanesHere = [];
    const valid = (lo, hi) => {
      const w = hi - lo;
      if (w < MIN_W || w > MAX_W) return false;
      if (blocked((lo + hi) / 2)) return false;
      // nằm phần lớn trên lô/nước/dải → không phải lòng đường (lô số hoá lệch mép vài mét vẫn nhận)
      const k = Math.max(4, Math.ceil(w)); let hit = 0;
      for (let j = 0; j < k; j++) if (blocked(lo + ((j + 0.5) / k) * w)) hit++;
      return hit / k <= 0.5;
    };
    // Đi từ trong ra mỗi bên theo dãy mép. Một mép thuộc tối đa một lòng: khoảng ngay sau một lòng (chung mép ngoài của
    // lòng đó) là vỉa hè / dải giữa hai đường, không bao giờ là lòng — mỗi lòng xe có cặp mép riêng.
    const sideCurbs = side => o.map(v => v * side).filter(v => v > 0).sort((x, y) => x - y); // độ lệch tuyệt đối
    const push = (side, a, b) => { if (side > 0) lanesHere.push({ lo: a, hi: b }); else lanesHere.push({ lo: -b, hi: -a }); };
    const walk = (side, from, prevLane) => {
      const cs = sideCurbs(side).filter(v => v > from + TOUCH);
      let a = from;
      for (const b of cs) {
        if (prevLane) prevLane = false;
        else if (valid(side > 0 ? a : -b, side > 0 ? b : -a)) { push(side, a, b); prevLane = true; }
        a = b;
      }
    };
    if (blocked(0)) {
      // tim nằm trong lô/nước/dải (kênh giữa, hào) → mỗi bên: từ ranh vật cản tới mép đầu tiên phía ngoài, rồi đi tiếp
      for (const side of [1, -1]) {
        let d = 0;
        while (d < R && blocked(side * d)) d += 0.5;
        if (d >= R) continue;
        let a = Math.max(0, d - 0.5), b = d; // a chặn, b trống → chia đôi
        for (let it = 0; it < 6; it++) { const m = (a + b) / 2; if (blocked(side * m)) a = m; else b = m; }
        const cs = sideCurbs(side);
        const c = cs.find(v => v > b + TOUCH);
        if (c == null) continue;
        // lô số hoá lấn qua mép vài mét: mép nằm trong vật cản ≤ INNER_CURB m → lòng bắt đầu từ mép đó, không từ ranh lô
        const p = cs.filter(v => v <= b + TOUCH && v >= b - INNER_CURB).pop();
        const vs = (x, y) => valid(side > 0 ? x : -y, side > 0 ? y : -x);
        const ranh = p != null && vs(p, c) ? p : b;
        const ok = vs(ranh, c);
        if (ok) push(side, ranh, c);
        walk(side, c, ok);
      }
    } else {
      // khoảng mép chứa tim: dải phân cách (đường đôi), lòng đường (đường một lòng) hay không rõ
      const ci = o.findIndex((v, k) => k + 1 < o.length && v < 0 && o[k + 1] > 0);
      if (ci < 0) { walk(1, 0, true); walk(-1, 0, true); } // mép chỉ ở một bên: khoảng tim…mép đầu không có cặp mép
      else {
        const C = [o[ci], o[ci + 1]];
        if (C[1] - C[0] > MAX_W) return; // tim giữa một khoảng trống rộng chưa rõ → khoảng hai bên là của đường khác
        const Lf = ci > 0 && valid(o[ci - 1], o[ci]) ? [o[ci - 1], o[ci]] : null;
        const Rt = ci + 2 < o.length && valid(o[ci + 1], o[ci + 2]) ? [o[ci + 1], o[ci + 2]] : null;
        if (isMedian(C, Lf, Rt, lg)) {
          lanesHere.push({ lo: Lf[0], hi: Lf[1] }, { lo: Rt[0], hi: Rt[1] });
          walk(1, Rt[1], true); walk(-1, -Lf[0], true);
        } else {
          const one = valid(C[0], C[1]);
          if (one) lanesHere.push({ lo: C[0], hi: C[1] });
          walk(1, C[1], one); walk(-1, -C[0], one);
        }
      }
    }
    for (const c of lanesHere) all.push({ s: si, lo: c.lo, hi: c.hi });
  });
  if (!all.length) return def;

  // gom theo tâm giữa các mẫu
  all.sort((x, y) => (x.lo + x.hi) - (y.lo + y.hi));
  const groups = [];
  for (const c of all) {
    const m = (c.lo + c.hi) / 2, g = groups[groups.length - 1];
    if (g && m - g.m0 <= 2 * GROUP_TOL) g.items.push(c);
    else groups.push({ m0: m, items: [c] });
  }
  const need = MIN_SHARE * samples.length;
  const lanes = [];
  for (const g of groups) {
    const support = new Set(g.items.map(c => c.s)).size;
    if (support < need - 1e-9) continue;
    lanes.push({ support, lech: median(g.items.map(c => (c.lo + c.hi) / 2)), rong: median(g.items.map(c => c.hi - c.lo)) });
  }
  // lòng đường từ các nhóm khác nhau chồng nhau → giữ nhóm có nhiều mẫu hơn
  lanes.sort((x, y) => y.support - x.support);
  const kept = [];
  for (const l of lanes) {
    const ov = kept.some(k => Math.min(k.lech + k.rong / 2, l.lech + l.rong / 2) - Math.max(k.lech - k.rong / 2, l.lech - l.rong / 2) > 1);
    if (!ov) kept.push(l);
  }
  if (!kept.length) return def;
  return kept.sort((x, y) => x.lech - y.lech).map(l => ({ edge: edge.id, lech: mm(l.lech), rong: mm(l.rong), mep: true, support: l.support }));
}

// ---------------------------------------------------------------- đổi mặt cắt dọc tim
const RUN_WIN = 100;   // cửa sổ đo (m)
const RUN_MIN = 300;   // đoạn mặt cắt khác phải dài ít nhất chừng này (m) mới tách tim

/** Đoạn con [s0, s1] của polyline (cum = độ dài cộng dồn). */
function subPts(pts, cum, s0, s1) {
  const at = s => {
    let i = 1;
    while (i < pts.length - 1 && cum[i] < s) i++;
    const l = cum[i] - cum[i - 1] || 1, t = Math.max(0, Math.min(1, (s - cum[i - 1]) / l));
    return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
  };
  const out = [at(s0)];
  for (let i = 1; i < pts.length - 1; i++) if (cum[i] > s0 + 1e-6 && cum[i] < s1 - 1e-6) out.push([pts[i][0], pts[i][1]]);
  out.push(at(s1));
  return out;
}

/**
 * Chỗ tim đổi mặt cắt (số lòng đường đo được từ mép): đo `measureLanes` trên từng cửa sổ ~RUN_WIN m; cửa sổ không đo được
 * (lòng mặc định) nhận theo cửa sổ bên cạnh; dãy cửa sổ cùng số lòng ngắn hơn RUN_MIN m nhập vào dãy trước (nhiễu gần nút).
 * Sông Khoai tim 12: 430 m đầu là đường đôi ±10 (dải giữa là lô cây xanh), 500 m sau là một lòng 12 m — đo một lần cả tim
 * thì không nhóm nào đủ 60 % mẫu, ra lòng mặc định 26,4 m giữa tim.
 * @param {Edge} edge @param {object} ctx như measureLanes
 * @returns {{ s0:number, s1:number, pts:number[][] }[]} các đoạn liên tiếp phủ cả tim (một phần tử = không đổi mặt cắt)
 */
export function sectionRuns(edge, ctx = {}) {
  const pts = (edge.pts || []).filter(p => p && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i], pts[i - 1]));
  const L = cum[cum.length - 1] || 0;
  const whole = [{ s0: 0, s1: L, pts }];
  if (pts.length < 2 || L < 2 * RUN_MIN) return whole;
  const n = Math.max(1, Math.round(L / RUN_WIN)), w = L / n;
  const cnt = [];
  for (let k = 0; k < n; k++) {
    const ls = measureLanes({ ...edge, pts: subPts(pts, cum, k * w, (k + 1) * w) }, ctx);
    cnt.push(ls.length && ls.every(l => l.mep) ? ls.length : null);
  }
  // cửa sổ không đo được → theo cửa sổ đo được gần nhất phía trước (hoặc phía sau ở đầu tim)
  const first = cnt.find(c => c != null);
  if (first == null) return whole;
  for (let k = 0, last = first; k < n; k++) { if (cnt[k] == null) cnt[k] = last; else last = cnt[k]; }
  // dãy liên tiếp cùng số lòng; dãy ngắn nhập vào dãy trước (dãy đầu ngắn nhập vào dãy sau)
  let runs = [];
  for (let k = 0; k < n; k++) {
    const r = runs[runs.length - 1];
    if (r && r.c === cnt[k]) r.k1 = k + 1; else runs.push({ c: cnt[k], k0: k, k1: k + 1 });
  }
  let changed = true;
  while (changed && runs.length > 1) {
    changed = false;
    const i = runs.findIndex(r => (r.k1 - r.k0) * w < RUN_MIN);
    if (i < 0) break;
    const j = i > 0 ? i - 1 : 1;
    const a = Math.min(i, j), b = Math.max(i, j);
    runs.splice(a, 2, { c: runs[j].c, k0: runs[a].k0, k1: runs[b].k1 });
    // hai dãy kề nhau cùng số lòng sau khi nhập → gộp
    runs = runs.reduce((o, r) => { const p = o[o.length - 1]; if (p && p.c === r.c) p.k1 = r.k1; else o.push({ ...r }); return o; }, []);
    changed = true;
  }
  if (runs.length < 2) return whole;
  return runs.map(r => ({ s0: r.k0 * w, s1: r.k1 * w, pts: subPts(pts, cum, r.k0 * w, r.k1 * w) }));
}

// ---------------------------------------------------------------- dải phân cách, vỉa hè
/** Đa giác (đã đóng) trong chỉ mục có bbox chạm khung [x0,y0,x1,y1]. */
function polysNear(index, bb) {
  if (!index || !Array.isArray(index.polys)) return [];
  const out = [];
  for (const rings of index.polys) {
    if (!rings || !rings[0] || rings[0].length < 3) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of rings[0]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < bb[0] || x0 > bb[2] || y1 < bb[1] || y0 > bb[3]) continue;
    out.push(polyOf(rings));
  }
  return out;
}

/**
 * Dải phân cách (giữa hai lòng đường liền kề của cùng cạnh) và vỉa hè (phần còn lại của hành lang lộ giới) — đều trừ
 * lô, nước, dải hiện trạng của tim; vỉa hè trừ thêm lòng đường và dải phân cách.
 * @param {Edge} edge @param {Lane[]} lanes
 * @returns {{ medians: number[][][][], sidewalks: number[][][][] }} MultiPolygon (polygon-clipping)
 */
export function corridorPieces(edge, lanes, ctx = {}) {
  const pts = edge.pts || [];
  if (pts.length < 2 || !lanes || !lanes.length) return { medians: [], sidewalks: [] };
  const L = lanes.slice().sort((a, b) => a.lech - b.lech);
  const reach = Math.max(...L.map(l => Math.abs(l.lech) + l.rong / 2));
  const H = Number.isFinite(edge.logioi) && edge.logioi > 0 ? Math.max(edge.logioi / 2, reach) : reach + 5;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const bb = [x0 - 2 * H - 5, y0 - 2 * H - 5, x1 + 2 * H + 5, y1 + 2 * H + 5];

  const blockPieces = [...polysNear(ctx.lotIndex, bb), ...polysNear(ctx.waterIndex, bb)];
  for (const d of ctx.dai || []) {
    if (!d || Number(d.tim) !== edge.tim || !Array.isArray(d.lech)) continue;
    blockPieces.push(...bandPieces(pts, Math.min(...d.lech), Math.max(...d.lech)));
  }
  const block = blockPieces.length ? guard(() => unionAll(blockPieces), []) : [];
  const minus = (mp, cut) => (mp.length && cut.length ? guard(() => safeOp('difference', mp, cut), mp) : mp);

  const lanePieces = [];
  for (const l of L) lanePieces.push(...bandPieces(pts, l.lech - l.rong / 2, l.lech + l.rong / 2));
  const laneMp = lanePieces.length ? guard(() => unionAll(lanePieces), []) : [];

  const medPieces = [];
  for (let i = 0; i + 1 < L.length; i++) {
    const lo = L[i].lech + L[i].rong / 2, hi = L[i + 1].lech - L[i + 1].rong / 2;
    if (hi - lo > TOUCH) medPieces.push(...bandPieces(pts, lo, hi));
  }
  let medians = medPieces.length ? guard(() => unionAll(medPieces), []) : [];
  medians = dropSlivers(minus(minus(medians, block), laneMp), 1);

  let sidewalks = guard(() => unionAll(bandPieces(pts, -H, H)), []);
  sidewalks = minus(sidewalks, block);
  sidewalks = minus(sidewalks, laneMp);
  sidewalks = minus(sidewalks, medians);
  sidewalks = dropSlivers(sidewalks, 1);
  return { medians, sidewalks };
}

// ---------------------------------------------------------------- dải hiện trạng
/**
 * Dải hiện trạng `hienTrang.dai` (hào nước / bờ cỏ song song tim) → đa giác dọc mọi cạnh của tim đó.
 * Mục sai (tim không có, loại lạ, lech hỏng) → bỏ qua và gọi `warn` một lần cho mục đó; không ném.
 * @returns {{ nuoc: number[][][][], co: number[][][][], dai: Dai[] }}
 */
export function daiPolys(edges, hienTrang, warn = () => {}) {
  const out = { nuoc: [], co: [], dai: [] };
  const list = hienTrang && Array.isArray(hienTrang.dai) ? hienTrang.dai : [];
  const pieces = { nuoc: [], co: [] };
  for (const d of list) {
    const kind = d && (d.loai ?? d.kind);
    if (!d || (kind !== 'nuoc' && kind !== 'co')) { warn(`hienTrang.dai: loại không hợp lệ (${kind}) — bỏ qua`); continue; }
    if (!Array.isArray(d.lech) || d.lech.length !== 2 || !d.lech.every(Number.isFinite) || d.lech[0] === d.lech[1]) {
      warn(`hienTrang.dai tim ${d.tim}: lech không hợp lệ — bỏ qua`); continue;
    }
    // tim sửa tay có thể là chuỗi ("0") → số; không ra số → bỏ
    const tim = Number(d.tim);
    if (d.tim == null || d.tim === '' || !Number.isFinite(tim)) { warn(`hienTrang.dai: tim không hợp lệ (${d.tim}) — bỏ qua`); continue; }
    const es = (edges || []).filter(e => e.tim === tim && e.pts && e.pts.length >= 2);
    if (!es.length) { warn(`hienTrang.dai: không có tim ${d.tim} — bỏ qua`); continue; }
    const lo = Math.min(d.lech[0], d.lech[1]), hi = Math.max(d.lech[0], d.lech[1]);
    for (const e of es) pieces[kind].push(...bandPieces(e.pts, lo, hi));
    out.dai.push({ kind, tim, lech: [lo, hi] });
  }
  for (const k of ['nuoc', 'co']) if (pieces[k].length) out[k] = guard(() => unionAll(pieces[k]), []);
  return out;
}
