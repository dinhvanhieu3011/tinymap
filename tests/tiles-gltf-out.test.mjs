// gltf-out.mjs: hình THREE → GLB (PBR, COLOR_0, _AINFO/_AROAD float32, instancing, EXT_mesh_features + EXT_structural_metadata).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { NodeIO, Logger, getBounds } from '@gltf-transform/core';
import { KHRMeshQuantization, EXTMeshoptCompression, EXTMeshGPUInstancing, EXTMeshFeatures, EXTStructuralMetadata } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { buildEngineModel } from '../src/saban/engine-model.js';
import { buildBuildings, buildRoads } from '../src/scene/builders.js';
import { buildingMaterial, roadMaterial } from '../src/scene/materials.js';
import { writeGlb, MAX_LEAF_BYTES } from '../server/tiles/gltf-out.mjs';

const FIX = fileURLToPath(new URL('./fixtures/saban/du-an/mau/', import.meta.url));
async function nhaMau(n) {
  const r = async f => JSON.parse(await fs.readFile(FIX + f, 'utf8'));
  const duAn = await r('du-an.json'), lo = await r('lo.json'), nen = await r('nen.json');
  const M = buildEngineModel({ duAn: { ...duAn, id: 'mau' }, lo: lo.lo ?? lo, nen, congTrinh: [], thuVien: [] }, { density: 0.8 });
  return M.buildings.slice(0, n);
}

/** Đường thẳng 1600 m: aRoad.x (s dọc đường) chạy tới 1600 — vượt xa [-1, 1], phải còn nguyên. */
function duongDai() {
  const rd = { id: 'r', kind: 'primary', width: 12, pts: [[-800, 0], [800, 0]], nodes: ['a', 'b'], layer: 0, bridge: false, oneway: false, drivable: true, path: false };
  const out = buildRoads([rd], [], [[-1000, -1000], [1000, -1000], [1000, 1000], [-1000, 1000]], []);
  return new THREE.Mesh(out.surface, roadMaterial());
}

async function readBack(buf) {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions([KHRMeshQuantization, EXTMeshoptCompression, EXTMeshGPUInstancing, EXTMeshFeatures, EXTStructuralMetadata])
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  io.setLogger(new Logger(Logger.Verbosity.SILENT));
  const doc = await io.readBinary(new Uint8Array(buf));
  return { doc, json: JSON.parse(Buffer.from(buf.subarray(20, 20 + buf.readUInt32LE(12))).toString('utf8')) };
}

const meshNodes = doc => doc.getRoot().listNodes().filter(n => n.getMesh());
const primOf = (doc, matName) => doc.getRoot().listMeshes().flatMap(m => m.listPrimitives()).find(p => p.getMaterial()?.getName() === matName);

/** Bộ giá trị theo từng góc tam giác (weld/reorder đổi thứ tự đỉnh) → mảng vec đã sắp, so được từng phần tử. */
function cornersSrc(attr, index) {
  const n = index ? index.count : attr.count;
  const out = [];
  for (let i = 0; i < n; i++) {
    const v = index ? index.getX(i) : i;
    out.push([attr.getX(v), attr.getY(v), attr.getZ(v), attr.getW(v)]);
  }
  return out.sort(cmp);
}
function cornersGlb(acc, idx) {
  const n = idx ? idx.getCount() : acc.getCount();
  const out = [];
  for (let i = 0; i < n; i++) out.push(acc.getElement(idx ? idx.getScalar(i) : i, [0, 0, 0, 0]));
  return out.sort(cmp);
}
function cmp(a, b) { for (let k = 0; k < 4; k++) if (a[k] !== b[k]) return a[k] - b[k]; return 0; }
function sameVec4s(got, want, label) {
  assert.equal(got.length, want.length, `${label}: số góc`);
  let worst = 0;
  for (let i = 0; i < want.length; i++) for (let k = 0; k < 4; k++) worst = Math.max(worst, Math.abs(got[i][k] - want[i][k]));
  assert.ok(worst < 1e-3, `${label}: lệch tối đa ${worst}`);
}

test('MAX_LEAF_BYTES = 8 MiB', () => {
  assert.equal(MAX_LEAF_BYTES, 8 * 1024 * 1024);
});

test('nhà + đường thật: node/mesh theo object, tên vật liệu, COLOR_0, _AINFO/_AROAD còn nguyên float32 (kể cả > 1000)', async () => {
  const bb = buildBuildings(await nhaMau(4));
  const nha = new THREE.Mesh(bb.geometry, buildingMaterial());
  nha.name = 'Nhà';
  const duong = duongDai();
  duong.name = 'Đường';
  const srcRoad = duong.geometry.getAttribute('aRoad');
  let maxS = 0;
  for (let i = 0; i < srcRoad.count; i++) maxS = Math.max(maxS, srcRoad.getX(i));
  assert.ok(maxS > 1000, `mẫu phải có aRoad.x > 1000 (có ${maxS})`);

  const r = await writeGlb([nha, duong]);
  assert.ok(Buffer.isBuffer(r.buf));
  assert.equal(r.bytes, r.buf.length);
  const { doc, json } = await readBack(r.buf);

  const nodes = meshNodes(doc);
  assert.equal(nodes.length, 2);
  assert.deepEqual(nodes.map(n => n.getName()).sort(), ['Nhà', 'Đường']);
  assert.deepEqual(doc.getRoot().listMaterials().map(m => m.getName()).sort(), ['duong', 'nha']);

  const pNha = primOf(doc, 'nha'), pDuong = primOf(doc, 'duong');
  assert.ok(pNha.getAttribute('COLOR_0'), 'nhà có COLOR_0');
  assert.ok(pDuong.getAttribute('COLOR_0'), 'đường có COLOR_0');

  // _AINFO/_AROAD: accessor FLOAT, không chuẩn hoá (không bị lượng tử hoá); giá trị khớp từng phần tử.
  for (const [p, sem] of [[pNha, '_AINFO'], [pDuong, '_AROAD']]) {
    const acc = p.getAttribute(sem);
    assert.ok(acc, `có ${sem}`);
    assert.equal(acc.getComponentType(), 5126, `${sem} phải là FLOAT`);
    assert.equal(acc.getNormalized(), false, `${sem} không chuẩn hoá`);
    assert.equal(acc.getType(), 'VEC4');
  }
  sameVec4s(cornersGlb(pNha.getAttribute('_AINFO'), pNha.getIndices()), cornersSrc(nha.geometry.getAttribute('aInfo'), nha.geometry.index), '_AINFO');
  const gotRoad = cornersGlb(pDuong.getAttribute('_AROAD'), pDuong.getIndices());
  sameVec4s(gotRoad, cornersSrc(srcRoad, duong.geometry.index), '_AROAD');
  assert.ok(Math.max(...gotRoad.map(v => v[0])) > 1000, '_AROAD.x > 1000 còn sau khi đọc lại');

  // Không còn tên thuộc tính THREE thô; nén meshopt có dùng.
  for (const m of json.meshes) for (const pr of m.primitives) {
    for (const k of Object.keys(pr.attributes)) assert.ok(/^(POSITION|NORMAL|COLOR_0|_[A-Z0-9_]+)$/.test(k), `thuộc tính lạ ${k}`);
  }
  assert.ok(json.extensionsUsed.includes('EXT_meshopt_compression'));
});

test('InstancedMesh 3/5 instance → EXT_mesh_gpu_instancing TRANSLATION 3 phần tử, _COLOR, vị trí thế giới đúng', async () => {
  const geo = new THREE.BoxGeometry(2, 4, 2).translate(0, 2, 0);
  const mat = new THREE.MeshStandardMaterial({ color: 0x336633 });
  mat.name = 'cay';
  const im = new THREE.InstancedMesh(geo, mat, 5);
  im.name = 'Cây';
  const places = [[10, 0, -20, 0, 1], [30, 1, 5, 1.2, 1.5], [-40, 0, 60, 2.5, 0.7]];
  const m = new THREE.Matrix4();
  places.forEach(([x, y, z, yaw, s], i) => {
    m.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(s, s, s));
    im.setMatrixAt(i, m);
    im.setColorAt(i, new THREE.Color().setRGB(0.1 * (i + 1), 0.5, 0.2));
  });
  im.count = 3;
  const g = new THREE.Group();
  g.position.set(100, 0, 50);
  g.add(im);

  const r = await writeGlb([g]);
  const { doc } = await readBack(r.buf);
  const nodes = meshNodes(doc);
  assert.equal(nodes.length, 1);
  const batch = nodes[0].getExtension('EXT_mesh_gpu_instancing');
  assert.ok(batch, 'có EXT_mesh_gpu_instancing');
  for (const sem of ['TRANSLATION', 'ROTATION', 'SCALE', '_COLOR']) assert.equal(batch.getAttribute(sem)?.getCount(), 3, sem);
  const col = batch.getAttribute('_COLOR');
  for (let i = 0; i < 3; i++) {
    const c = col.getElement(i, [0, 0, 0]);
    const want = im.instanceColor.array.slice(i * 3, i * 3 + 3);
    c.forEach((v, k) => assert.ok(Math.abs(v - want[k]) < 1e-6, `_COLOR[${i}]`));
  }

  // Tâm hình của từng instance trong hệ thế giới = node × instance × tâm POSITION (đã giải lượng tử).
  const pos = nodes[0].getMesh().listPrimitives()[0].getAttribute('POSITION');
  const c0 = [0, 0, 0], e = [0, 0, 0];
  for (let i = 0; i < pos.getCount(); i++) { pos.getElement(i, e); for (let k = 0; k < 3; k++) c0[k] += e[k] / pos.getCount(); }
  const nodeM = new THREE.Matrix4().fromArray(nodes[0].getWorldMatrix());
  const t = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1];
  geo.computeBoundingBox();
  const srcCenter = geo.boundingBox.getCenter(new THREE.Vector3());
  g.updateWorldMatrix(true, true);
  for (let i = 0; i < 3; i++) {
    batch.getAttribute('TRANSLATION').getElement(i, t);
    batch.getAttribute('ROTATION').getElement(i, q);
    batch.getAttribute('SCALE').getElement(i, s);
    const inst = new THREE.Matrix4().compose(new THREE.Vector3(...t), new THREE.Quaternion(...q), new THREE.Vector3(...s));
    const got = new THREE.Vector3(...c0).applyMatrix4(nodeM.clone().multiply(inst));
    im.getMatrixAt(i, m);
    const want = srcCenter.clone().applyMatrix4(im.matrixWorld.clone().multiply(m));
    assert.ok(got.distanceTo(want) < 0.01, `instance ${i}: ${got.toArray()} ≠ ${want.toArray()}`);
  }

  const box = new THREE.Box3().setFromObject(g);
  assert.deepEqual(r.bbox, { min: box.min.toArray(), max: box.max.toArray() });
});

test('features 4 nhà → property table 4 hàng, EXT_mesh_features trỏ _FEATURE_ID_0 và bảng', async () => {
  const blds = await nhaMau(4);
  const bb = buildBuildings(blds);
  const nha = new THREE.Mesh(bb.geometry, buildingMaterial());
  const props = blds.map((b, i) => ({ maLo: `L${i + 1}`, chieuCao: b.height + 0.5, tang: i + 2, uocTinh: i % 2 === 0 }));
  const r = await writeGlb([nha], { features: { name: 'nha', ids: 'bIndex', props } });
  const { doc } = await readBack(r.buf);

  const meta = doc.getRoot().getExtension('EXT_structural_metadata');
  assert.ok(meta, 'có EXT_structural_metadata');
  const [table] = meta.listPropertyTables();
  assert.equal(meta.listPropertyTables().length, 1);
  assert.equal(table.getCount(), 4);
  assert.equal(table.getClass(), 'nha');
  const cls = meta.getSchema().getClass('nha');
  assert.deepEqual(Object.fromEntries(cls.listPropertyKeys().map(k => [k, [cls.getProperty(k).getType(), cls.getProperty(k).getComponentType()]])), {
    maLo: ['STRING', null], chieuCao: ['SCALAR', 'FLOAT32'], tang: ['SCALAR', 'INT32'], uocTinh: ['BOOLEAN', null],
  });

  // Giải ngược giá trị bảng.
  const raw = k => table.getProperty(k).getValues();
  const asArr = (u8, C) => new C(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
  const so = asArr(table.getProperty('maLo').getStringOffsets(), Uint32Array);
  const str = Buffer.from(raw('maLo'));
  assert.deepEqual([0, 1, 2, 3].map(i => str.subarray(so[i], so[i + 1]).toString('utf8')), ['L1', 'L2', 'L3', 'L4']);
  assert.deepEqual([...asArr(raw('tang'), Int32Array).slice(0, 4)], [2, 3, 4, 5]);
  asArr(raw('chieuCao'), Float32Array).slice(0, 4).forEach((v, i) => assert.ok(Math.abs(v - props[i].chieuCao) < 1e-4));
  const bits = raw('uocTinh');
  assert.deepEqual([0, 1, 2, 3].map(i => Boolean((bits[i >> 3] >> (i & 7)) & 1)), [true, false, true, false]);

  const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
  const fids = prim.getExtension('EXT_mesh_features').listFeatureIDs();
  assert.equal(fids.length, 1);
  assert.equal(fids[0].getAttribute(), 0);
  assert.equal(fids[0].getFeatureCount(), 4);
  assert.equal(fids[0].getPropertyTable(), table);
  const fa = prim.getAttribute('_FEATURE_ID_0');
  assert.ok(fa, 'có _FEATURE_ID_0');
  const seen = new Set();
  for (let i = 0; i < fa.getCount(); i++) seen.add(fa.getScalar(i));
  assert.deepEqual([...seen].sort(), [0, 1, 2, 3]);
  assert.equal(prim.getAttribute('_BINDEX'), null, 'bIndex đã thành _FEATURE_ID_0, không ghi hai lần');
});

test('features.types: kiểu cột tường minh thắng kiểu đoán theo dữ liệu (số nguyên vẫn FLOAT32); kiểu lạ / giá trị sai kiểu → ném', async () => {
  const blds = await nhaMau(2);
  const nha = new THREE.Mesh(buildBuildings(blds).geometry, buildingMaterial());
  const props = [{ cao: 12, tang: 3, ma: 'A' }, { cao: 9, tang: -1, ma: 'B' }];
  const r = await writeGlb([nha], { features: { name: 'nha', ids: 'bIndex', props, types: { cao: 'FLOAT32', tang: 'INT32', ma: 'STRING' } } });
  const { doc } = await readBack(r.buf);
  const meta = doc.getRoot().getExtension('EXT_structural_metadata');
  const cls = meta.getSchema().getClass('nha');
  assert.deepEqual(Object.fromEntries(cls.listPropertyKeys().map(k => [k, [cls.getProperty(k).getType(), cls.getProperty(k).getComponentType()]])), {
    cao: ['SCALAR', 'FLOAT32'], tang: ['SCALAR', 'INT32'], ma: ['STRING', null],
  });
  const t = meta.listPropertyTables()[0];
  const u8 = t.getProperty('cao').getValues();
  assert.deepEqual([...new Float32Array(u8.buffer.slice(u8.byteOffset, u8.byteOffset + 8))], [12, 9]);
  // không có types → đoán theo dữ liệu như cũ (12, 9 → INT32)
  const r2 = await writeGlb([nha], { features: { name: 'nha', ids: 'bIndex', props } });
  const c2 = (await readBack(r2.buf)).doc.getRoot().getExtension('EXT_structural_metadata').getSchema().getClass('nha');
  assert.equal(c2.getProperty('cao').getComponentType(), 'INT32');
  await assert.rejects(writeGlb([nha], { features: { name: 'nha', ids: 'bIndex', props, types: { cao: 'UINT8' } } }), /cao/);
  await assert.rejects(writeGlb([nha], { features: { name: 'nha', ids: 'bIndex', props, types: { ma: 'INT32' } } }), /ma/);
  await assert.rejects(writeGlb([nha], { features: { name: 'nha', ids: 'bIndex', props: [{ tang: 1.5 }, { tang: 2 }], types: { tang: 'INT32' } } }), /tang/);
});

test('features: cột có kiểu lẫn lộn → ném lỗi rõ', async () => {
  const tri = triMesh();
  tri.geometry.setAttribute('bIndex', new THREE.Float32BufferAttribute([0, 1, 1], 1));
  await assert.rejects(
    writeGlb([tri], { features: { name: 'nha', ids: 'bIndex', props: [{ maLo: 'A' }, { maLo: 7 }] } }),
    /maLo/,
  );
});

test('features: sai tên ids (không mesh nào có) → ném; gọi lẫn → chỉ mesh có ids mang EXT_mesh_features', async () => {
  const blds = await nhaMau(4);
  const nha = new THREE.Mesh(buildBuildings(blds).geometry, buildingMaterial());
  nha.name = 'Nhà';
  const props = blds.map((_, i) => ({ maLo: `L${i + 1}` }));
  await assert.rejects(
    writeGlb([nha], { features: { name: 'nha', ids: 'bIdx', props } }),
    { message: 'features: không object nào có thuộc tính bIdx' },
  );

  const tri = triMesh();
  tri.name = 'Tam giác';
  const r = await writeGlb([nha, tri], { features: { name: 'nha', ids: 'bIndex', props } });
  const { doc } = await readBack(r.buf);
  const byName = Object.fromEntries(meshNodes(doc).map(n => [n.getName(), n.getMesh().listPrimitives()[0]]));
  assert.deepEqual(Object.keys(byName).sort(), ['Nhà', 'Tam giác']);
  assert.equal(byName['Nhà'].getExtension('EXT_mesh_features').listFeatureIDs()[0].getFeatureCount(), 4);
  assert.ok(byName['Nhà'].getAttribute('_FEATURE_ID_0'));
  assert.equal(byName['Tam giác'].getExtension('EXT_mesh_features'), null);
  assert.equal(byName['Tam giác'].getAttribute('_FEATURE_ID_0'), null);
});

function triMesh(mat) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 10, 0, 0, 0, 0, -10], 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat ?? new THREE.MeshStandardMaterial());
}

/** Tam giác mang thuộc tính `fid` (feature id = k cho cả 3 đỉnh), k = 0..n−1 lần lượt mỗi tam giác. */
function triFeatures(n) {
  return Array.from({ length: n }, (_, k) => {
    const t = triMesh();
    t.position.x = 20 * k;
    t.geometry.setAttribute('fid', new THREE.Float32BufferAttribute([k, k, k], 1));
    return t;
  });
}

test('bảng thuộc tính: byteLength của bufferView ĐÚNG độ dài dữ liệu (INT32/FLOAT32/BOOLEAN/STRING + stringOffsets), byteOffset căn 4', async () => {
  // 3 hàng: INT32 12 B, FLOAT32 12 B, BOOLEAN 1 B, chuỗi 'A'+'BC'+'DEF' = 6 B, stringOffsets 4×4 = 16 B (bản đệm bội 8 sẽ là 16/16/8/8)
  const props = [{ ma: 'A', tang: 1, cao: 1.5, co: true }, { ma: 'BC', tang: -2, cao: 2.5, co: false }, { ma: 'DEF', tang: 3, cao: 3.5, co: true }];
  const r = await writeGlb(triFeatures(3), { features: { name: 'thu', ids: 'fid', props } });
  const { doc, json } = await readBack(r.buf);
  const tp = json.extensions.EXT_structural_metadata.propertyTables[0].properties;
  const len = i => json.bufferViews[i].byteLength;
  assert.equal(len(tp.tang.values), 12, 'INT32');
  assert.equal(len(tp.cao.values), 12, 'FLOAT32');
  assert.equal(len(tp.co.values), 1, 'BOOLEAN');
  assert.equal(len(tp.ma.values), 6, 'STRING values');
  assert.equal(len(tp.ma.stringOffsets), 16, 'stringOffsets');
  const binLen = json.buffers[0].byteLength;
  for (const p of Object.values(tp)) for (const i of [p.values, p.stringOffsets].filter(v => v !== undefined)) {
    const bv = json.bufferViews[i];
    assert.equal(bv.byteOffset % 4, 0, `bufferView ${i} căn 4`);
    assert.ok(bv.byteLength > 0 && bv.byteOffset + bv.byteLength <= binLen, `bufferView ${i} nằm trong buffer`);
  }
  // các view của bảng không chồng nhau
  const views = Object.values(tp).flatMap(p => [p.values, p.stringOffsets]).filter(v => v !== undefined).map(i => json.bufferViews[i]).sort((a, b) => a.byteOffset - b.byteOffset);
  for (let i = 1; i < views.length; i++) assert.ok(views[i].byteOffset >= views[i - 1].byteOffset + views[i - 1].byteLength, 'không chồng');
  // đọc lại vẫn đúng giá trị
  const t = doc.getRoot().getExtension('EXT_structural_metadata').listPropertyTables()[0];
  const so = new Uint32Array(t.getProperty('ma').getStringOffsets().slice().buffer);
  const str = Buffer.from(t.getProperty('ma').getValues());
  assert.deepEqual([0, 1, 2].map(i => str.subarray(so[i], so[i + 1]).toString('utf8')), ['A', 'BC', 'DEF']);
  assert.deepEqual([...new Int32Array(t.getProperty('tang').getValues().slice().buffer)], [1, -2, 3]);
  assert.deepEqual([...new Float32Array(t.getProperty('cao').getValues().slice().buffer)], [1.5, 2.5, 3.5]);
});

test('bảng thuộc tính: cột chuỗi toàn rỗng → không ghi vào bảng (không bufferView 0 byte), lớp giữ thuộc tính không bắt buộc, mặc định ""', async () => {
  const props = [{ ma: '', tang: 4 }, { ma: '', tang: 5 }];
  const r = await writeGlb(triFeatures(2), { features: { name: 'thu', ids: 'fid', props, types: { ma: 'STRING' } } });
  const { doc, json } = await readBack(r.buf);
  assert.ok(json.bufferViews.every(bv => bv.byteLength > 0), 'không bufferView 0 byte');
  const meta = json.extensions.EXT_structural_metadata;
  assert.deepEqual(meta.schema.classes.thu.properties.ma, { type: 'STRING', default: '' });
  assert.deepEqual(Object.keys(meta.propertyTables[0].properties), ['tang']);
  assert.equal(meta.propertyTables[0].count, 2);
  const t = doc.getRoot().getExtension('EXT_structural_metadata').listPropertyTables()[0];
  assert.deepEqual([...new Int32Array(t.getProperty('tang').getValues().slice().buffer)], [4, 5]);
  // cột chuỗi có ít nhất một giá trị khác rỗng vẫn ghi đủ (chuỗi rỗng ở giữa)
  const r2 = await writeGlb(triFeatures(2), { features: { name: 'thu', ids: 'fid', props: [{ ma: '' }, { ma: 'X' }] } });
  const j2 = (await readBack(r2.buf)).json;
  const p2 = j2.extensions.EXT_structural_metadata.propertyTables[0].properties.ma;
  assert.equal(j2.bufferViews[p2.values].byteLength, 1);
  assert.equal(j2.bufferViews[p2.stringOffsets].byteLength, 12);
});

test('rỗng: mảng rỗng / chỉ object 0 đỉnh → ném; object 0 đỉnh bị bỏ qua', async () => {
  await assert.rejects(writeGlb([]), { message: 'Không có hình để ghi' });
  const empty = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([], 3)), new THREE.MeshStandardMaterial());
  const im0 = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 4);
  im0.count = 0;
  await assert.rejects(writeGlb([empty, im0]), { message: 'Không có hình để ghi' });
  const tri = triMesh();
  tri.name = 'Tam giác';
  const r = await writeGlb([empty, tri, im0]);
  const { doc } = await readBack(r.buf);
  assert.deepEqual(meshNodes(doc).map(n => n.getName()), ['Tam giác']);
});

test('vật liệu PBR + ma trận thế giới: bbox khớp Box3.setFromObject và hình đọc lại', async () => {
  const a = new THREE.MeshStandardMaterial({ color: 0xff8000, roughness: 0.3, metalness: 0.6, emissive: 0x204060, emissiveIntensity: 0.5, side: THREE.DoubleSide });
  a.name = 'tin-hieu';
  const b = new THREE.MeshStandardMaterial({ color: 0x4d92d4, transparent: true, opacity: 0.4 });
  b.name = 'nuoc';
  const t1 = triMesh(a), t2 = triMesh(a), t3 = triMesh(b);
  const grp = new THREE.Group();
  grp.position.set(500, 3, -200);
  grp.rotation.y = 0.7;
  t2.position.set(20, 5, 0);
  t2.scale.set(2, 1, 3);
  t3.position.set(-30, 0, 40);
  grp.add(t1, t2);
  const r = await writeGlb([grp, t3]);
  const { doc } = await readBack(r.buf);

  const mats = doc.getRoot().listMaterials();
  assert.equal(mats.length, 2, 'một vật liệu glTF cho mỗi vật liệu THREE');
  const ma = mats.find(m => m.getName() === 'tin-hieu'), mb = mats.find(m => m.getName() === 'nuoc');
  const near = (x, y) => x.forEach((v, i) => assert.ok(Math.abs(v - y[i]) < 1e-5, `${x} ≠ ${y}`));
  near(ma.getBaseColorFactor(), [a.color.r, a.color.g, a.color.b, 1]);
  near([ma.getRoughnessFactor(), ma.getMetallicFactor()], [0.3, 0.6]);
  near(ma.getEmissiveFactor(), [a.emissive.r * 0.5, a.emissive.g * 0.5, a.emissive.b * 0.5]);
  assert.equal(ma.getDoubleSided(), true);
  assert.equal(ma.getAlphaMode(), 'OPAQUE');
  assert.equal(mb.getAlphaMode(), 'BLEND');
  near(mb.getBaseColorFactor(), [b.color.r, b.color.g, b.color.b, 0.4]);
  assert.equal(mb.getDoubleSided(), false);
  assert.equal(primOf(doc, 'nuoc').getAttribute('COLOR_0'), null, 'không có thuộc tính color → không COLOR_0');

  const want = new THREE.Box3().setFromObject(grp).union(new THREE.Box3().setFromObject(t3));
  assert.deepEqual(r.bbox, { min: want.min.toArray(), max: want.max.toArray() });
  // Hình đọc lại (đã nhân ma trận node) = hộp bao chính xác theo đỉnh; bbox (kiểu setFromObject, bảo thủ khi xoay) chứa nó.
  const exact = new THREE.Box3().setFromObject(grp, true).union(new THREE.Box3().setFromObject(t3, true));
  const got = getBounds(doc.getRoot().getDefaultScene());
  got.min.forEach((v, i) => assert.ok(Math.abs(v - exact.min.getComponent(i)) < 0.01, `min[${i}] ${v} ≠ ${exact.min.getComponent(i)}`));
  got.max.forEach((v, i) => assert.ok(Math.abs(v - exact.max.getComponent(i)) < 0.01, `max[${i}] ${v} ≠ ${exact.max.getComponent(i)}`));
  for (let i = 0; i < 3; i++) assert.ok(r.bbox.min[i] <= got.min[i] + 0.01 && r.bbox.max[i] >= got.max[i] - 0.01, `bbox chứa hình (trục ${i})`);
});

/** Mặt ngang 3000 × 20 m, hai mức y cách nhau 3 mm trong cùng một mesh (như mảng xanh: cỏ 0,012 dưới sân 0,015). */
function haiMuc(mat) {
  const pos = [];
  for (const [y, z0] of [[0.012, 0], [0.015, -10]]) pos.push(-1500, y, z0, 1500, y, z0, -1500, y, z0 - 10, 1500, y, z0, 1500, y, z0 - 10, -1500, y, z0 - 10);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat ?? new THREE.MeshStandardMaterial());
  m.name = 'Mảng xanh';
  return m;
}
/** Mọi đỉnh của node `name` trong hệ thế giới, sắp xếp. */
function worldVerts(doc, name) {
  const node = meshNodes(doc).find(n => n.getName() === name);
  const W = new THREE.Matrix4().fromArray(node.getWorldMatrix());
  const pos = node.getMesh().listPrimitives()[0].getAttribute('POSITION'), out = [], v = [0, 0, 0];
  for (let i = 0; i < pos.getCount(); i++) { pos.getElement(i, v); out.push(new THREE.Vector3(...v).applyMatrix4(W).toArray()); }
  return { node, pos, verts: out.sort(cmp) };
}

test('exactPosition: mesh được chọn giữ POSITION float32 đúng từng đỉnh (hai mức y cách 3 mm không trùng); mesh khác vẫn lượng tử', async () => {
  const src = haiMuc();
  src.position.set(120, 0, -40); // ma trận node khác đơn vị: phải giữ nguyên, không nhân phép lượng tử
  const want = [];
  const p = src.geometry.getAttribute('position');
  src.updateWorldMatrix(true, false);
  for (let i = 0; i < p.count; i++) want.push(new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i)).applyMatrix4(src.matrixWorld).toArray());
  want.sort(cmp);
  const other = haiMuc();
  other.name = 'Khác';

  // mặc định (không tuỳ chọn): bước lượng tử 1500/32767 ≈ 46 mm → hai mức 0,012 / 0,015 sập về một
  const plain = await readBack((await writeGlb([src, other])).buf);
  const pv = worldVerts(plain.doc, 'Mảng xanh');
  assert.equal(new Set(pv.verts.map(v => v[1].toFixed(4))).size, 1, 'đối chứng: lượng tử 16 bit làm trùng hai mức');

  const r = await writeGlb([src, other], { exactPosition: o => o.name === 'Mảng xanh' });
  const { doc, json } = await readBack(r.buf);
  const ex = worldVerts(doc, 'Mảng xanh');
  assert.equal(ex.pos.getComponentType(), 5126, 'POSITION FLOAT');
  assert.equal(ex.pos.getNormalized(), false);
  assert.deepEqual(ex.node.getMatrix(), src.matrixWorld.toArray(), 'ma trận node = matrixWorld gốc');
  assert.equal(ex.verts.length, want.length);
  ex.verts.forEach((v, i) => v.forEach((c, k) => assert.ok(Math.abs(c - want[i][k]) < 1e-9, `đỉnh ${i}[${k}] ${c} ≠ ${want[i][k]}`)));
  assert.deepEqual([...new Set(ex.verts.map(v => v[1]))].sort(), [Math.fround(0.012), Math.fround(0.015)]);
  // mesh không được chọn: vẫn lượng tử như cũ
  assert.equal(worldVerts(doc, 'Khác').pos.getComponentType(), 5122, 'mesh khác vẫn SHORT');
  // thuộc tính tạm không lọt ra GLB; vẫn nén meshopt; tất định từng byte
  for (const m of json.meshes) for (const pr of m.primitives) assert.deepEqual(Object.keys(pr.attributes).sort(), ['NORMAL', 'POSITION']);
  assert.ok(json.extensionsUsed.includes('EXT_meshopt_compression'));
  const again = await writeGlb([haiMuc(), other].map((m, i) => { if (!i) m.position.set(120, 0, -40); return m; }), { exactPosition: o => o.name === 'Mảng xanh' });
  assert.ok(again.buf.equals(r.buf), 'tất định: cùng đầu vào → cùng byte');
});

test('exactPosition: dùng chung geometry giữa mesh chọn / không chọn; InstancedMesh không bị đụng', async () => {
  const a = haiMuc(), b = new THREE.Mesh(a.geometry, a.material);
  b.name = 'Khác';
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial(), 2);
  im.name = 'Mảng xanh';
  im.setMatrixAt(0, new THREE.Matrix4().makeTranslation(5, 0, 5)); im.setMatrixAt(1, new THREE.Matrix4().makeTranslation(-5, 0, 5));
  const { doc } = await readBack((await writeGlb([a, b, im], { exactPosition: o => o.name === 'Mảng xanh' })).buf);
  const types = meshNodes(doc).map(n => [n.getName(), n.getMesh().listPrimitives()[0].getAttribute('POSITION').getComponentType(), !!n.getExtension('EXT_mesh_gpu_instancing')]);
  assert.deepEqual(types, [['Mảng xanh', 5126, false], ['Khác', 5122, false], ['Mảng xanh', 5122, true]]);
});
