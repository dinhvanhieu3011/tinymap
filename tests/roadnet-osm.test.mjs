// Trạng thái đã xây / chưa xây theo OSM + sửa tay hienTrang.duong (src/saban/roadnet-osm.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markBuilt, osmOutside } from '../src/saban/roadnet-osm.js';

const edge = (id = 'e0', tim = 0, pts = [[0, 0], [1000, 0]], logioi = 103) => ({ id, tim, a: 'n0', b: 'n1', pts, logioi });
const lane = (edgeId, lech, rong = 10.5) => ({ edge: edgeId, lech, rong, mep: false, support: 1 });
const way = (pts, highway = 'primary', id = 'w', oneway = false) => ({ id, highway, oneway, pts });
const setup = () => {
  const e = edge();
  return { edges: [e], lanes: new Map([[e.id, [lane('e0', 32.25), lane('e0', -32.25)]]]) };
};

test('OSM way y=34 phủ cả tim → lòng +32,25 da-xay, lòng −32,25 chua-xay', () => {
  const { edges, lanes } = setup();
  const m = markBuilt(edges, lanes, [way([[0, 34], [1000, 34]])], null);
  assert.equal(m.get('e0:0'), 'da-xay');
  assert.equal(m.get('e0:1'), 'chua-xay');
});

test('OSM phủ [0,400] (40%) → chua-xay; phủ [0,600] → da-xay', () => {
  const { edges, lanes } = setup();
  assert.equal(markBuilt(edges, lanes, [way([[0, 34], [400, 34]])], null).get('e0:0'), 'chua-xay');
  assert.equal(markBuilt(edges, lanes, [way([[0, 34], [600, 34]])], null).get('e0:0'), 'da-xay');
});

test('OSM way lệch hướng 30° → không khớp', () => {
  const { edges, lanes } = setup();
  const t = Math.tan(30 * Math.PI / 180);
  const m = markBuilt(edges, lanes, [way([[0, 32.25], [1000, 32.25 + 1000 * t]])], null);
  assert.equal(m.get('e0:0'), 'chua-xay');
});

test('highway=construction khớp như đường thường; footway không tính', () => {
  const { edges, lanes } = setup();
  assert.equal(markBuilt(edges, lanes, [way([[0, 34], [1000, 34]], 'construction')], null).get('e0:0'), 'da-xay');
  assert.equal(markBuilt(edges, lanes, [way([[0, 34], [1000, 34]], 'footway')], null).get('e0:0'), 'chua-xay');
});

test('hienTrang.duong tim 0 lech [-40,-20] bo → lòng −32,25 bo dù có OSM; lòng kia giữ nguyên', () => {
  const { edges, lanes } = setup();
  const osm = [way([[0, 34], [1000, 34]]), way([[0, -34], [1000, -34]], 'primary', 'w2')];
  const m = markBuilt(edges, lanes, osm, { duong: [{ tim: 0, lech: [-40, -20], trangThai: 'bo' }] });
  assert.equal(m.get('e0:1'), 'bo');
  assert.equal(m.get('e0:0'), 'da-xay');
});

test('hienTrang.duong: lech đảo thứ tự vẫn khớp; thiếu lech = mọi lòng của tim; giá trị lạ bỏ qua; mục sau đè mục trước', () => {
  const { edges, lanes } = setup();
  let m = markBuilt(edges, lanes, [], { duong: [{ tim: 0, lech: [-20, -40], trangThai: 'da-xay' }] });
  assert.equal(m.get('e0:1'), 'da-xay');
  assert.equal(m.get('e0:0'), 'chua-xay');
  m = markBuilt(edges, lanes, [], { duong: [{ tim: 0, trangThai: 'bo' }] });
  assert.equal(m.get('e0:0'), 'bo');
  assert.equal(m.get('e0:1'), 'bo');
  m = markBuilt(edges, lanes, [], { duong: [{ tim: 0, trangThai: 'xyz' }] });
  assert.equal(m.get('e0:0'), 'chua-xay');
  m = markBuilt(edges, lanes, [], { duong: [{ tim: 0, trangThai: 'bo' }, { tim: 0, lech: [30, 40], trangThai: 'da-xay' }] });
  assert.equal(m.get('e0:0'), 'da-xay');
  assert.equal(m.get('e0:1'), 'bo');
  // tim khác không bị ảnh hưởng
  m = markBuilt(edges, lanes, [], { duong: [{ tim: 5, trangThai: 'bo' }] });
  assert.equal(m.get('e0:0'), 'chua-xay');
});

test('hienTrang undefined / null / thiếu duong → không ném', () => {
  const { edges, lanes } = setup();
  for (const h of [undefined, null, {}, { dai: [] }]) {
    assert.equal(markBuilt(edges, lanes, [], h).get('e0:0'), 'chua-xay');
  }
});

test('osmLines null/undefined → mọi lòng da-xay (hienTrang vẫn áp); [] → chua-xay hết', () => {
  const { edges, lanes } = setup();
  for (const o of [null, undefined]) {
    const m = markBuilt(edges, lanes, o, null);
    assert.equal(m.get('e0:0'), 'da-xay');
    assert.equal(m.get('e0:1'), 'da-xay');
  }
  assert.equal(markBuilt(edges, lanes, null, { duong: [{ tim: 0, lech: [-40, -20], trangThai: 'bo' }] }).get('e0:1'), 'bo');
  const m = markBuilt(edges, lanes, [], null);
  assert.equal(m.get('e0:0'), 'chua-xay');
  assert.equal(m.get('e0:1'), 'chua-xay');
});

test('OSM way một chiều chạy ngược hướng lòng vẫn khớp', () => {
  const { edges, lanes } = setup();
  const m = markBuilt(edges, lanes, [way([[1000, 34], [0, 34]], 'primary', 'w', true)], null);
  assert.equal(m.get('e0:0'), 'da-xay');
});

test('cạnh không có lòng → không khoá, không ném; cạnh ngắn < 5 m dùng điểm giữa', () => {
  const e0 = edge('e0'), e1 = edge('e1', 1, [[0, 100], [3, 100]]);
  const lanes = new Map([[e1.id, [lane('e1', 0, 6)]]]);
  const m = markBuilt([e0, e1], lanes, [way([[-10, 100], [20, 100]])], null);
  assert.deepEqual([...m.keys()], ['e1:0']);
  assert.equal(m.get('e1:0'), 'da-xay');
});

test('mỗi cạnh có trạng thái riêng theo OSM dọc cạnh đó', () => {
  const e0 = edge('e0', 0, [[0, 0], [500, 0]]), e1 = edge('e1', 0, [[500, 0], [1000, 0]]);
  const lanes = new Map([['e0', [lane('e0', 0, 10)]], ['e1', [lane('e1', 0, 10)]]]);
  const m = markBuilt([e0, e1], lanes, [way([[0, 0], [500, 0]])], null);
  assert.equal(m.get('e0:0'), 'da-xay');
  assert.equal(m.get('e1:0'), 'chua-xay');
});

test('hiệu năng: 100 cạnh × 400 way OSM', () => {
  const edges = [], lanes = new Map(), osm = [];
  for (let i = 0; i < 100; i++) {
    const y = (i % 10) * 300, x = Math.floor(i / 10) * 600;
    const e = edge('e' + i, i, [[x, y], [x + 250, y + 20], [x + 500, y]]);
    edges.push(e);
    lanes.set(e.id, [lane(e.id, 20), lane(e.id, -20)]);
  }
  for (let i = 0; i < 400; i++) {
    const y = (i % 40) * 75, x = Math.floor(i / 40) * 550;
    const pts = [];
    for (let k = 0; k < 15; k++) pts.push([x + k * 40, y + (k % 2) * 5]);
    osm.push(way(pts, 'residential', 'w' + i));
  }
  const t0 = performance.now();
  const m = markBuilt(edges, lanes, osm, null);
  const m2 = markBuilt(edges, lanes, osm, { duong: [] });
  osmOutside(osm, edges, lanes);
  const dt = performance.now() - t0;
  assert.equal(m.size, 200);
  assert.equal(m2.size, 200);
  assert.ok(dt < 1500, `chậm: ${dt} ms`);
});

// ---------------------------------------------------------------- osmOutside
test('osmOutside: way cắt ngang ra ngoài 500 m → giữ; trùng hành lang → bỏ; footway → bỏ', () => {
  const { edges, lanes } = setup();
  const cross = way([[500, -500], [500, 500]], 'secondary', 'cross');
  const along = way([[0, 34], [1000, 34]], 'primary', 'along');
  const foot = way([[500, -500], [500, 500]], 'footway', 'foot');
  const out = osmOutside([along, cross, foot], edges, lanes);
  assert.deepEqual(out.map(w => w.id), ['cross']);
  assert.equal(out[0], cross);
});

test('osmOutside: osmLines null → []; highway *_link và construction được giữ khi ở ngoài', () => {
  const { edges, lanes } = setup();
  assert.deepEqual(osmOutside(null, edges, lanes), []);
  const a = way([[0, 800], [1000, 800]], 'motorway_link', 'a');
  const b = way([[0, 800], [1000, 800]], 'construction', 'b');
  const c = way([[0, 800], [1000, 800]], 'service', 'c');
  assert.deepEqual(osmOutside([a, b, c], edges, lanes).map(w => w.id), ['a', 'b']);
});

test('osmOutside: cạnh không lòng dùng logioi/2 (+5) hoặc 10 (+5) làm hành lang', () => {
  const e = edge('e0', 0, [[0, 0], [1000, 0]], null);
  const lanes = new Map();
  const near = way([[0, 12], [1000, 12]], 'primary', 'near');
  const far = way([[0, 20], [1000, 20]], 'primary', 'far');
  assert.deepEqual(osmOutside([near, far], [e], lanes).map(w => w.id), ['far']);
});
