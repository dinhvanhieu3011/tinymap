// Đối tượng vẽ tay từ ảnh (VR360 mặt nhìn xuống, ảnh drone) cho lô đã xây: songkhoai-lo.json lots[k].traced.
// Mỗi đối tượng: { type, ring:[[lon,lat],...] | c:[lon,lat] + r, h?, levels?, roof?, color?, name? }
//   type: building (nhà; roof: flat|gabled|sawtooth|hipped), tank_round (bể/bồn tròn: c, r, h; open=true là bể hở),
//         tank_rect (bể chữ nhật hở: ring, h, water màu nước), yard (sân thiết bị/sỏi), paved (sân, bãi, đường nội bộ),
//         parking_roof (mái che bãi xe), lawn (cỏ), trees (cụm cây), water (mặt nước).
// Hàm thuần: nhận lot (ring mét, traced đã đổi sang mét bởi sabandata), trả { buildings, greens, waters, barriers }.
import { block, circle, empty, fence } from './kit.js';
import { pointInPolygon } from '../../geo.js';

const ROOF = { flat: 'flat', gabled: 'gabled', sawtooth: 'sawtooth', hipped: 'hipped' };
const WATER_COL = { brown: '#7a5836', green: '#3f8d5c', grey: '#5f7f70', blue: '#4d7fa6' };

/** Có đối tượng vẽ tay thì dựng đúng theo đó; trả null nếu lô không có traced. */
export function traced(lot) {
  const T = lot.traced;
  if (!T?.length) return null;
  const out = empty();
  const inLot = ([x, y]) => pointInPolygon(x, y, [lot.ring]);
  let n = 0;
  const id = t => `${lot.key}#v${n++}-${t}`;
  out.greens.push({ kind: 'lawn', color: '#9cc47a', rings: [lot.ring] });
  for (const t of T) {
    const ring = t.ring;
    if (ring && !ring.every(inLot)) {
      // đối tượng chờm ranh lô (sai số vẽ vài mét): co về phía trong theo từng đỉnh
      for (const p of ring) if (!inLot(p)) { const c = lot.ring.reduce((s, q) => [s[0] + q[0] / lot.ring.length, s[1] + q[1] / lot.ring.length], [0, 0]); for (let k = 0.02; k <= 0.3 && !inLot(p); k += 0.02) { p[0] += (c[0] - p[0]) * 0.02; p[1] += (c[1] - p[1]) * 0.02; } }
      if (!ring.every(inLot)) continue;
    }
    switch (t.type) {
      case 'building':
        out.buildings.push(block({ id: id('b'), lot: lot.key, rings: [ring], h: t.h ?? (t.levels ? t.levels * 3.6 : 10), levels: t.levels,
          color: t.color, roof: t.roofColor, roofShape: ROOF[t.roof] || 'flat', roofHeight: t.roof === 'sawtooth' ? 2.6 : t.roof ? 1.8 : undefined,
          plain: (t.levels ?? 1) <= 1, name: t.name || 'Công trình', kind: t.kind || 'traced', estimated: t.h == null }));
        break;
      case 'tank_round': {
        if (!t.c || !t.r || !inLot(t.c) || !circle(t.c, t.r, 24).every(inLot)) break;
        const h = t.h ?? 4, outer = circle(t.c, t.r, 40);
        if (t.open) {
          out.buildings.push(block({ id: id('tr'), lot: lot.key, rings: [outer, circle(t.c, t.r - 0.4, 40)], h, color: '#b9bcbd', roof: '#b9bcbd', name: t.name || 'Bể tròn', kind: 'be-tron' }));
          out.buildings.push(block({ id: id('tw'), lot: lot.key, rings: [circle(t.c, t.r - 0.4, 40)], h0: h - 0.45, h: h - 0.38, color: WATER_COL[t.water] || WATER_COL.grey, roof: WATER_COL[t.water] || WATER_COL.grey, name: 'Mặt nước bể', kind: 'mat-nuoc' }));
        } else out.buildings.push(block({ id: id('tk'), lot: lot.key, rings: [outer], h, color: t.color || '#e4e6e8', roof: t.color || '#e4e6e8', name: t.name || 'Bồn', kind: 'bon' }));
        break;
      }
      case 'tank_rect': {
        const h = t.h ?? 4;
        // thành bể: vành 0,4 m quanh ring (xấp xỉ bằng khối đặc + mặt nước phủ lên trên)
        out.buildings.push(block({ id: id('rb'), lot: lot.key, rings: [ring], h, color: '#b9bcbd', roof: WATER_COL[t.water] || WATER_COL.grey, name: t.name || 'Bể', kind: 'be-chunhat' }));
        break;
      }
      case 'parking_roof':
        out.buildings.push(block({ id: id('pk'), lot: lot.key, rings: [ring], h0: 2.6, h: 2.9, color: '#eef0f1', roof: '#eef0f1', name: 'Mái che bãi xe', kind: 'canopy' }));
        break;
      case 'yard': out.greens.push({ kind: 'paved', color: '#a9a69e', rings: [ring] }); break;
      case 'paved': out.greens.push({ kind: 'paved', color: t.color || '#8d9096', rings: [ring] }); break;
      case 'lawn': out.greens.push({ kind: 'lawn', color: '#8fbf6a', rings: [ring] }); break;
      case 'trees': out.greens.push({ kind: 'wood', rings: [ring] }); break;
      case 'water': out.waters.push({ rings: [ring] }); break;
      case 'fence': out.barriers.push(fence(ring, t.h ?? 2.2)); break;
      default: break;
    }
  }
  return out;
}
