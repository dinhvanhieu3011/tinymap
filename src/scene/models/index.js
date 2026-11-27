// Đăng ký mẫu công trình của bản sao 3D. Giao diện chung (hợp đồng giữa các đợt A/B/C):
//   mẫu(lot, ctx) => { buildings, greens, waters, barriers }   (định dạng như osm.greens / waterAreas / barriers)
//     lot: { key, kind, state: 'built'|'demo', ring /* mét cục bộ, CCW */, areaM2, params, spec, roofs /* khối mái ảnh, mét */ }
//     ctx: { seed, specs /* songkhoai-specs.json */ }
// Mỗi mẫu một file trong thư mục này, hàm thuần, không đụng THREE. Lô 'demo' được tô trắng ở applyDemo (không trong mẫu).
import { DEMO_COLOR, empty } from './kit.js';
import { placeholder } from './placeholder.js';
import { factory } from './factory.js';
import { cayxanh } from './cayxanh.js';
import { dichvu } from './dichvu.js';
import { xlnt } from './xlnt.js';
import { capnuoc } from './capnuoc.js';
import { vanphong } from './vanphong.js';

// Mẫu chưa làm dùng tạm placeholder (khối trắng theo mật độ). Mỗi đợt thay đúng dòng của mình.
export const MODELS = {
  factory,                // đợt A
  cayxanh,                // đợt A
  dichvu,                 // đợt A
  xlnt,                   // đợt B
  capnuoc,                // đợt B
  tba110: placeholder,    // đợt B
  trambom: placeholder,   // đợt B
  vanphong,               // đợt B
};

/** Tô trắng sa bàn cho lô chưa xây: mọi khối một màu, cây và nước giữ nguyên. */
export function applyDemo(out) {
  for (const b of out.buildings) { b.color = DEMO_COLOR; b.roofColor = DEMO_COLOR; b.demo = true; }
  return out;
}

/** Dựng một lô. Lỗi trong mẫu không làm hỏng cả sa bàn: lô đó rỗng, ghi cảnh báo. */
export function buildLot(lot, ctx) {
  const fn = MODELS[lot.kind] || placeholder;
  let out;
  try { out = { ...empty(), ...fn(lot, ctx) }; } catch (e) { console.warn('Mẫu lỗi', lot.kind, lot.key, e); out = empty(); }
  for (const b of out.buildings) b.lot ??= lot.key;
  return lot.state === 'demo' ? applyDemo(out) : out;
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
