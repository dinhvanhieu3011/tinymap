// Xe chạy trên mạng đường OSM (đi bên phải), mật độ và mức ùn mô phỏng theo giờ trong ngày.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pointInPolygon, hashSeed, rng } from '../geo.js';
import { vehicleMaterial } from './materials.js';

const SPEED = { motorway: 22, trunk: 17, primary: 13, secondary: 12, tertiary: 10, motorway_link: 12, trunk_link: 11, primary_link: 10, secondary_link: 9, tertiary_link: 8, residential: 7, unclassified: 7, living_street: 4, service: 4, road: 6, busway: 10 };
const WEIGHT = { motorway: 6, trunk: 5, primary: 5, secondary: 4, tertiary: 3, residential: 1.4, unclassified: 1.2, living_street: 0.5, service: 0.35, road: 1, busway: 1 };
const BIG = new Set(['motorway', 'trunk', 'primary', 'secondary', 'motorway_link', 'trunk_link', 'primary_link']);

/** Nhịp giao thông 0..1 theo giờ (giờ cao điểm 7–8h và 17–18h). */
export function rush(h) {
  const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const day = ss(5.2, 7.6, h) * (1 - ss(20.5, 23.8, h));
  const v = 0.08 + 0.52 * day + 0.42 * Math.exp(-(((h - 7.7) / 1.0) ** 2)) + 0.46 * Math.exp(-(((h - 17.7) / 1.25) ** 2));
  return Math.min(1, v);
}

/** Mức ùn 0..1 của một tuyến đường lúc h giờ. */
export function congestion(road, h) {
  let k = BIG.has(road.kind) ? 1 : road.kind === 'tertiary' ? 0.75 : 0.45;
  if (road.planned) k *= 0.45; // đường quy hoạch trong khu công nghiệp: rộng, ít kẹt
  const noise = (hashSeed('cg' + road.id) % 1000) / 1000 - 0.5;
  const peak = Math.exp(-(((h - 7.8) / 0.9) ** 2)) + Math.exp(-(((h - 17.8) / 1.1) ** 2));
  return Math.max(0, Math.min(1, k * (0.15 + 0.75 * peak + 0.25 * rush(h)) + noise * 0.45));
}

function box(w, h, d, x, y, z, color, lamp = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  const n = g.attributes.position.count;
  const c = new THREE.Color(color);
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(n).fill(0).flatMap(() => [c.r, c.g, c.b]), 3));
  g.setAttribute('aLamp', new THREE.Float32BufferAttribute(new Array(n).fill(lamp), 1));
  return g;
}
export function models() {
  const car = mergeGeometries([
    box(4.2, 0.85, 1.8, 0, 0.6, 0, '#ffffff'),
    box(2.3, 0.7, 1.62, -0.25, 1.35, 0, '#3a4048'),
    box(0.08, 0.22, 0.42, 2.11, 0.75, 0.58, '#ffffff', 1), box(0.08, 0.22, 0.42, 2.11, 0.75, -0.58, '#ffffff', 1),
    box(0.08, 0.2, 0.4, -2.11, 0.8, 0.6, '#ffffff', 2), box(0.08, 0.2, 0.4, -2.11, 0.8, -0.6, '#ffffff', 2),
  ]);
  const moto = mergeGeometries([
    box(1.8, 0.55, 0.42, 0, 0.62, 0, '#ffffff'),
    box(0.5, 0.85, 0.48, -0.15, 1.35, 0, '#6a7280'),
    box(0.34, 0.3, 0.36, -0.15, 1.92, 0, '#e8e8e8'),
    box(0.08, 0.16, 0.2, 0.91, 0.95, 0, '#ffffff', 1), box(0.08, 0.14, 0.18, -0.91, 0.8, 0, '#ffffff', 2),
  ]);
  const bus = mergeGeometries([
    box(11, 2.4, 2.5, 0, 1.6, 0, '#ffffff'),
    box(10.4, 0.9, 2.56, 0, 2.15, 0, '#2d3440'),
    box(0.08, 0.3, 0.5, 5.51, 0.8, 0.85, '#ffffff', 1), box(0.08, 0.3, 0.5, 5.51, 0.8, -0.85, '#ffffff', 1),
    box(0.08, 0.3, 0.4, -5.51, 0.9, 0.9, '#ffffff', 2), box(0.08, 0.3, 0.4, -5.51, 0.9, -0.9, '#ffffff', 2),
  ]);
  const truck = mergeGeometries([
    box(2.0, 2.2, 2.3, 2.7, 1.5, 0, '#ffffff'),
    box(5.2, 2.6, 2.4, -1.1, 1.75, 0, '#d8d4cc'),
    box(0.08, 0.3, 0.45, 3.71, 0.9, 0.8, '#ffffff', 1), box(0.08, 0.3, 0.45, 3.71, 0.9, -0.8, '#ffffff', 1),
    box(0.08, 0.3, 0.4, -3.71, 0.9, 0.85, '#ffffff', 2), box(0.08, 0.3, 0.4, -3.71, 0.9, -0.85, '#ffffff', 2),
  ]);
  // đầu kéo + rơ-moóc chở container 40 feet (container màu theo hãng tàu, đầu kéo cùng tông)
  const container = mergeGeometries([
    box(2.4, 2.5, 2.45, 6.2, 1.75, 0, '#f2f2f2'),
    box(0.6, 1.1, 2.4, 4.75, 2.1, 0, '#d0d0d0'),
    box(13.2, 0.45, 2.3, -0.9, 0.95, 0, '#3a3d42'),
    box(12.2, 2.6, 2.44, -1.2, 2.5, 0, '#ffffff'),
    box(0.08, 0.3, 0.45, 7.41, 1.0, 0.85, '#ffffff', 1), box(0.08, 0.3, 0.45, 7.41, 1.0, -0.85, '#ffffff', 1),
    box(0.08, 0.25, 0.35, -7.31, 0.95, 0.95, '#ffffff', 2), box(0.08, 0.25, 0.35, -7.31, 0.95, -0.95, '#ffffff', 2),
  ]);
  return { car, moto, bus, truck, container };
}

const COLORS = {
  car: ['#f2f2f0', '#c9ccd1', '#2b2d31', '#b8322b', '#2f5f9e', '#7b8088', '#e8e3d6', '#1f4f3f'],
  moto: ['#d63a32', '#1f6fd1', '#222326', '#f0f0ee', '#e0a12a', '#3b9a5a', '#8b5cc4', '#b0b6bd'],
  bus: ['#e8c33a', '#2f9e6a', '#2a7fc1'],
  truck: ['#3a6ea5', '#e2e2e2', '#c0392b', '#4c7a3b'],
  container: ['#2f6db3', '#c0392b', '#e07b24', '#2e8b57', '#8a8f96', '#6b3fa0', '#d9b33a', '#1f9aa6'],
};
const CAP = { moto: 1400, car: 900, bus: 60, truck: 420, container: 320 };
const LEN = { moto: 1.8, car: 4.2, bus: 11, truck: 7.3, container: 15 };
// tỉ lệ loại xe: phố thường vs khu công nghiệp (nhiều xe tải, container)
const SHARE = {
  city: { moto: 0.6, car: 0.32, bus: 0.035, truck: 0.045, container: 0 },
  industrial: { moto: 0.34, car: 0.24, bus: 0.03, truck: 0.22, container: 0.17 },
};

export class Traffic {
  constructor(network, areaRing, seed, profile = 'city') {
    this.profile = SHARE[profile] ? profile : 'city';
    this.areaPoly = [areaRing];
    this.r = rng(seed);
    this.group = new THREE.Group();
    this.buildGraph(network);
    const mats = vehicleMaterial();
    const geos = models();
    this.meshes = {};
    this.pool = {};
    for (const type of Object.keys(CAP)) {
      const mesh = new THREE.InstancedMesh(geos[type], mats, CAP[type]);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      const c = new THREE.Color();
      for (let i = 0; i < CAP[type]; i++) { c.set(COLORS[type][Math.floor(this.r() * COLORS[type].length)]); mesh.setColorAt(i, c); }
      mesh.instanceColor.needsUpdate = true;
      this.meshes[type] = mesh;
      this.pool[type] = [];
      this.group.add(mesh);
    }
    this.hour = 12;
    this.speedMul = 1;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._p = new THREE.Vector3(); this._s = new THREE.Vector3(1, 1, 1); this._up = new THREE.Vector3(0, 1, 0);
  }

  buildGraph(network) {
    const uses = new Map();
    for (const rd of network) for (const nd of new Set(rd.nodes)) if (nd != null) uses.set(nd, (uses.get(nd) || 0) + 1);
    this.edges = [];
    this.adj = new Map();
    let lenInside = 0;
    for (const rd of network) {
      const n = rd.pts.length;
      let start = 0;
      for (let i = 1; i < n; i++) {
        const nd = rd.nodes[i];
        if (i === n - 1 || (nd != null && uses.get(nd) > 1)) {
          const pts = rd.pts.slice(start, i + 1), ys = rd.ys.slice(start, i + 1);
          const cum = [0];
          for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
          const L = cum[cum.length - 1];
          if (L > 0.5) {
            const e = {
              id: this.edges.length, road: rd, pts, ys, cum, L, hw: rd.width / 2, oneway: rd.oneway, kind: rd.kind,
              a: rd.nodes[start] ?? `r${rd.id}:${start}`, b: rd.nodes[i] ?? `r${rd.id}:${i}`, cong: 0,
            };
            this.edges.push(e);
            for (const [node, atStart] of [[e.a, true], [e.b, false]]) {
              if (!this.adj.has(node)) this.adj.set(node, []);
              this.adj.get(node).push({ e, atStart });
            }
            const mid = pts[Math.floor(pts.length / 2)];
            if (pointInPolygon(mid[0], mid[1], this.areaPoly)) lenInside += L;
          }
          start = i;
        }
      }
    }
    this.lenInsideKm = lenInside / 1000;
    // trọng số chọn đoạn khi sinh xe mới
    this.cumW = [];
    let acc = 0;
    for (const e of this.edges) { acc += e.L * (WEIGHT[e.kind] || 1); this.cumW.push(acc); }
    this.totalW = acc;
  }

  setHour(h) {
    this.hour = h;
    for (const e of this.edges) e.cong = congestion(e.road, h);
    if (!this.edges.length) return 0;
    const perKm = this.profile === 'industrial' ? 34 : 75;
    const target = Math.round(Math.min(2800, Math.max(12, this.lenInsideKm * perKm * rush(h))));
    const share = SHARE[this.profile];
    for (const type of Object.keys(CAP)) {
      const want = Math.min(CAP[type], Math.round(target * share[type]));
      const pool = this.pool[type];
      while (pool.length < want) { const v = this.spawn(type); if (!v) break; pool.push(v); }
      if (pool.length > want) pool.length = want;
      this.meshes[type].count = pool.length;
    }
    return this.count();
  }

  count() { return Object.values(this.pool).reduce((s, p) => s + p.length, 0); }
  avgSpeedRatio() {
    let s = 0, n = 0;
    for (const e of this.edges) { if (!BIG.has(e.kind) && e.kind !== 'tertiary') continue; s += 1 - 0.75 * e.cong; n++; }
    return n ? s / n : 1;
  }

  pickEdge() {
    const x = this.r() * this.totalW;
    let lo = 0, hi = this.cumW.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.cumW[mid] < x) lo = mid + 1; else hi = mid; }
    return this.edges[lo];
  }

  spawn(type) {
    for (let tries = 0; tries < 12; tries++) {
      const e = this.pickEdge();
      if (!e) return null;
      if ((type === 'bus' || type === 'truck' || type === 'container') && !BIG.has(e.kind) && e.kind !== 'tertiary' && this.r() < 0.85) continue;
      const s = this.r() * e.L;
      const dir = e.oneway ? 1 : this.r() < 0.5 ? 1 : -1;
      const v = { type, e, s, dir, lane: 0, speed: 0, var: 0.8 + this.r() * 0.4, out: 0 };
      this.setLane(v);
      const p = this.posAt(v);
      if (pointInPolygon(p.x, p.y, this.areaPoly)) return v;
    }
    return null;
  }

  setLane(v) {
    const hw = v.e.hw, r = this.r();
    if (v.e.oneway) v.lane = (r - 0.5) * 1.2 * Math.max(0, hw - 1.2);
    else if (v.type === 'moto') v.lane = hw * (0.55 + r * 0.33);
    else v.lane = Math.max(1.0, hw * (0.3 + r * 0.25));
  }

  posAt(v) {
    const e = v.e, cum = e.cum;
    const s = Math.max(0, Math.min(e.L, v.s));
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
    const a = e.pts[lo], b = e.pts[hi];
    const segL = cum[hi] - cum[lo] || 1;
    const t = (s - cum[lo]) / segL;
    let dx = (b[0] - a[0]) / segL, dy = (b[1] - a[1]) / segL;
    if (v.dir < 0) { dx = -dx; dy = -dy; }
    // bên phải hướng đi: (dy, -dx)
    const x = a[0] + (b[0] - a[0]) * t + dy * v.lane;
    const y = a[1] + (b[1] - a[1]) * t - dx * v.lane;
    const h = e.ys[lo] + (e.ys[hi] - e.ys[lo]) * t;
    return { x, y, h, dx, dy };
  }

  next(v) {
    const node = v.dir > 0 ? v.e.b : v.e.a;
    const opts = (this.adj.get(node) || []).filter(o => o.e !== v.e && (o.atStart || !o.e.oneway));
    if (!opts.length) {
      if (!v.e.oneway) { v.dir = -v.dir; v.s = v.dir > 0 ? 0 : v.e.L; return true; }
      return false;
    }
    let tot = 0;
    const w = opts.map(o => { const k = (WEIGHT[o.e.kind] || 1) + 0.6; tot += k; return k; });
    let x = this.r() * tot, k = 0;
    while (k < opts.length - 1 && (x -= w[k]) > 0) k++;
    const o = opts[k];
    v.e = o.e; v.dir = o.atStart ? 1 : -1; v.s = o.atStart ? 0 : o.e.L;
    this.setLane(v);
    return true;
  }

  update(dt) {
    dt = Math.min(dt, 0.1) * this.speedMul;
    const m = this._m, q = this._q, p = this._p;
    for (const type of Object.keys(this.pool)) {
      const pool = this.pool[type], mesh = this.meshes[type];
      for (let i = 0; i < pool.length; i++) {
        let v = pool[i];
        const base = (SPEED[v.e.kind] || 7) * (type === 'container' ? 0.7 : type === 'bus' || type === 'truck' ? 0.8 : 1);
        const sp = base * v.var * (1 - 0.78 * v.e.cong) * 0.9;
        v.s += sp * dt * v.dir;
        if (v.s > v.e.L || v.s < 0) {
          const over = v.s > v.e.L ? v.s - v.e.L : -v.s;
          if (!this.next(v)) { const nv = this.spawn(type); if (nv) pool[i] = v = nv; else continue; }
          else v.s += over * v.dir;
        }
        const pos = this.posAt(v);
        if (!pointInPolygon(pos.x, pos.y, this.areaPoly)) {
          const nv = this.spawn(type);
          if (nv) { pool[i] = v = nv; }
          continue;
        }
        q.setFromAxisAngle(this._up, Math.atan2(pos.dy, pos.dx));
        p.set(pos.x, pos.h, -pos.y);
        m.compose(p, q, this._s);
        mesh.setMatrixAt(i, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

export { LEN };
