// Đặt một GLB vào lô (hàm thuần, không THREE). Toạ độ mặt bằng mét: x Đông, y Bắc.
// footprint { w, d }: kích thước GLB theo trục x và z của chính nó (sau khi bỏ nền), tâm tại gốc.
// yaw (rad) là góc xoay ngược chiều kim đồng hồ trong mặt bằng, dùng thẳng cho rotation.y của three.
import { frame } from './models/kit.js';
import { pointInRing } from '../geo.js';

const MIN_SCALE = 0.5, STEP = 0.02, GRID = 20;

/** Bốn góc footprint khi đặt tâm (x, y), xoay yaw, co đều s. */
export function footprintCorners(fp, x, y, yaw, s) {
  const c = Math.cos(yaw), n = Math.sin(yaw), hw = fp.w * s / 2, hd = fp.d * s / 2;
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([a, b]) => [x + a * c - b * n, y + a * n + b * c]);
}

/** Bốn góc và ba điểm chia mỗi cạnh: bắt được trường hợp bốn góc nằm trong lô nhưng cạnh cắt qua chỗ lõm. */
function perimeter(fp, x, y, yaw, s) {
  const q = footprintCorners(fp, x, y, yaw, s), out = [];
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    for (const t of [0, 0.25, 0.5, 0.75]) out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}
const fitsAt = (fp, x, y, yaw, s, ring) => perimeter(fp, x, y, yaw, s).every(([px, py]) => pointInRing(px, py, ring));

/** Hệ số co lớn nhất (1 xuống MIN_SCALE, bước STEP) để footprint nằm trọn lô; 0 nếu không có. */
function maxScale(fp, x, y, yaw, ring) {
  for (let s = 1; s >= MIN_SCALE - 1e-9; s = +(s - STEP).toFixed(4)) if (fitsAt(fp, x, y, yaw, s, ring)) return s;
  return 0;
}

const sameYaw = (a, b) => { const d = Math.abs(a - b) % Math.PI; return Math.min(d, Math.PI - d) < 1e-3; };

/**
 * ring: vòng lô (mét cục bộ). opts: { at?: [x, y] mét, yaw?: độ }.
 * Trả { x, y, yaw, scale, fits }. Không bao giờ phóng to; không thấp hơn 0,5.
 * Có opts.at: đặt đúng chỗ đó, không co (người lập đã đặt chủ ý), fits chỉ để cảnh báo.
 * Không có at: thử hướng (trục dài lô, vuông góc, cạnh dài nhất, vuông góc) × lưới vị trí trong khung bao lô,
 * chọn hệ số co lớn nhất; hoà thì ưu tiên hướng đứng trước (trục dài GLB dọc trục dài lô), rồi vị trí gần tâm.
 */
export function fitGlb(fp, ring, opts = {}) {
  const f = frame(ring);
  const long = f ? Math.atan2(f.u[1], f.u[0]) : 0;
  const preferred = fp.w >= fp.d ? long : long + Math.PI / 2;
  const centre = f ? f.c : ring.reduce((a, p) => [a[0] + p[0] / ring.length, a[1] + p[1] / ring.length], [0, 0]);

  if (opts.at) {
    const yaw = opts.yaw != null ? opts.yaw * Math.PI / 180 : preferred;
    return { x: opts.at[0], y: opts.at[1], yaw, scale: 1, fits: fitsAt(fp, opts.at[0], opts.at[1], yaw, 1, ring) };
  }

  let edge = 0, el = 0;
  ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L > el) { el = L; edge = Math.atan2(q[1] - p[1], q[0] - p[0]); } });
  const yaws = opts.yaw != null ? [opts.yaw * Math.PI / 180]
    : [preferred, preferred + Math.PI / 2, edge, edge + Math.PI / 2].filter((a, i, all) => all.findIndex(b => sameYaw(a, b)) === i);

  const centres = [centre];
  if (f) for (let i = 0; i <= GRID; i++) for (let j = 0; j <= GRID; j++) {
    const p = f.at((i / GRID - 0.5) * f.lu, (j / GRID - 0.5) * f.lv);
    if (pointInRing(p[0], p[1], ring)) centres.push(p);
  }
  centres.sort((a, b) => Math.hypot(a[0] - centre[0], a[1] - centre[1]) - Math.hypot(b[0] - centre[0], b[1] - centre[1]));

  let best = null;
  for (const yaw of yaws) for (const [x, y] of centres) {
    const scale = maxScale(fp, x, y, yaw, ring);
    if (scale > (best?.scale ?? 0) + 1e-9) best = { x, y, yaw, scale, fits: true };
    if (best?.scale === 1) return best;
  }
  return best || { x: centre[0], y: centre[1], yaw: yaws[0], scale: MIN_SCALE, fits: false };
}
