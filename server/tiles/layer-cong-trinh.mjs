// Lớp 3D Tiles `cong-trinh` (spec 5.2 bước 2–3, 7; 5.3): mọi GLB đã đặt (`canh.congTrinh`, trừ 'cho-dat') của MỌI loại mẫu
// (cong-trinh, khac, cay, den — quyết định của chủ trì: một lớp cho mọi chỗ đặt).
// Cây tile: layer-tiles.mjs (quadtree, lá ≤ LEAF_SIZE m), nguồn 'chunk', refine 'REPLACE':
// - ô thô = cha trực tiếp của lá (coarseSize 2 × LEAF_SIZE): mỗi chỗ đặt một mesh tô màu thân (COLOR_0; vật liệu COARSE_MATERIAL) gồm các HỘP THÂN
//   của mẫu (bodyBoxes: khối công trình nhìn thấy, bỏ nền/sân/đường/hàng rào/cây — KHÔNG phải bbox cả mẫu, vì mẫu "cả lô" có bbox
//   gồm cả khuôn viên), cùng ma trận đặt với mô hình — ghi bằng writeGlb (encodeTile);
// - lá: GLB đầy đủ của từng chỗ đặt — THAY hộp khi nạp. Ghi bằng gltf-transform (không qua THREE) để giữ nguyên vật liệu PBR
//   và kết cấu PNG/JPEG của mẫu: mẫu được chép vào tài liệu của lá MỘT lần (hình, vật liệu, ảnh dùng chung), mỗi chỗ đặt có
//   primitive riêng dùng chung accessor của mẫu + thuộc tính `_FEATURE_ID_0` (hằng = số thứ tự chỗ đặt trong lá).
// Ma trận mỗi bản ĐÚNG như src/saban/placement.js (dòng 9):
//   T(điểm đặt) · R_y(−xoay) · S(tiLe) · T(0, groundOffset(bbox), 0) · S(heSo) · (ma trận thế giới của Mesh trong tệp mẫu)
// Tệp mẫu trên đĩa CHƯA nhân heSo; Asset.bbox ĐÃ nhân heSo (mét). Mỗi tệp mẫu chỉ đọc + phân tích một lần.
import path from 'node:path';
import * as THREE from 'three';
import { Document, NodeIO, Logger, PropertyType, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshFeatures } from '@gltf-transform/extensions';
import { copyToDocument, dedup, dequantize, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import { placementToObject } from '../../src/saban/transform.js';
import { groundOffset } from '../../src/saban/glb-util.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loaiOf, validBbox } from '../../src/saban/placement-logic.js';
import { writeLayer, encodeTile, LEAF_SIZE } from './layer-tiles.mjs';
import { writeFeatureTable, MAX_LEAF_BYTES } from './gltf-out.mjs';

/** Tên vật liệu của hộp mức thô. */
export const COARSE_MATERIAL = 'cong-trinh-tho';
const Z_LIMIT = 10000; // m: chặn z vô lý, như placement.js
const FEATURE_NAME = 'cong_trinh';
const TYPES = { ma_cho_dat: 'STRING', ma_mo_hinh: 'STRING', ten_mo_hinh: 'STRING', loai: 'STRING' };
/**
 * Thân công trình (bodyBoxes) — hộp + màu cho mức thô; đơn vị mét (đã nhân heSo).
 * Tên nút → TỪ: tách camelCase, rồi theo mọi ký tự không phải chữ/số, chữ thường ('IfcSite' → ifc, site; 'ground_floor' → ground, floor).
 * - Nút "khuôn viên" (một từ thuộc BODY_SKIP, hoặc `ground` KHÔNG theo sau bởi `floor`/`level`, hoặc `parking` khi cả cây con phẳng —
 *   cao < FLAT_H) bị bỏ cả cây con; mẫu thật của dự án đặt khuôn viên dưới nút `site` (ground, paving, internal_road, fence, trees…).
 *   Ngoại lệ — nút CHỨA: nút ở mức đầu của cảnh (con trực tiếp của scene) hoặc nút có một hậu duệ mang từ trong BODY_KEEP (building,
 *   house, office…): chỉ bỏ hình RIÊNG của nút đó, các con xét theo tên của chính chúng (vd. gốc IFC `Site` › `Building` › …).
 *   Nút mức đầu tên `scene`/`root`/`model` không có gì đặc biệt (không phải từ khuôn viên).
 * - Đỉnh hàn theo vị trí (cùng toạ độ = một đỉnh) rồi tìm thành phần liên thông (union-find): O(n) theo số đỉnh/tam giác, kể cả
 *   lưới không chỉ số. Thành phần phẳng sát đáy mẫu (cao < FLAT_H và đáy < FLAT_H trên đáy mẫu) — sân, mặt bãi không tên — bị bỏ.
 * - Gộp: hộp của các thành phần nới MERGE_GAP / 2 mỗi phía, vẽ lên lưới đều ≤ MERGE_GRID × MERGE_GRID ô phủ hộp bao mẫu (ô ≥
 *   MERGE_GAP); thành phần chung một ô → một nhóm (union-find); lặp trên hộp nhóm tới khi ổn định (≤ MERGE_PASSES lượt). Chi phí
 *   ≤ MERGE_PASSES × (MERGE_CELL_BUDGET + MERGE_GRID²). Hai hộp cách nhau ≤ MERGE_GAP luôn gộp; cách xa hơn (tới ~1 ô) có thể gộp.
 * - Chặn: hơn MAX_COMPONENTS thành phần sau khi hàn, hoặc vẽ lưới vượt MERGE_CELL_BUDGET ô → KHÔNG gộp, một hộp = hộp bao của MỌI
 *   thành phần thân đã giữ (không phải bbox cả mẫu).
 * - Bỏ hộp đáy < MIN_AREA m² (cột đèn, biển, cọc) trừ khi đó là hộp duy nhất. Không còn gì → một hộp = bbox cả mẫu, màu xám COARSE_GREY.
 * Màu mỗi hộp: trung bình baseColorFactor (tuyến tính) của các primitive trong hộp, trọng số = diện tích mặt hướng lên (mái nhìn từ
 * trên); hộp không có mặt hướng lên → trọng số theo số tam giác. Kết cấu baseColorTexture KHÔNG được giải (không thêm thư viện): chỉ
 * dùng hệ số. Rồi tint(): bớt bão hoà TINT_DESAT, sáng thêm TINT_LIGHT (trong sRGB) để hộp đọc như mái ở trang sửa.
 */
export const BODY_SKIP = ['site', 'terrain', 'paving', 'pave', 'road', 'roads', 'fence', 'fences', 'tree', 'trees', 'lawn',
  'hedge', 'hedges', 'grass', 'gravel', 'landscape'];
export const BODY_KEEP = ['building', 'buildings', 'house', 'office', 'factory', 'warehouse', 'workshop', 'hall', 'tower', 'storey',
  'story', 'floor', 'level', 'shed', 'garage', 'station', 'plant'];
export const FLAT_H = 1.5;            // m
export const MERGE_GAP = 2;           // m
export const MIN_AREA = 10;           // m²
export const MAX_COMPONENTS = 20000;  // thành phần sau khi hàn — hơn thì không gộp (xem trên)
export const MERGE_GRID = 256;        // ô mỗi cạnh lưới gộp (tối đa)
export const MERGE_CELL_BUDGET = 4e6; // tổng số ô được vẽ mỗi lượt gộp
export const MERGE_PASSES = 8;
export const COARSE_GREY = '#9e9e9e';
export const TINT_DESAT = 0.2, TINT_LIGHT = 0.1;
const SKIP_WORDS = new Set(BODY_SKIP), KEEP_WORDS = new Set(BODY_KEEP);
const words = name => String(name ?? '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const hasKeep = node => {
  let found = false;
  node.traverse(n => { if (!found && n !== node && words(n.getName()).some(w => KEEP_WORDS.has(w))) found = true; });
  return found;
};

/**
 * Tên nút → 'skip' (bỏ cả cây con) | 'container' (chỉ bỏ hình riêng) | null (giữ). top: con trực tiếp của scene; flat: ngưỡng phẳng
 * theo đơn vị tệp (FLAT_H / heSo).
 */
export function siteRole(node, { top = false, flat = FLAT_H } = {}) {
  const w = words(node.getName());
  let site = w.some(x => SKIP_WORDS.has(x));
  if (!site) site = w.some((x, i) => x === 'ground' && !['floor', 'level'].includes(w[i + 1]));
  if (!site && w.includes('parking')) { const b = getBounds(node); site = !(b.max[1] - b.min[1] >= flat); }
  if (!site) return null;
  return top || hasKeep(node) ? 'container' : 'skip';
}

/** Màu tuyến tính → màu hộp: bớt bão hoà, sáng thêm (trong sRGB), trả tuyến tính [r, g, b]. */
export function tint([r, g, b]) {
  const s = new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace).getRGB({}, THREE.SRGBColorSpace);
  const L = 0.2126 * s.r + 0.7152 * s.g + 0.0722 * s.b;
  const [R, G, B] = [s.r, s.g, s.b].map(v => { const d = v + (L - v) * TINT_DESAT; return Math.min(1, d + (1 - d) * TINT_LIGHT); });
  const c = new THREE.Color().setRGB(R, G, B, THREE.SRGBColorSpace);
  return [c.r, c.g, c.b];
}

/** Phần mở rộng của tệp mẫu KHÔNG chép sang lá (nén/lượng tử do meshopt của lá tự đặt lại). */
const SKIP_EXT = new Set(['EXT_meshopt_compression', 'KHR_mesh_quantization']);
const silent = () => new Logger(Logger.Verbosity.SILENT);

let ioPromise = null;
/** NodeIO đọc/ghi: mọi phần mở rộng gltf-transform biết (mẫu lạ vẫn đọc được) + meshopt. */
function getIO() {
  ioPromise ??= (async () => {
    await MeshoptEncoder.ready;
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
    io.setLogger(silent());
    return io;
  })();
  return ioPromise;
}

const posScale = v => (Number.isFinite(v) && v > 0 ? v : 1);

/**
 * Ma trận cảnh của một chỗ đặt (THREE.Matrix4) áp cho toạ độ TRONG TỆP mẫu (chưa nhân heSo):
 * T(x, z, −Bắc) · R_y(−xoay) · S(tiLe) · T(0, groundOffset(bbox), 0) · S(heSo). bbox = Asset.bbox (mét, đã nhân heSo).
 * tiLe / heSo không hợp lệ → 1; z ngoài ±10 km bị chặn, không hữu hạn → 0 (như placement.js).
 */
export function placementMatrix(ct, proj, bbox, heSo = 1) {
  const t = placementToObject(ct, proj);
  const y = Number.isFinite(t.y) ? Math.max(-Z_LIMIT, Math.min(Z_LIMIT, t.y)) : 0;
  const s = posScale(ct.tiLe), h = posScale(heSo);
  const m = new THREE.Matrix4().compose(new THREE.Vector3(t.x, y, t.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.rotY), new THREE.Vector3(s, s, s));
  return m.multiply(new THREE.Matrix4().makeTranslation(0, groundOffset(bbox), 0)).multiply(new THREE.Matrix4().makeScale(h, h, h));
}

/** Hộp + tổng màu: { min, max, a (diện tích mái), c: [r,g,b]·a, n (số tam giác), cn: [r,g,b]·n }. */
const growBox = (o, b) => {
  for (let k = 0; k < 3; k++) { if (b.min[k] < o.min[k]) o.min[k] = b.min[k]; if (b.max[k] > o.max[k]) o.max[k] = b.max[k]; }
  o.a += b.a; o.n += b.n;
  for (let k = 0; k < 3; k++) { o.c[k] += b.c[k]; o.cn[k] += b.cn[k]; }
  return o;
};
const copyBox = b => ({ min: [...b.min], max: [...b.max], a: b.a, c: [...b.c], n: b.n, cn: [...b.cn] });
const colorOf = b => (b.a > 0 ? b.c.map(v => v / b.a) : b.n > 0 ? b.cn.map(v => v / b.n) : null);

/**
 * Thành phần liên thông (đã hàn theo vị trí) của các nút thân → [hộp + tổng màu] (toạ độ trong tệp). O(n) theo số đỉnh + tam giác.
 */
function bodyComponents(scene, flat, base) {
  const comps = [];
  const visit = (node, top) => {
    const role = siteRole(node, { top, flat });
    if (role === 'skip') return;
    const mesh = role === 'container' ? null : node.getMesh();
    if (mesh) {
      const W = node.getWorldMatrix();
      for (const prim of mesh.listPrimitives()) {
        const pos = prim.getAttribute('POSITION');
        if (!pos || (prim.getMode() !== 4 && prim.getMode() !== undefined)) continue;
        const f = prim.getMaterial()?.getBaseColorFactor() ?? [1, 1, 1, 1];
        const n = pos.getCount();
        // đỉnh thế giới + hàn theo vị trí (Map khoá chuỗi toạ độ)
        const P = new Float64Array(n * 3), e = [0, 0, 0];
        const weld = new Int32Array(n), seen = new Map();
        for (let i = 0; i < n; i++) {
          pos.getElement(i, e);
          const x = W[0] * e[0] + W[4] * e[1] + W[8] * e[2] + W[12], y = W[1] * e[0] + W[5] * e[1] + W[9] * e[2] + W[13], z = W[2] * e[0] + W[6] * e[1] + W[10] * e[2] + W[14];
          P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z;
          const key = x + ',' + y + ',' + z;
          const j = seen.get(key);
          if (j === undefined) { seen.set(key, i); weld[i] = i; } else weld[i] = j;
        }
        const par = new Int32Array(n);
        for (let i = 0; i < n; i++) par[i] = weld[i];
        const find = i => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
        const join = (a, b) => { a = find(a); b = find(b); if (a !== b) { if (a < b) par[b] = a; else par[a] = b; } };
        const idx = prim.getIndices(), m = idx ? idx.getCount() : n;
        const vi = i => (idx ? idx.getScalar(i) : i);
        for (let t = 0; t + 2 < m; t += 3) { const a = vi(t); join(a, vi(t + 1)); join(a, vi(t + 2)); }
        const box = new Map();
        for (let i = 0; i < n; i++) {
          const r = find(i);
          let b = box.get(r);
          if (!b) box.set(r, b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], a: 0, c: [0, 0, 0], n: 0, cn: [0, 0, 0] });
          for (let k = 0; k < 3; k++) { const v = P[i * 3 + k]; if (v < b.min[k]) b.min[k] = v; if (v > b.max[k]) b.max[k] = v; }
        }
        for (let t = 0; t + 2 < m; t += 3) {
          const a = vi(t), b2 = vi(t + 1), c = vi(t + 2);
          const up = ((P[b2 * 3 + 2] - P[a * 3 + 2]) * (P[c * 3] - P[a * 3]) - (P[b2 * 3] - P[a * 3]) * (P[c * 3 + 2] - P[a * 3 + 2])) / 2;
          const bx = box.get(find(a));
          bx.n++; for (let k = 0; k < 3; k++) bx.cn[k] += f[k];
          if (up > 0) { bx.a += up; for (let k = 0; k < 3; k++) bx.c[k] += f[k] * up; }
        }
        for (const b of box.values()) if (!(b.max[1] - b.min[1] < flat && b.min[1] - base < flat)) comps.push(b);
      }
    }
    for (const c of node.listChildren()) visit(c, false);
  };
  for (const c of scene.listChildren()) visit(c, true);
  return comps;
}

/**
 * Gộp hộp chạm nhau (nới gap / 2 mỗi phía) qua lưới đều trên hộp bao `ext` (≤ MERGE_GRID² ô, ô ≥ gap) — union-find, lặp tới khi
 * ổn định (≤ MERGE_PASSES). → hộp đã gộp | null khi vượt MERGE_CELL_BUDGET (người gọi lùi về một hộp).
 */
function mergeBoxes(boxes, gap, ext) {
  const x0 = ext.min[0] - gap, z0 = ext.min[2] - gap;
  const cell = Math.max(gap, (ext.max[0] - ext.min[0] + 2 * gap) / MERGE_GRID, (ext.max[2] - ext.min[2] + 2 * gap) / MERGE_GRID, 1e-9);
  const nx = Math.ceil((ext.max[0] - ext.min[0] + 2 * gap) / cell) + 1, nz = Math.ceil((ext.max[2] - ext.min[2] + 2 * gap) / cell) + 1;
  const owner = new Int32Array(nx * nz);
  const clampI = (v, n) => Math.max(0, Math.min(n - 1, Math.floor(v)));
  for (let pass = 0; pass < MERGE_PASSES; pass++) {
    owner.fill(-1);
    const par = new Int32Array(boxes.length);
    for (let i = 0; i < par.length; i++) par[i] = i;
    const find = i => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
    let visits = 0;
    boxes.forEach((b, i) => {
      const i0 = clampI((b.min[0] - gap / 2 - x0) / cell, nx), i1 = clampI((b.max[0] + gap / 2 - x0) / cell, nx);
      const k0 = clampI((b.min[2] - gap / 2 - z0) / cell, nz), k1 = clampI((b.max[2] + gap / 2 - z0) / cell, nz);
      visits += (i1 - i0 + 1) * (k1 - k0 + 1);
      if (visits > MERGE_CELL_BUDGET) return;
      for (let ix = i0; ix <= i1; ix++) for (let kz = k0; kz <= k1; kz++) {
        const o = owner[ix * nz + kz];
        if (o < 0) { owner[ix * nz + kz] = i; continue; }
        const a = find(o), r = find(i);
        if (a !== r) { if (a < r) par[r] = a; else par[a] = r; }
      }
    });
    if (visits > MERGE_CELL_BUDGET) return null;
    const groups = new Map();
    boxes.forEach((b, i) => { const r = find(i); const g = groups.get(r); if (g) growBox(g, b); else groups.set(r, copyBox(b)); });
    const out = [...groups.values()];
    if (out.length === boxes.length) return out;
    boxes = out;
  }
  return boxes;
}

/**
 * Hộp thân của mẫu (quy tắc ở BODY_SKIP…), toạ độ TRONG TỆP (chưa nhân heSo); `h` = heSo để đo ngưỡng theo mét.
 * → [{ min:[3], max:[3], color: [r,g,b] tuyến tính (đã tint) }] (≥ 1 hộp; thứ tự tất định theo thứ tự nút/primitive/đỉnh).
 */
export function bodyBoxes(scene, bbox, h = 1) {
  const flat = FLAT_H / h, gap = MERGE_GAP / h, minArea = MIN_AREA / (h * h);
  const comps = bodyComponents(scene, flat, bbox.min[1]);
  const fallback = () => [{ min: [...bbox.min], max: [...bbox.max], color: new THREE.Color(COARSE_GREY).toArray() }];
  if (!comps.length) return fallback();
  const unionAll = () => [comps.slice(1).reduce(growBox, copyBox(comps[0]))];
  let boxes = comps.length > MAX_COMPONENTS ? null : mergeBoxes(comps, gap, bbox);
  if (!boxes) boxes = unionAll();
  const area = b => (b.max[0] - b.min[0]) * (b.max[2] - b.min[2]);
  let keep = boxes.filter(b => area(b) >= minArea);
  if (!keep.length) keep = [boxes.reduce((x, y) => (area(y) > area(x) ? y : x))];
  return keep.map(b => ({ min: b.min, max: b.max, color: tint(colorOf(b) ?? [0.5, 0.5, 0.5]) }));
}

/**
 * Đọc một GLB mẫu → { doc, parts: [{ mesh, matrix (thế giới trong tệp, mảng 16) }], bbox, bodyFor(heSo) } — bbox và hộp thân
 * (bodyBoxes, tính một lần cho mỗi heSo vì ngưỡng đo bằng mét) theo đơn vị tệp, CHƯA nhân heSo. Lượng tử của tệp được giải
 * (dequantize) để lá lượng tử lại theo khối của chính nó. Không có hình tam giác → lỗi.
 */
async function loadModel(buf) {
  const io = await getIO();
  const doc = await io.readBinary(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
  doc.setLogger(silent());
  await doc.transform(dequantize());
  const root = doc.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  if (!scene) throw new Error('GLB không có cảnh');
  const parts = [];
  scene.traverse(node => {
    const mesh = node.getMesh();
    if (mesh && mesh.listPrimitives().some(p => p.getAttribute('POSITION'))) parts.push({ mesh, matrix: node.getWorldMatrix() });
  });
  if (!parts.length) throw new Error('GLB không có hình');
  const b = getBounds(scene);
  const bbox = { min: [...b.min], max: [...b.max] };
  const bodies = new Map();
  const bodyFor = heSo => {
    const h = posScale(heSo);
    if (!bodies.has(h)) bodies.set(h, bodyBoxes(scene, bbox, h));
    return bodies.get(h);
  };
  return { doc, parts, bbox, bodyFor };
}

/**
 * Mức thô của một chỗ đặt: MỘT Mesh (vật liệu trắng COARSE_MATERIAL, màu đỉnh COLOR_0 = màu thân) gồm các hộp thân của mẫu (cạnh ≥ 0,1 m như placeholderBox), cùng ma trận đặt với mô
 * hình đầy đủ (toạ độ trong tệp, placementMatrix có heSo); thuộc tính `ctIndex` = 0 (featureRows đánh lại theo ô).
 */
function coarseBox(u, mat) {
  const minSide = 0.1 / posScale(u.asset.heSo);
  const geos = u.model.bodyFor(u.asset.heSo).map(b => {
    const size = [0, 1, 2].map(k => Math.max(minSide, b.max[k] - b.min[k]));
    const g = new THREE.BoxGeometry(...size).translate(...[0, 1, 2].map(k => (b.min[k] + b.max[k]) / 2));
    const n = g.getAttribute('position').count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set(b.color, i * 3);
    return g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  });
  const g = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
  g.setAttribute('ctIndex', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count), 1));
  const m = new THREE.Mesh(g, mat);
  m.name = String(u.ct.id);
  m.matrixAutoUpdate = false;
  m.matrix.copy(placementMatrix(u.ct, u.proj, u.bbox, u.asset.heSo));
  m.matrixWorldNeedsUpdate = true; // writeGlb gọi updateWorldMatrix: chỉ chép matrix → matrixWorld khi cờ này bật
  m.userData.congTrinh = [u.row];
  return m;
}
const COARSE_FEATURES = { name: FEATURE_NAME, ids: 'ctIndex', types: TYPES, rowsOf: o => o.userData.congTrinh ?? null, row: r => r };

/**
 * GLB lá: mỗi mẫu chép một lần, mỗi chỗ đặt một bộ primitive (accessor dùng chung + _FEATURE_ID_0 riêng) dưới các node phẳng
 * mang ma trận đặt. Ảnh/vật liệu trùng giữa các mẫu gộp (dedup, giữ tên), nén meshopt như gltf-out ('high', vị trí 16 bit).
 * → { buf, bytes, bbox } (bbox hệ cảnh, đo trước lượng tử).
 */
async function encodeLeaf(units) {
  const doc = new Document();
  doc.setLogger(silent());
  const root = doc.getRoot();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  root.setDefaultScene(scene);
  const table = writeFeatureTable(doc, { name: FEATURE_NAME, props: units.map(u => u.row), types: TYPES });
  const fx = doc.createExtension(EXTMeshFeatures);
  const features = fx.createFeatures().addFeatureID(fx.createFeatureID().setFeatureCount(units.length).setAttribute(0).setPropertyTable(table));
  const IdArray = units.length <= 65535 ? Uint16Array : Float32Array;
  const copies = new Map(); // mẫu → Map<mesh nguồn, mesh mẫu trong lá>
  units.forEach((u, k) => {
    let tpl = copies.get(u.model);
    if (!tpl) {
      const src = u.model.doc;
      for (const ext of src.getRoot().listExtensionsUsed()) {
        if (SKIP_EXT.has(ext.extensionName)) continue;
        const e = doc.createExtension(ext.constructor);
        if (ext.isRequired()) e.setRequired(true);
      }
      const meshes = [...new Set(u.model.parts.map(p => p.mesh))];
      const map = copyToDocument(doc, src, meshes);
      tpl = new Map(meshes.map(m => [m, map.get(m)]));
      copies.set(u.model, tpl);
    }
    const P = placementMatrix(u.ct, u.proj, u.bbox, u.asset.heSo);
    const own = new Map(), ids = new Map();
    for (const part of u.model.parts) {
      let mesh = own.get(part.mesh);
      if (!mesh) {
        const t = tpl.get(part.mesh);
        mesh = doc.createMesh(t.getName());
        for (const p of t.listPrimitives()) {
          const pos = p.getAttribute('POSITION');
          if (!pos) continue;
          const n = pos.getCount();
          if (!ids.has(n)) ids.set(n, doc.createAccessor().setType('SCALAR').setArray(new IdArray(n).fill(k)).setBuffer(buffer));
          mesh.addPrimitive(p.clone().setAttribute('_FEATURE_ID_0', ids.get(n)).setExtension('EXT_mesh_features', features));
        }
        own.set(part.mesh, mesh);
      }
      const m = new THREE.Matrix4().fromArray(part.matrix).premultiply(P);
      scene.addChild(doc.createNode(String(u.ct.id)).setMesh(mesh).setMatrix(m.toArray()));
    }
  });
  // mesh mẫu chỉ là khuôn để clone
  for (const tpl of copies.values()) for (const t of tpl.values()) { t.listPrimitives().forEach(p => p.dispose()); t.dispose(); }
  for (const a of root.listAccessors()) a.setBuffer(buffer);
  for (const b of root.listBuffers()) if (b !== buffer) b.dispose();
  const bb = getBounds(scene);
  await doc.transform(
    dedup({ propertyTypes: [PropertyType.TEXTURE, PropertyType.MATERIAL], keepUniqueNames: true }),
    meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 16, quantizeColor: 16 }),
  );
  const buf = Buffer.from(await (await getIO()).writeBinary(doc));
  return { buf, bytes: buf.length, bbox: { min: [...bb.min], max: [...bb.max] } };
}

/**
 * Dựng lớp `cong-trinh` vào `outDir/cong-trinh/` (tileset.json + *.glb), `root.transform` không đặt (task 8).
 * Chỗ đặt hợp lệ: `trangThai !== 'cho-dat'`, `moHinh` có trong `canh.thuVien`, tệp mẫu đọc được (`readModel(file)` → Buffer;
 * null / ném lỗi / GLB hỏng / không có hình → bỏ), toạ độ hữu hạn. Mỗi chỗ đặt bị bỏ (trừ 'cho-dat') → `log` đúng một lần, có mã
 * chỗ đặt, theo thứ tự `canh.congTrinh`. Mỗi tệp mẫu chỉ đọc một lần.
 * Thuộc tính mỗi chỗ đặt (STRING): ma_cho_dat, ma_mo_hinh, ten_mo_hinh, loai (loaiOf của mẫu).
 * → LayerInfo { dir, bytes, files, box, tiles } | null (không chỗ đặt hợp lệ; không tạo thư mục).
 * Một lá vượt MAX_LEAF_BYTES → ném lỗi nêu mã chỗ đặt (lá chỉ một chỗ: chính mẫu đó quá lớn).
 */
export async function buildCongTrinhLayer(canh, { proj, readModel, outDir, log = () => {} } = {}) {
  if (!outDir) throw new TypeError('buildCongTrinhLayer: thiếu outDir');
  if (!proj || typeof readModel !== 'function') throw new TypeError('buildCongTrinhLayer: thiếu proj / readModel');
  const assets = new Map((canh?.thuVien ?? []).map(a => [a.id, a]));
  const placed = (canh?.congTrinh ?? []).filter(ct => ct && ct.trangThai !== 'cho-dat');
  if (!placed.length) return null;

  const models = new Map(); // tệp → Promise<{ model } | { loi }>
  const modelOf = asset => {
    if (!models.has(asset.file)) {
      models.set(asset.file, (async () => {
        try {
          const buf = await readModel(asset.file);
          if (!buf) return { loi: 'không có tệp' };
          return { model: await loadModel(buf) };
        } catch (e) {
          return { loi: e?.message ?? String(e) };
        }
      })());
    }
    return models.get(asset.file);
  };

  const units = [];
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.9, metalness: 0 });
  mat.name = COARSE_MATERIAL;
  for (const ct of placed) {
    const asset = assets.get(ct.moHinh);
    if (!asset) { log(`cong-trinh: bỏ chỗ đặt ${ct.id} — mẫu ${ct.moHinh} không có trong thư viện`); continue; }
    const r = await modelOf(asset);
    if (r.loi) { log(`cong-trinh: bỏ chỗ đặt ${ct.id} — không đọc được tệp mẫu ${asset.file} của ${asset.id} (${r.loi})`); continue; }
    const [x, y] = proj.toXY(ct.lon, ct.lat);
    if (!Number.isFinite(x) || !Number.isFinite(y)) { log(`cong-trinh: bỏ chỗ đặt ${ct.id} — toạ độ không hợp lệ`); continue; }
    // bbox của Asset (đã nhân heSo); thiếu/hỏng → đo trên mẫu (như placement.js liftOf)
    const h = posScale(asset.heSo);
    const bbox = validBbox(asset.bbox) ? asset.bbox : { min: r.model.bbox.min.map(v => v * h), max: r.model.bbox.max.map(v => v * h) };
    const row = { ma_cho_dat: String(ct.id), ma_mo_hinh: String(asset.id), ten_mo_hinh: String(asset.ten ?? ''), loai: loaiOf(asset) };
    units.push({ x, y, ct, asset, model: r.model, bbox, row, proj });
  }
  if (!units.length) return null;

  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const u of units) { x0 = Math.min(x0, u.x); x1 = Math.max(x1, u.x); y0 = Math.min(y0, u.y); y1 = Math.max(y1, u.y); }
  const source = {
    name: 'Công trình', kind: 'chunk', units,
    build: us => us.flatMap(u => [{ object: coarseBox(u, mat), near: false }, { object: u, near: true }]),
  };
  const encode = async (t, n) => {
    if (t.coarse) return encodeTile(t.objects, COARSE_FEATURES);
    const r = await encodeLeaf(t.objects);
    if (r.bytes > MAX_LEAF_BYTES) {
      const ids = t.objects.map(u => u.ct.id);
      throw new Error(ids.length === 1
        ? `cong-trinh: chỗ đặt ${ids[0]} (mẫu ${t.objects[0].asset.id}) một mình đã ${r.bytes} B > MAX_LEAF_BYTES`
        : `cong-trinh: lá ${n.id} (chỗ đặt ${ids.join(', ')}) nặng ${r.bytes} B > MAX_LEAF_BYTES`);
    }
    return r;
  };
  return writeLayer([source], {
    bounds: { min: [x0, y0], max: [x1, y1] }, dir: path.join(outDir, 'cong-trinh'),
    refine: 'REPLACE', coarseSize: 2 * LEAF_SIZE, encode,
  });
}
