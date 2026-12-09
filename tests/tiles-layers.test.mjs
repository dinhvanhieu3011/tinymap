// layers.mjs: năm lớp 3D Tiles từ dữ liệu engine (duong-nuoc, nha, cay-den, mat-phang, lo).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, Logger } from '@gltf-transform/core';
import { KHRMeshQuantization, EXTMeshoptCompression, EXTMeshGPUInstancing, EXTMeshFeatures, EXTStructuralMetadata } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { buildEngineLayers, clipToRing, ENGINE_LAYERS } from '../server/tiles/layers.mjs';
import { engineSources, STATIC_LAYER, CHUNK_LAYER, FLAT, MISSING, LO_GREY, LO_FEATURES, NHA_FEATURES } from '../server/tiles/layer-sources.mjs';
import { planLayer, writeLayer, LEAF_SIZE } from '../server/tiles/layer-tiles.mjs';
import { MAX_LEAF_BYTES, writeGlb } from '../server/tiles/gltf-out.mjs';
import { composeChunk, chunkify, makeChunkMaterials } from '../src/scene/compose.js';
import { pointInRing } from '../src/geo.js';
import { createStore } from '../server/store.mjs';
import * as THREE from 'three';

const FIX = fileURLToPath(new URL('./fixtures/saban/du-an/mau/', import.meta.url));
const REAL = fileURLToPath(new URL('../data/du-an/songkhoai/', import.meta.url));
async function canhMau() {
  const r = async f => JSON.parse(await fs.readFile(FIX + f, 'utf8'));
  const duAn = await r('du-an.json'), lo = await r('lo.json'), nen = await r('nen.json');
  return { duAn: { ...duAn, id: 'mau' }, lo: lo.lo ?? lo, nen, congTrinh: [], thuVien: [], khaoSat: null };
}
const TMP = [];
async function tmpDir() { const d = await fs.mkdtemp(path.join(os.tmpdir(), 'tiles-layers-')); TMP.push(d); return d; }
after(() => Promise.all(TMP.map(d => fs.rm(d, { recursive: true, force: true }))));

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
const glbJson = buf => JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8'));
const tilesOf = ts => { const out = []; const w = t => { out.push(t); (t.children || []).forEach(w); }; w(ts.root); return out; };

/** Cấu trúc tileset hợp lệ + mọi content.uri trỏ file có thật + mọi .glb trong thư mục đều được trỏ tới; trả { ts, glbs }. */
async function checkLayer(info) {
  const ts = JSON.parse(await fs.readFile(path.join(info.dir, 'tileset.json'), 'utf8'));
  assert.equal(ts.asset.version, '1.1');
  assert.equal(ts.geometricError, ts.root.geometricError);
  assert.equal(ts.root.transform, undefined, 'transform do task 8 đặt');
  const tiles = tilesOf(ts);
  assert.equal(tiles.length, info.tiles);
  const uris = [];
  const walk = (t, parentErr) => {
    assert.equal(t.refine, 'ADD');
    assert.equal(t.boundingVolume.box.length, 12);
    if (parentErr !== undefined) assert.ok(t.geometricError < parentErr, 'geometricError giảm dần');
    if (!t.children) assert.equal(t.geometricError, 0, 'lá: error 0');
    if (t.content) uris.push(t.content.uri);
    (t.children || []).forEach(c => walk(c, t.geometricError));
  };
  walk(ts.root);
  const files = (await fs.readdir(info.dir)).filter(f => f.endsWith('.glb')).sort();
  assert.deepEqual([...uris].sort(), files, 'content.uri ↔ tệp .glb');
  assert.equal(files.length, info.files);
  let bytes = 0;
  const glbs = new Map();
  for (const f of files) {
    const buf = await fs.readFile(path.join(info.dir, f));
    assert.equal(buf.readUInt32LE(0), 0x46546c67, `${f} là GLB`);
    assert.ok(buf.length <= MAX_LEAF_BYTES, `${f} ≤ MAX_LEAF_BYTES`);
    bytes += buf.length;
    glbs.set(f, buf);
  }
  assert.equal(bytes, info.bytes);
  for (let k = 0; k < 3; k++) assert.ok(info.box.min[k] <= info.box.max[k]);
  return { ts, glbs };
}
/** Khoảng cách tới vành (0 nếu trong). */
function outsideRing(x, y, ring) {
  if (pointInRing(x, y, ring)) return 0;
  let d = Infinity;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
    d = Math.min(d, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy));
  }
  return d;
}
/** Số đỉnh của các hình phẳng (theo nguồn) nằm ngoài vành quá 1e-6. */
function flatOutside(sources, ring) {
  const out = {};
  for (const s of Object.values(sources).flat()) {
    if (!FLAT.has(s.name)) continue;
    let n = 0;
    for (const m of s.build(s.units)) { const p = m.geometry.getAttribute('position'); for (let i = 0; i < p.count; i++) if (outsideRing(p.getX(i), -p.getZ(i), ring) > 1e-6) n++; }
    out[s.name] = n;
  }
  return out;
}
const matNames = buf => new Set((glbJson(buf).materials || []).map(m => m.name));

let mauP = null;
/** Một lần dựng chung cho các test đọc kết quả của fixture mẫu. */
function mau() {
  mauP ??= (async () => { const outDir = await tmpDir(); return { outDir, res: await buildEngineLayers(await canhMau(), { outDir, engineBuildings: true }) }; })();
  return mauP;
}

test('(h) compose: tên + thứ tự mục composeStatic và hình composeChunk mà layers dựa vào', async () => {
  const canh = await canhMau();
  const { st, M } = engineSources(canh);
  assert.deepEqual(st.items.map(i => i.name), ['Nền', 'Mảng xanh', 'Mặt nước', 'Đường', '_glow', '_traffic', 'Tường rào']);
  for (const i of st.items) assert.ok(i.name in STATIC_LAYER, i.name);
  assert.equal(STATIC_LAYER._glow, null);
  assert.equal(STATIC_LAYER._traffic, null);
  // composeChunk: nhà (khối + chi tiết near), cây (nửa near), nhóm đèn (cột near + quầng '_lampPool'), pin, xe (near)
  const c = { key: 'k', buildings: M.buildings, trees: st.trees.slice(0, 40), lamps: st.lamps.slice(0, 4), solar: [{ x: 0, y: 0, len: 4, depth: 2 }], parked: [{ x: 1, y: 1, yaw: 0 }] };
  const g = composeChunk(c, { mats: makeChunkMaterials(), chunkSeed: 1, treeLite: false, lampsOn: true }).group;
  const flat = [];
  for (const o of g.children) (o.name === 'Đèn đường' ? o.children : [o]).forEach(k => flat.push([k.name, !!k.userData.near]));
  const names = [...new Set(flat.map(([n, near]) => n + (near ? '*' : '')))];
  assert.deepEqual(names, ['Nhà', 'Chi tiết nhà*', 'Cây', 'Cây*', 'Cột đèn*', '_lampPool', 'Pin mặt trời', 'Xe đỗ*']);
  for (const [n] of flat) if (!n.startsWith('_')) assert.ok(n in CHUNK_LAYER, n);
  assert.equal(CHUNK_LAYER['Bồn nước'], 'nha');
});

test('(a)(g) cả 5 lớp: tileset.json hợp lệ, content.uri trỏ file có thật, mọi GLB ≤ MAX_LEAF_BYTES; lá ≤ 350 m', async () => {
  const { outDir, res } = await mau();
  assert.deepEqual(Object.keys(res.layers), ENGINE_LAYERS);
  assert.deepEqual((await fs.readdir(outDir)).sort(), [...ENGINE_LAYERS].sort());
  for (const lop of ENGINE_LAYERS) {
    const info = res.layers[lop];
    assert.equal(info.dir, path.join(outDir, lop));
    const { ts } = await checkLayer(info);
    for (const t of tilesOf(ts)) if (!t.children) assert.ok(t.content, `${lop}: lá có nội dung`);
  }
  // vật liệu đúng lớp
  const mats = async lop => { const s = new Set(); for (const f of (await fs.readdir(res.layers[lop].dir)).filter(f => f.endsWith('.glb'))) matNames(await fs.readFile(path.join(res.layers[lop].dir, f))).forEach(m => s.add(m)); return s; };
  assert.deepEqual([...await mats('duong-nuoc')].sort(), ['duong', 'nuoc', 'rao']);
  assert.deepEqual([...await mats('nha')].sort(), ['nha']);
  assert.deepEqual([...await mats('cay-den')].sort(), ['cay', 'den']);
  assert.deepEqual([...await mats('mat-phang')].sort(), ['mang-xanh', 'nen']);
  assert.deepEqual([...await mats('lo')].sort(), ['lo']);
  // network + areaRing + proj
  assert.ok(Array.isArray(res.network) && res.network.length > 0);
  assert.equal(JSON.parse(JSON.stringify(res.network)).length, res.network.length);
  assert.ok(res.areaRing.length >= 3 && typeof res.proj.toXY === 'function');
  // cây chia: lá đúng LEAF_SIZE một cạnh
  const canh = await canhMau();
  const { sources, areaRing } = engineSources(canh);
  const xs = areaRing.map(p => p[0]), ys = areaRing.map(p => p[1]);
  const plan = planLayer(sources['duong-nuoc'], { min: [Math.min(...xs), Math.min(...ys)], max: [Math.max(...xs), Math.max(...ys)] });
  const leaves = []; const w = n => (n.children.length ? n.children.forEach(w) : leaves.push(n)); w(plan.root);
  for (const n of leaves) assert.ok(Math.abs(n.box.max[0] - n.box.min[0] - LEAF_SIZE) < 1e-6);
});

test('(b) lớp nha: bảng thuộc tính ma_lo / nguon / chieu_cao, feature id 0..n−1 mỗi GLB; lớp lo: ma_lo / loai_dat / mat_do / tang_cao', async () => {
  const { res } = await mau();
  const canh = await canhMau();
  const x = await io();
  let rows = 0;
  for (const [lop, keys] of [['nha', ['chieu_cao', 'ma_lo', 'nguon']], ['lo', ['loai_dat', 'ma_lo', 'mat_do', 'tang_cao']]]) {
    const { glbs } = await checkLayer(res.layers[lop]);
    let seen = 0;
    for (const [f, buf] of glbs) {
      const j = glbJson(buf);
      const meta = j.extensions?.EXT_structural_metadata;
      if (!meta) continue;
      seen++;
      const cls = meta.schema.classes[lop];
      assert.deepEqual(Object.keys(cls.properties).sort(), keys, `${lop}/${f}`);
      const doc = await x.readBinary(new Uint8Array(buf));
      const table = doc.getRoot().getExtension('EXT_structural_metadata').listPropertyTables()[0];
      const n = table.getCount();
      const str = k => { const p = table.getProperty(k); const v = Buffer.from(p.getValues()); const o = new Uint32Array(p.getStringOffsets().slice().buffer, 0, n + 1); return [...Array(n)].map((_, i) => v.subarray(o[i], o[i + 1]).toString('utf8')); };
      const ids = new Set();
      for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) {
        const a = p.getAttribute('_FEATURE_ID_0');
        if (!a) continue;
        for (let i = 0; i < a.getCount(); i++) ids.add(a.getScalar(i));
      }
      assert.deepEqual([...ids].sort((a, b) => a - b), [...Array(n).keys()], `${lop}/${f}: id 0..n−1 đều được dùng`);
      const ma = str('ma_lo');
      if (lop === 'nha') {
        assert.ok(str('nguon').every(s => s === 'uoc-tinh'), 'fixture không khảo sát');
        assert.ok(ma.every(m => ['CN-01', 'CN-02', 'CXCD-001'].includes(m)), ma.join());
        const h = new Float32Array(table.getProperty('chieu_cao').getValues().slice().buffer, 0, n);
        assert.ok([...h].every(v => v > 2 && v < 60));
      } else {
        rows += n;
        const td = new Int32Array(table.getProperty('tang_cao').getValues().slice().buffer, 0, n);
        const md = new Float32Array(table.getProperty('mat_do').getValues().slice().buffer, 0, n);
        ma.forEach((m, i) => {
          const lot = canh.lo.find(l => l.ma === m);
          assert.equal(td[i], lot.chiTieu.tangCao);
          assert.equal(md[i], lot.chiTieu.matDo);
          assert.equal(str('loai_dat')[i], lot.chiTieu.loaiDat);
        });
      }
    }
    assert.ok(seen >= 1, `${lop}: có GLB mang bảng thuộc tính`);
  }
  assert.equal(rows, canh.lo.length, 'mỗi lô đúng một đối tượng');
});

test('lo: màu theo mauLoaiDat, loại đất lạ → xám; chỉ tiêu thiếu / khoảng → MISSING', async () => {
  const canh = await canhMau();
  canh.lo[0].chiTieu = { ...canh.lo[0].chiTieu, tangCao: '10-40', matDo: null, phanLop: 'KHONG_CO' };
  canh.lo[1].chiTieu = { ...canh.lo[1].chiTieu, tangCao: '7', matDo: '55' };
  const { sources } = engineSources(canh);
  const [src] = sources.lo;
  const [mesh] = src.build(src.units);
  const rows = mesh.userData.lots;
  const col = mesh.geometry.getAttribute('color'), fid = mesh.geometry.getAttribute('fIndex');
  const colorOf = k => { for (let i = 0; i < fid.count; i++) if (fid.getX(i) === k) return new THREE.Color(col.getX(i), col.getY(i), col.getZ(i)).getHexString(); };
  assert.equal(rows.length, canh.lo.length);
  assert.ok(rows.includes(canh.lo[0]));
  rows.forEach((lot, k) => {
    const want = lot === canh.lo[0] ? LO_GREY : canh.duAn.mauLoaiDat[lot.chiTieu.phanLop] ?? LO_GREY;
    assert.equal(colorOf(k), new THREE.Color(want).getHexString(), lot.ma);
  });
  assert.deepEqual(LO_FEATURES.row(canh.lo[0]), { ma_lo: 'CN-01', loai_dat: canh.lo[0].chiTieu.loaiDat, mat_do: MISSING, tang_cao: MISSING });
  assert.equal(LO_FEATURES.row(canh.lo[1]).tang_cao, 7);
  assert.equal(LO_FEATURES.row(canh.lo[1]).mat_do, 55);
  assert.equal(LO_FEATURES.row({ ma: 7, chiTieu: {} }).ma_lo, '7');
  assert.deepEqual(NHA_FEATURES.row({ source: 'survey', lot: 'CN-M-08', height: 25 }), { ma_lo: 'CN-M-08', nguon: 'survey', chieu_cao: 25 });
  assert.deepEqual(NHA_FEATURES.row({ source: 'plan', lot: null, height: 16.6 }), { ma_lo: '', nguon: 'uoc-tinh', chieu_cao: 16.6 });
});

test('(i)(j) nha/cay-den: mỗi nhà đúng một ô (khối chính); ô xa không có hình userData.near; chi tiết chỉ ở lá', async () => {
  const canh = await canhMau();
  const { sources, areaRing, M } = engineSources(canh);
  const xs = areaRing.map(p => p[0]), ys = areaRing.map(p => p[1]);
  const bounds = { min: [Math.min(...xs), Math.min(...ys)], max: [Math.max(...xs), Math.max(...ys)] };
  for (const lop of ['nha', 'cay-den']) {
    const { root, tiles } = planLayer(sources[lop], bounds);
    const count = new Map();
    let coarseTiles = 0, nearObjs = 0;
    for (const [n, t] of tiles) {
      if (t.coarse) {
        coarseTiles++;
        assert.ok(n.children.length > 0, 'ô xa không phải lá');
        for (const o of t.objects) o.traverse(k => assert.ok(!k.userData.near, `${lop}: ${k.name} near ở ô xa`));
      } else {
        assert.equal(n.children.length, 0, 'ô gần là lá');
        for (const o of t.objects) { assert.ok(o.userData.near, `${lop}: ${o.name} ở lá phải là near`); nearObjs++; }
      }
      for (const o of t.objects) if (o.name === 'Nhà') for (const b of o.userData.buildings) count.set(b, (count.get(b) || 0) + 1);
    }
    assert.ok(coarseTiles >= 1 && nearObjs >= 1, `${lop}: có cả ô xa và lá`);
    assert.equal(root.coarse, true);
    if (lop === 'nha') {
      const inRing = M.buildings.filter(b => pointInRing(b.c[0], b.c[1], areaRing));
      assert.ok(inRing.length >= 2);
      assert.equal(count.size, inRing.length);
      for (const b of inRing) assert.equal(count.get(b), 1, `nhà ${b.id}`);
    }
  }
});

/** Bản sao cây (tán + thân) → chuỗi "dáng|ma trận|màu" (làm tròn 1e-4), sắp xếp; `near` theo cờ của mesh. */
function treeInstances(objects) {
  const out = [], m = new THREE.Matrix4(), c = new THREE.Color(), r = v => Math.round(v * 1e4) / 1e4;
  for (const root of objects) root.traverse(o => {
    if (!o.isInstancedMesh || o.material?.name !== 'cay') return;
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, m);
      if (o.instanceColor) o.getColorAt(i, c);
      out.push([o.geometry.getAttribute('position').count, !!o.userData.near, m.elements.map(r).join(','), o.instanceColor ? c.toArray().map(r).join(',') : '-'].join('|'));
    }
  });
  return out.sort();
}

test('(D1) cây trong tile cùng biến thể với trang sửa: dáng, xoay, cỡ, màu, nửa gần/xa như chunkify + composeChunk của World', async () => {
  const canh = await canhMau();
  const { sources, areaRing, st, M } = engineSources(canh);
  // trang sửa (World.setModel → _prepareChunks → _buildChunk): chunkify mọi cây theo bán kính khu, composeChunk với key ô gốc
  let R = 50;
  for (const [x, y] of areaRing) R = Math.max(R, Math.hypot(x, y));
  const { chunks } = chunkify({ buildings: [], trees: st.trees, lamps: [], solar: [], parked: [] }, R);
  assert.ok(chunks.length >= 2, 'fixture có nhiều ô chunkify');
  const ctx = { mats: makeChunkMaterials(), chunkSeed: M.seed, treeLite: st.trees.length > 30000, lampsOn: true };
  const edit = [];
  for (const c of chunks) {
    const g = composeChunk({ ...c, trees: c.trees }, ctx).group;
    // chỉ cây trong areaRing (bộ dựng bỏ cây ngoài): lọc theo vị trí bản sao
    const m = new THREE.Matrix4();
    for (const o of g.children) if (o.name === 'Cây') {
      const keep = [];
      for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m); if (pointInRing(m.elements[12], -m.elements[14], areaRing)) keep.push(i); }
      const q = new THREE.InstancedMesh(o.geometry, o.material, Math.max(1, keep.length));
      keep.forEach((i, j) => { o.getMatrixAt(i, m); q.setMatrixAt(j, m); if (o.instanceColor) { const cc = new THREE.Color(); o.getColorAt(i, cc); q.setColorAt(j, cc); } });
      q.count = keep.length; q.userData.near = !!o.userData.near;
      edit.push(q);
    }
  }
  const want = treeInstances(edit);
  assert.ok(want.length >= 20, `fixture có cây (${want.length} bản sao)`);
  const xs = areaRing.map(p => p[0]), ys = areaRing.map(p => p[1]);
  const { tiles } = planLayer(sources['cay-den'], { min: [Math.min(...xs), Math.min(...ys)], max: [Math.max(...xs), Math.max(...ys)] });
  const got = treeInstances([...tiles.values()].flatMap(t => t.objects));
  assert.equal(got.length, want.length, 'số bản sao cây');
  assert.deepEqual(got, want);
});

test('(c)(k) hình phẳng không có đỉnh ngoài areaRing; vật 3D giữ theo điểm neo; clipToRing được xuất từ layers.mjs', async () => {
  assert.equal(typeof clipToRing, 'function');
  const canh = await canhMau();
  const { sources, areaRing } = engineSources(canh);
  const all = Object.values(sources).flat();
  const flat = all.filter(s => FLAT.has(s.name));
  assert.deepEqual(flat.map(s => s.name).sort(), ['Mảng xanh', 'Mặt nước', 'Nền', 'Đường']);
  const outside = (x, y) => outsideRing(x, y, areaRing);
  for (const s of flat) {
    assert.equal(s.clipFailed, 0, s.name);
    for (const m of s.build(s.units)) {
      const p = m.geometry.getAttribute('position');
      for (let i = 0; i < p.count; i++) assert.ok(outside(p.getX(i), -p.getZ(i)) <= 1e-6, `${s.name} đỉnh ${i}`);
    }
  }
  // vật 3D: mọi điểm neo trong areaRing
  for (const s of all.filter(x => !FLAT.has(x.name))) for (const u of s.units) assert.ok(s.name === 'Lô' || pointInRing(u.x, u.y, areaRing), s.name);
});

test('hình phẳng trong GLB giữ đúng các mức cao độ của nguồn (POSITION float32): mảng xanh/đường/nền không trùng, không đảo', async () => {
  const { res } = await mau();
  const { sources } = engineSources(await canhMau());
  const want = new Map();
  for (const s of Object.values(sources).flat()) if (FLAT.has(s.name)) {
    const ys = want.get(s.name) ?? new Set();
    for (const m of s.build(s.units)) { const p = m.geometry.getAttribute('position'); for (let i = 0; i < p.count; i++) ys.add(Math.fround(p.getY(i))); }
    want.set(s.name, ys);
  }
  assert.ok(want.get('Mảng xanh').size >= 2, 'fixture có ≥ 2 mức mảng xanh');
  const got = new Map();
  const x = await io();
  for (const lop of ['mat-phang', 'duong-nuoc']) {
    for (const f of (await fs.readdir(res.layers[lop].dir)).filter(f => f.endsWith('.glb'))) {
      const doc = await x.read(path.join(res.layers[lop].dir, f));
      for (const node of doc.getRoot().listNodes()) {
        const m = node.getMesh();
        if (!m || !FLAT.has(m.getName())) continue;
        const W = new THREE.Matrix4().fromArray(node.getWorldMatrix());
        const pos = m.listPrimitives()[0].getAttribute('POSITION'), v = [0, 0, 0];
        assert.equal(pos.getComponentType(), 5126, `${lop}/${f} ${m.getName()}: POSITION FLOAT`);
        const ys = got.get(m.getName()) ?? new Set();
        for (let i = 0; i < pos.getCount(); i++) { pos.getElement(i, v); ys.add(Math.fround(new THREE.Vector3(...v).applyMatrix4(W).y)); }
        got.set(m.getName(), ys);
      }
    }
  }
  for (const [name, ys] of want) assert.deepEqual([...got.get(name)].sort((a, b) => a - b), [...ys].sort((a, b) => a - b), `${name}: mức y`);
});

test('mảng xanh trong tile không còn tam giác chồng nhau (khác mức hoặc khác màu): ảnh không phụ thuộc thứ tự vẽ', async () => {
  const { res } = await mau();
  const x = await io();
  const tris = [];
  for (const f of (await fs.readdir(res.layers['mat-phang'].dir)).filter(f => f.endsWith('.glb'))) {
    const doc = await x.read(path.join(res.layers['mat-phang'].dir, f));
    for (const node of doc.getRoot().listNodes()) {
      const m = node.getMesh();
      if (m?.getName() !== 'Mảng xanh') continue;
      const W = new THREE.Matrix4().fromArray(node.getWorldMatrix());
      const pr = m.listPrimitives()[0], pos = pr.getAttribute('POSITION'), ix = pr.getIndices(), v = [0, 0, 0];
      const n = ix ? ix.getCount() : pos.getCount();
      for (let k = 0; k < n; k += 3) {
        const P = [0, 1, 2].map(j => { pos.getElement(ix ? ix.getScalar(k + j) : k + j, v); const q = new THREE.Vector3(...v).applyMatrix4(W); return [q.x, -q.z, q.y]; });
        tris.push(P);
      }
    }
  }
  assert.ok(tris.length >= 10);
  const { default: polygonClipping } = await import('polygon-clipping');
  const area = mp => mp.reduce((s, poly) => s + poly.reduce((s2, r, ri) => { let A = 0; for (let i = 0; i < r.length - 1; i++) A += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return s2 + (ri ? -1 : 1) * Math.abs(A / 2); }, 0), 0);
  let overlap = 0, worst = 0;
  for (let i = 0; i < tris.length; i++) for (let j = i + 1; j < tris.length; j++) {
    const a = tris[i].map(p => [p[0], p[1]]), b = tris[j].map(p => [p[0], p[1]]);
    const A = area(polygonClipping.intersection([[...a, a[0]]], [[...b, b[0]]]));
    if (A > 0.01) { overlap++; worst = Math.max(worst, A); }
  }
  assert.equal(overlap, 0, `${overlap} cặp tam giác mảng xanh chồng nhau (lớn nhất ${worst.toFixed(1)} m²)`);
});

test('(d) canh không khaoSat → không có đường nội bộ, không lỗi; (e) không nước → duong-nuoc vẫn dựng, không mesh nước', async () => {
  const { res } = await mau();
  for (const f of (await fs.readdir(res.layers['mat-phang'].dir)).filter(f => f.endsWith('.glb'))) {
    const j = glbJson(await fs.readFile(path.join(res.layers['mat-phang'].dir, f)));
    assert.ok(!(j.meshes || []).some(m => m.name === 'Đường nội bộ'));
  }
  const canh = await canhMau();
  canh.khaoSat = [];
  assert.ok(!engineSources(canh).sources['mat-phang'].some(s => s.name === 'Đường nội bộ'), 'khaoSat rỗng');
  // fixture có nước (nen.nuoc) → biến thể bỏ nước
  assert.ok(engineSources(canh).sources['duong-nuoc'].some(s => s.name === 'Mặt nước'));
  const dry = await canhMau();
  delete dry.nen.nuoc;
  const outDir = await tmpDir();
  const r = await buildEngineLayers(dry, { outDir, engineBuildings: true });
  assert.ok(r.layers['duong-nuoc'], 'vẫn có duong-nuoc');
  const { glbs } = await checkLayer(r.layers['duong-nuoc']);
  for (const [f, buf] of glbs) {
    assert.ok(!matNames(buf).has('nuoc'), `${f}: không có vật liệu nước`);
    assert.ok(!(glbJson(buf).meshes || []).some(m => m.name === 'Mặt nước'));
  }
});

test('(o) stats: ba bộ đếm, bằng 0 trên fixture sạch', async () => {
  const { res } = await mau();
  assert.deepEqual(res.stats, { clipFailed: 0, triFailed: 0, droppedLots: 0 });
});

test('(n) lô suy biến (diện tích 0 / thẳng hàng) không làm sập dựng: lô khác vẫn ghi, stats.droppedLots đếm', async () => {
  const canh = await canhMau();
  const [x, y] = [106.8095, 20.9744];
  canh.lo.push(
    { id: 'lo-thang', ma: 'THANG', geom: { type: 'Polygon', coordinates: [[[x, y], [x + 0.0002, y + 0.0002], [x + 0.0004, y + 0.0004], [x, y]]] }, chiTieu: { phanLop: 'DAT_SX_Congnghiep_HT' } },
    { id: 'lo-diem', ma: 'DIEM', geom: { type: 'Polygon', coordinates: [[[x, y], [x, y], [x, y], [x, y]]] }, chiTieu: {} },
  );
  const outDir = await tmpDir();
  const r = await buildEngineLayers(canh, { outDir, engineBuildings: true });
  assert.equal(r.stats.droppedLots, 2);
  const { glbs } = await checkLayer(r.layers.lo);
  const x2 = await io();
  const ma = [];
  for (const buf of glbs.values()) {
    const t = (await x2.readBinary(new Uint8Array(buf))).getRoot().getExtension('EXT_structural_metadata').listPropertyTables()[0];
    const p = t.getProperty('ma_lo'), v = Buffer.from(p.getValues()), o = new Uint32Array(p.getStringOffsets().slice().buffer, 0, t.getCount() + 1);
    for (let i = 0; i < t.getCount(); i++) ma.push(v.subarray(o[i], o[i + 1]).toString('utf8'));
  }
  assert.deepEqual(ma.sort(), ['CN-01', 'CN-02', 'CXCD-001']);
  // chỉ còn lô suy biến → lớp lo không có đối tượng: không khoá, không thư mục, không ném lỗi
  canh.lo = canh.lo.slice(-2);
  const out2 = await tmpDir();
  const r2 = await buildEngineLayers(canh, { outDir: out2, engineBuildings: true });
  assert.equal(r2.stats.droppedLots, 2);
  assert.ok(!('lo' in r2.layers));
  assert.ok(!existsSync(path.join(out2, 'lo')));
});

test('ô có đơn vị nhưng nguồn không ra hình → không có ô, cây tỉa đúng; mọi ô rỗng → lớp null, không thư mục', async () => {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshStandardMaterial(); mat.name = 'thu';
  // đơn vị ở (10,10) cho hình, đơn vị ở (1000,1000) không cho hình
  const src = { name: 'Thử', kind: 'whole', units: [{ x: 10, y: 10 }, { x: 1000, y: 1000 }], build: us => us.filter(u => u.x < 500).map(u => new THREE.Mesh(box, mat).translateX(u.x)) };
  const bounds = { min: [0, 0], max: [1200, 1200] };
  const plan = planLayer([src], bounds);
  assert.equal(plan.tiles.size, 1);
  const nodes = []; const w = n => { nodes.push(n); n.children.forEach(w); }; w(plan.root);
  for (const n of nodes) if (!n.children.length) assert.ok(plan.tiles.has(n), 'lá còn lại đều có nội dung');
  const dir = path.join(await tmpDir(), 'thu');
  const info = await writeLayer([src], { bounds, dir });
  assert.equal(info.files, 1);
  await checkLayer(info);
  const none = { ...src, build: () => [] };
  assert.equal(planLayer([none], bounds), null);
  const dir2 = path.join(await tmpDir(), 'rong');
  assert.equal(await writeLayer([none], { bounds, dir: dir2 }), null);
  assert.ok(!existsSync(dir2));
});

test('writeLayer: refine REPLACE, coarseSize, encode riêng (lớp cong-trinh); mặc định vẫn ADD', async () => {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshStandardMaterial(); mat.name = 'thu';
  // nguồn chunk: mỗi đơn vị một phần xa (hộp) + một phần gần
  const mk = (u, near) => ({ object: new THREE.Mesh(box, mat).translateX(u.x).translateZ(-u.y), near });
  const src = { name: 'Thử', kind: 'chunk', units: [{ x: 10, y: 10 }, { x: 400, y: 10 }, { x: 10, y: 1000 }], build: us => us.flatMap(u => [mk(u, false), mk(u, true)]) };
  const bounds = { min: [0, 0], max: [1400, 1400] };
  const calls = [];
  const encode = async (t, n) => { calls.push({ id: n.id, coarse: t.coarse, n: t.objects.length }); return writeGlb(t.objects); };
  const dir = path.join(await tmpDir(), 'thay');
  const info = await writeLayer([src], { bounds, dir, refine: 'REPLACE', coarseSize: 2 * LEAF_SIZE, encode });
  const ts = JSON.parse(await fs.readFile(path.join(dir, 'tileset.json'), 'utf8'));
  const tiles = tilesOf(ts);
  assert.ok(tiles.every(t => t.refine === 'REPLACE'));
  assert.equal(tiles.length, info.tiles);
  // coarseSize 700: nút xa là các nút 700 m (cha của lá), không phải gốc 1400 m
  const coarse = calls.filter(c => c.coarse), leaves = calls.filter(c => !c.coarse);
  assert.deepEqual(coarse.map(c => c.n).sort(), [1, 2], 'hai nút 700 m: một có 2 đơn vị, một có 1');
  assert.equal(leaves.length, 3);
  assert.ok(leaves.every(c => c.n === 1));
  assert.ok(coarse.every(c => c.id.split('-').length === 2), 'nút xa ở độ sâu 1');
  assert.equal(info.files, calls.length);
  // mặc định: ADD, encodeTile
  const dir2 = path.join(await tmpDir(), 'them');
  await writeLayer([src], { bounds, dir: dir2 });
  assert.ok(tilesOf(JSON.parse(await fs.readFile(path.join(dir2, 'tileset.json'), 'utf8'))).every(t => t.refine === 'ADD'));
});

test('(f) không có lô → không có khoá lo, không có thư mục lo', async () => {
  const canh = await canhMau();
  canh.lo = [];
  const outDir = await tmpDir();
  const r = await buildEngineLayers(canh, { outDir, engineBuildings: true });
  assert.ok(!('lo' in r.layers));
  assert.ok(!existsSync(path.join(outDir, 'lo')));
  assert.deepEqual((await fs.readdir(outDir)).sort(), Object.keys(r.layers).sort());
  for (const info of Object.values(r.layers)) await checkLayer(info);
});

test('(l) tất định: hai lần dựng cùng canh → tileset.json và GLB giống từng byte', async () => {
  const { outDir: a } = await mau();
  const b = await tmpDir();
  await buildEngineLayers(await canhMau(), { outDir: b, engineBuildings: true });
  for (const lop of ENGINE_LAYERS) {
    const fa = (await fs.readdir(path.join(a, lop))).sort(), fb = (await fs.readdir(path.join(b, lop))).sort();
    assert.deepEqual(fa, fb);
    for (const f of fa) assert.ok((await fs.readFile(path.join(a, lop, f))).equals(await fs.readFile(path.join(b, lop, f))), `${lop}/${f}`);
  }
});

test('dữ liệu thật Sông Khoai (bỏ qua nếu không có data/du-an/songkhoai)', { skip: !existsSync(REAL) }, async () => {
  const canh = await createStore(fileURLToPath(new URL('../data', import.meta.url))).readCanh('songkhoai');
  const outDir = await tmpDir();
  const r = await buildEngineLayers(canh, { outDir, engineBuildings: true });
  assert.deepEqual(Object.keys(r.stats).sort(), ['clipFailed', 'droppedLots', 'triFailed']);
  assert.deepEqual(Object.keys(r.layers), ENGINE_LAYERS);
  for (const info of Object.values(r.layers)) await checkLayer(info);
  // đường, mảng xanh, nước thật tràn ra ngoài areaRing (trang sửa che bằng uMask) → sau cắt: không đỉnh nào ngoài
  const { st, sources, areaRing } = engineSources(canh);
  for (const name of ['Đường', 'Mảng xanh', 'Mặt nước']) {
    const p = st.items.find(i => i.name === name).object.geometry.getAttribute('position');
    let n = 0; for (let i = 0; i < p.count; i++) if (outsideRing(p.getX(i), -p.getZ(i), areaRing) > 1e-6) n++;
    assert.ok(n > 0, `${name} gốc có đỉnh ngoài areaRing`);
  }
  for (const [name, n] of Object.entries(flatOutside(sources, areaRing))) assert.equal(n, 0, `${name} sau cắt`);
  if (canh.khaoSat?.length) {
    const noiBo = sources['mat-phang'].find(s => s.name === 'Đường nội bộ');
    assert.ok(noiBo, 'có khảo sát → có đường nội bộ');
    assert.equal(noiBo.build(noiBo.units.slice(0, 3))[0].material.name, 'duong-noi-bo');
    for (const s of Object.values(sources).flat()) if (FLAT.has(s.name)) assert.equal(s.clipFailed, 0, s.name);
  }
});
