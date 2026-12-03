// Hiện trạng đường theo OSM — module THUẦN (không THREE/DOM/fs), toạ độ mét cục bộ (x Đông, y Bắc).
//
// `markBuilt`: mỗi (cạnh, lòng đường) lấy mẫu mỗi 5 m dọc đường song song `offsetLine(edge.pts, lane.lech)`; mẫu "phủ"
// nếu có đoạn của way OSM (loại đường thật) cách ≤ rong/2 + 6 m và lệch hướng ≤ 20° (hướng vô hướng). Tỉ lệ phủ ≥ 0,5
// → 'da-xay', ngược lại 'chua-xay'. `hienTrang.duong` áp SAU, mục sau đè mục trước (spec §5.2, §6.5).
// `osmOutside`: way OSM nằm ngoài hành lang mọi tim (còn lại để vẽ đường ngoài khu).
import { offsetLine } from './roadnet-section.js';

/** @typedef {{ id:string, tim:number, a:string, b:string, pts:number[][], logioi:number|null }} Edge */
/** @typedef {{ edge:string, lech:number, rong:number, mep:boolean }} Lane */
/** @typedef {{ id:string|number, highway:string, oneway?:boolean|string, pts:number[][] }} OsmLine */

const STEP = 5;                 // bước lấy mẫu (m)
const SLACK = 6;                // dung sai cộng vào rong/2 (m)
const MAX_ANGLE = 20;           // lệch hướng tối đa (độ)
const COS_MAX = Math.cos(MAX_ANGLE * Math.PI / 180);
const MIN_SHARE = 0.5;          // tỉ lệ mẫu phủ tối thiểu
const CELL = 50;                // ô lưới (m)
const OUT_MARGIN = 5;           // lề hành lang osmOutside (m)
const OUT_SHARE = 0.5;          // way có < 50% chiều dài trong hành lang mới giữ
const TRANG_THAI = new Set(['da-xay', 'chua-xay', 'bo']);

const ROAD = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'service', 'construction']);
const OUTSIDE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'construction']);
const isLink = h => typeof h === 'string' && h.endsWith('_link');
const isRoad = h => ROAD.has(h) || isLink(h);
const isOutsideKind = h => OUTSIDE.has(h) || isLink(h);

// ---------------------------------------------------------------- hình học
/** Khoảng cách điểm → đoạn. */
function distPtSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  let t = l2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Lấy mẫu dọc polyline: ~mỗi STEP m một mẫu (điểm giữa mỗi khoảng), kèm hướng đơn vị của đoạn chứa mẫu.
 * Polyline ngắn hơn STEP → một mẫu ở giữa. Đoạn dài 0 bỏ qua.
 * @returns {{ x:number, y:number, dx:number, dy:number }[]}
 */
function samplesAlong(pts) {
  const segs = [];
  let total = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const L = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    if (L < 1e-9) continue;
    segs.push({ i, L, start: total });
    total += L;
  }
  if (!segs.length) return [];
  const n = Math.max(1, Math.ceil(total / STEP)), out = [];
  let k = 0;
  for (let s = 0; s < n; s++) {
    const t = (s + 0.5) * total / n;
    while (k + 1 < segs.length && t > segs[k].start + segs[k].L) k++;
    const g = segs[k], a = pts[g.i], b = pts[g.i + 1], u = Math.min(1, Math.max(0, (t - g.start) / g.L));
    out.push({ x: a[0] + (b[0] - a[0]) * u, y: a[1] + (b[1] - a[1]) * u, dx: (b[0] - a[0]) / g.L, dy: (b[1] - a[1]) / g.L });
  }
  return out;
}

/** Lưới đoạn OSM: mỗi đoạn vào mọi ô bbox của nó chạm. */
function segGrid(lines) {
  const grid = new Map();
  for (const w of lines) {
    const p = w.pts;
    if (!p) continue;
    for (let i = 0; i + 1 < p.length; i++) {
      const ax = p[i][0], ay = p[i][1], bx = p[i + 1][0], by = p[i + 1][1], L = Math.hypot(bx - ax, by - ay);
      if (L < 1e-9) continue;
      const seg = { ax, ay, bx, by, ux: (bx - ax) / L, uy: (by - ay) / L };
      const i0 = Math.floor(Math.min(ax, bx) / CELL), i1 = Math.floor(Math.max(ax, bx) / CELL);
      const j0 = Math.floor(Math.min(ay, by) / CELL), j1 = Math.floor(Math.max(ay, by) / CELL);
      for (let ci = i0; ci <= i1; ci++) for (let cj = j0; cj <= j1; cj++) {
        const key = ci + ',' + cj;
        const list = grid.get(key);
        if (list) list.push(seg); else grid.set(key, [seg]);
      }
    }
  }
  return grid;
}

/** Mẫu (x,y,hướng) có đoạn khớp trong bán kính r và lệch hướng ≤ 20° không. */
function covered(grid, s, r) {
  const i0 = Math.floor((s.x - r) / CELL), i1 = Math.floor((s.x + r) / CELL);
  const j0 = Math.floor((s.y - r) / CELL), j1 = Math.floor((s.y + r) / CELL);
  for (let ci = i0; ci <= i1; ci++) for (let cj = j0; cj <= j1; cj++) {
    const list = grid.get(ci + ',' + cj);
    if (!list) continue;
    for (const g of list) {
      if (Math.abs(g.ux * s.dx + g.uy * s.dy) < COS_MAX) continue;
      if (distPtSeg(s.x, s.y, g.ax, g.ay, g.bx, g.by) <= r) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------- markBuilt
/**
 * Trạng thái từng lòng đường của từng cạnh.
 * @param {Edge[]} edges
 * @param {Map<string, Lane[]>} lanesByEdge
 * @param {OsmLine[]|null|undefined} osmLines null/undefined (chưa tải OSM) → mọi lòng 'da-xay'
 * @param {{ duong?: { tim:number|string, lech?:[number,number], trangThai:string }[] }|null|undefined} hienTrang
 *   `tim` dạng chuỗi số ("0", sửa tay) được nhận như số; không ra số → bỏ mục, gọi `warn`
 * @param {(msg:string) => void} [warn]
 * @returns {Map<string, 'da-xay'|'chua-xay'|'bo'>} khoá `${edge.id}:${chỉ số lòng}`
 */
export function markBuilt(edges, lanesByEdge, osmLines, hienTrang, warn = () => {}) {
  const out = new Map();
  const grid = Array.isArray(osmLines) ? segGrid(osmLines.filter(w => w && isRoad(w.highway))) : null;
  for (const e of edges) {
    const lanes = lanesByEdge.get(e.id) || [];
    lanes.forEach((lane, li) => {
      if (!grid) { out.set(`${e.id}:${li}`, 'da-xay'); return; }
      const ss = samplesAlong(offsetLine(e.pts, lane.lech));
      const r = lane.rong / 2 + SLACK;
      let hit = 0;
      for (const s of ss) if (covered(grid, s, r)) hit++;
      out.set(`${e.id}:${li}`, ss.length && hit / ss.length >= MIN_SHARE ? 'da-xay' : 'chua-xay');
    });
  }
  // sửa tay: áp sau OSM, mục sau đè mục trước
  const list = hienTrang && Array.isArray(hienTrang.duong) ? hienTrang.duong : [];
  for (const d of list) {
    if (!d || !TRANG_THAI.has(d.trangThai)) continue;
    const tim = Number(d.tim);
    if (d.tim == null || d.tim === '' || !Number.isFinite(tim)) { warn(`hienTrang.duong: tim không hợp lệ (${d.tim}) — bỏ qua`); continue; }
    let lo = -Infinity, hi = Infinity;
    if (d.lech != null) {
      if (!Array.isArray(d.lech) || d.lech.length < 2 || !Number.isFinite(d.lech[0]) || !Number.isFinite(d.lech[1])) continue;
      lo = Math.min(d.lech[0], d.lech[1]); hi = Math.max(d.lech[0], d.lech[1]);
    }
    for (const e of edges) {
      if (e.tim !== tim) continue;
      (lanesByEdge.get(e.id) || []).forEach((lane, li) => {
        if (lane.lech >= lo - 1e-6 && lane.lech <= hi + 1e-6) out.set(`${e.id}:${li}`, d.trangThai);
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------- osmOutside
/** Nửa rộng hành lang của cạnh (m), đã cộng lề. */
function corridorHalf(e, lanes) {
  let h = 0;
  for (const l of lanes) h = Math.max(h, Math.abs(l.lech) + l.rong / 2);
  if (e.logioi) h = Math.max(h, e.logioi / 2);
  return (h > 0 ? h : 10) + OUT_MARGIN;
}

/**
 * Way OSM (loại đường chính) có < 50% chiều dài nằm trong hành lang của mọi tim. Trả đối tượng gốc, giữ thứ tự.
 * @returns {OsmLine[]}
 */
export function osmOutside(osmLines, edges, lanesByEdge) {
  if (!Array.isArray(osmLines)) return [];
  const cor = [];
  for (const e of edges) {
    if (!e.pts || e.pts.length < 2) continue;
    const h = corridorHalf(e, lanesByEdge.get(e.id) || []);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of e.pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    cor.push({ e, h, bb: [x0 - h, y0 - h, x1 + h, y1 + h] });
  }
  const inside = (x, y) => {
    for (const { e, h, bb } of cor) {
      if (x < bb[0] || x > bb[2] || y < bb[1] || y > bb[3]) continue;
      const p = e.pts;
      for (let i = 0; i + 1 < p.length; i++) if (distPtSeg(x, y, p[i][0], p[i][1], p[i + 1][0], p[i + 1][1]) <= h) return true;
    }
    return false;
  };
  const res = [];
  for (const w of osmLines) {
    if (!w || !isOutsideKind(w.highway) || !w.pts) continue;
    let total = 0, ins = 0;
    for (let i = 0; i + 1 < w.pts.length; i++) {
      const a = w.pts[i], b = w.pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-9) continue;
      const n = Math.max(1, Math.ceil(L / STEP));
      for (let s = 0; s < n; s++) {
        const u = (s + 0.5) / n;
        total += L / n;
        if (inside(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u)) ins += L / n;
      }
    }
    if (total > 0 && ins / total < OUT_SHARE) res.push(w);
  }
  return res;
}
