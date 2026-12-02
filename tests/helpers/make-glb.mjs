// Dựng GLB nhỏ cho test bằng @gltf-transform/core. Chạy `node tests/helpers/make-glb.mjs` để dựng lại fixture
// tests/fixtures/saban/glb/{tiny.glb,tiny-nodes.glb} (đã commit; test cũng tự dựng lại và so khớp).
import fs from 'node:fs/promises';
import path from 'node:path';
import { Document, NodeIO, Logger } from '@gltf-transform/core';
import { fileURLToPath } from 'node:url';

const io = new NodeIO();
io.setLogger(new Logger(Logger.Verbosity.SILENT));

/** Hộp w×h×d, đáy ở y=0, góc (0,0,0)→(w,h,d). Trả Mesh. */
export function addBox(doc, buffer, [w, h, d], name = 'hop') {
  const P = [
    [0, 0, 0], [w, 0, 0], [w, h, 0], [0, h, 0],
    [0, 0, d], [w, 0, d], [w, h, d], [0, h, d],
  ].flat();
  const I = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5, 3, 7, 6, 3, 6, 2, 0, 1, 5, 0, 5, 4];
  const pos = doc.createAccessor(`${name}-pos`).setType('VEC3').setArray(new Float32Array(P)).setBuffer(buffer);
  const idx = doc.createAccessor(`${name}-idx`).setType('SCALAR').setArray(new Uint16Array(I)).setBuffer(buffer);
  const prim = doc.createPrimitive().setAttribute('POSITION', pos).setIndices(idx);
  return doc.createMesh(name).addPrimitive(prim);
}

/** Một nút "Nha" (extras {ma:'A1'}) mang hộp w×h×d. */
export function makeTiny([w, h, d] = [10, 4, 20]) {
  const doc = new Document();
  doc.setLogger(new Logger(Logger.Verbosity.SILENT));
  const buffer = doc.createBuffer();
  const mesh = addBox(doc, buffer, [w, h, d], 'nha');
  const node = doc.createNode('Nha').setMesh(mesh).setExtras({ ma: 'A1', tang: 2 });
  doc.createScene('s').addChild(node);
  return doc;
}

/** Nút gốc "Khu" (extras) có 4 con: Tuong, Mai (tịnh tiến), Cay (extras) mang mesh; Diem là nút rỗng (neo) có extras. */
export function makeTinyNodes() {
  const doc = new Document();
  doc.setLogger(new Logger(Logger.Verbosity.SILENT));
  const buffer = doc.createBuffer();
  const tuong = doc.createNode('Tuong').setMesh(addBox(doc, buffer, [6, 3, 6], 'tuong')).setExtras({ vatLieu: 'gach' });
  const mai = doc.createNode('Mai').setMesh(addBox(doc, buffer, [7, 1, 7], 'mai')).setTranslation([-0.5, 3, -0.5]);
  const cay = doc.createNode('Cay').setMesh(addBox(doc, buffer, [1, 5, 1], 'cay')).setTranslation([8, 0, 8]).setExtras({ loai: 'cay' });
  const diem = doc.createNode('Diem').setExtras({ neo: 'cong' });
  const khu = doc.createNode('Khu').setExtras({ khu: true }).addChild(tuong).addChild(mai).addChild(cay).addChild(diem);
  doc.createScene('s').addChild(khu);
  return doc;
}

/** GLB không có mesh (chỉ một nút rỗng). */
export function makeNoMesh() {
  const doc = new Document();
  doc.setLogger(new Logger(Logger.Verbosity.SILENT));
  doc.createBuffer();
  doc.createScene('s').addChild(doc.createNode('Rong'));
  return doc;
}

export const toGlb = async doc => Buffer.from(await io.writeBinary(doc));

/** Tách GLB → { json, bin } (bin có thể null). */
export function splitGlb(buf) {
  const jl = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jl).toString('utf8'));
  let bin = null;
  const o = 20 + jl;
  if (o < buf.length) bin = buf.subarray(o + 8, o + 8 + buf.readUInt32LE(o));
  return { json, bin };
}

/** Ghép lại GLB từ json + bin (đệm 4 byte đúng chuẩn). */
export function packGlb(json, bin) {
  let js = Buffer.from(JSON.stringify(json), 'utf8');
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  let total = 12 + 8 + js.length;
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4);
  head.writeUInt32LE(js.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  const out = [head, js];
  if (bin) {
    const b = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
    const bh = Buffer.alloc(8);
    bh.writeUInt32LE(b.length, 0); bh.writeUInt32LE(0x004e4942, 4);
    out.push(bh, b); total += 8 + b.length;
  }
  out[0].writeUInt32LE(total, 8);
  return Buffer.concat(out);
}

/**
 * GLB thô (không qua gltf-transform) một mesh/một node: POSITION là accessor tuỳ ý `acc` (mặc định VEC3 float không
 * bufferView — gltf-transform đệm số 0). Dùng dựng GLB thù địch: `rawGlb({ count: 3e7 })` chỉ ~300 byte.
 */
export function rawGlb({ count = 3, acc, extra = {}, bin = null } = {}) {
  const json = {
    asset: { version: '2.0' },
    accessors: [acc ?? { componentType: 5126, type: 'VEC3', count, min: [0, 0, 0], max: [1, 1, 1] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    scene: 0,
    ...extra,
  };
  return packGlb(json, bin);
}

/** Sửa JSON của GLB: `mutate(json, bin)` có thể trả bin mới (undefined = giữ, null = bỏ). */
export function editGlb(buf, mutate) {
  const { json, bin } = splitGlb(buf);
  const nb = mutate(json, bin);
  return packGlb(json, nb === undefined ? bin : nb);
}

export const FIXTURE_DIR = fileURLToPath(new URL('../fixtures/saban/glb/', import.meta.url));

export async function writeFixtures(dir = FIXTURE_DIR) {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'tiny.glb'), await toGlb(makeTiny()));
  await fs.writeFile(path.join(dir, 'tiny-nodes.glb'), await toGlb(makeTinyNodes()));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await writeFixtures();
  console.log('đã ghi fixture vào', FIXTURE_DIR);
}
