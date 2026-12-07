// Quadtree + tileset.json (3D Tiles 1.1) — logic thuần, không THREE, không I/O.
// Entry: { id, x, y, bytes, payload } — x Đông, y Bắc, mét cục bộ; payload do người gọi định nghĩa.
// Node: { box: { min:[x,y], max:[x,y] }, depth, entries, children }. Entry chỉ nằm ở nút lá;
// nút trong không giữ entry (Task 6 tự quyết nội dung của tile trong).

/**
 * Chia quadtree. Tách khi cạnh > leafSize VÀ Σbytes > maxLeafBytes VÀ depth < maxDepth.
 * Khoảng nửa mở: entry có toạ độ ≥ đường chia thì vào con phía lớn; cạnh max ngoài cùng
 * của bounds vẫn thuộc nút (bao đóng). Con rỗng bị loại. entries rỗng → null.
 */
export function partition(entries, bounds, opts) {
  if (!entries.length) return null;
  const { min, max } = bounds;
  for (const e of entries) {
    if (!(e.x >= min[0] && e.x <= max[0] && e.y >= min[1] && e.y <= max[1])) {
      throw new Error(`partition: entry ${e.id} ngoài bounds`);
    }
  }
  return build(entries, { min: [...min], max: [...max] }, 0, opts);
}

function build(entries, box, depth, { leafSize, maxLeafBytes, maxDepth }) {
  const side = Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1]);
  const total = entries.reduce((s, e) => s + e.bytes, 0);
  if (side <= leafSize || total <= maxLeafBytes || depth >= maxDepth) {
    return { box, depth, entries, children: [] };
  }
  const mx = (box.min[0] + box.max[0]) / 2;
  const my = (box.min[1] + box.max[1]) / 2;
  const quads = [[], [], [], []];
  for (const e of entries) quads[(e.x >= mx ? 1 : 0) + (e.y >= my ? 2 : 0)].push(e);
  const children = [];
  for (let q = 0; q < 4; q++) {
    if (!quads[q].length) continue;
    const cx = q & 1, cy = q >> 1;
    const cbox = {
      min: [cx ? mx : box.min[0], cy ? my : box.min[1]],
      max: [cx ? box.max[0] : mx, cy ? box.max[1] : my],
    };
    children.push(build(quads[q], cbox, depth + 1, { leafSize, maxLeafBytes, maxDepth }));
  }
  return { box, depth, entries: [], children };
}

/** Tổng bytes của mọi entry trong cây con của nút (gồm chính nó). */
export function nodeBytes(node) {
  let s = 0;
  for (const e of node.entries) s += e.bytes;
  for (const c of node.children) s += nodeBytes(c);
  return s;
}

// Hộp của tile ghi trong hệ z-up của chính tile (ENU: x Đông, y Bắc, z lên). 3D Tiles chỉ áp phép xoay y-up→z-up cho NỘI DUNG
// glTF (glTF (x, y, z) → tile (x, −z, y)); boundingVolume thì không — nó ở cùng hệ với `transform` của tile.
function boxOf(node, zMin, zMax) {
  const { min, max } = node.box;
  const cx = (min[0] + max[0]) / 2;
  const cy = (min[1] + max[1]) / 2;
  const cz = (zMin + zMax) / 2;
  const hx = (max[0] - min[0]) / 2;
  const hy = (max[1] - min[1]) / 2;
  const hz = (zMax - zMin) / 2;
  return [cx, cy, cz, hx, 0, 0, 0, hy, 0, 0, 0, hz];
}

/**
 * Cây Node → tileset.json. errorOf(node) do người gọi cấp; ném lỗi nếu error con ≥ error cha.
 * geometricError cấp tileset = error của gốc. `transform` (16 số) chỉ đặt ở gốc.
 */
export function toTileset(root, { zMin, zMax, transform, refine, contentUri, errorOf }) {
  const conv = (node, parentError) => {
    const err = errorOf(node);
    if (!Number.isFinite(err) || err < 0) {
      throw new Error(`toTileset: geometricError không hợp lệ (${err}) ở độ sâu ${node.depth}`);
    }
    if (parentError !== undefined && err >= parentError) {
      throw new Error(
        `toTileset: geometricError con (${err}) phải nhỏ hơn cha (${parentError}) ở độ sâu ${node.depth}`,
      );
    }
    const tile = { boundingVolume: { box: boxOf(node, zMin, zMax) }, geometricError: err, refine };
    const uri = contentUri(node);
    if (typeof uri === 'string') tile.content = { uri };
    if (node.children.length) tile.children = node.children.map((c) => conv(c, err));
    return tile;
  };
  const rootTile = conv(root);
  if (transform) rootTile.transform = [...transform];
  return { asset: { version: '1.1' }, geometricError: rootTile.geometricError, root: rootTile };
}
