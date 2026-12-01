import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeEllipsoidProjection } from '../src/saban/proj.js';
import { lotToLocal, lotAt, filterLots, fmtHa, defaultChiXayDung } from '../src/saban/lots.js';

const DIR = fileURLToPath(new URL('./fixtures/saban/du-an/mau/', import.meta.url));
const duAn = JSON.parse(fs.readFileSync(DIR + 'du-an.json', 'utf8'));
const lots = JSON.parse(fs.readFileSync(DIR + 'lo.json', 'utf8')).lo;
const proj = makeEllipsoidProjection(duAn.goc.lat, duAn.goc.lon);
const local = lots.map(l => lotToLocal(l, proj));
const at = (lon, lat) => { const [x, y] = proj.toXY(lon, lat); return lotAt(x, y, local); };

test('lotToLocal: các phần và vòng ở mét cục bộ', () => {
  const cn02 = local.find(l => l.id === 'lo-0002');
  assert.equal(cn02.rings.length, 2); // MultiPolygon 2 phần
  assert.equal(cn02.rings[0].length, 1);
  const cx = local.find(l => l.id === 'lo-0003');
  assert.equal(cx.rings.length, 1);
  assert.equal(cx.rings[0].length, 2); // vành ngoài + lỗ
  const [x, y] = cx.rings[0][0][0];
  assert.ok(Number.isFinite(x) && Number.isFinite(y));
  assert.ok(Math.abs(x) < 500 && Math.abs(y) < 500);
});

test('lotToLocal: vành ngoài suy biến → bỏ cả phần, không đôn lỗ lên làm vành ngoài', () => {
  const hole = [[106.8097, 20.9755], [106.8097, 20.9757], [106.8103, 20.9757], [106.8103, 20.9755], [106.8097, 20.9755]];
  const bad = [[106.809, 20.9752], [106.811, 20.9752], [106.809, 20.9752]]; // chỉ 2 điểm khác nhau
  const good = [[106.809, 20.974], [106.81, 20.974], [106.81, 20.9748], [106.809, 20.974]];
  const l = lotToLocal({ id: 'x', geom: { type: 'MultiPolygon', coordinates: [[bad, hole], [good]] } }, proj);
  assert.equal(l.rings.length, 1);
  assert.equal(l.rings[0].length, 1);
  const [x, y] = proj.toXY(106.81, 20.9756); // trong "lỗ"
  assert.equal(lotAt(x, y, [l]), null);
});

test('lotAt: trúng phần thứ hai của MultiPolygon', () => {
  assert.equal(at((106.8118 + 106.8125) / 2, 20.9744), 'lo-0002');
  assert.equal(at((106.8105 + 106.8115) / 2, 20.9744), 'lo-0002');
  assert.equal(at(106.8095, 20.9744), 'lo-0001');
});

test('lotAt: điểm trong lỗ → null, ngoài mọi lô → null', () => {
  assert.equal(at(106.81, 20.9756), null);
  assert.equal(at(106.8093, 20.9758), 'lo-0003');
  assert.equal(at(106.82, 20.99), null);
});

test('filterLots: chiXayDung bỏ lô cây xanh', () => {
  const on = filterLots(lots, { chiXayDung: true, tim: '', loXayDung: duAn.loXayDung });
  assert.deepEqual(on.map(l => l.ma), ['CN-01', 'CN-02']);
  const off = filterLots(lots, { chiXayDung: false, tim: '', loXayDung: duAn.loXayDung });
  assert.deepEqual(off.map(l => l.ma), ['CN-01', 'CN-02', 'CXCD-001']);
});

test('filterLots: tìm theo mã không phân biệt hoa thường', () => {
  const r = filterLots(lots, { chiXayDung: false, tim: 'cn-0', loXayDung: duAn.loXayDung });
  assert.deepEqual(r.map(l => l.ma), ['CN-01', 'CN-02']);
  assert.deepEqual(filterLots(lots, { chiXayDung: false, tim: '  CXCD ', loXayDung: [] }).map(l => l.ma), ['CXCD-001']);
});

test('filterLots: tìm có dấu tiếng Việt không lỗi, bỏ dấu khi so', () => {
  assert.doesNotThrow(() => filterLots(lots, { chiXayDung: false, tim: 'cây', loXayDung: duAn.loXayDung }));
  assert.deepEqual(filterLots(lots, { chiXayDung: false, tim: 'cây', loXayDung: duAn.loXayDung }), []);
  const viet = [{ ma: 'ĐH-01', chiTieu: { phanLop: 'x' } }, { ma: 'CÂY-02', chiTieu: { phanLop: 'x' } }];
  assert.deepEqual(filterLots(viet, { chiXayDung: false, tim: 'dh', loXayDung: [] }).map(l => l.ma), ['ĐH-01']);
  assert.deepEqual(filterLots(viet, { chiXayDung: false, tim: 'đh', loXayDung: [] }).map(l => l.ma), ['ĐH-01']);
  assert.deepEqual(filterLots(viet, { chiXayDung: false, tim: 'cay', loXayDung: [] }).map(l => l.ma), ['CÂY-02']);
});

test('filterLots: sắp CN-2 trước CN-10, không sửa mảng vào', () => {
  const xs = ['CN-10', 'CN-2', 'CN-1'].map(ma => ({ ma, chiTieu: { phanLop: 'a' } }));
  const r = filterLots(xs, { chiXayDung: true, tim: '', loXayDung: ['a'] });
  assert.deepEqual(r.map(l => l.ma), ['CN-1', 'CN-2', 'CN-10']);
  assert.deepEqual(xs.map(l => l.ma), ['CN-10', 'CN-2', 'CN-1']);
});

test('fmtHa', () => {
  assert.equal(fmtHa(18200), '1,82 ha');
  assert.equal(fmtHa(1234567), '123,46 ha');
  assert.equal(fmtHa(null), '—');
  assert.equal(fmtHa(NaN), '—');
});

test('defaultChiXayDung: chỉ bật khi dự án có loXayDung', () => {
  assert.equal(defaultChiXayDung(duAn.loXayDung), true);
  assert.equal(defaultChiXayDung([]), false);
  assert.equal(defaultChiXayDung(undefined), false);
  assert.equal(defaultChiXayDung(null), false);
  // lọc bật với loXayDung rỗng sẽ cho danh sách trống — lý do mặc định tắt
  assert.equal(filterLots(lots, { chiXayDung: true, loXayDung: [] }).length, 0);
  assert.equal(filterLots(lots, { chiXayDung: defaultChiXayDung([]), loXayDung: [] }).length, 3);
});
