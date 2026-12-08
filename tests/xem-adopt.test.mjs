// adopt.js: gắn lại vật liệu vá shader của trang sửa (materials.js) lên mesh tile do GLTFLoader nạp — chạy trong Node.
// GLB dựng bằng writeGlb THẬT của bộ dựng tile, đọc lại bằng GLTFLoader THẬT (meshopt) như TilesRenderer làm trong trình duyệt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { buildEngineModel } from '../src/saban/engine-model.js';
import { buildBuildings, buildLamps, buildTrees } from '../src/scene/builders.js';
import { buildingMaterial, lampMaterial, lampPoolMaterial, roadMaterial, U } from '../src/scene/materials.js';
import { composeStatic } from '../src/scene/compose.js';
import { Traffic } from '../src/scene/traffic.js';
import { writeGlb } from '../server/tiles/gltf-out.mjs';
import { adoptMesh, adoptScene, makeMats, openMask, ADOPTED } from '../src/xem/adopt.js';

const FIX = fileURLToPath(new URL('./fixtures/saban/du-an/mau/', import.meta.url));
async function modelMau() {
  const r = async f => JSON.parse(await fs.readFile(FIX + f, 'utf8'));
  const duAn = await r('du-an.json'), lo = await r('lo.json'), nen = await r('nen.json');
  return buildEngineModel({ duAn: { ...duAn, id: 'mau' }, lo: lo.lo ?? lo, nen, congTrinh: [], thuVien: [] }, { density: 0.8 });
}

/** GLB (Buffer) → scene của GLTFLoader, như bộ nạp của TilesRenderer (meshopt). */
async function parse(buf) {
  const l = new GLTFLoader();
  l.setMeshoptDecoder(MeshoptDecoder);
  const g = await l.parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  return g.scene;
}
const meshes = root => { const out = []; root.traverse(o => { if (o.isMesh) out.push(o); }); return out; };

async function nhaGlb() {
  const M = await modelMau();
  const bb = buildBuildings(M.buildings.slice(0, 4));
  const nha = new THREE.Mesh(bb.geometry, buildingMaterial());
  nha.name = 'Nhà';
  return { src: nha, scene: await parse((await writeGlb([nha])).buf) };
}

test('(a) GLB nhà từ writeGlb → GLTFLoader: thuộc tính tên `_ainfo` (hạ chữ thường) → adoptMesh đổi thành aInfo, giữ giá trị; vật liệu vá shader', async () => {
  const { src, scene } = await nhaGlb();
  const mesh = meshes(scene).find(m => m.material.name === 'nha');
  assert.ok(mesh, 'có mesh vật liệu nha');
  // GLTFLoader: thuộc tính tùy biến glTF `_AINFO` → tên THREE `_ainfo` (attributeName.toLowerCase())
  assert.ok(mesh.geometry.getAttribute('_ainfo'), `thuộc tính đọc được: ${Object.keys(mesh.geometry.attributes)}`);
  assert.equal(mesh.geometry.getAttribute('aInfo'), undefined);
  const before = Float32Array.from(mesh.geometry.getAttribute('_ainfo').array);
  const loaded = mesh.material;
  const mats = makeMats();
  adoptMesh(mesh, mats);
  const a = mesh.geometry.getAttribute('aInfo');
  assert.ok(a, 'có aInfo');
  assert.equal(a.itemSize, 4);
  assert.deepEqual(Array.from(a.array), Array.from(before), 'giá trị aInfo giữ nguyên');
  assert.equal(mesh.geometry.getAttribute('_ainfo'), undefined, 'bỏ tên cũ');
  // tập giá trị (kind, seed…) trùng nguồn: weld đổi thứ tự đỉnh nhưng không đổi giá trị
  const key = arr => { const s = new Set(); for (let i = 0; i < arr.length; i += 4) s.add(`${arr[i + 2]}|${arr[i + 3]}`); return [...s].sort(); };
  assert.deepEqual(key(a.array), key(src.geometry.getAttribute('aInfo').array), 'cùng tập (kind, seed) như hình nguồn');
  assert.equal(mesh.material, mats.nha);
  assert.notEqual(mesh.material, loaded);
  assert.equal(mesh.material.name, 'nha');
  assert.equal(typeof mesh.material.onBeforeCompile, 'function');
  assert.equal(mesh.material.customProgramCacheKey(), 'building');
  assert.equal(mesh.material.vertexColors, true);
  assert.ok(mesh.geometry.getAttribute('color'), 'màu đỉnh COLOR_0 còn (vertexColors)');
  assert.equal(mesh.castShadow, true);
  assert.equal(mesh.receiveShadow, true);
});

test('(a′) GLB đường: `_aroad` → aRoad, vật liệu duong vá shader, không đổ bóng (mặt phẳng)', async () => {
  const M = await modelMau();
  const st = composeStatic({ areaRing: M.areaRing, osm: M.osm, buildings: M.buildings, seed: M.seed, groundColor: M.groundColor });
  const road = st.items.find(i => i.name === 'Đường').object;
  const scene = await parse((await writeGlb([road])).buf);
  const mesh = meshes(scene).find(m => m.material.name === 'duong');
  assert.ok(mesh.geometry.getAttribute('_aroad'));
  const mats = makeMats();
  adoptMesh(mesh, mats);
  assert.equal(mesh.geometry.getAttribute('aRoad').itemSize, 4);
  assert.equal(mesh.material, mats.duong);
  assert.equal(mesh.material.customProgramCacheKey(), 'road');
  assert.equal(mesh.castShadow, false);
  assert.equal(mesh.receiveShadow, true);
});

test('(b) vật liệu tên lạ (cay, rỗng, "xyz") → giữ nguyên vật liệu, chỉ bật nhận bóng', () => {
  const mats = makeMats();
  for (const name of ['cay', '', 'xyz', 'nen', 'lo']) {
    const m = new THREE.MeshStandardMaterial({ color: 0x6b4a33 });
    m.name = name;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), m);
    adoptMesh(mesh, mats);
    assert.equal(mesh.material, m, `"${name}" giữ vật liệu`);
    assert.equal(mesh.material.onBeforeCompile.toString(), THREE.Material.prototype.onBeforeCompile.toString(), `"${name}" không vá shader`);
    assert.equal(mesh.receiveShadow, true);
  }
  assert.ok(!ADOPTED.includes('cay') && ADOPTED.includes('nha'));
});

test('(c) Traffic dựng từ JSON.parse(JSON.stringify(network)) (như mang-duong.json) có cùng số cạnh', async () => {
  const M = await modelMau();
  const st = composeStatic({ areaRing: M.areaRing, osm: M.osm, buildings: M.buildings, seed: M.seed, groundColor: M.groundColor });
  assert.ok(st.network.length > 0, 'fixture có mạng đường');
  const direct = new Traffic(st.network, M.areaRing, M.seed, 'industrial');
  const viaJson = new Traffic(JSON.parse(JSON.stringify(st.network)), M.areaRing, M.seed, 'industrial');
  assert.ok(direct.edges.length > 0);
  assert.equal(viaJson.edges.length, direct.edges.length);
  assert.equal(viaJson.lenInsideKm, direct.lenInsideKm);
  assert.equal(viaJson.setHour(8), direct.setHour(8), 'cùng số xe lúc 8 giờ');
});

test('(d) adoptScene: duyệt mesh lồng nhau; tên lạ để nguyên', async () => {
  const { scene } = await nhaGlb();
  const odd = new THREE.MeshStandardMaterial();
  odd.name = 'cong-trinh-tho';
  const oddMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), odd);
  const outer = new THREE.Group(), inner = new THREE.Group();
  outer.add(inner);
  inner.add(scene, oddMesh);
  const mats = makeMats();
  const n = adoptScene(outer, mats);
  const nha = meshes(outer).filter(m => m.material.name === 'nha');
  assert.ok(nha.length >= 1);
  assert.ok(nha.every(m => m.material === mats.nha && m.geometry.getAttribute('aInfo')));
  assert.equal(oddMesh.material, odd);
  assert.equal(n, nha.length, 'trả số mesh đã đổi vật liệu');
});

test('(e) vật liệu dùng chung: hai mesh nha từ hai GLB khác nhau → CÙNG một vật liệu', async () => {
  const a = (await nhaGlb()).scene, b = (await nhaGlb()).scene;
  const mats = makeMats();
  adoptScene(a, mats);
  adoptScene(b, mats);
  const ma = meshes(a).find(m => m.material.name === 'nha'), mb = meshes(b).find(m => m.material.name === 'nha');
  assert.notEqual(ma, mb);
  assert.equal(ma.material, mb.material);
  assert.equal(ma.material, mats.nha);
});

test('(f) InstancedMesh (EXT_mesh_gpu_instancing): giữ isInstancedMesh + count; màu bản sao `_COLOR` → instanceColor', async () => {
  const trees = [{ x: 0, y: 0, s: 1, kind: 'street' }, { x: 10, y: 5, s: 1.2, kind: 'park' }, { x: -7, y: 3, s: 0.9, kind: 'street' }, { x: 3, y: -9, s: 1, kind: 'park' }];
  const src = buildTrees(trees, 7, false).filter(m => m.isInstancedMesh && m.count > 0 && m.instanceColor);
  assert.ok(src.length, 'có tán cây có màu bản sao');
  const scene = await parse((await writeGlb(src)).buf);
  const inst = meshes(scene).filter(m => m.isInstancedMesh && m.geometry.getAttribute('_COLOR'));
  assert.ok(inst.length, 'GLTFLoader đọc màu bản sao thành thuộc tính `_COLOR` (chỉ `_COLOR_0` mới thành instanceColor)');
  const mats = makeMats();
  for (const m of inst) {
    const count = m.count;
    const col = Float32Array.from(m.geometry.getAttribute('_COLOR').array);
    const mat = m.material;
    adoptMesh(m, mats);
    assert.equal(m.isInstancedMesh, true);
    assert.equal(m.count, count);
    assert.ok(m.instanceColor, 'có instanceColor');
    assert.deepEqual(Array.from(m.instanceColor.array).slice(0, count * 3), Array.from(col).slice(0, count * 3));
    assert.equal(m.geometry.getAttribute('_COLOR'), undefined);
    assert.equal(m.material, mat, 'cay: giữ vật liệu');
    assert.equal(m.castShadow, true);
  }
  const total = inst.reduce((s, m) => s + m.count, 0);
  assert.equal(total, src.reduce((s, m) => s + m.count, 0), 'tổng số bản sao như nguồn');
});

test('(f′) cột đèn instanced: vật liệu den vá shader dùng chung; aLamp suy từ màu đỉnh khớp aLamp của engine', async () => {
  const lamps = [{ x: 0, y: 0, base: 0, yaw: 0, tall: true }, { x: 20, y: 0, base: 0, yaw: 1, tall: true }, { x: 0, y: 30, base: 0, yaw: 2, tall: false }];
  const g = buildLamps(lamps, lampMaterial(), lampPoolMaterial());
  const posts = g.children.filter(o => o.name === 'Cột đèn');
  // engine: aLamp = 1 đúng ở đỉnh màu bóng đèn (#e8e2d0), 0 ở cột/cần (#5d636b)
  const engine = new Map();
  for (const p of posts) {
    const c = p.geometry.getAttribute('color'), a = p.geometry.getAttribute('aLamp');
    for (let i = 0; i < c.count; i++) engine.set(c.getX(i).toFixed(3), a.getX(i));
  }
  assert.deepEqual([...new Set(engine.values())].sort(), [0, 1]);
  const scene = await parse((await writeGlb(posts)).buf);
  const got = meshes(scene).filter(m => m.material.name === 'den');
  assert.equal(got.length, posts.length);
  const mats = makeMats();
  for (const m of got) {
    const count = m.count;
    adoptMesh(m, mats);
    assert.equal(m.isInstancedMesh, true);
    assert.equal(m.count, count);
    assert.equal(m.material, mats.den);
    const c = m.geometry.getAttribute('color'), a = m.geometry.getAttribute('aLamp');
    assert.ok(a, 'có aLamp');
    let lit = 0;
    for (let i = 0; i < c.count; i++) {
      const want = engine.get(c.getX(i).toFixed(3));
      assert.ok(want !== undefined, `màu đỉnh ${c.getX(i)} có trong nguồn`);
      assert.equal(a.getX(i), want, `đỉnh ${i}`);
      lit += a.getX(i);
    }
    assert.ok(lit > 0, 'có đỉnh bóng đèn');
  }
});

test('openMask: mặt nạ cắt khu trắng phủ mọi điểm (tile đã cắt hình học theo areaRing)', () => {
  openMask();
  const t = U.uMask.value;
  assert.ok(t?.isTexture);
  assert.deepEqual(Array.from(t.image.data), [255, 255, 255, 255]);
  const r = U.uMaskRect.value;
  for (const [x, y] of [[0, 0], [-5000, 3000], [12000, -9000]]) {
    const u = (x - r.x) / r.z, v = (y - r.y) / r.w;
    assert.ok(u > 0 && u < 1 && v > 0 && v < 1, `${x},${y} trong mặt nạ`);
  }
});

test('makeMats: mỗi tên một vật liệu; cau là đường hai mặt; tên khớp bộ dựng', () => {
  const m = makeMats();
  for (const k of ADOPTED) assert.equal(m[k].name, k, k);
  assert.equal(m.cau.side, THREE.DoubleSide);
  assert.equal(m.cau.customProgramCacheKey(), roadMaterial().customProgramCacheKey());
  assert.equal(m.duong.side, THREE.FrontSide);
});

// ---- D3: đường nội bộ lô (lớp mat-phang, vật liệu `duong-noi-bo`, y 0,03) cần polygonOffset như trang sửa ----
/** Mesh như buildSurveyedLotRoads của trang sửa (src/saban/duong-noi-bo-mesh.js:46) + tên vật liệu bộ dựng (layer-sources.mjs). */
function noiBoMesh(x0) {
  const g = new THREE.PlaneGeometry(40, 6).rotateX(-Math.PI / 2).translate(x0, 0.03, 0);
  const m = new THREE.MeshStandardMaterial({ color: '#606264', roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  m.name = 'duong-noi-bo';
  const mesh = new THREE.Mesh(g, m);
  mesh.name = 'Đường nội bộ';
  return mesh;
}

test('(D3) duong-noi-bo: glTF mất polygonOffset → adoptMesh gán vật liệu dùng chung có polygonOffset −2/−2, giữ màu/nhám như trang sửa', async () => {
  const a = await parse((await writeGlb([noiBoMesh(0)])).buf);
  const b = await parse((await writeGlb([noiBoMesh(100)])).buf);
  const ma = meshes(a).find(m => m.material.name === 'duong-noi-bo'), mb = meshes(b).find(m => m.material.name === 'duong-noi-bo');
  assert.ok(ma && mb, 'có mesh vật liệu duong-noi-bo');
  assert.equal(ma.material.polygonOffset, false, 'glTF không mang polygonOffset (nguyên nhân D3)');
  const loadedA = ma.material, loadedB = mb.material;
  const mats = makeMats();
  adoptMesh(ma, mats);
  adoptMesh(mb, mats);
  const m = ma.material;
  assert.notEqual(m, loadedA, 'không sửa tại chỗ vật liệu của tile (tile dỡ ra sẽ huỷ nó)');
  assert.equal(mb.material, m, 'cùng MỘT vật liệu cho mọi tile');
  assert.equal(mats['duong-noi-bo'], m);
  assert.equal(m.name, 'duong-noi-bo');
  assert.equal(m.polygonOffset, true);
  assert.equal(m.polygonOffsetFactor, -2);
  assert.equal(m.polygonOffsetUnits, -2);
  assert.equal(m.depthWrite, true);
  assert.equal(m.transparent, false);
  assert.equal(m.color.getHexString(), loadedA.color.getHexString(), 'màu của glTF');
  assert.equal(m.color.getHexString(), '606264');
  assert.equal(m.roughness, 0.95);
  assert.equal(m.metalness, 0);
  assert.equal(m.vertexColors, loadedA.vertexColors);
  assert.equal(ma.castShadow, false, 'mặt phẳng không đổ bóng');
  assert.equal(ma.receiveShadow, true);
  // không đụng vật liệu tile gốc (thư viện huỷ chúng khi dỡ tile)
  assert.equal(loadedA.polygonOffset, false);
  assert.equal(loadedB.polygonOffset, false);
  // lặp lại: không đổi
  adoptMesh(ma, mats);
  assert.equal(ma.material, m);
  assert.equal(Object.keys(mats).filter(k => k === 'duong-noi-bo').length, 1);
  // tên lạ vẫn để nguyên; tên khác của mat-phang (nen) không bị gán offset
  const nen = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  nen.name = 'nen';
  const nm = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), nen);
  adoptMesh(nm, mats);
  assert.equal(nm.material, nen);
  assert.equal(nen.polygonOffset, false);
});
