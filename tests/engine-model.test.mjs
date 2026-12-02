// Gói /canh → đầu vào bộ dựng cảnh OSM-app (src/saban/engine-model.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildEngineModel, lotsWithModels, catOf } from '../src/saban/engine-model.js';

const FIX = fileURLToPath(new URL('./fixtures/saban/du-an/mau/', import.meta.url));
async function canhMau() {
  const r = async f => JSON.parse(await fs.readFile(FIX + f, 'utf8'));
  const duAn = await r('du-an.json'), lo = await r('lo.json'), nen = await r('nen.json');
  return { duAn: { ...duAn, id: 'mau' }, lo: lo.lo ?? lo, nen, congTrinh: [], thuVien: [] };
}

test('catOf: phanLop QHCT → loại đất landuse', () => {
  assert.equal(catOf({ chiTieu: { phanLop: 'DAT_SX_Congnghiep_HT' } }), 'industrial');
  assert.equal(catOf({ chiTieu: { phanLop: 'DAT_KHAC_Honuoc_HT' } }), 'water');
  assert.equal(catOf({ chiTieu: { phanLop: 'DAT_HTXH_CayxanhCC_HT' } }), 'green');
});

test('buildEngineModel: lô CN sinh xưởng mái dốc; lô có GLB chỉ trải nền; công trình khảo sát trong lô có GLB bị bỏ', async () => {
  const canh = await canhMau();
  const a = buildEngineModel(canh, { density: 0.8 });
  const cn = canh.lo.filter(l => catOf(l) === 'industrial').map(l => l.ma);
  const sheds = a.buildings.filter(b => b.kind === 'factory' && b.roofShape === 'gabled');
  assert.ok(sheds.length >= 1, 'có xưởng mái dốc');
  assert.ok(a.areaRing.length >= 3 && a.osm.roads.length >= 0);
  // bỏ qua lô CN đầu tiên (có GLB)
  const skipMa = cn[0];
  const b = buildEngineModel(canh, { density: 0.8, skipLots: new Set([skipMa]) });
  assert.ok(!b.buildings.some(x => x.lot === skipMa), `lô ${skipMa} không còn nhà ước tính`);
  assert.ok(b.buildings.length < a.buildings.length);
  // khảo sát: một nhà ở tâm lô bị bỏ qua → không dựng
  const lot = canh.lo.find(l => l.ma === skipMa), ring = lot.geom.type === 'Polygon' ? lot.geom.coordinates[0] : lot.geom.coordinates[0][0];
  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cy = ring.reduce((s, p) => s + p[1], 0) / ring.length, d = 0.00004;
  const f = { type: 'Feature', properties: { nhom: 'nha', loai: 'xuong', lo: skipMa, cao_uoc_m: 12, mau_mai: '#3f86d6' }, geometry: { type: 'Polygon', coordinates: [[[cx - d, cy - d], [cx + d, cy - d], [cx + d, cy + d], [cx - d, cy + d], [cx - d, cy - d]]] } };
  const c = buildEngineModel(canh, { surveyed: [f], skipLots: new Set([skipMa]) });
  assert.equal(c.surveyedUsed, 0);
  const e = buildEngineModel(canh, { surveyed: [f] });
  assert.equal(e.surveyedUsed, 1);
  const s = e.buildings.filter(x => x.source === 'survey');
  assert.equal(s.length, 1);
  assert.equal(s[0].roofColor, '#3f86d6');
  assert.equal(s[0].height, 12);
  assert.ok(!e.buildings.some(x => x.source === 'plan' && x.lot === skipMa), 'lô có khảo sát: không sinh xưởng ước tính');
});

test('lotsWithModels: lô chính của chỗ đặt mẫu cong-trinh (không chờ đặt)', () => {
  const canh = {
    lo: [{ id: 'l1', ma: 'CN-01' }, { id: 'l2', ma: 'CN-02' }, { id: 'l3', ma: 'CX-01' }],
    thuVien: [{ id: 'm1', loai: 'cong-trinh' }, { id: 'm2', loai: 'cay' }],
    congTrinh: [{ moHinh: 'm1', lo: ['l1'] }, { moHinh: 'm2', lo: ['l3'] }, { moHinh: 'm1', lo: ['l2'], trangThai: 'cho-dat' }],
  };
  assert.deepEqual([...lotsWithModels(canh)], ['CN-01']);
});
