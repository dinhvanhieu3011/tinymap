// layer-cong-trinh.mjs: lớp 3D Tiles `cong-trinh` từ các GLB đã đặt (hộp thô ở ô xa, GLB đầy đủ ở lá, refine REPLACE).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO, Logger } from '@gltf-transform/core';
import { KHRMeshQuantization, EXTMeshoptCompression, EXTMeshGPUInstancing, EXTMeshFeatures, EXTStructuralMetadata } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three';
import { buildCongTrinhLayer, placementMatrix, COARSE_MATERIAL, FLAT_H, MIN_AREA, MAX_COMPONENTS, COARSE_GREY, bodyBoxes, siteRole, tint } from '../server/tiles/layer-cong-trinh.mjs';
import { placeholderBox } from '../src/saban/placement-logic.js';
import { MAX_LEAF_BYTES } from '../server/tiles/gltf-out.mjs';
import { LEAF_SIZE } from '../server/tiles/layer-tiles.mjs';
import { placementToObject } from '../src/saban/transform.js';
import { addBox, makeTiny, toGlb } from './helpers/make-glb.mjs';
import { createStore } from '../server/store.mjs';
import { makeEllipsoidProjection } from '../src/saban/proj.js';

const REAL = fileURLToPath(new URL('../data/du-an/songkhoai/', import.meta.url));
const DATA = fileURLToPath(new URL('../data/', import.meta.url));
const TMP = [];
async function tmpDir() { const d = await fs.mkdtemp(path.join(os.tmpdir(), 'tiles-ct-')); TMP.push(d); return d; }
after(() => Promise.all(TMP.map(d => fs.rm(d, { recursive: true, force: true }))));

// phép chiếu giả: lon/lat chính là mét (Đông, Bắc)
const P = { toXY: (lon, lat) => [lon, lat], toLL: (x, y) => [x, y] };

let ioP = null;
function io() {
  ioP ??= MeshoptDecoder.ready.then(() => {
    const x = new NodeIO()
      .registerExtensions([KHRMeshQuantization, EXTMeshoptCompression, EXTMeshGPUInstancing, EXTMeshFeatures, EXTStructuralMetadata])
      .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    x.setLogger(new Logger(Logger.Verbosity.SILENT));
    return x;
  });
  return ioP;
}
const tilesOf = ts => { const out = []; const w = (t, parent) => { out.push({ t, parent }); (t.children || []).forEach(c => w(c, t)); }; w(ts.root, null); return out; };

/** Hộp w×h×d dời xuống `dy` (đáy mẫu ở y = dy) → GLB; tuỳ chọn ảnh kết cấu `image` (byte bất kỳ, image/png). */
async function boxGlb([w, h, d], { dy = 0, image = null } = {}) {
  const doc = new Document();
  doc.setLogger(new Logger(Logger.Verbosity.SILENT));
  const buffer = doc.createBuffer();
  const mesh = addBox(doc, buffer, [w, h, d], 'hop');
  const mat = doc.createMaterial('vo').setBaseColorFactor([0.8, 0.5, 0.2, 1]);
  if (image) mat.setBaseColorTexture(doc.createTexture('anh').setImage(image).setMimeType('image/png'));
  mesh.listPrimitives()[0].setMaterial(mat);
  doc.createScene('s').addChild(doc.createNode('Hop').setMesh(mesh).setTranslation([0, dy, 0]));
  return toGlb(doc);
}
const bboxOf = ([w, h, d], dy = 0, heSo = 1) => ({ x: w * heSo, y: h * heSo, z: d * heSo, min: [0, dy * heSo, 0], max: [w * heSo, (h + dy) * heSo, d * heSo] });

/** Bộ đọc mô hình trong bộ nhớ, đếm lần gọi theo tệp. */
function reader(files) {
  const calls = new Map();
  const readModel = async f => { calls.set(f, (calls.get(f) || 0) + 1); const v = files[f]; if (v instanceof Error) throw v; return v ?? null; };
  return { readModel, calls };
}
const asset = (id, file, size, extra = {}) => ({ id, ten: 'Mẫu ' + id, loai: 'cong-trinh', file, bbox: bboxOf(size), heSo: 1, ...extra });
const ct = (id, moHinh, lon, lat, extra = {}) => ({ id, moHinh, lon, lat, z: 0, xoay: 0, tiLe: 1, trangThai: 'da-dat', ...extra });

/** Bảng thuộc tính của GLB → [{ cột: giá trị }]. */
async function rowsOf(buf) {
  const doc = await (await io()).readBinary(new Uint8Array(buf));
  const meta = doc.getRoot().getExtension('EXT_structural_metadata');
  assert.ok(meta, 'có EXT_structural_metadata');
  const t = meta.listPropertyTables()[0];
  const n = t.getCount();
  const cols = {};
  for (const k of ['ma_cho_dat', 'ma_mo_hinh', 'ten_mo_hinh', 'loai']) {
    const p = t.getProperty(k);
    assert.ok(p, `cột ${k}`);
    const v = Buffer.from(p.getValues()), so = p.getStringOffsets(), o = new Uint32Array(so.buffer.slice(so.byteOffset, so.byteOffset + so.byteLength));
    cols[k] = Array.from({ length: n }, (_, i) => v.subarray(o[i], o[i + 1]).toString('utf8'));
  }
  const cls = meta.getSchema().getClass(t.getClass());
  for (const k of Object.keys(cols)) assert.equal(cls.getProperty(k).getType(), 'STRING', `${k} kiểu STRING`);
  return { doc, rows: Array.from({ length: n }, (_, i) => Object.fromEntries(Object.entries(cols).map(([k, v]) => [k, v[i]]))) };
}

/** Mỗi primitive: id đối tượng (hằng trên primitive) + đỉnh thế giới. */
function primsOf(doc) {
  const out = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = new THREE.Matrix4().fromArray(node.getWorldMatrix());
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION'), fa = prim.getAttribute('_FEATURE_ID_0');
      const ids = new Set(); for (let i = 0; i < (fa?.getCount() ?? 0); i++) ids.add(fa.getScalar(i));
      const fx = prim.getExtension('EXT_mesh_features');
      const verts = [];
      for (let i = 0, e = []; i < pos.getCount(); i++) verts.push(new THREE.Vector3().fromArray(pos.getElement(i, e)).applyMatrix4(m));
      out.push({ node, prim, ids: [...ids], verts, material: prim.getMaterial()?.getName(), featureCount: fx?.listFeatureIDs()[0]?.getFeatureCount() });
    }
  }
  return out;
}

/** Cấu trúc tileset hợp lệ (REPLACE, error giảm dần, content.uri ↔ tệp) → { ts, glbs: Map<uri, buf>, list }. */
async function checkLayer(info) {
  const ts = JSON.parse(await fs.readFile(path.join(info.dir, 'tileset.json'), 'utf8'));
  assert.equal(ts.asset.version, '1.1');
  assert.equal(ts.root.transform, undefined);
  const list = tilesOf(ts);
  assert.equal(list.length, info.tiles);
  for (const { t, parent } of list) {
    assert.equal(t.refine, 'REPLACE');
    if (parent) assert.ok(t.geometricError < parent.geometricError, 'geometricError giảm dần');
    if (!t.children) assert.equal(t.geometricError, 0);
  }
  const uris = list.filter(x => x.t.content).map(x => x.t.content.uri).sort();
  const files = (await fs.readdir(info.dir)).filter(f => f.endsWith('.glb')).sort();
  assert.deepEqual(uris, files, 'content.uri ↔ tệp .glb, không trỏ treo');
  const glbs = new Map();
  let bytes = 0;
  for (const f of files) { const b = await fs.readFile(path.join(info.dir, f)); assert.ok(b.length <= MAX_LEAF_BYTES); bytes += b.length; glbs.set(f, b); }
  assert.equal(bytes, info.bytes);
  assert.equal(files.length, info.files);
  return { ts, glbs, list };
}

const near = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≠ ${b}`);

test('(a) placementMatrix: gốc mẫu và điểm (0,0,−1) trùng placementToObject (xoay 90, tiLe 2, z 3, nâng đáy, heSo)', () => {
  const c = { lon: 120, lat: -40, z: 3, xoay: 90, tiLe: 2 };
  const t = placementToObject(c, P);
  // bbox đáy ở y = 0 → không nâng; heSo 1
  const m = placementMatrix(c, P, { min: [0, 0, 0], max: [10, 4, 20] }, 1);
  const o = new THREE.Vector3(0, 0, 0).applyMatrix4(m), n = new THREE.Vector3(0, 0, -1).applyMatrix4(m);
  near(o.x, t.x, 1e-6); near(o.y, t.y, 1e-6); near(o.z, t.z, 1e-6);
  // xoay 90: Bắc của mẫu → Đông; × tiLe 2
  near(n.x, t.x + 2, 1e-6, 'x'); near(n.y, t.y, 1e-6, 'y'); near(n.z, t.z, 1e-6, 'z');
  near(n.x, t.x - Math.sin(t.rotY) * 2, 1e-6); near(n.z, t.z - Math.cos(t.rotY) * 2, 1e-6);
  // đáy mẫu ở y = −1 (bbox đã nhân heSo 0,5): nâng 1 × tiLe 2; điểm mẫu (0,−2,0) chưa nhân heSo → chạm y = z
  const m2 = placementMatrix(c, P, { min: [0, -1, 0], max: [5, 1, 10] }, 0.5);
  const b = new THREE.Vector3(0, -2, 0).applyMatrix4(m2);
  near(b.x, t.x, 1e-6); near(b.y, 3, 1e-6); near(b.z, t.z, 1e-6);
  const o2 = new THREE.Vector3(0, 0, 0).applyMatrix4(m2);
  near(o2.y, 3 + 2 * 1, 1e-6, 'gốc mẫu nâng tiLe × groundOffset');
});

test('(b) mẫu thiếu tệp → bỏ chỗ đặt, log một lần với mã chỗ đặt, lớp vẫn dựng', async () => {
  const tiny = await toGlb(makeTiny());
  const canh = {
    thuVien: [asset('mh-a', 'a.glb', [10, 4, 20]), asset('mh-mat', 'mat.glb', [5, 5, 5]), asset('mh-loi', 'loi.glb', [5, 5, 5])],
    congTrinh: [ct('ct-1', 'mh-a', 10, 10), ct('ct-2', 'mh-mat', 30, 10), ct('ct-3', 'mh-loi', 50, 10)],
  };
  const enoent = Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' });
  const { readModel } = reader({ 'a.glb': tiny, 'mat.glb': null, 'loi.glb': enoent });
  const logs = [];
  const outDir = await tmpDir();
  const info = await buildCongTrinhLayer(canh, { proj: P, readModel, outDir, log: m => logs.push(m) });
  assert.ok(info);
  assert.equal(info.dir, path.join(outDir, 'cong-trinh'));
  assert.equal(logs.length, 2, logs.join('\n'));
  assert.ok(logs[0].includes('ct-2') && logs[0].includes('mat.glb'), logs[0]);
  assert.ok(logs[1].includes('ct-3') && logs[1].includes('loi.glb'), logs[1]);
  const { glbs } = await checkLayer(info);
  const ids = [];
  for (const buf of glbs.values()) ids.push(...(await rowsOf(buf)).rows.map(r => r.ma_cho_dat));
  assert.deepEqual(ids.sort(), ['ct-1', 'ct-1'], 'chỉ ct-1: một hộp thô + một bản đầy đủ');
});

test('(c) mọi chỗ đặt cho-dat hoặc không có chỗ đặt → null, không thư mục', async () => {
  const tiny = await toGlb(makeTiny());
  const { readModel, calls } = reader({ 'a.glb': tiny });
  for (const congTrinh of [[], [ct('ct-1', 'mh-a', 0, 0, { trangThai: 'cho-dat' })], undefined]) {
    const outDir = await tmpDir();
    const r = await buildCongTrinhLayer({ thuVien: [asset('mh-a', 'a.glb', [10, 4, 20])], congTrinh }, { proj: P, readModel, outDir });
    assert.equal(r, null);
    assert.ok(!existsSync(path.join(outDir, 'cong-trinh')));
  }
  assert.equal(calls.size, 0, 'không đọc mô hình khi không có chỗ đặt');
  // chỉ còn chỗ đặt có mẫu thiếu tệp → null, log
  const logs = [];
  const outDir = await tmpDir();
  const r = await buildCongTrinhLayer({ thuVien: [asset('mh-a', 'x.glb', [1, 1, 1])], congTrinh: [ct('ct-9', 'mh-a', 0, 0)] }, { proj: P, readModel, outDir, log: m => logs.push(m) });
  assert.equal(r, null);
  assert.equal(logs.length, 1);
  assert.ok(!existsSync(path.join(outDir, 'cong-trinh')));
});

test('(d) chỗ đặt mẫu loại cay (và den, khac) vẫn vào lớp cong-trinh, cột loai đúng', async () => {
  const tiny = await toGlb(makeTiny());
  const canh = {
    thuVien: [asset('mh-a', 'a.glb', [10, 4, 20]), asset('mh-cay', 'a.glb', [10, 4, 20], { loai: 'cay' }), asset('mh-den', 'a.glb', [10, 4, 20], { loai: 'den' }), asset('mh-k', 'a.glb', [10, 4, 20], { loai: 'la' })],
    congTrinh: [ct('ct-1', 'mh-a', 10, 10), ct('ct-cay', 'mh-cay', 40, 10), ct('ct-den', 'mh-den', 70, 10), ct('ct-k', 'mh-k', 100, 10)],
  };
  const info = await buildCongTrinhLayer(canh, { proj: P, readModel: reader({ 'a.glb': tiny }).readModel, outDir: await tmpDir() });
  const { glbs } = await checkLayer(info);
  const rows = [];
  for (const buf of glbs.values()) rows.push(...(await rowsOf(buf)).rows);
  const byId = Object.fromEntries(rows.map(r => [r.ma_cho_dat, r]));
  assert.deepEqual(Object.keys(byId).sort(), ['ct-1', 'ct-cay', 'ct-den', 'ct-k']);
  assert.equal(byId['ct-cay'].loai, 'cay');
  assert.equal(byId['ct-den'].loai, 'den');
  assert.equal(byId['ct-k'].loai, 'khac', 'loại lạ → khac (loaiOf)');
  assert.deepEqual(byId['ct-1'], { ma_cho_dat: 'ct-1', ma_mo_hinh: 'mh-a', ten_mo_hinh: 'Mẫu mh-a', loai: 'cong-trinh' });
});

test('(e) cùng mẫu đặt nhiều lần → readModel gọi một lần mỗi tệp; nhiều bản trong một lá dùng chung hình + kết cấu', async () => {
  const img = Buffer.alloc(2 * 1024 * 1024, 7); // "ảnh" 2 MB: chép 20 lần thì vượt MAX_LEAF_BYTES
  const big = await boxGlb([4, 4, 4], { image: img });
  const tiny = await toGlb(makeTiny());
  const congTrinh = [];
  for (let i = 0; i < 20; i++) congTrinh.push(ct('ct-' + i, 'mh-big', 10 + (i % 5) * 20, 10 + Math.floor(i / 5) * 20, { xoay: i * 17 }));
  congTrinh.push(ct('ct-t1', 'mh-t', 200, 200), ct('ct-t2', 'mh-t', 220, 200));
  const canh = { thuVien: [asset('mh-big', 'big.glb', [4, 4, 4]), asset('mh-t', 'tiny.glb', [10, 4, 20])], congTrinh };
  const { readModel, calls } = reader({ 'big.glb': big, 'tiny.glb': tiny });
  const info = await buildCongTrinhLayer(canh, { proj: P, readModel, outDir: await tmpDir() });
  assert.deepEqual(Object.fromEntries(calls), { 'big.glb': 1, 'tiny.glb': 1 });
  const { glbs } = await checkLayer(info);
  // 22 chỗ trong một ô 350 m → một lá; ảnh 2 MB chỉ một lần
  let leaf = null;
  for (const [f, buf] of glbs) { const { doc, rows } = await rowsOf(buf); if (doc.getRoot().listTextures().length) leaf = { f, buf, doc, rows }; }
  assert.ok(leaf, 'có lá chứa mẫu có kết cấu');
  assert.equal(leaf.rows.length, 22);
  assert.equal(leaf.doc.getRoot().listTextures().length, 1, 'một kết cấu dùng chung');
  assert.ok(leaf.buf.length < img.length + 200 * 1024, `lá ${leaf.buf.length} B ≈ một mẫu, không phải 20 bản`);
  // 20 bản của mẫu big: mỗi bản một id đối tượng riêng, cùng accessor POSITION
  const prims = primsOf(leaf.doc).filter(p => p.material === 'vo');
  assert.equal(prims.length, 20);
  assert.equal(new Set(prims.map(p => p.prim.getAttribute('POSITION'))).size, 1, 'POSITION dùng chung');
  assert.deepEqual(prims.map(p => p.ids.length), Array(20).fill(1));
  const ids = prims.map(p => p.ids[0]);
  assert.equal(new Set(ids).size, 20);
  for (const p of prims) assert.ok(leaf.rows[p.ids[0]].ma_cho_dat.startsWith('ct-') && leaf.rows[p.ids[0]].ma_mo_hinh === 'mh-big');
});

test('(f) lá: đỉnh mẫu sau đặt khớp T·R_y(−xoay)·S(tiLe)·T(0,groundOffset,0)·heSo (sai số = một bước lượng tử 16 bit)', async () => {
  // hộp 10×4×20, đáy mẫu ở y = −2 (chưa nhân heSo); heSo 0,5 → bbox đáy −1, nâng 1
  const glb = await boxGlb([10, 4, 20], { dy: -2 });
  const heSo = 0.5;
  const a = { id: 'mh-h', ten: 'Hộp', loai: 'khac', file: 'h.glb', bbox: bboxOf([10, 4, 20], -2, heSo), heSo };
  const c = ct('ct-h', 'mh-h', 123.4, 56.7, { xoay: 90, tiLe: 2, z: 3 });
  const info = await buildCongTrinhLayer({ thuVien: [a], congTrinh: [c] }, { proj: P, readModel: reader({ 'h.glb': glb }).readModel, outDir: await tmpDir() });
  const { glbs, list } = await checkLayer(info);
  const leafUri = list.find(x => !x.t.children).t.content.uri;
  const { doc, rows } = await rowsOf(glbs.get(leafUri));
  assert.deepEqual(rows.map(r => r.ma_cho_dat), ['ct-h']);
  const verts = primsOf(doc).flatMap(p => p.verts);
  // kỳ vọng độc lập với placementMatrix: placementToObject + công thức xoay của transform.js
  const t = placementToObject(c, P), s = c.tiLe, lift = -a.bbox.min[1];
  const want = [];
  for (const x of [0, 10]) for (const y of [0, 4]) for (const z of [0, 20]) {
    const mx = heSo * x, my = heSo * (y - 2) + lift, mz = heSo * z; // trong mẫu (đã heSo, đã nâng)
    const rx = mx * Math.cos(t.rotY) + mz * Math.sin(t.rotY), rz = -mx * Math.sin(t.rotY) + mz * Math.cos(t.rotY);
    want.push([t.x + s * rx, t.y + s * my, t.z + s * rz]);
  }
  // Sai số cho phép = một bước lượng tử POSITION 16 bit của meshopt (gltf-transform quantize: khối = hộp mesh, bước = nửa cạnh
  // lớn nhất / 32767 theo mỗi trục) × tỉ lệ thế giới: nửa cạnh 10 (đơn vị tệp) × heSo 0,5 × tiLe 2 / 32767 ≈ 3,05e-4 m.
  // (Bản thân ma trận được kiểm tới 1e-6 ở (a); ở đây chỉ còn sai số lượng tử.)
  const tol = (10 * heSo * s) / 32767;
  assert.ok(tol < 3.1e-4);
  for (const w of want) assert.ok(verts.some(v => Math.abs(v.x - w[0]) <= tol && Math.abs(v.y - w[1]) <= tol && Math.abs(v.z - w[2]) <= tol), `góc ${w}`);
  near(Math.min(...verts.map(v => v.y)), 3, tol, 'đáy chạm z');
  // xoay 90: mẫu dài 20 (Nam của mẫu, +z) → hướng Tây
  const xs = verts.map(v => v.x);
  near(Math.max(...xs) - Math.min(...xs), 2 * heSo * 20, 2 * tol);
});

test('(g) cho-dat bị loại; moHinh không có trong thư viện → loại + log', async () => {
  const tiny = await toGlb(makeTiny());
  const canh = {
    thuVien: [asset('mh-a', 'a.glb', [10, 4, 20])],
    congTrinh: [ct('ct-1', 'mh-a', 10, 10), ct('ct-cho', 'mh-a', 20, 10, { trangThai: 'cho-dat' }), ct('ct-ma', 'mh-khong-co', 30, 10)],
  };
  const logs = [];
  const info = await buildCongTrinhLayer(canh, { proj: P, readModel: reader({ 'a.glb': tiny }).readModel, outDir: await tmpDir(), log: m => logs.push(m) });
  assert.equal(logs.length, 1);
  assert.ok(logs[0].includes('ct-ma') && logs[0].includes('mh-khong-co'), logs[0]);
  const { glbs } = await checkLayer(info);
  const ids = new Set();
  for (const buf of glbs.values()) for (const r of (await rowsOf(buf)).rows) ids.add(r.ma_cho_dat);
  assert.deepEqual([...ids], ['ct-1']);
});

test('(h) ô thô: một hộp mỗi chỗ đặt mang id đối tượng; lá (con trực tiếp) THAY THẾ; cấu trúc hợp lệ', async () => {
  const tiny = await toGlb(makeTiny());
  // ba chỗ trong ba lá 350 m khác nhau, hai chung một nút 700 m
  const canh = {
    thuVien: [asset('mh-a', 'a.glb', [10, 4, 20])],
    congTrinh: [ct('ct-1', 'mh-a', 10, 10), ct('ct-2', 'mh-a', 400, 10, { tiLe: 3, xoay: 45 }), ct('ct-3', 'mh-a', 10, 1000)],
  };
  const info = await buildCongTrinhLayer(canh, { proj: P, readModel: reader({ 'a.glb': tiny }).readModel, outDir: await tmpDir() });
  const { glbs, list } = await checkLayer(info);
  const coarseOf = new Map(), leafOf = new Map();
  for (const { t, parent } of list) {
    if (!t.content) continue;
    const { doc, rows } = await rowsOf(glbs.get(t.content.uri));
    const prims = primsOf(doc);
    if (t.children) {
      // ô thô: chỉ hộp xám, một mesh mỗi chỗ, mỗi hộp đúng một id, id ↔ hàng
      assert.ok(prims.every(p => p.material === COARSE_MATERIAL));
      assert.equal(prims.length, rows.length);
      assert.deepEqual(prims.map(p => p.ids.length), Array(rows.length).fill(1));
      assert.deepEqual(prims.map(p => p.ids[0]).sort(), rows.map((_, i) => i));
      for (const p of prims) assert.equal(p.verts.length, 24, 'hộp');
      for (const r of rows) { assert.ok(!coarseOf.has(r.ma_cho_dat)); coarseOf.set(r.ma_cho_dat, t); }
      assert.ok(t.children.every(c => !c.children), 'ô thô là cha trực tiếp của lá');
    } else {
      assert.ok(prims.every(p => p.material !== COARSE_MATERIAL));
      for (const r of rows) { assert.ok(!leafOf.has(r.ma_cho_dat)); leafOf.set(r.ma_cho_dat, { t, parent }); }
    }
  }
  assert.deepEqual([...coarseOf.keys()].sort(), ['ct-1', 'ct-2', 'ct-3']);
  assert.deepEqual([...leafOf.keys()].sort(), ['ct-1', 'ct-2', 'ct-3']);
  for (const id of coarseOf.keys()) assert.equal(leafOf.get(id).parent, coarseOf.get(id), `${id}: lá là con của ô thô chứa hộp`);
  assert.equal(new Set(coarseOf.values()).size, 2);
  // hộp thô của ct-2 (tiLe 3, xoay 45) phủ đúng hình đầy đủ của nó
  const box = async (id, coarse) => {
    const t = coarse ? coarseOf.get(id) : leafOf.get(id).t;
    const { doc, rows } = await rowsOf(glbs.get(t.content.uri));
    const k = rows.findIndex(r => r.ma_cho_dat === id);
    const b = new THREE.Box3();
    for (const p of primsOf(doc)) if (p.ids[0] === k) for (const v of p.verts) b.expandByPoint(v);
    return b;
  };
  const [bc, bl] = [await box('ct-2', true), await box('ct-2', false)];
  // sai số: một bước lượng tử 16 bit của mỗi bên — nửa cạnh lớn nhất 10 (mẫu 10×4×20) × tiLe 3 / 32767 ≈ 9,2e-4 m
  const tol = (10 * 3) / 32767;
  for (const k of ['x', 'y', 'z']) { near(bc.min[k], bl.min[k], 2 * tol, 'min ' + k); near(bc.max[k], bl.max[k], 2 * tol, 'max ' + k); }
  near(bc.min.y, 0, tol, 'hộp chạm đất');
  // ô thô: error > 0, lá 0; ô thô vừa với lá (cạnh 2 × LEAF_SIZE)
  for (const t of new Set(coarseOf.values())) assert.ok(t.geometricError > 0 && t.geometricError <= 2 * LEAF_SIZE);
});

test('(i) tất định: hai lần dựng → tileset.json và GLB giống từng byte', async () => {
  const tiny = await toGlb(makeTiny()), tex = await boxGlb([3, 6, 3], { image: Buffer.alloc(1000, 3), dy: -1 });
  const canh = {
    thuVien: [asset('mh-a', 'a.glb', [10, 4, 20]), asset('mh-b', 'b.glb', [3, 6, 3])],
    congTrinh: [ct('ct-1', 'mh-a', 10, 10, { xoay: 33, tiLe: 1.5, z: 2 }), ct('ct-2', 'mh-b', 400, 10), ct('ct-3', 'mh-b', 30, 900, { xoay: 200 })],
  };
  const dirs = [];
  for (let k = 0; k < 2; k++) {
    const outDir = await tmpDir();
    await buildCongTrinhLayer(canh, { proj: P, readModel: reader({ 'a.glb': tiny, 'b.glb': tex }).readModel, outDir });
    dirs.push(path.join(outDir, 'cong-trinh'));
  }
  const fa = (await fs.readdir(dirs[0])).sort(), fb = (await fs.readdir(dirs[1])).sort();
  assert.deepEqual(fa, fb);
  assert.ok(fa.length >= 4);
  for (const f of fa) assert.ok((await fs.readFile(path.join(dirs[0], f))).equals(await fs.readFile(path.join(dirs[1], f))), f);
});

test('(j) GLB hỏng → bỏ chỗ đặt + log, các chỗ khác vẫn dựng', async () => {
  const tiny = await toGlb(makeTiny());
  const canh = {
    thuVien: [asset('mh-a', 'a.glb', [10, 4, 20]), asset('mh-hong', 'hong.glb', [1, 1, 1]), asset('mh-rong', 'rong.glb', [1, 1, 1])],
    congTrinh: [ct('ct-1', 'mh-a', 10, 10), ct('ct-h1', 'mh-hong', 20, 10), ct('ct-h2', 'mh-hong', 30, 10), ct('ct-r', 'mh-rong', 40, 10)],
  };
  const rong = await toGlb((() => { const d = new Document(); d.setLogger(new Logger(Logger.Verbosity.SILENT)); d.createScene('s').addChild(d.createNode('x')); return d; })());
  const { readModel, calls } = reader({ 'a.glb': tiny, 'hong.glb': Buffer.from('không phải GLB, chỉ là chữ'), 'rong.glb': rong });
  const logs = [];
  const info = await buildCongTrinhLayer(canh, { proj: P, readModel, outDir: await tmpDir(), log: m => logs.push(m) });
  assert.equal(calls.get('hong.glb'), 1);
  assert.equal(logs.length, 3, logs.join('\n'));
  assert.ok(logs[0].includes('ct-h1') && logs[1].includes('ct-h2') && logs[2].includes('ct-r'));
  const { glbs } = await checkLayer(info);
  const ids = new Set();
  for (const buf of glbs.values()) for (const r of (await rowsOf(buf)).rows) ids.add(r.ma_cho_dat);
  assert.deepEqual([...ids], ['ct-1']);
});

test('(k) một chỗ đặt riêng đã vượt MAX_LEAF_BYTES → lỗi nêu mã chỗ đặt', async () => {
  const huge = await boxGlb([2, 2, 2], { image: Buffer.alloc(MAX_LEAF_BYTES + 1024, 1) });
  const canh = { thuVien: [asset('mh-to', 'to.glb', [2, 2, 2])], congTrinh: [ct('ct-to', 'mh-to', 5, 5)] };
  await assert.rejects(
    buildCongTrinhLayer(canh, { proj: P, readModel: reader({ 'to.glb': huge }).readModel, outDir: await tmpDir() }),
    e => /ct-to/.test(e.message) && /MAX_LEAF_BYTES/.test(e.message),
  );
});

test('(l) Asset thiếu bbox → nâng đáy theo hình đo trên mẫu × heSo (như placement.js liftOf)', async () => {
  const glb = await boxGlb([4, 6, 4], { dy: -3 }); // đáy tệp y = −3; heSo 2 → đáy −6 m, nâng 6
  const a = { id: 'mh-n', ten: 'N', loai: 'cong-trinh', file: 'n.glb', bbox: null, heSo: 2 };
  const info = await buildCongTrinhLayer({ thuVien: [a], congTrinh: [ct('ct-n', 'mh-n', 5, 5, { z: 1 })] }, { proj: P, readModel: reader({ 'n.glb': glb }).readModel, outDir: await tmpDir() });
  const { glbs, list } = await checkLayer(info);
  for (const { t } of list.filter(x => x.t.content)) {
    const verts = primsOf((await rowsOf(glbs.get(t.content.uri))).doc).flatMap(p => p.verts);
    const ys = verts.map(v => v.y), tol = 12 / 32767;
    near(Math.min(...ys), 1, tol, `${t.content.uri} đáy`);
    near(Math.max(...ys), 13, tol, `${t.content.uri} đỉnh`);
  }
});

/**
 * GLB nhiều nút: parts = [{ name, size: [w,h,d], at: [x,y,z], parent? }] (hộp góc (0,0,0)→(w,h,d) dời tới `at`); parent = tên
 * nút nhóm (tạo nút rỗng tên đó, gốc 0). → { buf, bbox (đơn vị tệp) }.
 */
async function partsGlb(parts, { rootName = 'LOT', colors = {} } = {}) {
  const doc = new Document();
  doc.setLogger(new Logger(Logger.Verbosity.SILENT));
  const buffer = doc.createBuffer();
  const scene = doc.createScene('s');
  const root = doc.createNode(rootName);
  scene.addChild(root);
  const groups = new Map();
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  parts.forEach(({ name, size, at, parent }, i) => {
    const mesh = addBox(doc, buffer, size, 'm' + i);
    if (colors[name]) mesh.listPrimitives()[0].setMaterial(doc.createMaterial(name).setBaseColorFactor([...colors[name], 1]));
    const node = doc.createNode(name).setMesh(mesh).setTranslation(at);
    if (parent) {
      if (!groups.has(parent)) { const g = doc.createNode(parent); root.addChild(g); groups.set(parent, g); }
      groups.get(parent).addChild(node);
    } else root.addChild(node);
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], at[k]); max[k] = Math.max(max[k], at[k] + size[k]); }
  });
  return { buf: await toGlb(doc), bbox: { min, max } };
}
/** Hộp bao (hệ cảnh) của từng primitive ô thô theo mã chỗ đặt → { [ma_cho_dat]: { box: Box3, verts, prims } }. */
async function coarseOf(info) {
  const { glbs, list } = await checkLayer(info);
  const out = {};
  for (const { t } of list) {
    if (!t.content || !t.children) continue;
    const { doc, rows } = await rowsOf(glbs.get(t.content.uri));
    for (const p of primsOf(doc)) {
      assert.equal(p.material, COARSE_MATERIAL);
      assert.equal(p.ids.length, 1, 'một primitive thô = một chỗ đặt');
      const id = rows[p.ids[0]].ma_cho_dat;
      assert.ok(!out[id], `${id}: đúng một primitive thô`);
      const box = new THREE.Box3(); p.verts.forEach(v => box.expandByPoint(v));
      out[id] = { box, verts: p.verts, rows };
    }
  }
  return out;
}
const nearBox = (box, min, max, tol, msg) => ['x', 'y', 'z'].forEach((k, i) => { near(box.min[k], min[i], tol, `${msg} min.${k}`); near(box.max[k], max[i], tol, `${msg} max.${k}`); });

test('(m) ô thô theo THÂN công trình: mẫu có khuôn viên (site/ground, sân phẳng không tên) + một nhà → hộp = nhà', async () => {
  const { buf, bbox } = await partsGlb([
    { name: 'ground', parent: 'site', size: [200, 0.2, 200], at: [-60, -0.2, -160] },
    { name: 'fence_01', parent: 'site', size: [200, 2.5, 0.3], at: [-60, 0, -160] },
    { name: 'trees', parent: 'site', size: [5, 9, 5], at: [-50, 0, -150] },
    { name: 'pitch_surface', size: [150, 0.3, 120], at: [-40, 0, -140] }, // phẳng sát đáy, tên không có trong BODY_SKIP
    { name: 'office_walls', size: [20, 10, 30], at: [50, 0, -60] },
  ]);
  assert.deepEqual(bbox, { min: [-60, -0.2, -160], max: [140, 10, 40] });
  const a = { id: 'mh-lo', ten: 'Cả lô', loai: 'cong-trinh', file: 'lo.glb', bbox: { x: 200, y: 10.2, z: 200, ...bbox }, heSo: 1 };
  const c = ct('ct-lo', 'mh-lo', 100, 100);
  const info = await buildCongTrinhLayer({ thuVien: [a], congTrinh: [c] }, { proj: P, readModel: reader({ 'lo.glb': buf }).readModel, outDir: await tmpDir() });
  const { box } = (await coarseOf(info))['ct-lo'];
  // nhà ở x 50..70, y 0..10, z −60..−30 trong tệp; nâng 0,2 (đáy bbox −0,2); điểm đặt (100, Bắc 100) → cảnh (100, 0, −100)
  nearBox(box, [150, 0.2, -160], [170, 10.2, -130], 1e-3, 'hộp thân');
  assert.ok(box.max.x - box.min.x < 21 && box.max.z - box.min.z < 31, 'không phải bbox 200 × 200 m');
});

test('(n) mẫu chỉ có hình phẳng → ô thô lùi về bbox cả mẫu (như cũ)', async () => {
  assert.equal(FLAT_H, 1.5);
  const { buf, bbox } = await partsGlb([{ name: 'pitch_surface', size: [100, 0.5, 80], at: [0, 0, -80] }]);
  const a = { id: 'mh-p', ten: 'Sân', loai: 'khac', file: 'p.glb', bbox: { x: 100, y: 0.5, z: 80, ...bbox }, heSo: 1 };
  const info = await buildCongTrinhLayer({ thuVien: [a], congTrinh: [ct('ct-p', 'mh-p', 0, 0)] }, { proj: P, readModel: reader({ 'p.glb': buf }).readModel, outDir: await tmpDir() });
  nearBox((await coarseOf(info))['ct-p'].box, [0, 0, -80], [100, 0.5, 0], 2e-3, 'bbox cả mẫu');
  // chỉ có nút bị bỏ theo tên (site/…) → cũng lùi về bbox
  const g = await partsGlb([{ name: 'paving', parent: 'site', size: [40, 3, 40], at: [0, 0, -40] }]);
  const a2 = { ...a, id: 'mh-q', file: 'q.glb', bbox: { x: 40, y: 3, z: 40, ...g.bbox } };
  const info2 = await buildCongTrinhLayer({ thuVien: [a2], congTrinh: [ct('ct-q', 'mh-q', 0, 0)] }, { proj: P, readModel: reader({ 'q.glb': g.buf }).readModel, outDir: await tmpDir() });
  nearBox((await coarseOf(info2))['ct-q'].box, [0, 0, -40], [40, 3, 0], 2e-3, 'bbox cả mẫu');
});

test('(o) nhiều hộp thân trong MỘT primitive, một id mỗi chỗ đặt; chi tiết nhỏ (< MIN_AREA) bỏ; mỗi chỗ một ô thô + một lá', async () => {
  assert.equal(MIN_AREA, 10);
  const { buf, bbox } = await partsGlb([
    { name: 'factory_walls', size: [60, 20, 40], at: [0, 0, -40] },
    { name: 'factory_roof', size: [62, 2, 42], at: [-1, 20, -41] },           // chồng lên xưởng → gộp
    { name: 'office_walls', size: [20, 12, 15], at: [100, 0, -15] },          // cách xa → hộp riêng
    { name: 'lighting_mast', size: [0.6, 25, 0.6], at: [80, 0, -60] },         // đáy 0,36 m² → bỏ
    { name: 'ground', parent: 'site', size: [140, 0.2, 80], at: [-10, -0.2, -70] },
  ]);
  const a = { id: 'mh-x', ten: 'Xưởng', loai: 'cong-trinh', file: 'x.glb', bbox: { x: 140, y: 25.2, z: 80, ...bbox }, heSo: 1 };
  const cts = [ct('ct-x1', 'mh-x', 0, 0), ct('ct-x2', 'mh-x', 1000, 0, { xoay: 180 })];
  const info = await buildCongTrinhLayer({ thuVien: [a], congTrinh: cts }, { proj: P, readModel: reader({ 'x.glb': buf }).readModel, outDir: await tmpDir() });
  const co = await coarseOf(info);
  assert.deepEqual(Object.keys(co).sort(), ['ct-x1', 'ct-x2']);
  for (const id of ['ct-x1', 'ct-x2']) assert.equal(co[id].verts.length, 2 * 24, `${id}: hai hộp (xưởng + văn phòng), cột đèn bỏ`);
  // ct-x1 không xoay, nâng 0,2: xưởng x −1..61, y 0,2..22,2; văn phòng x 100..120
  const xs = co['ct-x1'].verts.map(v => v.x);
  near(Math.min(...xs), -1, 1e-3); near(Math.max(...xs), 120, 1e-3);
  assert.ok(!co['ct-x1'].verts.some(v => v.y > 22.2 + 1e-3), 'cột đèn 25 m không vào hộp');
  // một lá mỗi chỗ, khác ô thô
  const { glbs, list } = await checkLayer(info);
  const leaves = [];
  for (const { t } of list) if (t.content && !t.children) leaves.push(...(await rowsOf(glbs.get(t.content.uri))).rows.map(r => r.ma_cho_dat));
  assert.deepEqual(leaves.sort(), ['ct-x1', 'ct-x2']);
});

test('(p) mẫu hộp đơn: ô thô trùng quy ước cũ placeholderBox(bbox) · placementMatrix(…, heSo 1) (xoay, tiLe, z, heSo, nâng)', async () => {
  const glb = await boxGlb([10, 4, 20], { dy: -2 });
  const heSo = 0.5;
  const a = { id: 'mh-h', ten: 'Hộp', loai: 'khac', file: 'h.glb', bbox: bboxOf([10, 4, 20], -2, heSo), heSo };
  const c = ct('ct-h', 'mh-h', 123.4, 56.7, { xoay: 37, tiLe: 2, z: 3 });
  const info = await buildCongTrinhLayer({ thuVien: [a], congTrinh: [c] }, { proj: P, readModel: reader({ 'h.glb': glb }).readModel, outDir: await tmpDir() });
  const { verts } = (await coarseOf(info))['ct-h'];
  // quy ước cũ: hộp placeholderBox(bbox) (mét, đã heSo) dưới placementMatrix với heSo 1
  const { size, center } = placeholderBox(a.bbox);
  const old = new THREE.Mesh(new THREE.BoxGeometry(...size).translate(...center));
  old.applyMatrix4(placementMatrix(c, P, a.bbox, 1));
  old.updateMatrixWorld(true);
  const want = []; const pos = old.geometry.getAttribute('position');
  for (let i = 0; i < pos.count; i++) want.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(old.matrixWorld));
  const tol = (10 * heSo * 2) / 32767 * 2;
  assert.equal(verts.length, 24);
  for (const w of want) assert.ok(verts.some(v => v.distanceTo(w) <= tol), `đỉnh ${w.toArray()}`);
});

/** Cảnh gltf-transform một nút, một primitive KHÔNG chỉ số từ mảng toạ độ tam giác (đơn vị tệp). */
function rawScene(tris, name = 'body') {
  const doc = new Document();
  doc.setLogger(new Logger(Logger.Verbosity.SILENT));
  const buf = doc.createBuffer();
  const pos = doc.createAccessor().setType('VEC3').setArray(Float32Array.from(tris)).setBuffer(buf);
  const mesh = doc.createMesh().addPrimitive(doc.createPrimitive().setAttribute('POSITION', pos));
  const scene = doc.createScene().addChild(doc.createNode(name).setMesh(mesh));
  const b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (let i = 0; i < tris.length; i++) { b.min[i % 3] = Math.min(b.min[i % 3], tris[i]); b.max[i % 3] = Math.max(b.max[i % 3], tris[i]); }
  return { scene, bbox: b };
}
/** Hộp w×h×d không chỉ số (12 tam giác) đặt góc tại (x, y, z), đẩy vào `out`. */
function pushBox(out, [x, y, z], [w, h, d]) {
  const c = [[0, 0, 0], [w, 0, 0], [w, h, 0], [0, h, 0], [0, 0, d], [w, 0, d], [w, h, d], [0, h, d]];
  for (const k of [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5, 3, 7, 6, 3, 6, 2, 0, 1, 5, 0, 5, 4]) out.push(x + c[k][0], y + c[k][1], z + c[k][2]);
}

test('(q) bodyBoxes chặn độ phức tạp: 100k tam giác không chỉ số; 5000 phần nhỏ; vượt MAX_COMPONENTS → hộp gộp mọi thân (không phải bbox)', () => {
  // 1) tường lưới 250 × 200 ô × 2 tam giác = 100 000 tam giác KHÔNG chỉ số, đỉnh trùng vị trí → hàn thành MỘT thành phần
  const wall = [];
  for (let i = 0; i < 250; i++) for (let j = 0; j < 200; j++) {
    const x0 = i * 0.2, x1 = x0 + 0.2, y0 = j * 0.1, y1 = y0 + 0.1;
    wall.push(x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y0, 0, x1, y1, 0, x0, y1, 0);
  }
  pushBox(wall, [0, 0, 0], [50, 20, 30]); // khối nhà sau tường, chạm tường → cùng hộp
  assert.equal(wall.length / 9, 100000 + 12);
  let t = performance.now();
  const r1 = bodyBoxes(rawScene(wall).scene, rawScene(wall).bbox, 1);
  const ms1 = performance.now() - t;
  assert.ok(ms1 < 2000, `100k tam giác: ${ms1.toFixed(0)} ms`);
  assert.equal(r1.length, 1);
  assert.deepEqual(r1[0].min.map(v => +v.toFixed(3)), [0, 0, 0]);
  assert.deepEqual(r1[0].max.map(v => +v.toFixed(3)), [50, 20, 30]);
  // 2) 5000 hộp nhỏ 1 × 3 × 1 m tách rời, lưới 50 × 100 bước 1,5 m (khe 0,5 ≤ MERGE_GAP) → gộp thành một khối 74 × 149
  const parts = [];
  for (let i = 0; i < 50; i++) for (let j = 0; j < 100; j++) pushBox(parts, [i * 1.5, 0, j * 1.5], [1, 3, 1]);
  t = performance.now();
  const s2 = rawScene(parts);
  const r2 = bodyBoxes(s2.scene, s2.bbox, 1);
  const ms2 = performance.now() - t;
  assert.ok(ms2 < 2000, `5000 phần: ${ms2.toFixed(0)} ms`);
  assert.equal(r2.length, 1);
  near(r2[0].max[0] - r2[0].min[0], 74.5, 1e-3); near(r2[0].max[2] - r2[0].min[2], 149.5, 1e-3);
  // 3) MAX_COMPONENTS + 1 tam giác đứng rời (mỗi cái một thành phần) + một sân phẳng 500 m xa → KHÔNG gộp: một hộp bao mọi thân
  //    (tam giác), sân phẳng không vào; không phải bbox cả mẫu
  const many = [];
  const n = MAX_COMPONENTS + 1;
  for (let i = 0; i < n; i++) { const x = (i % 200) * 3, z = Math.floor(i / 200) * 3; many.push(x, 0, z, x + 0.5, 0, z, x, 2, z); }
  many.push(-500, 0, -500, -400, 0, -500, -400, 0.1, -400);
  t = performance.now();
  const s3 = rawScene(many);
  const r3 = bodyBoxes(s3.scene, s3.bbox, 1);
  const ms3 = performance.now() - t;
  assert.ok(ms3 < 2000, `${n} thành phần: ${ms3.toFixed(0)} ms`);
  assert.equal(r3.length, 1);
  assert.deepEqual(r3[0].min.map(v => +v.toFixed(3)), [0, 0, 0]);
  near(r3[0].max[0], 199 * 3 + 0.5, 1e-3); near(r3[0].max[1], 2, 1e-3);
  assert.ok(s3.bbox.min[0] === -500, 'bbox cả mẫu gồm sân xa');
});

test('(r) tên nút: gốc `Site` là nút chứa; ground_floor, parking_garage giữ; ground, bãi đỗ phẳng bỏ', async () => {
  const doc = new Document();
  const mk = (name, h = 1) => doc.createNode(name).setMesh(addBox(doc, doc.createBuffer(), [10, h, 10], name));
  const top = doc.createNode('Site');
  doc.createScene().addChild(top);
  assert.equal(siteRole(top, { top: true }), 'container', 'gốc tên Site: nút chứa');
  assert.equal(siteRole(doc.createNode('IfcSite').addChild(doc.createNode('Building_A'))), 'container', 'Site có hậu duệ Building');
  assert.equal(siteRole(doc.createNode('site')), 'skip');
  assert.equal(siteRole(mk('ground_floor')), null);
  assert.equal(siteRole(mk('GroundFloor_walls')), null, 'camelCase tách từ');
  assert.equal(siteRole(mk('ground_level_slab')), null);
  assert.equal(siteRole(mk('ground')), 'skip');
  assert.equal(siteRole(mk('playground_ground_01')), 'skip');
  assert.equal(siteRole(mk('parking_garage', 9)), null, 'parking cao: nhà để xe');
  assert.equal(siteRole(mk('parking_lot', 0.2)), 'skip', 'parking phẳng: bãi đỗ');
  // trọn quy trình: gốc tên `Site` (xuất từ IFC), nhà và nền dưới nó
  const { buf, bbox } = await partsGlb([
    { name: 'ground', size: [300, 0.2, 300], at: [-100, -0.2, -200] },
    { name: 'ground_floor', parent: 'Building', size: [30, 4, 20], at: [0, 0, -20] },
    { name: 'parking_garage', size: [20, 9, 20], at: [40, 0, -20] },
    { name: 'parking_lot', size: [60, 0.3, 40], at: [80, 0, -40] },
  ], { rootName: 'Site' });
  const a = { id: 'mh-ifc', ten: 'IFC', loai: 'cong-trinh', file: 'ifc.glb', bbox: { x: 300, y: 9.2, z: 300, ...bbox }, heSo: 1 };
  const info = await buildCongTrinhLayer({ thuVien: [a], congTrinh: [ct('ct-ifc', 'mh-ifc', 0, 0)] }, { proj: P, readModel: reader({ 'ifc.glb': buf }).readModel, outDir: await tmpDir() });
  // ground_floor (0..30) và parking_garage (40..60) cách 10 m → hai hộp; nâng 0,2
  const { verts } = (await coarseOf(info))['ct-ifc'];
  assert.equal(verts.length, 48);
  const xs = verts.map(v => v.x), ys = verts.map(v => v.y);
  near(Math.min(...xs), 0, 2e-3); near(Math.max(...xs), 60, 2e-3); near(Math.max(...ys), 9.2, 2e-3);
});

test('(s) màu hộp thô: trung bình baseColorFactor theo diện tích mái, đã tint; COLOR_0 trong GLB; thiếu thân → xám', async () => {
  const red = [0.8, 0.05, 0.05], blue = [0.05, 0.05, 0.8];
  // mái đỏ 30 × 20 (600 m²) và khối xanh 10 × 10 (100 m²) chạm nhau → một hộp, màu = (6 đỏ + 1 xanh) / 7
  const { buf, bbox } = await partsGlb([
    { name: 'roof', size: [30, 8, 20], at: [0, 0, -20] },
    { name: 'annex', size: [10, 4, 10], at: [30, 0, -10] },
  ], { colors: { roof: red, annex: blue } });
  const want = tint([0, 1, 2].map(k => (6 * red[k] + blue[k]) / 7));
  const a = { id: 'mh-c', ten: 'Màu', loai: 'cong-trinh', file: 'c.glb', bbox: { x: 40, y: 8, z: 20, ...bbox }, heSo: 1 };
  const info = await buildCongTrinhLayer({ thuVien: [a], congTrinh: [ct('ct-c', 'mh-c', 0, 0)] }, { proj: P, readModel: reader({ 'c.glb': buf }).readModel, outDir: await tmpDir() });
  const { glbs, list } = await checkLayer(info);
  const coarse = list.find(x => x.t.content && x.t.children).t.content.uri;
  const { doc } = await rowsOf(glbs.get(coarse));
  const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
  assert.equal(prim.getMaterial().getName(), COARSE_MATERIAL);
  const col = prim.getAttribute('COLOR_0');
  assert.ok(col, 'COLOR_0');
  for (let i = 0, e = []; i < col.getCount(); i++) { col.getElement(i, e); for (let k = 0; k < 3; k++) near(e[k], want[k], 2e-3, 'màu ' + k); }
  // tint: bớt bão hoà + sáng thêm; xám giữ xám
  const g = tint([0.2, 0.2, 0.2]);
  assert.ok(Math.abs(g[0] - g[1]) < 1e-6 && g[0] > 0.2);
  const r = tint(red);
  assert.ok(r[1] > red[1] && r[0] <= 1);
  // chỉ hình phẳng → bbox, màu xám COARSE_GREY
  const { scene, bbox: fb } = rawScene([0, 0, 0, 10, 0, 0, 10, 0, 10]);
  const [only] = bodyBoxes(scene, fb, 1);
  assert.deepEqual(only.color, new THREE.Color(COARSE_GREY).toArray());
});

test('dữ liệu thật Sông Khoai (bỏ qua nếu không có data/du-an/songkhoai)', { skip: !existsSync(REAL) }, async () => {
  const canh = await createStore(DATA).readCanh('songkhoai');
  const proj = makeEllipsoidProjection(canh.duAn.goc.lat, canh.duAn.goc.lon);
  const logs = [];
  const readModel = f => fs.readFile(path.join(DATA, 'mo-hinh', f)).catch(() => null);
  const info = await buildCongTrinhLayer(canh, { proj, readModel, outDir: await tmpDir(), log: m => logs.push(m) });
  const { ts, glbs } = await checkLayer(info);
  const shown = canh.congTrinh.filter(c => c.trangThai !== 'cho-dat' && canh.thuVien.some(a => a.id === c.moHinh));
  const leafIds = [], coarseIds = [];
  for (const { t } of tilesOf(ts)) if (t.content) (t.children ? coarseIds : leafIds).push(...(await rowsOf(glbs.get(t.content.uri))).rows.map(r => r.ma_cho_dat));
  assert.equal(leafIds.length + logs.length, shown.length, 'mỗi chỗ đặt: ở đúng một lá hoặc bị log');
  assert.deepEqual([...leafIds].sort(), [...coarseIds].sort(), 'mỗi chỗ một hộp thô + một bản đầy đủ');
});
