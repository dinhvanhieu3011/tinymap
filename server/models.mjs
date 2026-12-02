// Nhận GLB → kiểm → tối ưu (gltf-transform, nén lưới meshopt) → băm → lưu theo băm (spec 5.4, 5.7).
import { createHash } from 'node:crypto';
import { NodeIO, Logger, getBounds } from '@gltf-transform/core';
import { KHRMeshQuantization, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, weld, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';

/** Chặn rẻ GLB nhiều node bất thường (DoS); giới hạn dung lượng do tầng HTTP lo. */
export const MAX_NODES = 20000;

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

  // bufferView phải nằm trong buffer; buffer GLB (không uri) phải nằm trong chunk BIN — gltf-transform im lặng đệm số 0 nếu thiếu.
  const buffers = json.buffers ?? [];
  const views = json.bufferViews ?? [];
  if (!Array.isArray(views)) throw bad('"bufferViews" trong GLB sai cấu trúc.');
  if (buffers[0] && buffers[0].uri === undefined && !(buffers[0].byteLength <= (bin ? bin.length : 0))) {
    throw bad('Dữ liệu nhị phân của GLB bị cụt.');
  }
  for (const v of views) {
    const buf = isObj(v) ? buffers[v.buffer] : null;
    const end = isObj(v) ? (v.byteOffset ?? 0) + v.byteLength : NaN;
    if (!buf || !(end <= buf.byteLength) || !(v.byteLength >= 0)) throw bad('"bufferViews" trong GLB vượt ra ngoài dữ liệu.');
  }
  return { ok: true, json, bin };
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
