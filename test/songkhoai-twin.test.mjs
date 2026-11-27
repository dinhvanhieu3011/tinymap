// Bản sao twin cho KCN Sông Khoai (src/twin-songkhoai/): không camera giả, không khói giả.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeSim } from '../src/twin-songkhoai/sim.js';
import { fromGeoJSON } from '../src/landuse.js';

const read = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const sites = read('../src/assets/songkhoai-sites.json');
const ht = read('../src/assets/songkhoai-hatang.json');
const features = fromGeoJSON(sites.name, sites.lots.features).features;
const mk = () => makeSim({ features, keyField: 'kyhieu', infra: ht, sites, seed: 'songkhoai', field: 'phanloai' });
const DAY = 24 * 3600e3, T0 = Date.UTC(2026, 10, 1);

test('không có camera giả: camerasTotal = 0', () => {
  const snap = mk().snapshot(Date.UTC(2026, 10, 27, 5, 0));
  assert.equal(snap.security.camerasTotal, 0);
  assert.equal(snap.security.camerasOnline, 0);
});

test('không có đầu báo khói thì không có cảnh báo khói, quét 30 ngày bước 10 phút', () => {
  const sim = mk();
  for (let t = T0; t < T0 + 30 * DAY; t += 10 * 60e3) {
    assert.deepEqual(sim.snapshot(t).security.smoke, [], `khói lúc ${new Date(t).toISOString()}`);
  }
});

test('mô phỏng chạy được, có lô CN cho thuê', () => {
  const sim = mk();
  const lots = sim.lots; // mảng có key, cat, leasable
  assert.ok(lots.length > 0);
  assert.ok(lots.some(l => l.leasable && l.key.startsWith('CN')));
  assert.ok(Object.keys(sim.snapshot(Date.UTC(2026, 10, 27, 5, 0)).lots).length > 0); // object theo mã lô
});

test('lô phân loại theo phanloai', () => {
  const cat = Object.fromEntries(mk().lots.map(l => [l.key, l.cat]));
  assert.equal(cat[Object.keys(cat).find(k => k.startsWith('CN-'))], 'industrial');
  assert.equal(cat[Object.keys(cat).find(k => k.startsWith('CD-'))], 'buffer');
});

test('có 16 trạm biến áp trong năng lượng', () => {
  assert.equal(mk().snapshot(Date.UTC(2026, 10, 27, 5, 0)).power.tba.length, 16);
});

import { planId } from '../src/twin/store.js';

test('tên file Sông Khoai ra mã songkhoai, Phú Hà giữ phuha', () => {
  assert.equal(planId('Sông Khoai.zip'), 'songkhoai');
  assert.equal(planId('SongKhoai_v2.zip'), 'songkhoai');
  assert.equal(planId('Phú Hà (3).zip'), 'phuha');
});

import { eventsBetween } from '../src/twin-songkhoai/events.js';

test('không có cổng thì không có cảnh báo chờ cổng, quét 7 ngày', () => {
  const sim = mk();
  const ev = eventsBetween(sim, T0, T0 + 7 * DAY);
  assert.equal(ev.filter(e => e.kind === 'gate').length, 0);
  assert.equal(ev.filter(e => e.kind === 'camera').length, 0);
  assert.equal(ev.filter(e => e.kind === 'smoke').length, 0);
  assert.ok(ev.length > 0, 'vẫn còn cảnh báo khác (TBA, nước thải, lô)');
});

const ht2 = read('../src/assets/songkhoai-hientrang.json');

test('hiện trạng: chỉ lô có nhà xưởng trên ảnh mới đang hoạt động, còn lại trống', () => {
  const sim = makeSim({ features, keyField: 'kyhieu', infra: ht, sites: { ...sites, occupied: ht2.occupied }, seed: 'songkhoai', field: 'phanloai' });
  const lots = sim.lots.filter(l => l.leasable);
  const occ = new Set(ht2.occupied);
  for (const l of lots) {
    if (occ.has(l.key)) assert.equal(l.status, 'operating', l.key);
    else assert.equal(l.status, 'vacant', l.key);
  }
});

test('hiện trạng: lô trống không tiêu thụ điện', () => {
  const sim = makeSim({ features, keyField: 'kyhieu', infra: ht, sites: { ...sites, occupied: ht2.occupied }, seed: 'songkhoai', field: 'phanloai' });
  const snap = sim.snapshot(Date.UTC(2026, 10, 27, 5, 0));
  const occ = new Set(ht2.occupied);
  for (const [k, l] of Object.entries(snap.lots)) if (!occ.has(k)) assert.equal(l.powerMW, 0, k);
});
