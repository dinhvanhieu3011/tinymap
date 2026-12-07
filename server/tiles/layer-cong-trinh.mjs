// Lớp 3D Tiles `cong-trinh` (spec 5.2 bước 2–3, 7; 5.3): mọi GLB đã đặt (`canh.congTrinh`, trừ 'cho-dat') của MỌI loại mẫu
// (cong-trinh, khac, cay, den — quyết định của chủ trì: một lớp cho mọi chỗ đặt).
// Cây tile: layer-tiles.mjs (quadtree, lá ≤ LEAF_SIZE m), nguồn 'chunk', refine 'REPLACE':
// - ô thô = cha trực tiếp của lá (coarseSize 2 × LEAF_SIZE): mỗi chỗ đặt một HỘP xám (vật liệu COARSE_MATERIAL) theo bbox của mẫu
//   (đã gồm heSo) × tiLe, xoay + nâng đáy như mô hình — ghi bằng writeGlb (encodeTile);
// - lá: GLB đầy đủ của từng chỗ đặt — THAY hộp khi nạp. Ghi bằng gltf-transform (không qua THREE) để giữ nguyên vật liệu PBR
//   và kết cấu PNG/JPEG của mẫu: mẫu được chép vào tài liệu của lá MỘT lần (hình, vật liệu, ảnh dùng chung), mỗi chỗ đặt có
//   primitive riêng dùng chung accessor của mẫu + thuộc tính `_FEATURE_ID_0` (hằng = số thứ tự chỗ đặt trong lá).
// Ma trận mỗi bản ĐÚNG như src/saban/placement.js (dòng 9):
//   T(điểm đặt) · R_y(−xoay) · S(tiLe) · T(0, groundOffset(bbox), 0) · S(heSo) · (ma trận thế giới của Mesh trong tệp mẫu)
// Tệp mẫu trên đĩa CHƯA nhân heSo; Asset.bbox ĐÃ nhân heSo (mét). Mỗi tệp mẫu chỉ đọc + phân tích một lần.
import path from 'node:path';
import * as THREE from 'three';
import { Document, NodeIO, Logger, PropertyType, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshFeatures } from '@gltf-transform/extensions';
import { copyToDocument, dedup, dequantize, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import { placementToObject } from '../../src/saban/transform.js';
import { groundOffset } from '../../src/saban/glb-util.js';
import { loaiOf, validBbox, placeholderBox } from '../../src/saban/placement-logic.js';
import { writeLayer, encodeTile, LEAF_SIZE } from './layer-tiles.mjs';
import { writeFeatureTable, MAX_LEAF_BYTES } from './gltf-out.mjs';

/** Tên vật liệu của hộp mức thô. */
export const COARSE_MATERIAL = 'cong-trinh-tho';
const Z_LIMIT = 10000; // m: chặn z vô lý, như placement.js
const FEATURE_NAME = 'cong_trinh';
const TYPES = { ma_cho_dat: 'STRING', ma_mo_hinh: 'STRING', ten_mo_hinh: 'STRING', loai: 'STRING' };
/** Phần mở rộng của tệp mẫu KHÔNG chép sang lá (nén/lượng tử do meshopt của lá tự đặt lại). */
const SKIP_EXT = new Set(['EXT_meshopt_compression', 'KHR_mesh_quantization']);
const silent = () => new Logger(Logger.Verbosity.SILENT);

let ioPromise = null;
/** NodeIO đọc/ghi: mọi phần mở rộng gltf-transform biết (mẫu lạ vẫn đọc được) + meshopt. */
function getIO() {
  ioPromise ??= (async () => {
    await MeshoptEncoder.ready;
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
    io.setLogger(silent());
    return io;
  })();
  return ioPromise;
}

const posScale = v => (Number.isFinite(v) && v > 0 ? v : 1);

/**
 * Ma trận cảnh của một chỗ đặt (THREE.Matrix4) áp cho toạ độ TRONG TỆP mẫu (chưa nhân heSo):
 * T(x, z, −Bắc) · R_y(−xoay) · S(tiLe) · T(0, groundOffset(bbox), 0) · S(heSo). bbox = Asset.bbox (mét, đã nhân heSo).
 * tiLe / heSo không hợp lệ → 1; z ngoài ±10 km bị chặn, không hữu hạn → 0 (như placement.js).
 */
export function placementMatrix(ct, proj, bbox, heSo = 1) {
  const t = placementToObject(ct, proj);
  const y = Number.isFinite(t.y) ? Math.max(-Z_LIMIT, Math.min(Z_LIMIT, t.y)) : 0;
  const s = posScale(ct.tiLe), h = posScale(heSo);
  const m = new THREE.Matrix4().compose(new THREE.Vector3(t.x, y, t.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.rotY), new THREE.Vector3(s, s, s));
  return m.multiply(new THREE.Matrix4().makeTranslation(0, groundOffset(bbox), 0)).multiply(new THREE.Matrix4().makeScale(h, h, h));
}

/**
 * Đọc một GLB mẫu → { doc, parts: [{ mesh, matrix (thế giới trong tệp, mảng 16) }], bbox (đơn vị tệp, CHƯA nhân heSo) }.
 * Lượng tử của tệp được giải (dequantize) để lá lượng tử lại theo khối của chính nó. Không có hình tam giác → lỗi.
 */
async function loadModel(buf) {
  const io = await getIO();
  const doc = await io.readBinary(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
  doc.setLogger(silent());
  await doc.transform(dequantize());
  const root = doc.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  if (!scene) throw new Error('GLB không có cảnh');
  const parts = [];
  scene.traverse(node => {
    const mesh = node.getMesh();
    if (mesh && mesh.listPrimitives().some(p => p.getAttribute('POSITION'))) parts.push({ mesh, matrix: node.getWorldMatrix() });
  });
  if (!parts.length) throw new Error('GLB không có hình');
  const b = getBounds(scene);
  return { doc, parts, bbox: { min: [...b.min], max: [...b.max] } };
}

/** Hộp mức thô của một chỗ đặt: Mesh xám, ma trận như mô hình, thuộc tính `ctIndex` = 0 (featureRows đánh lại theo ô). */
function coarseBox(u, mat) {
  const { size, center } = placeholderBox(u.bbox);
  const g = new THREE.BoxGeometry(...size).translate(...center);
  g.setAttribute('ctIndex', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count), 1));
  const m = new THREE.Mesh(g, mat);
  m.name = String(u.ct.id);
  m.matrixAutoUpdate = false;
  m.matrix.copy(placementMatrix(u.ct, u.proj, u.bbox, 1));
  m.matrixWorldNeedsUpdate = true; // writeGlb gọi updateWorldMatrix: chỉ chép matrix → matrixWorld khi cờ này bật
  m.userData.congTrinh = [u.row];
  return m;
}
const COARSE_FEATURES = { name: FEATURE_NAME, ids: 'ctIndex', types: TYPES, rowsOf: o => o.userData.congTrinh ?? null, row: r => r };

/**
 * GLB lá: mỗi mẫu chép một lần, mỗi chỗ đặt một bộ primitive (accessor dùng chung + _FEATURE_ID_0 riêng) dưới các node phẳng
 * mang ma trận đặt. Ảnh/vật liệu trùng giữa các mẫu gộp (dedup, giữ tên), nén meshopt như gltf-out ('high', vị trí 16 bit).
 * → { buf, bytes, bbox } (bbox hệ cảnh, đo trước lượng tử).
 */
async function encodeLeaf(units) {
  const doc = new Document();
  doc.setLogger(silent());
  const root = doc.getRoot();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  root.setDefaultScene(scene);
  const table = writeFeatureTable(doc, { name: FEATURE_NAME, props: units.map(u => u.row), types: TYPES });
  const fx = doc.createExtension(EXTMeshFeatures);
  const features = fx.createFeatures().addFeatureID(fx.createFeatureID().setFeatureCount(units.length).setAttribute(0).setPropertyTable(table));
  const IdArray = units.length <= 65535 ? Uint16Array : Float32Array;
  const copies = new Map(); // mẫu → Map<mesh nguồn, mesh mẫu trong lá>
  units.forEach((u, k) => {
    let tpl = copies.get(u.model);
    if (!tpl) {
      const src = u.model.doc;
      for (const ext of src.getRoot().listExtensionsUsed()) {
        if (SKIP_EXT.has(ext.extensionName)) continue;
        const e = doc.createExtension(ext.constructor);
        if (ext.isRequired()) e.setRequired(true);
      }
      const meshes = [...new Set(u.model.parts.map(p => p.mesh))];
      const map = copyToDocument(doc, src, meshes);
      tpl = new Map(meshes.map(m => [m, map.get(m)]));
      copies.set(u.model, tpl);
    }
    const P = placementMatrix(u.ct, u.proj, u.bbox, u.asset.heSo);
    const own = new Map(), ids = new Map();
    for (const part of u.model.parts) {
      let mesh = own.get(part.mesh);
      if (!mesh) {
        const t = tpl.get(part.mesh);
        mesh = doc.createMesh(t.getName());
        for (const p of t.listPrimitives()) {
          const pos = p.getAttribute('POSITION');
          if (!pos) continue;
          const n = pos.getCount();
          if (!ids.has(n)) ids.set(n, doc.createAccessor().setType('SCALAR').setArray(new IdArray(n).fill(k)).setBuffer(buffer));
          mesh.addPrimitive(p.clone().setAttribute('_FEATURE_ID_0', ids.get(n)).setExtension('EXT_mesh_features', features));
        }
        own.set(part.mesh, mesh);
      }
      const m = new THREE.Matrix4().fromArray(part.matrix).premultiply(P);
      scene.addChild(doc.createNode(String(u.ct.id)).setMesh(mesh).setMatrix(m.toArray()));
    }
  });
  // mesh mẫu chỉ là khuôn để clone
  for (const tpl of copies.values()) for (const t of tpl.values()) { t.listPrimitives().forEach(p => p.dispose()); t.dispose(); }
  for (const a of root.listAccessors()) a.setBuffer(buffer);
  for (const b of root.listBuffers()) if (b !== buffer) b.dispose();
  const bb = getBounds(scene);
  await doc.transform(
    dedup({ propertyTypes: [PropertyType.TEXTURE, PropertyType.MATERIAL], keepUniqueNames: true }),
    meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 16, quantizeColor: 16 }),
  );
  const buf = Buffer.from(await (await getIO()).writeBinary(doc));
  return { buf, bytes: buf.length, bbox: { min: [...bb.min], max: [...bb.max] } };
}

/**
 * Dựng lớp `cong-trinh` vào `outDir/cong-trinh/` (tileset.json + *.glb), `root.transform` không đặt (task 8).
 * Chỗ đặt hợp lệ: `trangThai !== 'cho-dat'`, `moHinh` có trong `canh.thuVien`, tệp mẫu đọc được (`readModel(file)` → Buffer;
 * null / ném lỗi / GLB hỏng / không có hình → bỏ), toạ độ hữu hạn. Mỗi chỗ đặt bị bỏ (trừ 'cho-dat') → `log` đúng một lần, có mã
 * chỗ đặt, theo thứ tự `canh.congTrinh`. Mỗi tệp mẫu chỉ đọc một lần.
 * Thuộc tính mỗi chỗ đặt (STRING): ma_cho_dat, ma_mo_hinh, ten_mo_hinh, loai (loaiOf của mẫu).
 * → LayerInfo { dir, bytes, files, box, tiles } | null (không chỗ đặt hợp lệ; không tạo thư mục).
 * Một lá vượt MAX_LEAF_BYTES → ném lỗi nêu mã chỗ đặt (lá chỉ một chỗ: chính mẫu đó quá lớn).
 */
export async function buildCongTrinhLayer(canh, { proj, readModel, outDir, log = () => {} } = {}) {
  if (!outDir) throw new TypeError('buildCongTrinhLayer: thiếu outDir');
  if (!proj || typeof readModel !== 'function') throw new TypeError('buildCongTrinhLayer: thiếu proj / readModel');
  const assets = new Map((canh?.thuVien ?? []).map(a => [a.id, a]));
  const placed = (canh?.congTrinh ?? []).filter(ct => ct && ct.trangThai !== 'cho-dat');
  if (!placed.length) return null;

  const models = new Map(); // tệp → Promise<{ model } | { loi }>
  const modelOf = asset => {
    if (!models.has(asset.file)) {
      models.set(asset.file, (async () => {
        try {
          const buf = await readModel(asset.file);
          if (!buf) return { loi: 'không có tệp' };
          return { model: await loadModel(buf) };
        } catch (e) {
          return { loi: e?.message ?? String(e) };
        }
      })());
    }
    return models.get(asset.file);
  };

  const units = [];
  const mat = new THREE.MeshStandardMaterial({ color: 0x9e9e9e, roughness: 0.9, metalness: 0 });
  mat.name = COARSE_MATERIAL;
  for (const ct of placed) {
    const asset = assets.get(ct.moHinh);
    if (!asset) { log(`cong-trinh: bỏ chỗ đặt ${ct.id} — mẫu ${ct.moHinh} không có trong thư viện`); continue; }
    const r = await modelOf(asset);
    if (r.loi) { log(`cong-trinh: bỏ chỗ đặt ${ct.id} — không đọc được tệp mẫu ${asset.file} của ${asset.id} (${r.loi})`); continue; }
    const [x, y] = proj.toXY(ct.lon, ct.lat);
    if (!Number.isFinite(x) || !Number.isFinite(y)) { log(`cong-trinh: bỏ chỗ đặt ${ct.id} — toạ độ không hợp lệ`); continue; }
    // bbox của Asset (đã nhân heSo); thiếu/hỏng → đo trên mẫu (như placement.js liftOf)
    const h = posScale(asset.heSo);
    const bbox = validBbox(asset.bbox) ? asset.bbox : { min: r.model.bbox.min.map(v => v * h), max: r.model.bbox.max.map(v => v * h) };
    const row = { ma_cho_dat: String(ct.id), ma_mo_hinh: String(asset.id), ten_mo_hinh: String(asset.ten ?? ''), loai: loaiOf(asset) };
    units.push({ x, y, ct, asset, model: r.model, bbox, row, proj });
  }
  if (!units.length) return null;

  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const u of units) { x0 = Math.min(x0, u.x); x1 = Math.max(x1, u.x); y0 = Math.min(y0, u.y); y1 = Math.max(y1, u.y); }
  const source = {
    name: 'Công trình', kind: 'chunk', units,
    build: us => us.flatMap(u => [{ object: coarseBox(u, mat), near: false }, { object: u, near: true }]),
  };
  const encode = async (t, n) => {
    if (t.coarse) return encodeTile(t.objects, COARSE_FEATURES);
    const r = await encodeLeaf(t.objects);
    if (r.bytes > MAX_LEAF_BYTES) {
      const ids = t.objects.map(u => u.ct.id);
      throw new Error(ids.length === 1
        ? `cong-trinh: chỗ đặt ${ids[0]} (mẫu ${t.objects[0].asset.id}) một mình đã ${r.bytes} B > MAX_LEAF_BYTES`
        : `cong-trinh: lá ${n.id} (chỗ đặt ${ids.join(', ')}) nặng ${r.bytes} B > MAX_LEAF_BYTES`);
    }
    return r;
  };
  return writeLayer([source], {
    bounds: { min: [x0, y0], max: [x1, y1] }, dir: path.join(outDir, 'cong-trinh'),
    refine: 'REPLACE', coarseSize: 2 * LEAF_SIZE, encode,
  });
}
