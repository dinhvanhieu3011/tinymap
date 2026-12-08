// Ghi GLB từ hình THREE (spec 5.2 bước 4, 6, 7): Mesh / InstancedMesh / Group → glTF PBR + COLOR_0, thuộc tính riêng
// _AINFO/_AROAD (float32, KHÔNG lượng tử hoá), EXT_mesh_gpu_instancing, EXT_mesh_features + EXT_structural_metadata;
// nén meshopt. Chạy trong Node thuần. Toạ độ giữ nguyên như cảnh (x Đông, y lên, z = −Bắc), không đổi trục ở đây.
import * as THREE from 'three';
import { NodeIO, Logger, Document } from '@gltf-transform/core';
import { KHRMeshQuantization, EXTMeshoptCompression, EXTMeshGPUInstancing, EXTMeshFeatures, EXTStructuralMetadata } from '@gltf-transform/extensions';
import { weld, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';

/** Dung lượng tối đa của một GLB lá; tileset.mjs tách ô khi vượt. */
export const MAX_LEAF_BYTES = 8 * 1024 * 1024;

/** Thuộc tính đỉnh riêng → tên glTF (tiền tố `_`). Thuộc tính THREE khác (uv, aLamp, aQuad…) không ghi. */
const CUSTOM = { aInfo: '_AINFO', aRoad: '_AROAD' };
const TYPE = { 1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4' };
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Thuộc tính tạm giữ POSITION float32 qua meshopt (opts.exactPosition); không còn trong GLB ra. */
const EXACT_POS = '_POSF';

let ioPromise = null;
/** NodeIO dùng chung, cùng kiểu server/models.mjs (meshopt cần `ready` một lần), thêm instancing + feature/metadata. */
function getIO() {
  ioPromise ??= (async () => {
    await MeshoptEncoder.ready;
    await MeshoptDecoder.ready;
    const io = new NodeIO()
      .registerExtensions([KHRMeshQuantization, EXTMeshoptCompression, EXTMeshGPUInstancing, EXTMeshFeatures, EXTStructuralMetadata])
      .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
    io.setLogger(new Logger(Logger.Verbosity.SILENT));
    return io;
  })();
  return ioPromise;
}

/** BufferAttribute (kể cả interleaved/normalized) → Float32Array, `count` phần tử đầu. */
function toFloat32(attr, count = attr.count) {
  const n = attr.itemSize;
  if (attr.array instanceof Float32Array && !attr.isInterleavedBufferAttribute && !attr.normalized) return attr.array.slice(0, count * n);
  const get = ['getX', 'getY', 'getZ', 'getW'];
  const out = new Float32Array(count * n);
  for (let i = 0; i < count; i++) for (let k = 0; k < n; k++) out[i * n + k] = attr[get[k]](i);
  return out;
}

/** Số đỉnh vẽ được: 0 → object bị bỏ qua. */
function drawable(o) {
  const pos = o.geometry?.getAttribute('position');
  if (!pos || pos.count === 0) return false;
  if (o.geometry.index && o.geometry.index.count === 0) return false;
  return !o.isInstancedMesh || o.count > 0;
}

const KIND_OF = { STRING: 'string', BOOLEAN: 'boolean', INT32: 'number', FLOAT32: 'number' };
const isInt32 = v => Number.isInteger(v) && v >= -(2 ** 31) && v < 2 ** 31;

/**
 * Kiểu cột của bảng thuộc tính: `forced` (features.types[key]) nếu có — cùng một thuộc tính cùng kiểu ở mọi tile —, không thì
 * đoán theo giá trị. Trộn kiểu / giá trị không hợp kiểu ép → lỗi lập trình.
 */
function columnType(key, values, forced) {
  const kinds = new Set(values.map(v => (typeof v === 'number' && Number.isFinite(v) ? 'number' : typeof v)));
  if (kinds.size !== 1 || !['string', 'number', 'boolean'].some(k => kinds.has(k))) {
    throw new TypeError(`features.props: thuộc tính "${key}" có kiểu không thống nhất hoặc thiếu (${[...kinds].join(', ')})`);
  }
  if (forced !== undefined) {
    if (!KIND_OF[forced]) throw new TypeError(`features.types: thuộc tính "${key}" có kiểu "${forced}" không hỗ trợ`);
    if (!kinds.has(KIND_OF[forced]) || (forced === 'INT32' && !values.every(isInt32))) {
      throw new TypeError(`features.types: giá trị của thuộc tính "${key}" không hợp kiểu ${forced}`);
    }
    return forced;
  }
  if (kinds.has('string')) return 'STRING';
  if (kinds.has('boolean')) return 'BOOLEAN';
  return values.every(isInt32) ? 'INT32' : 'FLOAT32';
}

/** Mảng đã đệm (u8) → độ dài thật của dữ liệu (byte). */
const EXACT = new WeakMap();
/**
 * Bytes của mảng, đệm số 0 tới bội 8: gltf-transform nối các bufferView của bảng thuộc tính liền nhau không chèn đệm, nên đệm nằm
 * trong mảng để view sau giữ căn lề 8 byte. byteLength ghi ra vẫn là độ dài thật (EXACT, xem StructuralMetadataExact).
 */
const u8 = ta => {
  const out = new Uint8Array(Math.ceil(ta.byteLength / 8) * 8);
  out.set(new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength));
  EXACT.set(out, ta.byteLength);
  return out;
};

/**
 * EXT_structural_metadata ghi `byteLength` của bufferView bảng thuộc tính = độ dài thật (count×4, tổng byte chuỗi, (count+1)×4),
 * không gồm phần đệm — EXT_structural_metadata / 3d-tiles-validator đòi đúng (METADATA_INVALID_LENGTH). Đệm còn lại nằm giữa các
 * view trong buffer, byteOffset không đổi.
 */
class StructuralMetadataExact extends EXTStructuralMetadata {
  write(context) {
    super.write(context);
    const views = context.jsonDoc.json.bufferViews ?? [];
    for (const [data, i] of context.otherBufferViewsIndexMap) if (EXACT.has(data)) views[i].byteLength = EXACT.get(data);
    return this;
  }
}

/**
 * Bảng thuộc tính EXT_structural_metadata (một hàng cho mỗi props[i]); trả PropertyTable.
 * Cột STRING mà mọi hàng là '' không ghi vào bảng (bufferView 0 byte là sai glTF): thuộc tính lớp không bắt buộc, `default: ''`.
 */
export function writeFeatureTable(doc, { name, props, types = {} }) {
  if (!IDENT.test(name ?? '')) throw new TypeError(`features.name "${name}" phải là định danh [A-Za-z_][A-Za-z0-9_]*`);
  if (!Array.isArray(props) || props.length === 0) throw new TypeError('features.props phải có ít nhất một hàng');
  const ext = doc.createExtension(StructuralMetadataExact);
  const cls = ext.createClass();
  const table = ext.createPropertyTable().setClass(name).setCount(props.length);
  const keys = [...new Set(props.flatMap(p => Object.keys(p)))];
  for (const key of keys) {
    if (!IDENT.test(key)) throw new TypeError(`features.props: tên thuộc tính "${key}" phải là định danh`);
    const vals = props.map(p => p[key]);
    const type = columnType(key, vals, types[key]);
    const cp = ext.createClassProperty();
    if (type === 'STRING' && vals.every(v => v === '')) {
      cls.setProperty(key, cp.setType('STRING').setDefault(''));
      continue;
    }
    const tp = ext.createPropertyTableProperty();
    if (type === 'STRING') {
      const bytes = vals.map(v => Buffer.from(v, 'utf8'));
      const offs = new Uint32Array(bytes.length + 1);
      bytes.forEach((b, i) => { offs[i + 1] = offs[i] + b.length; });
      cp.setType('STRING');
      tp.setValues(u8(Buffer.concat(bytes))).setStringOffsets(u8(offs)).setStringOffsetType('UINT32');
    } else if (type === 'BOOLEAN') {
      const bits = new Uint8Array(Math.ceil(vals.length / 8));
      vals.forEach((v, i) => { if (v) bits[i >> 3] |= 1 << (i & 7); });
      cp.setType('BOOLEAN');
      tp.setValues(u8(bits));
    } else {
      cp.setType('SCALAR').setComponentType(type);
      tp.setValues(u8(type === 'INT32' ? Int32Array.from(vals) : Float32Array.from(vals)));
    }
    cls.setProperty(key, cp);
    table.setProperty(key, tp);
  }
  const meta = ext.createStructuralMetadata().setSchema(ext.createSchema().setId('tinymap').setClass(name, cls)).addPropertyTable(table);
  doc.getRoot().setExtension('EXT_structural_metadata', meta);
  return table;
}

/** Vật liệu THREE → glTF PBR (màu tuyến tính, roughness, metalness, emissive, hai mặt, trong suốt → BLEND). */
function toMaterial(doc, m) {
  if (Array.isArray(m)) throw new TypeError('gltf-out: chưa hỗ trợ mesh nhiều vật liệu');
  const c = m.color ?? new THREE.Color(1, 1, 1);
  const e = m.emissive ?? new THREE.Color(0, 0, 0);
  const k = m.emissiveIntensity ?? 1;
  const clamp = v => Math.min(1, Math.max(0, v));
  return doc.createMaterial(m.name ?? '')
    .setBaseColorFactor([c.r, c.g, c.b, m.transparent ? m.opacity : 1])
    .setRoughnessFactor(m.roughness ?? 1)
    .setMetallicFactor(m.metalness ?? 0)
    .setEmissiveFactor([clamp(e.r * k), clamp(e.g * k), clamp(e.b * k)])
    .setDoubleSided(m.side === THREE.DoubleSide)
    .setAlphaMode(m.transparent ? 'BLEND' : 'OPAQUE');
}

/**
 * Ghi các object THREE (Mesh / InstancedMesh / Group, duyệt con) thành một GLB.
 * Mỗi mesh là một node phẳng dưới scene, mang matrixWorld của nó (không nướng vào đỉnh).
 * opts.features = { name, ids, props, types? }: thuộc tính đỉnh `ids` (chỉ số đối tượng, float) → `_FEATURE_ID_0` + EXT_mesh_features
 * trỏ bảng thuộc tính `props` (EXT_structural_metadata). Không có `features` thì `ids` không được ghi. Mesh thiếu `ids` không
 * mang feature ID; không mesh nào có `ids` → ném Error('features: không object nào có thuộc tính <ids>').
 * `types` ({ <thuộc tính>: 'STRING'|'INT32'|'FLOAT32'|'BOOLEAN' }) ép kiểu cột thay cho kiểu đoán theo dữ liệu.
 * Nén: meshopt mức 'high' — POSITION lượng tử 16 bit, COLOR_0 16 bit (unsigned short chuẩn hoá), NORMAL lọc bát diện 8 bit;
 * _AINFO/_AROAD/_FEATURE_ID_0/instancing chỉ nén không mất (filter NONE), vẫn là FLOAT/UNSIGNED_SHORT.
 * opts.exactPosition(o) → true (chỉ Mesh thường, không InstancedMesh): POSITION của mesh đó ghi FLOAT không lượng tử (nén meshopt
 * không mất), node giữ đúng matrixWorld — cho hình phẳng có nhiều mức y cách nhau vài mm trong một mesh cỡ trăm mét (bước lượng tử
 * 16 bit theo hộp mesh là cạnh / 65 535, làm trùng / đảo các mức). Không có tuỳ chọn → kết quả từng byte như trước.
 * Trả { buf, bytes, bbox: { min, max } } — bbox trong hệ cảnh, = Box3.setFromObject gộp mọi object (kể cả instance).
 * Không còn hình nào (mảng rỗng hoặc mọi object 0 đỉnh) → ném Error('Không có hình để ghi').
 */
export async function writeGlb(objects, opts = {}) {
  const meshes = [];
  for (const root of objects ?? []) {
    root.updateWorldMatrix(true, true);
    root.traverse(o => { if (o.isMesh && drawable(o)) meshes.push(o); });
  }
  if (!meshes.length) throw new Error('Không có hình để ghi');

  const doc = new Document();
  doc.setLogger(new Logger(Logger.Verbosity.SILENT));
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  doc.getRoot().setDefaultScene(scene);
  const accessor = (array, n) => doc.createAccessor().setType(TYPE[n]).setArray(array).setBuffer(buffer);

  const features = opts.features ?? null;
  const table = features ? writeFeatureTable(doc, features) : null;
  const featureExt = table ? doc.createExtension(EXTMeshFeatures) : null;
  const instExt = meshes.some(o => o.isInstancedMesh) ? doc.createExtension(EXTMeshGPUInstancing).setRequired(true) : null;

  const mats = new Map();
  const meshCache = new Map();
  const exactOf = typeof opts.exactPosition === 'function' ? o => !o.isInstancedMesh && !!opts.exactPosition(o) : () => false;
  const exactPrims = new Set(), exactNodes = new Map(); // node → ma trận gốc (meshopt nhân thêm phép lượng tử vào node)
  let featured = 0; // số primitive nhận _FEATURE_ID_0
  const toMesh = o => {
    const g = o.geometry;
    const exact = exactOf(o);
    const key = g.uuid + '|' + o.material.uuid + (exact ? '|f' : '');
    if (meshCache.has(key)) return meshCache.get(key);
    if (!mats.has(o.material)) mats.set(o.material, toMaterial(doc, o.material));
    const prim = doc.createPrimitive().setMaterial(mats.get(o.material));
    const pos = g.getAttribute('position');
    prim.setAttribute('POSITION', accessor(toFloat32(pos), 3));
    // bản sao float32 đi cùng mọi bước weld/reorder (thuộc tính `_` không bị lượng tử), thay lại POSITION sau meshopt
    if (exact) { prim.setAttribute(EXACT_POS, accessor(toFloat32(pos), 3)); exactPrims.add(prim); }
    const nor = g.getAttribute('normal');
    if (nor) prim.setAttribute('NORMAL', accessor(toFloat32(nor), 3));
    const col = g.getAttribute('color');
    if (col) prim.setAttribute('COLOR_0', accessor(toFloat32(col), col.itemSize));
    for (const [src, dst] of Object.entries(CUSTOM)) {
      const a = g.getAttribute(src);
      if (a) prim.setAttribute(dst, accessor(toFloat32(a), a.itemSize));
    }
    if (g.index) {
      const idx = g.index.array;
      prim.setIndices(doc.createAccessor().setType('SCALAR').setBuffer(buffer)
        .setArray(idx instanceof Uint16Array ? idx.slice(0, g.index.count) : Uint32Array.from(idx.subarray(0, g.index.count))));
    }
    const ids = table ? g.getAttribute(features.ids) : null;
    if (ids) {
      const n = features.props.length;
      const arr = n <= 65535 ? new Uint16Array(ids.count) : new Float32Array(ids.count);
      for (let i = 0; i < ids.count; i++) {
        const v = ids.getX(i);
        if (!Number.isInteger(v) || v < 0 || v >= n) throw new RangeError(`features: ${features.ids}[${i}] = ${v} ngoài [0, ${n})`);
        arr[i] = v;
      }
      prim.setAttribute('_FEATURE_ID_0', accessor(arr, 1));
      const fid = featureExt.createFeatureID().setFeatureCount(n).setAttribute(0).setPropertyTable(table);
      prim.setExtension('EXT_mesh_features', featureExt.createFeatures().addFeatureID(fid));
      featured++;
    }
    const mesh = doc.createMesh(o.name).addPrimitive(prim);
    meshCache.set(key, mesh);
    return mesh;
  };

  const m = new THREE.Matrix4(), t = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  for (const o of meshes) {
    const node = doc.createNode(o.name).setMatrix(o.matrixWorld.toArray()).setMesh(toMesh(o));
    if (exactOf(o)) exactNodes.set(node, o.matrixWorld.toArray());
    if (o.isInstancedMesh) {
      const n = Math.min(o.count, o.instanceMatrix.count);
      const T = new Float32Array(n * 3), R = new Float32Array(n * 4), S = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        o.getMatrixAt(i, m);
        m.decompose(t, q, s);
        t.toArray(T, i * 3); q.toArray(R, i * 4); s.toArray(S, i * 3);
      }
      const batch = instExt.createInstancedMesh()
        .setAttribute('TRANSLATION', accessor(T, 3)).setAttribute('ROTATION', accessor(R, 4)).setAttribute('SCALE', accessor(S, 3));
      if (o.instanceColor) batch.setAttribute('_COLOR', accessor(toFloat32(o.instanceColor, n), o.instanceColor.itemSize));
      node.setExtension('EXT_mesh_gpu_instancing', batch);
    }
    scene.addChild(node);
  }
  // Mesh thiếu `ids` được bỏ qua (gọi lẫn nhà với hình khác), nhưng không mesh nào có thì là lỗi gọi (sai tên, chọn nhầm mesh):
  // ném trước khi ghi, Document cục bộ bị bỏ.
  if (table && featured === 0) throw new Error('features: không object nào có thuộc tính ' + features.ids);

  const box = new THREE.Box3();
  for (const root of objects) box.union(new THREE.Box3().setFromObject(root));

  await doc.transform(
    weld(),
    // 'high': lượng tử chỉ POSITION/COLOR (+TEXCOORD/JOINTS/WEIGHTS); thuộc tính `_*` không đụng tới. FILTER: NORMAL bát diện,
    // còn lại (kể cả _AINFO/_AROAD) nén meshopt không mất.
    meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 16, quantizeColor: 16 }),
  );
  // exactPosition: POSITION float32 (bản sao `_POSF` đã qua cùng weld/reorder) thay bản lượng tử; node về ma trận gốc
  for (const prim of exactPrims) {
    const q = prim.getAttribute('POSITION'), f = prim.getAttribute(EXACT_POS);
    prim.setAttribute('POSITION', f).setAttribute(EXACT_POS, null);
    if (!q.listParents().some(p => p !== doc.getRoot())) q.dispose();
  }
  for (const [node, mat] of exactNodes) node.setMatrix(mat);
  const io = await getIO();
  const buf = Buffer.from(await io.writeBinary(doc));
  return { buf, bytes: buf.length, bbox: { min: box.min.toArray(), max: box.max.toArray() } };
}
