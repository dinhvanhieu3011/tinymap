// Mẫu tạm: một khối theo chỉ tiêu quy hoạch (mật độ, chiều cao), lùi 6 m vào trong lô.
// Dùng cho mọi kind chưa có mẫu riêng. Lô cây xanh / không xây (params.coverage = 0) thì rỗng.
import { frame, rect, block, empty } from './kit.js';

export function placeholder(lot) {
  const out = empty();
  const cov = lot.params?.coverage ?? 0.7, h = lot.params?.height ?? 10;
  if (!cov) return out;
  const f = frame(lot.ring);
  if (!f || f.lu < 20 || f.lv < 20) return out;
  const k = Math.sqrt(cov * lot.areaM2 / (f.lu * f.lv));
  const w = Math.min(f.lu - 12, f.lu * k), d = Math.min(f.lv - 12, f.lv * k);
  if (w < 8 || d < 8) return out;
  out.buildings.push(block({ id: `${lot.key}#0`, lot: lot.key, rings: [rect(f, 0, 0, w, d)], h, name: 'Công trình theo quy hoạch' }));
  return out;
}
