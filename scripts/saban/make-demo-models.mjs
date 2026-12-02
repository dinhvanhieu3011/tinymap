// Mẫu GLB tạm cho trang demo sa bàn (tự điền): một cây và một cột đèn low-poly, dựng bằng @gltf-transform/core.
//
// QUY ƯỚC GỐC KHÁC MẪU CỦA NGƯỜI DÙNG: hai mẫu này do hệ thống tự vẽ nên gốc nằm ở TÂM ĐÁY (x = 0, z = 0, y = 0 là mặt đất),
// không phải góc tây-nam như các mẫu công trình (xưởng, trạm…). Vì vậy `bbox.min` âm theo x/z (vd. cây [-3, 0, -3]);
// lớp công trình (placement.js), footprintRing (lots.js) và thẻ công trình đều đã hỗ trợ bbox.min bất kỳ.
// Trục: x Đông, y lên, −z Bắc (như glTF/three). Cột đèn: cần đèn vươn theo +x (khi xoay = 0 cần chỉ về phía Đông).
// Không có pháp tuyến: GLTFLoader tự bật flatShading → mặt phẳng kiểu low-poly.
//   node scripts/saban/make-demo-models.mjs [thư mục]   → ghi cay-tam.glb, den-tam.glb (mặc định tests/out/)
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO, Logger } from '@gltf-transform/core';

export const TREE_NAME = 'Cây tạm (demo)';
export const LAMP_NAME = 'Cột đèn tạm (demo)';

const io = new NodeIO();
io.setLogger(new Logger(Logger.Verbosity.SILENT));

/** Bộ gom tam giác (không chỉ số) → Mesh một primitive. */
function meshOf(doc, buffer, name, tris, material) {
  const pos = doc.createAccessor(`${name}-pos`).setType('VEC3').setArray(new Float32Array(tris)).setBuffer(buffer);
  const prim = doc.createPrimitive().setAttribute('POSITION', pos).setMaterial(material);
  return doc.createMesh(name).addPrimitive(prim);
}

/** Lăng trụ n cạnh trục đứng, tâm (cx, cz), từ y0 tới y1, bán kính r; có nắp trên (đáy không vẽ). */
function prism(out, { n = 8, r, y0, y1, cx = 0, cz = 0 }) {
  const P = k => { const a = (k / n) * Math.PI * 2; return [cx + r * Math.cos(a), cz - r * Math.sin(a)]; };
  for (let k = 0; k < n; k++) {
    const [ax, az] = P(k), [bx, bz] = P(k + 1);
    // mặt ngoài CCW nhìn từ ngoài
    out.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y0, az, bx, y1, bz, ax, y1, az);
    out.push(cx, y1, cz, ax, y1, az, bx, y1, bz);
  }
}

/** Nón n cạnh: đáy bán kính r ở y0 (có đáy), đỉnh ở y1. */
function cone(out, { n = 8, r, y0, y1, rot = 0 }) {
  const P = k => { const a = (k / n) * Math.PI * 2 + rot; return [r * Math.cos(a), -r * Math.sin(a)]; };
  for (let k = 0; k < n; k++) {
    const [ax, az] = P(k), [bx, bz] = P(k + 1);
    out.push(ax, y0, az, bx, y0, bz, 0, y1, 0);
    out.push(0, y0, 0, bx, y0, bz, ax, y0, az); // đáy nhìn xuống
  }
}

/** Hộp trục thẳng [x0,x1]×[y0,y1]×[z0,z1]. */
function box(out, [x0, y0, z0], [x1, y1, z1]) {
  const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const I = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5, 3, 7, 6, 3, 6, 2, 0, 1, 5, 0, 5, 4];
  for (const i of I) out.push(...v[i]);
}

function newDoc() {
  const doc = new Document();
  doc.setLogger(new Logger(Logger.Verbosity.SILENT));
  return { doc, buffer: doc.createBuffer() };
}
const mat = (doc, name, rgb, rough = 0.9) => doc.createMaterial(name).setBaseColorFactor([...rgb, 1]).setRoughnessFactor(rough).setMetallicFactor(0);

/** Khối cầu low-poly (vòng kinh tuyến seg, vĩ tuyến rings), tâm (cx, cy, cz), bán kính r; ry = bán kính đứng (dẹt). */
function sphere(out, { r, ry = r, cx = 0, cy = 0, cz = 0, seg = 8, rings = 5 }) {
  const P = (i, k) => {
    const th = (i / rings) * Math.PI, ph = (k / seg) * Math.PI * 2;
    return [cx + r * Math.sin(th) * Math.cos(ph), cy + ry * Math.cos(th), cz - r * Math.sin(th) * Math.sin(ph)];
  };
  for (let i = 0; i < rings; i++) for (let k = 0; k < seg; k++) {
    const a = P(i, k), b = P(i + 1, k), c = P(i + 1, k + 1), d = P(i, k + 1);
    if (i > 0) out.push(...a, ...b, ...d);
    if (i < rings - 1) out.push(...d, ...b, ...c);
  }
}

/** sRGB hex → tuyến tính (baseColorFactor của glTF là tuyến tính). */
export const hexLinear = hex => {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
};

/**
 * Cây tạm (theo cây của bản dựng tham chiếu): thân nâu 8 cạnh (r 0,3 m, cao 2,4 m) + tán tròn hai khối cầu low-poly hai sắc xanh
 * (#2f6b34 dưới, r 2,6 m; #3f8a3a trên lệch, r 1,7 m); tổng cao ≈ 6 m, tán ≈ 2,6–3 m bán kính. → Document.
 */
export function buildTreeDoc() {
  const { doc, buffer } = newDoc();
  const than = [], tan1 = [], tan2 = [];
  prism(than, { r: 0.3, y0: 0, y1: 2.4 });
  sphere(tan1, { r: 2.6, ry: 1.9, cy: 3.4 });
  sphere(tan2, { r: 1.7, ry: 1.4, cx: 0.5, cy: 4.6, cz: -0.4, seg: 7, rings: 4 });
  const nThan = doc.createNode('Than').setMesh(meshOf(doc, buffer, 'than', than, mat(doc, 'vo-cay', hexLinear('#5b4330'))));
  const nTan = doc.createNode('Tan').setMesh(meshOf(doc, buffer, 'tan', tan1, mat(doc, 'la-cay-dam', hexLinear('#2f6b34'))));
  const nTan2 = doc.createNode('Tan2').setMesh(meshOf(doc, buffer, 'tan2', tan2, mat(doc, 'la-cay', hexLinear('#3f8a3a'))));
  const root = doc.createNode('CayTam').addChild(nThan).addChild(nTan).addChild(nTan2)
    .setExtras({ demo: true, goc: 'tam-day', ghiChu: 'Mẫu tạm do hệ thống tự vẽ — không phải cây thật.' });
  doc.createScene('s').addChild(root);
  return doc;
}

// ───────── khối xưởng đùn theo hình lô ─────────
const cross2 = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
function inTri(p, a, b, c) {
  const d1 = cross2(a, b, p), d2 = cross2(b, c, p), d3 = cross2(c, a, p);
  return d1 >= -1e-12 && d2 >= -1e-12 && d3 >= -1e-12;
}
/**
 * Tam giác hoá đa giác đơn (không lỗ, lõm được) bằng cắt tai. ring: [[x, y]…] CCW, mở. → mảng bộ ba chỉ số (CCW).
 * Đa giác suy biến (không tìm được tai) → cắt tai "lồi nhất" còn lại để luôn kết thúc.
 */
export function earClip(ring) {
  const idx = ring.map((_, i) => i), out = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = -1, bestCross = -Infinity, bestI = -1;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
      const a = ring[i0], b = ring[i1], c = ring[i2], cr = cross2(a, b, c);
      if (cr > bestCross) { bestCross = cr; bestI = k; }
      if (cr <= 1e-12) continue;
      let ok = true;
      for (const j of idx) if (j !== i0 && j !== i1 && j !== i2 && inTri(ring[j], a, b, c)) { ok = false; break; }
      if (ok) { cut = k; break; }
    }
    if (cut < 0) cut = bestI;
    const n = idx.length;
    out.push([idx[(cut + n - 1) % n], idx[cut], idx[(cut + 1) % n]]);
    idx.splice(cut, 1);
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  return out;
}

export const BLOCK_ROOF = '#cdd1d5';
export const BLOCK_WALL = '#b9bdc2';

/**
 * Khối đùn đứng: đáy `ring` (mét cục bộ x Đông / y Bắc, CCW, mở), cao `height` m. Gốc mô hình = trọng tâm `origin` [x, y] ở mặt
 * đất (điểm đặt = trọng tâm, xoay 0, tiLe 1). Trục mô hình glTF: x Đông, y lên, −z Bắc. Mái phẳng #cdd1d5, tường #b9bdc2; không
 * pháp tuyến → GLTFLoader tự bật flatShading. Nút gốc `khoi_<ma>` mang extras. → Document.
 */
export function buildBlockDoc({ ring, height, origin, ma = 'lo', extras = {} }) {
  const { doc, buffer } = newDoc();
  const [ox, oy] = origin;
  const P = ring.map(([x, y]) => [x - ox, y - oy]);
  const roof = [], walls = [];
  for (const [a, b, c] of earClip(P)) roof.push(P[a][0], height, -P[a][1], P[b][0], height, -P[b][1], P[c][0], height, -P[c][1]);
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    // mặt ngoài nhìn từ ngoài CCW (vòng CCW trên mặt bằng → pháp tuyến ra ngoài = bên phải hướng đi)
    walls.push(a[0], 0, -a[1], b[0], 0, -b[1], b[0], height, -b[1], a[0], 0, -a[1], b[0], height, -b[1], a[0], height, -a[1]);
  }
  const nMai = doc.createNode('mai').setMesh(meshOf(doc, buffer, 'mai', roof, mat(doc, 'mai', hexLinear(BLOCK_ROOF), 0.85)));
  const nTuong = doc.createNode('tuong').setMesh(meshOf(doc, buffer, 'tuong', walls, mat(doc, 'tuong', hexLinear(BLOCK_WALL), 0.9)));
  const root = doc.createNode(`khoi_${ma}`).addChild(nMai).addChild(nTuong).setExtras(extras);
  doc.createScene('s').addChild(root);
  return doc;
}
export const buildBlockGlb = async opts => Buffer.from(await io.writeBinary(buildBlockDoc(opts)));

/** Cột đèn tạm: cột 8 cạnh xám cao 10 m, cần 2 m theo +x, chụp đèn hộp xám nhạt. → Document. */
export function buildLampDoc() {
  const { doc, buffer } = newDoc();
  const cot = [], can = [], den = [];
  prism(cot, { r: 0.14, y0: 0, y1: 10 });
  box(can, [0, 9.55, -0.06], [2, 9.7, 0.06]);
  box(den, [1.45, 9.3, -0.22], [2.2, 9.55, 0.22]);
  const xam = mat(doc, 'thep', [0.45, 0.47, 0.5], 0.6);
  const nCot = doc.createNode('Cot').setMesh(meshOf(doc, buffer, 'cot', cot, xam));
  const nCan = doc.createNode('Can').setMesh(meshOf(doc, buffer, 'can', can, xam));
  const nDen = doc.createNode('Den').setMesh(meshOf(doc, buffer, 'den', den, mat(doc, 'chup-den', [0.86, 0.87, 0.84], 0.4)));
  const root = doc.createNode('CotDenTam').addChild(nCot).addChild(nCan).addChild(nDen)
    .setExtras({ demo: true, goc: 'tam-day', huongCan: '+x', ghiChu: 'Mẫu tạm do hệ thống tự vẽ.' });
  doc.createScene('s').addChild(root);
  return doc;
}

export const buildTreeGlb = async () => Buffer.from(await io.writeBinary(buildTreeDoc()));
export const buildLampGlb = async () => Buffer.from(await io.writeBinary(buildLampDoc()));

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.argv[2] || fileURLToPath(new URL('../../tests/out/', import.meta.url));
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'cay-tam.glb'), await buildTreeGlb());
  await fs.writeFile(path.join(dir, 'den-tam.glb'), await buildLampGlb());
  console.log('đã ghi cay-tam.glb, den-tam.glb vào', dir);
}
