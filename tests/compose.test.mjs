// compose.js: lắp hình thuần THREE (chạy được trong Node, không DOM) — tách từ World.setModel / _buildChunk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildEngineModel } from '../src/saban/engine-model.js';
import { composeStatic, chunkify, composeChunk, makeChunkMaterials } from '../src/scene/compose.js';

const FIX = fileURLToPath(new URL('./fixtures/saban/du-an/mau/', import.meta.url));
async function canhMau() {
  const r = async f => JSON.parse(await fs.readFile(FIX + f, 'utf8'));
  const duAn = await r('du-an.json'), lo = await r('lo.json'), nen = await r('nen.json');
  return { duAn: { ...duAn, id: 'mau' }, lo: lo.lo ?? lo, nen, congTrinh: [], thuVien: [] };
}
async function modelMau() {
  const M = buildEngineModel(await canhMau(), { density: 0.8 });
  return { M, data: { areaRing: M.areaRing, osm: M.osm, buildings: M.buildings, pois: [], seed: M.seed, treeDensity: 0.75, lampsOn: true, groundColor: M.groundColor, yardOk: M.yardOk, siteOk: M.siteOk, solar: M.solar, parked: M.parked, extraLamps: M.edgeLamps } };
}

test('composeStatic: mục nền/đường/nước có hình; không cần DOM', async () => {
  assert.equal(typeof document, 'undefined');
  const { data } = await modelMau();
  const r = composeStatic(data);
  const names = r.items.map(i => i.name);
  for (const n of ['Nền', 'Đường']) assert.ok(names.includes(n), `thiếu ${n}: ${names}`);
  for (const i of r.items) {
    assert.equal(typeof i.cast, 'boolean');
    assert.equal(typeof i.receive, 'boolean');
    const g = i.object.geometry;
    if (g) assert.ok(g.getAttribute('position').count > 0, `${i.name} rỗng`);
  }
  assert.ok(r.network && Array.isArray(r.trees) && Array.isArray(r.lamps));
  assert.ok(r.scale >= 1);
  assert.equal(r.items.find(i => i.name === 'Nền').object.material.name, 'nen');
  assert.equal(r.items.find(i => i.name === 'Đường').object.material.name, 'duong');
  const water = data.osm.waterAreas.length + data.osm.waterLines.length > 0;
  assert.equal(names.includes('Mặt nước'), water);
  if (water) assert.equal(r.items.find(i => i.name === 'Mặt nước').object.material.name, 'nuoc');
});

test('chunkify: chia ô, bảo toàn nhà; composeChunk dựng nhóm Ô + mesh Nhà', async () => {
  const { data } = await modelMau();
  const s = composeStatic(data);
  const { chunks, chunkSize } = chunkify({ buildings: data.buildings, trees: s.trees, lamps: s.lamps, solar: data.solar || [], parked: data.parked || [] }, 500);
  assert.ok(chunks.length >= 1);
  assert.ok(chunkSize >= 300 && chunkSize <= 700);
  assert.equal(chunks.reduce((n, c) => n + c.buildings.length, 0), data.buildings.length);
  assert.ok(chunks.every(c => c.built === false));
  const c = chunks.find(k => k.buildings.length) || chunks[0];
  const mats = makeChunkMaterials();
  const r = composeChunk(c, { mats, chunkSeed: data.seed, treeLite: false, lampsOn: true });
  assert.equal(r.group.name, 'Ô ' + c.key);
  const nha = r.buildingMeshes.find(m => m.name === 'Nhà');
  assert.ok(nha, 'có mesh Nhà');
  assert.equal(nha.material.name, 'nha');
  assert.ok(r.group.children.includes(nha));
});
