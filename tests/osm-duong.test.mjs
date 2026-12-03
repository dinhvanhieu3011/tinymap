import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { osmQuery, osmToFeatures, bboxDuAn } from '../scripts/saban/lib.mjs';
import { taiOsmDuong } from '../scripts/saban/osm-duong.mjs';
import { makeEllipsoidProjection } from '../src/saban/proj.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/saban/du-an/mau', import.meta.url));
const tmpDirs = [];
after(() => { for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true }); });

function tmpCopy() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'saban-osm-'));
  tmpDirs.push(d);
  fs.cpSync(FIXTURE, d, { recursive: true });
  return d;
}
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

const OSM = {
  elements: [
    {
      type: 'way', id: 11, tags: { highway: 'primary', oneway: 'yes', name: 'Trục A', lanes: '4', surface: 'asphalt' },
      geometry: [{ lat: 20.975, lon: 106.809 }, { lat: 20.975, lon: 106.811 }],
    },
    {
      type: 'way', id: 12, tags: { highway: 'service', construction: 'yes', surface: 'dirt' },
      geometry: [{ lat: 20.974, lon: 106.809 }, { lat: 20.974, lon: 106.810 }, { lat: 20.974, lon: 106.811 }],
    },
  ],
};
const okFetch = (calls = []) => async (url, opts) => {
  calls.push({ url, opts });
  return { ok: true, status: 200, json: async () => OSM };
};
const MIR = [{ name: 'a', url: 'http://a.invalid/x' }, { name: 'b', url: 'http://b.invalid/x' }];

test('osmQuery: Overpass QL đúng khuôn', () => {
  assert.equal(osmQuery([1, 2, 3, 4]), '[out:json][timeout:90];way["highway"](1,2,3,4);out tags geom;');
});

test('osmToFeatures: LineString [lon,lat], properties chỉ giữ khóa cho phép', () => {
  const fs2 = osmToFeatures(OSM);
  assert.equal(fs2.length, 2);
  assert.equal(fs2[0].type, 'Feature');
  assert.deepEqual(fs2[0].geometry, { type: 'LineString', coordinates: [[106.809, 20.975], [106.811, 20.975]] });
  assert.deepEqual(fs2[0].properties, { id: 11, highway: 'primary', name: 'Trục A', oneway: 'yes', lanes: '4' });
  assert.ok(!('surface' in fs2[0].properties) && !('surface' in fs2[1].properties));
  assert.equal(fs2[1].properties.construction, 'yes');
  assert.equal(fs2[1].geometry.coordinates.length, 3);
});

test('osmToFeatures: bỏ phần tử không phải way / thiếu hình học', () => {
  const r = osmToFeatures({ elements: [{ type: 'node', id: 1 }, { type: 'way', id: 2, tags: { highway: 'x' } }, { type: 'way', id: 3, tags: {}, geometry: [{ lat: 1, lon: 1 }] }] });
  assert.equal(r.length, 0);
});

test('bboxDuAn: chứa mọi đỉnh lô, nới ≥ 300 m mỗi phía', () => {
  const nen = readJson(path.join(FIXTURE, 'nen.json'));
  const { lo } = readJson(path.join(FIXTURE, 'lo.json'));
  const [s, w, n, e] = bboxDuAn(nen, lo);
  const pj = makeEllipsoidProjection((s + n) / 2, (w + e) / 2);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const visit = (c) => {
    if (typeof c[0] === 'number') {
      const [x, y] = pj.toXY(c[0], c[1]);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    } else c.forEach(visit);
  };
  for (const l of lo) visit(l.geom.coordinates);
  visit(nen.ranh.coordinates);
  const [bw, bs] = pj.toXY(w, s), [be, bn] = pj.toXY(e, n);
  assert.ok(x0 - bw >= 299.9, `tây ${x0 - bw}`);
  assert.ok(be - x1 >= 299.9, `đông ${be - x1}`);
  assert.ok(y0 - bs >= 299.9, `nam ${y0 - bs}`);
  assert.ok(bn - y1 >= 299.9, `bắc ${bn - y1}`);
});

test('taiOsmDuong: ghi nen.osmDuong, giữ khóa cũ, chép hienTrang, gửi User-Agent', async () => {
  const dir = tmpCopy();
  const truoc = readJson(path.join(dir, 'nen.json'));
  const hienTrang = { dai: [{ tim: 0, loai: 'nuoc', lech: [-26, 26] }], duong: [] };
  const calls = [];
  const r = await taiOsmDuong({ duAnDir: dir, cfg: { hienTrang }, fetchImpl: okFetch(calls), mirrors: MIR });
  assert.deepEqual(r, { soDuong: 2 });
  const sau = readJson(path.join(dir, 'nen.json'));
  assert.equal(sau.osmDuong.type, 'FeatureCollection');
  assert.equal(sau.osmDuong.features.length, 2);
  for (const k of Object.keys(truoc)) assert.equal(JSON.stringify(sau[k]), JSON.stringify(truoc[k]), k);
  assert.deepEqual(readJson(path.join(dir, 'du-an.json')).hienTrang, hienTrang);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.headers['User-Agent'], 'tinymap-saban');
  assert.ok(decodeURIComponent(calls[0].opts.body).includes('way["highway"]'));
  assert.deepEqual(fs.readdirSync(dir).filter(n => n.includes('.tmp')), []);
});

test('taiOsmDuong: không cfg.hienTrang → du-an.json không đổi', async () => {
  const dir = tmpCopy();
  const truoc = fs.readFileSync(path.join(dir, 'du-an.json'), 'utf8');
  await taiOsmDuong({ duAnDir: dir, cfg: {}, fetchImpl: okFetch(), mirrors: MIR });
  assert.equal(fs.readFileSync(path.join(dir, 'du-an.json'), 'utf8'), truoc);
});

test('taiOsmDuong: máy đầu ném, máy hai trả JSON → vẫn thành công', async () => {
  const dir = tmpCopy();
  const urls = [];
  const fetchImpl = async (url, opts) => {
    urls.push(url);
    if (url === MIR[0].url) throw new Error('mạng hỏng');
    return okFetch()(url, opts);
  };
  const r = await taiOsmDuong({ duAnDir: dir, cfg: {}, fetchImpl, mirrors: MIR });
  assert.equal(r.soDuong, 2);
  assert.deepEqual(urls, [MIR[0].url, MIR[1].url]);
});

test('taiOsmDuong: mọi máy hỏng → Error có "Overpass", nen.json không đổi', async () => {
  const dir = tmpCopy();
  const truoc = fs.readFileSync(path.join(dir, 'nen.json'), 'utf8');
  const fetchImpl = async (url) => (url === MIR[0].url ? { ok: false, status: 502, json: async () => ({}) } : Promise.reject(new Error('chết')));
  await assert.rejects(taiOsmDuong({ duAnDir: dir, cfg: { hienTrang: { dai: [], duong: [] } }, fetchImpl, mirrors: MIR }), /Overpass/);
  assert.equal(fs.readFileSync(path.join(dir, 'nen.json'), 'utf8'), truoc);
  assert.equal(readJson(path.join(dir, 'du-an.json')).hienTrang, undefined);
});
