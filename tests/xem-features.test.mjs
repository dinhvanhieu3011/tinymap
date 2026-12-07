// features.js: đọc thuộc tính đối tượng (EXT_mesh_features + EXT_structural_metadata) của tile tại chỗ bấm, thẻ thông tin, viền lô.
// GLB dựng bằng writeGlb THẬT (features), đọc bằng GLTFLoader + phần mở rộng metadata của 3d-tiles-renderer 0.5.4 (như trang xem).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFStructuralMetadataExtension, GLTFMeshFeaturesExtension } from '3d-tiles-renderer/plugins';
import { writeGlb } from '../server/tiles/gltf-out.mjs';
import { NHA_FEATURES, LO_FEATURES } from '../server/tiles/layer-sources.mjs';
import { featureIdAt, featureOf, cardOf, boundaryEdges, featureTriangles } from '../src/xem/features.js';

async function parse(buf) {
  const l = new GLTFLoader();
  l.setMeshoptDecoder(MeshoptDecoder);
  l.register(p => new GLTFStructuralMetadataExtension(p));
  l.register(p => new GLTFMeshFeaturesExtension(p));
  const g = await l.parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  g.scene.updateMatrixWorld(true);
  return g.scene;
}
const meshes = root => { const out = []; root.traverse(o => { if (o.isMesh) out.push(o); }); return out; };

/** Hộp w×h×d (đáy y = 0) dời tới (x, −y), mỗi đỉnh mang id. */
function box(x, y, w, h, d, id) {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  g.translate(x, h / 2, -y);
  g.setAttribute('ids', new THREE.Float32BufferAttribute(new Array(g.getAttribute('position').count).fill(id), 1));
  return g;
}
/** Mặt phẳng lô: các ô vuông cạnh s, tâm (cx, cy) (Bắc = −z), y = 0,15, tam giác hướng lên. */
function lots(squares) {
  const pos = [], ids = [];
  squares.forEach(([cx, cy, s, id]) => {
    const a = [cx - s / 2, cy - s / 2], b = [cx + s / 2, cy - s / 2], c = [cx + s / 2, cy + s / 2], d = [cx - s / 2, cy + s / 2];
    for (const p of [a, b, c, a, c, d]) { pos.push(p[0], 0.15, -p[1]); ids.push(id); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('ids', new THREE.Float32BufferAttribute(ids, 1));
  g.computeVertexNormals();
  return g;
}
const down = (x, y) => new THREE.Raycaster(new THREE.Vector3(x, 500, -y), new THREE.Vector3(0, -1, 0));

test('nhà: bấm trúng hộp thứ hai → id 1 + đúng hàng của bảng nha (ma_lo, nguon, chieu_cao)', async () => {
  const rows = [{ ma_lo: 'CN-01', nguon: 'survey', chieu_cao: 12.5 }, { ma_lo: 'CN-02', nguon: 'uoc-tinh', chieu_cao: 8 }, { ma_lo: '', nguon: 'survey', chieu_cao: 30 }];
  const geo = [box(0, 0, 10, 12.5, 10, 0), box(40, 0, 10, 8, 10, 1), box(80, 0, 10, 30, 10, 2)];
  const m = new THREE.Mesh(mergeGeometries(geo), new THREE.MeshStandardMaterial());
  m.material.name = 'nha';
  const scene = await parse((await writeGlb([m], { features: { name: 'nha', ids: 'ids', props: rows, types: NHA_FEATURES.types } })).buf);
  const mesh = meshes(scene)[0];
  for (const [x, i] of [[0, 0], [40, 1], [80, 2]]) {
    const hit = down(x, 0).intersectObject(scene, true)[0];
    assert.ok(hit, `trúng hộp ${i}`);
    assert.equal(hit.object, mesh);
    assert.equal(featureIdAt(hit), i);
    const f = featureOf(hit);
    assert.equal(f.cls, 'nha');
    assert.equal(f.id, i);
    assert.deepEqual({ ...f.row, chieu_cao: Math.round(f.row.chieu_cao * 10) / 10 }, rows[i]);
  }
  const c = cardOf(featureOf(down(40, 0).intersectObject(scene, true)[0]));
  assert.equal(c.title, 'Nhà — lô CN-02');
  assert.deepEqual(c.lines, [['Nguồn', 'ước tính (bộ dựng)'], ['Chiều cao', '8 m']]);
  const c2 = cardOf(featureOf(down(80, 0).intersectObject(scene, true)[0]));
  assert.equal(c2.title, 'Nhà');
  assert.deepEqual(c2.lines, [['Nguồn', 'khảo sát (khoanh từ ảnh)'], ['Chiều cao', '30 m']]);
});

test('lô: cột chuỗi rỗng hết bị bỏ khỏi bảng → mặc định ""; −1 → "—"; viền theo từng lô kể cả cạnh chung', async () => {
  // hai lô kề nhau (cạnh chung x = 50) + một lô rời
  const rows = [
    { ma_lo: 'CN-01', loai_dat: '', mat_do: 60, tang_cao: 5 },
    { ma_lo: 'CX-02', loai_dat: '', mat_do: -1, tang_cao: -1 },
    { ma_lo: 'HT-03', loai_dat: '', mat_do: 12.5, tang_cao: 2 },
  ];
  const g = lots([[0, 0, 100, 0], [100, 0, 100, 1], [400, 0, 50, 2]]);
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
  m.material.name = 'lo';
  const { buf } = await writeGlb([m], { features: { name: 'lo', ids: 'ids', props: rows, types: LO_FEATURES.types } });
  const json = JSON.parse(Buffer.from(buf.subarray(20, 20 + buf.readUInt32LE(12))).toString('utf8'));
  assert.equal(json.extensions.EXT_structural_metadata.propertyTables[0].properties.loai_dat, undefined, 'cột loai_dat rỗng không ghi');
  const scene = await parse(buf);
  const f1 = featureOf(down(100, 10).intersectObject(scene, true)[0]);
  assert.equal(f1.cls, 'lo');
  assert.deepEqual(f1.row, { ma_lo: 'CX-02', loai_dat: '', mat_do: -1, tang_cao: -1 });
  assert.deepEqual(cardOf(f1), { title: 'Lô CX-02', lines: [['Loại đất', '—'], ['Mật độ xây dựng', '—'], ['Tầng cao', '—']] });
  const f0 = featureOf(down(-20, 20).intersectObject(scene, true)[0]);
  assert.deepEqual(cardOf(f0).lines, [['Loại đất', '—'], ['Mật độ xây dựng', '60 %'], ['Tầng cao', '5']]);
  const f2 = featureOf(down(400, 0).intersectObject(scene, true)[0]);
  assert.equal(f2.id, 2);
  assert.deepEqual(cardOf(f2).lines[1], ['Mật độ xây dựng', '12,5 %']);

  // toạ độ trả về ở hệ của hình (đã lượng tử: ma trận nút giữ phép giải lượng tử) → áp matrixWorld của mesh để về hệ cảnh
  const mesh = meshes(scene)[0];
  const w = (arr, i) => new THREE.Vector3(arr[i], arr[i + 1], arr[i + 2]).applyMatrix4(mesh.matrixWorld);
  const e = boundaryEdges(mesh.geometry);
  assert.equal(e.length / 6, 12, 'mỗi lô 4 cạnh viền, cạnh chung x = 50 vẽ cho cả hai lô');
  // cạnh chéo trong lô (giữa hai tam giác cùng lô) không phải viền
  for (let i = 0; i < e.length; i += 6) {
    const a = w(e, i), b = w(e, i + 3);
    assert.ok(Math.abs(b.x - a.x) < 0.05 || Math.abs(b.z - a.z) < 0.05, `cạnh ${i / 6} thẳng trục (${a.toArray()} → ${b.toArray()})`);
    assert.ok(Math.abs(a.y - 0.15) < 0.01 && Math.abs(b.y - 0.15) < 0.01, `cao bằng mặt lô (${a.y})`);
  }
  const t = featureTriangles(mesh.geometry, 1);
  assert.equal(t.length, 2 * 9, 'lô 1: hai tam giác');
  for (let i = 0; i < t.length; i += 3) { const x = w(t, i).x; assert.ok(x >= 50 - 0.05 && x <= 150 + 0.05, `đỉnh trong lô 1 (x ${x})`); }
});

test('công trình: lớp cong_trinh → thẻ tên mẫu + loại; mesh không có feature → null', async () => {
  const rows = [{ ma_cho_dat: 'ct-9', ma_mo_hinh: 'kho-01', ten_mo_hinh: 'Kho lạnh 2 tầng', loai: 'cong-trinh' }];
  const m = new THREE.Mesh(box(0, 0, 20, 9, 30, 0), new THREE.MeshStandardMaterial());
  const plain = new THREE.Mesh(new THREE.BoxGeometry(5, 5, 5).translate(100, 2.5, 0), new THREE.MeshStandardMaterial());
  const scene = await parse((await writeGlb([m, plain], { features: { name: 'cong_trinh', ids: 'ids', props: rows } })).buf);
  const f = featureOf(down(0, 0).intersectObject(scene, true)[0]);
  assert.deepEqual(cardOf(f), { title: 'Kho lạnh 2 tầng', lines: [['Loại', 'công trình'], ['Mã chỗ đặt', 'ct-9']] });
  const hit = down(100, 0).intersectObject(scene, true)[0];
  assert.ok(hit);
  assert.equal(featureIdAt(hit), null);
  assert.equal(featureOf(hit), null);
  assert.equal(featureOf(null), null);
});

test('featureIdAt: chọn đỉnh gần nhất theo barycoord', () => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 0, 1], 3));
  g.setAttribute('_feature_id_0', new THREE.Float32BufferAttribute([3, 4, 5], 1));
  const o = { geometry: g };
  assert.equal(featureIdAt({ object: o, face: { a: 0, b: 1, c: 2 }, barycoord: new THREE.Vector3(0.1, 0.8, 0.1) }), 4);
  assert.equal(featureIdAt({ object: o, face: { a: 0, b: 1, c: 2 }, barycoord: new THREE.Vector3(0.1, 0.2, 0.7) }), 5);
  assert.equal(featureIdAt({ object: o, face: { a: 0, b: 1, c: 2 }, barycoord: new THREE.Vector3(0.9, 0.05, 0.05) }), 3);
});
