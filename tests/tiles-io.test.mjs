// io.mjs: danh sách tệp đầu vào dùng chung (publish ↔ lịch dựng), dauVao hiện hành, trang-thai.json, sanitizeLoi.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inputRels, inputMtimes, lastDauVao, writeTrangThai, sanitizeLoi, MAX_LOI } from '../server/tiles/io.mjs';
import * as publish from '../server/tiles/publish.mjs';

const TMP = [];
after(() => Promise.all(TMP.map(d => fs.rm(d, { recursive: true, force: true }))));
const tmp = async () => { const d = await fs.mkdtemp(path.join(os.tmpdir(), 'tiles-io-')); TMP.push(d); return d; };
const readJson = async p => JSON.parse(await fs.readFile(p, 'utf8'));

test('inputRels: 5 tệp của dự án + thư viện mô hình; publish.mjs dùng đúng hàm này', () => {
  assert.deepEqual(inputRels('mau'), [
    'du-an/mau/du-an.json', 'du-an/mau/nen.json', 'du-an/mau/lo.json', 'du-an/mau/cong-trinh.json', 'du-an/mau/khao-sat.json', 'mo-hinh/thu-vien.json',
  ]);
  const io = { inputMtimes };
  assert.equal(publish.inputMtimes, io.inputMtimes, 'publish.mjs tái xuất cùng hàm, không chép danh sách');
});

test('inputMtimes: chỉ tệp có thật, giá trị = stat.mtimeMs; lastDauVao: theo con trỏ, thiếu/hỏng → {}', async () => {
  const root = await tmp();
  await fs.mkdir(path.join(root, 'du-an', 'mau'), { recursive: true });
  await fs.writeFile(path.join(root, 'du-an', 'mau', 'lo.json'), '{}');
  await fs.mkdir(path.join(root, 'mo-hinh'));
  await fs.writeFile(path.join(root, 'mo-hinh', 'thu-vien.json'), '{}');
  const m = await inputMtimes(root, 'mau');
  assert.deepEqual(Object.keys(m), ['du-an/mau/lo.json', 'mo-hinh/thu-vien.json']);
  assert.equal(m['du-an/mau/lo.json'], (await fs.stat(path.join(root, 'du-an', 'mau', 'lo.json'))).mtimeMs);

  assert.deepEqual(await lastDauVao(root, 'mau'), {}, 'chưa có con trỏ');
  const t = path.join(root, 'tiles', 'mau');
  await fs.mkdir(path.join(t, 'v2'), { recursive: true });
  await fs.writeFile(path.join(t, 'hien-hanh.json'), JSON.stringify({ rev: 2 }));
  assert.deepEqual(await lastDauVao(root, 'mau'), {}, 'con trỏ có, meta.json chưa có');
  await fs.writeFile(path.join(t, 'v2', 'meta.json'), '{hỏng');
  assert.deepEqual(await lastDauVao(root, 'mau'), {}, 'meta.json hỏng');
  await fs.writeFile(path.join(t, 'v2', 'meta.json'), JSON.stringify({ dauVao: { ...m, rac: 'x' } }));
  assert.deepEqual(await lastDauVao(root, 'mau'), m, 'chỉ giữ giá trị số');
  await fs.writeFile(path.join(t, 'hien-hanh.json'), JSON.stringify({ rev: 'v2' }));
  assert.deepEqual(await lastDauVao(root, 'mau'), {}, 'rev sai kiểu');
});

test('writeTrangThai: chưa có hien-hanh.json → chuaCoBan: true; có rồi → không thêm', async () => {
  const root = await tmp();
  const f = path.join(root, 'tiles', 'mau', 'trang-thai.json');
  await writeTrangThai(root, 'mau', { dangDung: true, batDau: 'x' });
  assert.deepEqual(await readJson(f), { dangDung: true, batDau: 'x', chuaCoBan: true });
  await fs.writeFile(path.join(root, 'tiles', 'mau', 'hien-hanh.json'), JSON.stringify({ rev: 1 }));
  await writeTrangThai(root, 'mau', { dangDung: false, loi: null });
  assert.deepEqual(await readJson(f), { dangDung: false, loi: null });
  assert.deepEqual((await fs.readdir(path.join(root, 'tiles', 'mau'))).sort(), ['hien-hanh.json', 'trang-thai.json'], 'không còn tệp tạm');
});

test('sanitizeLoi: dataRoot, cwd, đường dẫn tuyệt đối Windows/UNC/POSIX → <…>; giữ đường dẫn tương đối và URL', () => {
  const dataRoot = path.resolve('E:/srv/saban/data');
  assert.equal(sanitizeLoi(`ENOENT: no such file, open '${path.join(dataRoot, 'du-an', 'mau', 'lo.json')}'`, [dataRoot]),
    `ENOENT: no such file, open '<…>${path.sep}du-an${path.sep}mau${path.sep}lo.json'`);
  // dạng gạch chéo xuôi và chữ hoa/thường khác của cùng gốc
  assert.equal(sanitizeLoi(`hỏng ${dataRoot.replace(/\\/g, '/').toLowerCase()}/x.json`, [dataRoot]), 'hỏng <…>/x.json');
  // cwd
  assert.equal(sanitizeLoi(`tại ${path.join(process.cwd(), 'server', 'a.mjs')}:3`, [process.cwd()]), `tại <…>${path.sep}server${path.sep}a.mjs:3`);
  // đường dẫn tuyệt đối khác (không thuộc roots)
  assert.equal(sanitizeLoi('mở C:\\Users\\ai\\bi-mat\\x.glb thất bại'), 'mở <…> thất bại');
  assert.equal(sanitizeLoi('mở D:/kho/x.glb, rồi'), 'mở <…>, rồi');
  assert.equal(sanitizeLoi('mở \\\\may-chu\\chia-se\\x thất bại'), 'mở <…> thất bại');
  assert.equal(sanitizeLoi("open '/home/ebill/saban/data/du-an/x/lo.json'"), "open '<…>'");
  assert.equal(sanitizeLoi('thư mục /var/tmp/x (EACCES)'), 'thư mục <…> (EACCES)');
  // không đụng: tương đối, phân số, URL, câu tiếng Việt có gạch chéo
  for (const s of ['du-an/mau/lo.json sai', 'kiểm tile: 1 lỗi — x/tileset.json: lỗi', 'tỉ lệ 3/4', 'xem https://a.b/c', 'Đông/Tây', 'đang dựng']) {
    assert.equal(sanitizeLoi(s), s, s);
  }
});

test('sanitizeLoi: URL file: (POSIX, ổ đĩa, có khoảng trắng, máy chủ chia sẻ) và đường dẫn có khoảng trắng → không lộ mảnh nào', () => {
  const cases = [
    ['file:///usr/lib/node_modules/x/index.js', '<…>', ['usr', 'node_modules', 'index.js']],
    ['tải file:///E:/a/b.js hỏng', 'tải <…> hỏng', ['a/b', 'b.js', 'E:']],
    ['tải file:///C:/Users/x y/z.js hỏng', 'tải <…> hỏng', ['Users', 'z.js']],
    ['FILE://may-chu/chia-se/x.mjs', '<…>', ['may-chu', 'chia-se', 'x.mjs']],
    ['    at Object.<anonymous> (file:///srv/app/server/tiles/kiem.mjs:12:5)', '    at Object.<anonymous> (<…>)', ['srv', 'kiem.mjs', 'tiles']],
    ["ENOENT: no such file or directory, open 'C:\\Program Files\\x\\y.json'", "ENOENT: no such file or directory, open '<…>'", ['Program', 'Files', 'y.json']],
    ['EACCES: permission denied, open "/home/a b/data/x.json"', 'EACCES: permission denied, open "<…>"', ['home', 'data', 'x.json']],
    ["không đọc 'file:///opt/my app/x.glb' được", "không đọc '<…>' được", ['opt', 'my app', 'x.glb']],
    ['lỗi tại C:\\Program Files\\nodejs\\x.js khi nạp', 'lỗi tại <…> khi nạp', ['Program', 'Files', 'nodejs', 'x.js']],
    ['lỗi tại /srv/my app/server/x.mjs khi nạp', 'lỗi tại <…> khi nạp', ['srv', 'server', 'x.mjs']],
  ];
  for (const [msg, want, frags] of cases) {
    const got = sanitizeLoi(msg);
    assert.equal(got, want, msg);
    for (const f of frags) assert.ok(!got.includes(f), `${msg} → ${got} còn "${f}"`);
  }
  // câu có '/' hợp lệ không bị đụng
  for (const s of ['và/hoặc', 'tỉ lệ 50/50', 'nhà/công trình', 'kiểm tile: 2 lỗi — nha/tileset.json: sai', "open 'du-an/mau/lo.json'"]) {
    assert.equal(sanitizeLoi(s), s, s);
  }
  // cắt độ dài áp SAU khi thay: đường dẫn dài 1000 ký tự thành '<…>'
  assert.equal(sanitizeLoi(`x file:///${'a/'.repeat(500)}y.js z`), 'x <…> z');
  assert.equal(sanitizeLoi(`file:///${'a'.repeat(50)} ${'b'.repeat(400)}`).length, MAX_LOI);
});

test('sanitizeLoi: cắt còn MAX_LOI ký tự; null/undefined → null; kiểu khác → chuỗi', () => {
  const long = 'x'.repeat(1000);
  const r = sanitizeLoi(long);
  assert.equal(r.length, MAX_LOI);
  assert.equal(MAX_LOI, 300);
  assert.ok(r.endsWith('…'));
  assert.equal(sanitizeLoi('ngắn'), 'ngắn');
  assert.equal(sanitizeLoi(null), null);
  assert.equal(sanitizeLoi(undefined), null);
  assert.equal(sanitizeLoi(42), '42');
  assert.equal(sanitizeLoi(new Error('hỏng /etc/x')), 'Error: hỏng <…>');
  assert.equal(sanitizeLoi('a', [null, 3, '', '/']), 'a', 'gốc không hợp lệ bị bỏ');
});
