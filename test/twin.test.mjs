import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planId, mergeReimport, openStore } from '../src/twin/store.js';
import { makeSim, GRID_EF, QCVN40, MANDATORY_T, MANDATORY_TOE, TOE_PER_MWH, isMandatory } from '../src/twin/sim.js';
import { fromGeoJSON } from '../src/landuse.js';

const phuha = JSON.parse(readFileSync(new URL('../src/assets/phuha.json', import.meta.url), 'utf8'));
const key = f => String(f.properties.kyhieu).trim();

test('planId', () => {
  assert.equal(planId('PhuHa_v2.zip'), 'phuha');
  assert.equal(planId('Phú Hà (3).zip'), 'phuha');
});

test('reimport keeps edits of surviving lots', () => {
  const old = { id: 'phuha', keyField: 'kyhieu', features: phuha.landuse, overrides: { 'CN-01': { status: 'built' }, 'CN-02': { company: 'X' } } };
  const feats = phuha.landuse.filter(f => key(f) !== 'CN-02');
  const r = mergeReimport(old, feats, 'kyhieu', 'phuha');
  assert.ok('CN-01' in r.rec.overrides);
  assert.ok(!('CN-02' in r.rec.overrides));
  assert.equal(r.kept, 1);
  assert.equal(r.dropped, 1);
  assert.equal(r.replaced, 48);
  assert.equal(r.rec.features, feats);
});

test('missing key field keeps old record', () => {
  const feats = phuha.landuse.map(f => ({ ...f, properties: { x: 1 } }));
  assert.throws(() => mergeReimport(null, feats, "kyhieu", "phuha"), { message: 'Thiếu cột mã lô: kyhieu' });
});

test('store falls back to memory', async () => {
  globalThis.indexedDB = undefined;
  const s = await openStore();
  assert.equal(s.persistent, false);
  const rec = { id: 'a', name: 'A', overrides: {} };
  await s.put(rec);
  assert.deepEqual(await s.get('a'), rec);
  assert.equal((await s.list()).length, 1);
  await s.del('a');
  assert.equal(await s.get('a'), undefined);
});

test('reimport without old record uses given id', () => {
  const r = mergeReimport(null, phuha.landuse, 'kyhieu', 'phuha');
  assert.equal(r.rec.id, 'phuha');
});

// ---------------- giả lập số liệu (sim.js) ----------------
const infra = JSON.parse(readFileSync(new URL('../src/assets/phuha-hatang.json', import.meta.url), 'utf8'));
const planFeatures = fromGeoJSON('phuha', phuha.landuse, phuha.roads).features;
const mk = (extra = {}) => makeSim({ features: planFeatures, keyField: 'kyhieu', overrides: {}, infra, seed: 'phuha', lat: 20.81, lon: 105.865, ...extra });
const vn = (h, m = 0) => Date.UTC(2026, 5, 15, h - 7, m); // giờ VN (UTC+7) -> UTC ms

test('sim deterministic', () => {
  const a = mk(), b = mk();
  for (const t of [vn(2), vn(7, 30), vn(13, 17), vn(22)]) assert.deepEqual(a.snapshot(t), b.snapshot(t));
  assert.notDeepEqual(a.snapshot(vn(9)), mk({ seed: 'khac' }).snapshot(vn(9)));
});

test('sim occupancy plausible', () => {
  const s = mk().snapshot(vn(10));
  assert.ok(s.lease.occupancyPct >= 60 && s.lease.occupancyPct <= 75, String(s.lease.occupancyPct));
  const lots = mk().lots, cn = lots.filter(l => l.key.startsWith('CN'));
  const occ = cn.filter(l => ['signed', 'building', 'operating'].includes(l.status)).reduce((x, l) => x + l.areaHa, 0);
  const pct = 100 * occ / cn.reduce((x, l) => x + l.areaHa, 0);
  assert.ok(pct >= 65 && pct <= 72, String(pct));
  assert.ok(lots.filter(l => !l.leasable).every(l => l.status === null));
  assert.ok(lots.some(l => l.leasable && l.key.startsWith('DV')));
});

test('sim edit to vacant zeros lot', () => {
  const sim = mk(), t = vn(10);
  const lot = sim.lots.find(l => l.status === 'operating');
  const before = sim.snapshot(t);
  assert.ok(before.lots[lot.key].powerMW > 0 && before.lots[lot.key].workers > 0);
  sim.setOverride(lot.key, { status: 'vacant' });
  const after = sim.snapshot(t);
  assert.deepEqual(after.lots[lot.key], { powerMW: 0, workers: 0, co2tDay: 0, status: 'vacant' });
  assert.ok(Math.abs(before.power.totalMW - after.power.totalMW - before.lots[lot.key].powerMW) < 1e-9);
  assert.equal(sim.lots.find(l => l.key === lot.key).company, null);
});

test('sim override wins: company and building rules', () => {
  const sim = mk(), t = vn(10), lot = sim.lots.find(l => l.status === 'vacant' && l.leasable);
  sim.setOverride(lot.key, { status: 'building', company: 'Công ty TNHH Thử Nghiệm Việt Nam' });
  const l = sim.lots.find(x => x.key === lot.key), s = sim.snapshot(t).lots[lot.key];
  assert.equal(l.company, 'Công ty TNHH Thử Nghiệm Việt Nam');
  assert.ok(s.powerMW > 0 && s.workers >= 30 && s.workers <= 120 && s.co2tDay === 0);
});

test('sim night solar zero', () => {
  const sim = mk();
  assert.equal(sim.snapshot(vn(2)).power.solarMW, 0);
  assert.ok(sim.snapshot(vn(12)).power.solarMW > 0);
});

test('sim 24h sanity', () => {
  const sim = mk(), snaps = [];
  for (let m = 0; m < 1440; m += 10) snaps.push(sim.snapshot(vn(0, m)));
  const nums = (o, p = '') => Object.entries(o).flatMap(([k, v]) => typeof v === 'number' ? [[p + k, v]] : v && typeof v === 'object' && !Array.isArray(v) ? nums(v, p + k + '.') : []);
  for (const s of snaps) for (const [k, v] of nums(s)) assert.ok(Number.isFinite(v) && v >= 0, k + '=' + v);
  for (const s of snaps) assert.ok(s.water.wwtp.pH >= 5.5 && s.water.wwtp.pH <= 9);
  const over = snaps.filter(s => s.water.wwtp.COD > QCVN40.COD).length;
  assert.ok(over >= 1 && over < snaps.length / 4, 'over=' + over);
  assert.ok(snaps.every(s => s.water.wwtp.COD > 90 && s.water.wwtp.COD < 220));
  assert.ok(snaps[45].traffic.vehPerH > snaps[12].traffic.vehPerH);
  assert.ok(snaps[45].hour === 7.5);
});

test('sim scope2 equals power', () => {
  const sim = mk(), t = vn(15, 40);
  let mwh = 0, prev = sim.snapshot(vn(0)).power.totalMW;
  for (let m = 10; m <= 940; m += 10) { const p = sim.snapshot(vn(0, m)).power.totalMW; mwh += (prev + p) / 2 / 6; prev = p; }
  const g = sim.snapshot(t).ghg;
  assert.ok(Math.abs(g.scope2 - mwh * GRID_EF) / (mwh * GRID_EF) < 0.01, `${g.scope2} vs ${mwh * GRID_EF}`);
  assert.ok(g.todayT >= g.scope1 + g.scope2 && g.solarAvoidedT > 0);
});

test('sim mandatory + deadline + constants', () => {
  const sim = mk(), s = sim.snapshot(vn(10));
  assert.ok(s.ghg.mandatory.length > 0 && s.ghg.mandatory.every(k => sim.lots.find(l => l.key === k).status === 'operating'));
  // nhánh toe của Phú Hà không với tới được (CO2 luôn chạm ngưỡng trước) nên kiểm riêng ở test isMandatory
  for (const l of sim.lots.filter(x => x.status === 'operating')) {
    const big = s.lots[l.key].co2tDay * 365 >= MANDATORY_T;
    assert.equal(s.ghg.mandatory.includes(l.key), big, l.key);
  }
  assert.equal(MANDATORY_T, 3000);
  assert.equal(MANDATORY_TOE, 1000);
  assert.equal(makeSim({ features: planFeatures, keyField: 'kyhieu', overrides: {}, infra, seed: 'x', lat: 20.81, lon: 105.865 }).snapshot(Date.UTC(2026, 2, 30, 5)).ghg.daysToDeadline, 1);
  assert.equal(mk().snapshot(Date.UTC(2026, 3, 1, 5)).ghg.daysToDeadline, 364);
  assert.equal(s.power.tba.length, 4);
  assert.equal(s.security.camerasTotal, 12);
});

test('sim isMandatory predicate (toe branch) + lots are copies', () => {
  assert.equal(GRID_EF, 0.66);
  assert.equal(TOE_PER_MWH, 0.1543);
  const mwh = MANDATORY_TOE / TOE_PER_MWH; // ≈ 6481 MWh/năm
  assert.ok(isMandatory(0, mwh + 1) && !isMandatory(0, mwh - 1)); // chỉ nhánh toe
  assert.ok(isMandatory(MANDATORY_T, 0) && !isMandatory(MANDATORY_T - 1, 0)); // chỉ nhánh CO2
  const sim = mk();
  sim.lots[0].status = 'hacked';
  assert.notEqual(sim.lots[0].status, 'hacked');
});

// ---------------- dòng sự kiện (events.js) ----------------
import { diffEvents, eventsBetween } from '../src/twin/events.js';

// Snapshot giả tối thiểu, mọi thứ bình thường; `x` ghi đè từng nhánh
const fake = (t, x = {}) => ({
  t,
  power: { tba: [{ id: 'TBA-02', name: 'T2', loadPct: 50 }] },
  water: { wwtp: { COD: 100, BOD5: 30, TSS: 60, pH: 7 } },
  traffic: { gateWaitMin: 3 },
  security: { offline: [], smoke: [] },
  ghg: { mandatory: [] },
  lots: { 'CN-12': { status: 'building' } },
  ...x,
});
const wq = o => ({ water: { wwtp: { COD: 100, BOD5: 30, TSS: 60, pH: 7, ...o } } });

test('COD crossing makes one red event', () => {
  const a = fake(0, wq({ COD: 140 })), b = fake(60000, wq({ COD: 160 })), c = fake(120000, wq({ COD: 165 }));
  const ev = diffEvents(a, b);
  assert.equal(ev.length, 1);
  assert.deepEqual([ev[0].level, ev[0].kind, ev[0].state, ev[0].at.site], ['red', 'wwtp', 'new', 'xlnt']);
  assert.equal(ev[0].id, 'wwtp:xlnt:1');
  assert.equal(diffEvents(b, c).length, 0);
  assert.equal(diffEvents(null, b).length, 1);
});

test('other event kinds', () => {
  const p = fake(0);
  const c = fake(60000, {
    power: { tba: [{ id: 'TBA-02', name: 'T2', loadPct: 87 }] },
    traffic: { gateWaitMin: 12 },
    security: { offline: ['C-07'], smoke: ['CN-04'] },
    ghg: { mandatory: ['CN-05'] },
    lots: { 'CN-12': { status: 'signed' } },
    ...wq({ pH: 4 }),
  });
  const byKind = Object.fromEntries(diffEvents(p, c).map(e => [e.kind, e]));
  assert.deepEqual(Object.keys(byKind).sort(), ['camera', 'gate', 'lot-signed', 'mandatory', 'smoke', 'tba', 'wwtp']);
  assert.equal(byKind.tba.at.site, 'TBA-02');
  assert.equal(byKind.tba.level, 'amber');
  assert.equal(byKind.camera.at.site, 'C-07');
  assert.equal(byKind.smoke.at.lot, 'CN-04');
  assert.equal(byKind.gate.level, 'amber');
  assert.equal(byKind['lot-signed'].level, 'green');
  assert.equal(byKind['lot-signed'].text, 'Lô CN-12 ký hợp đồng');
  assert.equal(byKind.mandatory.level, 'amber');
  assert.equal(diffEvents(c, c).length, 0);
});

test('eventsBetween 24h Phu Ha', () => {
  const ev = eventsBetween(mk(), vn(0), vn(24));
  assert.ok(ev.length >= 5 && ev.length <= 200, `n=${ev.length}`);
  assert.equal(new Set(ev.map(e => e.id)).size, ev.length);
});

import { categorize, planLandUse } from '../src/landuse.js';
import { makeProjection, ensureCCW } from '../src/geo.js';
import { parseOSM } from '../src/osm.js';
import { HOUSE_TEMPLATES, TREE_TEMPLATES, defaultCatalog, resolveLot } from '../src/twin/catalog.js';

// dựng Phú Hà trong Node như main.js buildScene
const phPlan = (() => {
  const lu = fromGeoJSON(phuha.name, phuha.landuse, phuha.roads);
  const ring = phuha.boundary.coordinates[0][0];
  const proj = makeProjection(ring.reduce((s, p) => s + p[1], 0) / ring.length, ring.reduce((s, p) => s + p[0], 0) / ring.length);
  const areaRing = ensureCCW(ring.map(p => proj.toXY(p[0], p[1])));
  const parcels = lu.features.map(f => ({ rings: f.rings, cat: categorize(f.properties, 'phanloai'), label: String(f.properties.kyhieu), props: f.properties }));
  return extra => planLandUse({ parcels, proj, areaRing, osm: parseOSM({ elements: [] }, proj, areaRing), realBuildings: [], seed: 7, density: 0.7, roadLines: lu.roadLines, ...extra });
})();
const geom = o => JSON.stringify([o.buildings.map(b => [b.rings, b.height, b.levels, b.color, b.roofColor, b.roofShape, b.seed]), o.edgeTrees.map(t => [t.x, t.y]), o.greens.length, o.parked.length]);

test('no overrides unchanged', () => {
  const a = phPlan({}), b = phPlan({ overrides: {}, catalog: defaultCatalog() });
  assert.equal(a.buildings.length, 229); // số nhà Phú Hà trước Task 4
  assert.equal(b.buildings.length, a.buildings.length);
  assert.equal(b.buildings[0].height, a.buildings[0].height);
  assert.equal(geom(b), geom(a));
  assert.ok(a.edgeTrees.every(t => !('species' in t)));
});

test('levels override', () => {
  const o = phPlan({ overrides: { 'CN-01': { levels: 6 } } });
  const xs = o.buildings.filter(b => b.lot === 'CN-01' && b.kind === 'factory');
  assert.ok(xs.length > 0);
  for (const b of xs) assert.equal(b.levels, 6);
  assert.ok(o.buildings.filter(b => b.lot === 'CN-02' && b.kind === 'factory').every(b => b.levels === 1));
});

test('tree species', () => {
  const o = phPlan({ overrides: { 'CN-01': { tree: 'phuong' } } });
  const ts = o.edgeTrees.filter(t => t.lot === 'CN-01');
  assert.ok(ts.length > 0);
  for (const t of ts) assert.equal(t.species, 'phuong');
  assert.ok(o.edgeTrees.filter(t => t.lot !== 'CN-01').every(t => !t.species));
});

test('house template changes lot only', () => {
  const a = phPlan({}), o = phPlan({ overrides: { 'CN-01': { house: 'kho' } } });
  const xs = o.buildings.filter(b => b.lot === 'CN-01' && b.kind === 'warehouse');
  assert.ok(xs.length > 0);
  for (const b of xs) { assert.equal(b.color, HOUSE_TEMPLATES.kho.wall); assert.equal(b.roofColor, HOUSE_TEMPLATES.kho.roof); }
  const other = x => JSON.stringify(x.buildings.filter(b => b.lot !== 'CN-01').map(b => [b.rings, b.height, b.color]));
  assert.equal(other(o), other(a));
});

test('catalog ids + resolveLot', () => {
  assert.deepEqual(Object.keys(HOUSE_TEMPLATES).sort(), ['dich-vu', 'dieu-hanh', 'kho', 'tram-ky-thuat', 'xuong-mai-ton']);
  assert.deepEqual(Object.keys(TREE_TEMPLATES).sort(), ['bang-lang', 'cao', 'cau', 'doi', 'keo', 'phuong', 'sao-den', 'tron']);
  assert.deepEqual(resolveLot('industrial', null, null), { house: null, tree: null, levels: null });
  assert.deepEqual(resolveLot('industrial', { house: 'xuong-mai-ton' }, null).house, null); // trùng mặc định = giữ cách dựng sẵn
  assert.equal(resolveLot('industrial', { house: 'kho', levels: 4, tree: 'keo' }, null).house, HOUSE_TEMPLATES.kho);
  assert.equal(resolveLot('industrial', { levels: 4 }, null).levels, 4);
  assert.equal(resolveLot('industrial', { levels: -2 }, null).levels, null);
  assert.equal(resolveLot('industrial', { tree: 'nope' }, null).tree, null);
  const cat = { byCat: { industrial: { house: 'kho', tree: 'sao-den' } }, images: {} };
  assert.equal(resolveLot('industrial', null, cat).house, HOUSE_TEMPLATES.kho);
  assert.equal(resolveLot('industrial', null, cat).tree, TREE_TEMPLATES['sao-den']);
});

test('buildTrees honors species', async () => {
  const { buildTrees } = await import('../src/scene/builders.js');
  const [round, , tall] = buildTrees([{ x: 0, y: 0, s: 1, kind: 'street', species: 'phuong' }, { x: 5, y: 0, s: 1, kind: 'street', species: 'sao-den' }], 1);
  assert.equal(round.count, 1); assert.equal(tall.count, 1);
  const c = [0, 0, 0]; round.instanceColor.array.slice(0, 3).forEach((v, i) => (c[i] = v));
  assert.ok(c[0] > c[1] && c[0] > c[2], 'phượng màu đỏ');
});

// ---------------- chế độ twin (index.js, phuha-twin.json) ----------------
test('phuha-twin.json: sites nằm trong ranh, camera dùng được cho sim', async () => {
  const { pointInPolygon } = await import('../src/geo.js');
  const sites = JSON.parse(readFileSync(new URL('../src/assets/phuha-twin.json', import.meta.url), 'utf8'));
  const b = phuha.boundary, rings = b.type === 'MultiPolygon' ? b.coordinates[0] : b.coordinates;
  assert.equal(sites.title, 'KCN PHÚ HÀ · DIGITAL TWIN');
  for (const o of [...sites.gates, ...sites.cameras, ...sites.parking]) assert.ok(pointInPolygon(o.c[0], o.c[1], rings), o.id);
  const lots = new Set(phuha.landuse.map(key));
  for (const s of sites.smoke) assert.ok(lots.has(s.lot), s.lot);
  const snap = mk({ sites }).snapshot(Date.UTC(2026, 5, 1, 3));
  assert.equal(snap.security.camerasTotal, sites.cameras.length);
});

test('weatherLine: lưu lần lấy được, mất mạng thì hiện bản lưu kèm giờ', async () => {
  const { weatherLine } = await import('../src/twin/index.js');
  const mem = new Map(), storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const t = Date.UTC(2026, 9, 25, 2, 42); // 09:42 giờ VN
  const weather = { map: new Map([['2026-10-25T09', { temp: 30.6, code: 3, wind: 11.2 }]]) };
  assert.equal(weatherLine(weather, t, storage), 'Nhiều mây · 31°C · gió 11 km/h');
  assert.equal(weatherLine(null, t + 3600e3, storage), 'Nhiều mây · 31°C · gió 11 km/h (lần cập nhật 09:42)');
  assert.equal(weatherLine(null, t, { getItem: () => null }), 'Chưa có thời tiết');
  let writes = 0;
  const counting = { getItem: storage.getItem, setItem: (k, v) => { writes++; storage.setItem(k, v); } };
  weatherLine(weather, t + 60e3, counting); // chữ không đổi: không ghi lại
  weatherLine(weather, t - 1800e3, counting, false); // đang tua lại: không ghi
  assert.equal(writes, 0);
});

test('lotTint: bảng màu cho thuê, thang năng lượng, viền lô KNK bắt buộc', async () => {
  const { lotTint, scaleColor, zoneOf, LEASE_COLORS } = await import('../src/twin/index.js');
  const snap = { lots: { 'CN-01': { status: 'operating', powerMW: 4, co2tDay: 10 }, 'CN-02': { status: 'vacant', powerMW: 0, co2tDay: 0 }, 'CX-01': { status: null, powerMW: 2, co2tDay: 5 } }, ghg: { mandatory: ['CN-01'] } };
  assert.deepEqual(lotTint('lease', snap).map, { 'CN-01': LEASE_COLORS.operating, 'CN-02': '#64748b' });
  assert.equal(LEASE_COLORS.operating, '#22c55e');
  const e = lotTint('energy', snap);
  assert.deepEqual(e.map, { 'CN-01': '#ef4444', 'CX-01': '#facc15' });
  assert.deepEqual(e.outline, []);
  assert.deepEqual(lotTint('ghg', snap).outline, ['CN-01']);
  assert.equal(lotTint('env', snap).map, null);
  assert.equal(scaleColor(0), '#22c55e');
  assert.equal(zoneOf('HTKT-02'), 'HTKT');
});

test('nearestCamera: camera gần nhất theo khoảng cách phẳng', async () => {
  const { nearestCamera } = await import('../src/twin/index.js');
  const cams = [{ id: 'A', c: [0, 0] }, { id: 'B', c: [10, 0] }, { id: 'C', c: [5, 5] }];
  const toXY = (lon, lat) => [lon, lat];
  assert.equal(nearestCamera(cams, [8, 1], toXY).id, 'B');
  assert.equal(nearestCamera(cams, [4, 4], toXY).id, 'C');
  assert.equal(nearestCamera([], [0, 0], toXY), null);
});

import { eventCache, applyStates, mergeLive, setState } from '../src/twin/events.js';
import { sliderToTime, timeToSlider, STEP, SPAN } from '../src/twin/hud.js';

test('eventCache khớp eventsBetween, kể cả khi cửa sổ trượt', () => {
  const sim = mk(), win = eventCache(sim), ids = l => l.map(e => e.id);
  for (const [a, b] of [[vn(4), vn(10)], [vn(6), vn(12)], [vn(2), vn(8)], [vn(9, 5), vn(15, 5)]])
    assert.deepEqual(ids(win(a, b)), ids(eventsBetween(sim, a, b)));
});

test('applyStates: trạng thái theo id (lệch ±1 phút) và không sửa bản gốc', () => {
  const src = [{ id: 'gate:gate:100', state: 'new' }, { id: 'tba:TBA-02:200', state: 'new' }, { id: 'x:y:5', state: 'new' }];
  const out = applyStates(src, new Map([['gate:gate:100', 'done'], ['tba:TBA-02:199', 'ack']]));
  assert.deepEqual(out.map(e => e.state), ['done', 'ack', 'new']);
  assert.equal(src[0].state, 'new');
});

test('mergeLive: bù sự kiện lúc tua, bỏ trùng id và trùng lệch 1 phút', () => {
  const ev = (id, t) => ({ id, t, state: 'new' });
  const old = [ev('gate:gate:10', 600e3), ev('wwtp:xlnt:20', 1200e3)];
  const fresh = [ev('gate:gate:10', 600e3), ev('wwtp:xlnt:21', 1260e3), ev('camera:C-01:30', 1800e3)];
  assert.deepEqual(mergeLive(old, fresh).map(e => e.id), ['gate:gate:10', 'wwtp:xlnt:20', 'camera:C-01:30']);
});

test('trực tiếp → tua → trực tiếp: điều kiện kéo dài không nhân đôi, giữ Đã xử lý; bù chuyển trạng thái lúc tua', () => {
  const M = 60e3, T = 1000 * M, off = t => (t >= T + 20 * M ? ['C-07'] : []);
  const sim = { snapshot: t => fake(t, { ghg: { mandatory: ['CN-05'] }, security: { offline: off(t), smoke: [] } }) };
  const win = eventCache(sim), states = new Map(), at = t => applyStates(win(t - 360 * M, t), states);
  let live = at(T); // mở twin
  const k = placeKey => live.filter(e => e.kind === placeKey).length;
  assert.equal(k('mandatory'), 1);
  setState(states, live.find(e => e.kind === 'mandatory'), 'done');
  const leftAt = T + 10 * M; // rời trực tiếp
  assert.equal(at(T + 5 * M).find(e => e.kind === 'mandatory').state, 'done', 'seed của cửa sổ tua giữ trạng thái');
  live = mergeLive(applyStates(live, states), at(T + 30 * M), leftAt); // về trực tiếp
  assert.equal(k('mandatory'), 1);
  assert.equal(live.find(e => e.kind === 'mandatory').state, 'done');
  assert.equal(k('camera'), 1, 'thiếu sự kiện xảy ra lúc tua');
  live = mergeLive(applyStates(live, states), at(T + 50 * M), T + 40 * M); // vòng thứ hai
  assert.deepEqual([k('mandatory'), k('camera')], [1, 1]);
});

test('thanh tua: nấc 5 phút, 24 giờ, 0 = trực tiếp', () => {
  const now = Date.UTC(2026, 9, 25, 3, 17, 42);
  assert.equal(sliderToTime(0, now), null);
  assert.equal(timeToSlider(null, now), 0);
  assert.equal(sliderToTime(-1, now), Date.UTC(2026, 9, 25, 3, 10));
  assert.equal(sliderToTime(-SPAN, now), Date.UTC(2026, 9, 24, 3, 15));
  assert.equal(sliderToTime(-999, now), sliderToTime(-SPAN, now));
  for (const v of [-1, -37, -SPAN]) assert.equal(timeToSlider(sliderToTime(v, now), now), v);
  assert.equal(timeToSlider(now - 60e3, now), -1, 'tua sát hiện tại không rơi về nấc trực tiếp');
  assert.equal(timeToSlider(now - 48 * 3600e3, now), -SPAN);
  assert.equal(STEP, 300e3);
});

// ---------------- Task 9: chỉnh tay, xuất/nhập ----------------
test('override survives roundtrip', async () => {
  const { exportPlan, importPlan } = await import('../src/twin/store.js');
  const rec = { id: 'phuha', name: 'Phú Hà', keyField: 'kyhieu', field: 'kyhieu', features: phuha.landuse.slice(0, 3), savedAt: 1,
    overrides: { 'CN-01': { status: 'vacant', levels: 6, house: 'kho', tree: 'keo', company: 'Công ty <b>X</b>', objects: { 'CN-01#3': { house: 'dieu-hanh' } } } },
    catalog: { byCat: { industrial: { house: 'kho', tree: 'sao-den' } }, images: { 'house:kho': 'data:image/jpeg;base64,AAAA' } } };
  const back = await importPlan(new File([exportPlan(rec)], 'phuha.json'));
  assert.deepEqual(back, rec);
  await assert.rejects(importPlan(new File(['{"x":1}'], 'x.json')), /không phải bản quy hoạch/);
});

test('buildTrees: đổi mẫu cây một nhóm không xáo dáng/vị trí cây khác', async () => {
  const { buildTrees } = await import('../src/scene/builders.js');
  const trees = Array.from({ length: 60 }, (_, i) => ({ x: i * 7, y: (i % 5) * 3, s: 1, kind: ['street', 'wood', 'yard'][i % 3], lot: i < 10 ? 'A' : 'B' }));
  const mats = list => { // ma trận theo vị trí cây (bộ gom theo dáng đổi chỉ số instance)
    const out = new Map();
    for (const mesh of buildTrees(list, 5).slice(0, 3)) for (let i = 0; i < mesh.count; i++) {
      const a = mesh.instanceMatrix.array.slice(i * 16, i * 16 + 16);
      out.set(`${a[12].toFixed(2)},${a[14].toFixed(2)}`, [...a].map(v => v.toFixed(5)).join() + '|' + [...mesh.instanceColor.array.slice(i * 3, i * 3 + 3)].map(v => v.toFixed(4)).join());
    }
    return out;
  };
  const shapeOf = list => { const o = new Map(); buildTrees(list, 5).slice(0, 3).forEach((mesh, k) => { for (let i = 0; i < mesh.count; i++) o.set(mesh.instanceMatrix.array[i * 16 + 12].toFixed(2), k); }); return o; };
  const a = mats(trees), b = mats(trees.map(t => (t.lot === 'A' ? { ...t, species: 'phuong' } : t)));
  const sa = shapeOf(trees), sb = shapeOf(trees.map(t => (t.lot === 'A' ? { ...t, species: 'phuong' } : t)));
  for (const t of trees.filter(t => t.lot === 'B')) {
    const k = `${t.x.toFixed(2)},${(-t.y).toFixed(2)}`;
    assert.equal(b.get(k), a.get(k), 'cây lô B đổi');
    assert.equal(sb.get(t.x.toFixed(2)), sa.get(t.x.toFixed(2)), 'dáng cây lô B đổi');
  }
});

test('objects override: đổi mẫu đúng một công trình', () => {
  const a = phPlan({}), b0 = a.buildings.find(b => b.lot === 'CN-01' && b.kind === 'factory');
  assert.equal(b0.objId.split('#')[0], 'CN-01');
  const o = phPlan({ overrides: { 'CN-01': { objects: { [b0.objId]: { house: 'kho' } } } } });
  const diff = o.buildings.filter((b, i) => b.color !== a.buildings[i].color || b.kind !== a.buildings[i].kind).map(b => b.id);
  assert.deepEqual(diff, [b0.id]);
  assert.equal(o.buildings.find(b => b.id === b0.id).color, HOUSE_TEMPLATES.kho.wall);
});

test('green parcels: mẫu cây theo bảng cấu hình', () => {
  const o = phPlan({ catalog: { byCat: { buffer: { tree: 'sao-den' }, green: { tree: 'phuong' } }, images: {} } });
  const g = o.greens.filter(x => x.landuse);
  assert.ok(g.length && g.every(x => x.species === 'sao-den' || x.species === 'phuong'));
  assert.ok(phPlan({}).greens.every(x => !x.species));
});

test('sim Phú Hà: có lô đàm phán và giữ chỗ (demo không phẳng)', () => {
  const lots = mk().lots;
  assert.ok(lots.filter(l => l.status === 'negotiating').length >= 2);
  assert.ok(lots.filter(l => l.status === 'reserved').length >= 1);
});

test('objId theo lô: đổi mẫu nhà lô A không dời objId lô khác; khoá cũ plan/N bị bỏ qua', () => {
  const a = phPlan({}), o = phPlan({ overrides: { 'CN-01': { house: 'kho' }, 'CN-02': { objects: { 'plan/0': { house: 'kho' } } } } });
  const ids = x => JSON.stringify(x.buildings.filter(b => b.lot && b.lot !== 'CN-01').map(b => [b.objId, b.rings[0][0]]));
  assert.equal(ids(o), ids(a));
  assert.ok(o.buildings.filter(b => b.lot === 'CN-02').every(b => b.kind !== 'warehouse'));
});

test('importPlan: kiểm đủ trước khi trả về, làm sạch chỉnh tay', async () => {
  const { importPlan, exportPlan, MAX_IMPORT } = await import('../src/twin/store.js');
  const f = o => new File([JSON.stringify(o)], 'x.json');
  const base = { id: 'phuha', name: 'P', keyField: 'kyhieu', field: 'kyhieu', features: phuha.landuse.slice(0, 2) };
  await assert.rejects(importPlan(f({ ...base, features: [] })), /đa giác/);
  await assert.rejects(importPlan(f({ ...base, features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [1, 2] } }] })), /đa giác/);
  await assert.rejects(importPlan(f({ ...base, overrides: [] })), /overrides/);
  await assert.rejects(importPlan(f({ ...base, catalog: 'x' })), /catalog/);
  await assert.rejects(importPlan({ size: MAX_IMPORT + 1, text: async () => '{}' }), /quá lớn/);
  const raw = '{"id":"phuha","features":' + JSON.stringify(base.features) + ',"overrides":{"__proto__":{"status":"vacant"},"CN-01":{"status":"bad","house":"nope","tree":"keo","levels":40,"company":' + JSON.stringify('x'.repeat(100)) + ',"objects":{"CN-01#0":{"house":"kho"},"CN-01#1":{"house":"toString"}}},"CN-02":5},'
    + '"catalog":{"byCat":{"industrial":{"house":"kho","tree":"constructor"}},"images":{"house:kho":"data:image/webp;base64,AAAA","tree:keo":"data:image/png;base64,AAAA","x":"javascript:alert(1)"}}}';
  const r = await importPlan(new File([raw], 'x.json'));
  assert.equal(Object.getPrototypeOf(r.overrides), Object.prototype);
  assert.deepEqual(Object.keys(r.overrides), ['CN-01']);
  assert.deepEqual(r.overrides['CN-01'], { company: 'x'.repeat(60), tree: 'keo', levels: 12, objects: { 'CN-01#0': { house: 'kho' } } });
  assert.deepEqual(r.catalog, { byCat: { industrial: { house: 'kho' } }, images: { 'tree:keo': 'data:image/png;base64,AAAA' } });
  // bản xuất hợp lệ đi vòng giữ nguyên
  const ok = { ...base, overrides: { 'CN-01': { status: 'vacant', levels: 6 } }, catalog: { byCat: {}, images: {} }, savedAt: 5 };
  assert.deepEqual(await importPlan(new File([exportPlan(ok)], 'x.json')), ok);
});

test('mã lô "constructor" / "__proto__" không làm hỏng hình học lô, phân khu, snapshot', async () => {
  const { lotGeometry } = await import('../src/twin/index.js');
  const sq = [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]];
  const feats = ['constructor', '__proto__', 'CN-01'].map(k => ({ properties: { kyhieu: k }, rings: sq }));
  const { lotRings, zones } = lotGeometry(feats, 'kyhieu', (x, y) => [x, y]);
  assert.deepEqual(Object.keys(lotRings).sort(), ['CN-01', '__proto__', 'constructor']);
  assert.equal(lotRings.constructor.length, 1);
  assert.deepEqual(zones.CONSTRUCTOR, ['constructor']);
  const s = makeSim({ features: feats.map(f => ({ ...f, rings: [[[105.86, 20.81], [105.861, 20.81], [105.861, 20.811], [105.86, 20.811], [105.86, 20.81]]] })), keyField: 'kyhieu', seed: 'x' }).snapshot(vn(10));
  assert.ok(Object.hasOwn(s.lots, '__proto__') && Object.hasOwn(s.lots, 'constructor'));
});
