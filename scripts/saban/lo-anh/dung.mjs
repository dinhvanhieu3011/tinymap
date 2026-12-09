// Dựng GLB "theo ảnh" cho một lô từ bản khoanh (spec JSON, mét cục bộ quanh trọng tâm lô, x Đông, y Bắc):
//   - khối nhà đùn đứng theo vành khoanh (mái phẳng hoặc dốc hai mái theo cạnh dài), tường + mái màu lấy từ ảnh hoặc spec;
//   - bể tròn / bể chữ nhật có thành + mặt nước; hồ / ao (mặt nước âm + bờ); sân bê tông, cỏ, bãi xe (mặt phẳng);
//   - ghép phần của mẫu GLB có sẵn (vd. một dây chuyền xử lý của trạm XLNT) bằng phép đặt (dx, dy, xoay°, tiLe) — giữ nguyên hình.
// Gốc GLB ra = trọng tâm lô (điểm đặt), +X Đông, −Z Bắc, Y lên — đặt trên sa bàn với xoay 0, tiLe 1 (như mẫu khớp lô).
//
// spec = { ma, ten, nen?: 'co'|'san'|null, rao?: true, khoi: [ { ten, kieu, vanh?: [[x,y]…], hcn?: [cx, cy, dai, rong, gocDo],
//          tron?: [cx, cy, r], cao?, mai?: 'phang'|'doc', doc?, mau?, mauTuong?, nuoc?, sau? } … ],
//          ghep?: [ { mau: 'đường dẫn GLB', nut: ['treatment_train_A', …], dat: [dx, dy, xoayDo, tiLe], goc?: [px, py] } ] }
// kieu: nha | be_tron | be | ho | san | co | bai_xe | duong | mai_che
import fs from 'node:fs/promises';
import * as THREE from 'three';
import polygonClipping from 'polygon-clipping';
import { Document, getBounds } from '@gltf-transform/core';
import { copyToDocument, prune, dedup, weld } from '@gltf-transform/functions';
import { getIO, hexToFactor } from '../fit-template.mjs';

const D2R = Math.PI / 180;
const MAU = { nha: '#d9d9d6', be_tron: '#bcbcb4', be: '#bcbcb4', ho: '#3f6b5a', san: '#a3a29c', co: '#6f9a4f', bai_xe: '#8d8d88', duong: '#5f6163', mai_che: '#c9ccd0' };

/** Vành (cục bộ) của một khối spec. */
export function vanhKhoi(k) {
  if (k.vanh) return k.vanh.map(p => [p[0], p[1]]);
  if (k.hcn) {
    const [cx, cy, a, b, g = 0] = k.hcn, c = Math.cos(g * D2R), s = Math.sin(g * D2R);
    return [[-a / 2, -b / 2], [a / 2, -b / 2], [a / 2, b / 2], [-a / 2, b / 2]].map(([u, v]) => [cx + u * c - v * s, cy + u * s + v * c]);
  }
  if (k.tron) { const [cx, cy, r] = k.tron, n = Math.max(24, Math.round(r * 3)); return Array.from({ length: n }, (_, i) => [cx + r * Math.cos(2 * Math.PI * i / n), cy + r * Math.sin(2 * Math.PI * i / n)]); }
  throw new Error(`khối ${k.ten}: thiếu vanh/hcn/tron`);
}
/** Toạ độ spec theo trục lô (u, v) → cục bộ (x Đông, y Bắc): spec.truc = góc trục u (độ, ngược kim đồng hồ từ Đông). */
export function xoayTruc(truc = 0) {
  const c = Math.cos(truc * D2R), s = Math.sin(truc * D2R);
  return ([u, v]) => [u * c - v * s, u * s + v * c];
}
/** Spec → khối có `vanh` ở cục bộ (x, y) (bể có `cau` cũng đổi). */
export function chuanHoa(spec) {
  const X = xoayTruc(spec.truc || 0);
  return (spec.khoi || []).map(k => {
    const v = vanhKhoi(k).map(X);
    const out = { ...k, vanh: v, hcn: undefined, tron: undefined };
    if (k.cau) { const a = X([k.cau[0], k.cau[1]]), b = X([k.cau[2], k.cau[3]]); out.cau = [...a, ...b]; }
    return out;
  });
}
/** Mọi vành (để vẽ kiểm) → [{ ring, mau, ten }] — cục bộ (x, y). */
export function vanhSpec(spec) {
  const out = chuanHoa(spec).map(k => ({ ring: k.vanh, mau: k.kieu === 'nha' || k.kieu === 'mai_che' ? '#ffe000' : k.kieu === 'ho' || k.kieu?.startsWith('be') ? '#40c4ff' : '#b2ff59', ten: k.ten }));
  for (const g of spec.ghepVanh || []) out.push({ ring: g, mau: '#ff80ff', ten: 'ghép' });
  return out;
}

const trong = (p, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > p[1]) !== (r[j][1] > p[1]) && p[0] < (r[j][0] - r[i][0]) * (p[1] - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
const area = r => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return a / 2; };
const ccw = r => (area(r) < 0 ? r.slice().reverse() : r);

/** Bộ gom hình học theo vật liệu. */
class Gom {
  constructor() { this.m = new Map(); }
  g(mat) { if (!this.m.has(mat)) this.m.set(mat, { pos: [], nor: [], idx: [] }); return this.m.get(mat); }
  tri(mat, a, b, c) {
    const G = this.g(mat), n = new THREE.Vector3().subVectors(new THREE.Vector3(...b), new THREE.Vector3(...a)).cross(new THREE.Vector3().subVectors(new THREE.Vector3(...c), new THREE.Vector3(...a))).normalize();
    const o = G.pos.length / 3; G.pos.push(...a, ...b, ...c); G.nor.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z); G.idx.push(o, o + 1, o + 2);
  }
  quad(mat, a, b, c, d) { this.tri(mat, a, b, c); this.tri(mat, a, c, d); }
  /** đa giác phẳng (cục bộ, CCW) ở cao y, mặt lên (lỗ tuỳ chọn) */
  flat(mat, ring, y, holes = []) {
    const r = ccw(ring), hs = holes.map(h => (area(h) > 0 ? h.slice().reverse() : h));
    const tris = THREE.ShapeUtils.triangulateShape(r.map(p => new THREE.Vector2(...p)), hs.map(h => h.map(p => new THREE.Vector2(...p))));
    const all = [...r, ...hs.flat()], P = all.map(([x, yy]) => [x, y, -yy]);
    for (const [a, b, c] of tris) {
      const A = all[a], B = all[b], C = all[c];
      if ((B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]) > 0) this.tri(mat, P[a], P[b], P[c]); else this.tri(mat, P[a], P[c], P[b]);
    }
  }
  /** tường đứng quanh vành từ y0 tới y1 (mặt ra ngoài; inner=true: mặt vào trong) */
  walls(mat, ring, y0, y1, inner = false) {
    const r = ccw(ring);
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      const A0 = [a[0], y0, -a[1]], B0 = [b[0], y0, -b[1]], B1 = [b[0], y1, -b[1]], A1 = [a[0], y1, -a[1]];
      if (inner) this.quad(mat, B0, A0, A1, B1); else this.quad(mat, A0, B0, B1, A1);
    }
  }
}

/** Co/giãn vành đều d (m) — dời đỉnh theo phân giác (đủ cho vành lồi/gần lồi). */
function offset(ring, d) {
  const r = ccw(ring), n = r.length, out = [];
  for (let i = 0; i < n; i++) {
    const p = r[(i - 1 + n) % n], c = r[i], q = r[(i + 1) % n];
    const e1 = [c[0] - p[0], c[1] - p[1]], e2 = [q[0] - c[0], q[1] - c[1]];
    const l1 = Math.hypot(...e1) || 1, l2 = Math.hypot(...e2) || 1;
    const n1 = [e1[1] / l1, -e1[0] / l1], n2 = [e2[1] / l2, -e2[0] / l2]; // phải = ngoài (CCW)
    const m = [n1[0] + n2[0], n1[1] + n2[1]], ml = Math.hypot(...m) || 1, cos = (m[0] * n1[0] + m[1] * n1[1]) / ml;
    const k = d / Math.max(0.3, cos);
    out.push([c[0] + m[0] / ml * k, c[1] + m[1] / ml * k]);
  }
  return out;
}

/** Hình chữ nhật bao xoay nhỏ nhất của vành (để làm mái dốc): { c, u (trục dài), v, a (dài), b (rộng) }. */
function obb(ring) {
  let best = null;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L < 1e-6) continue;
    const u = [(q[0] - p[0]) / L, (q[1] - p[1]) / L], v = [-u[1], u[0]];
    const su = ring.map(r => r[0] * u[0] + r[1] * u[1]), sv = ring.map(r => r[0] * v[0] + r[1] * v[1]);
    const a = Math.max(...su) - Math.min(...su), b = Math.max(...sv) - Math.min(...sv);
    if (!best || a * b < best.A) best = { A: a * b, u, v, u0: Math.min(...su), u1: Math.max(...su), v0: Math.min(...sv), v1: Math.max(...sv) };
  }
  // trục u = cạnh dài: đổi (u, v) → (v, −u) — toạ độ chiếu: su' = sv, sv' = −su
  if (best.u1 - best.u0 < best.v1 - best.v0) best = { ...best, u: best.v, v: [-best.u[0], -best.u[1]], u0: best.v0, u1: best.v1, v0: -best.u1, v1: -best.u0 };
  return best;
}

function khoiNha(G, k, mats) {
  const ring = ccw(vanhKhoi(k)), h = k.cao ?? 10;
  const tuong = mats(k.mauTuong || k.mau || MAU.nha, 'tuong'), mai = mats(k.mau || MAU.nha, 'mai');
  G.walls(tuong, ring, 0, h);
  if (k.mai === 'doc' && ring.length === 4 && Math.abs(area(ring)) >= 0.97 * obb(ring).A) {
    // dốc hai mái theo trục dài, đỉnh nâng doc×nửa rộng
    const B = obb(ring), rise = (k.doc ?? 0.1) * (B.v1 - B.v0) / 2;
    const P = (su, sv) => [B.u[0] * su + B.v[0] * sv, B.u[1] * su + B.v[1] * sv];
    const vm = (B.v0 + B.v1) / 2;
    const a0 = P(B.u0, B.v0), a1 = P(B.u1, B.v0), b0 = P(B.u0, vm), b1 = P(B.u1, vm), c0 = P(B.u0, B.v1), c1 = P(B.u1, B.v1);
    const Y = (p, y) => [p[0], y, -p[1]];
    G.quad(mai, Y(a0, h), Y(a1, h), Y(b1, h + rise), Y(b0, h + rise));
    G.quad(mai, Y(b0, h + rise), Y(b1, h + rise), Y(c1, h), Y(c0, h));
    G.tri(tuong, Y(a0, h), Y(b0, h + rise), Y(c0, h)); G.tri(tuong, Y(a1, h), Y(c1, h), Y(b1, h + rise));
    // tam giác hồi đúng chiều: kiểm pháp tuyến không cần (vật liệu hai mặt)
  } else {
    G.flat(mai, ring, h);
    if (k.tuongMai !== false && h >= 4) { const inner = offset(ring, -0.4); G.walls(tuong, ring, h, h + 0.8); G.walls(tuong, inner, h, h + 0.8, true); G.flat(tuong, ring, h + 0.8, [inner]); G.flat(mai, inner, h + 0.05); }
  }
}

function khoiBe(G, k, mats) {
  const ring = ccw(vanhKhoi(k)), h = k.cao ?? 3, t = k.day ?? 0.4;
  const thanh = mats(k.mauTuong || '#b8b8b0', 'tuong'), nuoc = mats(k.nuoc || '#3d6b4f', 'nuoc');
  const inner = offset(ring, -t);
  G.walls(thanh, ring, 0, h); G.walls(thanh, inner, 0, h, true);
  G.flat(thanh, ring, h, [inner]);
  G.flat(nuoc, inner, h - (k.mucNuoc ?? 0.5));
  if (k.cau) { const [x0, y0, x1, y1] = k.cau; const L = Math.hypot(x1 - x0, y1 - y0), u = [(x1 - x0) / L, (y1 - y0) / L], n = [-u[1] * 0.8, u[0] * 0.8];
    G.flat(mats('#7a7d80', 'thep'), [[x0 + n[0], y0 + n[1]], [x1 + n[0], y1 + n[1]], [x1 - n[0], y1 - n[1]], [x0 - n[0], y0 - n[1]]], h + 0.6); }
}

function khoiHo(G, k, mats) {
  const ring = ccw(vanhKhoi(k)), sau = k.sau ?? 1.2;
  const bo = mats(k.mauBo || '#9a9a8e', 'bo'), nuoc = mats(k.nuoc || MAU.ho, 'nuoc');
  const inner = offset(ring, -(k.bo ?? 1.0));
  G.flat(bo, ring, 0.15, [inner]);
  G.walls(bo, inner, -sau, 0.15, true);
  G.flat(nuoc, inner, -0.35);
}

/**
 * spec → GLB (Buffer). opts.mauTuAnh(ring) → '#rrggbb' | null (màu mái từ ảnh, dùng khi khối không ghi mau và mauAnh !== false).
 * lotLocal: vành lô (cục bộ quanh trọng tâm) — nền cỏ/sân theo lô co 0,5 m nếu spec.nen.
 */
export async function dungGlb(spec, lotLocal, opts = {}) {
  const io = await getIO();
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene('lo');
  const root = doc.createNode(`lo_${spec.ma}`).setExtras({ lo: spec.ma, ten: spec.ten || '', nguon: 'khoanh-tu-anh', anh: spec.anh || 'Esri World Imagery z18', ghiChu: spec.ghiChu || '' });
  scene.addChild(root);
  const matCache = new Map();
  const mats = (hex, kind) => {
    const key = hex + kind;
    if (!matCache.has(key)) matCache.set(key, doc.createMaterial(`${kind}_${hex.slice(1)}`).setBaseColorFactor(hexToFactor(hex)).setRoughnessFactor(kind === 'nuoc' ? 0.15 : 0.9).setMetallicFactor(kind === 'thep' ? 0.4 : 0).setDoubleSided(true));
    return matCache.get(key);
  };
  const emit = (G, name, parent, extras) => {
    const mesh = doc.createMesh(name);
    for (const [mat, g] of G.m) {
      if (!g.idx.length) continue;
      mesh.addPrimitive(doc.createPrimitive()
        .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(g.pos)).setBuffer(buffer))
        .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(g.nor)).setBuffer(buffer))
        .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(g.idx)).setBuffer(buffer)).setMaterial(mat));
    }
    if (!mesh.listPrimitives().length) { mesh.dispose(); return null; }
    const n = doc.createNode(name).setMesh(mesh); if (extras) n.setExtras(extras); parent.addChild(n); return n;
  };
  const site = doc.createNode('site'); root.addChild(site);
  const nha = doc.createNode('buildings'); root.addChild(nha);
  let khoi = chuanHoa(spec);
  // khối nhà/bể không được lấn ra lô bên cạnh: cắt theo ranh lô (catRanh: false để tắt); nằm hẳn ngoài (< 15 % trong lô) thì bỏ
  if (lotLocal) {
    const cl = r => [...r, r[0]], A = r => Math.abs(area(r));
    khoi = khoi.flatMap(k => {
      if (k.catRanh === false || !(k.kieu === 'nha' || k.kieu === 'mai_che' || k.kieu?.startsWith('be') || k.kieu === 'ho')) return [k];
      const parts = polygonClipping.intersection([[cl(k.vanh)]], [[cl(lotLocal)]]).map(p => p[0].slice(0, -1));
      const tot = parts.reduce((m, r) => m + A(r), 0);
      if (tot < 0.15 * A(k.vanh) || tot < 12) return [];
      if (tot > 0.999 * A(k.vanh)) return [k];
      const best = parts.reduce((a, b) => (A(b) > A(a) ? b : a));
      return [{ ...k, vanh: best, cat: true }];
    });
  }
  if (spec.nen && lotLocal) { const G = new Gom(); G.flat(mats(spec.nen === 'san' ? MAU.san : MAU.co, 'nen'), offset(lotLocal, -0.5), 0.04, khoi.filter(k => k.kieu === 'ho').map(k => k.vanh)); emit(G, 'ground', site, { nguon: 'khoanh-tu-anh' }); }
  const Y = { co: 0.06, san: 0.08, bai_xe: 0.09, duong: 0.1 };
  for (const [i, k] of khoi.entries()) {
    const G = new Gom();
    const ten = (k.ten || `${k.kieu}_${i + 1}`).replace(/[^\w\-]+/g, '_');
    let mau = k.mau;
    if (!mau && k.mauAnh !== false && opts.mauTuAnh && (k.kieu === 'nha' || k.kieu === 'mai_che')) mau = opts.mauTuAnh(vanhKhoi(k));
    const kk = { ...k, mau };
    if (k.kieu === 'nha' || k.kieu === 'mai_che') khoiNha(G, kk, mats);
    else if (k.kieu === 'be' || k.kieu === 'be_tron') khoiBe(G, kk, mats);
    else if (k.kieu === 'ho') khoiHo(G, kk, mats);
    else {
      // mặt phẳng: cắt theo lô co 0,5 m (không lấn ra ngoài ranh), khoét hồ nằm trong
      const holes = khoi.filter(h => h.kieu === 'ho' && h.vanh.every(p => trong(p, k.vanh))).map(h => h.vanh);
      let parts = [[k.vanh, ...holes]];
      if (lotLocal) {
        const cl = r => [...r, r[0]];
        parts = polygonClipping.intersection([[cl(k.vanh), ...holes.map(cl)]], [[cl(offset(lotLocal, -0.5))]]).map(p => p.map(r => r.slice(0, -1)));
      }
      for (const [outer, ...hs] of parts) if (outer.length >= 3) G.flat(mats(mau || MAU[k.kieu] || MAU.san, 'mat'), outer, Y[k.kieu] ?? 0.08, hs);
    }
    emit(G, ten, k.kieu === 'nha' || k.kieu === 'mai_che' || k.kieu?.startsWith('be') ? nha : site, { kieu: k.kieu, ten: k.ten || '', ...(k.cao != null ? { cao_m: k.cao, nguon_cao: k.nguonCao || 'uoc_luong' } : {}), ...(mau ? { mau } : {}) });
  }
  // ghép phần mẫu GLB
  for (const g of spec.ghep || []) {
    const src = await io.read(g.mau);
    const want = new Set(g.nut);
    const nodes = [];
    src.getRoot().listScenes()[0].traverse(n => { if (want.has(n.getName())) nodes.push(n); });
    const miss = g.nut.filter(n => !nodes.some(x => x.getName() === n));
    if (miss.length) throw new Error(`ghép ${g.mau}: không thấy nút ${miss.join(', ')}`);
    const map = copyToDocument(doc, src, nodes);
    const [dx, dy, xoay = 0, s = 1] = g.dat, [px = 0, py = 0] = g.goc || [0, 0];
    const wrap = doc.createNode(`ghep_${g.ten || 'mau'}`).setExtras({ nguon: 'ghep-mau', mau: g.mau.split(/[\\/]/).pop(), nut: g.nut, dat: g.dat });
    // mặt bằng mẫu (px Đông, py Bắc) quanh gốc goc → xoay (độ, ngược kim đồng hồ nhìn từ trên) → dời (dx, dy)
    const th = xoay * D2R;
    wrap.setTranslation([dx, 0, -dy]).setRotation([0, Math.sin(th / 2), 0, Math.cos(th / 2)]).setScale([s, s, s]);
    const inner = doc.createNode('goc').setTranslation([-px, 0, py]);
    wrap.addChild(inner);
    for (const n of nodes) {
      const m = map.get(n);
      // giữ ma trận thế giới của nút trong mẫu
      const W = n.getWorldMatrix(); m.setMatrix(W); inner.addChild(m);
    }
    nha.addChild(wrap);
  }
  await doc.transform(prune({ keepLeaves: false, keepExtras: true }), dedup(), weld());
  return Buffer.from(await io.writeBinary(doc));
}
