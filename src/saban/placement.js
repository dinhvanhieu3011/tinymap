// Lớp công trình trên cảnh sa bàn (spec 5.6): dựng chỗ đặt từ GLB, chọn, tay nắm dời/xoay, đặt bằng bấm, nhân bản.
// Phần quyết định thuần nằm ở placement-logic.js (test Node); tệp này là phần THREE + DOM (kiểm bằng e2e).
//
// Cây cảnh:  stage.model › 'Công trình' (root) › nhóm theo lớp (cong-trinh | cay | den | khac) ›
//   chỗ đặt đơn: gốc (userData.ctId; vị trí = điểm đặt = gốc mẫu, rotation.y = −xoay, scale = tiLe)
//                  › 'nâng' (y = groundOffset(bbox)) › bản sao GLB (đã nhân heSo) | hộp tạm | hộp lỗi
//   nhóm ≥ ngưỡng chỗ cùng mẫu (mặc định cây/đèn ≥ 20; trang sa bàn: mọi lớp ≥ 6): Group (userData.assetId) ›
//     một InstancedMesh cho mỗi Mesh của mẫu (userData.ids[instanceId] = ctId)
// Ma trận mỗi bản = T(điểm đặt) · R_y(−xoay) · S(tiLe) · T(0, nâng, 0) · (ma trận Mesh trong mẫu, gồm heSo) — giống hệt chỗ đặt đơn.
// Không gọi API: mọi thay đổi của người dùng phát qua onChange; chủ (main.js, Task 10) ghi máy chủ rồi gọi setPlacements.
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { placementToObject, objectToPlacementPatch } from './transform.js';
import { groundOffset } from './glb-util.js';
import {
  LOAI, loaiOf, groupForInstancing, diffPlacements, visualChanged, nextDuplicate, keyAction,
  placeholderBox, validBbox, yawOf, isClick, assetSignature,
} from './placement-logic.js';

const ACCENT = 0xff7a45;
const MIN_INSTANCES = 20;
const MERGE_MIN = 4; // mẫu có hơn chừng này Mesh: gộp theo vật liệu khi vẽ instanced

/** Bản sao Float32 không xen kẽ (meshopt: thuộc tính lượng tử hoá/xen kẽ) của thuộc tính itemSize cho trước. */
function floatAttr(attr, size) {
  const n = attr.count, out = new Float32Array(n * size);
  const get = [attr.getX, attr.getY, attr.getZ, attr.getW];
  for (let i = 0; i < n; i++) for (let k = 0; k < size; k++) out[i * size + k] = get[k].call(attr, i);
  return new THREE.BufferAttribute(out, size);
}

/**
 * Gộp các phần cùng vật liệu (một vật liệu, không mảng) thành một BufferGeometry đã nướng rel. Phần có vật liệu mảng/nhóm giữ
 * nguyên. Chỉ giữ position (+ normal, uv khi mọi phần trong nhóm đều có). → [{ geometry, material, rel, merged? }].
 */
function mergeByMaterial(parts) {
  const groups = new Map(), keep = [];
  for (const p of parts) {
    const m = p.material, pos = p.geometry.getAttribute('position');
    if (Array.isArray(m) || !pos || p.geometry.groups?.length > 1) { keep.push(p); continue; }
    if (!groups.has(m)) groups.set(m, []);
    groups.get(m).push(p);
  }
  const out = [...keep];
  for (const [material, list] of groups) {
    if (list.length === 1) { out.push(list[0]); continue; }
    const hasN = list.every(p => p.geometry.getAttribute('normal')), hasUV = list.every(p => p.geometry.getAttribute('uv'));
    const geos = list.map(p => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', floatAttr(p.geometry.getAttribute('position'), 3));
      if (hasN) g.setAttribute('normal', floatAttr(p.geometry.getAttribute('normal'), 3));
      if (hasUV) g.setAttribute('uv', floatAttr(p.geometry.getAttribute('uv'), 2));
      const idx = p.geometry.getIndex();
      if (idx) g.setIndex(Array.from({ length: idx.count }, (_, i) => idx.getX(i)));
      g.applyMatrix4(p.rel);
      return g.index ? g : g.setIndex([...Array(g.getAttribute('position').count).keys()]);
    });
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) { out.push(...list); continue; }
    merged.computeBoundingSphere();
    out.push({ geometry: merged, material, rel: new THREE.Matrix4(), merged: true });
  }
  return out;
}
const Z_LIMIT = 10000; // m: chặn z vô lý (máy chủ chỉ kiểm hữu hạn)

const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * createPlacementLayer({ stage, proj, glb, getAsset(id) → Asset|undefined, onChange(ev), handleEscape = true, minInstances = 20 }) → layer.
 * handleEscape false: lớp bỏ qua phím Esc (chủ có một trình xử lý Esc chung và tự gọi endPlacing()/select(null)).
 * minInstances: số (chỉ cây/đèn, như đợt 2) hoặc ngưỡng theo lớp (trang sa bàn truyền PAGE_MIN_INSTANCES: mọi lớp từ 6 chỗ).
 * Sự kiện onChange: { kieu:'chon', id } | { kieu:'dat', moHinh, lon, lat, xoay } | { kieu:'sua', id, lon, lat, z, xoay, tiLe }
 *   | { kieu:'xoa', id } | { kieu:'nhan-ban', body } | { kieu:'huy-dat' [, loi] }.
 */
export function createPlacementLayer({ stage, proj, glb, getAsset, onChange = () => {}, handleEscape = true, minInstances = MIN_INSTANCES }) {
  const canvas = stage.renderer.domElement;
  const root = new THREE.Group();
  root.name = 'Công trình';
  stage.model.add(root);
  const layers = {};
  for (const l of LOAI) {
    const g = new THREE.Group();
    g.name = 'Lớp ' + l;
    layers[l] = g;
    root.add(g);
  }
  const visible = Object.fromEntries(LOAI.map(l => [l, true]));
  const locked = Object.fromEntries(LOAI.map(l => [l, false]));

  // tài nguyên riêng của lớp (bản sao GLB dùng chung hình học/vật liệu của bộ đệm glb → không giải phóng ở đây)
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const tempMat = new THREE.MeshBasicMaterial({ color: 0x8fb3ff, transparent: true, opacity: 0.35, depthWrite: false });
  const errMat = new THREE.MeshBasicMaterial({ color: 0xe5484d, wireframe: true });
  const ghostTempMat = new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.3, depthWrite: false });

  const cts = new Map();     // id → ct đang hiển thị (không gồm cho-dat)
  const items = new Map();   // id → chỗ đặt đơn { id, root, lift, content, moHinh, file, token, state }
  const groups = new Map();  // assetId → nhóm instanced { group, ids, meshes, parts, lift, file, capacity, token, state }
  const partsCache = new Map(); // chữ ký mẫu → Promise<{ model, parts }> (hình học gộp do lớp sở hữu, giải phóng ở dispose)
  let selected = null;
  let mode = 'translate';
  let placing = null;        // { asset, root, lift, content, mats, token }
  let disposed = false;
  let shift = false;
  const warnedMissing = new Set();

  const emit = ev => {
    try { onChange(ev); } catch (e) { console.warn('[placement] onChange lỗi', e); }
  };
  const assetOf = id => (id == null ? undefined : getAsset(id));
  const layerOfCt = ct => loaiOf(assetOf(ct?.moHinh));

  // ---------------- dựng chỗ đặt đơn ----------------
  function liftOf(asset, model) {
    if (validBbox(asset?.bbox)) return groundOffset(asset.bbox);
    if (model) return -new THREE.Box3().setFromObject(model).min.y + 0;
    return 0;
  }

  /** Đặt gốc theo ct: vị trí điểm đặt, rotation.y, scale tiLe. */
  function applyTransform(obj, ct) {
    const t = placementToObject(ct, proj);
    const y = Number.isFinite(t.y) ? Math.max(-Z_LIMIT, Math.min(Z_LIMIT, t.y)) : 0;
    obj.position.set(t.x, y, t.z);
    obj.rotation.set(0, t.rotY, 0);
    const s = Number.isFinite(ct.tiLe) && ct.tiLe > 0 ? ct.tiLe : 1;
    obj.scale.setScalar(s);
  }

  function boxMesh(asset, mat) {
    const { size, center } = placeholderBox(asset?.bbox);
    const m = new THREE.Mesh(unitBox, mat);
    m.scale.fromArray(size);
    m.position.fromArray(center);
    m.name = mat === errMat ? 'Lỗi tải mô hình' : 'Đang tải mô hình';
    return m;
  }

  function setContent(it, obj) {
    if (it.content) it.lift.remove(it.content);
    it.content = obj;
    it.lift.add(obj);
  }

  function buildItem(ct) {
    const asset = assetOf(ct.moHinh);
    const r = new THREE.Group();
    r.name = ct.ten || ct.id;
    r.userData.ctId = ct.id;
    const lift = new THREE.Group();
    lift.name = 'nâng';
    r.add(lift);
    applyTransform(r, ct);
    const it = { id: ct.id, root: r, lift, content: null, moHinh: ct.moHinh, sig: assetSignature(asset), token: 0, state: 'loading', layer: loaiOf(asset) };
    items.set(ct.id, it);
    layers[it.layer].add(r);
    if (!asset) {
      fail(it, asset, new Error(`Không có mô hình ${ct.moHinh} trong thư viện`));
      return it;
    }
    lift.position.y = liftOf(asset);
    setContent(it, boxMesh(asset, tempMat));
    const token = ++it.token;
    partsOf(asset).then(({ model, parts }) => {
      if (disposed || items.get(it.id) !== it || it.token !== token) return;
      if (!validBbox(asset.bbox)) lift.position.y = liftOf(asset, model);
      setContent(it, parts.some(p => p.merged) ? groupOfParts(parts, asset) : model.clone(true));
      it.state = 'ready';
      batchDirty = true;
    }, e => {
      if (disposed || items.get(it.id) !== it || it.token !== token) return;
      fail(it, asset, e);
    });
    return it;
  }

  function fail(it, asset, e) {
    it.state = 'error';
    const key = asset?.file ?? it.moHinh;
    if (!warnedMissing.has(key)) { warnedMissing.add(key); console.warn('[placement]', e?.message ?? e); }
    setContent(it, boxMesh(asset, errMat));
  }

  function removeItem(id) {
    const it = items.get(id);
    if (!it) return;
    batchDirty = true;
    if (gizmo.object === it.root) gizmo.detach();
    it.token++;
    it.root.parent?.remove(it.root);
    items.delete(id);
  }

  // ---------------- nhóm instanced (cây/đèn) ----------------
  /**
   * Các phần vẽ của mẫu: [{ geometry, material, rel }] với rel = ma trận Mesh trong mẫu (gồm heSo).
   * Mẫu nhiều Mesh (> MERGE_MIN, vd. xưởng mẫu: 32 cây + hàng rào + …): gộp các Mesh CÙNG vật liệu thành một hình học (đã nướng
   * rel, rel = đơn vị) → mỗi nhóm instanced chỉ còn ≈ số vật liệu lệnh vẽ thay vì số Mesh. Hình học gộp do lớp sở hữu (merged = true).
   */
  function partsOfModel(model) {
    model.updateMatrixWorld(true);
    const parts = [];
    model.traverse(o => {
      if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh) parts.push({ geometry: o.geometry, material: o.material, rel: o.matrixWorld.clone() });
    });
    return parts.length > MERGE_MIN ? mergeByMaterial(parts) : parts;
  }
  /**
   * Phần vẽ (đã gộp theo vật liệu) của mẫu, dùng chung theo chữ ký mẫu: { model (bản mẫu đã nhân heSo — chỉ để clone/đo,
   * không gắn vào cảnh), parts }. Nhóm/chỗ đặt dựng lại không gộp lại.
   */
  function partsOf(asset) {
    const sig = assetSignature(asset);
    let pp = partsCache.get(sig);
    if (!pp) {
      pp = glb.instantiate(asset).then(model => ({ model, parts: partsOfModel(model) }));
      partsCache.set(sig, pp);
      pp.catch(() => { if (partsCache.get(sig) === pp) partsCache.delete(sig); });
    }
    return pp;
  }
  /** Nhóm Mesh từ phần vẽ (hình học/vật liệu dùng chung) cho chỗ đặt đơn; ma trận rel đã gồm heSo. */
  function groupOfParts(parts, asset) {
    const g = new THREE.Group();
    g.name = asset?.ten ?? 'Mô hình';
    for (const p of parts) {
      const m = new THREE.Mesh(p.geometry, p.material);
      m.matrixAutoUpdate = false;
      m.matrix.copy(p.rel);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    return g;
  }

  function partsOfBox(asset, mat) {
    const { size, center } = placeholderBox(asset?.bbox);
    return [{ geometry: unitBox, material: mat, rel: new THREE.Matrix4().compose(_v.fromArray(center), _q.identity(), _s.fromArray(size)) }];
  }

  function placementMatrix(ct, lift, out) {
    const t = placementToObject(ct, proj);
    const s = Number.isFinite(ct.tiLe) && ct.tiLe > 0 ? ct.tiLe : 1;
    out.compose(_v.set(t.x, Number.isFinite(t.y) ? t.y : 0, t.z), _q.setFromAxisAngle(UP, t.rotY), _s.setScalar(s));
    return out.multiply(_m2.makeTranslation(0, lift, 0));
  }

  function buildMeshes(g) {
    for (const m of g.meshes) { g.group.remove(m); m.dispose(); }
    g.capacity = Math.max(g.ids.length, 1);
    g.meshes = g.parts.map(p => {
      const m = new THREE.InstancedMesh(p.geometry, p.material, g.capacity);
      m.castShadow = p.material !== tempMat && p.material !== errMat;
      m.receiveShadow = m.castShadow;
      m.userData.rel = p.rel;
      m.userData.assetId = g.assetId;
      g.group.add(m);
      return m;
    });
  }

  function writeMatrices(g) {
    if (g.ids.length > g.capacity) buildMeshes(g);
    g.ids.forEach((id, i) => {
      const ct = cts.get(id);
      placementMatrix(ct, g.lift, _m);
      for (const m of g.meshes) m.setMatrixAt(i, _m2.multiplyMatrices(_m, m.userData.rel));
    });
    for (const m of g.meshes) {
      m.count = g.ids.length;
      m.userData.ids = g.ids;
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
      m.computeBoundingBox();
    }
  }

  function buildGroup(assetId, ids) {
    const asset = assetOf(assetId);
    const group = new THREE.Group();
    group.name = 'Nhóm ' + (asset?.ten ?? assetId);
    group.userData.assetId = assetId;
    const g = { assetId, group, ids: ids.slice(), meshes: [], parts: partsOfBox(asset, tempMat), lift: liftOf(asset), sig: assetSignature(asset), capacity: 0, token: 1, state: 'loading', layer: loaiOf(asset) };
    groups.set(assetId, g);
    layers[g.layer].add(group);
    buildMeshes(g);
    writeMatrices(g);
    const token = g.token;
    partsOf(asset).then(({ model, parts }) => {
      if (disposed || groups.get(assetId) !== g || g.token !== token) return;
      if (!validBbox(asset.bbox)) g.lift = liftOf(asset, model);
      g.parts = parts;
      g.state = 'ready';
      buildMeshes(g);
      writeMatrices(g);
    }, e => {
      if (disposed || groups.get(assetId) !== g || g.token !== token) return;
      console.warn('[placement]', e?.message ?? e);
      g.parts = partsOfBox(asset, errMat);
      g.state = 'error';
      buildMeshes(g);
      writeMatrices(g);
    });
  }

  function removeGroup(assetId) {
    const g = groups.get(assetId);
    if (!g) return;
    g.token++;
    for (const m of g.meshes) m.dispose(); // hình học/vật liệu thuộc bộ đệm glb (hoặc hộp dùng chung)
    g.group.parent?.remove(g.group);
    groups.delete(assetId);
  }

  // ---------------- đồng bộ ----------------
  /** Chia lại đơn/instanced theo cts + chỗ đang chọn; changed = id có thay đổi hình (cần đặt lại). */
  function sync(changed = new Set()) {
    const { instanced, single } = groupForInstancing([...cts.values()], assetOf, { minInstances, pinned: selected });
    const singleSet = new Set(single);
    for (const id of [...items.keys()]) if (!singleSet.has(id)) removeItem(id);
    for (const id of single) {
      const ct = cts.get(id), it = items.get(id);
      const asset = assetOf(ct.moHinh);
      if (!it) buildItem(ct);
      // chữ ký gồm file + heSo + bbox: thay file cùng byte với heSo khác cũng dựng lại (tỉ lệ + nâng mới)
      else if (it.moHinh !== ct.moHinh || it.sig !== assetSignature(asset) || it.layer !== loaiOf(asset)) { removeItem(id); buildItem(ct); }
      else if (changed.has(id)) applyTransform(it.root, ct);
    }
    for (const aid of [...groups.keys()]) {
      const g = groups.get(aid);
      if (!instanced.has(aid) || g.sig !== assetSignature(assetOf(aid))) removeGroup(aid);
    }
    for (const [aid, ids] of instanced) {
      const g = groups.get(aid);
      if (!g) { buildGroup(aid, ids); continue; }
      const same = ids.length === g.ids.length && ids.every((id, i) => id === g.ids[i]);
      if (same && !ids.some(id => changed.has(id))) continue;
      g.ids = ids.slice();
      writeMatrices(g);
    }
    refreshGizmo();
    batchDirty = true;
  }

  // ---------------- gộp lệnh vẽ chỗ đặt đơn (mẫu "thay lô" trang demo: ~85 GLB × ~17 vật liệu) ----------------
  // Chỗ đặt đơn đã nạp xong, KHÔNG đang chọn, chia vào BATCH_BUCKETS giỏ theo băm id (chọn/dời một chỗ chỉ dựng lại giỏ của nó).
  // Mỗi giỏ: một Mesh cho mỗi vật liệu (hình học nướng ma trận thế giới), userData.batch = [{ end (tam giác), id }] để chọn bằng tia.
  // Gốc chỗ đặt gốc ẩn đi (vẫn còn: objectOf, khung chọn khi được chọn lại).
  const BATCH_BUCKETS = 4;
  // vật liệu cùng tên + cùng thông số (mẫu của chủ dự án dùng chung bảng vật liệu: galvanized, roof_white, concrete…) gộp chung;
  // mỗi GLB nạp riêng nên đối tượng vật liệu khác nhau dù giống hệt → khoá theo chữ ký, dùng vật liệu gặp đầu tiên
  const matKey = m => [m.type, m.name, m.color?.getHexString(), m.emissive?.getHexString(), m.roughness, m.metalness, m.opacity, m.transparent, m.alphaTest, m.side, m.vertexColors,
    ...['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap'].map(k => (m[k]?.image ? `${m[k].image.width}x${m[k].image.height}:${m[k].repeat?.x},${m[k].repeat?.y}` : ''))].join('|');
  const batches = new Map(); // khoá giỏ → { sig, meshes, ids }
  let batchDirty = false;
  const hashId = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) % BATCH_BUCKETS; };
  const ctSig = ct => `${ct.id}:${ct.lon},${ct.lat},${ct.z},${ct.xoay},${ct.tiLe}`;
  function dropBatch(key) {
    const b = batches.get(key);
    if (!b) return;
    for (const m of b.meshes) { m.parent?.remove(m); m.geometry.dispose(); }
    for (const id of b.ids) { const it = items.get(id); if (it) it.root.visible = true; }
    batches.delete(key);
  }
  function rebuildBatches() {
    batchDirty = false;
    const want = new Map();
    for (const it of items.values()) {
      if (it.state !== 'ready' || it.id === selected || !cts.has(it.id)) continue;
      const key = `${it.layer}|${hashId(String(it.id))}`;
      if (!want.has(key)) want.set(key, []);
      want.get(key).push(it);
    }
    for (const key of [...batches.keys()]) if (!want.has(key)) dropBatch(key);
    for (const [key, list] of want) {
      list.sort((a, b) => (a.id < b.id ? -1 : 1));
      const sig = list.map(it => ctSig(cts.get(it.id)) + '|' + it.sig).join(';');
      if (batches.get(key)?.sig === sig) continue;
      dropBatch(key);
      if (list.length < 2) continue; // một chỗ: vẽ thẳng
      const layerGroup = layers[list[0].layer];
      layerGroup.updateMatrixWorld(true);
      const inv = layerGroup.matrixWorld.clone().invert();
      const byMat = new Map();
      for (const it of list) {
        it.root.visible = true;
        it.root.updateMatrixWorld(true);
        it.content.traverse(o => {
          if (!o.isMesh || o.isInstancedMesh || Array.isArray(o.material) || !o.geometry.getAttribute('position')) return;
          const k = matKey(o.material);
          if (!byMat.has(k)) byMat.set(k, { material: o.material, parts: [] });
          byMat.get(k).parts.push({ o, id: it.id, m: new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld) });
        });
      }
      const meshes = [];
      for (const { material, parts } of byMat.values()) {
        const hasN = parts.every(p => p.o.geometry.getAttribute('normal')), hasUV = parts.every(p => p.o.geometry.getAttribute('uv'));
        let nv = 0, ni = 0;
        for (const p of parts) { nv += p.o.geometry.getAttribute('position').count; ni += p.o.geometry.index ? p.o.geometry.index.count : p.o.geometry.getAttribute('position').count; }
        const P = new Float32Array(nv * 3), N = hasN ? new Float32Array(nv * 3) : null, UV = hasUV ? new Float32Array(nv * 2) : null, I = new Uint32Array(ni);
        const ranges = [];
        const v = new THREE.Vector3(), nm = new THREE.Matrix3();
        let vo = 0, io = 0, lastId = null;
        for (const p of parts) {
          const g = p.o.geometry, pos = g.getAttribute('position'), nor = hasN ? g.getAttribute('normal') : null, uv = hasUV ? g.getAttribute('uv') : null;
          nm.getNormalMatrix(p.m);
          for (let i = 0; i < pos.count; i++) {
            v.fromBufferAttribute(pos, i).applyMatrix4(p.m); P.set([v.x, v.y, v.z], (vo + i) * 3);
            if (nor) { v.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize(); N.set([v.x, v.y, v.z], (vo + i) * 3); }
            if (uv) { UV[(vo + i) * 2] = uv.getX(i); UV[(vo + i) * 2 + 1] = uv.getY(i); }
          }
          const idx = g.index;
          const cnt = idx ? idx.count : pos.count;
          for (let k = 0; k < cnt; k++) I[io + k] = vo + (idx ? idx.getX(k) : k);
          // lật mặt khi ma trận đảo chiều (tỉ lệ âm): giữ hướng tam giác
          if (p.m.determinant() < 0) for (let k = 0; k < cnt; k += 3) { const t = I[io + k + 1]; I[io + k + 1] = I[io + k + 2]; I[io + k + 2] = t; }
          io += cnt; vo += pos.count;
          if (lastId === p.id && ranges.length) ranges[ranges.length - 1].end = io / 3;
          else ranges.push({ end: io / 3, id: p.id });
          lastId = p.id;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
        if (N) geo.setAttribute('normal', new THREE.BufferAttribute(N, 3)); else geo.computeVertexNormals();
        if (UV) geo.setAttribute('uv', new THREE.BufferAttribute(UV, 2));
        geo.setIndex(new THREE.BufferAttribute(I, 1));
        geo.computeBoundingSphere(); geo.computeBoundingBox();
        const mesh = new THREE.Mesh(geo, material);
        mesh.name = 'Gộp công trình';
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.userData.batch = ranges;
        layerGroup.add(mesh);
        meshes.push(mesh);
      }
      for (const it of list) it.root.visible = false;
      batches.set(key, { sig, meshes, ids: list.map(it => it.id) });
    }
  }
  /** id chỗ đặt của tam giác faceIndex trong lưới gộp. */
  function batchIdAt(mesh, faceIndex) {
    const r = mesh.userData.batch;
    let lo = 0, hi = r.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (faceIndex < r[mid].end) hi = mid; else lo = mid + 1; }
    return r[lo]?.id ?? null;
  }

  /** Chỗ đang chọn không còn hiển thị (xoá / cho-dat) → bỏ chọn trước khi chia nhóm; trả true nếu cần báo 'chon'. */
  function dropMissingSelection() {
    if (selected == null || cts.has(selected)) return false;
    selected = null;
    return true;
  }

  function setPlacements(list) {
    const d = diffPlacements(cts, Array.isArray(list) ? list : []);
    const changed = new Set();
    for (const id of d.remove) cts.delete(id);
    for (const ct of d.add) cts.set(ct.id, { ...ct });
    for (const ct of d.update) { cts.set(ct.id, { ...ct }); changed.add(ct.id); }
    // ten/lo/thuocTinh mới: giữ bản ct mới nhất (không cần dựng lại)
    for (const ct of Array.isArray(list) ? list : []) {
      if (ct && ct.trangThai !== 'cho-dat' && cts.has(ct.id) && !changed.has(ct.id)) cts.set(ct.id, { ...ct });
    }
    const lost = dropMissingSelection();
    sync(changed);
    if (lost) emit({ kieu: 'chon', id: null });
  }

  /** Áp thay đổi từ bảng số (không phát 'sua'). */
  function update(id, patch) {
    const ct = cts.get(id);
    if (!ct || !patch) return;
    const next = { ...ct, ...patch, id };
    if (next.trangThai === 'cho-dat') cts.delete(id);
    else cts.set(id, next);
    const lost = dropMissingSelection();
    sync(cts.has(id) && visualChanged(ct, next) ? new Set([id]) : new Set());
    if (lost) emit({ kieu: 'chon', id: null });
  }

  // ---------------- chọn + tay nắm ----------------
  const gizmo = new TransformControls(stage.camera, canvas);
  gizmo.name = 'Tay nắm';
  const gizmoHelper = gizmo.getHelper();
  stage.scene.add(gizmoHelper);
  gizmo.detach();

  const selBox = new THREE.Box3();
  const selHelper = new THREE.Box3Helper(selBox, ACCENT);
  selHelper.name = 'Khung chọn';
  selHelper.material.depthTest = false;
  selHelper.material.transparent = true;
  selHelper.renderOrder = 10;
  selHelper.visible = false;
  root.add(selHelper); // ngoài các nhóm lớp nên pickAt không trúng

  function applyMode() {
    gizmo.setMode(mode);
    if (mode === 'rotate') {
      Object.assign(gizmo, { showX: false, showY: true, showZ: false, showE: false, showXYZE: false });
    } else {
      // dời trên mặt phẳng ngang; Shift mở trục đứng (nâng hạ)
      Object.assign(gizmo, { showX: true, showZ: true, showY: shift, showXZ: true, showXY: shift, showYZ: shift });
    }
  }

  function isLockedId(id) {
    const ct = cts.get(id);
    return !!ct && !!locked[layerOfCt(ct)];
  }

  function refreshGizmo() {
    const it = selected ? items.get(selected) : null;
    const want = it && !isLockedId(selected) && visible[it.layer] ? it.root : null;
    if (want && gizmo.object !== want) gizmo.attach(want);
    else if (!want && gizmo.object) gizmo.detach();
    selHelper.visible = !!it && visible[it.layer];
  }

  function setSelected(id, notify) {
    const next = id != null && cts.has(id) ? id : null;
    if (next === selected) { refreshGizmo(); return; }
    if (gizmo.dragging) return; // không đổi chọn giữa lúc kéo
    selected = next;
    sync();
    rebuildBatches(); // chỗ vừa chọn ra khỏi giỏ gộp ngay (thấy được, tay nắm gắn đúng)
    if (notify) emit({ kieu: 'chon', id: selected });
  }

  function select(id) { setSelected(id, true); }

  let controlsOffByGizmo = false; // chỉ bật lại MapControls khi chính tay nắm đã tắt chúng
  gizmo.addEventListener('dragging-changed', e => {
    if (e.value) {
      if (stage.controls.enabled) { stage.controls.enabled = false; controlsOffByGizmo = true; }
      return;
    }
    if (controlsOffByGizmo) { stage.controls.enabled = true; controlsOffByGizmo = false; }
    const it = gizmo.object && items.get(gizmo.object.userData.ctId);
    const ct = it && cts.get(it.id);
    if (!ct) return;
    const r = it.root;
    // gốc đối tượng = điểm đặt (độ nâng đáy nằm ở nút con 'nâng') ⇒ position.y chính là z
    const p = objectToPlacementPatch({ x: r.position.x, y: r.position.y, z: r.position.z, rotY: yawOf(r.quaternion) }, proj);
    p.z = Number.isFinite(p.z) ? Math.max(-Z_LIMIT, Math.min(Z_LIMIT, p.z)) + 0 : 0;
    const next = { ...ct, lon: p.lon, lat: p.lat, z: p.z, xoay: p.xoay };
    if (!visualChanged(ct, next)) return;
    cts.set(it.id, next); // lạc quan: chủ trả lại bản cũ (409/lỗi) qua setPlacements thì diff thấy và đặt lại
    applyTransform(r, next); // chuẩn hoá (rotation chỉ quanh y)
    emit({ kieu: 'sua', id: it.id, lon: p.lon, lat: p.lat, z: p.z, xoay: p.xoay, tiLe: ct.tiLe ?? 1 });
  });

  function setMode(m) {
    if (m !== 'translate' && m !== 'rotate') return;
    mode = m;
    applyMode();
  }
  applyMode();

  // ---------------- chế độ đặt ----------------
  function ghostify(model) {
    const mats = [];
    model.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = false;
      o.receiveShadow = false;
      const one = m => {
        const c = m.clone();
        c.transparent = true; c.opacity = 0.45; c.depthWrite = false;
        mats.push(c);
        return c;
      };
      o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material);
    });
    return mats;
  }

  function beginPlacing(asset) {
    if (placing) endPlacing();
    if (!asset) return;
    setSelected(null, true);
    const r = new THREE.Group();
    r.name = 'Bóng đặt';
    const lift = new THREE.Group();
    lift.position.y = liftOf(asset);
    r.add(lift);
    r.visible = false;
    const box = boxMesh(asset, ghostTempMat);
    lift.add(box);
    stage.scene.add(r);
    const p = placing = { asset, root: r, lift, content: box, mats: [], token: 0 };
    canvas.style.cursor = 'crosshair';
    glb.instantiate(asset).then(model => {
      if (disposed || placing !== p) return;
      if (!validBbox(asset.bbox)) lift.position.y = liftOf(asset, model);
      p.mats = ghostify(model);
      lift.remove(p.content);
      p.content = model;
      lift.add(model);
    }, e => {
      if (disposed || placing !== p) return;
      console.warn('[placement] không tải được bóng đặt:', e?.message ?? e);
      endPlacing();
      emit({ kieu: 'huy-dat', loi: e?.message ?? String(e) });
    });
  }

  function endPlacing() {
    if (!placing) return;
    const p = placing;
    placing = null;
    p.root.parent?.remove(p.root);
    for (const m of p.mats) m.dispose();
    canvas.style.cursor = '';
  }

  function moveGhost(clientX, clientY) {
    if (!placing) return;
    const g = stage.groundAt(clientX, clientY);
    placing.root.visible = !!g;
    if (g) placing.root.position.set(g.x, 0, -g.y);
  }

  // ---------------- sự kiện ----------------
  // trình nghe của tay nắm gắn trước (khi tạo) nên chạy trước: bấm trúng tay nắm thì gizmo.dragging đã bật ở đây
  let down = null;
  let consumed = false; // chuỗi con trỏ hiện tại bắt đầu trên tay nắm (chủ không được chọn/bỏ chọn theo cú bấm này)
  const onPointerDown = e => {
    consumed = gizmo.dragging;
    down = gizmo.dragging ? null : { x: e.clientX, y: e.clientY, button: e.button, isPrimary: e.isPrimary };
  };
  const onPointerUp = e => {
    const d = down;
    down = null;
    if (!placing || !isClick(d, { x: e.clientX, y: e.clientY })) return;
    const g = stage.groundAt(e.clientX, e.clientY);
    if (!g) return;
    const [lon, lat] = proj.toLL(g.x, g.y);
    emit({ kieu: 'dat', moHinh: placing.asset.id, lon, lat, xoay: 0 });
  };
  const onPointerMove = e => moveGhost(e.clientX, e.clientY);
  const onPointerLeave = () => { if (placing) placing.root.visible = false; };
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerleave', onPointerLeave);

  const setShift = v => {
    if (shift === v) return;
    shift = v;
    if (mode === 'translate') applyMode();
  };
  const onKeyDown = e => {
    if (e.key === 'Shift') { setShift(true); return; }
    const t = e.target;
    const a = keyAction({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey, repeat: e.repeat, target: t }, { selected, placing: !!placing });
    if (!a) return;
    if (a === 'escape') {
      if (!handleEscape) return; // chủ (main.js) tự định tuyến Esc rồi gọi endPlacing()/select(null)
      if (placing) { endPlacing(); emit({ kieu: 'huy-dat' }); } else select(null);
      return;
    }
    if (a === 'duplicate') e.preventDefault(); // Ctrl+D: chặn hộp đánh dấu trang kể cả khi lớp khoá
    if (!selected || isLockedId(selected) || gizmo.dragging) return;
    if (a === 'translate' || a === 'rotate') setMode(a);
    else if (a === 'delete') { e.preventDefault(); emit({ kieu: 'xoa', id: selected }); }
    else if (a === 'duplicate') duplicate(selected);
  };
  const onKeyUp = e => { if (e.key === 'Shift') setShift(false); };
  const onBlur = () => setShift(false);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  // việc mỗi khung: camera có thể đổi phối cảnh ↔ trực giao (stage.setStyle); khung chọn bám đối tượng
  function frame() {
    if (gizmo.camera !== stage.camera) gizmo.camera = stage.camera;
    if (batchDirty) rebuildBatches();
    if (selHelper.visible) {
      const it = items.get(selected);
      if (it) selBox.setFromObject(it.root);
    }
  }
  const ownTick = Object.hasOwn(stage, 'tick');
  const prevTick = stage.tick;
  const tick = function (dt) { prevTick.call(this, dt); if (!disposed) frame(); };
  stage.tick = tick;

  // ---------------- truy vấn ----------------
  const raycaster = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function pickAt(clientX, clientY) {
    frame();
    const targets = LOAI.filter(l => visible[l] && !locked[l]).map(l => layers[l]);
    if (!targets.length) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    stage.camera.updateMatrixWorld();
    raycaster.setFromCamera(ndc, stage.camera);
    root.updateMatrixWorld(true);
    const hits = raycaster.intersectObjects(targets, true);
    for (const h of hits) {
      let o = h.object, ok = true;
      for (let p = o; p && p !== root; p = p.parent) if (!p.visible) { ok = false; break; }
      if (!ok) continue;
      if (o.userData.batch) {
        const id = batchIdAt(o, h.faceIndex);
        if (id != null) return id;
        continue;
      }
      if (o.isInstancedMesh) {
        const id = o.userData.ids?.[h.instanceId];
        if (id != null) return id;
        continue;
      }
      while (o && o !== root && o.userData.ctId == null) o = o.parent;
      if (o && o.userData.ctId != null) return o.userData.ctId;
    }
    return null;
  }

  function duplicate(id) {
    const ct = cts.get(id);
    if (!ct) return null;
    const body = nextDuplicate(ct, { dx: 10 }, proj);
    emit({ kieu: 'nhan-ban', body });
    return body;
  }

  function focus(id) {
    const ct = cts.get(id);
    if (!ct) return Promise.resolve();
    const [x, y] = proj.toXY(ct.lon, ct.lat);
    const b = assetOf(ct.moHinh)?.bbox, s = ct.tiLe ?? 1;
    const size = validBbox(b) ? Math.hypot(b.max[0] - b.min[0], b.max[2] - b.min[2]) * s : 20;
    // nhìn vào tâm đáy (gốc mẫu là góc tây-nam): tâm hộp xoay theo xoay
    let cx = x, cy = y;
    if (validBbox(b)) {
      const mx = ((b.min[0] + b.max[0]) / 2) * s, mn = -((b.min[2] + b.max[2]) / 2) * s; // Đông, Bắc trong mẫu
      const th = (ct.xoay || 0) * Math.PI / 180;
      cx += mx * Math.cos(th) + mn * Math.sin(th);
      cy += -mx * Math.sin(th) + mn * Math.cos(th);
    }
    return stage.flyTo({ x: cx, y: cy, dist: Math.max(60, size * 2.2), pitch: 50 });
  }

  function setVisibility(v = {}) {
    for (const l of LOAI) if (typeof v[l] === 'boolean') { visible[l] = v[l]; layers[l].visible = v[l]; }
    if (selected && !visible[layerOfCt(cts.get(selected))]) setSelected(null, true);
    else refreshGizmo();
  }
  function setLocked(v = {}) {
    for (const l of LOAI) if (typeof v[l] === 'boolean') locked[l] = v[l];
    refreshGizmo();
  }

  function dispose() {
    if (disposed) return;
    endPlacing();
    disposed = true;
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerleave', onPointerLeave);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
    if (stage.tick === tick) { if (ownTick) stage.tick = prevTick; else delete stage.tick; }
    gizmo.detach();
    gizmo.dispose();
    stage.scene.remove(gizmoHelper);
    if (controlsOffByGizmo) { stage.controls.enabled = true; controlsOffByGizmo = false; }
    root.remove(selHelper);
    selHelper.geometry.dispose();
    selHelper.material.dispose();
    for (const key of [...batches.keys()]) dropBatch(key);
    for (const id of [...items.keys()]) removeItem(id);
    for (const aid of [...groups.keys()]) removeGroup(aid);
    for (const pp of partsCache.values()) pp.then(({ parts }) => { for (const p of parts) if (p.merged) p.geometry.dispose(); }, () => {});
    partsCache.clear();
    stage.model.remove(root);
    unitBox.dispose(); tempMat.dispose(); errMat.dispose(); ghostTempMat.dispose();
    cts.clear();
    selected = null;
  }

  return {
    root,
    layers,
    get gizmo() { return gizmo; },
    setPlacements,
    setVisibility,
    setLocked,
    select,
    getSelected: () => selected,
    beginPlacing,
    endPlacing,
    isPlacing: () => !!placing,
    /** Mẫu đang đặt (hoặc null). */
    placingAsset: () => placing?.asset ?? null,
    /** true khi chuỗi con trỏ gần nhất (pointerdown → pointerup) bắt đầu trên tay nắm. */
    consumedPointer: () => consumed,
    duplicate,
    update,
    focus,
    pickAt,
    setMode,
    getMode: () => mode,
    /** Gỡ lỗi/e2e: đối tượng gốc của chỗ đặt đơn (không có nếu đang nằm trong nhóm instanced). */
    objectOf: id => items.get(id)?.root ?? null,
    /** Gỡ lỗi/e2e: trạng thái nạp. */
    stats: () => ({
      shown: cts.size,
      single: items.size,
      loading: [...items.values()].filter(i => i.state === 'loading').length,
      errors: [...items.values()].filter(i => i.state === 'error').length,
      instanced: Object.fromEntries([...groups].map(([k, g]) => [k, { count: g.ids.length, meshes: g.meshes.length, state: g.state }])),
    }),
    dispose,
  };
}
