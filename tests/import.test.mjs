import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  polygonAreaM2, toLots, assignRoadWidths, buildProject,
  buildQueries, loadFromPg, loadFromShp, redact, redactError,
} from '../scripts/saban/lib.mjs';
import { chay } from '../scripts/saban/import.mjs';
import { createStore, ID_RE as STORE_ID_RE } from '../server/store.mjs';
import { ID_RE as LIB_ID_RE } from '../scripts/saban/lib.mjs';
import { makeEllipsoidProjection } from '../src/saban/proj.js';

const tmpDirs = [];
function mkTmp(p) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), p));
  tmpDirs.push(d);
  return d;
}
after(() => { for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true }); });

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CLI = path.join(ROOT, 'scripts/saban/import.mjs');
const SHP_REAL = path.join(ROOT, 'tools/out/shp-quyhoach');

// ---- dựng tay: hình chữ nhật w×h mét, góc dưới-trái cách (LON, LAT) (x0, y0) mét ----
const LAT = 20.975, LON = 106.81;
const PJ = makeEllipsoidProjection(LAT, LON);
const DLAT = 1 / PJ.ky; // 1 m theo vĩ độ (ellipsoid WGS84)
const DLON = 1 / PJ.kx;
function sq(x0, y0, w, h) {
  const p = (x, y) => [LON + x * DLON, LAT + y * DLAT];
  return [p(x0, y0), p(x0 + w, y0), p(x0 + w, y0 + h), p(x0, y0 + h), p(x0, y0)];
}
const poly = (...rings) => ({ type: 'Polygon', coordinates: rings });
const feat = (geometry, properties = {}) => ({ type: 'Feature', properties, geometry });
const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= Math.abs(b) * tol, `${a} khác ${b}`);
const hline = (y, x0 = 0, x1 = 400) => ({
  type: 'LineString',
  coordinates: [[LON + x0 * DLON, LAT + y * DLAT], [LON + x1 * DLON, LAT + y * DLAT]],
});

const COT = { gid: 'gid', ma: 'kyhieu', loaiDat: 'chucnang', phanLop: 'phanlop', matDo: 'matdoxd', tangCao: 'tangcao', hsSdd: 'hesosdd' };
const LOP = { cot: COT, tienTo: { DAT_Cayxanhchuyendung_HT: 'CXCD' }, nguonBang: 'bang_lo' };

test('area: hình vuông 100×100 m ≈ 10 000 m²', () => {
  near(polygonAreaM2(poly(sq(0, 0, 100, 100))), 10000);
});

test('area: multipolygon có lỗ = tổng hai phần trừ lỗ', () => {
  const g = {
    type: 'MultiPolygon',
    coordinates: [[sq(0, 0, 100, 100), sq(20, 20, 10, 10)], [sq(300, 0, 50, 40)]],
  };
  near(polygonAreaM2(g), 10000 - 100 + 2000);
});

test('toLots: cùng kyhieu → id khác, cùng ma; cột dientich bị bỏ qua; matdoxd số', () => {
  const g = poly(sq(0, 0, 100, 100));
  const lots = toLots([
    feat(g, { gid: 1, kyhieu: ' CN-01 ', chucnang: 'SX', phanlop: 'DAT_SX_Congnghiep_HT', matdoxd: '70', tangcao: '5', hesosdd: 3, dientich: 999999 }),
    feat(g, { gid: 2, kyhieu: 'CN-01' }),
  ], LOP);
  assert.equal(lots.length, 2);
  assert.notEqual(lots[0].id, lots[1].id);
  assert.equal(lots[0].id, 'lo-1');
  assert.equal(lots[0].ma, 'CN-01');
  assert.equal(lots[1].ma, 'CN-01');
  assert.equal(lots[0].chiTieu.matDo, 70);
  assert.equal(lots[0].chiTieu.tangCao, '5');
  assert.equal(lots[0].chiTieu.hsSdd, 3);
  assert.equal(lots[0].chiTieu.loaiDat, 'SX');
  assert.equal(lots[0].chiTieu.phanLop, 'DAT_SX_Congnghiep_HT');
  near(lots[0].chiTieu.dienTichM2, 10000);
  assert.equal(lots[1].chiTieu.matDo, null);
  assert.equal(lots[1].chiTieu.tangCao, null);
  assert.equal(lots[1].chiTieu.hsSdd, null);
  assert.equal(lots[0].nguon, 'nhap');
  assert.deepEqual(lots[0].tu, []);
  assert.equal(lots[0].nguonBang, 'bang_lo');
  assert.equal(lots[0].nguonGid, 1);
  assert.equal(lots[0].nguonHang, 1);
});

test('toLots: không mã → CXCD-001.. theo gid tăng dần, gọi lại cùng kết quả', () => {
  const g = poly(sq(0, 0, 10, 10));
  const fs3 = [9, 3, 5].map(gid => feat(g, { gid, kyhieu: '', phanlop: 'DAT_Cayxanhchuyendung_HT' }));
  const a = toLots(fs3, LOP);
  const ma = id => a.find(l => l.id === id).ma;
  assert.equal(ma('lo-3'), 'CXCD-001');
  assert.equal(ma('lo-5'), 'CXCD-002');
  assert.equal(ma('lo-9'), 'CXCD-003');
  assert.deepEqual(toLots(fs3, LOP), a);
  const rev = toLots([...fs3].reverse(), LOP);
  for (const l of a) assert.equal(rev.find(r => r.id === l.id).ma, l.ma);
});

test('toLots: gid trùng → id duy nhất, hậu tố xác định, có cảnh báo', () => {
  const g = poly(sq(0, 0, 10, 10));
  const fs2 = [feat(g, { gid: 5, kyhieu: 'A' }), feat(g, { gid: 5, kyhieu: 'B' })];
  const warns = [];
  const lots = toLots(fs2, { ...LOP, warn: m => warns.push(m) });
  assert.deepEqual(lots.map(l => l.id), ['lo-5', 'lo-5-2']);
  assert.equal(warns.length, 1);
  assert.deepEqual(toLots(fs2, LOP).map(l => l.id), ['lo-5', 'lo-5-2']);
});

test("toLots: gid chuỗi '007' và số 7 → id khác nhau; id chỉ gồm [A-Za-z0-9_-]", () => {
  const g = poly(sq(0, 0, 10, 10));
  const mk = () => [feat(g, { gid: '007', kyhieu: 'A' }), feat(g, { gid: 7, kyhieu: 'B' }), feat(g, { gid: 'a b/c', kyhieu: 'C' })];
  const ids = toLots(mk(), LOP).map(l => l.id);
  assert.equal(new Set(ids).size, 3);
  for (const id of ids) assert.match(id, /^lo-[A-Za-z0-9_-]+$/);
  assert.deepEqual(toLots(mk(), LOP).map(l => l.id), ids);
});

test('toLots: tiền tố mặc định LO, đánh số riêng từng tiền tố', () => {
  const g = poly(sq(0, 0, 10, 10));
  const lots = toLots([
    feat(g, { gid: 1, phanlop: 'X_la' }), feat(g, { gid: 2, phanlop: 'DAT_Cayxanhchuyendung_HT' }),
    feat(g, { gid: 3, phanlop: 'X_la' }),
  ], LOP);
  assert.deepEqual(lots.map(l => l.ma), ['LO-001', 'CXCD-001', 'LO-002']);
});

test('toLots: tra cột không phân biệt hoa/thường; thiếu gid → số thứ tự 1-based', () => {
  const g = poly(sq(0, 0, 10, 10));
  const cot = { ...COT, ma: 'ma_lo', matDo: 'mat_do' };
  const lots = toLots([
    feat(g, { MA_LO: 'HT-01', PHANLOP: 'A', MAT_DO: '' }),
    feat(g, { MA_LO: '', PHANLOP: 'A' }),
  ], { ...LOP, cot });
  assert.deepEqual(lots.map(l => l.id), ['lo-1', 'lo-2']);
  assert.equal(lots[0].ma, 'HT-01');
  assert.equal(lots[0].chiTieu.matDo, null);
  assert.equal(lots[1].ma, 'LO-001');
  // không có cột gid (shapefile): id theo số hàng, nguonGid null, nguonHang là số hàng
  assert.equal(lots[0].nguonGid, null);
  assert.deepEqual(lots.map(l => l.nguonHang), [1, 2]);
});

test('toLots: GeometryCollection giữ phần đa giác; không có đa giác → bỏ + cảnh báo', () => {
  const warns = [];
  const gc = { type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [LON, LAT] }, poly(sq(0, 0, 10, 10))] };
  const none = { type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [LON, LAT] }] };
  const lots = toLots(
    [feat(gc, { gid: 1, kyhieu: 'A' }), feat(none, { gid: 2, kyhieu: 'B' }), feat(null, { gid: 3, kyhieu: 'C' })],
    { ...LOP, warn: m => warns.push(m) },
  );
  assert.equal(lots.length, 1);
  assert.equal(lots[0].geom.type, 'Polygon');
  assert.equal(warns.length, 2);
});

test('assignRoadWidths: nhãn gán tim đường gần nhất trong 80 m, lấy lớn nhất', () => {
  const A = feat(hline(0), { ten: 'A' });
  const B = feat(hline(220), { ten: 'B' });
  const lab = (y, txt) => feat(hline(y, 190, 210), { phanloai: 'thongso', tendoituon: 'Thông số chiều rộng', ghichu: txt });
  const out = assignRoadWidths([A, B], [
    lab(20, '45 m'), // cách A 20 m, cách B 200 m
    lab(-10, '9 m'), lab(5, '12 m'),
    feat(hline(1), { phanloai: 'khac', ghichu: '99 m' }), // không phải thongso
    lab(1000, '77 m'), // xa mọi đường
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].properties.logioi, 45);
  assert.equal(out[0].properties.ten, 'A');
  assert.equal('logioi' in out[1].properties, false);
});

test('assignRoadWidths: 9 m và 12 m cùng gán A → 12; đọc tendoituon khi ghichu trống; "10,5 m"', () => {
  const A = () => feat(hline(0, 0, 300));
  const out = assignRoadWidths([A()], [
    feat(hline(10, 0, 300), { phanloai: 'thongso', ghichu: '9 m' }),
    feat(hline(-10, 0, 300), { phanloai: 'thongso', ghichu: '', tendoituon: '12 m' }),
  ]);
  assert.equal(out[0].properties.logioi, 12);
  const o2 = assignRoadWidths([A()], [feat(hline(10, 0, 300), { PHANLOAI: 'thongso', GHICHU: '10,5 m' })]);
  assert.equal(o2[0].properties.logioi, 10.5);
});

// ---- buildProject ----
function layersMau() {
  return {
    lo: [
      feat(poly(sq(0, 0, 100, 100)), { gid: 1, kyhieu: 'CN-01', phanlop: 'DAT_SX_Congnghiep_HT', chucnang: 'SX' }),
      feat(poly(sq(200, 0, 100, 100)), { gid: 2, kyhieu: '', phanlop: 'DAT_Cayxanhchuyendung_HT' }),
    ],
    ranh: [feat(poly(sq(-50, -50, 400, 300)))],
    timDuong: [feat(hline(150, 0, 300), { ten: 'D1' })],
    matCat: [feat(hline(160, 140, 160), { phanloai: 'thongso', ghichu: '30 m' })],
    nuoc: [feat(poly(sq(100, 100, 50, 50)), { ten: 'Hồ' })],
    longDuong: [],
  };
}
const CFG = {
  ten: 'Thử', bang: { lo: 'bang_lo', ranh: 'bang_ranh' }, cot: COT, tienTo: LOP.tienTo,
  mauLoaiDat: { A: '#112233' }, loXayDung: ['DAT_SX_Congnghiep_HT'],
};

test('buildProject: 4 file đúng hình dạng fixture mẫu', () => {
  const stats = {};
  const out = buildProject({ id: 'thu', ten: 'Thử', layers: layersMau(), cfg: CFG, now: '2026-12-01', loai: 'shp', stats });
  assert.deepEqual(Object.keys(out).sort(), ['du-an.json', 'lo-goc.json', 'lo.json', 'nen.json']);
  const da = out['du-an.json'];
  assert.equal(da.id, 'thu');
  assert.equal(da.ten, 'Thử');
  assert.equal(da.crs, null);
  assert.deepEqual(da.mauLoaiDat, CFG.mauLoaiDat);
  assert.deepEqual(da.loXayDung, CFG.loXayDung);
  assert.deepEqual(da.nguon, { loai: 'shp', tep: {}, ngayNhap: '2026-12-01' });
  assert.equal(out['lo.json'].lo[0].nguonBang, null); // không có tên file → null, KHÔNG lấy tên bảng PG
  near(da.goc.lon, LON + 100 * DLON, 0.00001);
  near(da.goc.lat, LAT + 100 * DLAT, 0.00001);
  const nen = out['nen.json'];
  assert.equal(nen.ranh.type, 'Polygon');
  assert.equal(nen.duong.type, 'FeatureCollection');
  assert.equal(nen.duong.features[0].properties.logioi, 30);
  assert.equal(nen.nuoc.features.length, 1);
  assert.deepEqual(nen.longDuong, []);
  assert.equal(out['lo.json'].rev, 1);
  assert.equal(out['lo.json'].lo.length, 2);
  assert.deepEqual(out['lo-goc.json'], out['lo.json'].lo);
  assert.equal(out['lo.json'].lo[1].ma, 'CXCD-001');
  assert.deepEqual(stats, { lo: 2, coMa: 1, tuSinhMa: 1, duongCoBeRong: 1, nuoc: 1 });
});

test('buildProject: cfg.hienTrang được chép vào du-an.json', () => {
  const hienTrang = { dai: [{ tim: 0, loai: 'nuoc', lech: [-26, 26], ghiChu: 'hào' }], duong: [{ tim: 0, trangThai: 'bo' }] };
  const out = buildProject({ id: 'thu', layers: layersMau(), cfg: { ...CFG, hienTrang }, now: '2026-12-01', loai: 'shp' });
  assert.deepEqual(out['du-an.json'].hienTrang, hienTrang);
  const khong = buildProject({ id: 'thu', layers: layersMau(), cfg: CFG, now: '2026-12-01', loai: 'shp' });
  assert.ok(!('hienTrang' in khong['du-an.json']));
});

test('buildProject: nguồn shp ghi tên file thật, không có tên bảng PG; postgis giữ bang', () => {
  const L = layersMau();
  for (const f of L.lo) delete f.properties.gid; // shapefile không có cột gid
  const tep = { lo: 'lo_x.geojson', ranh: 'ranh.geojson' };
  const shp = buildProject({ id: 'thu', layers: L, cfg: CFG, now: '2026-12-01', loai: 'shp', tep });
  assert.deepEqual(shp['du-an.json'].nguon, { loai: 'shp', tep, ngayNhap: '2026-12-01' });
  assert.ok(!JSON.stringify(shp['du-an.json'].nguon).includes('bang_lo'));
  const l0 = shp['lo.json'].lo[0];
  assert.equal(l0.id, 'lo-1');
  assert.equal(l0.nguonBang, 'lo_x.geojson');
  assert.equal(l0.nguonGid, null);
  assert.equal(l0.nguonHang, 1);
  const pg = buildProject({ id: 'thu', layers: layersMau(), cfg: CFG, now: '2026-12-01', loai: 'postgis' });
  assert.deepEqual(pg['du-an.json'].nguon, { loai: 'postgis', bang: CFG.bang, ngayNhap: '2026-12-01' });
  assert.equal(pg['lo.json'].lo[0].nguonBang, 'bang_lo');
  assert.equal(pg['lo.json'].lo[0].nguonGid, 1);
});

test('ID_RE dùng chung giữa store và công cụ nhập', () => {
  assert.equal(LIB_ID_RE, STORE_ID_RE);
});

// ---- PostGIS (không cần CSDL) ----
test('buildQueries: SQL chỉ đọc, tên bảng/cột lấy từ cấu hình đã kiểm', () => {
  const q = buildQueries({ ...CFG, bang: { lo: 'bang_lo', ranh: 'bang_ranh', timDuong: 'bang_td', matCat: 'bang_mc', nuoc: 'bang_nuoc', longDuong: 'bang_ld' } });
  const by = Object.fromEntries(q.map(x => [x.role, x]));
  assert.match(by.lo.sql, /ST_AsGeoJSON\(ST_CollectionExtract\(ST_MakeValid\(geom\), 3\)\) AS g FROM geogis\.bang_lo/);
  assert.match(by.timDuong.sql, /ST_CollectionExtract\(ST_MakeValid\(geom\), 2\)/);
  assert.match(by.nuoc.sql, /, 3\)/);
  assert.match(by.lo.sql, /kyhieu/);
  assert.match(by.lo.sql, /ORDER BY gid$/);
  assert.match(by.timDuong.sql, /ORDER BY 1$/);
  assert.match(by.matCat.sql, /ORDER BY 1$/);
  assert.match(by.matCat.sql, /ghichu/);
  assert.throws(() => buildQueries({ ...CFG, bang: { lo: 'x; DROP TABLE y', ranh: 'r' } }), /không hợp lệ/);
  assert.throws(() => buildQueries({ ...CFG, cot: { ...COT, ma: 'a"b' }, bang: { lo: 'l', ranh: 'r' } }), /không hợp lệ/);
});

test('loadFromPg: câu đầu SET default_transaction_read_only = on, PGURL chỉ từ env, hàng → Feature', async () => {
  const log = [];
  let connStr, opts;
  class FakeClient {
    constructor(o) { connStr = o.connectionString; opts = o; }
    async connect() { log.push('connect'); }
    async query(sql) {
      log.push(sql);
      if (/FROM geogis\.bang_lo/.test(sql)) return { rows: [{ gid: 7, kyhieu: 'CN-01', g: JSON.stringify(poly(sq(0, 0, 10, 10))) }, { gid: 8, kyhieu: 'x', g: null }] };
      if (/FROM geogis\.bang_ranh/.test(sql)) return { rows: [{ g: JSON.stringify(poly(sq(0, 0, 10, 10))) }] };
      return { rows: [] };
    }
    async end() { log.push('end'); }
  }
  const warns = [];
  const layers = await loadFromPg(CFG, { PGURL: 'postgres://u@h/db' }, { Client: FakeClient, warn: m => warns.push(m) });
  assert.equal(connStr, 'postgres://u@h/db');
  assert.equal(opts.options, '-c default_transaction_read_only=on');
  assert.equal(log[0], 'connect');
  assert.equal(log[1], 'SET default_transaction_read_only = on');
  assert.equal(log.at(-1), 'end');
  assert.equal(layers.lo.length, 1); // hàng g=null bị bỏ
  assert.equal(layers.lo[0].properties.kyhieu, 'CN-01');
  assert.equal(layers.lo[0].properties.g, undefined);
  assert.equal(layers.lo[0].geometry.type, 'Polygon');
  assert.equal(layers.ranh.length, 1);
  assert.deepEqual(layers.timDuong, []);
  assert.ok(warns.length >= 1);
  await assert.rejects(() => loadFromPg(CFG, {}, { Client: FakeClient }), /PGURL/);
});

// ---- shapefile thật (nếu có) ----
const coShp = fs.existsSync(path.join(SHP_REAL, 'lo_quy_hoach.shp'));
test('loadFromShp: đọc shapefile thật, thuộc tính không bị rỗng', { skip: !coShp }, async () => {
  const tep = {};
  const layers = await loadFromShp(SHP_REAL, { tepShp: { lo: 'lo_quy_hoach', ranh: 'ranh_gioi' } }, { warn: () => {}, tep });
  assert.deepEqual(tep, { lo: 'lo_quy_hoach.shp', ranh: 'ranh_gioi.shp' });
  assert.equal(layers.lo.length, 293);
  assert.equal(layers.ranh.length, 4);
  assert.ok(layers.lo.some(f => String(f.properties.MA_LO ?? '').trim() === 'HT-01'));
  assert.deepEqual(layers.timDuong, []);
});

// ---- CLI ----
function runCli(args, data) {
  return spawnSync(process.execPath, [CLI, ...args], { env: { ...process.env, SABAN_DATA: data, PGURL: '' }, encoding: 'utf8' });
}
function listTree(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else out[path.relative(dir, p)] = fs.readFileSync(p, 'utf8');
    }
  };
  walk(dir);
  return out;
}
function setup() {
  const tmp = mkTmp('saban-imp-');
  const shp = path.join(tmp, 'shp');
  fs.mkdirSync(shp);
  const L = layersMau();
  const fc = (features) => JSON.stringify({ type: 'FeatureCollection', features });
  fs.writeFileSync(path.join(shp, 'lo_x.geojson'), fc(L.lo));
  fs.writeFileSync(path.join(shp, 'ranh.geojson'), fc(L.ranh));
  fs.writeFileSync(path.join(shp, 'nuoc.geojson'), fc(L.nuoc));
  const cfg = path.join(tmp, 'cfg.json');
  fs.writeFileSync(cfg, JSON.stringify({ ...CFG, cotShp: COT, tepShp: { lo: 'lo_x' } }));
  return { tmp, shp, cfg, data: path.join(tmp, 'data') };
}

test('CLI: lần hai không --ghi-de → thoát 1, thư mục không đổi; --ghi-de → có *.bak-*', () => {
  const { shp, cfg, data } = setup();
  const args = ['--du-an', 'thu', '--cau-hinh', cfg, '--shp', shp];
  const r1 = runCli(args, data);
  assert.equal(r1.status, 0, r1.stderr);
  assert.match(r1.stdout, /2 lô/);
  const dir = path.join(data, 'du-an', 'thu');
  assert.deepEqual(Object.keys(listTree(dir)).sort(), ['du-an.json', 'lo-goc.json', 'lo.json', 'nen.json']);
  const before = listTree(dir);
  const r2 = runCli(args, data);
  assert.equal(r2.status, 1);
  assert.deepEqual(listTree(dir), before);
  const r3 = runCli([...args, '--ghi-de'], data);
  assert.equal(r3.status, 0, r3.stderr);
  const names = fs.readdirSync(path.join(data, 'du-an'));
  assert.ok(names.some(n => /^thu\.bak-\d{8}-\d{6}$/.test(n)), names.join());
  assert.ok(names.includes('thu'));
  const da = JSON.parse(fs.readFileSync(path.join(dir, 'du-an.json'), 'utf8'));
  assert.deepEqual(da.nguon.tep, { lo: 'lo_x.geojson', ranh: 'ranh.geojson', nuoc: 'nuoc.geojson' });
  assert.equal(da.nguon.bang, undefined);
});

test('CLI: chạy qua đường dẫn tương đối / chữ hoa khác vẫn nhận là main', () => {
  const { shp, cfg, data } = setup();
  // Windows: đổi hoa thư mục (không đổi đuôi .mjs — node phân biệt hoa/thường đuôi file)
  const rel = path.relative(process.cwd(), CLI);
  const arg = process.platform === 'win32' ? path.join(path.dirname(rel).toUpperCase(), path.basename(rel)) : rel;
  const r = spawnSync(process.execPath, [arg, '--du-an', 'thu', '--cau-hinh', cfg, '--shp', shp],
    { env: { ...process.env, SABAN_DATA: data, PGURL: '' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /2 lô/);
});

test('CLI: thiếu PGURL và --shp → thoát 1, không tạo gì; id sai → thoát 1', () => {
  const { cfg, data, shp } = setup();
  const r = runCli(['--du-an', 'thu', '--cau-hinh', cfg], data);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /PGURL/);
  assert.equal(fs.existsSync(data), false);
  assert.equal(runCli(['--du-an', 'Bad_Id', '--cau-hinh', cfg, '--shp', shp], data).status, 1);
});

test('CLI: thiếu lớp bắt buộc (ranh) → thoát 1, không ghi gì', () => {
  const { cfg, data, shp } = setup();
  fs.rmSync(path.join(shp, 'ranh.geojson'));
  const r = runCli(['--du-an', 'thu', '--cau-hinh', cfg, '--shp', shp], data);
  assert.equal(r.status, 1);
  assert.equal(fs.existsSync(path.join(data, 'du-an')), false);
});

// ---- che mật khẩu ----
test('redact: không còn mật khẩu / chuỗi kết nối trong thông điệp và stack', () => {
  const url = 'postgres://u:secret@h/db';
  const out = redact('connect failed for postgres://u:secret@h/db (password secret)', url);
  assert.ok(!out.includes('secret'), out);
  assert.match(out, /\*\*\*/);
  const e = new Error('lỗi với secret trong postgres://u:secret@h/db');
  e.stack = 'Error: secret\n    at x (secret.js)';
  const r = redactError(e, url);
  assert.ok(!r.message.includes('secret') && !r.stack.includes('secret'));
  assert.equal(redact('x', undefined), 'x');
  assert.ok(!redact('p@ss p%40ss', 'postgres://u:p%40ss@h/db').includes('p@ss'));
});

test('loadFromPg: lỗi từ driver bị che mật khẩu', async () => {
  class Bad {
    async connect() { throw new Error('không nối được postgres://u:secret@h/db'); }
    async end() {}
  }
  await assert.rejects(
    () => loadFromPg(CFG, { PGURL: 'postgres://u:secret@h/db' }, { Client: Bad }),
    (e) => !e.message.includes('secret') && !String(e.stack).includes('secret'),
  );
});

// ---- shapefile dựng tay (.shp + .dbf) ----
function buildShp(ring) { // một đa giác, một vành
  const pts = ring;
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const bbox = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const contentLen = 4 + 32 + 8 + 4 + 16 * pts.length;
  const total = 100 + 8 + contentLen;
  const b = Buffer.alloc(total);
  b.writeInt32BE(9994, 0); b.writeInt32BE(total / 2, 24);
  b.writeInt32LE(1000, 28); b.writeInt32LE(5, 32);
  bbox.forEach((v, i) => b.writeDoubleLE(v, 36 + 8 * i));
  b.writeInt32BE(1, 100); b.writeInt32BE(contentLen / 2, 104);
  let o = 108;
  b.writeInt32LE(5, o); o += 4;
  bbox.forEach(v => { b.writeDoubleLE(v, o); o += 8; });
  b.writeInt32LE(1, o); o += 4;
  b.writeInt32LE(pts.length, o); o += 4;
  b.writeInt32LE(0, o); o += 4;
  for (const p of pts) { b.writeDoubleLE(p[0], o); b.writeDoubleLE(p[1], o + 8); o += 16; }
  return b;
}
function buildDbf(rec) { // mọi cột là chuỗi
  const names = Object.keys(rec);
  const lens = names.map(n => Math.max(8, String(rec[n]).length));
  const hdr = 32 + 32 * names.length + 1;
  const recLen = 1 + lens.reduce((a, b) => a + b, 0);
  const b = Buffer.alloc(hdr + recLen + 1, 0x20);
  b[0] = 3; b.writeUInt32LE(1, 4); b.writeUInt16LE(hdr, 8); b.writeUInt16LE(recLen, 10);
  names.forEach((n, i) => {
    const d = 32 + 32 * i;
    b.fill(0, d, d + 32);
    b.write(n, d, 'latin1'); b[d + 11] = 'C'.charCodeAt(0); b[d + 16] = lens[i];
  });
  b[hdr - 1] = 0x0d;
  let o = hdr; b[o++] = 0x20;
  names.forEach((n, i) => { b.fill(0x20, o, o + lens[i]); b.write(String(rec[n]), o, 'utf8'); o += lens[i]; });
  b[o] = 0x1a;
  return b;
}
const WGS84_PRJ = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
const RING_LL = [[106.81, 20.975], [106.81, 20.985], [106.82, 20.985], [106.82, 20.975], [106.81, 20.975]]; // CW như shapefile

test('loadFromShp: .shp+.dbf(+.prj) dựng tay → thuộc tính đọc đúng (cắt ArrayBuffer đúng byteOffset)', async () => {
  const dir = mkTmp('saban-shp-');
  fs.writeFileSync(path.join(dir, 'lo_x.shp'), buildShp(RING_LL));
  fs.writeFileSync(path.join(dir, 'lo_x.dbf'), buildDbf({ MA_LO: 'HT-01', PHANLOP: 'DAT_A' }));
  fs.writeFileSync(path.join(dir, 'lo_x.prj'), WGS84_PRJ);
  const layers = await loadFromShp(dir, { tepShp: { lo: 'lo_x' } }, { warn: () => {} });
  assert.equal(layers.lo.length, 1);
  assert.equal(layers.lo[0].properties.MA_LO, 'HT-01');
  assert.equal(layers.lo[0].properties.PHANLOP, 'DAT_A');
  assert.equal(layers.lo[0].geometry.type, 'Polygon');
  const lots = toLots(layers.lo, { cot: { ...COT, ma: 'ma_lo' } });
  assert.equal(lots[0].ma, 'HT-01');
  assert.ok(lots[0].chiTieu.dienTichM2 > 1e6);
});

test('loadFromShp: .shp không .prj — toạ độ ngoài lon/lat → lỗi "cần .prj"; trong khoảng → cảnh báo giả định WGS84', async () => {
  const utm = [[686000, 2319000], [686000, 2320000], [687000, 2320000], [687000, 2319000], [686000, 2319000]];
  const d1 = mkTmp('saban-shp-');
  fs.writeFileSync(path.join(d1, 'lo.shp'), buildShp(utm));
  fs.writeFileSync(path.join(d1, 'lo.dbf'), buildDbf({ MA_LO: 'A' }));
  await assert.rejects(() => loadFromShp(d1, {}, { warn: () => {} }), /cần \.prj/);
  const d2 = mkTmp('saban-shp-');
  fs.writeFileSync(path.join(d2, 'lo.shp'), buildShp(RING_LL));
  fs.writeFileSync(path.join(d2, 'lo.dbf'), buildDbf({ MA_LO: 'A' }));
  const warns = [];
  const layers = await loadFromShp(d2, {}, { warn: m => warns.push(m) });
  assert.equal(layers.lo.length, 1);
  assert.ok(warns.some(w => /giả định WGS84/.test(w)), warns.join('|'));
});

// ---- ghi dự án: không để nửa vời ----
function failingStore(failOn) {
  return (root) => {
    const s = createStore(root);
    return { ...s, writeJson: (rel, v) => (rel.endsWith(failOn) ? Promise.reject(new Error('đĩa đầy (giả)')) : s.writeJson(rel, v)) };
  };
}
const quiet = { log() {}, warn() {} };

test('ghi thất bại giữa chừng: nhập mới → không còn thư mục dự án lẫn thư mục tạm', async () => {
  const { cfg, data, shp } = setup();
  const args = ['--du-an', 'thu', '--cau-hinh', cfg, '--shp', shp];
  await assert.rejects(() => chay(args, { SABAN_DATA: data }, quiet, { createStore: failingStore('lo.json') }), /thất bại/);
  assert.deepEqual(fs.readdirSync(path.join(data, 'du-an')), []);
  assert.deepEqual(await createStore(data).listProjects(), []);
  await chay(args, { SABAN_DATA: data }, quiet); // chạy lại bình thường được (không bị "đã có")
  assert.deepEqual((await createStore(data).listProjects()).map(p => p.id), ['thu']);
});

test('ghi thất bại giữa chừng: --ghi-de → dự án cũ nguyên vẹn, không có .bak, không có thư mục tạm', async () => {
  const { cfg, data, shp } = setup();
  const args = ['--du-an', 'thu', '--cau-hinh', cfg, '--shp', shp];
  await chay(args, { SABAN_DATA: data }, quiet);
  const dir = path.join(data, 'du-an', 'thu');
  const before = listTree(dir);
  await assert.rejects(() => chay([...args, '--ghi-de'], { SABAN_DATA: data }, quiet, { createStore: failingStore('lo.json') }), /thất bại/);
  assert.deepEqual(listTree(dir), before);
  assert.deepEqual(fs.readdirSync(path.join(data, 'du-an')), ['thu']);
  assert.deepEqual((await createStore(data).listProjects()).map(p => p.id), ['thu']);
});

test('listProjects bỏ qua thư mục tạm bắt đầu bằng "."', async () => {
  const { cfg, data, shp } = setup();
  await chay(['--du-an', 'thu', '--cau-hinh', cfg, '--shp', shp], { SABAN_DATA: data }, quiet);
  fs.mkdirSync(path.join(data, 'du-an', '.thu.tmp-1'));
  fs.writeFileSync(path.join(data, 'du-an', '.thu.tmp-1', 'du-an.json'), '{"ten":"x"}');
  assert.deepEqual((await createStore(data).listProjects()).map(p => p.id), ['thu']);
});

// ---- đổi tên thất bại khi --ghi-de ----
function failingRename(failTmpToDir, failRestore) {
  return async (from, to) => {
    const b = path.basename(from);
    if (failTmpToDir && b.startsWith('.') && b.includes('.tmp-')) throw new Error('EPERM giả: tmp → dir');
    if (failRestore && /\.bak-\d{8}-\d{6}$/.test(b)) throw new Error('EPERM giả: bak → dir');
    return fs.promises.rename(from, to);
  };
}

test('--ghi-de: tmp → dir lỗi, trả bản cũ được → dự án cũ nguyên, báo "giữ nguyên", không còn tmp/.bak', async () => {
  const { cfg, data, shp } = setup();
  const args = ['--du-an', 'thu', '--cau-hinh', cfg, '--shp', shp];
  await chay(args, { SABAN_DATA: data }, quiet);
  const dir = path.join(data, 'du-an', 'thu');
  const before = listTree(dir);
  await assert.rejects(
    () => chay([...args, '--ghi-de'], { SABAN_DATA: data }, quiet, { rename: failingRename(true, false) }),
    (e) => /thất bại/.test(e.message) && /giữ nguyên/.test(e.message) && !/\.bak-/.test(e.message),
  );
  assert.deepEqual(listTree(dir), before);
  assert.deepEqual(fs.readdirSync(path.join(data, 'du-an')), ['thu']);
});

test('--ghi-de: tmp → dir lỗi VÀ trả bản cũ lỗi → báo đường dẫn .bak, .bak còn trên đĩa, không còn tmp', async () => {
  const { cfg, data, shp } = setup();
  const args = ['--du-an', 'thu', '--cau-hinh', cfg, '--shp', shp];
  await chay(args, { SABAN_DATA: data }, quiet);
  const before = listTree(path.join(data, 'du-an', 'thu'));
  let err;
  await chay([...args, '--ghi-de'], { SABAN_DATA: data }, quiet, { rename: failingRename(true, true) }).catch(e => { err = e; });
  assert.ok(err, 'phải lỗi');
  const m = err.message.match(/(\S+\.bak-\d{8}-\d{6})/);
  assert.ok(m, err.message);
  assert.doesNotMatch(err.message, /giữ nguyên/);
  assert.ok(fs.existsSync(m[1]), `thư mục ${m[1]} phải còn`);
  assert.deepEqual(listTree(m[1]), before);
  const names = fs.readdirSync(path.join(data, 'du-an'));
  assert.ok(!names.some(n => n.includes('.tmp-')), names.join());
  assert.equal(names.length, 1); // chỉ còn .bak
});

// ---- --ghi-de giữ công trình đặt sẵn ----
const CT_DOC = JSON.stringify({ rev: 7, ct: [{ id: 'ct-1', moHinh: 'mh-a', lon: 105, lat: 20, lo: ['L1'] }, { id: 'ct-2', moHinh: 'mh-b', lon: 105, lat: 20, lo: [] }] }, null, 2);
const LOG = '{"t":"2026-01-01T00:00:00.000Z","lenh":"ct.them","du_lieu":{"id":"ct-1"}}\n';
const logLines = (dir) => fs.readFileSync(path.join(dir, 'nhat-ky.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
async function withPlacements() {
  const s = setup();
  const args = ['--du-an', 'thu', '--cau-hinh', s.cfg, '--shp', s.shp];
  await chay(args, { SABAN_DATA: s.data }, quiet);
  const dir = path.join(s.data, 'du-an', 'thu');
  fs.writeFileSync(path.join(dir, 'cong-trinh.json'), CT_DOC);
  fs.writeFileSync(path.join(dir, 'nhat-ky.jsonl'), LOG);
  return { ...s, args, dir };
}
const capture = () => { const lines = []; return { lines, log: m => lines.push(m), warn: m => lines.push(m) }; };

test('--ghi-de: giữ cong-trinh.json nguyên byte (rev không đổi) + nhật ký, thêm dòng nhap-lai, báo "Giữ lại 2"', async () => {
  const { args, data, dir } = await withPlacements();
  const out = capture();
  await chay([...args, '--ghi-de'], { SABAN_DATA: data }, out);
  assert.equal(fs.readFileSync(path.join(dir, 'cong-trinh.json'), 'utf8'), CT_DOC);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'cong-trinh.json'), 'utf8')).rev, 7);
  const log = logLines(dir);
  assert.equal(log.length, 2);
  assert.deepEqual(log[0], JSON.parse(LOG));
  assert.equal(log[1].lenh, 'nhap-lai');
  assert.deepEqual(log[1].du_lieu, { giuCongTrinh: true });
  assert.ok(!Number.isNaN(Date.parse(log[1].t)));
  assert.ok(out.lines.some(l => l === 'Giữ lại 2 công trình đặt sẵn'), out.lines.join('|'));
  // máy chủ đọc được: lô lạ bị lọc ở lần ghi sau, đọc thì vẫn trả nguyên
  const canh = await createStore(data).readCanh('thu');
  assert.equal(canh.congTrinh.length, 2);
  assert.equal(canh.revCongTrinh, 7);
  // bản .bak vẫn có bản gốc
  const bak = fs.readdirSync(path.join(data, 'du-an')).find(n => n.startsWith('thu.bak-'));
  assert.equal(fs.readFileSync(path.join(data, 'du-an', bak, 'cong-trinh.json'), 'utf8'), CT_DOC);
});

test('--ghi-de --bo-cong-trinh: bỏ công trình (chỉ còn trong .bak), nhật ký mới chỉ có dòng nhap-lai', async () => {
  const { args, data, dir } = await withPlacements();
  const out = capture();
  await chay([...args, '--ghi-de', '--bo-cong-trinh'], { SABAN_DATA: data }, out);
  assert.equal(fs.existsSync(path.join(dir, 'cong-trinh.json')), false);
  const log = logLines(dir);
  assert.equal(log.length, 1);
  assert.deepEqual([log[0].lenh, log[0].du_lieu], ['nhap-lai', { giuCongTrinh: false }]);
  const bak = fs.readdirSync(path.join(data, 'du-an')).find(n => n.startsWith('thu.bak-'));
  assert.equal(fs.readFileSync(path.join(data, 'du-an', bak, 'cong-trinh.json'), 'utf8'), CT_DOC);
  assert.equal(fs.readFileSync(path.join(data, 'du-an', bak, 'nhat-ky.jsonl'), 'utf8'), LOG);
  assert.equal((await createStore(data).readCanh('thu')).congTrinh.length, 0);
  // --bo-cong-trinh không kèm --ghi-de → lỗi
  await assert.rejects(() => chay([...args, '--bo-cong-trinh'], { SABAN_DATA: data }, quiet), /chỉ dùng kèm --ghi-de/);
});

test('nhập lần đầu (không thư mục cũ) với --ghi-de: không có cong-trinh/nhật ký, không báo giữ', async () => {
  const { cfg, data, shp } = setup();
  const out = capture();
  await chay(['--du-an', 'thu', '--cau-hinh', cfg, '--shp', shp, '--ghi-de'], { SABAN_DATA: data }, out);
  const dir = path.join(data, 'du-an', 'thu');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['du-an.json', 'lo-goc.json', 'lo.json', 'nen.json']);
  assert.ok(!out.lines.some(l => /Giữ lại/.test(l)));
});

test('--ghi-de: cong-trinh.json cũ hỏng → vẫn chép nguyên byte, có cảnh báo', async () => {
  const { args, data, dir } = await withPlacements();
  fs.writeFileSync(path.join(dir, 'cong-trinh.json'), '{hỏng');
  const out = capture();
  await chay([...args, '--ghi-de'], { SABAN_DATA: data }, out);
  assert.equal(fs.readFileSync(path.join(dir, 'cong-trinh.json'), 'utf8'), '{hỏng');
  assert.ok(out.lines.some(l => /cảnh báo: cong-trinh.json cũ bị hỏng/.test(l)), out.lines.join('|'));
});

test('--ghi-de: chép công trình lỗi → dự án cũ nguyên vẹn (kể cả cong-trinh/nhật ký), không .bak, không tmp', async () => {
  const { args, data, dir } = await withPlacements();
  const before = listTree(dir);
  const copyFile = async (from, to) => {
    if (path.basename(from) === 'nhat-ky.jsonl') throw new Error('đĩa đầy (giả) khi chép');
    return fs.promises.copyFile(from, to);
  };
  await assert.rejects(() => chay([...args, '--ghi-de'], { SABAN_DATA: data }, quiet, { copyFile }), /thất bại.*giữ nguyên/);
  assert.deepEqual(listTree(dir), before);
  assert.deepEqual(fs.readdirSync(path.join(data, 'du-an')), ['thu']);
});

test('nhập xoá thư mục tạm sót lại của CÙNG id (mọi pid), không đụng id khác', async () => {
  const { cfg, data, shp } = setup();
  const du = path.join(data, 'du-an');
  for (const n of ['.thu.tmp-99999', '.thu.tmp-1', '.thu-2.tmp-5', '.khac.tmp-7', '.thu.tmp-x']) {
    fs.mkdirSync(path.join(du, n), { recursive: true });
    fs.writeFileSync(path.join(du, n, 'a.json'), '{}');
  }
  await chay(['--du-an', 'thu', '--cau-hinh', cfg, '--shp', shp], { SABAN_DATA: data }, quiet);
  assert.deepEqual(fs.readdirSync(du).sort(), ['.khac.tmp-7', '.thu-2.tmp-5', '.thu.tmp-x', 'thu']);
});
