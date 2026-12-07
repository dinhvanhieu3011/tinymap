// khao-sat.json (công trình khảo sát theo dự án) và caoDo trong du-an.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStore, StoreError } from '../server/store.mjs';

const NEN = { ranh: [], duong: [], longDuong: [], nuoc: [] };

async function mkDuAn(duAnExtra = {}, khaoSat) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'saban-khaosat-'));
  const pd = path.join(dir, 'du-an/x');
  await fs.mkdir(pd, { recursive: true });
  await fs.writeFile(path.join(pd, 'du-an.json'), JSON.stringify({ ten: 'X', goc: { lon: 106.8, lat: 20.9 }, ...duAnExtra }));
  await fs.writeFile(path.join(pd, 'nen.json'), JSON.stringify(NEN));
  await fs.writeFile(path.join(pd, 'lo.json'), JSON.stringify({ lo: [] }));
  if (khaoSat !== undefined) {
    await fs.writeFile(path.join(pd, 'khao-sat.json'), typeof khaoSat === 'string' ? khaoSat : JSON.stringify(khaoSat));
  }
  return { dir, store: createStore(dir) };
}

test('không có khao-sat.json → khaoSat null', async () => {
  const { dir, store } = await mkDuAn();
  try {
    const canh = await store.readCanh('x');
    assert.equal(canh.khaoSat, null);
    assert.deepEqual(canh.congTrinh, []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('có khao-sat.json → khaoSat là mảng feature', async () => {
  const { dir, store } = await mkDuAn({}, { features: [{ id: 'a' }, { id: 'b' }] });
  try {
    const canh = await store.readCanh('x');
    assert.equal(canh.khaoSat.length, 2);
    assert.equal(canh.khaoSat[1].id, 'b');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('khao-sat.json hỏng → CORRUPT', async () => {
  for (const bad of ['{rác', { features: 'x' }, []]) {
    const { dir, store } = await mkDuAn({}, bad);
    try {
      await assert.rejects(store.readCanh('x'), e => e instanceof StoreError && e.code === 'CORRUPT' && e.file === 'khao-sat.json');
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  }
});

test('caoDo sai kiểu → CORRUPT (du-an.json)', async () => {
  const bads = [
    { geoidN: 'abc', sanNen: 0, nguon: 'n' },
    { geoidN: 1, sanNen: null, nguon: 'n' },
    { geoidN: 1, sanNen: 0 },
    { geoidN: Infinity, sanNen: 0, nguon: 'n' },
    5,
    [],
  ];
  for (const caoDo of bads) {
    const { dir, store } = await mkDuAn({ caoDo });
    try {
      await assert.rejects(store.readCanh('x'), e => e instanceof StoreError && e.code === 'CORRUPT' && e.file === 'du-an.json');
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  }
});

test('caoDo hợp lệ đi qua nguyên vẹn', async () => {
  const caoDo = { geoidN: -22.5, sanNen: 0, nguon: 'tạm, chờ số liệu thiết kế' };
  const { dir, store } = await mkDuAn({ caoDo });
  try {
    const canh = await store.readCanh('x');
    assert.deepEqual(canh.duAn.caoDo, caoDo);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
