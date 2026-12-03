// Đo độ lệch đáy công trình khoanh tay (src/assets/songkhoai.json → congtrinh) so với ảnh vệ tinh Esri — phần THUẦN (không mạng,
// không giải mã ảnh). Dùng bởi scripts/saban/do-lech-khoanh.mjs; test: tests/do-lech.test.mjs.
//
// Quy ước như mau-mai-lib.mjs: toạ độ điểm ảnh TOÀN CẦU ở mức z (gốc tây-bắc thế giới, y tăng về Nam). getPixel(ix, iy) → [r,g,b] | null.
// Dịch chuyển báo theo MÉT: dx Đông, dy Bắc (dy dương = dời lên Bắc = y ảnh giảm).
import { lonLatToPixel, metersPerPixel, pixelsInside, medianRGB, toHex, luma } from './mau-mai-lib.mjs';
import { makeEllipsoidProjection } from '../../src/saban/proj.js';

/** Mẫu dọc các cạnh của vành điểm ảnh (bước stepPx), kèm pháp tuyến đơn vị của cạnh. → [{ x, y, nx, ny }]. */
export function edgeSamples(ringPx, stepPx = 1) {
  const out = [];
  const n = ringPx.length;
  const closed = n > 1 && ringPx[0][0] === ringPx[n - 1][0] && ringPx[0][1] === ringPx[n - 1][1];
  const m = closed ? n - 1 : n;
  for (let i = 0; i < m; i++) {
    const a = ringPx[i], b = ringPx[(i + 1) % m];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-9) continue;
    const tx = (b[0] - a[0]) / L, ty = (b[1] - a[1]) / L;
    const k = Math.max(1, Math.round(L / stepPx));
    for (let j = 0; j < k; j++) {
      const t = (j + 0.5) / k;
      out.push({ x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, nx: -ty, ny: tx });
    }
  }
  return out;
}

const px = (getPixel, x, y) => getPixel(Math.floor(x), Math.floor(y));

/**
 * Điểm tương phản dọc vành khi dời vành (sx, sy) điểm ảnh: trung bình |màu(p + n·d) − màu(p − n·d)| (L1 / 3 kênh) qua mọi mẫu
 * có đủ điểm ảnh. Vành nằm đúng mép vật thể (mái / nền) → điểm cao nhất. dPx: nửa khoảng cách đo ngang cạnh (điểm ảnh).
 */
export function edgeScore(samples, getPixel, sx, sy, dPx = 1.2) {
  let s = 0, n = 0;
  for (const p of samples) {
    const x = p.x + sx, y = p.y + sy;
    const a = px(getPixel, x + p.nx * dPx, y + p.ny * dPx), b = px(getPixel, x - p.nx * dPx, y - p.ny * dPx);
    if (!a || !b) continue;
    s += (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3;
    n++;
  }
  return n >= Math.max(4, samples.length * 0.5) ? s / n : 0;
}

/**
 * Dò dịch chuyển tốt nhất trong cửa sổ ±rangeM (bước stepM) cho vành điểm ảnh ringPx. mpp: mét / điểm ảnh.
 * → { best: { dx, dy, score } (mét Đông/Bắc), s0 (điểm tại chỗ), gain = best/s0, second (điểm tốt nhất cách best > 3 m),
 *     peak = best/second, atEdge (best chạm mép cửa sổ) }.
 * Hoà điểm: chọn dịch nhỏ hơn (không dời vô cớ).
 */
export function searchShift(ringPx, getPixel, { mpp, rangeM = 12, stepM = 1, dPx = 1.2, stepPx = 1 } = {}) {
  const samples = edgeSamples(ringPx, stepPx);
  const grid = [];
  const K = Math.round(rangeM / stepM);
  let best = null;
  for (let j = -K; j <= K; j++) {
    for (let i = -K; i <= K; i++) {
      const dx = i * stepM, dy = j * stepM;
      const score = edgeScore(samples, getPixel, dx / mpp, -dy / mpp, dPx);
      const c = { dx, dy, score };
      grid.push(c);
      if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) <= 1e-9 && Math.hypot(dx, dy) < Math.hypot(best.dx, best.dy))) best = c;
    }
  }
  const s0 = grid.find(c => c.dx === 0 && c.dy === 0).score;
  let second = 0;
  for (const c of grid) if (Math.hypot(c.dx - best.dx, c.dy - best.dy) > 3) second = Math.max(second, c.score);
  return {
    best, s0, gain: s0 > 0 ? best.score / s0 : best.score > 0 ? Infinity : 0,
    second, peak: second > 0 ? best.score / second : best.score > 0 ? Infinity : 0,
    atEdge: Math.abs(best.dx) >= rangeM - 1e-9 || Math.abs(best.dy) >= rangeM - 1e-9, nSamples: samples.length,
  };
}

/**
 * Điểm tương phản VÙNG (độc lập với edgeScore): |trung bình màu trong vành (co 1 m) − trung bình màu vành nền 1–4 m ngoài| (L1/3).
 * Dò cùng cửa sổ như searchShift; dời nguyên số điểm ảnh. → { dx, dy, score } tốt nhất (mét Đông/Bắc).
 */
export function searchRegion(ringPx, getPixel, { mpp, rangeM = 12, stepM = 1, maxPx = 5000 } = {}) {
  const thin = a => (a.length <= maxPx ? a : a.filter((_, i) => i % Math.ceil(a.length / maxPx) === 0));
  const ins = thin(pixelsInside(ringPx, 1 / mpp)), out = thin(pixelsAround(ringPx, 1 / mpp, 4 / mpp));
  if (ins.length < 6 || out.length < 6) return null;
  const mean = (pts, sx, sy) => {
    let r = 0, g = 0, b = 0, n = 0;
    for (const [x, y] of pts) { const c = getPixel(x + sx, y + sy); if (c) { r += c[0]; g += c[1]; b += c[2]; n++; } }
    return n >= pts.length * 0.6 ? [r / n, g / n, b / n] : null;
  };
  const K = Math.round(rangeM / stepM);
  let best = null, s0 = 0;
  for (let j = -K; j <= K; j++) for (let i = -K; i <= K; i++) {
    const dx = i * stepM, dy = j * stepM, sx = Math.round(dx / mpp), sy = Math.round(-dy / mpp);
    const a = mean(ins, sx, sy), b = a && mean(out, sx, sy);
    const score = a && b ? (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3 : 0;
    if (!i && !j) s0 = score;
    if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) <= 1e-9 && Math.hypot(dx, dy) < Math.hypot(best.dx, best.dy))) best = { dx, dy, score };
  }
  return { ...best, s0 };
}

/**
 * Kết luận một vành từ 3 phép dò độc lập (cạnh dPx 1,2; cạnh dPx 2,2; vùng): TIN CẬY khi điểm cạnh tăng ≥ minGain, đỉnh nhọn, không
 * chạm mép cửa sổ, và cả 3 kết quả cách nhau ≤ agreeM (3 m ≈ 5 điểm ảnh z18). → { ok, dx, dy (trung vị 3 kết quả, làm tròn 0,5 m), why }.
 */
export function decide(e1, e2, reg, { minGain = 1.12, minPeak = 1.03, agreeM = 3 } = {}) {
  const pts = [e1.best, e2.best, reg].filter(Boolean);
  const why = [];
  if (!(e1.gain >= minGain)) why.push(`tăng ${e1.gain.toFixed(2)} < ${minGain}`);
  if (!(e1.peak >= minPeak)) why.push(`đỉnh ${e1.peak.toFixed(2)} < ${minPeak}`);
  if (e1.atEdge) why.push('chạm mép cửa sổ');
  if (!reg) why.push('không đo được vùng');
  let maxD = 0;
  for (const a of pts) for (const b of pts) maxD = Math.max(maxD, Math.hypot(a.dx - b.dx, a.dy - b.dy));
  const r2 = v => Math.round(v * 2) / 2;
  if (maxD > agreeM) {
    // phép dò vùng hay hỏng ở mái lớn có mây / nền cùng màu: 2 phép dò CẠNH khớp nhau ≤ 2 m, điểm tăng mạnh (≥ 1,5), đỉnh ≥ 1,03,
    // vành đủ dài (≥ 150 mẫu ≈ chu vi 84 m — nhà nhỏ, ảnh nhoè thì không) → vẫn tin
    const dE = Math.hypot(e1.best.dx - e2.best.dx, e1.best.dy - e2.best.dy);
    if (!why.length && dE <= 2 && e1.gain >= 1.5 && (e1.nSamples ?? 0) >= 150) {
      return { ok: true, dx: r2((e1.best.dx + e2.best.dx) / 2), dy: r2((e1.best.dy + e2.best.dy) / 2), agree: dE, why: [], by: '2 cạnh' };
    }
    why.push(`3 phép dò lệch nhau ${maxD.toFixed(1)} m`);
  }
  return { ok: !why.length, dx: r2(median(pts.map(p => p.dx))), dy: r2(median(pts.map(p => p.dy))), agree: maxD, why, by: '3 phép' };
}

const median = a => {
  if (!a.length) return NaN;
  const s = Float64Array.from(a).sort(), n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
};
export { median };

/** Dịch chuyển chung bền: trung vị từng trục, độ tản = MAD×1,4826 từng trục (sx, sy) và spread = hypot(sx, sy). */
export function robustShift(list) {
  if (!list.length) return { dx: NaN, dy: NaN, sx: NaN, sy: NaN, spread: NaN, n: 0 };
  const dx = median(list.map(v => v.dx)), dy = median(list.map(v => v.dy));
  const sx = 1.4826 * median(list.map(v => Math.abs(v.dx - dx))), sy = 1.4826 * median(list.map(v => Math.abs(v.dy - dy)));
  return { dx, dy, sx, sy, spread: Math.hypot(sx, sy), n: list.length };
}

/** Dời vành [lon, lat] dxM mét Đông, dyM mét Bắc (phép chiếu ellipsoid cục bộ quanh tâm vành — như trang sa bàn). */
export function shiftRingLonLat(ring, dxM, dyM) {
  const lat0 = ring.reduce((s, p) => s + p[1], 0) / ring.length, lon0 = ring.reduce((s, p) => s + p[0], 0) / ring.length;
  const pr = makeEllipsoidProjection(lat0, lon0);
  const r7 = v => Math.round(v * 1e7) / 1e7; // 1e-7 độ ≈ 1 cm — như dữ liệu gốc
  return ring.map(([lon, lat]) => [r7(lon + dxM / pr.kx), r7(lat + dyM / pr.ky)]);
}

function segDist(x, y, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((x - a[0]) * dx + (y - a[1]) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y);
}
function inRing(x, y, ring) {
  let o = false;
  for (let i = 0, n = ring.length, j = n - 1; i < n; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) o = !o;
  }
  return o;
}
/** Điểm ảnh NGOÀI vành, cách vành từ d0 tới d1 điểm ảnh (vành nền quanh nhà). */
export function pixelsAround(ringPx, d0, d1) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of ringPx) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const out = [];
  for (let iy = Math.floor(y0 - d1); iy <= Math.ceil(y1 + d1); iy++) for (let ix = Math.floor(x0 - d1); ix <= Math.ceil(x1 + d1); ix++) {
    const cx = ix + 0.5, cy = iy + 0.5;
    if (inRing(cx, cy, ringPx)) continue;
    let d = Infinity;
    for (let i = 0, n = ringPx.length; i < n; i++) d = Math.min(d, segDist(cx, cy, ringPx[i], ringPx[(i + 1) % n]));
    if (d >= d0 && d <= d1) out.push([ix, iy]);
  }
  return out;
}

/**
 * Màu mái (vành lon/lat) có lọc: co insetM (mặc định 2 m), bỏ điểm BÓNG (độ chói < shadowK × trung vị độ chói trong mái) và điểm
 * giống NỀN quanh nhà (L1/3 < bleedTol so với trung vị vành nền 3–6 m ngoài) khi chúng là thiểu số (< 35 %) — mái cùng màu nền thì
 * giữ nguyên. Ít điểm quá thì co một nửa. → { rgb, hex, n, insetM, dropShadow, dropBleed, ground } | null.
 */
export function roofColorFiltered(ringLonLat, z, getPixel, { insetM = 2, minPx = 6, shadowK = 0.25, bleedTol = 10 } = {}) {
  const lat = ringLonLat.reduce((s, p) => s + p[1], 0) / ringLonLat.length;
  const mpp = metersPerPixel(lat, z);
  const ringPx = ringLonLat.map(([lon, la]) => lonLatToPixel(lon, la, z));
  const gs = [];
  for (const [ix, iy] of pixelsAround(ringPx, 3 / mpp, 6 / mpp)) { const c = getPixel(ix, iy); if (c) gs.push(c); }
  const ground = medianRGB(gs);
  for (const m of [insetM, insetM / 2]) {
    let samples = [];
    for (const [ix, iy] of pixelsInside(ringPx, m / mpp)) { const c = getPixel(ix, iy); if (c) samples.push(c); }
    if (samples.length < minPx) continue;
    const mL = median(samples.map(luma));
    const lit = samples.filter(c => luma(c) >= shadowK * mL);
    const dropShadow = samples.length - lit.length;
    samples = lit;
    let dropBleed = 0;
    if (ground) {
      const notG = samples.filter(c => (Math.abs(c[0] - ground[0]) + Math.abs(c[1] - ground[1]) + Math.abs(c[2] - ground[2])) / 3 >= bleedTol);
      if (samples.length - notG.length < 0.35 * samples.length && notG.length >= minPx) { dropBleed = samples.length - notG.length; samples = notG; }
    }
    if (samples.length < minPx) continue;
    const rgb = medianRGB(samples);
    return { rgb, hex: toHex(rgb), n: samples.length, insetM: m, dropShadow, dropBleed, ground: ground ? toHex(ground) : null };
  }
  return null;
}
