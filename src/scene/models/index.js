// Đăng ký mẫu công trình của bản sao 3D. Giao diện chung (hợp đồng giữa các đợt A/B/C):
//   mẫu(lot, ctx) => { buildings, greens, waters, barriers }   (định dạng như osm.greens / waterAreas / barriers)
//     lot: { key, kind, state: 'built'|'demo', ring /* mét cục bộ, CCW */, areaM2, params, spec, roofs /* khối mái ảnh, mét */ }
//     ctx: { seed, specs /* songkhoai-specs.json */ }
// Mỗi mẫu một file trong thư mục này, hàm thuần, không đụng THREE. Lô 'demo' được tô trắng ở applyDemo (không trong mẫu).
import { DEMO_COLOR, DEMO_GROUND, BUILT_EDGE, empty } from './kit.js';
import { pointInPolygon } from '../../geo.js';
import { placeholder } from './placeholder.js';
import { factory, GRASS } from './factory.js';
import { cayxanh } from './cayxanh.js';
import { dichvu } from './dichvu.js';
import { xlnt } from './xlnt.js';
import { capnuoc } from './capnuoc.js';
import { vanphong } from './vanphong.js';
import { tba110 } from './tba110.js';
import { trambom } from './trambom.js';
import { matnuoc } from './matnuoc.js';
import { traced } from './traced.js';

// Mọi kind đã có mẫu riêng; kind lạ rơi về placeholder (khối theo mật độ) trong buildLot.
export const MODELS = { factory, cayxanh, dichvu, xlnt, capnuoc, tba110, trambom, vanphong, matnuoc };

/** Lô chưa xây: mọi khối trắng sa bàn, nền (cỏ, bê tông, sỏi) một màu xám ngà; cây và nước giữ nguyên. */
export function applyDemo(out) {
  for (const b of out.buildings) { b.color = DEMO_COLOR; b.roofColor = DEMO_COLOR; b.demo = true; }
  for (const g of out.greens) if (g.kind !== 'wood' && g.kind !== 'park') g.color = DEMO_GROUND;
  return out;
}

/** Lô đã xây: viền màu quanh lô (dải phẳng mảnh) để nhận ra từ xa. */
function builtEdge(lot) {
  const ring = lot.ring, n = ring.length, w = 1.6, out = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.5) continue;
    const ux = -(b[1] - a[1]) / L, uy = (b[0] - a[0]) / L; // pháp tuyến trái = hướng vào trong với vòng CCW
    // lùi 0,05 m khỏi mép và co hai đầu theo cạnh (đỉnh nhọn): đỉnh nằm đúng trên ranh bị coi là ngoài lô
    const tx = (b[0] - a[0]) / L, ty = (b[1] - a[1]) / L, e = Math.min(w * 3, L / 4);
    const at = (p, s, d) => [p[0] + tx * s + ux * d, p[1] + ty * s + uy * d];
    const q = [at(a, e, 0.05), at(b, -e, 0.05), at(b, -e, w), at(a, e, w)];
    if (q.every(([x, y]) => pointInPolygon(x, y, [ring]))) out.push({ kind: 'plaza', color: BUILT_EDGE, rings: [q] });
  }
  return out;
}

/** Dựng một lô. Lỗi trong mẫu không làm hỏng cả sa bàn: lô đó rỗng, ghi cảnh báo. */
export function buildLot(lot, ctx) {
  const fn = MODELS[lot.kind] || placeholder;
  let out;
  // lô có đối tượng vẽ tay từ ảnh (traced): dựng đúng theo đó, mẫu chỉ dùng khi không có
  // lô có mô hình GLB: công trình do GLB dựng (world.addGlbModels), ở đây chỉ còn nền cỏ lô và viền đã xây
  if (lot.glb) out = { ...empty(), greens: [{ kind: 'lawn', color: GRASS, rings: [lot.ring] }] };
  else try { out = { ...empty(), ...(traced(lot) || fn(lot, ctx)) }; } catch (e) { console.warn('Mẫu lỗi', lot.kind, lot.key, e); out = empty(); }
  for (const b of out.buildings) b.lot ??= lot.key;
  if (lot.state === 'demo') return applyDemo(out);
  out.greens.push(...builtEdge(lot));
  return out;
}

/** Dựng mọi lô, gộp kết quả. */
export function buildLots(lots, ctx) {
  const all = empty();
  for (const lot of lots) {
    const o = buildLot(lot, ctx);
    for (const k of Object.keys(all)) all[k].push(...(o[k] || []));
  }
  return all;
}
