// Route /3d/ (spec 5.5): quyền, khoá trong đường dẫn, 404 đồng nhất, chặn thoát thư mục, CORS, cache, Range, danh mục.
// Máy chủ thật trên cổng 0; tile giả viết tay (nhanh) + một test đầu-cuối dựng thật bằng buildProject.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, logPath } from '../server/index.mjs';
import { buildProject, transformBox } from '../server/tiles/publish.mjs';
import { KHONG_THAY, IMMUTABLE } from '../server/tiles/routes-3d.mjs';

const FIX = fileURLToPath(new URL('./fixtures/saban/du-an/mau/', import.meta.url));
const TINY = fileURLToPath(new URL('./fixtures/saban/glb/tiny.glb', import.meta.url));
const TMP = [];
after(() => Promise.all(TMP.map(d => fs.rm(d, { recursive: true, force: true, maxRetries: 5 }))));

const K_ALL = 'kAll'.padEnd(48, '7');            // songkhoai: mọi lớp
const K_LO = 'kLo0'.padEnd(40, '3');             // songkhoai: chỉ lo
const K_EXP = 'kExp'.padEnd(40, '9');            // hết hạn
const K_WRONG = 'kAll'.padEnd(48, '8');          // không có trong tệp
const KEYS = [K_ALL, K_LO, K_EXP];
const LAYERS = ['duong-nuoc', 'nha', 'lo'];      // lớp có trong bản giả (mat-phang, cay-den, cong-trinh: không)
const QUYEN = {
  congKhai: { songkhoai: ['duong-nuoc', 'nha', 'tat-ca'], 'chua-dung': ['*'], ghost: ['*'] },
  khoa: {
    [K_ALL]: { donVi: 'Sở XD', lop: { songkhoai: ['*'] }, hetHan: null },
    [K_LO]: { donVi: 'Ban QL', lop: { songkhoai: ['lo'] }, hetHan: '2999-01-01T00:00:00Z' },
    [K_EXP]: { donVi: 'Cũ', lop: { songkhoai: ['*'] }, hetHan: '2020-01-01T00:00:00Z' },
  },
};
const ECEF_BOX = (r, d = 0) => [-1650000 + d, 5720000, 2240000, 400, 0, 0, 0, 300, 0, 0, 0, 20];
const glbBytes = tag => Buffer.concat([Buffer.from('glTF'), Buffer.from(`-${tag}-`.padEnd(60, '#'))]);
const writeJson = (p, v) => fs.mkdir(path.dirname(p), { recursive: true }).then(() => fs.writeFile(p, JSON.stringify(v)));
const writeFile = (p, b) => fs.mkdir(path.dirname(p), { recursive: true }).then(() => fs.writeFile(p, b));

/** Bản giả `v<rev>` của dự án dưới tilesRoot. */
async function fakeVersion(tilesRoot, duAn, rev) {
  const v = path.join(tilesRoot, duAn, `v${rev}`);
  const layers = {};
  for (const [i, lop] of LAYERS.entries()) {
    const bv = { box: ECEF_BOX(rev, i * 10) };
    layers[lop] = { bytes: 64, files: 2, tiles: 2, box: { min: [0, 0, 0], max: [1, 1, 1] }, boundingVolume: bv, geometricError: 100 + i };
    await writeJson(path.join(v, lop, 'tileset.json'), {
      asset: { version: '1.1' }, geometricError: 100 + i,
      root: { transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 7, 8, 9, 1], boundingVolume: { box: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }, geometricError: 100 + i, refine: 'ADD',
        content: { uri: 't-0.glb' }, children: [{ boundingVolume: { box: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }, geometricError: 0, content: { uri: 'sub/t-1.glb' } }] },
    });
    await writeFile(path.join(v, lop, 't-0.glb'), glbBytes(`${duAn}-v${rev}-${lop}`));
    await writeFile(path.join(v, lop, 'sub', 't-1.glb'), glbBytes(`${duAn}-v${rev}-${lop}-sub`));
  }
  await writeJson(path.join(v, 'tat-ca', 'tileset.json'), {
    asset: { version: '1.1' }, geometricError: 222,
    root: { boundingVolume: { box: ECEF_BOX(rev, 5) }, geometricError: 222, refine: 'ADD',
      children: ['duong-nuoc', 'nha'].map(l => ({ boundingVolume: layers[l].boundingVolume, geometricError: 101, content: { uri: `../${l}/tileset.json` } })) },
  });
  await writeJson(path.join(v, 'mang-duong.json'), [{ rev, canh: [[0, 0], [1, 1]] }]);
  await writeJson(path.join(v, 'meta.json'), {
    rev, ngayDung: `2026-12-0${rev}T10:00:00.000Z`, goc: { lon: 106.1, lat: 20.9 }, caoDo: { geoidN: -27, sanNen: 0, nguon: 'tạm' },
    vung: { tay: 106, nam: 20.8, dong: 106.2, bac: 21, thap: -27, cao: 10 }, layers, tatCa: ['duong-nuoc', 'nha'],
    dauVao: { 'du-an/songkhoai/du-an.json': 1765000000000 }, canhBao: [], stats: { nha: 3 }, boQua: 0, thoiGianMs: 5,
  });
}

/** Dữ liệu giả + canary + máy chủ. */
async function setup({ quyen = QUYEN } = {}) {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'tiles-routes-'));
  TMP.push(dataRoot);
  const distRoot = path.join(dataRoot, '_dist');
  await fs.mkdir(distRoot);
  const tilesRoot = path.join(dataRoot, 'tiles');
  const sk = path.join(tilesRoot, 'songkhoai');
  await fakeVersion(tilesRoot, 'songkhoai', 1);
  await writeJson(path.join(sk, 'hien-hanh.json'), { rev: 1, ngayDung: '2026-12-01T10:00:00.000Z' });
  await writeJson(path.join(sk, 'trang-thai.json'), { dangDung: false, loi: null, rev: 1, ketThuc: '2026-12-01T10:00:01.000Z' });
  // tệp không bao giờ được phát ra
  await writeFile(path.join(sk, '.khoa'), 'CANARY-KHOA');
  await writeFile(path.join(sk, 'nhat-ky-dung.jsonl'), 'CANARY-NHATKY\n');
  await writeFile(path.join(sk, '.tmp-9', 'nha', 't-0.glb'), 'CANARY-TMP');
  await writeFile(path.join(sk, '.tmp-9', 'nha', 'tileset.json'), '{"CANARY":"TMP"}');
  await writeFile(path.join(sk, 'v1', 'meta.glb'), 'CANARY-V1ROOT');
  await writeFile(path.join(sk, 'v1', 'nha', 'ghi-chu.txt'), 'CANARY-TXT');
  // dự án khác (không ai có quyền) và tệp ở dataRoot
  await writeFile(path.join(tilesRoot, 'other', 'v1', 'nha', 'canary.glb'), 'CANARY-OTHER');
  await writeFile(path.join(tilesRoot, 'other', 'v1', 'nha', 'tileset.json'), '{"CANARY":"OTHER"}');
  await writeJson(path.join(tilesRoot, 'other', 'hien-hanh.json'), { rev: 1 });
  await writeFile(path.join(dataRoot, 'canary.glb'), 'CANARY-DATA');
  await writeFile(path.join(dataRoot, 'canary.json'), '{"CANARY":"DATA"}');
  await writeFile(path.join(tilesRoot, 'canary.json'), '{"CANARY":"TILESROOT"}');
  // dự án có quyền công khai nhưng chưa công bố
  await fs.mkdir(path.join(tilesRoot, 'chua-dung'), { recursive: true });
  await writeJson(path.join(tilesRoot, 'chua-dung', 'trang-thai.json'), { dangDung: true, batDau: '2026-12-08T00:00:00Z' });

  const quyenFile = path.join(dataRoot, '3d-quyen.json');
  if (quyen) await writeJson(quyenFile, quyen);
  const logs = [];
  const server = createServer({ dataRoot, distRoot, log: m => logs.push(String(m)) });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const call = (p, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        let json;
        try { json = JSON.parse(body.toString('utf8')); } catch { json = undefined; }
        resolve({ status: res.statusCode, headers: res.headers, body, text: body.toString('utf8'), json });
      });
    });
    r.on('error', reject);
    r.end();
  });
  after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); });
  return { dataRoot, tilesRoot, quyenFile, call, logs };
}

/** Header đáng so (bỏ Date/Connection/Keep-Alive). */
const relevant = h => Object.fromEntries(Object.entries(h).filter(([k]) => !['date', 'connection', 'keep-alive'].includes(k)).sort());
const assertCors = (r, what) => {
  assert.equal(r.headers['access-control-allow-origin'], '*', what);
  assert.equal(r.headers['access-control-expose-headers'], 'Content-Length, Content-Range, ETag', what);
};
const assert404 = (r, what) => {
  assert.equal(r.status, 404, what);
  assert.deepEqual(r.json, { loi: KHONG_THAY }, what);
  assertCors(r, what);
};

test('(a) công khai: tileset.json 200 no-cache + CORS; tệp v1 immutable đúng kiểu', async () => {
  const t = await setup();
  const r = await t.call('/3d/songkhoai/nha/tileset.json');
  assert.equal(r.status, 200);
  assert.equal(r.headers['cache-control'], 'no-cache');
  assert.equal(r.headers['content-type'], 'application/json; charset=utf-8');
  assertCors(r);
  assert.equal(r.json.root.content.uri, '../v1/nha/tileset.json');

  const g = await t.call('/3d/songkhoai/v1/nha/t-0.glb');
  assert.equal(g.status, 200);
  assert.equal(g.headers['cache-control'], IMMUTABLE);
  assert.equal(g.headers['content-type'], 'model/gltf-binary');
  assert.equal(g.headers['accept-ranges'], 'bytes');
  assert.equal(Number(g.headers['content-length']), 64);
  assert.deepEqual(g.body, glbBytes('songkhoai-v1-nha'));
  assertCors(g);

  const ts = await t.call('/3d/songkhoai/v1/nha/tileset.json');
  assert.equal(ts.status, 200);
  assert.equal(ts.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(ts.headers['cache-control'], IMMUTABLE);
  assert.equal(ts.json.root.content.uri, 't-0.glb');
  // tệp trong thư mục con của lớp
  const sub = await t.call('/3d/songkhoai/v1/nha/sub/t-1.glb');
  assert.equal(sub.status, 200);
  assert.deepEqual(sub.body, glbBytes('songkhoai-v1-nha-sub'));
  // tat-ca công khai → được đọc tệp của lớp nó tham chiếu (duong-nuoc, nha), không phải lo
  assert.equal((await t.call('/3d/songkhoai/v1/tat-ca/tileset.json')).status, 200);
  assert.equal((await t.call('/3d/songkhoai/tat-ca/tileset.json')).json.root.content.uri, '../v1/tat-ca/tileset.json');
});

test('(b)(n) lớp không công khai, không tồn tại, khoá sai/hết hạn/không quyền: cùng một 404 (trạng thái, thân, header)', async () => {
  const t = await setup();
  const cases = {
    'không có dự án': '/3d/khong-co/nha/tileset.json',
    'dự án có quyền nhưng chưa công bố': '/3d/ghost/nha/tileset.json',
    'lớp không có tên': '/3d/songkhoai/khong-lop/tileset.json',
    'lớp có tên nhưng không dựng (có quyền khoá)': `/3d/k/${K_ALL}/songkhoai/mat-phang/tileset.json`,
    'lớp có nhưng không công khai': '/3d/songkhoai/lo/tileset.json',
    'khoá sai': `/3d/k/${K_WRONG}/songkhoai/lo/tileset.json`,
    'khoá hết hạn': `/3d/k/${K_EXP}/songkhoai/lo/tileset.json`,
    'khoá ngắn': '/3d/k/ngan/songkhoai/lo/tileset.json',
    'khoá đúng, lớp không thuộc quyền': `/3d/k/${K_LO}/songkhoai/nha/tileset.json`,
    'khoá đúng, dự án không thuộc quyền': `/3d/k/${K_ALL}/other/nha/tileset.json`,
  };
  let ref = null;
  for (const [what, p] of Object.entries(cases)) {
    const r = await t.call(p);
    assert404(r, what);
    const h = relevant(r.headers);
    if (!ref) ref = { h, body: r.body };
    assert.deepEqual(h, ref.h, what);
    assert.deepEqual(r.body, ref.body, what);
  }
  // cùng như vậy với tệp bất biến và danh mục
  for (const p of ['/3d/songkhoai/v1/lo/t-0.glb', `/3d/k/${K_EXP}/songkhoai/v1/nha/t-0.glb`, `/3d/k/${K_LO}/songkhoai/v1/nha/t-0.glb`,
    '/3d/songkhoai/v1/khong-co/t-0.glb', '/3d/songkhoai/v1/nha/khong-co.glb', `/3d/k/${K_WRONG}/songkhoai/`, `/3d/k/${K_EXP}/`,
    `/3d/k/${K_WRONG}/songkhoai/meta.json`, '/3d/other/', '/3d/other/meta.json']) {
    const r = await t.call(p);
    assert404(r, p);
    assert.deepEqual(relevant(r.headers), ref.h, p);
  }
});

test('(c)(j) khoá đúng: 200 cho mọi tệp; uri tương đối của tileset nhỏ, giải theo URL có khoá, ra URL v1 có khoá trả 200', async () => {
  const t = await setup();
  const base = `/3d/k/${K_LO}/songkhoai/lo/tileset.json`;
  const r = await t.call(base);
  assert.equal(r.status, 200);
  assert.equal(r.json.root.content.uri, '../v1/lo/tileset.json');
  const next = new URL(r.json.root.content.uri, `http://h${base}`).pathname;
  assert.equal(next, `/3d/k/${K_LO}/songkhoai/v1/lo/tileset.json`);
  const ts = await t.call(next);
  assert.equal(ts.status, 200);
  for (const uri of [ts.json.root.content.uri, ts.json.root.children[0].content.uri]) {
    const p = new URL(uri, `http://h${next}`).pathname;
    assert.ok(p.startsWith(`/3d/k/${K_LO}/songkhoai/v1/lo/`), p);
    const g = await t.call(p);
    assert.equal(g.status, 200, p);
    assert.equal(g.headers['cache-control'], IMMUTABLE);
  }
  // khoá "*" đọc được mọi lớp có dựng, kể cả lớp không công khai
  for (const lop of [...LAYERS, 'tat-ca']) assert.equal((await t.call(`/3d/k/${K_ALL}/songkhoai/${lop}/tileset.json`)).status, 200, lop);
  assert.equal((await t.call(`/3d/k/${K_ALL}/songkhoai/v1/lo/sub/t-1.glb`)).status, 200);
  // khoá chỉ lo: không có quyền công khai cộng thêm
  assert404(await t.call(`/3d/k/${K_LO}/songkhoai/v1/nha/t-0.glb`));
});

test('(e)(m) chặn thoát thư mục: mọi biến thể 404/400 và không bao giờ trả canary', async () => {
  const t = await setup();
  const K = `/3d/k/${K_ALL}`;
  const battery = [
    '/3d/songkhoai/..%2f..%2fdu-an.json',
    '/3d/songkhoai/v1/../../x',
    '/3d/songkhoai/v1/nha/../../../canary.json',
    '/3d/songkhoai/v1/nha/..%2f..%2f..%2fother%2fv1%2fnha%2fcanary.glb',
    '/3d/songkhoai/v1/nha/..%2F..%2F..%2Fother%2Fv1%2Fnha%2Fcanary.glb',
    '/3d/songkhoai/v1/nha/..%5c..%5c..%5cother%5cv1%5cnha%5ccanary.glb',
    '/3d/songkhoai/v1/nha/..\\..\\..\\other\\v1\\nha\\canary.glb',
    '/3d/songkhoai/v1/nha/%2e%2e/%2e%2e/%2e%2e/other/v1/nha/canary.glb',
    '/3d/songkhoai/v1/nha/%252e%252e/%252e%252e/%252e%252e/other/v1/nha/canary.glb',
    '/3d/songkhoai/v1/nha/%252e%252e%252f%252e%252e%252fcanary.json',
    '/3d/songkhoai/v1/nha/t-0.glb%00.json',
    '/3d/songkhoai/v1/nha/%00',
    `/3d/songkhoai/v1/nha/${'a'.repeat(300)}.glb`,
    `/3d/songkhoai/v1/nha/${'a'.repeat(252)}.glb`,
    '/3d/songkhoai/v1/nha/t-0.glb.',
    '/3d/songkhoai/v1/nha/t-0.glb%20',
    '/3d/songkhoai/v1/nha/t-0.glb::$DATA',
    '/3d/songkhoai/v1/nha/T-0~1.GLB',
    '/3d/songkhoai/v1/nha/t-0.GLB',
    '/3d/songkhoai/v1/nha/CON.json',
    '/3d/songkhoai/v1/nha/nul.glb',
    '/3d/songkhoai/v1/nha/.',
    '/3d/songkhoai/v1/nha/..',
    '/3d/songkhoai/v1/nha/',
    '/3d/songkhoai/v1/nha//t-0.glb',
    '/3d/songkhoai/v1/nha/sub/../t-0.glb',
    '/3d/songkhoai/v1/nha/ghi-chu.txt',
    '/3d/songkhoai/v1/meta.glb',
    '/3d/songkhoai/v1/nha',
    '/3d/songkhoai/v1/nha/sub',
    '/3d/songkhoai/v1/nha/sub/',
    '/3d/songkhoai/V1/nha/t-0.glb',
    '/3d/songkhoai/v01/nha/t-0.glb',
    '/3d/songkhoai/v0/nha/t-0.glb',
    '/3d/songkhoai/v9/nha/t-0.glb',
    '/3d/songkhoai/v1/NHA/t-0.glb',
    '/3d/SONGKHOAI/v1/nha/t-0.glb',
    '/3d/songkh~1/v1/nha/t-0.glb',
    '/3d/..%2fother/v1/nha/canary.glb',
    '/3d/%2e%2e/canary.json',
    '/3d/../canary.json',
    '/3d/songkhoai/../canary.json',
    '/3d/songkhoai/v1/nha/%2fetc%2fpasswd',
    '/3d/songkhoai/v1/nha/C:%5cWindows%5cwin.ini',
    '/3d/songkhoai/v1/nha/%zz.glb',
    '/3d/songkhoai/v1/nha/%',
    '/3d/songkhoai/.tmp-9/nha/t-0.glb',
    '/3d/songkhoai/.tmp-9/nha/tileset.json',
    '/3d/songkhoai/v1/nha/../../.tmp-9/nha/t-0.glb',
    '/3d/other/v1/nha/canary.glb',
    '/3d/canary.json',
    '/3d/k/../canary.json',
  ];
  // các tệp nội bộ theo tên, qua mọi tiền tố
  for (const name of ['.khoa', 'hien-hanh.json', 'trang-thai.json', 'nhat-ky-dung.jsonl']) {
    for (const p of [`/3d/songkhoai/${name}`, `/3d/songkhoai/v1/${name}`, `/3d/songkhoai/v1/nha/${name}`, `/3d/songkhoai/v1/nha/..%2f..%2f${name}`,
      `/3d/songkhoai/nha/${name}`, `/3d/songkhoai/v1/nha/%2e%2e/%2e%2e/${name}`]) battery.push(p);
  }
  for (const p0 of [...battery]) if (p0.startsWith('/3d/songkhoai/')) battery.push(K + p0.slice(3));
  for (const p of battery) {
    const r = await t.call(p);
    assert.ok(r.status === 404 || r.status === 400, `${p} → ${r.status}`);
    assert.ok(!r.text.includes('CANARY'), p);
    assertCors(r, p);
    for (const name of ['.khoa', 'nhat-ky', 'ketThuc']) assert.ok(!r.text.includes(name), `${p} lộ ${name}`);
  }
});

test('(m) symlink/junction thoát khỏi thư mục dự án → 404 (junction thư mục; symlink tệp khi hệ cho phép)', async t0 => {
  const t = await setup();
  const v1 = path.join(t.tilesRoot, 'songkhoai', 'v1');
  // junction (Windows không cần quyền quản trị) / symlink thư mục: cay-den → other/v1/nha; mat-phang → dataRoot
  await fs.symlink(path.join(t.tilesRoot, 'other', 'v1', 'nha'), path.join(v1, 'cay-den'), 'junction');
  await fs.symlink(t.dataRoot, path.join(v1, 'mat-phang'), 'junction');
  for (const p of ['/3d/k/KEY/songkhoai/v1/cay-den/canary.glb', '/3d/k/KEY/songkhoai/v1/cay-den/tileset.json',
    '/3d/k/KEY/songkhoai/v1/mat-phang/canary.glb', '/3d/k/KEY/songkhoai/v1/mat-phang/canary.json', '/3d/k/KEY/songkhoai/v1/mat-phang/tiles/other/v1/nha/canary.glb']) {
    const r = await t.call(p.replace('KEY', K_ALL));
    assert404(r, p);
    assert.ok(!r.text.includes('CANARY'));
  }
  // junction cả thư mục phiên bản: v7 → ngoài dự án
  await fs.symlink(path.join(t.tilesRoot, 'other', 'v1'), path.join(t.tilesRoot, 'songkhoai', 'v7'), 'junction');
  assert404(await t.call(`/3d/k/${K_ALL}/songkhoai/v7/nha/canary.glb`));

  // symlink tệp: cần quyền (Windows: Developer Mode / quản trị)
  const link = path.join(v1, 'nha', 'lien.glb');
  try {
    await fs.symlink(path.join(t.dataRoot, 'canary.glb'), link, 'file');
  } catch (e) {
    if (e.code === 'EPERM' || e.code === 'EACCES') { t0.diagnostic(`bỏ phần symlink tệp: hệ không cho tạo symlink (${e.code})`); return; }
    throw e;
  }
  const r = await t.call(`/3d/k/${K_ALL}/songkhoai/v1/nha/lien.glb`);
  assert404(r);
  assert.ok(!r.text.includes('CANARY'));
  // symlink trong dự án (đích vẫn trong lớp) được phát
  await fs.symlink(path.join(v1, 'nha', 't-0.glb'), path.join(v1, 'nha', 'lien2.glb'), 'file');
  assert.equal((await t.call(`/3d/k/${K_ALL}/songkhoai/v1/nha/lien2.glb`)).status, 200);
});

test('(f)(o) HEAD; OPTIONS 204 + CORS; CORS trên 200/404/405/403', async () => {
  const t = await setup();
  const h = await t.call('/3d/songkhoai/v1/nha/t-0.glb', { method: 'HEAD' });
  assert.equal(h.status, 200);
  assert.equal(h.headers['content-length'], '64');
  assert.equal(h.body.length, 0);
  assertCors(h);
  const hc = await t.call('/3d/songkhoai/', { method: 'HEAD' });
  assert.equal(hc.status, 200);
  assert.equal(hc.body.length, 0);
  assert.ok(Number(hc.headers['content-length']) > 0);
  assert.equal((await t.call('/3d/songkhoai/lo/tileset.json', { method: 'HEAD' })).status, 404);

  for (const p of ['/3d/', '/3d/songkhoai/nha/tileset.json', `/3d/k/${K_ALL}/songkhoai/v1/lo/t-0.glb`, '/3d/khong-co/x/y', '/3d/songkhoai/..%2f..']) {
    const o = await t.call(p, { method: 'OPTIONS', headers: { origin: 'https://cesium.example', 'access-control-request-method': 'GET', 'access-control-request-headers': 'range' } });
    assert.equal(o.status, 204, p);
    assert.equal(o.body.length, 0);
    assertCors(o, p);
    assert.equal(o.headers['access-control-allow-methods'], 'GET, HEAD, OPTIONS');
    assert.equal(o.headers['access-control-allow-headers'], 'Range, If-None-Match, If-Modified-Since, Content-Type');
    assert.equal(o.headers['access-control-max-age'], '86400');
  }
  // 405 (lệnh ghi) mang CORS
  const p405 = await t.call('/3d/songkhoai/nha/tileset.json', { method: 'POST' });
  assert.equal(p405.status, 405);
  assertCors(p405);
  // Host lạ → 403 vẫn mang CORS
  const p403 = await t.call('/3d/songkhoai/', { headers: { host: 'evil.example' } });
  assert.equal(p403.status, 403);
  assertCors(p403);
  // đường dẫn khác /3d/: OPTIONS giữ 405/404 như cũ, không có CORS
  const api = await t.call('/api/du-an', { method: 'OPTIONS' });
  assert.equal(api.status, 405);
  assert.equal(api.headers.allow, 'GET, HEAD');
  assert.equal(api.headers['access-control-allow-origin'], undefined);
  assert.equal((await t.call('/api/khong-co', { method: 'OPTIONS' })).status, 404);
  assert.equal((await t.call('/3dx/', { method: 'OPTIONS' })).status, 404);
});

test('(i) lệnh ghi vào /3d/ → 405 Allow: GET, HEAD, OPTIONS; không tới được route ghi nào', async () => {
  const t = await setup();
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    for (const p of ['/3d/', '/3d/songkhoai/', '/3d/songkhoai/nha/tileset.json', '/3d/songkhoai/v1/nha/t-0.glb', `/3d/k/${K_ALL}/songkhoai/meta.json`,
      '/3d/api/du-an/mau/cong-trinh', '/3d/..%2fapi%2fmo-hinh']) {
      const r = await t.call(p, { method: m });
      assert.equal(r.status, 405, `${m} ${p}`);
      assert.equal(r.headers.allow, 'GET, HEAD, OPTIONS');
      assertCors(r);
    }
  }
  // tệp không đổi
  assert.deepEqual(await fs.readFile(path.join(t.tilesRoot, 'songkhoai', 'v1', 'nha', 't-0.glb')), glbBytes('songkhoai-v1-nha'));
  assert.equal((await t.call('/3d/songkhoai/', { method: 'TRACE' })).status, 405);
});

test('(g) tileset.json nhỏ đổi uri sang v2 ngay khi hien-hanh.json đổi; v1 vẫn phát được', async () => {
  const t = await setup();
  assert.equal((await t.call('/3d/songkhoai/nha/tileset.json')).json.root.content.uri, '../v1/nha/tileset.json');
  assert.equal((await t.call('/3d/songkhoai/')).json.rev, 1);
  await fakeVersion(t.tilesRoot, 'songkhoai', 2);
  await writeJson(path.join(t.tilesRoot, 'songkhoai', 'hien-hanh.json'), { rev: 2, ngayDung: '2026-12-02T10:00:00.000Z' });
  const r = await t.call('/3d/songkhoai/nha/tileset.json');
  assert.equal(r.json.root.content.uri, '../v2/nha/tileset.json');
  assert.deepEqual(r.json.root.boundingVolume.box, ECEF_BOX(2, 10));
  const c = await t.call('/3d/songkhoai/');
  assert.equal(c.json.rev, 2);
  assert.equal(c.json.ngayDung, '2026-12-02T10:00:00.000Z');
  assert.equal((await t.call('/3d/songkhoai/mang-duong.json')).json[0].rev, 2);
  assert.equal((await t.call('/3d/songkhoai/meta.json')).json.rev, 2);
  // khách còn giữ URL v1
  const old = await t.call('/3d/songkhoai/v1/nha/t-0.glb');
  assert.equal(old.status, 200);
  assert.deepEqual(old.body, glbBytes('songkhoai-v1-nha'));
  assert.deepEqual((await t.call('/3d/songkhoai/v2/nha/t-0.glb')).body, glbBytes('songkhoai-v2-nha'));
});

test('tileset.json nhỏ: không transform, boundingVolume/geometricError lấy từ meta (ECEF), refine ADD', async () => {
  const t = await setup();
  const meta = JSON.parse(await fs.readFile(path.join(t.tilesRoot, 'songkhoai', 'v1', 'meta.json'), 'utf8'));
  for (const lop of ['duong-nuoc', 'nha']) {
    const r = (await t.call(`/3d/songkhoai/${lop}/tileset.json`)).json;
    assert.deepEqual(r, {
      asset: { version: '1.1' }, geometricError: meta.layers[lop].geometricError,
      root: { boundingVolume: meta.layers[lop].boundingVolume, geometricError: meta.layers[lop].geometricError, refine: 'ADD', content: { uri: `../v1/${lop}/tileset.json` } },
    });
  }
  const tc = (await t.call('/3d/songkhoai/tat-ca/tileset.json')).json;
  assert.deepEqual(tc.root.boundingVolume.box, ECEF_BOX(1, 5));
  assert.equal(tc.geometricError, 222);
  assert.equal(tc.root.transform, undefined);
});

test('(h)(l)(q) danh mục: chỉ lớp có quyền, không lộ khoá; ?f=html thoát ký tự; meta không có dauVao; trạng thái dựng', async () => {
  const t = await setup();
  // /3d/ công khai: songkhoai có; chua-dung (chưa công bố), ghost (không có thư mục), other (không quyền) không có
  const all = await t.call('/3d/');
  assert.equal(all.status, 200);
  assert.equal(all.headers['cache-control'], 'no-cache');
  assert.deepEqual(all.json, { duAn: [{ duAn: 'songkhoai', rev: 1, ngayDung: '2026-12-01T10:00:00.000Z', url: '/3d/songkhoai/' }] });
  assert404(await t.call('/3d/chua-dung/'));
  assert404(await t.call('/3d/ghost/'));

  const pub = await t.call('/3d/songkhoai/');
  assert.equal(pub.status, 200);
  assert.equal(pub.headers['cache-control'], 'no-cache');
  const meta = JSON.parse(await fs.readFile(path.join(t.tilesRoot, 'songkhoai', 'v1', 'meta.json'), 'utf8'));
  assert.equal(pub.json.duAn, 'songkhoai');
  assert.equal(pub.json.rev, 1);
  assert.equal(pub.json.ngayDung, '2026-12-01T10:00:00.000Z');
  assert.equal(pub.json.dangDung, false);
  assert.equal(pub.json.loi, null);
  assert.deepEqual(pub.json.goc, meta.goc);
  assert.deepEqual(pub.json.vung, meta.vung);
  assert.deepEqual(pub.json.layers.map(l => l.lop), ['duong-nuoc', 'nha', 'tat-ca']);
  const nha = pub.json.layers.find(l => l.lop === 'nha');
  assert.equal(nha.url, '/3d/songkhoai/nha/tileset.json');
  assert.equal(nha.bytes, 64);
  assert.equal(nha.tiles, 2);
  assert.deepEqual(nha.boundingVolume, meta.layers.nha.boundingVolume);
  const tc = pub.json.layers.find(l => l.lop === 'tat-ca');
  assert.equal(tc.bytes, 128);
  assert.deepEqual(tc.boundingVolume.box, ECEF_BOX(1, 5));
  assert.ok(!pub.text.includes('"lo"'), 'không lộ lớp lo');
  assert.ok(!/"khoa"|donVi|hetHan/.test(pub.text), 'không lộ cấu hình khoá');

  // khoá chỉ lo: danh mục chỉ lo, url mang chính khoá của người gọi
  const kl = await t.call(`/3d/k/${K_LO}/songkhoai/`);
  assert.deepEqual(kl.json.layers.map(l => [l.lop, l.url]), [['lo', `/3d/k/${K_LO}/songkhoai/lo/tileset.json`]]);
  const kAll = await t.call(`/3d/k/${K_ALL}/`);
  assert.deepEqual(kAll.json.duAn.map(d => [d.duAn, d.url]), [['songkhoai', `/3d/k/${K_ALL}/songkhoai/`]]);
  assert.deepEqual((await t.call(`/3d/k/${K_ALL}/songkhoai/`)).json.layers.map(l => l.lop), ['duong-nuoc', 'nha', 'lo', 'tat-ca']);

  // meta.json: không có dauVao, chỉ lớp đọc được (tat-ca công khai → lớp nó tham chiếu)
  const m = await t.call('/3d/songkhoai/meta.json');
  assert.equal(m.status, 200);
  assert.equal(m.headers['cache-control'], 'no-cache');
  assert.equal('dauVao' in m.json, false);
  assert.ok(!m.text.includes('du-an/songkhoai/du-an.json'));
  assert.deepEqual(Object.keys(m.json.layers).sort(), ['duong-nuoc', 'nha']);
  assert.deepEqual(m.json.vung, meta.vung);
  assert.deepEqual(Object.keys((await t.call(`/3d/k/${K_LO}/songkhoai/meta.json`)).json.layers), ['lo']);
  const md = await t.call(`/3d/k/${K_LO}/songkhoai/mang-duong.json`);
  assert.equal(md.status, 200);
  assert.equal(md.headers['cache-control'], 'no-cache');
  assert.equal(md.headers['content-type'], 'application/json; charset=utf-8');
  assert.deepEqual(md.json, [{ rev: 1, canh: [[0, 0], [1, 1]] }]);

  // HTML: thoát ký tự (lỗi dựng chứa thẻ)
  await writeJson(path.join(t.tilesRoot, 'songkhoai', 'trang-thai.json'), { dangDung: false, loi: '<script>alert("x")</script> & \'y\'', rev: 1 });
  const html = await t.call('/3d/songkhoai/?f=html');
  assert.equal(html.status, 200);
  assert.equal(html.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(html.headers['cache-control'], 'no-cache');
  assert.ok(!html.text.includes('<script>'));
  assert.ok(html.text.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;'));
  assert.ok(html.text.includes('href="/3d/songkhoai/nha/tileset.json"'));
  assert.ok(!html.text.includes('href="/3d/songkhoai/lo/'));
  assertCors(html);
  const kh = await t.call(`/3d/k/${K_ALL}/songkhoai/?f=html`);
  assert.ok(kh.text.includes(`href="/3d/k/${K_ALL}/songkhoai/lo/tileset.json"`));

  // (q) trạng thái dựng
  const loi = await t.call('/3d/songkhoai/');
  assert.equal(loi.json.loi, '<script>alert("x")</script> & \'y\'');
  await writeJson(path.join(t.tilesRoot, 'songkhoai', 'trang-thai.json'), { dangDung: true, batDau: '2026-12-08T00:00:00Z' });
  const dd = await t.call('/3d/songkhoai/');
  assert.equal(dd.json.dangDung, true);
  assert.equal(dd.json.loi, null);
  await fs.rm(path.join(t.tilesRoot, 'songkhoai', 'trang-thai.json'));
  const none = await t.call('/3d/songkhoai/');
  assert.equal(none.json.dangDung, false);
  assert.equal(none.json.loi, null);

  // không phản hồi nào lộ khoá: công khai không chứa khoá nào; có khoá chỉ chứa chính khoá của người gọi (trong url)
  const pubBodies = [all, pub, m, html, await t.call('/3d/songkhoai/nha/tileset.json'), await t.call('/3d/khong-co/'), await t.call('/3d/songkhoai/', { method: 'POST' })];
  for (const r of pubBodies) for (const k of KEYS) { assert.ok(!r.text.includes(k)); assert.ok(!JSON.stringify(r.headers).includes(k)); }
  for (const [k, r] of [[K_LO, kl], [K_ALL, kAll], [K_ALL, kh]]) {
    for (const other of KEYS.filter(x => x !== k)) assert.ok(!r.text.includes(other));
    assert.ok(!/"khoa"|donVi|hetHan|Sở XD|Ban QL/.test(r.text), 'không lộ cấu hình khoá');
  }
  for (const l of t.logs) for (const k of [...KEYS, K_WRONG]) assert.ok(!l.includes(k), l);
});

test('(k) tệp quyền sửa giữa hai yêu cầu có hiệu lực ngay; bản hỏng giữ cấu hình tốt, không mở thêm gì', async () => {
  const t = await setup();
  const bump = async s => fs.utimes(t.quyenFile, s, s);
  assert404(await t.call('/3d/songkhoai/lo/tileset.json'));
  await writeJson(t.quyenFile, { ...QUYEN, congKhai: { songkhoai: ['lo'] } });
  await bump(2_000_000_000);
  assert.equal((await t.call('/3d/songkhoai/lo/tileset.json')).status, 200);
  assert404(await t.call('/3d/songkhoai/nha/tileset.json'));

  // hỏng: nửa JSON "mở mọi lớp" → vẫn cấu hình trước
  await fs.writeFile(t.quyenFile, `{"congKhai":{"songkhoai":["*"],"other":["*"]},"khoa":{"${K_WRONG}":`);
  await bump(2_000_000_100);
  for (let i = 0; i < 2; i++) {
    assert.equal((await t.call('/3d/songkhoai/lo/tileset.json')).status, 200);
    assert404(await t.call('/3d/songkhoai/nha/tileset.json'));
    assert404(await t.call('/3d/other/nha/tileset.json'));
    assert.equal((await t.call(`/3d/k/${K_ALL}/songkhoai/nha/tileset.json`)).status, 200);
  }
  const bad = t.logs.filter(l => l.includes('3d-quyen.json'));
  assert.equal(bad.length, 1, 'log một lần');
  assert.ok(!bad[0].includes(K_WRONG));

  // thu hồi khoá
  await writeJson(t.quyenFile, { congKhai: {} });
  await bump(2_000_000_200);
  assert404(await t.call(`/3d/k/${K_ALL}/songkhoai/nha/tileset.json`));
  assert.deepEqual((await t.call('/3d/')).json, { duAn: [] });
  // xoá tệp → không gì công khai
  await fs.rm(t.quyenFile);
  assert404(await t.call('/3d/songkhoai/lo/tileset.json'));
});

test('(p) Range một khoảng trên tệp tile: 206, hậu tố, 416, khoảng sai bỏ qua', async () => {
  const t = await setup();
  const full = glbBytes('songkhoai-v1-nha');
  const p = '/3d/songkhoai/v1/nha/t-0.glb';
  const a = await t.call(p, { headers: { range: 'bytes=0-9' } });
  assert.equal(a.status, 206);
  assert.equal(a.headers['content-range'], 'bytes 0-9/64');
  assert.equal(a.headers['content-length'], '10');
  assert.equal(a.headers['cache-control'], IMMUTABLE);
  assert.deepEqual(a.body, full.subarray(0, 10));
  assertCors(a);
  const b = await t.call(p, { headers: { range: 'bytes=-5' } });
  assert.equal(b.status, 206);
  assert.deepEqual(b.body, full.subarray(59));
  assert.equal(b.headers['content-range'], 'bytes 59-63/64');
  const c = await t.call(p, { headers: { range: 'bytes=60-' } });
  assert.deepEqual(c.body, full.subarray(60));
  const d = await t.call(p, { headers: { range: 'bytes=50-1000' } });
  assert.equal(d.headers['content-range'], 'bytes 50-63/64');
  const e = await t.call(p, { headers: { range: 'bytes=64-' } });
  assert.equal(e.status, 416);
  assert.equal(e.headers['content-range'], 'bytes */64');
  assert.equal(e.body.length, 0);
  for (const r of ['bytes=5-2', 'bytes=0-1,4-5', 'items=0-1', 'bytes=-']) {
    const f = await t.call(p, { headers: { range: r } });
    assert.equal(f.status, 200, r);
    assert.deepEqual(f.body, full, r);
  }
  const h = await t.call(p, { method: 'HEAD', headers: { range: 'bytes=0-9' } });
  assert.equal(h.status, 206);
  assert.equal(h.headers['content-length'], '10');
  assert.equal(h.body.length, 0);
  // Range không áp cho tệp không bất biến
  const m = await t.call('/3d/songkhoai/mang-duong.json', { headers: { range: 'bytes=0-1' } });
  assert.equal(m.status, 200);
});

test('logPath che khoá trong đường dẫn khi in log', () => {
  assert.equal(logPath(`/3d/k/${K_ALL}/songkhoai/v1/nha/t-0.glb?x=1`), '/3d/k/kAll…/songkhoai/v1/nha/t-0.glb');
  assert.equal(logPath(`/3d/k/${encodeURIComponent('ab/cd' + K_ALL)}/x`), '/3d/k/ab/c…/x');
  assert.equal(logPath('/api/du-an?x=1'), '/api/du-an');
});

test('đầu-cuối: dựng thật, khoá chỉ tat-ca, đi tat-ca → lớp → mọi ô qua HTTP; transform áp đúng một lần', async () => {
  const t = await setup({ quyen: null });
  const dir = path.join(t.dataRoot, 'du-an', 'mau');
  await fs.cp(FIX, dir, { recursive: true });
  const duAn = JSON.parse(await fs.readFile(path.join(dir, 'du-an.json'), 'utf8'));
  await fs.mkdir(path.join(t.dataRoot, 'mo-hinh'), { recursive: true });
  await fs.copyFile(TINY, path.join(t.dataRoot, 'mo-hinh', 'tiny.glb'));
  await writeJson(path.join(t.dataRoot, 'mo-hinh', 'thu-vien.json'), { rev: 1, mh: [{ id: 'mh-1', ten: 'Nhà mẫu', loai: 'cong-trinh', file: 'tiny.glb', heSo: 1 }] });
  await writeJson(path.join(dir, 'cong-trinh.json'), { rev: 1, ct: [{ id: 'ct-1', moHinh: 'mh-1', lon: duAn.goc.lon, lat: duAn.goc.lat, z: 0, xoay: 30, tiLe: 1, trangThai: 'da-dat' }] });
  const b = await buildProject({ dataRoot: t.dataRoot, duAn: 'mau', validate: async () => ({ errors: [], warnings: [] }) });
  assert.equal(b.loi, undefined, b.loi);
  const KEY = 'e2e-'.padEnd(64, 'f');
  await writeJson(t.quyenFile, { khoa: { [KEY]: { donVi: 'thử', lop: { mau: ['tat-ca'] }, hetHan: null } } });

  assert404(await t.call('/3d/mau/tat-ca/tileset.json'));
  const meta = JSON.parse(await fs.readFile(path.join(b.dir, 'meta.json'), 'utf8'));
  const start = `/3d/k/${KEY}/mau/tat-ca/tileset.json`;
  const seen = { json: 0, glb: 0 };
  const visited = new Set();
  // m: số transform trên đường từ tileset nhỏ tới đây
  const walk = async (url, nT) => {
    assert.ok(!visited.has(url), url);
    visited.add(url);
    const r = await t.call(url);
    assert.equal(r.status, 200, url);
    assert.ok(url.startsWith(`/3d/k/${KEY}/mau/`), url);
    seen.json++;
    const tiles = [];
    const collect = (tile, n) => { const k = n + (tile.transform ? 1 : 0); tiles.push([tile, k]); for (const c of tile.children ?? []) collect(c, k); };
    collect(r.json.root, nT);
    for (const [tile, k] of tiles) {
      const uri = tile.content?.uri;
      if (!uri) continue;
      const next = new URL(uri, `http://h${url}`).pathname;
      if (next.endsWith('.json')) { await walk(next, k); continue; }
      assert.equal(k, 1, `${next}: transform áp ${k} lần`);
      const g = await t.call(next);
      assert.equal(g.status, 200, next);
      assert.equal(g.headers['content-type'], 'model/gltf-binary');
      assert.equal(g.headers['cache-control'], IMMUTABLE);
      assert.equal(g.body.readUInt32LE(0), 0x46546c67);
      seen.glb++;
    }
  };
  await walk(start, 0);
  const tcFiles = meta.tatCa.reduce((s, l) => s + meta.layers[l].files, 0);
  assert.equal(seen.glb, tcFiles, 'mọi GLB của các lớp trong tat-ca');
  assert.equal(seen.json, 2 + meta.tatCa.length);

  // tileset nhỏ của từng lớp: hộp = hộp gốc lớp qua transform của lớp (ECEF), không transform riêng
  const KEY2 = 'e2e2'.padEnd(64, 'f');
  await writeJson(t.quyenFile, { khoa: { [KEY2]: { donVi: 'thử', lop: { mau: ['*'] }, hetHan: null } } });
  await fs.utimes(t.quyenFile, 2_000_000_000, 2_000_000_000);
  for (const lop of Object.keys(meta.layers)) {
    const stub = (await t.call(`/3d/k/${KEY2}/mau/${lop}/tileset.json`)).json;
    const layer = JSON.parse(await fs.readFile(path.join(b.dir, lop, 'tileset.json'), 'utf8'));
    assert.equal(stub.root.transform, undefined);
    assert.ok(Array.isArray(layer.root.transform));
    assert.deepEqual(stub.root.boundingVolume.box, transformBox(layer.root.boundingVolume.box, layer.root.transform));
    const r = Math.hypot(...stub.root.boundingVolume.box.slice(0, 3));
    assert.ok(r > 6.3e6 && r < 6.4e6, `${lop}: tâm hộp ở ECEF (|c| = ${r})`);
    assert.equal(stub.geometricError, layer.geometricError);
  }
  for (const l of t.logs) { assert.ok(!l.includes(KEY)); assert.ok(!l.includes(KEY2)); }
});
