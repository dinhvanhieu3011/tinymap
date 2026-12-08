// Dữ liệu GLB của sa bàn Sông Khoai: bảng lô khớp file thật, file là GLB hợp lệ.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const lo = JSON.parse(readFileSync(new URL('src/assets/songkhoai-lo.json', root), 'utf8')).lots;
const dir = new URL('src/assets/models/songkhoai/', root);
const EXPECT = {
  'HT-06': 'substation_110kv_02', 'HT-08': 'substation_110kv', 'HT-01': 'wastewater_treatment_plant',
  'HT-07': 'wastewater_treatment_plant_02', 'HT-02': 'water_supply_plant', 'CC-01': 'amata_operations_office',
  'CX-14': 'raw_water_intake_pump_station', 'CN-XL-09': 'factory_tamagawa',
};

test('mỗi lô trong bảng ghép có đúng glb.file, nằm trên lô đã xây', () => {
  for (const [k, f] of Object.entries(EXPECT)) {
    assert.equal(lo[k]?.glb?.file, f, k);
    assert.equal(lo[k].state, 'built', `${k} phải là lô đã xây`);
  }
});

test('không lô nào khác có glb', () => {
  assert.deepEqual(Object.keys(lo).filter(k => lo[k].glb).sort(), Object.keys(EXPECT).sort());
});

test('mọi glb.file có file .glb tương ứng, đầu file đúng định dạng GLB', () => {
  for (const [k, l] of Object.entries(lo)) {
    if (!l.glb) continue;
    const u = new URL(l.glb.file + '.glb', dir);
    assert.ok(existsSync(u), `${k}: thiếu ${l.glb.file}.glb`);
    const b = readFileSync(u);
    assert.equal(b.subarray(0, 4).toString('latin1'), 'glTF', `${k}: không phải GLB`);
    assert.equal(b.readUInt32LE(4), 2, `${k}: glTF 2.0`);
    assert.equal(b.readUInt32LE(8), b.length, `${k}: độ dài khai báo khớp file`);
  }
});

test('không có file GLB thừa trong thư mục', () => {
  const used = new Set(Object.values(lo).filter(l => l.glb).map(l => l.glb.file + '.glb'));
  assert.deepEqual(readdirSync(dir).filter(f => f.endsWith('.glb')).filter(f => !used.has(f)), []);
});

test('at là [lon, lat] trong khu Sông Khoai, yaw là số', () => {
  for (const [k, l] of Object.entries(lo)) {
    if (!l.glb?.at) continue;
    const [lon, lat] = l.glb.at;
    assert.ok(lon > 106.7 && lon < 106.9 && lat > 20.9 && lat < 21.1, `${k}: at ${l.glb.at}`);
    if (l.glb.yaw != null) assert.equal(typeof l.glb.yaw, 'number');
  }
  assert.ok(lo['CX-14'].glb.at, 'CX-14 là dải hẹp, bắt buộc có at');
});

test('lô có glb giữ nguyên traced (không mất công đã vẽ)', () => {
  for (const [k, l] of Object.entries(lo)) if (l.glb) assert.ok(Array.isArray(l.traced) && l.traced.length > 0, `${k}: mất traced`);
});
