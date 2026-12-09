// Nguồn của một lớp (layer-sources.mjs) → cây tile + GLB + tileset.json (spec 5.2 bước 3).
// Cây: quadtree trên hộp bao areaRing (tileset.mjs partition), chia theo kích thước tới lá ≤ LEAF_SIZE mét một cạnh.
// Nội dung ô (refine mặc định 'ADD' — năm lớp engine: mỗi hình đúng một ô, ô con chỉ THÊM vào ô cha; lớp cong-trinh dùng
// 'REPLACE' + encode riêng, xem layer-cong-trinh.mjs):
// - nguồn 'whole' (đường, nước, nền, lô…): hình ở lá; nút trong không có nội dung, geometricError = EMPTY_K × cạnh ô (m) —
//   viewer đi xuống tới lá từ ~180 km trở lại (giống trang sửa: đường/nước hiện ở mọi khoảng cách; với ADD, nút không nội dung
//   mà không được chia tiếp thì vùng đó trống), lá 0.
// - nguồn 'chunk' (nhà, cây-đèn): mỗi lá dựng composeChunk một lần trên các đơn vị của nó; hình `userData.near` ở lá, phần còn lại
//   (khối chính nhà, nửa chính của cây, pin mặt trời) gộp lên NÚT XA = nút cao nhất có cạnh ≤ COARSE_SIZE (không bao giờ là lá).
//   geometricError: nút trên nút xa = EMPTY_K × cạnh (luôn đi xuống); nút xa và dưới = cạnh / NEAR_DIV — lá (chi tiết gần) nạp khi
//   camera cách ô cha của lá (700 m, error 28) ≲ 1,6 km (SSE 16, màn 1080 px, FOV 60°) — như `_lodChunk` của trang sửa
//   (max(900, cạnh ô × 2,6) ≈ 1,8 km ở Sông Khoai).
// Hộp chia: hình vuông cạnh LEAF_SIZE·2^k nhỏ nhất phủ hộp bao areaRing (góc dưới-trái chung) → lá đúng 350 × 350 m.
import fs from 'node:fs/promises';
import path from 'node:path';
import { partition, toTileset } from './tileset.mjs';
import { writeGlb, MAX_LEAF_BYTES } from './gltf-out.mjs';

export const LEAF_SIZE = 350;      // m — lá dài nhất 350 m một cạnh (cạnh lá thực = hộp bao / 2^k ≤ 350)
export const COARSE_SIZE = 1600;   // m — nút xa: cạnh ≤ 1600 m
export const NEAR_DIV = 25;        // geometricError nút xa và dưới = cạnh / 25 (nút xa 1400 m → 56, nút 700 m → 28)
export const EMPTY_K = 8;          // geometricError nút không nội dung (trên nút xa / lớp 'whole') = 8 × cạnh
const MAX_DEPTH = 16;

const sideOf = n => Math.max(n.box.max[0] - n.box.min[0], n.box.max[1] - n.box.min[1]);
const walk = (n, f) => { f(n); n.children.forEach(c => walk(c, f)); };

/**
 * Lập kế hoạch ô (chưa ghi gì): → { root, tiles: Map<node, { objects: Object3D[], coarse: boolean }> } | null (không đơn vị).
 * Mỗi nút có `id` ('t', 't-0', 't-0-3'…: chỉ số con trong mảng children), `coarse` (nút xa), `hold` (nút có nội dung).
 * coarseSize: nút xa = nút cao nhất có cạnh ≤ coarseSize (hoặc có mọi con là lá); 2 × LEAF_SIZE → nút xa luôn là cha của lá.
 */
export function planLayer(sources, bounds, { coarseSize = COARSE_SIZE } = {}) {
  let side = LEAF_SIZE;
  while (side < Math.max(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1])) side *= 2;
  bounds = { min: [...bounds.min], max: [bounds.min[0] + side, bounds.min[1] + side] };
  const entries = [];
  sources.forEach((s, si) => s.units.forEach((u, ui) => entries.push({ id: si + ':' + ui, x: u.x, y: u.y, bytes: 1, payload: { si, u } })));
  let root = partition(entries, bounds, { leafSize: LEAF_SIZE, maxLeafBytes: 0, maxDepth: MAX_DEPTH });
  if (!root) return null;
  // nút xa không được là lá: gốc là lá (khu nhỏ) → bọc thêm một mức cùng hộp
  if (!root.children.length) root = { box: root.box, depth: 0, entries: [], children: [{ ...root, depth: 1 }] };
  const ids = (n, id) => { n.id = id; n.children.forEach((c, i) => ids(c, id + '-' + i)); };
  ids(root, 't');

  const hasChunk = sources.some(s => s.kind === 'chunk');
  const tiles = new Map();
  const put = (n, o, coarse) => {
    if (!o.length) return; // nguồn không ra hình nào cho ô này → không tạo ô (writeGlb ném lỗi với ô rỗng)
    if (!tiles.has(n)) tiles.set(n, { objects: [], coarse });
    tiles.get(n).objects.push(...o);
  };
  // nút xa: cao nhất có cạnh ≤ COARSE_SIZE (hoặc cha của lá), duyệt sâu trước theo thứ tự con → ổn định
  const coarseOf = new Map();
  if (hasChunk) {
    const mark = (n, holder) => {
      if (!holder && !n.children.every(c => !c.children.length) && sideOf(n) > coarseSize) { n.children.forEach(c => mark(c, null)); return; }
      const h = holder ?? n;
      if (!holder) n.coarse = true;
      if (!n.children.length) coarseOf.set(n, h);
      n.children.forEach(c => mark(c, h));
    };
    mark(root, null);
    // lá đồng thời là nút xa (lá 350 m đứng một mình dưới cha > coarseSize): ô thô (REPLACE, hộp thô) và ô gần (mẫu đầy đủ) khác
    // kiểu đối tượng nên không chung một ô được → bọc thêm một mức con cùng hộp để chứa hình gần
    for (const [n, h] of [...coarseOf]) {
      if (h !== n || n.children.length) continue;
      const kid = { ...n, id: n.id + '-0', depth: n.depth + 1, children: [], coarse: false };
      n.children = [kid];
      coarseOf.delete(n);
      coarseOf.set(kid, n);
    }
  }
  walk(root, n => {
    if (n.children.length) return;
    sources.forEach((s, si) => {
      const us = n.entries.filter(e => e.payload.si === si).map(e => e.payload.u);
      if (!us.length) return;
      if (s.kind === 'whole') { put(n, s.build(us), false); return; }
      const parts = s.build(us, n.id);
      const far = parts.filter(p => !p.near).map(p => p.object), near = parts.filter(p => p.near).map(p => p.object);
      put(coarseOf.get(n), far, true);
      put(n, near, false);
    });
  });
  // bỏ cây con không có nội dung nào
  const prune = n => { n.children = n.children.filter(prune); n.hold = tiles.has(n); return n.hold || n.children.length > 0; };
  if (!prune(root)) return null; // mọi ô đều rỗng → lớp không có đối tượng
  return { root, tiles };
}

/**
 * Bảng thuộc tính của một ô: chỉ những bản ghi được đỉnh trong ô trỏ tới (thuộc tính `spec.ids`), đánh lại 0..n−1 theo thứ tự
 * gặp (hình theo thứ tự, chỉ số cũ tăng dần) — sửa thuộc tính tại chỗ. → props | null (không hình nào mang thuộc tính).
 */
function featureRows(objects, spec) {
  if (!spec) return null;
  const rows = [];
  for (const root of objects) root.traverse(o => {
    const recs = o.isMesh ? spec.rowsOf(o) : null;
    const a = recs && o.geometry.getAttribute(spec.ids);
    if (!a) return;
    const used = [...new Set(Array.from({ length: a.count }, (_, i) => a.getX(i)))].sort((x, y) => x - y);
    const map = new Map(used.map((v, k) => [v, rows.length + k]));
    for (const v of used) rows.push(spec.row(recs[v]));
    for (let i = 0; i < a.count; i++) a.setX(i, map.get(a.getX(i)));
  });
  return rows.length ? rows : null;
}

/** GLB của một ô từ hình THREE: bảng thuộc tính theo `features` (xem featureRows) + writeGlb. → { buf, bytes, bbox }. */
export async function encodeTile(objects, features = null, { exactPosition = null } = {}) {
  const props = featureRows(objects, features);
  const opts = exactPosition ? { exactPosition } : {};
  return writeGlb(objects, props ? { ...opts, features: { name: features.name, ids: features.ids, props, types: features.types } } : opts);
}

/**
 * Ghi một lớp: GLB cho mỗi ô có nội dung + tileset.json vào `dir`. features: { name, ids, types, rowsOf, row } | null.
 * Tuỳ chọn (mặc định = năm lớp engine): `refine` ('ADD' | 'REPLACE', cho mọi ô); `coarseSize` (m, nút xa = nút cao nhất có cạnh ≤
 * coarseSize — xem planLayer); `encode(tile, node) → Promise<{ buf, bytes, bbox }>` thay encodeTile cho ô `tile`
 * ({ objects, coarse }, `objects` là những gì nguồn trả — không bắt buộc là THREE khi encode tự ghi).
 * → LayerInfo { dir, bytes, files, box: { min:[3], max:[3] }, tiles } (hệ cảnh) hoặc null nếu lớp không có hình.
 * Ô vượt MAX_LEAF_BYTES → ném lỗi (lá ≤ 350 m nên không xảy ra ở quy mô hiện tại; xảy ra thì phải hạ LEAF_SIZE).
 */
export async function writeLayer(sources, { bounds, dir, features = null, refine = 'ADD', coarseSize = COARSE_SIZE, encode = null, exactPosition = null }) {
  const plan = planLayer(sources, bounds, { coarseSize });
  if (!plan) return null;
  const { root, tiles } = plan;
  await fs.mkdir(dir, { recursive: true });
  let bytes = 0, files = 0;
  const box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const uri = new Map(), xz = new Map();
  for (const [n, t] of tiles) {
    const r = encode ? await encode(t, n) : await encodeTile(t.objects, features, { exactPosition });
    if (r.bytes > MAX_LEAF_BYTES) throw new Error(`layers: ô ${n.id} của ${path.basename(dir)} nặng ${r.bytes} B > MAX_LEAF_BYTES`);
    const file = n.id + '.glb';
    await fs.writeFile(path.join(dir, file), r.buf);
    uri.set(n, file);
    xz.set(n, r.bbox);
    bytes += r.bytes; files++;
    for (let k = 0; k < 3; k++) { box.min[k] = Math.min(box.min[k], r.bbox.min[k]); box.max[k] = Math.max(box.max[k], r.bbox.max[k]); }
  }
  // hộp ô = hộp chia ∪ hình của cả cây con (hình vượt ra ngoài ô: nhà vắt cạnh, tán cây, tam giác neo theo trọng tâm).
  // n.box ở (Đông, Bắc): bbox hệ cảnh (x Đông, y lên, z = −Bắc) → Đông = x, Bắc = −z; chiều cao (y cảnh) đi riêng qua zMin/zMax,
  // tileset.mjs ghi hộp theo ENU z-up của tile.
  const grow = n => {
    const b = { min: [...n.box.min], max: [...n.box.max] };
    const add = (x0, y0, x1, y1) => { b.min[0] = Math.min(b.min[0], x0); b.min[1] = Math.min(b.min[1], y0); b.max[0] = Math.max(b.max[0], x1); b.max[1] = Math.max(b.max[1], y1); };
    const own = xz.get(n);
    if (own) add(own.min[0], -own.max[2], own.max[0], -own.min[2]);
    for (const c of n.children) { const cb = grow(c); add(cb.min[0], cb.min[1], cb.max[0], cb.max[1]); }
    n.split = n.box;
    n.box = b;
    return b;
  };
  grow(root);
  const errorOf = n => {
    if (!n.children.length) return 0;
    const s = Math.max(n.split.max[0] - n.split.min[0], n.split.max[1] - n.split.min[1]);
    return n.coarse || n.underCoarse ? s / NEAR_DIV : s * EMPTY_K;
  };
  walk(root, n => { if (n.coarse || n.underCoarse) n.children.forEach(c => { c.underCoarse = true; }); });
  const ts = toTileset(root, { zMin: box.min[1], zMax: box.max[1], refine, contentUri: n => uri.get(n), errorOf });
  await fs.writeFile(path.join(dir, 'tileset.json'), JSON.stringify(ts, null, 2));
  let count = 0; walk(root, () => count++);
  return { dir, bytes, files, box, tiles: count };
}
