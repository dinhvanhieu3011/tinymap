// Lô thực tế là mặt nước (hồ điều hoà, hồ nước thô) dù quy hoạch ghi cây xanh. Theo đối chiếu ảnh (songkhoai-lo.json).
// Mặt hồ lùi vào trong lô một dải bờ cỏ; bờ kè là vành bê tông thấp. Tuỳ chọn params.pump: nhà trạm bơm ở một góc hồ.
import { frame, rect, block, empty } from './kit.js';
import { pointInPolygon } from '../../geo.js';

const BANK = '#8fbf6a', KE = '#b9b6ad';

/** Vòng lùi vào trong d mét theo pháp tuyến từng cạnh (vòng CCW), giao hai cạnh kề ở mỗi đỉnh. Đúng cả với dải dài cong. */
function shrink(ring0, d) {
  // bỏ cạnh ngắn hơn 1 m (đỉnh gần trùng làm pháp tuyến sai hướng)
  const ring = ring0.filter((p, i) => { const q = ring0[(i + 1) % ring0.length]; return Math.hypot(q[0] - p[0], q[1] - p[1]) >= 1; });
  const n = ring.length, out = [];
  const off = i => { // cạnh i -> i+1 dời vào trong d
    const a = ring[i], b = ring[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
    return [[a[0] + nx * d, a[1] + ny * d], [b[0] + nx * d, b[1] + ny * d]];
  };
  for (let i = 0; i < n; i++) {
    const [p1, p2] = off((i - 1 + n) % n), [p3, p4] = off(i);
    const dx1 = p2[0] - p1[0], dy1 = p2[1] - p1[1], dx2 = p4[0] - p3[0], dy2 = p4[1] - p3[1];
    const den = dx1 * dy2 - dy1 * dx2;
    if (Math.abs(den) < 1e-9) { out.push(p3); continue; } // hai cạnh thẳng hàng
    const t = ((p3[0] - p1[0]) * dy2 - (p3[1] - p1[1]) * dx2) / den;
    const q = [p1[0] + dx1 * t, p1[1] + dy1 * t];
    out.push(Math.hypot(q[0] - p3[0], q[1] - p3[1]) > 4 * d ? p3 : q); // góc quá nhọn: không kéo dài mũi
  }
  return out;
}

export function matnuoc(lot) {
  const out = empty();
  const inLot = r => r.every(([x, y]) => pointInPolygon(x, y, [lot.ring]));
  const f = frame(lot.ring);
  // bờ cỏ theo bề rộng thực của hồ (diện tích / chiều dài), không theo hộp bao: hồ dải dài cong có hộp bao rất rộng
  const width = f ? lot.areaM2 / f.lu : 30;
  const bank = Math.min(6, Math.max(1.5, width * 0.06));
  out.greens.push({ kind: 'park', color: BANK, rings: [lot.ring] }); // bờ cỏ
  const outer = shrink(lot.ring, bank), water = shrink(lot.ring, bank + 1.2);
  // kè là vành bê tông giữa bờ cỏ và mặt nước (một khối có lỗ); vòng lùi vào luôn nằm trong lô với lô không tự cắt
  out.greens.push({ kind: 'plaza', color: KE, rings: [outer, water.slice().reverse()] });
  out.waters.push({ rings: [water] });
  if (lot.params?.pump && f) { // nhà trạm bơm tiêu: tại điểm pumpXY (mét, từ ảnh) hoặc một đầu hồ
    // lô hồ có thể là dải dài cong (tâm hình học nằm ngoài lô) ⇒ dò vòng xoắn quanh điểm đích, lấy chỗ gần nhất nằm gọn trong lô
    const target = lot.params.pumpXY || f.at(f.lu / 2 - 15, 0);
    let house = null;
    for (let rad = 0; rad <= 80 && !house; rad += 4) for (let i = 0, n = rad ? 12 : 1; i < n && !house; i++) {
      const t = (2 * Math.PI * i) / n, p0 = [target[0] + rad * Math.cos(t), target[1] + rad * Math.sin(t)];
      const g = { ...f, at: (a2, b2) => [p0[0] + f.u[0] * a2 + f.v[0] * b2, p0[1] + f.u[1] * a2 + f.v[1] * b2] };
      const r = rect(g, 0, 0, 14, 9);
      if (inLot(r)) house = r;
    }
    if (house) {
      out.buildings.push(block({ id: `${lot.key}#tram-bom`, lot: lot.key, rings: [house], h: 6, color: '#e9e6df', roof: '#5b8f5a', roofShape: 'gabled', roofHeight: 1.6, plain: true, name: 'Trạm bơm tiêu', kind: 'tram-bom' }));
    }
  }
  // nước không phủ lên nhà trạm bơm: khoét lỗ nhà (CW) vào mặt nước chứa nó
  for (const b of out.buildings) for (const w of out.waters) {
    if (b.rings[0].every(([x, y]) => pointInPolygon(x, y, [w.rings[0]]))) w.rings.push(b.rings[0].slice().reverse());
  }
  return out;
}
