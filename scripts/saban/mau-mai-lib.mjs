// Màu mái lấy từ ảnh vệ tinh (Esri World Imagery, ô Web Mercator) — phần THUẦN (không mạng, không giải mã ảnh): toán ô/điểm ảnh,
// chọn điểm ảnh nằm trong mái (đáy nhà co vào), trung vị màu. Dùng bởi scripts/saban/mau-mai-tu-anh.mjs; test: tests/mau-mai.test.mjs.
//
// Quy ước: toạ độ điểm ảnh TOÀN CẦU ở mức z (px = tx·256 + cột trong ô, gốc góc tây-bắc thế giới, y tăng xuống Nam), số thực.
// Điểm ảnh nguyên (ix, iy) phủ ô vuông [ix, ix+1) × [iy, iy+1); tâm của nó là (ix + 0.5, iy + 0.5).

export const TILE = 256;
const R = 6378137;
const CIRC = 2 * Math.PI * R; // chu vi xích đạo Web Mercator (m)

/** lon/lat WGS84 (độ) → điểm ảnh toàn cầu ở mức z (số thực). */
export function lonLatToPixel(lon, lat, z) {
  const n = TILE * 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}

/** Điểm ảnh toàn cầu → lon/lat (độ). */
export function pixelToLonLat(px, py, z) {
  const n = TILE * 2 ** z;
  const lon = (px / n) * 360 - 180;
  const k = Math.PI - (2 * Math.PI * py) / n;
  return [lon, (180 / Math.PI) * Math.atan(Math.sinh(k))];
}

/** Mét trên một điểm ảnh tại vĩ độ lat, mức z (Web Mercator đẳng hướng tại chỗ). */
export function metersPerPixel(lat, z) {
  return (CIRC * Math.cos((lat * Math.PI) / 180)) / (TILE * 2 ** z);
}

/** Các ô (tx, ty) phủ hộp bao của vành điểm ảnh (mở rộng pad điểm ảnh). */
export function tilesOf(ringPx, pad = 0) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of ringPx) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const out = [];
  for (let ty = Math.floor((y0 - pad) / TILE); ty <= Math.floor((y1 + pad) / TILE); ty++)
    for (let tx = Math.floor((x0 - pad) / TILE); tx <= Math.floor((x1 + pad) / TILE); tx++) out.push([tx, ty]);
  return out;
}

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, n = ring.length, j = n - 1; i < n; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(ax + t * dx - px, ay + t * dy - py);
}

/**
 * Điểm ảnh (ix, iy) nằm TRỌN trong đa giác co vào insetPx: tâm trong vành và cách mọi cạnh ≥ insetPx + nửa đường chéo điểm ảnh
 * (≈ 0,707) — cả ô điểm ảnh, không chỉ tâm, nằm sâu ≥ insetPx; vành điểm ảnh ngoài cùng (lẫn nền/bóng đổ) luôn bị loại.
 */
export function pixelsInside(ringPx, insetPx) {
  const need = insetPx + Math.SQRT1_2;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of ringPx) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const out = [];
  for (let iy = Math.floor(y0); iy <= Math.ceil(y1); iy++) {
    for (let ix = Math.floor(x0); ix <= Math.ceil(x1); ix++) {
      const cx = ix + 0.5, cy = iy + 0.5;
      if (!inRing(cx, cy, ringPx)) continue;
      let d = Infinity;
      for (let i = 0, n = ringPx.length; i < n && d >= need; i++) {
        const a = ringPx[i], b = ringPx[(i + 1) % n];
        d = Math.min(d, segDist(cx, cy, a[0], a[1], b[0], b[1]));
      }
      if (d >= need) out.push([ix, iy]);
    }
  }
  return out;
}

const med = a => {
  const s = Float64Array.from(a).sort(), n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
};
/** Trung vị TỪNG kênh của các mẫu [[r, g, b], …] → [r, g, b] nguyên 0..255 (null nếu rỗng). */
export function medianRGB(samples) {
  if (!samples.length) return null;
  return [0, 1, 2].map(k => Math.round(med(samples.map(s => s[k]))));
}

export const toHex = ([r, g, b]) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
export const fromHex = h => { const m = /^#?([0-9a-f]{6})$/i.exec(h || ''); if (!m) return null; const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };

/** "Xanh dương": kênh B trội rõ so với R và không thua G. */
export const isBlueish = ([r, g, b]) => b >= r + 12 && b >= g - 4;

/** Độ chói (Rec. 709, trên giá trị sRGB 0..255 — đủ để so tương đối). */
export const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** Sắc độ (độ, 0..360) và độ bão hoà (0..1) HSV. */
export function hueSat([r, g, b]) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d === 0) return { hue: 0, sat: 0 };
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60; if (h < 0) h += 360;
  return { hue: h, sat: mx ? d / mx : 0 };
}
/** Hai màu tách biệt: chênh độ chói ≥ minL hoặc (cả hai đủ bão hoà và) chênh sắc độ ≥ minHue độ. → { ok, dL, dHue }. */
export function contrastOf(a, b, { minL = 40, minHue = 40, minSat = 0.12 } = {}) {
  const dL = Math.abs(luma(a) - luma(b));
  const A = hueSat(a), B = hueSat(b);
  let dHue = Math.abs(A.hue - B.hue); if (dHue > 180) dHue = 360 - dHue;
  const hueOk = Math.max(A.sat, B.sat) >= minSat && dHue >= minHue;
  return { ok: dL >= minL || hueOk, dL: Math.round(dL), dHue: Math.round(dHue) };
}

/**
 * Màu mái của một đáy nhà (vành lon/lat) ở mức z: getPixel(ix, iy) → [r, g, b] | null (ô chưa có). Co insetM (m); quá ít điểm ảnh
 * (< minPx) thì co ít hơn (một nửa), vẫn ít → null. → { rgb, hex, n, insetM } | null.
 */
export function roofColor(ringLonLat, z, getPixel, { insetM = 1.5, minPx = 6 } = {}) {
  const lat = ringLonLat.reduce((s, p) => s + p[1], 0) / ringLonLat.length;
  const mpp = metersPerPixel(lat, z);
  const ringPx = ringLonLat.map(([lon, la]) => lonLatToPixel(lon, la, z));
  for (const m of [insetM, insetM / 2]) {
    const px = pixelsInside(ringPx, m / mpp);
    const samples = [];
    for (const [ix, iy] of px) { const c = getPixel(ix, iy); if (c) samples.push(c); }
    if (samples.length >= minPx) { const rgb = medianRGB(samples); return { rgb, hex: toHex(rgb), n: samples.length, insetM: m }; }
  }
  return null;
}
