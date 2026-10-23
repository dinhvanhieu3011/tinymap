// Lấp đầy chỗ trống: xếp nhà ống dọc mặt đường và nhà nhỏ trong ngõ ở những ô đất chưa có nhà, đường, nước, công viên.
// Đây là nhà ƯỚC TÍNH (source = 'gen'), không có trong OSM hay Open Buildings. Mật độ 0 = tắt hẳn.
import { Grid, distToSegment, ensureCCW, ringCentroid, bboxOf, hashSeed, rng } from './geo.js';

const RES = 1.2; // m mỗi ô raster (mặc định)

/** Độ phân giải raster thích ứng: khu lớn dùng ô to hơn để không vượt `maxCells` ô. */
export function resFor(bb, maxCells = 20e6, min = RES) {
  const area = Math.max(1, (bb[2] - bb[0] + 8) * (bb[3] - bb[1] + 8));
  return Math.max(min, Math.sqrt(area / maxCells));
}

export class Occupancy {
  constructor(bb, res = 1.2) {
    this.res = res;
    this.x0 = bb[0] - 4; this.y0 = bb[1] - 4;
    this.w = Math.ceil((bb[2] - bb[0] + 8) / this.res); this.h = Math.ceil((bb[3] - bb[1] + 8) / this.res);
    this.a = new Uint8Array(this.w * this.h).fill(1);
  }
  at(x, y) {
    const i = Math.floor((x - this.x0) / this.res), j = Math.floor((y - this.y0) / this.res);
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return 1;
    return this.a[j * this.w + i];
  }
  /** Tô đa giác (quét dòng). */
  fill(ring, v) {
    let ymin = Infinity, ymax = -Infinity;
    for (const p of ring) { ymin = Math.min(ymin, p[1]); ymax = Math.max(ymax, p[1]); }
    const j0 = Math.max(0, Math.floor((ymin - this.y0) / this.res)), j1 = Math.min(this.h - 1, Math.ceil((ymax - this.y0) / this.res));
    const xs = [];
    for (let j = j0; j <= j1; j++) {
      const y = this.y0 + (j + 0.5) * this.res;
      xs.length = 0;
      for (let k = 0, n = ring.length, m = n - 1; k < n; m = k++) {
        const a = ring[m], b = ring[k];
        if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k] - this.x0) / this.res - 0.5)), i1 = Math.min(this.w - 1, Math.floor((xs[k + 1] - this.x0) / this.res - 0.5));
        this.a.fill(v, j * this.w + i0, j * this.w + i1 + 1);
      }
    }
  }
  /** Tô dải quanh đoạn thẳng bán kính r. */
  stroke(a, b, r, v = 1) {
    const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - r - this.x0) / this.res)), i1 = Math.min(this.w - 1, Math.ceil((Math.max(a[0], b[0]) + r - this.x0) / this.res));
    const j0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - r - this.y0) / this.res)), j1 = Math.min(this.h - 1, Math.ceil((Math.max(a[1], b[1]) + r - this.y0) / this.res));
    for (let j = j0; j <= j1; j++) {
      const y = this.y0 + (j + 0.5) * this.res;
      for (let i = i0; i <= i1; i++) {
        const x = this.x0 + (i + 0.5) * this.res;
        if (distToSegment(x, y, a[0], a[1], b[0], b[1]) <= r) this.a[j * this.w + i] = v;
      }
    }
  }
  /** Hình chữ nhật có hướng: tâm c, trục u (dọc mặt tiền), n (chiều sâu), nửa kích thước hu, hn. */
  rectFree(c, u, n, hu, hn) {
    const st = this.res * 0.8;
    for (let du = -hu; du <= hu + 1e-6; du += Math.min(st, hu)) {
      for (let dn = -hn; dn <= hn + 1e-6; dn += Math.min(st, hn)) {
        if (this.at(c[0] + u[0] * du + n[0] * dn, c[1] + u[1] * du + n[1] * dn)) return false;
      }
    }
    return true;
  }
  markRect(c, u, n, hu, hn) {
    this.fill(rectCorners(c, u, n, hu, hn), 1);
  }
}

export function rectCorners(c, u, n, hu, hn) {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([su, sn]) => [c[0] + u[0] * hu * su + n[0] * hn * sn, c[1] + u[1] * hu * su + n[1] * hn * sn]);
}

const RANK = { motorway: 12, trunk: 11, primary: 10, secondary: 9, tertiary: 8, residential: 5, unclassified: 5, living_street: 4, road: 4, service: 3, pedestrian: 2 };
const FRONTAGE = new Set(['primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'road', 'service', 'pedestrian', 'primary_link', 'secondary_link', 'tertiary_link', 'trunk']);

/**
 * @param density 0..1 (0 = không thêm nhà)
 * @returns mảng nhà dạng giống nhà OSM, source = 'gen'
 */
export function generateInfill({ osm, buildings, areaRing, seed, density = 0.7, allowRings = null, blockRings = null }) {
  if (density <= 0.01) return [];
  const r = rng(seed ^ 0x51ed270b);
  const res = resFor(bboxOf(areaRing));
  const occ = new Occupancy(bboxOf(areaRing), res);
  if (allowRings) {
    // có bản đồ quy hoạch: chỉ lấp trong các lô đất ở, rồi cắt theo khu vẽ
    for (const ring of allowRings) occ.fill(ring, 0);
    const outside = new Occupancy(bboxOf(areaRing), res);
    outside.fill(areaRing, 0);
    for (let k = 0; k < occ.a.length; k++) occ.a[k] |= outside.a[k];
  } else occ.fill(areaRing, 0);

  // vật cản: nhà có sẵn, đường, ray, nước, mảng xanh
  for (const b of buildings) { occ.fill(b.rings[0], 1); const ring = b.rings[0]; for (let i = 0; i < ring.length; i++) occ.stroke(ring[i], ring[(i + 1) % ring.length], 0.35); }
  for (const rd of osm.roads) {
    const rr = rd.width / 2 + (rd.path ? 0.25 : 0.45);
    for (let i = 1; i < rd.pts.length; i++) occ.stroke(rd.pts[i - 1], rd.pts[i], rr);
  }
  for (const rl of osm.rails) for (let i = 1; i < rl.pts.length; i++) occ.stroke(rl.pts[i - 1], rl.pts[i], rl.width / 2 + 1.5);
  for (const w of osm.waterAreas) occ.fill(w.rings[0], 1);
  for (const l of osm.waterLines) for (let i = 1; i < l.pts.length; i++) occ.stroke(l.pts[i - 1], l.pts[i], l.width / 2 + 3);
  for (const g of osm.greens) if (g.kind !== 'farm' && g.kind !== 'paved') occ.fill(g.rings[0], 1);
  if (blockRings) for (const rg of blockRings) occ.fill(rg, 1);
  for (const bar of osm.barriers) for (let i = 1; i < bar.pts.length; i++) occ.stroke(bar.pts[i - 1], bar.pts[i], 0.6);

  // chỉ mục đoạn đường để biết hướng mặt tiền ở trong ngõ
  const segGrid = new Grid(50);
  for (const rd of osm.roads) for (let i = 1; i < rd.pts.length; i++) {
    const a = rd.pts[i - 1], b = rd.pts[i];
    segGrid.insert({ a, b }, [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]);
  }

  const out = [];
  const MAX = 9000;
  const f = 3.2;
  const add = (c, u, n, hu, hn, levels) => {
    const ring = ensureCCW(rectCorners(c, u, n, hu, hn));
    const id = out.length;
    const height = levels * f + 0.6;
    out.push({
      id: 'gen/' + id, source: 'gen', rings: [ring], c: ringCentroid(ring), area: 4 * hu * hn, bbox: bboxOf(ring),
      seed: hashSeed('gen' + seed + ':' + id), height, minHeight: 0, levels, estimated: true, type: 'house',
      color: null, roofColor: null, roofShape: null, name: '',
    });
  };

  // 1) Nhà ống mặt đường, ưu tiên đường lớn
  const roads = osm.roads.filter(rd => FRONTAGE.has(rd.kind) && !(rd.layer > 0)).sort((a, b) => (RANK[b.kind] || 0) - (RANK[a.kind] || 0));
  for (const rd of roads) {
    const big = (RANK[rd.kind] || 0) >= 8;
    const hw = rd.width / 2;
    const setback = hw + (hw >= 2.75 ? 0.5 : 0.8);
    for (let i = 1; i < rd.pts.length && out.length < MAX; i++) {
      const a = rd.pts[i - 1], b = rd.pts[i];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 6) continue;
      const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      for (const side of [1, -1]) {
        const n = [-u[1] * side, u[0] * side];
        let s = r() * 2;
        while (s < L - 3 && out.length < MAX) {
          let w = 3.6 + r() * 2.6;
          if (big && r() < 0.18) w = 8 + r() * 6;
          let d = big ? 12 + r() * 10 : (rd.kind === 'service' || rd.kind === 'pedestrian' ? 7 + r() * 5 : 9 + r() * 8);
          if (s + w > L) break;
          if (r() > density) { s += w + 0.4; continue; }
          let placed = false;
          for (const k of [1, 0.65, 0.42]) {
            const dd = d * k;
            if (dd < 5) break;
            const c = [a[0] + u[0] * (s + w / 2) + n[0] * (setback + dd / 2), a[1] + u[1] * (s + w / 2) + n[1] * (setback + dd / 2)];
            if (occ.rectFree(c, u, n, w / 2, dd / 2)) {
              const lv = big ? 4 + Math.floor(r() * (r() < 0.15 ? 9 : 4)) : rd.kind === 'service' ? 2 + Math.floor(r() * 3) : 3 + Math.floor(r() * 4);
              add(c, u, n, w / 2, dd / 2, lv);
              occ.markRect(c, u, n, w / 2 + 0.12, dd / 2 + 0.12);
              placed = true;
              break;
            }
          }
          s += placed ? w + (r() < 0.07 ? 2.2 + r() * 1.5 : 0.15 + r() * 0.3) : 1.2;
        }
      }
    }
  }

  // 2) Nhà trong ngõ: lấp các khoảng trống lớn còn lại, quay theo đường gần nhất
  const bb = bboxOf(areaRing);
  const step = 7;
  for (let gx = bb[0]; gx < bb[2] && out.length < MAX; gx += step) {
    for (let gy = bb[1]; gy < bb[3] && out.length < MAX; gy += step) {
      if (r() > density * 0.9) continue;
      const p = [gx + r() * step, gy + r() * step];
      if (occ.at(p[0], p[1])) continue;
      let best = null, bd = 90;
      for (const sg of segGrid.query([p[0] - 90, p[1] - 90, p[0] + 90, p[1] + 90])) {
        const dd = distToSegment(p[0], p[1], sg.a[0], sg.a[1], sg.b[0], sg.b[1]);
        if (dd < bd) { bd = dd; best = sg; }
      }
      let u = [1, 0];
      if (best) { const L = Math.hypot(best.b[0] - best.a[0], best.b[1] - best.a[1]) || 1; u = [(best.b[0] - best.a[0]) / L, (best.b[1] - best.a[1]) / L]; }
      const n = [-u[1], u[0]];
      for (const k of [1, 0.7, 0.5]) {
        const hu = (4.5 + r() * 4) * k / 2, hn = (7 + r() * 8) * k / 2;
        if (hu < 1.6) break;
        if (occ.rectFree(p, u, n, hu, hn)) {
          add(p, u, n, hu, hn, 2 + Math.floor(r() * 3));
          occ.markRect(p, u, n, hu + 0.7, hn + 0.7); // chừa lối ngõ nhỏ
          break;
        }
      }
    }
  }
  return out;
}
