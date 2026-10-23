// Tính mã ô S2 (cell id) từ toạ độ, đủ để chọn đúng file Open Buildings chia theo ô S2.

const MAX_LEVEL = 30;
const MAX_SIZE = 1 << 30;
// Bảng chuyển (hướng Hilbert, ij) -> vị trí, và vị trí -> thay đổi hướng.
const IJ_TO_POS = [[0, 1, 3, 2], [0, 3, 1, 2], [2, 3, 1, 0], [2, 1, 3, 0]];
const POS_TO_ORIENT = [1, 0, 0, 3];
const MASK64 = (1n << 64n) - 1n;

function stFromUV(u) {
  return u >= 0 ? 0.5 * Math.sqrt(1 + 3 * u) : 1 - 0.5 * Math.sqrt(1 - 3 * u);
}

function faceUV(x, y, z) {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  let face = ax > ay ? (ax > az ? 0 : 2) : (ay > az ? 1 : 2);
  const comp = [x, y, z][face];
  if (comp < 0) face += 3;
  switch (face) {
    case 0: return [face, y / x, z / x];
    case 1: return [face, -x / y, z / y];
    case 2: return [face, -x / z, -y / z];
    case 3: return [face, z / x, y / x];
    case 4: return [face, z / y, -x / y];
    default: return [face, -y / z, -x / z];
  }
}

/** Mã ô lá (level 30) dạng BigInt không dấu. */
export function leafCellId(lat, lng) {
  const phi = (lat * Math.PI) / 180, theta = (lng * Math.PI) / 180;
  const c = Math.cos(phi);
  const [face, u, v] = faceUV(Math.cos(theta) * c, Math.sin(theta) * c, Math.sin(phi));
  const clamp = n => Math.max(0, Math.min(MAX_SIZE - 1, n));
  const i = clamp(Math.floor(stFromUV(u) * MAX_SIZE));
  const j = clamp(Math.floor(stFromUV(v) * MAX_SIZE));
  let orient = face & 1;
  let pos = 0n;
  for (let k = MAX_LEVEL - 1; k >= 0; k--) {
    const ij = (((i >> k) & 1) << 1) | ((j >> k) & 1);
    const p = IJ_TO_POS[orient][ij];
    pos = (pos << 2n) | BigInt(p);
    orient ^= POS_TO_ORIENT[p];
  }
  return ((BigInt(face) << 61n) | (pos << 1n) | 1n) & MASK64;
}

export function parentAtLevel(id, level) {
  const lsb = 1n << BigInt(2 * (MAX_LEVEL - level));
  return ((id & (MASK64 ^ (lsb - 1n))) | lsb) & MASK64;
}

export function cellId(lat, lng, level) { return parentAtLevel(leafCellId(lat, lng), level); }

/** Cấp (level) của một mã ô, đọc từ bit 1 thấp nhất. */
export function levelOf(id) {
  let u = BigInt.asUintN(64, BigInt(id));
  let tz = 0;
  while (tz < 64 && ((u >> BigInt(tz)) & 1n) === 0n) tz++;
  return MAX_LEVEL - (tz >> 1);
}

/** VIDA đặt tên file theo số nguyên 64 bit CÓ dấu. */
export function toSignedString(id) { return BigInt.asIntN(64, id).toString(); }
