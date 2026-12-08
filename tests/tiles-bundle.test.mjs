// Task 13: bộ dựng tile đóng gói (build.mjs → dist/tiles-worker.mjs + dist/tiles-kiem.mjs) chạy được trong bố cục triển khai
// KHÔNG có src/ (dist/ + server/ + package.json + node_modules), dựng và công bố dự án mẫu qua validator thật; thiếu validator →
// không công bố (đóng khi lỗi). node_modules ở đây là junction/symlink tới node_modules của repo; khi deploy là `npm ci --omit=dev`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BUILD = path.join(ROOT, 'build.mjs');
const FIX = path.join(ROOT, 'tests', 'fixtures', 'saban', 'du-an', 'mau');
const TINY = path.join(ROOT, 'tests', 'fixtures', 'saban', 'glb', 'tiny.glb');
const NM = path.join(ROOT, 'node_modules');
const LINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir';

let base, out;
const links = []; // junction/symlink do test tạo: gỡ bằng unlink TRƯỚC khi xoá cây (không bao giờ đi theo vào node_modules của repo)

before(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'tiles-bundle-'));
  out = path.join(base, 'build');
  execFileSync(process.execPath, [BUILD, '--out', out], { cwd: base, stdio: 'pipe' });
});
after(async () => {
  for (const l of links) await fs.unlink(l).catch(() => {});
  if (base) await fs.rm(base, { recursive: true, force: true, maxRetries: 5 });
  assert.ok(existsSync(path.join(NM, 'three', 'package.json')), 'node_modules của repo còn nguyên');
});

const link = async (target, at) => { await fs.symlink(target, at, LINK_TYPE); links.push(at); };
const readJson = async p => JSON.parse(await fs.readFile(p, 'utf8'));

/** Bố cục triển khai: dist/ (bản build), server/, package.json, node_modules (`nm`: 'het' = cả node_modules; 'thieu-validator'). */
async function layout(name, nm = 'het') {
  const dir = path.join(base, name);
  await fs.mkdir(dir);
  await fs.cp(out, path.join(dir, 'dist'), { recursive: true });
  await fs.cp(path.join(ROOT, 'server'), path.join(dir, 'server'), { recursive: true });
  await fs.copyFile(path.join(ROOT, 'package.json'), path.join(dir, 'package.json'));
  if (nm === 'het') {
    await link(NM, path.join(dir, 'node_modules'));
  } else {
    await fs.mkdir(path.join(dir, 'node_modules'));
    for (const n of await fs.readdir(NM)) {
      if (n === '3d-tiles-validator') continue;
      await link(path.join(NM, n), path.join(dir, 'node_modules', n));
    }
  }
  return dir;
}

/** Thư mục dữ liệu từ fixture `mau` (lô + một chỗ đặt GLB ở gốc) + mo-hinh/thu-vien.json. */
async function dataRoot(name) {
  const root = path.join(base, name);
  await fs.cp(FIX, path.join(root, 'du-an', 'mau'), { recursive: true });
  const duAn = await readJson(path.join(root, 'du-an', 'mau', 'du-an.json'));
  await fs.mkdir(path.join(root, 'mo-hinh'));
  await fs.copyFile(TINY, path.join(root, 'mo-hinh', 'tiny.glb'));
  await fs.writeFile(path.join(root, 'mo-hinh', 'thu-vien.json'), JSON.stringify({ rev: 1, mh: [{ id: 'mh-1', ten: 'Nhà mẫu', loai: 'cong-trinh', file: 'tiny.glb', heSo: 1 }] }));
  await fs.writeFile(path.join(root, 'du-an', 'mau', 'cong-trinh.json'), JSON.stringify({ rev: 1, ct: [
    { id: 'ct-1', moHinh: 'mh-1', lon: duAn.goc.lon, lat: duAn.goc.lat, z: 0, xoay: 30, tiLe: 1, trangThai: 'da-dat' },
  ] }));
  return root;
}

const runWorker = (dir, data) => spawnSync(process.execPath, [path.join(dir, 'dist', 'tiles-worker.mjs'), '--du-an', 'mau', '--data', data],
  { cwd: dir, encoding: 'utf8', env: { ...process.env, SABAN_DATA: '' }, timeout: 120_000 });

test('build --out ghi tiles-worker.mjs + tiles-kiem.mjs; bó không chứa mã của gói ngoài, không còn import src/', async () => {
  for (const f of ['tiles-worker.mjs', 'tiles-kiem.mjs', 'saban.html', 'xem.html']) assert.ok(existsSync(path.join(out, f)), f);
  const js = await fs.readFile(path.join(out, 'tiles-worker.mjs'), 'utf8');
  assert.doesNotMatch(js, /from ["'][./]*src\//, 'không import src/ lúc chạy');
  assert.match(js, /from "three"/, 'three để ngoài bó');
  assert.match(js, /from "@gltf-transform\/core"/, '@gltf-transform/core để ngoài bó');
  assert.ok(js.length < 1_000_000, `bó ${js.length} B (three không bị bó vào)`);
});

test('bố cục không có src/: worker đóng gói dựng + validator thật → công bố v1; máy chủ chọn bản đóng gói', async () => {
  const dir = await layout('app');
  assert.equal(existsSync(path.join(dir, 'src')), false);
  const data = await dataRoot('data');
  const r = runWorker(dir, data);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout.trim(), /^mau: v1 — .*cảnh báo \d+$/);
  const tiles = path.join(data, 'tiles', 'mau');
  assert.equal((await readJson(path.join(tiles, 'hien-hanh.json'))).rev, 1);
  const meta = await readJson(path.join(tiles, 'v1', 'meta.json'));
  for (const lop of ['duong-nuoc', 'nha', 'lo', 'cong-trinh']) assert.ok(meta.layers[lop], lop);
  for (const lop of [...Object.keys(meta.layers), 'tat-ca']) assert.ok(existsSync(path.join(tiles, 'v1', lop, 'tileset.json')), lop);
  assert.ok(meta.tatCa.includes('cong-trinh'));
  // validator đã chạy (qua dist/tiles-kiem.mjs), 0 lỗi: thành công nghĩa là không lỗi; nhật ký ghi ok
  const log = (await fs.readFile(path.join(tiles, 'nhat-ky-dung.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(log.map(l => l.ok ?? false), [true]);
  assert.equal((await readJson(path.join(tiles, 'trang-thai.json'))).loi, null);

  // máy chủ của bố cục triển khai (server/ không có src/) nạp được và chọn dist/tiles-worker.mjs
  const probe = spawnSync(process.execPath, ['--input-type=module', '-e', `
    const { resolveWorkerEntry } = await import('./server/tiles/auto.mjs');
    await import('./server/index.mjs');
    console.log(JSON.stringify({ dist: resolveWorkerEntry('dist'), none: resolveWorkerEntry('khong-co') }));`],
  { cwd: dir, encoding: 'utf8' });
  assert.equal(probe.status, 0, probe.stderr);
  const p = JSON.parse(probe.stdout.trim());
  assert.equal(p.dist, path.join(dir, 'dist', 'tiles-worker.mjs'));
  assert.equal(p.none, path.join(dir, 'server', 'tiles', 'worker.mjs'));
});

test('bố cục dev: resolveWorkerEntry không có bản đóng gói → server/tiles/worker.mjs của repo', async () => {
  const { resolveWorkerEntry } = await import('../server/tiles/auto.mjs');
  const empty = path.join(base, 'dist-rong');
  await fs.mkdir(empty);
  assert.equal(resolveWorkerEntry(empty), path.join(ROOT, 'server', 'tiles', 'worker.mjs'));
  assert.equal(resolveWorkerEntry(out), path.join(out, 'tiles-worker.mjs'));
});

test('thiếu gói 3d-tiles-validator → không công bố, lỗi rõ ở nhat-ky-dung.jsonl và trang-thai.json', async () => {
  const dir = await layout('app-thieu', 'thieu-validator');
  const data = await dataRoot('data-thieu');
  const r = runWorker(dir, data);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^lỗi: kiểm tile: validator hỏng \(.*3d-tiles-validator/m);
  const tiles = path.join(data, 'tiles', 'mau');
  assert.equal(existsSync(path.join(tiles, 'hien-hanh.json')), false, 'không có con trỏ');
  assert.deepEqual((await fs.readdir(tiles)).filter(n => /^v\d|^\.tmp-/.test(n)), [], 'không có thư mục phiên bản');
  const log = (await fs.readFile(path.join(tiles, 'nhat-ky-dung.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l));
  assert.equal(log.length, 1);
  assert.match(log[0].loi, /^kiểm tile: validator hỏng \(.*3d-tiles-validator/);
  const st = await readJson(path.join(tiles, 'trang-thai.json'));
  assert.equal(st.dangDung, false);
  assert.equal(st.rev, null);
  assert.equal(st.chuaCoBan, true);
  assert.match(st.loi, /^kiểm tile: validator hỏng/);
});
