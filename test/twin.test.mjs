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
