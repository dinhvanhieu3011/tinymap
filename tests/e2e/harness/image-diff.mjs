// So ảnh điểm ảnh cho e2e (chỉ Node; giải/mã PNG bằng sharp có sẵn trong dependencies). Thuần ngoài decodePng/encodePng.
// Ảnh: { width, height, data: Uint8Array RGBA (4 byte/điểm) }.
//   - meanAbs: trung bình |a − b| trên mọi điểm (trong vùng) và 3 kênh R, G, B — thang 0–255.
//   - pctOver: % điểm (trong vùng) có chênh kênh lớn nhất (max |Δ| của R, G, B) > tolerance (nghiêm ngặt: bằng tolerance không tính).
//   - maxDelta: chênh kênh lớn nhất gặp được; overCount: số điểm vượt.
// Kênh alpha KHÔNG so: ảnh có trong suốt thì flatten() lên một nền cố định trước (khác biệt độ phủ thành khác biệt màu).
// mask (tuỳ chọn): Uint8Array dài width×height, 1 = tính, 0 = bỏ — kết quả có thêm `masked` (cùng các số đo, chỉ trên vùng mask).
import sharp from 'sharp';

/** PNG (Buffer hoặc đường dẫn) → ảnh RGBA. */
export async function decodePng(input) {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) throw new Error(`decodePng: cần 4 kênh, được ${info.channels}`);
  return { width: info.width, height: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.length) };
}

/** Ảnh RGBA → PNG (Buffer). */
export function encodePng(img) {
  return sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length), { raw: { width: img.width, height: img.height, channels: 4 } }).png().toBuffer();
}

function sameSize(a, b) {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`so ảnh: kích thước khác nhau ${a.width}×${a.height} và ${b.width}×${b.height}`);
  }
  if (a.data.length !== a.width * a.height * 4 || b.data.length !== b.width * b.height * 4) throw new Error('so ảnh: dữ liệu không phải RGBA đủ điểm');
}

/** Phủ ảnh RGBA (alpha thẳng) lên nền màu bg [r, g, b] → ảnh đục (alpha 255). */
export function flatten(img, bg = [217, 236, 251]) {
  const out = new Uint8Array(img.data.length);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    out[i] = Math.round(d[i] * a + bg[0] * (1 - a));
    out[i + 1] = Math.round(d[i + 1] * a + bg[1] * (1 - a));
    out[i + 2] = Math.round(d[i + 2] * a + bg[2] * (1 - a));
    out[i + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}

/** Mặt nạ "có cảnh": điểm có alpha ≥ minAlpha ở ít nhất một trong hai ảnh (chưa flatten). */
export function alphaMask(a, b, minAlpha = 1) {
  sameSize(a, b);
  const n = a.width * a.height, m = new Uint8Array(n);
  for (let p = 0; p < n; p++) m[p] = a.data[p * 4 + 3] >= minAlpha || b.data[p * 4 + 3] >= minAlpha ? 1 : 0;
  return m;
}

function stats(sum, n, over, max) {
  return { pixels: n, meanAbs: n ? sum / (n * 3) : 0, pctOver: n ? (100 * over) / n : 0, overCount: over, maxDelta: max };
}

/** So hai ảnh cùng cỡ → { width, height, ...số đo toàn ảnh, masked: số đo trong mask | null }. */
export function compareImages(a, b, { tolerance = 24, mask = null } = {}) {
  sameSize(a, b);
  if (!(tolerance >= 0)) throw new Error(`so ảnh: tolerance không hợp lệ (${tolerance})`);
  const n = a.width * a.height;
  if (mask && mask.length !== n) throw new Error(`so ảnh: mask dài ${mask.length}, cần ${n}`);
  const A = a.data, B = b.data;
  let sum = 0, over = 0, max = 0, mSum = 0, mN = 0, mOver = 0, mMax = 0;
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const d0 = Math.abs(A[i] - B[i]), d1 = Math.abs(A[i + 1] - B[i + 1]), d2 = Math.abs(A[i + 2] - B[i + 2]);
    const s = d0 + d1 + d2, d = Math.max(d0, d1, d2);
    sum += s;
    if (d > tolerance) over++;
    if (d > max) max = d;
    if (mask && mask[p]) {
      mN++; mSum += s;
      if (d > tolerance) mOver++;
      if (d > mMax) mMax = d;
    }
  }
  return { width: a.width, height: a.height, tolerance, ...stats(sum, n, over, max), masked: mask ? stats(mSum, mN, mOver, mMax) : null };
}

/**
 * Ảnh khác biệt để xem bằng mắt: điểm vượt tolerance → đỏ (đậm theo độ lệch); điểm dưới ngưỡng → ảnh a xám hoá, mờ;
 * điểm ngoài mask → xanh nhạt.
 */
export function diffImage(a, b, { tolerance = 24, mask = null } = {}) {
  sameSize(a, b);
  const n = a.width * a.height, out = new Uint8Array(n * 4), A = a.data, B = b.data;
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const d = Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2]));
    if (mask && !mask[p]) { out[i] = 200; out[i + 1] = 222; out[i + 2] = 240; }
    else if (d > tolerance) { const k = 120 + Math.round((135 * Math.min(d, 255)) / 255); out[i] = k; out[i + 1] = 0; out[i + 2] = 0; }
    else { const g = Math.round(150 + 0.35 * (0.299 * A[i] + 0.587 * A[i + 1] + 0.114 * A[i + 2])); out[i] = g; out[i + 1] = g; out[i + 2] = g; }
    out[i + 3] = 255;
  }
  return { width: a.width, height: a.height, data: out };
}
