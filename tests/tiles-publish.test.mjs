// publish.mjs + worker.mjs: dựng vào .tmp-<rev>, kiểm, rename → v<rev>, đổi con trỏ nguyên tử, dọn bản cũ, nhật ký.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync, fork } from 'node:child_process';
import { buildProject, defaultValidate, transformBox, TAT_CA_LAYERS } from '../server/tiles/publish.mjs';
import { buildEngineLayers } from '../server/tiles/layers.mjs';
import { enuToEcef, ellipsoidHeight, geodeticToEcef } from '../server/tiles/georef.mjs';
import { createStore } from '../server/store.mjs';

const FIX = fileURLToPath(new URL('./fixtures/saban/du-an/mau/', import.meta.url));
const TINY = fileURLToPath(new URL('./fixtures/saban/glb/tiny.glb', import.meta.url));
const WORKER = fileURLToPath(new URL('../server/tiles/worker.mjs', import.meta.url));
const TMP = [];
after(() => Promise.all(TMP.map(d => fs.rm(d, { recursive: true, force: true, maxRetries: 5 }))));

const ok = async () => ({ errors: [], warnings: [] });
const readJson = async p => JSON.parse(await fs.readFile(p, 'utf8'));
const exists = p => fs.stat(p).then(() => true, () => false);
const ls = async d => (await fs.readdir(d)).sort();
const logLines = async root => (await fs.readFile(path.join(root, 'tiles', 'mau', 'nhat-ky-dung.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l));

/**
 * Dự án `mau` (bản chép fixture) trong thư mục tạm. ct: có một chỗ đặt GLB (tiny.glb) ở gốc; caoDo: ghi vào du-an.json;
 * noLots: lo.json rỗng (không lớp nha / lo — dùng cho validator thật, xem ghi chú ở test (a-thật)).
 */
async function makeProject({ ct = true, caoDo = null, noLots = false } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tiles-publish-'));
  TMP.push(root);
  const dir = path.join(root, 'du-an', 'mau');
  await fs.cp(FIX, dir, { recursive: true });
  const duAn = await readJson(path.join(dir, 'du-an.json'));
  if (caoDo) await fs.writeFile(path.join(dir, 'du-an.json'), JSON.stringify({ ...duAn, caoDo }));
  if (noLots) await fs.writeFile(path.join(dir, 'lo.json'), JSON.stringify({ rev: 1, lo: [] }));
  await fs.mkdir(path.join(root, 'mo-hinh'));
  await fs.copyFile(TINY, path.join(root, 'mo-hinh', 'tiny.glb'));
  await fs.writeFile(path.join(root, 'mo-hinh', 'thu-vien.json'), JSON.stringify({ rev: 1, mh: [{ id: 'mh-1', ten: 'Nhà mẫu', loai: 'cong-trinh', file: 'tiny.glb', heSo: 1 }] }));
  if (ct) {
    await fs.writeFile(path.join(dir, 'cong-trinh.json'), JSON.stringify({ rev: 1, ct: [
      { id: 'ct-1', moHinh: 'mh-1', lon: duAn.goc.lon, lat: duAn.goc.lat, z: 0, xoay: 30, tiLe: 1, trangThai: 'da-dat' },
      { id: 'ct-2', moHinh: 'mh-mat', lon: duAn.goc.lon, lat: duAn.goc.lat, z: 0, xoay: 0, tiLe: 1, trangThai: 'da-dat' },
    ] }));
  }
  return root;
}
const tilesDir = root => path.join(root, 'tiles', 'mau');

/** Ma trận 4×4 cột-chính: a · b. */
const mul = (a, b) => {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const apply = (m, [x, y, z]) => [0, 1, 2].map(r => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]);
const corners = box => {
  const out = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) out.push([0, 1, 2].map(k => box[k] + sx * box[3 + k] + sy * box[6 + k] + sz * box[9 + k]));
  return out;
};
/** Điểm p nằm trong hộp 12 số (sai số tol m)? Hộp có nửa trục trực giao. */
const inBox = (box, p, tol = 1e-3) => [3, 6, 9].every(i => {
  const a = box.slice(i, i + 3), L = Math.hypot(...a);
  if (L === 0) return true; // trục suy biến (hộp dẹt): không đo được theo hướng này
  const d = [0, 1, 2].reduce((s, k) => s + (p[k] - box[k]) * a[k], 0) / L;
  return Math.abs(d) <= L + tol;
});

/**
 * Duyệt tileset như Cesium (Cesium3DTile: computedTransform = cha.computedTransform · tile.transform; tileset ngoài: gốc của nó
 * là con của ô trỏ tới). → [{ file, computed (ma trận của gốc tileset ngoài) }] cho mọi tileset ngoài được tham chiếu.
 */
async function resolveExternal(file, parent = I4) {
  const ts = await readJson(file);
  const out = [];
  const walk = async (t, m) => {
    const c = t.transform ? mul(m, t.transform) : m;
    if (t.content?.uri?.endsWith('.json')) {
      const f = path.resolve(path.dirname(file), t.content.uri);
      const ext = await readJson(f);
      out.push({ file: f, tile: t, computed: ext.root.transform ? mul(c, ext.root.transform) : c });
    }
    for (const ch of t.children ?? []) await walk(ch, c);
  };
  await walk(ts.root, parent);
  return { ts, out };
}

test('(a) dựng thành công: v1/, con trỏ, meta đủ trường, tat-ca đúng các lớp có mặt', async () => {
  const root = await makeProject();
  const logs = [];
  const r = await buildProject({ dataRoot: root, duAn: 'mau', validate: ok, log: m => logs.push(m) });
  assert.equal(r.loi, undefined, r.loi);
  assert.equal(r.rev, 1);
  assert.equal(r.dir, path.join(tilesDir(root), 'v1'));
  assert.deepEqual(await ls(tilesDir(root)), ['hien-hanh.json', 'nhat-ky-dung.jsonl', 'v1']);
  const ptr = await readJson(path.join(tilesDir(root), 'hien-hanh.json'));
  assert.equal(ptr.rev, 1);
  assert.ok(!Number.isNaN(Date.parse(ptr.ngayDung)));
  assert.deepEqual(await ls(r.dir), ['cay-den', 'cong-trinh', 'duong-nuoc', 'lo', 'mang-duong.json', 'mat-phang', 'meta.json', 'nha', 'tat-ca']);

  const meta = await readJson(path.join(r.dir, 'meta.json'));
  for (const k of ['rev', 'ngayDung', 'goc', 'caoDo', 'vung', 'layers', 'dauVao', 'canhBao', 'stats', 'boQua', 'thoiGianMs']) assert.ok(k in meta, `meta.${k}`);
  assert.equal(meta.rev, 1);
  assert.equal(meta.ngayDung, ptr.ngayDung);
  assert.deepEqual(meta.goc, { lon: 106.81, lat: 20.975 });
  assert.deepEqual(Object.keys(meta.layers).sort(), ['cay-den', 'cong-trinh', 'duong-nuoc', 'lo', 'mat-phang', 'nha']);
  for (const [lop, l] of Object.entries(meta.layers)) {
    const glbs = (await fs.readdir(path.join(r.dir, lop))).filter(f => f.endsWith('.glb'));
    assert.equal(l.files, glbs.length, `${lop}.files`);
    let bytes = 0; for (const f of glbs) bytes += (await fs.stat(path.join(r.dir, lop, f))).size;
    assert.equal(l.bytes, bytes, `${lop}.bytes`);
    assert.ok(l.tiles >= l.files && l.box.min.length === 3 && l.box.max.length === 3, lop);
  }
  // vùng: hộp bao areaRing (lon/lat quanh gốc), độ cao thấp ≤ cao
  const v = meta.vung;
  assert.ok(v.tay < 106.81 && v.dong > 106.81 && v.nam < 20.975 && v.bac > 20.975, JSON.stringify(v));
  assert.ok(v.dong - v.tay < 0.05 && v.bac - v.nam < 0.05);
  assert.ok(v.thap <= v.cao);
  // chỗ đặt dùng mẫu không có trong thư viện → bị bỏ, đếm vào boQua
  assert.equal(meta.boQua, 1);
  assert.ok(logs.some(m => m.includes('ct-2')));
  // cây/đèn dùng instancing → cảnh báo
  assert.ok(meta.canhBao.includes('EXT_mesh_gpu_instancing'));

  const tatCa = await readJson(path.join(r.dir, 'tat-ca', 'tileset.json'));
  assert.deepEqual(tatCa.root.children.map(c => c.content.uri), ['../duong-nuoc/tileset.json', '../nha/tileset.json', '../cay-den/tileset.json', '../cong-trinh/tileset.json']);
  assert.equal(tatCa.root.refine, 'ADD');
  assert.equal(tatCa.asset.version, '1.1');
  for (const c of tatCa.root.children) {
    assert.ok(c.geometricError < tatCa.root.geometricError);
    assert.ok(await exists(path.resolve(r.dir, 'tat-ca', c.content.uri)));
  }
  const line = (await logLines(root)).at(-1);
  assert.equal(line.ok, true);
  assert.equal(line.rev, 1);
  assert.deepEqual(Object.keys(line.layers).sort(), Object.keys(meta.layers).sort());
  assert.equal(line.boQua, 1);
});

test('(a-thật) validator thật trên dự án không lô: công bố được, kiểm cả tat-ca', async () => {
  // dự án có lô: validator thật báo METADATA_INVALID_LENGTH ở nha/lo/cong-trinh (gltf-out đệm bufferView bảng thuộc tính tới bội 8)
  // — xem test todo dưới. Dự án không lô, không chỗ đặt: các lớp không có bảng thuộc tính.
  const root = await makeProject({ ct: false, noLots: true });
  const r = await buildProject({ dataRoot: root, duAn: 'mau' });
  assert.equal(r.loi, undefined, r.loi);
  assert.equal(r.rev, 1);
  const meta = await readJson(path.join(r.dir, 'meta.json'));
  assert.deepEqual(Object.keys(meta.layers).sort(), ['cay-den', 'duong-nuoc', 'mat-phang']);
  const tatCa = await readJson(path.join(r.dir, 'tat-ca', 'tileset.json'));
  assert.deepEqual(tatCa.root.children.map(c => c.content.uri), ['../duong-nuoc/tileset.json', '../cay-den/tileset.json']);
  // validator mặc định trên chính thư mục công bố: không lỗi
  const kq = await defaultValidate(r.dir);
  assert.deepEqual(kq.errors, []);
  assert.ok(Array.isArray(kq.warnings));
});

test('defaultValidate báo lỗi thật (tileset hỏng) theo tệp', async () => {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'tiles-publish-'));
  TMP.push(d);
  await fs.mkdir(path.join(d, 'x'));
  await fs.writeFile(path.join(d, 'x', 'tileset.json'), JSON.stringify({ asset: { version: '1.1' }, geometricError: -1, root: { boundingVolume: { box: [0, 0, 0] }, geometricError: 1 } }));
  const kq = await defaultValidate(d);
  assert.ok(kq.errors.length >= 1, JSON.stringify(kq));
  assert.ok(kq.errors.every(e => e.startsWith('x/tileset.json: ')), JSON.stringify(kq.errors));
});

// GHIM hiện trạng: gltf-out.mjs (task 4) đệm bufferView của bảng thuộc tính tới bội 8 → validator thật báo METADATA_INVALID_LENGTH
// (byteLength phải đúng count×4 / tổng byte chuỗi) ở mọi lớp có bảng thuộc tính (nha, lo, cong-trinh) → không công bố.
// Sửa task 4 xong thì đổi test này thành: công bố được, kq.errors rỗng.
test('validator thật chặn công bố: dự án có lô + chỗ đặt (METADATA_INVALID_LENGTH từ gltf-out)', async () => {
  const root = await makeProject();
  const r = await buildProject({ dataRoot: root, duAn: 'mau' });
  assert.match(r.loi ?? '', /^kiểm tile: \d+ lỗi — /);
  assert.equal(await exists(path.join(tilesDir(root), 'hien-hanh.json')), false);
  assert.deepEqual(await ls(tilesDir(root)), ['nhat-ky-dung.jsonl']);
  const line = (await logLines(root)).at(-1);
  assert.ok(line.loiKiem.length > 0 && line.loiKiem.every(e => /^(nha|lo|cong-trinh)\/tileset\.json: .* METADATA_INVALID_LENGTH: /.test(e)), JSON.stringify(line.loiKiem));
});

test('(b) dựng lại: v2 cạnh v1; sau 4 lần chỉ còn 3 thư mục v*, con trỏ ở bản mới nhất', async () => {
  const root = await makeProject({ ct: false });
  assert.equal((await buildProject({ dataRoot: root, duAn: 'mau', validate: ok })).rev, 1);
  const r2 = await buildProject({ dataRoot: root, duAn: 'mau', validate: ok });
  assert.equal(r2.rev, 2);
  assert.deepEqual((await ls(tilesDir(root))).filter(n => n.startsWith('v')), ['v1', 'v2']);
  assert.equal((await readJson(path.join(tilesDir(root), 'hien-hanh.json'))).rev, 2);
  // tile giống hệt giữa hai lần (không có dấu thời gian trong tệp tile)
  for (const lop of ['duong-nuoc', 'nha', 'tat-ca']) {
    assert.equal(await fs.readFile(path.join(tilesDir(root), 'v1', lop, 'tileset.json'), 'utf8'), await fs.readFile(path.join(tilesDir(root), 'v2', lop, 'tileset.json'), 'utf8'), lop);
  }
  await buildProject({ dataRoot: root, duAn: 'mau', validate: ok });
  const r4 = await buildProject({ dataRoot: root, duAn: 'mau', validate: ok });
  assert.equal(r4.rev, 4);
  assert.deepEqual((await ls(tilesDir(root))).filter(n => n.startsWith('v')), ['v2', 'v3', 'v4']);
  assert.equal((await readJson(path.join(tilesDir(root), 'hien-hanh.json'))).rev, 4);
});

test('(c) validate báo lỗi → con trỏ giữ nguyên, không .tmp-*, nhật ký có dòng lỗi', async () => {
  const root = await makeProject({ ct: false });
  await buildProject({ dataRoot: root, duAn: 'mau', validate: ok });
  const before = await fs.readFile(path.join(tilesDir(root), 'hien-hanh.json'), 'utf8');
  let seen = null;
  const bad = async dir => { seen = await ls(dir); return { errors: ['nha/tileset.json: /root BOUNDING_VOLUME_INVALID: hỏng'], warnings: [] }; };
  const r = await buildProject({ dataRoot: root, duAn: 'mau', validate: bad });
  assert.match(r.loi, /kiểm tile: 1 lỗi — nha\/tileset.json/);
  assert.ok(seen.includes('meta.json') === false && seen.includes('nha') && seen.includes('tat-ca'), 'validate thấy thư mục tạm đã đủ lớp');
  assert.equal(await fs.readFile(path.join(tilesDir(root), 'hien-hanh.json'), 'utf8'), before);
  assert.deepEqual((await ls(tilesDir(root))), ['hien-hanh.json', 'nhat-ky-dung.jsonl', 'v1']);
  const line = (await logLines(root)).at(-1);
  assert.equal(line.rev, 2);
  assert.match(line.loi, /BOUNDING_VOLUME_INVALID/);
  assert.deepEqual(line.loiKiem, ['nha/tileset.json: /root BOUNDING_VOLUME_INVALID: hỏng']);
  assert.ok(!Number.isNaN(Date.parse(line.thoiGian)));
});

test('(d) .tmp-9 còn sót từ trước bị dọn', async () => {
  const root = await makeProject({ ct: false });
  await fs.mkdir(path.join(tilesDir(root), '.tmp-9', 'nha'), { recursive: true });
  await fs.writeFile(path.join(tilesDir(root), '.tmp-9', 'nha', 't.glb'), 'dở');
  const logs = [];
  const r = await buildProject({ dataRoot: root, duAn: 'mau', validate: ok, log: m => logs.push(m) });
  assert.equal(r.rev, 1);
  assert.deepEqual(await ls(tilesDir(root)), ['hien-hanh.json', 'nhat-ky-dung.jsonl', 'v1']);
  assert.ok(logs.includes('dọn .tmp-9 còn sót'));
});

test('(e) không khaoSat, không caoDo → thành công, caoDo mặc định 0/0', async () => {
  const root = await makeProject({ ct: false });
  assert.equal(await exists(path.join(root, 'du-an', 'mau', 'khao-sat.json')), false);
  const r = await buildProject({ dataRoot: root, duAn: 'mau', validate: ok });
  const meta = await readJson(path.join(r.dir, 'meta.json'));
  assert.deepEqual(meta.caoDo, { geoidN: 0, sanNen: 0, nguon: 'mặc định' });
  const ts = await readJson(path.join(r.dir, 'nha', 'tileset.json'));
  assert.deepEqual(ts.root.transform, enuToEcef(106.81, 20.975, 0));
});

test('(f) không có chỗ đặt → không lớp cong-trinh, tat-ca hợp lệ không trỏ cong-trinh', async () => {
  const root = await makeProject({ ct: false });
  const r = await buildProject({ dataRoot: root, duAn: 'mau', validate: ok });
  assert.equal(await exists(path.join(r.dir, 'cong-trinh')), false);
  const meta = await readJson(path.join(r.dir, 'meta.json'));
  assert.equal(meta.layers['cong-trinh'], undefined);
  assert.equal(meta.boQua, 0);
  const tatCa = await readJson(path.join(r.dir, 'tat-ca', 'tileset.json'));
  assert.deepEqual(tatCa.root.children.map(c => c.content.uri), ['../duong-nuoc/tileset.json', '../nha/tileset.json', '../cay-den/tileset.json']);
});

test('(g) transform ở gốc mọi lớp = enuToEcef(goc, geoidN + sanNen); hộp không đổi', async () => {
  const root = await makeProject({ caoDo: { geoidN: -25.19, sanNen: 0, nguon: 'thử' } });
  const r = await buildProject({ dataRoot: root, duAn: 'mau', validate: ok });
  const duAn = await readJson(path.join(root, 'du-an', 'mau', 'du-an.json'));
  assert.equal(ellipsoidHeight(duAn), -25.19);
  const want = enuToEcef(106.81, 20.975, -25.19);
  const meta = await readJson(path.join(r.dir, 'meta.json'));
  assert.deepEqual(meta.caoDo, { geoidN: -25.19, sanNen: 0, nguon: 'thử' });
  for (const lop of Object.keys(meta.layers)) {
    const ts = await readJson(path.join(r.dir, lop, 'tileset.json'));
    assert.deepEqual(ts.root.transform, want, lop);
    // chỉ gốc có transform
    const walk = t => { (t.children ?? []).forEach(c => { assert.equal(c.transform, undefined); walk(c); }); };
    walk(ts.root);
  }
  // ngoài transform, tileset của lớp giữ nguyên như buildEngineLayers ghi (hộp không đổi)
  const out = await fs.mkdtemp(path.join(os.tmpdir(), 'tiles-publish-'));
  TMP.push(out);
  await buildEngineLayers(await createStore(root).readCanh('mau'), { outDir: out });
  for (const lop of ['duong-nuoc', 'nha', 'lo']) {
    const ts = await readJson(path.join(r.dir, lop, 'tileset.json'));
    delete ts.root.transform;
    assert.deepEqual(ts, await readJson(path.join(out, lop, 'tileset.json')), lop);
  }
  // tịnh tiến = ECEF của (goc, h = −25,19): bản h = 0 dời 25,19 m NGƯỢC hướng Lên (cột 2 của ma trận)
  const t = want.slice(12, 15), t0 = geodeticToEcef(106.81, 20.975, 0), up = want.slice(8, 11);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(t[k] - (t0[k] - 25.19 * up[k])) < 1e-6, `trục ${k}`);
  assert.deepEqual(t, geodeticToEcef(106.81, 20.975, -25.19));
  // vùng: độ cao theo ellipsoid
  assert.ok(meta.vung.thap < 0 && meta.vung.thap > -40, JSON.stringify(meta.vung));
});

test('(h) tat-ca: chỉ 4 lớp, không mat-phang/lo; vị trí ECEF qua tat-ca = qua lớp trực tiếp (transform áp đúng một lần)', async () => {
  const root = await makeProject({ caoDo: { geoidN: -25.19, sanNen: 3, nguon: 'thử' } });
  const r = await buildProject({ dataRoot: root, duAn: 'mau', validate: ok });
  const { ts: tatCa, out } = await resolveExternal(path.join(r.dir, 'tat-ca', 'tileset.json'));
  assert.equal(tatCa.root.transform, undefined);
  const uris = tatCa.root.children.map(c => c.content.uri);
  assert.ok(!uris.some(u => /mat-phang|\/lo\//.test(u)));
  assert.deepEqual(uris.map(u => u.split('/')[1]), TAT_CA_LAYERS);
  const p = [12.5, 3.25, -40]; // điểm cục bộ bất kỳ trong khung glTF (x Đông, y lên, z = −Bắc)
  for (const { file, tile, computed } of out) {
    const direct = (await resolveExternal(file)).ts.root.transform; // tileset lớp nạp thẳng: computed = transform của gốc
    const a = apply(computed, p), b = apply(direct, p);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(a[k] - b[k]) < 1e-6, `${file}: ${a} ≠ ${b}`);
    // áp đúng một lần: điểm nằm gần mặt Trái Đất (áp hai lần → cách tâm ~2 lần bán kính)
    const R = Math.hypot(...a);
    assert.ok(R > 6.3e6 && R < 6.4e6, `|p| = ${R}`);
    // hộp của ô con trong tat-ca (ECEF) bao hộp gốc của lớp sau transform, và hộp gốc tat-ca bao ô con
    const layerRoot = (await readJson(file)).root;
    for (const c of corners(transformBox(layerRoot.boundingVolume.box, layerRoot.transform))) {
      assert.ok(inBox(tile.boundingVolume.box, c), `${file}: góc ngoài hộp con`);
      assert.ok(inBox(tatCa.root.boundingVolume.box, c), `${file}: góc ngoài hộp gốc tat-ca`);
    }
  }
  assert.equal(out.length, 4);
});

test('(i) builder ném lỗi (khao-sat hỏng) hoặc validate ném → con trỏ giữ nguyên, không .tmp-*, nhật ký có loi', async () => {
  const root = await makeProject({ ct: false });
  await buildProject({ dataRoot: root, duAn: 'mau', validate: ok });
  const before = await fs.readFile(path.join(tilesDir(root), 'hien-hanh.json'), 'utf8');
  // validate ném sau khi mọi lớp đã ghi vào .tmp-2 (thư mục dở có thật)
  const r1 = await buildProject({ dataRoot: root, duAn: 'mau', validate: async () => { throw new Error('validator sập'); } });
  assert.equal(r1.loi, 'validator sập');
  // khao-sat.json qua được readCanh nhưng làm engine ném lỗi
  await fs.writeFile(path.join(root, 'du-an', 'mau', 'khao-sat.json'), JSON.stringify({ features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: 5 } }] }));
  const r2 = await buildProject({ dataRoot: root, duAn: 'mau', validate: ok });
  assert.ok(r2.loi && r2.loi.length > 0);
  assert.equal(await fs.readFile(path.join(tilesDir(root), 'hien-hanh.json'), 'utf8'), before);
  assert.deepEqual(await ls(tilesDir(root)), ['hien-hanh.json', 'nhat-ky-dung.jsonl', 'v1']);
  const lines = await logLines(root);
  assert.deepEqual(lines.slice(-2).map(l => [l.rev, l.loi]), [[2, 'validator sập'], [2, r2.loi]]);
  // dự án không tồn tại
  const r3 = await buildProject({ dataRoot: root, duAn: 'khong-co', validate: ok });
  assert.match(r3.loi, /không có dự án/);
  assert.deepEqual(await ls(path.join(root, 'tiles', 'khong-co')), ['nhat-ky-dung.jsonl']);
});

test('(j) meta.dauVao: đường dẫn tương đối dataRoot → mtimeMs; meta.stats có 3 bộ đếm', async () => {
  const root = await makeProject();
  const r = await buildProject({ dataRoot: root, duAn: 'mau', validate: ok });
  const meta = await readJson(path.join(r.dir, 'meta.json'));
  assert.deepEqual(Object.keys(meta.dauVao).sort(), ['du-an/mau/cong-trinh.json', 'du-an/mau/du-an.json', 'du-an/mau/lo.json', 'du-an/mau/nen.json', 'mo-hinh/thu-vien.json']);
  for (const [rel, t] of Object.entries(meta.dauVao)) assert.equal(t, (await fs.stat(path.join(root, rel))).mtimeMs, rel);
  assert.deepEqual(Object.keys(meta.stats).sort(), ['clipFailed', 'droppedLots', 'triFailed']);
  for (const v of Object.values(meta.stats)) assert.ok(Number.isInteger(v) && v >= 0);
});

test('(k) mang-duong.json = network của buildEngineLayers (qua JSON)', async () => {
  const root = await makeProject({ ct: false });
  const r = await buildProject({ dataRoot: root, duAn: 'mau', validate: ok });
  const out = await fs.mkdtemp(path.join(os.tmpdir(), 'tiles-publish-'));
  TMP.push(out);
  const { network } = await buildEngineLayers(await createStore(root).readCanh('mau'), { outDir: out });
  const got = await readJson(path.join(r.dir, 'mang-duong.json'));
  assert.ok(Array.isArray(got) && got.length > 0);
  assert.deepEqual(got, JSON.parse(JSON.stringify(network)));
});

test('(l) hỏng giữa rename và đổi con trỏ → con trỏ cũ; v<N> mồ côi không bị đè, rev mới = max + 1', async () => {
  const root = await makeProject({ ct: false });
  await buildProject({ dataRoot: root, duAn: 'mau', validate: ok });
  const before = await fs.readFile(path.join(tilesDir(root), 'hien-hanh.json'), 'utf8');
  let sawV2 = false;
  const r = await buildProject({ dataRoot: root, duAn: 'mau', validate: ok, hooks: { afterRename: async () => { sawV2 = await exists(path.join(tilesDir(root), 'v2', 'meta.json')); throw new Error('ngắt'); } } });
  assert.equal(r.loi, 'ngắt');
  assert.ok(sawV2, 'rename đã xảy ra trước hook');
  assert.equal(await fs.readFile(path.join(tilesDir(root), 'hien-hanh.json'), 'utf8'), before);
  assert.deepEqual(await ls(tilesDir(root)), ['hien-hanh.json', 'nhat-ky-dung.jsonl', 'v1'], 'v2 chưa công bố bị xoá');
  // tiến trình bị kill đúng lúc đó: v2 còn lại (mồ côi), con trỏ vẫn 1 → lần sau dựng v3, không đụng v2
  await fs.mkdir(path.join(tilesDir(root), 'v2'));
  await fs.writeFile(path.join(tilesDir(root), 'v2', 'meta.json'), '{"mo-coi":true}');
  const r3 = await buildProject({ dataRoot: root, duAn: 'mau', validate: ok });
  assert.equal(r3.rev, 3);
  assert.equal(await fs.readFile(path.join(tilesDir(root), 'v2', 'meta.json'), 'utf8'), '{"mo-coi":true}');
  assert.equal((await readJson(path.join(tilesDir(root), 'hien-hanh.json'))).rev, 3);
  // lần kế: v1..v4 → giữ 3 bản mới nhất (v2 mồ côi bị dọn như bản cũ)
  assert.equal((await buildProject({ dataRoot: root, duAn: 'mau', validate: ok })).rev, 4);
  assert.deepEqual((await ls(tilesDir(root))).filter(n => n.startsWith('v')), ['v2', 'v3', 'v4']);
  assert.equal((await buildProject({ dataRoot: root, duAn: 'mau', validate: ok })).rev, 5);
  assert.deepEqual((await ls(tilesDir(root))).filter(n => n.startsWith('v')), ['v3', 'v4', 'v5']);
});

test('(m) worker.mjs: CLI thoát 0 + tóm tắt + trang-thai.json; dự án hỏng thoát 1; fork nhận { rev } / { loi }', async () => {
  const root = await makeProject({ ct: false, noLots: true }); // validator thật (mặc định) qua được — xem (a-thật)
  await fs.mkdir(path.join(tilesDir(root), '.tmp-7'), { recursive: true });
  const env = { ...process.env, SABAN_DATA: '' };
  const run = spawnSync(process.execPath, [WORKER, '--du-an', 'mau', '--data', root], { encoding: 'utf8', env });
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.match(run.stdout.trim(), /^mau: v1 — [\d.]+ s, RSS đỉnh [\d.]+ MB; duong-nuoc [\d.]+ MB\/\d+ tệp, cay-den .*; bỏ 0 chỗ đặt; cảnh báo \d+$/);
  assert.equal(run.stdout.trim().split('\n').length, 1);
  const st = await readJson(path.join(tilesDir(root), 'trang-thai.json'));
  assert.equal(st.dangDung, false);
  assert.equal(st.loi, null);
  assert.equal(st.rev, 1);
  assert.ok(!Number.isNaN(Date.parse(st.ketThuc)));
  assert.equal(await exists(path.join(tilesDir(root), '.tmp-7')), false);

  const bad = spawnSync(process.execPath, [WORKER, '--du-an', 'khong-co', '--data', root], { encoding: 'utf8', env });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /^lỗi: .*không có dự án khong-co/);
  const st2 = await readJson(path.join(root, 'tiles', 'khong-co', 'trang-thai.json'));
  assert.equal(st2.dangDung, false);
  assert.match(st2.loi, /không có dự án/);
  assert.equal(st2.rev, null);

  const noArg = spawnSync(process.execPath, [WORKER], { encoding: 'utf8', env });
  assert.equal(noArg.status, 1);
  assert.match(noArg.stdout, /dùng: node server\/tiles\/worker.mjs --du-an/);

  // tiến trình con (fork): gửi kết quả rồi thoát
  const viaFork = (args) => new Promise((resolve, reject) => {
    const msgs = [];
    const c = fork(WORKER, args, { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env });
    c.on('message', m => msgs.push(m));
    c.on('error', reject);
    c.on('exit', code => resolve({ code, msgs }));
  });
  assert.deepEqual(await viaFork(['--du-an', 'mau', '--data', root]), { code: 0, msgs: [{ rev: 2 }] });
  const f2 = await viaFork(['--du-an', 'khong-co', '--data', root]);
  assert.equal(f2.code, 1);
  assert.equal(f2.msgs.length, 1);
  assert.match(f2.msgs[0].loi, /không có dự án/);
});
