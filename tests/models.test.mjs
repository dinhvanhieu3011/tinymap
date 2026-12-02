import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { NodeIO, Logger } from '@gltf-transform/core';
import { KHRMeshQuantization, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import { createStore } from '../server/store.mjs';
import { inspectGlb, optimizeGlb, hintLoai, saveModel, ModelError, MAX_NODES } from '../server/models.mjs';
import { makeTiny, makeTinyNodes, makeNoMesh, toGlb, editGlb, packGlb, splitGlb, FIXTURE_DIR } from './helpers/make-glb.mjs';

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions([KHRMeshQuantization, EXTMeshoptCompression])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
io.setLogger(new Logger(Logger.Verbosity.SILENT));

const fx = name => fs.readFile(path.join(FIXTURE_DIR, name));
const nodesOf = doc => doc.getRoot().listNodes().map(n => ({ ten: n.getName(), extras: n.getExtras() }));
const noMeshBuf = await toGlb(makeNoMesh());

async function tmpStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-models-'));
  return { dir, store: createStore(dir) };
}

test('fixture trong repo khớp với helper dựng lại', async () => {
  assert.deepEqual(await fx('tiny.glb'), await toGlb(makeTiny()));
  assert.deepEqual(await fx('tiny-nodes.glb'), await toGlb(makeTinyNodes()));
  for (const n of ['tiny.glb', 'tiny-nodes.glb']) assert.ok((await fx(n)).length <= 5 * 1024);
});

test('optimizeGlb: giữ số node, tên node theo thứ tự và extras; có EXT_meshopt_compression', async () => {
  for (const name of ['tiny.glb', 'tiny-nodes.glb']) {
    const goc = await fx(name);
    const r = await optimizeGlb(goc);
    const a = nodesOf(await io.readBinary(goc));
    const b = nodesOf(await io.readBinary(r.buf));
    assert.deepEqual(b, a, name);
    assert.equal(r.nodes, a.length);
    assert.ok(r.nodes >= 1);
    const json = splitGlb(r.buf).json;
    assert.ok(json.extensionsUsed.includes('EXT_meshopt_compression'));
    assert.ok(r.tris > 0);
    assert.equal(r.dungLuong.goc, goc.length);
    assert.equal(r.dungLuong.toiUu, r.buf.length);
  }
});

test('optimizeGlb: sha ổn định, là SHA-256 của bản tối ưu', async () => {
  const goc = await fx('tiny-nodes.glb');
  const a = await optimizeGlb(goc);
  const b = await optimizeGlb(goc);
  assert.match(a.sha, /^[0-9a-f]{64}$/);
  assert.equal(a.sha, b.sha);
  assert.equal(a.sha, createHash('sha256').update(a.buf).digest('hex'));
});

test('optimizeGlb: bbox hộp 10×4×20 → {x:10,y:4,z:20} (đơn vị file, chưa nhân heSo)', async () => {
  const r = await optimizeGlb(await fx('tiny.glb'));
  const eps = 1e-3;
  assert.ok(Math.abs(r.bbox.x - 10) < eps && Math.abs(r.bbox.y - 4) < eps && Math.abs(r.bbox.z - 20) < eps, JSON.stringify(r.bbox));
  assert.equal(r.bbox.min.length, 3);
  assert.equal(r.bbox.max.length, 3);
  assert.ok(Math.abs(r.bbox.max[0] - r.bbox.min[0] - 10) < eps);
});

test('inspectGlb: GLB hợp lệ → ok', async () => {
  assert.equal(inspectGlb(await fx('tiny.glb')).ok, true);
});

test('inspectGlb: từ chối byte rác / thiếu / version 1 / độ dài sai', async () => {
  const good = await fx('tiny.glb');
  const bad = (buf, code) => assert.throws(() => inspectGlb(buf), e => e instanceof ModelError && e.code === code && /\S/.test(e.message), code);
  bad(Buffer.from('rác rưởi không phải glb'), 'BAD_GLB');
  bad(Buffer.alloc(0), 'BAD_GLB');
  bad(good.subarray(0, 8), 'BAD_GLB');
  bad('chuỗi, không phải Buffer', 'BAD_GLB');
  const v1 = Buffer.from(good); v1.writeUInt32LE(1, 4);
  bad(v1, 'BAD_GLB');
  const len = Buffer.from(good); len.writeUInt32LE(good.length + 100, 8);
  bad(len, 'BAD_GLB');
  bad(good.subarray(0, good.length - 7), 'BAD_GLB'); // cắt cụt, header còn nói độ dài cũ
  const chunk = Buffer.from(good); chunk.writeUInt32LE(0x7fffff00, 12); // chunk JSON dài quá buffer
  bad(chunk, 'BAD_GLB');
  const nojson = Buffer.from(good); nojson.write('{rác', 20); // JSON hỏng
  bad(nojson, 'BAD_GLB');
  bad(packGlb([1, 2], null), 'BAD_GLB'); // JSON không phải object
});

test('inspectGlb: uri ngoài (buffer/image) → EXTERNAL_URI; data: uri thì qua kiểm uri', async () => {
  const good = await fx('tiny.glb');
  const ext = uri => editGlb(good, j => { j.buffers[0].uri = uri; });
  for (const u of ['http://x/y.bin', 'file:///etc/passwd', '../y.bin', 'y.bin']) {
    assert.throws(() => inspectGlb(ext(u)), { name: 'ModelError', code: 'EXTERNAL_URI' }, u);
  }
  const img = editGlb(good, j => { j.images = [{ uri: 'https://x/a.png' }]; });
  assert.throws(() => inspectGlb(img), { code: 'EXTERNAL_URI' });
  const dataOk = editGlb(good, j => { j.images = [{ uri: 'data:image/png;base64,AAAA' }]; });
  assert.equal(inspectGlb(dataOk).ok, true);
});

test('inspectGlb: GLB không mesh / node không tham chiếu mesh → NO_MESH', async () => {
  assert.throws(() => inspectGlb(noMeshBuf), { code: 'NO_MESH' });
  const unref = editGlb(await fx('tiny.glb'), j => { for (const n of j.nodes) delete n.mesh; });
  assert.throws(() => inspectGlb(unref), { code: 'NO_MESH' });
});

test('inspectGlb: quá nhiều node → TOO_LARGE', async () => {
  const many = editGlb(await fx('tiny.glb'), j => {
    const n = j.nodes[0];
    j.nodes = Array.from({ length: MAX_NODES + 1 }, () => ({ ...n }));
  });
  assert.throws(() => inspectGlb(many), { code: 'TOO_LARGE' });
});

test('optimizeGlb: đầu vào hỏng → ModelError (không treo, không ném lỗi lạ)', async () => {
  await assert.rejects(optimizeGlb(Buffer.from('xx')), { name: 'ModelError', code: 'BAD_GLB' });
  const good = await fx('tiny.glb');
  const isBad = e => e instanceof ModelError && e.code === 'BAD_GLB';
  // chunk BIN bị cụt / bufferView vượt buffer: NodeIO im lặng đệm số 0 nên phải bị chặn từ inspectGlb
  await assert.rejects(optimizeGlb(editGlb(good, (j, b) => b.subarray(0, 10))), isBad);
  await assert.rejects(optimizeGlb(editGlb(good, j => { j.bufferViews[0].byteLength = 99999; })), isBad);
  // chỉ số tham chiếu sai → NodeIO/transform lỗi → bọc thành BAD_GLB
  await assert.rejects(optimizeGlb(editGlb(good, j => { j.meshes[0].primitives[0].indices = 9; })), isBad);
});

test('hintLoai', () => {
  assert.equal(hintLoai('cay_phuong.glb'), 'cay');
  assert.equal(hintLoai('Tree-01.glb'), 'cay');
  assert.equal(hintLoai('street_lamp.glb'), 'den');
  assert.equal(hintLoai('den_duong.glb'), 'den');
  assert.equal(hintLoai('light_pole.glb'), 'den');
  assert.equal(hintLoai('factory_M.glb'), 'cong-trinh');
  assert.equal(hintLoai('substation_110kv.glb'), 'cong-trinh');
  assert.equal(hintLoai(''), 'cong-trinh');
});

test('saveModel: ghi gốc + bản tối ưu + thu-vien.json; lưu lần hai cùng file → một Asset', async () => {
  const { dir, store } = await tmpStore();
  try {
    const goc = await fx('tiny.glb');
    const a = await saveModel({ store, buf: goc, ten: 'Nhà A', loai: 'cong-trinh' });
    assert.match(a.id, /^mh-[0-9a-f]{8}$/);
    assert.match(a.file, /^[0-9a-f]{64}\.glb$/);
    assert.equal(a.id, 'mh-' + a.file.slice(0, 8));
    assert.equal(a.ten, 'Nhà A');
    assert.equal(a.loai, 'cong-trinh');
    assert.equal(a.anh, null);
    assert.equal(a.heSo, 1);
    assert.equal(a.ghiChu, '');
    assert.ok(Math.abs(a.bbox.x - 10) < 1e-3 && Math.abs(a.bbox.y - 4) < 1e-3 && Math.abs(a.bbox.z - 20) < 1e-3);
    assert.ok(a.nodes >= 1 && a.tris > 0);
    assert.ok(a.dungLuong.goc > 0 && a.dungLuong.toiUu > 0);
    assert.ok(!Number.isNaN(Date.parse(a.ngayNhap)));
    assert.equal(a.canhBao, undefined);

    const optimised = await store.readBytes(`mo-hinh/${a.file}`);
    assert.equal(optimised.length, a.dungLuong.toiUu);
    assert.equal(createHash('sha256').update(optimised).digest('hex') + '.glb', a.file);
    const shaGoc = createHash('sha256').update(goc).digest('hex');
    assert.deepEqual(await store.readBytes(`mo-hinh/goc/${shaGoc}.glb`), goc);

    const b = await saveModel({ store, buf: goc, ten: 'Tên khác', loai: 'cay' });
    assert.equal(b.id, a.id);
    assert.equal(b.ten, 'Nhà A'); // trả Asset cũ, không đổi
    const lib = await store.readJsonSafe('mo-hinh/thu-vien.json');
    assert.equal(lib.mh.length, 1);
    assert.equal(lib.rev, 1); // lần hai không ghi lại thư viện
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('saveModel: tệp trên đĩa mất → ghi bù, vẫn một Asset', async () => {
  const { dir, store } = await tmpStore();
  try {
    const goc = await fx('tiny.glb');
    const a = await saveModel({ store, buf: goc, ten: 'A', loai: 'cong-trinh' });
    await fs.rm(path.join(dir, 'mo-hinh', a.file));
    const b = await saveModel({ store, buf: goc, ten: 'A', loai: 'cong-trinh' });
    assert.equal(b.id, a.id);
    assert.ok(await store.statPath(`mo-hinh/${a.file}`));
    assert.equal((await store.readJsonSafe('mo-hinh/thu-vien.json')).mh.length, 1);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('saveModel: ba lệnh đồng thời cùng byte → đúng một Asset', async () => {
  const { dir, store } = await tmpStore();
  try {
    const goc = await fx('tiny-nodes.glb');
    const rs = await Promise.all([
      saveModel({ store, buf: goc, ten: 'X', loai: 'cong-trinh' }),
      saveModel({ store, buf: goc, ten: 'Y', loai: 'cong-trinh' }),
      saveModel({ store, buf: goc, ten: 'Z', loai: 'cong-trinh' }),
    ]);
    assert.equal(new Set(rs.map(r => r.id)).size, 1);
    assert.equal((await store.readJsonSafe('mo-hinh/thu-vien.json')).mh.length, 1);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('saveModel: canhBao nghi-sai-don-vi tính sau heSo, không lưu; bbox nhân heSo, byte ghi không đổi', async () => {
  const { dir, store } = await tmpStore();
  try {
    const big = await toGlb(makeTiny([3000, 10, 3000]));
    const w = await saveModel({ store, buf: big, ten: 'Khổng lồ', loai: 'cong-trinh' });
    assert.deepEqual(w.canhBao, ['nghi-sai-don-vi']);
    assert.equal((await store.readJsonSafe('mo-hinh/thu-vien.json')).mh[0].canhBao, undefined);

    const s = await saveModel({ store, buf: await toGlb(makeTiny([0.05, 0.02, 0.05])), ten: 'Tí hon', loai: 'cong-trinh' });
    assert.deepEqual(s.canhBao, ['nghi-sai-don-vi']);
    const v = await saveModel({ store, buf: await toGlb(makeTiny([5, 5, 5])), ten: 'Vừa', loai: 'cong-trinh' });
    assert.equal(v.canhBao, undefined);

    // heSo chọn lúc nhập: 3000 m × 0,001 = 3 m → hết cảnh báo, bbox đã nhân
    const mm = await toGlb(makeTiny([3000, 1000, 2000]));
    const k = await saveModel({ store, buf: mm, ten: 'Mm', loai: 'cong-trinh', heSo: 0.001 });
    assert.equal(k.heSo, 0.001);
    assert.ok(Math.abs(k.bbox.x - 3) < 1e-3 && Math.abs(k.bbox.y - 1) < 1e-3 && Math.abs(k.bbox.z - 2) < 1e-3, JSON.stringify(k.bbox));
    assert.ok(Math.abs(k.bbox.max[0] - k.bbox.min[0] - 3) < 1e-3);
    assert.equal(k.canhBao, undefined);
    const opt = await optimizeGlb(mm);
    assert.ok(opt.bbox.x > 2999); // bản tối ưu đo theo đơn vị file
    assert.deepEqual(await store.readBytes(`mo-hinh/${k.file}`), opt.buf);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('saveModel: GLB hỏng → ModelError, không ghi gì', async () => {
  const { dir, store } = await tmpStore();
  try {
    await assert.rejects(saveModel({ store, buf: Buffer.from('rác'), ten: 'x', loai: 'khac' }), { name: 'ModelError', code: 'BAD_GLB' });
    assert.equal(await store.statPath('mo-hinh'), null);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

const SAMPLE = fileURLToPath(new URL('../models/factory_template_S.glb', import.meta.url));
const hasSample = await fs.access(SAMPLE).then(() => true, () => false);
test('mẫu thật factory_template_S.glb: nhỏ đi, giữ tên node và extras', { skip: hasSample ? false : 'không có models/' }, async () => {
  const goc = await fs.readFile(SAMPLE);
  const r = await optimizeGlb(goc);
  assert.ok(r.buf.length < goc.length);
  assert.deepEqual(nodesOf(await io.readBinary(r.buf)), nodesOf(await io.readBinary(goc)));
});
