// Phần thuần (không THREE) của nạp GLB: khung camera, nâng đáy, diện tích đáy. Test được ở Node.
// bbox = Asset.bbox của máy chủ (mét, đã nhân heSo): { x, y, z, min:[..], max:[..] }.

export const FOV_DEG = 35;

/** Camera ba phần tư ôm trọn hộp: { position, target, near, far }. */
export function fitCamera(bbox) {
  const { min, max } = bbox;
  const target = [0, 1, 2].map(i => (min[i] + max[i]) / 2);
  const half = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2 || 0.5;
  const dist = (half / Math.tan((FOV_DEG / 2) * Math.PI / 180)) * 1.15;
  const dir = [1, 0.8, 1];
  const len = Math.hypot(...dir);
  const position = target.map((t, i) => t + (dir[i] / len) * dist);
  return { position, target, near: Math.max(dist * 0.01, (dist - half) * 0.5), far: (dist + half) * 2 };
}

/** Độ nâng theo y để điểm thấp nhất chạm y = 0. */
export function groundOffset(bbox) {
  return -bbox.min[1] + 0; // +0: tránh -0
}

/** Kích thước đáy (trục x/z) sau tỉ lệ. */
export function baseFootprint(bbox, tiLe = 1) {
  return { w: bbox.x * tiLe, d: bbox.z * tiLe };
}
