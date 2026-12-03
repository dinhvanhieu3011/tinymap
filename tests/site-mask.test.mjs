// Vùng được phép đặt cây/đèn sinh tự động trên sa bàn (src/saban/site-mask.js) + buildEngineModel.siteOk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { makeSiteMask, polygonsXY } from '../src/saban/site-mask.js';
import { buildEngineModel } from '../src/saban/engine-model.js';
import { placeTrees } from '../src/scene/builders.js';
import { pointInPolygon, distToSegment } from '../src/geo.js';

const sq = (x0, y0, x1, y1) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]];

test('makeSiteMask: trong ranh + trong lô (±6 m) → được; ngoài ranh quá 5 m → không; dải ven đường 15 m → được', () => {
  const ok = makeSiteMask({
    ranh: [sq(0, 0, 1000, 1000)],
    lots: [sq(100, 100, 400, 400)],
    roads: [{ pts: [[0, 500], [1000, 500]], width: 20 }],
  });
  assert.equal(ok(200, 200), true, 'trong lô');
  assert.equal(ok(600, 200), false, 'trong ranh, ngoài lô, xa đường');
  assert.equal(ok(405, 200), true, 'cách mép lô 5 m (bờ/khe giữa lô, ≤ 6 m)');
  assert.equal(ok(410, 200), false, 'cách mép lô 10 m');
  assert.equal(ok(600, 524), true, 'cách tim 24 m ≤ 10 + 15');
  assert.equal(ok(600, 526), false, 'cách tim 26 m > 25');
  assert.equal(ok(1003, 500), true, 'ngoài ranh 3 m (dung sai 5 m), trên đường');
  assert.equal(ok(1010, 500), false, 'ngoài ranh 10 m');
  assert.equal(ok(-300, -300), false);
  // không ranh: không giới hạn
  assert.equal(makeSiteMask({})(5e5, 5e5), true);
});

test('polygonsXY: MultiPolygon lon/lat → mét qua proj', () => {
  const proj = { toXY: (lo, la) => [lo * 10, la * 10] };
  const p = polygonsXY({ type: 'MultiPolygon', coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 0]]], [[[2, 2], [3, 2], [3, 3], [2, 2]]]] }, proj);
  assert.equal(p.length, 2);
  assert.deepEqual(p[1][0][1], [30, 20]);
});

// Dữ liệu mẫu (fixture) + một bờ nước và một đường NẰM NGOÀI ranh: bộ dựng OSM trồng cây dọc chúng (vùng dựng = bao lồi nới 80 m);
// sau lọc siteOk: không cây nào ngoài ranh + 5 m.
const FIX = fileURLToPath(new URL('./fixtures/saban/du-an/mau/', import.meta.url));
test('buildEngineModel.siteOk: không cây nào ngoài ranh (+5 m) — kể cả bờ nước/đường ngoài khu', async () => {
  const r = async f => JSON.parse(await fs.readFile(FIX + f, 'utf8'));
  const duAn = await r('du-an.json'), lo = await r('lo.json'), nen = await r('nen.json');
  const canh = { duAn: { ...duAn, id: 'mau' }, lo: lo.lo ?? lo, nen: structuredClone(nen), congTrinh: [], thuVien: [] };
  const M0 = buildEngineModel(canh, { density: 0.9 });
  // vật thể ngoài ranh trong vùng dựng: hồ nhỏ ở góc ngoài
  const ranhXY = polygonsXY(nen.ranh, M0.proj);
  let far = M0.areaRing[0], fd = -1;
  for (const q of M0.areaRing) {
    const d = Math.min(...ranhXY.flatMap(p => p[0].map((a, i, R) => distToSegment(q[0], q[1], a[0], a[1], R[(i + 1) % R.length][0], R[(i + 1) % R.length][1]))));
    if (d > fd && !ranhXY.some(p => pointInPolygon(q[0], q[1], p))) { fd = d; far = q; }
  }
  assert.ok(fd > 40, `có góc vùng dựng xa ranh (${fd.toFixed(0)} m)`);
  // hồ 30×30 m lùi vào trong vùng dựng 25 m từ góc đó
  const c = [far[0] * 0.97, far[1] * 0.97];
  const ll = (x, y) => M0.proj.toLL(x, y);
  const pond = [[c[0] - 15, c[1] - 15], [c[0] + 15, c[1] - 15], [c[0] + 15, c[1] + 15], [c[0] - 15, c[1] + 15], [c[0] - 15, c[1] - 15]].map(([x, y]) => ll(x, y));
  canh.nen.nuoc = { type: 'FeatureCollection', features: [...(nen.nuoc?.features || []), { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [pond] } }] };
  const M = buildEngineModel(canh, { density: 0.9 });
  assert.equal(typeof M.siteOk, 'function');
  const raw = placeTrees({ osm: M.osm, buildings: M.buildings, areaRing: M.areaRing, seed: M.seed, density: 0.9, yardOk: M.yardOk });
  const outside = t => !ranhXY.some(p => pointInPolygon(t.x, t.y, p)) && Math.min(...ranhXY.flatMap(p => p[0].map((a, i, R) => distToSegment(t.x, t.y, a[0], a[1], R[(i + 1) % R.length][0], R[(i + 1) % R.length][1])))) > 5;
  assert.ok(raw.some(outside), 'chưa lọc: có cây ngoài ranh (bờ hồ ngoài khu) — điều kiện thử có thật');
  const kept = raw.filter(t => M.siteOk(t.x, t.y));
  assert.equal(kept.filter(outside).length, 0, 'sau lọc: không cây ngoài ranh + 5 m');
  const inside = raw.filter(t => !outside(t)).length;
  assert.ok(kept.length > inside * 0.5, `vẫn còn phần lớn cây trong khu (${kept.length} / ${inside} trong ranh, ${raw.length} tổng)`);
});
