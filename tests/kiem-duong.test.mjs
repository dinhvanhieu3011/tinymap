// Kiểm mạng đường sa bàn (scripts/saban/kiem-duong-lib.mjs): từng phép kiểm trên dữ liệu tổng hợp nhỏ (trục có hào,
// đường hai bên kênh), và chạy cả bộ trên dữ liệu thật Sông Khoai nếu có data/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildRoadNet } from '../src/saban/roadnet.js';
import { makeEllipsoidProjection } from '../src/saban/proj.js';
import { makeIndex } from '../src/saban/roadnet-section.js';
import {
  NGUONG, kiemNutGan, kiemDauCut, kiemMangXe, kiemLongTrenNuoc, kiemHao, kiemKenh, kiemThoiGian, kiemDuong, inBang, timPts, kiemLatTrenHao,
} from '../scripts/saban/kiem-duong-lib.mjs';
import { kiemDuAn } from '../scripts/saban/kiem-duong.mjs';

const REAL = fileURLToPath(new URL('../data/du-an/songkhoai/', import.meta.url));
const proj = makeEllipsoidProjection(21, 106.8);
const LL = pts => pts.map(([x, y]) => proj.toLL(x, y));
const line = (pts, props = {}) => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: LL(pts) } });
const fc = features => ({ type: 'FeatureCollection', features });
const rr = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const lot = (x0, y0, x1, y1, phanLop = 'DAT_SX_Congnghiep_HT') => ({ geom: { type: 'Polygon', coordinates: [LL(rr(x0, y0, x1, y1))] }, chiTieu: { phanLop } });
const areaRing = rr(-700, -300, 700, 600).slice(0, 4);

// tim 0: trục 103 m có hào ±26 (như Sông Khoai), nhánh tim 1 đi Bắc; tim 2: đường hai bên kênh ở y = 400 (kênh |y-400| ≤ 6)
function duLieu() {
  const ys = [1.5, 16.2, 17.2, 26, 27, 37.5].flatMap(y => [y, -y]);
  const curbs = ys.map(y => line([[-510, y], [510, y]]));
  curbs.push(line([[-4, 37.5], [-4, 380]]), line([[4, 37.5], [4, 380]]));
  curbs.push(...[13, -13].map(d => line([[-510, 400 + d], [510, 400 + d]])));
  const nen = {
    duong: fc([line([[-500, 0], [500, 0]], { logioi: 103 }), line([[0, 0], [0, 380]], { logioi: 20 }), line([[-500, 400], [500, 400]], { logioi: 42 })]),
    longDuong: curbs, nuoc: fc([]),
    osmDuong: fc([line([[-500, 34], [500, 34]], { id: 1, highway: 'primary' }), line([[-500, -34], [500, -34]], { id: 2, highway: 'primary' }),
      line([[-500, 409], [500, 409]], { id: 3, highway: 'tertiary' }), line([[-500, 391], [500, 391]], { id: 4, highway: 'tertiary' })]),
  };
  const lots = [
    lot(-520, 18, 520, 26, 'DAT_KHAC_Songsuoi_HT'), lot(-520, -26, 520, -18, 'DAT_KHAC_Songsuoi_HT'),
    lot(-520, 48, -14, 380), lot(14, 48, 520, 380), lot(-520, -90, 520, -48),
    lot(-520, 394, 520, 406, 'DAT_KHAC_Songsuoi_HT'), lot(-520, 421, 520, 460),
  ];
  const hienTrang = { dai: [{ tim: 0, loai: 'nuoc', lech: [-26, 26] }], duong: [] };
  return { nen, lots, hienTrang, proj, areaRing, warn: () => {} };
}

test('kiemDuong trên dữ liệu tổng hợp: trục có hào + đường hai bên kênh → đạt mọi phép kiểm; in bảng', () => {
  const d = duLieu();
  const net = buildRoadNet(d);
  const kq = kiemDuong({ net, nen: d.nen, lots: d.lots, proj, areaRing, nguong: { ...NGUONG, kenh: { ...NGUONG.kenh, tims: [2] } } });
  assert.equal(kq.dat, true, inBang(kq));
  const ten = kq.dong.map(x => x.ten).join('\n');
  assert.match(ten, /trục chính/);
  assert.match(ten, /tim 2: 2 lòng/);
  assert.match(inBang(kq), /KẾT QUẢ: ĐẠT/);
});

test('kiemNutGan: hai ngã giao cách 20 m → trượt; nút nối OSM (osm: true) không tính', () => {
  const J = [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 20, y: 0 }, { id: 'c', x: 200, y: 0 }];
  assert.equal(kiemNutGan({ junctions: J }).dat, false);
  assert.equal(kiemNutGan({ junctions: [J[0], { ...J[1], osm: true }, J[2]] }).dat, true);
});

test('kiemDauCut: đầu cụt chĩa vào lòng khác cách 40 m → trượt; đầu sát mép vùng dựng, đầu nối nút hoặc lòng ngoài nón → đạt', () => {
  const ring = rr(-500, -500, 500, 500).slice(0, 4);
  const main = { id: 'e0:0', pts: [[-300, 0], [300, 0]], nodes: [null, null], width: 7 };
  const stub = { id: 'e1:0', pts: [[0, -300], [0, -40]], nodes: [null, null], width: 7 }; // chĩa lên trục, hở 40 m
  assert.equal(kiemDauCut({ roads: [main, stub] }, ring).dat, false);
  // cùng đầu đó nhưng có mã nút chung với một đường khác (bậc 2) → không phải đầu cụt
  const linked = { ...stub, nodes: [null, 'k'] }, other = { id: 'e2:0', pts: [[0, -40], [0, 0]], nodes: ['k', null], width: 7, connector: true };
  assert.equal(kiemDauCut({ roads: [main, linked, other] }, ring).dat, true);
  // lòng khác ở ngoài nón 35° (song song bên cạnh) → không đáng nối
  const side = { id: 'e3:0', pts: [[30, -300], [30, -100]], nodes: [null, null], width: 7 };
  assert.equal(kiemDauCut({ roads: [side, { ...stub, pts: [[0, -300], [0, -100]] }] }, ring).dat, true);
  // đầu nằm sát mép vùng dựng (≤ 30 m) → đường đi ra ngoài
  const edgeStub = { id: 'e4:0', pts: [[0, 300], [0, 480]], nodes: [null, null], width: 7 };
  const outer = { id: 'e5:0', pts: [[-300, 520], [300, 520]], nodes: [null, null], width: 7 };
  assert.equal(kiemDauCut({ roads: [edgeStub, outer] }, ring).dat, true);
});

test('kiemLongTrenNuoc: lòng 10 m dài 100 m, 20 m trên ao → 20 %; ngưỡng 1 %; cắt lùi không tính', () => {
  const water = makeIndex([[rr(40, -50, 60, 50)]]);
  const r = { id: 'e0:0', pts: [[0, 0], [100, 0]], width: 10, nodes: [null, null] };
  const k = kiemLongTrenNuoc({ roads: [r] }, water);
  assert.ok(Math.abs(k.tiLe - 0.2) < 0.02, String(k.tiLe));
  assert.equal(k.dat, false);
  assert.equal(k.theoDuong[0].id, 'e0:0');
  // phần trên ao bị cắt lùi bỏ (ngã giao) → không tính
  const k2 = kiemLongTrenNuoc({ roads: [{ ...r, trimEnd: 61 }] }, water);
  assert.ok(k2.tiLe < 0.01 && k2.dat, String(k2.tiLe));
  // đoạn nối (connector) không vẽ → không tính
  assert.equal(kiemLongTrenNuoc({ roads: [{ ...r, connector: true }] }, water).giaTri.startsWith('0.00'), true);
});

test('kiemHao: lòng phủ hào hoặc thiếu đường gom đã xây → trượt', () => {
  const d = duLieu();
  const net = buildRoadNet(d);
  const hao = makeIndex(net.waters.map(w => w.rings));
  const tim0 = timPts(d.nen, 0, proj);
  assert.equal(kiemHao(net, tim0, hao).dat, true);
  // bỏ hào (không có nước) → trượt
  assert.equal(kiemHao(net, tim0, makeIndex([])).dat, false);
  // đường gom phía Nam chưa xây → trượt
  const half = { ...net, roads: net.roads.map(r => (r.connector || midY(r) > 0 ? r : { ...r, built: false })) };
  assert.equal(kiemHao(half, tim0, hao).dat, false);
});
const midY = r => r.pts[r.pts.length >> 1][1];

test('kiemKenh: một lòng giữa tim phủ kênh → trượt; thiếu một bên → trượt', () => {
  const d = duLieu();
  const net = buildRoadNet(d);
  const w = makeIndex([[rr(-520, 394, 520, 406)]]);
  const t2 = timPts(d.nen, 2, proj);
  assert.equal(kiemKenh(net, 2, t2, w).dat, true);
  const one = { roads: [{ id: 'x:0', pts: [[-500, 400], [500, 400]], width: 26, nodes: [null, null] }], junctions: [] };
  assert.equal(kiemKenh(one, 2, t2, w).dat, false);
  const north = { roads: net.roads.filter(r => r.connector || midY(r) < 400), junctions: net.junctions };
  assert.equal(kiemKenh(north, 2, t2, w).dat, false);
});

test('kiemThoiGian: ms ≥ 1000 → trượt', () => {
  assert.equal(kiemThoiGian({ stats: { ms: 400 } }).dat, true);
  assert.equal(kiemThoiGian({ stats: { ms: 1200 } }).dat, false);
});

test('dữ liệu thật Sông Khoai: kiem-duong đạt (bỏ qua nếu thiếu data/)', { skip: !existsSync(REAL) }, async () => {
  const { kq } = await kiemDuAn(REAL);
  // thời gian đo ở CLI (máy rảnh); trong npm test các tệp chạy song song nên buildRoadNet có lúc > 1 s
  const khac = kq.dong.filter(d => !/ms$/.test(d.giaTri));
  assert.ok(khac.every(d => d.dat), inBang(kq));
});

test('kiemLatTrenHao: vỉa hè 10 × 10 m trên hào → 100 m², trượt; ngoài hào → đạt', () => {
  const hao = makeIndex([[rr(0, -26, 100, 26)]]);
  const sq = (x, y) => ({ rings: [rr(x, y, x + 10, y + 10).slice(0, 4)] });
  const a = kiemLatTrenHao({ paved: [sq(40, 0)], greens: [] }, hao);
  assert.ok(Math.abs(Number(a.giaTri.split(' ')[0]) - 100) <= 2, a.giaTri);
  assert.equal(a.dat, false);
  assert.equal(kiemLatTrenHao({ paved: [sq(40, 30)], greens: [] }, hao).dat, true);
});

test('kiemMangXe: đoạn nối dài 0 bị mạng xe bỏ → đứt dù chung mã nút → trượt; dữ liệu tổng hợp → đạt', () => {
  const ring = rr(-500, -500, 500, 500).slice(0, 4);
  const mk = (id, pts, nodes, extra = {}) => ({ id, kind: 'primary', pts, nodes, width: 10, layer: 0, drivable: true, built: true, planned: true, ...extra });
  const a = mk('A', [[-100, 0], [0, 0]], [null, 'A:b']), b = mk('B', [[0, 0], [100, 0]], ['B:a', null]);
  const good = { roads: [a, b, mk('A:b>J', [[0, 0], [0, 5]], ['A:b', 'J'], { connector: true }), mk('B:a>J', [[0, 5], [0, 0]], ['J', 'B:a'], { connector: true })], junctions: [] };
  assert.equal(kiemMangXe(good, ring).dat, true);
  const bad = { roads: [a, b, mk('A:b>J', [[0, 0], [0, 0.1]], ['A:b', 'J'], { connector: true }), mk('B:a>J', [[0, 0.1], [0, 0]], ['J', 'B:a'], { connector: true })], junctions: [] };
  const k = kiemMangXe(bad, ring);
  assert.equal(k.dat, false, k.giaTri);
  assert.equal(k.thanhPhan, 2);
  assert.equal(k.lyTuong, 1);
  assert.equal(kiemMangXe(buildRoadNet(duLieu()), areaRing).dat, true);
});
