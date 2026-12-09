// Dữ liệu engine (buildEngineModel → composeStatic / composeChunk) → "nguồn" của từng lớp tile (spec 5.2, 5.3). Thuần THREE.
// Một nguồn = danh sách đơn vị có điểm neo (x Đông, y Bắc, mét cục bộ) + hàm dựng hình từ một tập đơn vị; layer-tiles.mjs chia
// đơn vị vào cây tile rồi gọi hàm dựng cho từng ô. Hai kiểu nguồn:
// - 'whole': mọi hình đều là mức xa (đường, nước, nền, lô…); build(units) → Object3D[] — gọi cho cả cây con của nút giữ mức xa.
// - 'chunk': nhà, đèn, pin, xe đỗ — build(units, key) gọi composeChunk một lần cho mỗi lá → [{ object, near }]; hình
//   `userData.near` (chi tiết nhà, bồn nước, nửa phụ của cây, cột đèn, xe đỗ) ở lá, phần còn lại lên nút giữ mức xa.
//   Cây: nguồn 'chunk' riêng (treeSource) — biến thể tính theo ô chunkify của trang sửa, bản sao chia vào lá theo vị trí cây.
//
// Phẳng / không phẳng (quy tắc cắt theo areaRing) — theo TÊN mục của composeStatic:
// - phẳng (FLAT): 'Nền', 'Mảng xanh', 'Mặt nước', 'Đường', 'Đường nội bộ' → clipToRing (không đỉnh nào ra ngoài areaRing);
// - còn lại là vật 3D: giữ / bỏ nguyên từng đơn vị theo điểm neo trong areaRing — tam giác (Cầu, Tường rào: trọng tâm),
//   bản sao instancing (Trụ cầu, Đèn giao thông: vị trí), nhà (tâm b.c), cây/đèn/pin/xe (x, y). Không cắt hình.
import * as THREE from 'three';
import { buildEngineModel, lotsWithModels } from '../../src/saban/engine-model.js';
import { composeStatic, composeChunk, chunkify, makeChunkMaterials } from '../../src/scene/compose.js';
import { buildSurveyedLotRoads } from '../../src/saban/duong-noi-bo-mesh.js';
import { lotToLocal } from '../../src/saban/lots.js';
import { pointInRing } from '../../src/geo.js';
import { clipToRing, flattenOverlaps } from './clip.mjs';

/** Mục của composeStatic → lớp (null = bỏ: lớp phủ MeshBasic của trang sửa). Tên lạ → lỗi (compose.js đổi thì phải sửa ở đây). */
export const STATIC_LAYER = {
  'Nền': 'mat-phang', 'Mảng xanh': 'mat-phang',
  'Mặt nước': 'duong-nuoc', 'Đường': 'duong-nuoc', 'Cầu': 'duong-nuoc', 'Trụ cầu': 'duong-nuoc', 'Đèn giao thông': 'duong-nuoc',
  'Tường rào': 'duong-nuoc',
  '_glow': null, '_traffic': null,
};
/** Hình composeChunk → lớp. Nhóm 'Đèn đường' được trải ra; '_lampPool' (quầng sáng đêm, MeshBasic) bỏ. */
export const CHUNK_LAYER = {
  'Nhà': 'nha', 'Chi tiết nhà': 'nha', 'Bồn nước': 'nha',
  'Cây': 'cay-den', 'Cột đèn': 'cay-den', 'Pin mặt trời': 'cay-den', 'Xe đỗ': 'cay-den',
};
/** Hình phẳng: cắt theo areaRing. */
export const FLAT = new Set(['Nền', 'Mảng xanh', 'Mặt nước', 'Đường', 'Đường nội bộ']);
/** Hình phẳng có lớp chồng nhau trong một mesh: bỏ phần bị tam giác sau phủ trước khi chia tile (clip.mjs flattenOverlaps). */
export const FLATTEN = new Set(['Mảng xanh']);

/** Mặt lô: cao hơn mảng xanh/đường (≤ 0,1 m), dưới viền lô trang sửa (0,22). Màu khi loại đất không có trong mauLoaiDat. */
export const LO_Y = 0.15;
export const LO_GREY = '#9e9e9e';
/** Giá trị thay cho chỉ tiêu lô thiếu / không phải số (mat_do, tang_cao). */
export const MISSING = -1;

/** Bảng thuộc tính nhà: một hàng mỗi bản ghi nhà (userData.buildings[bIndex]). */
export const NHA_FEATURES = {
  name: 'nha', ids: 'bIndex',
  types: { ma_lo: 'STRING', nguon: 'STRING', chieu_cao: 'FLOAT32' },
  rowsOf: o => o.userData.buildings ?? null,
  row: b => ({ ma_lo: b.lot == null ? '' : String(b.lot), nguon: b.source === 'survey' ? 'survey' : 'uoc-tinh', chieu_cao: Number.isFinite(b.height) ? b.height : 0 }),
};
/** Bảng thuộc tính lô. */
export const LO_FEATURES = {
  name: 'lo', ids: 'fIndex',
  types: { ma_lo: 'STRING', loai_dat: 'STRING', mat_do: 'FLOAT32', tang_cao: 'INT32' },
  rowsOf: o => o.userData.lots ?? null,
  row: l => {
    const ct = l.chiTieu || {};
    return { ma_lo: l.ma == null ? '' : String(l.ma), loai_dat: ct.loaiDat == null ? '' : String(ct.loaiDat), mat_do: numOr(ct.matDo, MISSING), tang_cao: intOr(ct.tangCao, MISSING) };
  },
};
function numOr(v, d) {
  const n = typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v) ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : d;
}
/** Số nguyên (chuỗi số được nhận); khoảng '10-40', '-', null → d. */
function intOr(v, d) { const n = numOr(v, null); return n == null ? d : Math.round(n); }

const ringAnchor = ring => (x, y) => pointInRing(x, y, ring);

/** Hình phẳng/tam giác → nguồn 'whole': mỗi tam giác một đơn vị (neo = trọng tâm). */
function triSource(mesh, ring, inRing) {
  const clip = FLAT.has(mesh.name);
  // mảng xanh: nhiều lớp chồng trong một mesh, thứ tự vẽ quyết định lớp nào hiện — tile không giữ được thứ tự đó (flattenOverlaps)
  const g0 = FLATTEN.has(mesh.name) ? flattenOverlaps(mesh.geometry) : mesh.geometry;
  const g = clip ? clipToRing(g0, ring) : g0.index ? g0.toNonIndexed() : g0;
  const pos = g.getAttribute('position');
  const units = [];
  for (let t = 0; t < pos.count / 3; t++) {
    const i = t * 3;
    const x = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3, y = -(pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    if (!clip && !inRing(x, y)) continue;
    units.push({ x, y, t });
  }
  const names = Object.keys(g.attributes);
  return {
    name: mesh.name, kind: 'whole', units, clipFailed: g.userData.clipFailed ?? 0, triFailed: g.userData.triFailed ?? 0,
    build(us) {
      const out = new THREE.BufferGeometry();
      for (const n of names) {
        const a = g.getAttribute(n), k = a.itemSize, arr = new Float32Array(us.length * 3 * k);
        const src = a.array;
        us.forEach((u, j) => { arr.set(src.subarray(u.t * 3 * k, (u.t + 1) * 3 * k), j * 3 * k); });
        out.setAttribute(n, new THREE.BufferAttribute(arr, k));
      }
      const m = new THREE.Mesh(out, mesh.material);
      m.name = mesh.name;
      return [m];
    },
  };
}

/** InstancedMesh hoặc nhóm InstancedMesh cùng vị trí bản sao (Đèn giao thông) → nguồn 'whole', mỗi bản sao một đơn vị. */
function instSource(obj, inRing) {
  const parts = obj.isInstancedMesh ? [obj] : obj.children;
  if (!parts.length || !parts.every(p => p.isInstancedMesh)) throw new Error(`layers: "${obj.name}" không phải InstancedMesh`);
  const m = new THREE.Matrix4(), units = [];
  for (let i = 0; i < parts[0].count; i++) {
    parts[0].getMatrixAt(i, m);
    const x = m.elements[12], y = -m.elements[14];
    if (inRing(x, y)) units.push({ x, y, i });
  }
  return {
    name: obj.name, kind: 'whole', units,
    build(us) {
      const meshes = parts.map(p => {
        const q = new THREE.InstancedMesh(p.geometry, p.material, us.length);
        us.forEach((u, j) => {
          p.getMatrixAt(u.i, m); q.setMatrixAt(j, m);
          if (p.instanceColor) { const c = new THREE.Color(); p.getColorAt(u.i, c); q.setColorAt(j, c); }
        });
        q.name = obj.isInstancedMesh ? obj.name : p.name || obj.name;
        return q;
      });
      if (obj.isInstancedMesh) return meshes;
      const g = new THREE.Group();
      g.name = obj.name;
      g.add(...meshes);
      return [g];
    },
  };
}

/**
 * Nhà / cây-đèn-pin-xe → nguồn 'chunk'. lists: { buildings, trees, lamps, solar, parked } (đã lọc theo areaRing).
 * build(units, key): composeChunk trên đúng các đơn vị đó → [{ object, near }], nhóm 'Đèn đường' trải ra, tên '_…' bỏ.
 */
function chunkSource(name, lists, ctx, layer) {
  const units = [];
  for (const type of ['buildings', 'trees', 'lamps', 'solar', 'parked']) {
    for (const rec of lists[type] || []) {
      const [x, y] = type === 'buildings' ? rec.c : [rec.x, rec.y];
      units.push({ x, y, type, rec });
    }
  }
  return {
    name, kind: 'chunk', units,
    build(us, key) {
      const c = { key, buildings: [], trees: [], lamps: [], solar: [], parked: [] };
      for (const u of us) c[u.type].push(u.rec);
      const r = composeChunk(c, ctx);
      const out = [];
      const take = o => {
        if (o.name.startsWith('_')) return;
        if (CHUNK_LAYER[o.name] !== layer) throw new Error(`layers: hình "${o.name}" của composeChunk không thuộc lớp ${layer}`);
        out.push({ object: o, near: !!o.userData.near });
      };
      for (const o of r.group.children) {
        if (o.isMesh) take(o);
        else if (o.name === 'Đèn đường') o.children.forEach(take);
        else throw new Error(`layers: hình lạ "${o.name}" từ composeChunk`);
      }
      return out;
    },
  };
}

/**
 * Cây → nguồn 'chunk' có biến thể (dáng tán, xoay, cỡ, màu, hoa) GIỐNG HỆT trang sửa. buildTrees rút số ngẫu nhiên theo thứ tự cây
 * trong ô với hạt giống hashChunk(key ô) ^ chunkSeed (compose.js composeChunk) — trang sửa chia ô bằng chunkify (cạnh theo bán kính
 * khu, key "i,j"), không phải theo ô tile. Nên ở đây chạy LẠI đúng đường của trang sửa: chunkify cùng danh sách cây (đủ cả cây ngoài
 * areaRing, cùng thứ tự), composeChunk từng ô với key gốc; rồi gán từng bản sao (tán + thân) về cây của nó theo vị trí, bỏ cây ngoài
 * areaRing. build(units): gộp bản sao theo khe (3 dáng tán + thân) × (nửa chính / nửa phụ `near`) — hình khe dùng chung.
 * trees: st.trees; radius: như World.setModel (max(50, khoảng cách xa nhất của areaRing tới gốc)).
 */
function treeSource(trees, ctx, radius, inRing) {
  const { chunks } = chunkify({ buildings: [], trees, lamps: [], solar: [], parked: [] }, radius);
  const slots = [];  // khe 0–3: nửa chính (tán dáng 0, 1, 2, thân); 4–7: nửa phụ (near) — { geometry, material } của ô đầu tiên
  const units = [];
  const m = new THREE.Matrix4(), mt = new THREE.Matrix4(), col = new THREE.Color();
  const posKey = (x, z) => x + ',' + z; // toạ độ Float32 của instanceMatrix
  for (const c of chunks) {
    const r = composeChunk(c, ctx);
    const byPos = new Map();
    for (const t of c.trees) {
      const k = posKey(Math.fround(t.x), Math.fround(-t.y));
      if (!byPos.has(k)) byPos.set(k, []);
      byPos.get(k).push(t);
    }
    // composeChunk: buildTrees(nửa chính) rồi buildTrees(nửa phụ), mỗi lần [tán dáng 0, 1, 2, thân] — thân theo thứ tự tán 0, 1, 2
    const cay = r.group.children.filter(o => o.name === 'Cây');
    if (cay.length !== 4 && cay.length !== 8) throw new Error(`layers: composeChunk trả ${cay.length} mesh cây (cần 4 hoặc 8)`);
    for (let call = 0; call * 4 < cay.length; call++) {
      const trunk = cay[call * 4 + 3];
      for (let k = 0; k < 4; k++) slots[call * 4 + k] ??= { geometry: cay[call * 4 + k].geometry, material: cay[call * 4 + k].material };
      let ti = 0;
      for (let k = 0; k < 3; k++) {
        const mesh = cay[call * 4 + k];
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, m);
          trunk.getMatrixAt(ti++, mt);
          const t = byPos.get(posKey(m.elements[12], m.elements[14]))?.shift();
          if (!t) throw new Error(`layers: bản sao cây ô ${c.key} không khớp cây nào`);
          if (!inRing(t.x, t.y)) continue;
          mesh.getColorAt(i, col);
          units.push({ x: t.x, y: t.y, slot: call * 4 + k, near: call === 1, crown: m.toArray(), color: col.toArray(), trunk: mt.toArray() });
        }
      }
    }
  }
  return {
    name: 'Cây', kind: 'chunk', units,
    build(us) {
      const per = slots.map(() => []);
      for (const u of us) { per[u.slot].push({ mat: u.crown, color: u.color }); per[u.near ? 7 : 3].push({ mat: u.trunk }); }
      const out = [];
      per.forEach((list, s) => {
        if (!list.length) return;
        const q = new THREE.InstancedMesh(slots[s].geometry, slots[s].material, list.length);
        list.forEach((e, j) => { q.setMatrixAt(j, m.fromArray(e.mat)); if (e.color) q.setColorAt(j, col.fromArray(e.color)); });
        q.name = 'Cây';
        if (s >= 4) q.userData.near = true;
        out.push({ object: q, near: s >= 4 });
      });
      return out;
    },
  };
}

/**
 * Lô → nguồn 'whole' (một đơn vị mỗi lô, neo = điểm trong lô); hình = mặt phẳng tô màu loại đất + fIndex + userData.lots.
 * Tam giác hoá ngay lúc lập nguồn: lô không ra tam giác nào (vành suy biến bị lotToLocal bỏ, ba điểm thẳng hàng, ShapeUtils lỗi)
 * không thành đơn vị, đếm vào `droppedLots`; lô còn mặt nhưng có phần (MultiPolygon) tam giác hoá lỗi → `triFailed`.
 */
function loSource(lots, localLots, mauLoaiDat, inRing) {
  const units = [];
  let droppedLots = 0, triFailed = 0;
  const v2 = p => new THREE.Vector2(p[0], p[1]);
  localLots.forEach((ll, i) => {
    const tris = [];
    let bad = 0;
    for (const part of ll.rings) {
      let t;
      try { t = THREE.ShapeUtils.triangulateShape(part[0].map(v2), part.slice(1).map(r => r.map(v2))); } catch { t = null; }
      const before = tris.length;
      const all = part.flat();
      for (const k of t || []) {
        let [a, b, c] = k.map(j => all[j]);
        if (!a || !b || !c) continue;
        const area2 = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (!(Math.abs(area2) > 1e-6)) continue; // < 0,5 mm²: nhiễu của điểm thẳng hàng sau phép chiếu
        if (area2 < 0) [b, c] = [c, b];
        tris.push(a, b, c);
      }
      if (tris.length === before) bad++;
    }
    if (!tris.length) { droppedLots++; return; }
    triFailed += bad;
    if (inRing(ll.center[0], ll.center[1])) units.push({ x: ll.center[0], y: ll.center[1], lot: lots[i], tris });
  });
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  mat.name = 'lo';
  const col = new THREE.Color();
  return {
    name: 'Lô', kind: 'whole', units, droppedLots, triFailed,
    build(us) {
      if (!us.length) return [];
      const pos = [], color = [], fid = [], rows = [];
      us.forEach((u, k) => {
        col.set(mauLoaiDat?.[u.lot.chiTieu?.phanLop] || LO_GREY);
        for (const p of u.tris) { pos.push(p[0], LO_Y, -p[1]); color.push(col.r, col.g, col.b); fid.push(k); }
        rows.push(u.lot);
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
      g.setAttribute('fIndex', new THREE.Float32BufferAttribute(fid, 1));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, mat);
      m.name = 'Lô';
      m.userData.lots = rows;
      return [m];
    },
  };
}

/**
 * Gói canh → { M, st, areaRing, proj, network, sources: { <lop>: Source[] }, stats } — lớp không có đơn vị nào thì không có khoá.
 * stats = { clipFailed, triFailed, droppedLots }: tổng số tam giác cắt hỏng / phần đa giác tam giác hoá hỏng (hình phẳng + lô)
 * / lô không có mặt nào — hình tương ứng bị bỏ khỏi tile; người gọi ghi lại (task 8: meta.json, nhật ký dựng).
 * Tham số như trang sa bàn (src/saban/scene.js construct): surveyed = canh.khaoSat, skipLots = lotsWithModels(canh),
 * density (mặc định 0.7), treeDensity 0.75, cây/đèn ngoài khu bỏ (siteOk).
 */
export function engineSources(canh, { density = 0.7, engineBuildings = true } = {}) {
  const surveyed = canh.khaoSat?.length ? canh.khaoSat : null;
  const M0 = buildEngineModel(canh, { surveyed, skipLots: lotsWithModels(canh), density });
  // như trang sửa (scene.js): công trình chỉ hiện khi lô có GLB gán — nhà ước tính / khảo sát của bộ dựng, pin mặt trời, xe đỗ KHÔNG
  // vẽ (lô ruộng, đất trống để trống) khi engineBuildings: false — bản dựng sản phẩm (layers.mjs) tắt; mặc định true giữ hành vi cũ.
  const M = engineBuildings ? M0 : { ...M0, buildings: [], solar: [], parked: [] };
  const { areaRing, proj } = M;
  const st = composeStatic({
    areaRing, osm: M.osm, buildings: M.buildings, seed: M.seed, treeDensity: 0.75,
    groundColor: M.groundColor, yardOk: M.yardOk, siteOk: M.siteOk, treeOk: engineBuildings ? null : M.treeOk, solar: M.solar, parked: M.parked, extraLamps: M.edgeLamps,
  });
  const inRing = ringAnchor(areaRing);
  const sources = { 'duong-nuoc': [], 'nha': [], 'cay-den': [], 'mat-phang': [], 'lo': [] };

  for (const { name, object } of st.items) {
    if (!(name in STATIC_LAYER)) throw new Error(`layers: mục "${name}" của composeStatic chưa được xếp lớp`);
    const lop = STATIC_LAYER[name];
    if (!lop) continue;
    sources[lop].push(object.isInstancedMesh || object.isGroup ? instSource(object, inRing) : triSource(object, areaRing, inRing));
  }

  if (surveyed) {
    const localLots = (canh.lo || []).map(l => lotToLocal(l, proj));
    const { mesh } = buildSurveyedLotRoads({ M, canh, localLots, surveyed });
    if (mesh) {
      mesh.material.name ||= 'duong-noi-bo'; // vật liệu riêng của lần gọi này; duong-noi-bo-mesh.js không đặt tên
      sources['mat-phang'].push(triSource(mesh, areaRing, inRing));
    }
  }

  const ctx = { mats: makeChunkMaterials(), chunkSeed: M.seed, treeLite: st.trees.length > 30000, lampsOn: true };
  const keep = (list, at) => (list || []).filter(o => inRing(...at(o)));
  const xy = o => [o.x, o.y];
  sources.nha.push(chunkSource('Nhà', { buildings: keep(M.buildings, b => b.c) }, ctx, 'nha'));
  let radius = 50; // như World.setModel → chunkify của trang sửa
  for (const [x, y] of areaRing) radius = Math.max(radius, Math.hypot(x, y));
  sources['cay-den'].push(treeSource(st.trees, ctx, radius, inRing));
  sources['cay-den'].push(chunkSource('Đèn, pin, xe', {
    lamps: keep(st.lamps, xy), solar: keep(M.solar, xy), parked: keep(M.parked, xy),
  }, ctx, 'cay-den'));

  const lots = canh.lo || [];
  sources.lo.push(loSource(lots, lots.map(l => lotToLocal(l, proj)), canh.duAn?.mauLoaiDat, inRing));

  const stats = { clipFailed: 0, triFailed: 0, droppedLots: 0 };
  for (const s of Object.values(sources).flat()) for (const k of Object.keys(stats)) stats[k] += s[k] ?? 0;
  for (const lop of Object.keys(sources)) {
    sources[lop] = sources[lop].filter(s => s.units.length);
    if (!sources[lop].length) delete sources[lop];
  }
  return { M, st, areaRing, proj, network: st.network, sources, stats };
}
