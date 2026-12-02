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

/** Cây tạm: thân 8 cạnh nâu (r 0,4 m, cao 3 m) + tán hai nón xanh (r 3 m), tổng cao 9 m. → Document. */
export function buildTreeDoc() {
  const { doc, buffer } = newDoc();
  const than = [], tan = [];
  prism(than, { r: 0.4, y0: 0, y1: 3 });
  cone(tan, { r: 3, y0: 2.6, y1: 7.2 });
  cone(tan, { r: 2.2, y0: 5.2, y1: 9, rot: Math.PI / 8 });
  const nThan = doc.createNode('Than').setMesh(meshOf(doc, buffer, 'than', than, mat(doc, 'vo-cay', [0.36, 0.24, 0.13])));
  const nTan = doc.createNode('Tan').setMesh(meshOf(doc, buffer, 'tan', tan, mat(doc, 'la-cay', [0.22, 0.5, 0.2])));
  const root = doc.createNode('CayTam').addChild(nThan).addChild(nTan)
    .setExtras({ demo: true, goc: 'tam-day', ghiChu: 'Mẫu tạm do hệ thống tự vẽ — không phải cây thật.' });
  doc.createScene('s').addChild(root);
  return doc;
}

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
