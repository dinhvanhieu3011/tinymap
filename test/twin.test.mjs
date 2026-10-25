import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planId, mergeReimport, openStore } from '../src/twin/store.js';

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
