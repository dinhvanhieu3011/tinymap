// Nhận GLB → kiểm → tối ưu (gltf-transform, nén lưới meshopt) → băm → lưu theo băm (spec 5.4, 5.7).
import { createHash } from 'node:crypto';
import { NodeIO, Logger, getBounds } from '@gltf-transform/core';
import { KHRMeshQuantization, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, weld, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';

// Giới hạn chặn rẻ (DoS) kiểm trong inspectGlb TRƯỚC khi nạp gltf-transform; giới hạn dung lượng tệp do tầng HTTP lo.
// Một GLB vài trăm byte có thể khai accessor không bufferView với `count` khổng lồ (hợp lệ theo glTF: đệm số 0) —
// gltf-transform sẽ cấp phát hết, chặn vòng lặp sự kiện và làm sập tiến trình. Mọi con số dưới đây vượt xa mẫu thật
// (mẫu lớn nhất trong models/: 4043 accessor, ~0,84 triệu phần tử, 47 ảnh, 661 mesh).
export const MAX_NODES = 20000;
/** Số phần tử tối đa của MỘT accessor. */
export const MAX_ACCESSOR_COUNT = 2e7;
/** Tổng phần tử (Σ count mọi accessor) tối đa — cũng là trần tam giác/đỉnh sau khi đọc. */
export const MAX_TOTAL_ELEMENTS = 5e7;
/** Tổng byte của các accessor không có bufferView (gltf-transform đệm số 0) tối đa. */
export const MAX_ZERO_ACCESSOR_BYTES = 64 * 1024 * 1024;
/** Tổng byte mọi accessor sau khi giải ra (mỗi accessor là một bản sao riêng, kể cả khi chung bufferView). */
export const MAX_ACCESSOR_BYTES = 256 * 1024 * 1024;
/** Tổng byte giải nén EXT_meshopt_compression tối đa. */
export const MAX_MESHOPT_BYTES = 256 * 1024 * 1024;
/** Tổng byte ảnh nhúng qua bufferView (mỗi ảnh là một bản sao) tối đa. */
export const MAX_IMAGE_BYTES = 256 * 1024 * 1024;
export const MAX_IMAGES = 500;
export const MAX_TEXTURES = 500;
export const MAX_MATERIALS = 5000;
export const MAX_MESHES = 20000;
export const MAX_ACCESSORS = 200000;
export const MAX_BUFFER_VIEWS = 200000;

const COMPONENT_SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const INDEX_COMPONENTS = new Set([5121, 5123, 5125]);
const MESHOPT = 'EXT_meshopt_compression';

const LOAI = ['cong-trinh', 'cay', 'den', 'khac'];
const MAGIC = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a; // 'JSON'

/** Lỗi nhập GLB. `code` ∈ BAD_GLB | EXTERNAL_URI | NO_MESH | TOO_LARGE; `message` (loi) tiếng Việt; tầng HTTP map → 422. */
export class ModelError extends Error {
  constructor(code, loi) {
    super(loi);
    this.name = 'ModelError';
    this.code = code;
  }
}

const bad = loi => new ModelError('BAD_GLB', loi);
const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);

/**
 * Kiểm cấu trúc GLB mà không nạp vào gltf-transform: header 12 byte (magic, version 2, độ dài = độ dài buffer),
 * từng chunk nằm trọn trong buffer, chunk đầu là JSON hợp lệ; `uri` của buffers/images phải là `data:`;
 * có ≥ 1 mesh và ≥ 1 node tham chiếu mesh; số node ≤ MAX_NODES.
 * Đồng bộ (không nạp Document): trả `{ ok: true, json, bin }` (bin = chunk BIN thứ nhất hoặc null) hoặc ném ModelError.
 */
export function inspectGlb(buf) {
  if (!Buffer.isBuffer(buf) && !(buf instanceof Uint8Array)) throw bad('Dữ liệu không phải tệp nhị phân.');
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  if (b.length < 20) throw bad('Tệp quá ngắn, không phải GLB.');
  if (b.readUInt32LE(0) !== MAGIC) throw bad('Không phải tệp GLB (thiếu dấu "glTF").');
  if (b.readUInt32LE(4) !== 2) throw bad('Chỉ nhận GLB phiên bản 2.');
  if (b.readUInt32LE(8) !== b.length) throw bad('Độ dài trong tiêu đề GLB không khớp dung lượng tệp (tệp bị cắt hoặc hỏng).');

  let off = 12;
  let json = null;
  let bin = null;
  let first = true;
  while (off < b.length) {
    if (off + 8 > b.length) throw bad('Khối dữ liệu GLB bị cụt.');
    const len = b.readUInt32LE(off);
    const type = b.readUInt32LE(off + 4);
    const start = off + 8;
    if (len > b.length - start) throw bad('Độ dài khối GLB vượt quá tệp.');
    const body = b.subarray(start, start + len);
    if (first) {
      if (type !== CHUNK_JSON) throw bad('Khối đầu tiên của GLB phải là JSON.');
      try { json = JSON.parse(body.toString('utf8')); } catch { throw bad('Phần JSON của GLB bị hỏng.'); }
      first = false;
    } else if (type === 0x004e4942 && bin === null) {
      bin = body;
    }
    off = start + len;
  }
  if (!isObj(json)) throw bad('Phần JSON của GLB không phải đối tượng.');

  for (const k of ['buffers', 'images']) {
    if (json[k] == null) continue;
    if (!Array.isArray(json[k])) throw bad(`"${k}" trong GLB sai cấu trúc.`);
    for (const e of json[k]) {
      if (!isObj(e)) throw bad(`"${k}" trong GLB sai cấu trúc.`);
      if (e.uri === undefined) continue;
      if (typeof e.uri !== 'string' || !/^data:/i.test(e.uri)) {
        throw new ModelError('EXTERNAL_URI', 'GLB tham chiếu tệp ngoài; hãy xuất GLB đóng gói đủ (không dùng đường dẫn/URL ngoài).');
      }
    }
  }

  const nodes = json.nodes ?? [];
  if (!Array.isArray(nodes)) throw bad('"nodes" trong GLB sai cấu trúc.');
  if (nodes.length > MAX_NODES) throw new ModelError('TOO_LARGE', `GLB có quá nhiều node (${nodes.length} > ${MAX_NODES}).`);
  if (!Array.isArray(json.meshes ?? []) || (json.meshes ?? []).length === 0
    || !nodes.some(n => isObj(n) && Number.isInteger(n.mesh))) {
    throw new ModelError('NO_MESH', 'GLB không có mesh nào được node tham chiếu.');
  }

  checkLimits(json, nodes);
  const buffers = checkBuffers(json, bin);
  const views = checkViews(json, buffers);
  checkAccessors(json, views);
  checkNodeWork(json, nodes);
  checkImages(json, views);
  return { ok: true, json, bin };
}

const tooLarge = loi => new ModelError('TOO_LARGE', loi);
const isIdx = (v, arr) => Number.isInteger(v) && v >= 0 && v < arr.length;
const isUint = v => Number.isSafeInteger(v) && v >= 0;
/** Mảng tuỳ chọn của JSON glTF: thiếu → []; không phải mảng → BAD_GLB; dài quá `max` → TOO_LARGE. */
function arr(json, k, max) {
  const a = json[k] ?? [];
  if (!Array.isArray(a)) throw bad(`"${k}" trong GLB sai cấu trúc.`);
  if (max !== undefined && a.length > max) throw tooLarge(`GLB có quá nhiều ${k} (${a.length} > ${max}).`);
  return a;
}

/** Số lượng phần tử cấp cao + số primitive tính theo node (mesh dùng chung nhiều node bị tính nhiều lần). */
function checkLimits(json, nodes) {
  arr(json, 'images', MAX_IMAGES);
  arr(json, 'textures', MAX_TEXTURES);
  arr(json, 'materials', MAX_MATERIALS);
  const meshes = arr(json, 'meshes', MAX_MESHES);
  arr(json, 'accessors', MAX_ACCESSORS);
  arr(json, 'bufferViews', MAX_BUFFER_VIEWS);
  for (const m of meshes) {
    if (!isObj(m) || !Array.isArray(m.primitives) || !m.primitives.every(isObj)) throw bad('"meshes" trong GLB sai cấu trúc.');
  }
  // View nén meshopt chỉ được giải khi khai trong extensionsUsed; không khai thì gltf-transform đọc thẳng chỗ khác.
  const used = json.extensionsUsed ?? [];
  if ((json.bufferViews ?? []).some(v => isObj(v) && v.extensions?.[MESHOPT] !== undefined)
    && !(Array.isArray(used) && used.includes(MESHOPT))) {
    throw bad(`GLB dùng ${MESHOPT} nhưng không khai trong extensionsUsed.`);
  }
}

/**
 * Việc theo từng lần node tham chiếu mesh: getBounds/đếm tam giác duyệt mọi đỉnh của mọi node (mesh dùng chung bị
 * duyệt lại). Σ (indices + POSITION) của các primitive theo node ≤ MAX_TOTAL_ELEMENTS. Gọi SAU checkAccessors (count đã hợp lệ).
 */
function checkNodeWork(json, nodes) {
  const meshes = json.meshes ?? [];
  const acc = json.accessors ?? [];
  const cnt = i => (isIdx(i, acc) ? acc[i].count : 0);
  const perMesh = meshes.map(m => m.primitives.reduce((s, p) => s + cnt(p.indices) + cnt(p.attributes?.POSITION), 0) + m.primitives.length);
  let work = 0;
  for (const n of nodes) {
    if (!isObj(n) || !isIdx(n.mesh, meshes)) continue;
    work += perMesh[n.mesh];
    if (work > MAX_TOTAL_ELEMENTS) throw tooLarge(`GLB có quá nhiều đỉnh/tam giác tính theo node (> ${MAX_TOTAL_ELEMENTS}).`);
  }
}

/** Độ dài byte thật của dữ liệu một data: URI (đúng cách gltf-transform giải: base64 nếu chuỗi có "base64", ngược lại utf8). */
function dataUriLength(uri) {
  const data = uri.split(',')[1] ?? '';
  return Buffer.byteLength(data, uri.indexOf('base64') >= 0 ? 'base64' : 'utf8');
}

/**
 * Mọi buffer phải có dữ liệu thật: buffer không uri chỉ được là buffers[0] (chunk BIN; byteLength ≤ độ dài chunk) hoặc
 * buffer dự phòng của EXT_meshopt_compression (fallback: true — chỉ bufferView nén meshopt được trỏ vào);
 * buffer data: URI phải có byteLength ≤ số byte giải ra. gltf-transform im lặng đệm số 0 / đọc lệch khi thiếu.
 */
function checkBuffers(json, bin) {
  const buffers = arr(json, 'buffers');
  return buffers.map((b, i) => {
    if (!isUint(b.byteLength)) throw bad('"buffers" trong GLB thiếu byteLength hợp lệ.');
    const fallback = b.uri === undefined && i > 0 && b.extensions?.[MESHOPT]?.fallback === true;
    let real;
    if (b.uri !== undefined) real = dataUriLength(b.uri);
    else if (i === 0) real = bin ? bin.length : 0;
    else if (fallback) real = b.byteLength;
    else throw bad('GLB có buffer không có dữ liệu (chỉ buffer đầu tiên được nằm trong chunk BIN).');
    if (b.byteLength > real) throw bad('Dữ liệu nhị phân của GLB bị cụt.');
    return { byteLength: b.byteLength, fallback };
  });
}

/**
 * bufferView: nằm trọn trong buffer; byteStride (nếu có) 1–252. View nén meshopt: nguồn nằm trong buffer của nó, tổng byte
 * giải nén ≤ MAX_MESHOPT_BYTES; độ dài dùng được của view = min(byteLength, count × byteStride của bản giải nén).
 * Trả [{ len, stride }] để kiểm accessor.
 */
function checkViews(json, buffers) {
  const views = arr(json, 'bufferViews');
  let meshoptBytes = 0;
  return views.map(v => {
    const out = '"bufferViews" trong GLB vượt ra ngoài dữ liệu.';
    if (!isObj(v) || !isIdx(v.buffer, buffers)) throw bad(out);
    const off = v.byteOffset ?? 0;
    if (!isUint(off) || !isUint(v.byteLength) || off + v.byteLength > buffers[v.buffer].byteLength) throw bad(out);
    if (v.byteStride !== undefined && !(Number.isInteger(v.byteStride) && v.byteStride >= 1 && v.byteStride <= 252)) {
      throw bad('"bufferViews" trong GLB có byteStride không hợp lệ.');
    }
    let len = v.byteLength;
    const mo = v.extensions?.[MESHOPT];
    if (mo !== undefined) {
      const mOff = mo?.byteOffset ?? 0;
      if (!isObj(mo) || !isIdx(mo.buffer, buffers) || !isUint(mOff) || !isUint(mo.byteLength)
        || mOff + mo.byteLength > buffers[mo.buffer].byteLength || buffers[mo.buffer].fallback
        || !isUint(mo.count) || !(Number.isInteger(mo.byteStride) && mo.byteStride >= 1 && mo.byteStride <= 256)) {
        throw bad('Phần nén meshopt của GLB sai cấu trúc.');
      }
      meshoptBytes += mo.count * mo.byteStride;
      if (meshoptBytes > MAX_MESHOPT_BYTES) throw tooLarge('GLB nén meshopt giải ra quá lớn.');
      len = Math.min(len, mo.count * mo.byteStride);
    } else if (buffers[v.buffer].fallback) {
      throw bad('GLB trỏ vào buffer dự phòng meshopt mà không nén.');
    }
    return { len, stride: v.byteStride };
  });
}

/** Phần dữ liệu [byteOffset, byteOffset + (count−1)·stride + elem) phải nằm trong view. */
function fitsView(view, byteOffset, count, elem) {
  const stride = view.stride || elem;
  return isUint(byteOffset) && byteOffset + (count - 1) * stride + elem <= view.len;
}

/**
 * Accessor: componentType/type biết; 1 ≤ count ≤ MAX_ACCESSOR_COUNT; có bufferView → dữ liệu nằm trong view (tính cả stride);
 * không bufferView → gltf-transform cấp mảng số 0: tổng byte loại này ≤ MAX_ZERO_ACCESSOR_BYTES. sparse: 1 ≤ count ≤ accessor.count,
 * indices/values nằm trong view của chúng. Tổng phần tử ≤ MAX_TOTAL_ELEMENTS, tổng byte giải ra ≤ MAX_ACCESSOR_BYTES.
 */
function checkAccessors(json, views) {
  const accessors = arr(json, 'accessors');
  let elements = 0;
  let bytes = 0;
  let zeroBytes = 0;
  for (const a of accessors) {
    if (!isObj(a)) throw bad('"accessors" trong GLB sai cấu trúc.');
    const comp = COMPONENT_SIZE[a.componentType];
    const n = TYPE_SIZE[a.type];
    if (!comp || !n) throw bad('Accessor của GLB có componentType/type không hợp lệ.');
    if (!Number.isSafeInteger(a.count) || a.count < 1) throw bad('Accessor của GLB có count không hợp lệ.');
    if (a.count > MAX_ACCESSOR_COUNT) throw tooLarge(`Accessor của GLB quá lớn (${a.count} > ${MAX_ACCESSOR_COUNT} phần tử).`);
    const elem = comp * n;
    elements += a.count;
    bytes += a.count * elem;
    if (a.bufferView !== undefined) {
      if (!isIdx(a.bufferView, views) || !fitsView(views[a.bufferView], a.byteOffset ?? 0, a.count, elem)) {
        throw bad('Accessor của GLB vượt ra ngoài bufferView.');
      }
    } else {
      zeroBytes += a.count * elem;
      if (zeroBytes > MAX_ZERO_ACCESSOR_BYTES) throw tooLarge('GLB khai accessor rỗng (không dữ liệu) quá lớn.');
    }
    if (a.sparse !== undefined) {
      const s = a.sparse;
      if (!isObj(s) || !Number.isSafeInteger(s.count) || s.count < 1 || s.count > a.count
        || !isObj(s.indices) || !isObj(s.values) || !INDEX_COMPONENTS.has(s.indices.componentType)) {
        throw bad('Accessor sparse của GLB sai cấu trúc.');
      }
      const ic = COMPONENT_SIZE[s.indices.componentType];
      if (!isIdx(s.indices.bufferView, views) || !fitsView(views[s.indices.bufferView], s.indices.byteOffset ?? 0, s.count, ic)
        || !isIdx(s.values.bufferView, views) || !fitsView(views[s.values.bufferView], s.values.byteOffset ?? 0, s.count, elem)) {
        throw bad('Accessor sparse của GLB vượt ra ngoài bufferView.');
      }
      elements += 2 * s.count;
      bytes += s.count * (ic + elem);
    }
    if (elements > MAX_TOTAL_ELEMENTS) throw tooLarge(`GLB có quá nhiều phần tử dữ liệu (> ${MAX_TOTAL_ELEMENTS}).`);
    if (bytes > MAX_ACCESSOR_BYTES) throw tooLarge('Dữ liệu lưới của GLB giải ra quá lớn.');
  }
}

/** Ảnh qua bufferView: view tồn tại; mỗi ảnh là một bản sao nên tổng byte ≤ MAX_IMAGE_BYTES. Ảnh phải có bufferView hoặc uri. */
function checkImages(json, views) {
  let bytes = 0;
  for (const im of arr(json, 'images')) {
    if (im.bufferView === undefined) {
      if (im.uri === undefined) throw bad('Ảnh trong GLB không có dữ liệu.');
      continue;
    }
    if (!isIdx(im.bufferView, views)) throw bad('Ảnh trong GLB trỏ tới bufferView không có.');
    bytes += views[im.bufferView].len;
    if (bytes > MAX_IMAGE_BYTES) throw tooLarge('Ảnh nhúng trong GLB quá lớn.');
  }
}

let ioPromise = null;
/** NodeIO dùng chung (meshopt cần `ready` một lần). Logger tắt: quantize báo "Skipping TEXCOORD_0" là nhiễu. */
function getIO() {
  ioPromise ??= (async () => {
    await MeshoptEncoder.ready;
    await MeshoptDecoder.ready;
    const io = new NodeIO()
      .registerExtensions([KHRMeshQuantization, EXTMeshoptCompression])
      .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
    io.setLogger(new Logger(Logger.Verbosity.SILENT));
    return io;
  })();
  return ioPromise;
}

const sha256 = data => createHash('sha256').update(data).digest('hex');
const round = (v, d = 4) => Math.round(v * 10 ** d) / 10 ** d;

/** Số tam giác theo từng lần node tham chiếu mesh (mesh dùng chung được tính nhiều lần). */
function countTris(doc) {
  let tris = 0;
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    for (const p of mesh.listPrimitives()) {
      if (p.getMode() !== 4) continue; // TRIANGLES
      const idx = p.getIndices();
      const pos = p.getAttribute('POSITION');
      tris += Math.floor((idx ? idx.getCount() : (pos?.getCount() ?? 0)) / 3);
    }
  }
  return tris;
}

/**
 * Tối ưu GLB: dedup, prune (giữ node lá và extras), weld, nén lưới meshopt. Tên node, số node, `extras` giữ nguyên.
 * `bbox` đo trên cảnh gốc trong hệ thế giới glTF, **theo đơn vị của chính tệp (chưa nhân heSo)**; x = rộng (X),
 * y = cao (Y), z = sâu (Z). `saveModel` nhân heSo khi dựng Asset. `sha` = SHA-256 hex của BẢN TỐI ƯU.
 *
 * GIỚI HẠN: đọc + tối ưu chạy TRÊN LUỒNG CHÍNH (gltf-transform/meshopt đồng bộ phần lớn) — không thể đặt đồng hồ canh giờ
 * cho nó; một tệp lớn hợp lệ làm các yêu cầu khác chờ vài giây. Phòng thủ duy nhất là inspectGlb chặn TRƯỚC khi nạp
 * (giới hạn accessor/buffer/ảnh/… ở đầu tệp); sau khi đọc còn chặn thêm tổng tam giác/đỉnh (MAX_TOTAL_ELEMENTS).
 */
export async function optimizeGlb(buf) {
  inspectGlb(buf);
  const io = await getIO();
  let doc;
  try {
    doc = await io.readBinary(buf);
  } catch (e) {
    throw bad(`GLB không đọc được: ${e?.message ?? e}`);
  }
  doc.setLogger(new Logger(Logger.Verbosity.SILENT));
  const root = doc.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  if (!scene) throw new ModelError('NO_MESH', 'GLB không có cảnh (scene).');
  const nodes = root.listNodes().length;
  const tris = countTris(doc);
  const verts = root.listAccessors().reduce((s, a) => s + a.getCount(), 0);
  if (tris > MAX_TOTAL_ELEMENTS || verts > MAX_TOTAL_ELEMENTS) {
    throw new ModelError('TOO_LARGE', `GLB quá lớn (${tris} tam giác, ${verts} phần tử; tối đa ${MAX_TOTAL_ELEMENTS}).`);
  }
  const bb = getBounds(scene);
  if (![...bb.min, ...bb.max].every(Number.isFinite) || tris === 0 || Math.max(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]) <= 0) {
    throw new ModelError('NO_MESH', 'GLB không có hình học tam giác để dựng.');
  }
  const bbox = {
    x: bb.max[0] - bb.min[0],
    y: bb.max[1] - bb.min[1],
    z: bb.max[2] - bb.min[2],
    min: [...bb.min],
    max: [...bb.max],
  };
  let out;
  try {
    await doc.transform(dedup(), prune({ keepLeaves: true, keepExtras: true }), weld(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    out = Buffer.from(await io.writeBinary(doc));
  } catch (e) {
    throw bad(`Không tối ưu được GLB: ${e?.message ?? e}`);
  }
  return { buf: out, sha: sha256(out), bbox, nodes, tris, dungLuong: { goc: buf.length, toiUu: out.length } };
}

/** Đoán loại từ tên tệp (theo từ, bỏ dấu): cay/tree → cây; den/lamp/light → đèn; còn lại công trình. */
export function hintLoai(ten) {
  const words = String(ten ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd')
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (words.some(w => /^(cay|trees?)$/.test(w))) return 'cay';
  if (words.some(w => /^(den|lamps?|lights?)$/.test(w))) return 'den';
  return 'cong-trinh';
}

const nghiSaiDonVi = bbox => {
  const m = Math.max(bbox.x, bbox.y, bbox.z);
  return m > 2000 || m < 0.1;
};
/** ['nghi-sai-don-vi'] khi bbox (đã nhân heSo, mét) > 2000 m hoặc < 0,1 m; ngược lại []. */
export const canhBaoDonVi = bbox => (nghiSaiDonVi(bbox) ? ['nghi-sai-don-vi'] : []);
const withWarn = asset => (nghiSaiDonVi(asset.bbox) ? { ...asset, canhBao: ['nghi-sai-don-vi'] } : asset);

class Found {
  constructor(asset) { this.asset = asset; }
}

/**
 * Tối ưu + ghi hai tệp bất biến (`mo-hinh/goc/<shaGoc>.glb`, `mo-hinh/<sha>.glb`; đã có thì không ghi lại) mà KHÔNG đụng thư viện.
 * Trả { file, sha, bbox (đã nhân heSo, mét), heSo, dungLuong, nodes, tris }. Dùng cho nhập mới (saveModel) và thay file (PUT /file).
 */
export async function prepareModel({ store, buf, heSo = 1 }) {
  if (!Number.isFinite(heSo) || heSo <= 0) throw new RangeError('heSo phải là số dương');
  const opt = await optimizeGlb(buf);
  const file = `${opt.sha}.glb`;

  for (const [rel, data] of [[`mo-hinh/goc/${sha256(buf)}.glb`, buf], [`mo-hinh/${file}`, opt.buf]]) {
    if (!(await store.statPath(rel))) await store.writeBytes(rel, data);
  }

  const k = heSo;
  const bbox = {
    x: round(opt.bbox.x * k), y: round(opt.bbox.y * k), z: round(opt.bbox.z * k),
    min: opt.bbox.min.map(v => round(v * k)), max: opt.bbox.max.map(v => round(v * k)),
  };
  return { file, sha: opt.sha, bbox, heSo, dungLuong: opt.dungLuong, nodes: opt.nodes, tris: opt.tris };
}

/**
 * Lưu GLB vào thư viện: prepareModel rồi thêm Asset vào `mo-hinh/thu-vien.json`. Cùng bản tối ưu (cùng sha) → trả Asset cũ,
 * không nhân đôi, không ghi lại thư viện. `heSo` (0,001 / 0,01 / 1…) lưu trên Asset, nhân vào `bbox` (mét); trình duyệt áp khi nạp.
 * `canhBao: ['nghi-sai-don-vi']` chỉ có trong giá trị trả về (không lưu). id = 'mh-' + 8 ký tự đầu của sha; nếu id đã do một
 * mô hình khác giữ (sau khi thay file) thì lấy thêm ký tự cho tới khi không trùng.
 */
export async function saveModel({ store, buf, ten, loai, heSo = 1 }) {
  const p = await prepareModel({ store, buf, heSo });
  const name = String(ten ?? '').trim() || 'Mô hình';
  const asset = {
    id: 'mh-' + p.sha.slice(0, 8),
    ten: name,
    loai: LOAI.includes(loai) ? loai : hintLoai(name),
    file: p.file,
    anh: null,
    bbox: p.bbox,
    heSo: p.heSo,
    dungLuong: p.dungLuong,
    nodes: p.nodes,
    tris: p.tris,
    ngayNhap: new Date().toISOString(),
    ghiChu: '',
  };

  try {
    await store.updateDoc('mo-hinh/thu-vien.json', doc => {
      if (!Array.isArray(doc.mh)) doc.mh = [];
      const cu = doc.mh.find(a => a?.file === p.file);
      if (cu) throw new Found(cu); // ném để updateDoc không ghi lại (không tăng rev)
      for (let n = 8; doc.mh.some(a => a?.id === asset.id) && n < 64; n++) asset.id = 'mh-' + p.sha.slice(0, n + 1);
      doc.mh.push(asset);
      return doc;
    }, { defaults: { rev: 0, mh: [] } });
  } catch (e) {
    if (e instanceof Found) return withWarn(e.asset);
    throw e;
  }
  return withWarn(asset);
}
