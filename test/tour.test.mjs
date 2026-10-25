import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tourSteps, runTour } from '../src/twin/tour.js';

const sim = { lots: [
  { key: 'CN-01', leasable: true, status: 'vacant', areaHa: 3 },
  { key: 'CN-02', leasable: true, status: 'vacant', areaHa: 7 },
  { key: 'CN-03', leasable: true, status: 'operating', areaHa: 9 },
  { key: 'CX-01', leasable: false, status: null, areaHa: 20 },
] };
const snap = {
  lots: { 'CN-01': { co2tDay: 1 }, 'CN-02': { co2tDay: 0 }, 'CN-03': { co2tDay: 40 }, 'CN-04': { co2tDay: 90 } },
  power: { tba: [{ id: 'TBA-01', loadPct: 40 }, { id: 'TBA-02', loadPct: 88 }] },
  ghg: { mandatory: ['CN-03', 'CN-04'] },
};
const events = [
  { id: 'a', level: 'red', t: 1, state: 'new', at: { lot: 'CN-03' } },
  { id: 'b', level: 'red', t: 3, state: 'ack', at: { site: 'TBA-02' } },
  { id: 'c', level: 'red', t: 5, state: 'done', at: { site: 'gate' } },
  { id: 'd', level: 'amber', t: 9, state: 'new', at: { site: 'gate' } },
];

test('tourSteps: đủ điểm dừng, đúng mục tiêu, tất định', () => {
  const s = tourSteps(snap, sim, events);
  assert.deepEqual(s.map(x => x.module), ['overview', 'lease', 'energy', 'security', 'ghg']);
  assert.deepEqual(s[0].target, { site: null });
  assert.equal(s[0].ms, 8000);
  assert.deepEqual(s[1].target, { lot: 'CN-02' }); // trống lớn nhất (CX-01 không cho thuê)
  assert.deepEqual(s[2].target, { site: 'TBA-02' });
  assert.equal(s[3].target.event.id, 'b'); // đỏ mới nhất chưa xử lý
  assert.deepEqual(s[4].target, { lot: 'CN-04' });
  assert.ok(s.slice(1).every(x => x.ms === 6000));
  assert.deepEqual(tourSteps(snap, sim, events), s);
});

test('tourSteps: thiếu dữ liệu thì bỏ bước, không ném', () => {
  const s = tourSteps({ lots: {}, power: { tba: [] }, ghg: { mandatory: [] } }, { lots: [] }, []);
  assert.deepEqual(s.map(x => x.module), ['overview']);
  assert.deepEqual(tourSteps(null, null).map(x => x.module), ['overview']);
});

test('runTour: chạy các bước, huỷ thì dừng và resolve', async () => {
  const log = [], ac = new AbortController();
  const twin = {
    sim, events, snap, setTime: t => log.push(t === null ? 'live' : 'seek'),
    setModule: m => log.push('m:' + m), selectLot: k => log.push('lot:' + k), closeLot: () => {},
    flyLevel: l => { log.push('fly:' + l); return Promise.resolve(); }, flySite: id => { log.push('site:' + id); return Promise.resolve(); },
    focusEvent: (e, o) => { log.push('ev:' + e.id + ':' + o?.ack); return new Promise(() => {}); }, // chuyến bay treo không chặn tour
    hideEvent: () => log.push('hide'), setLevel: l => log.push('lv:' + l),
    world: { rotate: () => {} },
  };
  const p = runTour(twin, { signal: ac.signal, ms: 5 });
  await new Promise(r => setTimeout(r, 120));
  ac.abort();
  await p;
  const n = log.length;
  await new Promise(r => setTimeout(r, 30));
  assert.equal(log.length, n, 'còn chạy sau khi huỷ');
  assert.equal(log[0], 'live');
  for (const x of ['m:lease', 'lot:CN-02', 'site:TBA-02', 'ev:b:false', 'hide', 'lv:lot', 'lv:site', 'lot:CN-04']) assert.ok(log.includes(x), x);
  assert.ok(log.filter(x => x === 'm:overview').length >= 2, 'không lặp');
});

test('runTour: form sửa đang mở ⇒ dừng ngay, không đóng thẻ', async () => {
  const log = [];
  const twin = { sim, events, snap, setTime: () => {}, formOpen: () => true, setModule: m => log.push(m), closeLot: () => log.push('close'), world: { rotate: () => {} } };
  await runTour(twin, { signal: new AbortController().signal, ms: 5 });
  assert.deepEqual(log, []);
});
