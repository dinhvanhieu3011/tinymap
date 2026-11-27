// Bộ công cụ chung cho các mẫu công trình của bản sao 3D (src/scene/models/*.js).
// Toạ độ mét cục bộ: x Đông, y Bắc. Vòng ngoài CCW, lỗ CW (như ensureCCW/ensureCW của geo.js).
import { ensureCCW, ensureCW, ringArea, ringCentroid, bboxOf, hashSeed, orientedRect } from '../../geo.js';

export const FLOOR_H = 3.2;
export const DEMO_COLOR = '#f2f1ec';        // trắng sa bàn cho công trình của lô chưa xây
export const DEMO_GROUND = '#dcdad3';       // nền lô chưa xây (cỏ, bê tông, sỏi): một màu xám ngà như mô hình
export const BUILT_EDGE = '#1f9d63';        // viền lô đã xây

/** Khung trục của lô: tâm c, trục dài u, trục ngắn v (đơn vị), nửa chiều dài lu/2, lv/2. null nếu lô suy biến. */
export function frame(ring) {
  const ob = orientedRect(ring);
  if (!ob) return null;
  const [c0, c1, c2] = ob.corners;
  let u = [c1[0] - c0[0], c1[1] - c0[1]], v = [c2[0] - c1[0], c2[1] - c1[1]];
  let lu = Math.hypot(...u), lv = Math.hypot(...v);
  if (lu < lv) { [u, v] = [v, u]; [lu, lv] = [lv, lu]; }
  u = [u[0] / lu, u[1] / lu]; v = [v[0] / lv, v[1] / lv];
  const c = [ob.corners.reduce((s, q) => s + q[0], 0) / 4, ob.corners.reduce((s, q) => s + q[1], 0) / 4];
  return { c, u, v, lu, lv, at: (a, b) => [c[0] + u[0] * a + v[0] * b, c[1] + u[1] * a + v[1] * b] };
}

/** Hình chữ nhật trong khung f: tâm (a, b) theo trục u/v, kích thước w (theo u) × d (theo v), xoay thêm rot (rad). */
export function rect(f, a, b, w, d, rot = 0) {
  const cs = Math.cos(rot), sn = Math.sin(rot);
  return ensureCCW([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]
    .map(([x, y]) => f.at(a + x * cs - y * sn, b + x * sn + y * cs)));
}

/** Đa giác tròn tâm p, bán kính r, n cạnh (CCW). */
export function circle(p, r, n = 32) {
  return Array.from({ length: n }, (_, i) => [p[0] + r * Math.cos((2 * Math.PI * i) / n), p[1] + r * Math.sin((2 * Math.PI * i) / n)]);
}

/**
 * Một khối nhà theo định dạng của scene (buildBuildings).
 * o: { lot, id, rings, h0 = 0, h, color, roof, roofShape, roofHeight, plain = true, kind, name, levels }
 * rings[0] là vòng ngoài; rings[1..] là lỗ (vd. thành bể tròn rỗng).
 */
export function block(o) {
  const rings = [ensureCCW(o.rings[0]), ...o.rings.slice(1).map(ensureCW)];
  const h0 = o.h0 ?? 0, h = o.h;
  return {
    id: o.id, source: 'model', cat: o.cat || 'industrial', landuse: o.landuse || '', landuseText: o.name || '',
    rings, c: ringCentroid(rings[0]), area: Math.abs(ringArea(rings[0])), bbox: bboxOf(rings[0]),
    seed: hashSeed(o.id), height: h, minHeight: h0, levels: o.levels ?? Math.max(1, Math.round((h - h0) / FLOOR_H)),
    estimated: o.estimated ?? true, type: 'yes', color: o.color || null, roofColor: o.roof || null,
    roofShape: o.roofShape || 'flat', roofHeight: o.roofHeight, plain: o.plain ?? true, worship: false, mark: null,
    name: o.name || '', lot: o.lot ?? null, objId: o.id, kind: o.kind || null,
  };
}

/** Hàng rào theo vòng (khép kín). */
export function fence(ring, height = 2.2, kind = 'fence') {
  return { kind, height, pts: [...ring, ring[0]] };
}

/** Kết quả rỗng của một mẫu. */
// Bể tròn, thành bể: dùng block() với lỗ (rings[1]) thay cho bồn; scene không nhận bồn rời từ mẫu.
export const empty = () => ({ buildings: [], greens: [], waters: [], barriers: [] });
