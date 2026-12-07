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
import { buildCongTrinhLayer, placementMatrix, COARSE_MATERIAL } from '../server/tiles/layer-cong-trinh.mjs';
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
