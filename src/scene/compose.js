// Lắp hình thuần THREE từ dữ liệu cảnh (không DOM, không Stage, không camera): dùng chung cho World (trang sửa)
// và bộ dựng tile phía Node. World.setModel → composeStatic; _prepareChunks → chunkify; _buildChunk → composeChunk.
import * as THREE from 'three';
import { buildingMaterial, roadMaterial, glowMaterial, trafficMaterial, waterMaterial, flatMaterial, lampMaterial, lampPoolMaterial, vehicleMaterial } from './materials.js';
import {
  buildGround, buildBuildings, buildTanks, autoBridges, buildSignals, buildRoads, buildPiers, buildWater, buildGreens, buildBarriers,
  placeTrees, buildTrees, placeLamps, buildLamps, buildSolar, buildParked,
} from './builders.js';
import { models as vehicleModels } from './traffic.js';

/**
 * Phần tĩnh của cảnh (nền, mảng xanh, nước, đường, cầu, rào, vầng sáng, lớp giao thông) + vị trí cây/đèn.
 * data: { areaRing (CCW, mét), osm, buildings, seed, treeDensity, groundColor, yardOk, siteOk, fixedLamps, extraLamps }.
 * Trả { items: [{ name, object, cast, receive }], network, junctions, trees, lamps, scale }.
 */
export function composeStatic(data) {
  const { areaRing, osm, buildings, seed } = data;
  let a2 = 0; for (let i = 0, n = areaRing.length, j = n - 1; i < n; j = i++) a2 += (areaRing[j][0] - areaRing[i][0]) * (areaRing[j][1] + areaRing[i][1]);
  const scale = Math.max(1, Math.abs(a2 / 2) / 2e6); // khu lớn hơn 2 km² thì nới giới hạn cây, đèn

  const items = [];
  const add = (object, { cast = false, receive = true, name } = {}) => { if (name) object.name = name; items.push({ name: name ?? object.name, object, cast, receive }); return object; };

  const groundMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  groundMat.name = 'nen';
  add(new THREE.Mesh(buildGround(areaRing, 14, data.groundColor), groundMat), { name: 'Nền' });

  const greens = buildGreens(osm.greens);
  if (greens) add(new THREE.Mesh(greens, flatMaterial('green')), { name: 'Mảng xanh' });

  const water = buildWater(osm.waterAreas, osm.waterLines);
  if (water) add(new THREE.Mesh(water, waterMaterial()), { name: 'Mặt nước' });

  const allRoads = autoBridges(osm.roads, osm.waterAreas, osm.waterLines);
  const roads = buildRoads(allRoads, osm.rails, areaRing, osm.junctions || []);
  add(new THREE.Mesh(roads.surface, roadMaterial()), { name: 'Đường' });
  if (roads.sides) { const m = roadMaterial(); m.name = 'cau'; m.side = THREE.DoubleSide; add(new THREE.Mesh(roads.sides, m), { cast: true, name: 'Cầu' }); }
  if (roads.piers.length) add(buildPiers(roads.piers), { cast: true, name: 'Trụ cầu' });
  if (roads.signals.length) add(buildSignals(roads.signals)); // nhóm: tên 'Đèn giao thông' và cast/receive từng mesh do bộ dựng đặt
  if (roads.glow) add(new THREE.Mesh(roads.glow, glowMaterial()), { receive: false, name: '_glow' }).renderOrder = 2;
  if (roads.traffic) add(new THREE.Mesh(roads.traffic, trafficMaterial()), { receive: false, name: '_traffic' }).renderOrder = 3;

  const barriers = buildBarriers(osm.barriers, areaRing);
  if (barriers) {
    const m = new THREE.MeshStandardMaterial({ color: 0xcbc2b0, roughness: 0.9 });
    m.name = 'rao';
    add(new THREE.Mesh(barriers, m), { cast: true, name: 'Tường rào' });
  }

  // cột đèn: đường xe (có cao độ, gồm cả cầu) + lối đi bộ mặt đất
  // siteOk(x, y) (tuỳ chọn, trang sa bàn): bỏ cây/đèn sinh tự động ngoài khu thật (vùng dựng areaRing rộng hơn ranh)
  const site = typeof data.siteOk === 'function' ? o => data.siteOk(o.x, o.y) : null;
  let lamps = data.fixedLamps ? data.fixedLamps : placeLamps({ network: roads.network, paths: osm.roads.filter(rd => rd.path && !(rd.layer > 0)), areaRing, seed, max: Math.round(Math.min(14000, 4000 * scale)) }).concat(data.extraLamps || []);
  if (site) lamps = lamps.filter(site);
  let trees = placeTrees({ osm, buildings, areaRing, seed, density: data.treeDensity ?? 0.7, yardOk: data.yardOk, max: Math.round(Math.min(60000, 24000 * scale)) });
  if (site) trees = trees.filter(site);
  // treeOk(x, y) (tuỳ chọn): lọc riêng cho cây (vd. lô trống không có cây quanh ranh)
  if (typeof data.treeOk === 'function') trees = trees.filter(o => data.treeOk(o.x, o.y));

  return { items, network: roads.network, junctions: osm.junctions || [], trees, lamps, scale, trafficSpans: roads.traffic ? roads.trafficSpans : null };
}

/** Chia nhà, cây, đèn, pin, xe đỗ theo ô vuông (cạnh = max(300, min(700, radius / 3)) mét). */
export function chunkify({ buildings, trees, lamps, solar, parked }, radius) {
  const cs = Math.max(300, Math.min(700, radius / 3));
  const map = new Map();
  const get = (x, y) => {
    const i = Math.floor(x / cs), j = Math.floor(y / cs), k = i + ',' + j;
    let c = map.get(k);
    if (!c) map.set(k, (c = { key: k, cx: (i + 0.5) * cs, cy: (j + 0.5) * cs, buildings: [], trees: [], lamps: [], solar: [], parked: [], built: false }));
    return c;
  };
  for (const b of buildings) get(b.c[0], b.c[1]).buildings.push(b);
  for (const t of trees) get(t.x, t.y).trees.push(t);
  for (const l of lamps) get(l.x, l.y).lamps.push(l);
  for (const p of solar) get(p.x, p.y).solar.push(p);
  for (const p of parked) get(p.x, p.y).parked.push(p);
  return { chunks: [...map.values()], chunkSize: cs };
}

/** Vật liệu dùng chung cho mọi ô. */
export function makeChunkMaterials() {
  return { building: buildingMaterial(), lamp: lampMaterial(), pool: lampPoolMaterial(), vehicle: vehicleMaterial(), carGeo: vehicleModels().car };
}

/** Dựng một ô. ctx: { mats, chunkSeed, treeLite, lampsOn }. Trả { group, buildingMeshes, lampGroup } — không sửa `c`. */
export function composeChunk(c, { mats, chunkSeed, treeLite, lampsOn }) {
  const g = new THREE.Group();
  g.name = 'Ô ' + c.key;
  const buildingMeshes = [];
  let lampGroup = null;
  const near = o => { o.userData.near = true; return o; };
  const rest = c.buildings;
  if (rest.length) {
    const bb = buildBuildings(rest);
    const m = new THREE.Mesh(bb.geometry, mats.building);
    m.castShadow = m.receiveShadow = true; m.name = 'Nhà';
    m.userData.buildings = rest;
    g.add(m); buildingMeshes.push(m);
    if (bb.detail) { const d = new THREE.Mesh(bb.detail, mats.building); d.castShadow = d.receiveShadow = true; d.name = 'Chi tiết nhà'; d.userData.buildings = rest; g.add(near(d)); buildingMeshes.push(d); }
    if (bb.tanks.length) { const t = buildTanks(bb.tanks); t.name = 'Bồn nước'; g.add(near(t)); }
  }
  if (c.trees.length) {
    // một nửa số cây luôn hiện, nửa còn lại chỉ hiện khi nhìn gần
    const major = [], minor = [];
    c.trees.forEach((t, i) => (i % 2 ? minor : major).push(t));
    const h = hashChunk(c.key) ^ chunkSeed;
    for (const m of buildTrees(major, h, treeLite)) { m.name = 'Cây'; g.add(m); }
    if (minor.length) for (const m of buildTrees(minor, h ^ 0x55, treeLite)) { m.name = 'Cây'; g.add(near(m)); }
  }
  if (c.lamps.length) {
    const lg = buildLamps(c.lamps, mats.lamp, mats.pool);
    lg.name = 'Đèn đường';
    for (const o of lg.children) if (o.name === 'Cột đèn') near(o);
    lg.visible = lampsOn;
    lampGroup = lg;
    g.add(lg);
  }
  if (c.solar.length) { const m = buildSolar(c.solar); m.name = 'Pin mặt trời'; g.add(m); }
  if (c.parked.length) { const m = buildParked(c.parked, mats.carGeo, mats.vehicle); m.name = 'Xe đỗ'; g.add(near(m)); }
  return { group: g, buildingMeshes, lampGroup };
}

function hashChunk(k) { let h = 2166136261; for (let i = 0; i < k.length; i++) { h ^= k.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
