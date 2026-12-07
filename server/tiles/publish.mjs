// Dựng và công bố một phiên bản tile của dự án (spec 5.2 bước 5, 8, 9; 5.3; 5.4).
// data/tiles/<duAn>/{ hien-hanh.json, v<rev>/…, nhat-ky-dung.jsonl }. Dựng vào `.tmp-<rev>/` → kiểm → rename thành `v<rev>/` →
// đổi con trỏ `hien-hanh.json` (tệp tạm + rename) → xoá phiên bản cũ ngoài `keep`. Lỗi ở bất kỳ bước nào trước khi đổi con trỏ:
// con trỏ giữ nguyên, `.tmp-<rev>` bị xoá, một dòng `{ thoiGian, rev, loi }` vào nhật ký.
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createStore, renameWithRetry, ID_RE } from '../store.mjs';
import { buildEngineLayers } from './layers.mjs';
import { buildCongTrinhLayer } from './layer-cong-trinh.mjs';
import { enuToEcef, ellipsoidHeight } from './georef.mjs';

/** Lớp `tat-ca` tham chiếu (theo thứ tự này); `mat-phang`, `lo` không bao giờ nằm trong `tat-ca`. */
export const TAT_CA_LAYERS = ['duong-nuoc', 'nha', 'cay-den', 'cong-trinh'];
/** caoDo khi du-an.json không có. */
export const CAO_DO_MAC_DINH = Object.freeze({ geoidN: 0, sanNen: 0, nguon: 'mặc định' });
/** Số cảnh báo của validator giữ trong meta.canhBao (tổng số vẫn ghi). */
export const MAX_CANH_BAO = 20;
/** Thời gian tối đa của validator (tiến trình con bị SIGKILL khi quá). */
export const VALIDATE_TIMEOUT_MS = 10 * 60_000;
/** `loi` khi dự án đang có lần dựng khác giữ khoá. */
export const DANG_DUNG = 'đang dựng';
/** Khoá hỏng/rỗng (không đọc được pid) trẻ hơn mức này coi như đang giữ (tiến trình kia vừa tạo, chưa ghi xong). */
export const LOCK_FRESH_MS = 30_000;
/** Khoá có pid còn sống nhưng ghi thời điểm cũ hơn mức này coi như mồ côi (pid đã bị tái dùng sau khi tiến trình dựng chết đột ngột). */
export const LOCK_MAX_AGE_MS = 2 * 60 * 60_000;
const SKIP_PREFIX = 'cong-trinh: bỏ chỗ đặt';
const KIEM = fileURLToPath(new URL('./kiem.mjs', import.meta.url));

/**
 * Kiểm mặc định: chạy `kiem.mjs` (3d-tiles-validator) trong tiến trình con — xem lý do ở đầu kiem.mjs.
 * Quá `timeoutMs` → tiến trình con bị SIGKILL, ném Error('kiểm tile: validator quá thời gian (… ms)'). In ra quá `maxBuffer` byte →
 * tiến trình con cũng bị giết, ném Error('kiểm tile: validator in quá nhiều …'). `script`, `maxBuffer` chỉ cho test.
 * → { errors: string[], warnings: string[] } (chỉ mức ERROR / WARNING; mọi tileset.json dưới `dir`).
 */
export function defaultValidate(dir, { timeoutMs = VALIDATE_TIMEOUT_MS, script = KIEM, maxBuffer = 64 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [script, dir], { maxBuffer, windowsHide: true, timeout: timeoutMs, killSignal: 'SIGKILL' }, (err, stdout, stderr) => {
      if (err?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') { reject(new Error(`kiểm tile: validator in quá nhiều (vượt maxBuffer ${maxBuffer} byte)`)); return; }
      if (err?.killed) { reject(new Error(`kiểm tile: validator quá thời gian (${timeoutMs} ms)`)); return; }
      if (err) { reject(new Error(`kiểm tile: validator hỏng (${String(stderr || err.message).trim().split('\n')[0]})`)); return; }
      try { resolve(JSON.parse(stdout.trim().split('\n').pop())); } catch { reject(new Error('kiểm tile: validator trả kết quả không đọc được')); }
    });
  });
}

/** Áp ma trận 4×4 cột-chính lên hộp 12 số của 3D Tiles (tâm: điểm; ba nửa trục: chỉ phần xoay/co giãn) — như Cesium createBox. */
export function transformBox(box, m) {
  const pt = (x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
  const vec = (x, y, z) => [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z];
  return [...pt(box[0], box[1], box[2]), ...vec(box[3], box[4], box[5]), ...vec(box[6], box[7], box[8]), ...vec(box[9], box[10], box[11])];
}

/** Hộp 12 số → hộp thẳng trục bao nó { min, max } (cùng hệ). */
function aabbOf(box) {
  const min = [], max = [];
  for (let k = 0; k < 3; k++) {
    const e = Math.abs(box[3 + k]) + Math.abs(box[6 + k]) + Math.abs(box[9 + k]);
    min.push(box[k] - e); max.push(box[k] + e);
  }
  return { min, max };
}

/**
 * tileset `tat-ca`: gốc KHÔNG có transform (hệ của nó = ECEF); mỗi con là một ô trỏ tileset ngoài `../<lop>/tileset.json`, không
 * transform. Tileset ngoài được đặt bằng transform ở gốc của chính nó, nhân sau transform tích luỹ của ô trỏ tới (= đơn vị) → ENU→ECEF
 * áp đúng một lần. Vì thế boundingVolume của ô con (và gốc) phải ở hệ ECEF: hộp gốc của lớp (hệ cục bộ) đi qua transform của lớp.
 * Gốc: hộp thẳng trục (hệ cục bộ) bao mọi hộp gốc lớp, rồi qua transform → bao mọi con. geometricError gốc = 2 × lớn nhất của con.
 * `roots`: [{ lop, root (tile gốc của lớp, đã có transform), geometricError }]. → tileset JSON.
 */
export function tatCaTileset(roots) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const children = roots.map(({ lop, root, geometricError }) => {
    const { min, max } = aabbOf(root.boundingVolume.box);
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], min[k]); hi[k] = Math.max(hi[k], max[k]); }
    return { boundingVolume: { box: transformBox(root.boundingVolume.box, root.transform) }, geometricError, content: { uri: `../${lop}/tileset.json` } };
  });
  const local = [0, 1, 2].map(k => (lo[k] + hi[k]) / 2);
  const half = [0, 1, 2].map(k => (hi[k] - lo[k]) / 2);
  const box = transformBox([...local, half[0], 0, 0, 0, half[1], 0, 0, 0, half[2]], roots[0].root.transform);
  const err = Math.max(...children.map(c => c.geometricError)) * 2 || 1;
  return { asset: { version: '1.1' }, geometricError: err, root: { boundingVolume: { box }, geometricError: err, refine: 'ADD', children } };
}

/** GLB có khai `EXT_mesh_gpu_instancing` trong extensionsUsed? Chỉ đọc đầu tệp + khối JSON. */
async function glbUsesInstancing(file) {
  const fh = await fs.open(file, 'r');
  try {
    const head = Buffer.alloc(20);
    await fh.read(head, 0, 20, 0);
    if (head.readUInt32LE(0) !== 0x46546c67) return false;
    const json = Buffer.alloc(head.readUInt32LE(12));
    await fh.read(json, 0, json.length, 20);
    return (JSON.parse(json.toString('utf8')).extensionsUsed ?? []).includes('EXT_mesh_gpu_instancing');
  } finally {
    await fh.close();
  }
}

const readJsonOr = async (p, dflt) => { try { return JSON.parse(await fs.readFile(p, 'utf8')); } catch { return dflt; } };

/** Xoá mọi `.tmp-*` trong thư mục tile của dự án (tiến trình dựng trước bị kill). Thư mục chưa có → không làm gì. */
export async function cleanTmp(tilesDir) {
  let names;
  try { names = await fs.readdir(tilesDir); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const gone = names.filter(n => n.startsWith('.tmp-'));
  for (const n of gone) await fs.rm(path.join(tilesDir, n), { recursive: true, force: true, maxRetries: 5 });
  return gone;
}

/** pid còn sống? (EPERM: có tiến trình nhưng không được phép báo hiệu → còn sống.) */
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/**
 * Khoá dựng của dự án: `<tilesDir>/.khoa` = { pid, batDau, token }, tạo bằng open 'wx' (nguyên tử). Đã có khoá:
 * - pid trong khoá còn sống và khoá trẻ hơn `maxAgeMs` (theo `batDau`; thiếu/hỏng thì theo mtime tệp) → đang giữ → null. Một lần
 *   dựng kéo dài vài phút (validator tối đa 10 phút) nên trần mặc định 2 giờ dư nhiều; quá trần → coi là mồ côi: pid đã bị hệ điều
 *   hành cấp lại cho tiến trình khác sau khi tiến trình dựng chết đột ngột (nếu không, dự án bị kẹt vĩnh viễn);
 * - pid đã chết → khoá mồ côi, cướp (xoá nếu nội dung chưa đổi kể từ lúc đọc, rồi tạo lại);
 * - không đọc được pid (rỗng / hỏng): trẻ hơn LOCK_FRESH_MS → đang giữ (tiến trình kia đang ghi), cũ hơn → cướp.
 * → { release() } | null. release chỉ xoá khoá còn mang token của chính mình.
 * Còn một khe hẹp: hai tiến trình cùng cướp một khoá mồ côi trong cùng vài micro giây — chấp nhận (cần tiến trình chết + hai lần
 * dựng khởi động cùng lúc).
 */
export async function acquireLock(tilesDir, { maxAgeMs = LOCK_MAX_AGE_MS } = {}) {
  await fs.mkdir(tilesDir, { recursive: true });
  const file = path.join(tilesDir, '.khoa');
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    let fh;
    try {
      fh = await fs.open(file, 'wx');
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let text, st;
      try { [text, st] = await Promise.all([fs.readFile(file, 'utf8'), fs.stat(file)]); } catch (e2) { if (e2.code === 'ENOENT') continue; throw e2; }
      let held;
      try {
        const k = JSON.parse(text);
        const t = Date.parse(k.batDau);
        held = pidAlive(k.pid) && Date.now() - (Number.isFinite(t) ? t : st.mtimeMs) < maxAgeMs;
      } catch { held = Date.now() - st.mtimeMs < LOCK_FRESH_MS; }
      if (held) return null;
      const again = await fs.readFile(file, 'utf8').catch(() => null);
      if (again === text) await fs.rm(file, { force: true });
      continue;
    }
    try { await fh.writeFile(JSON.stringify({ pid: process.pid, batDau: new Date().toISOString(), token })); } finally { await fh.close(); }
    return {
      async release() {
        const cur = await fs.readFile(file, 'utf8').catch(() => null);
        try { if (cur && JSON.parse(cur).token === token) await fs.rm(file, { force: true }); } catch { /* khoá hỏng: không phải của mình */ }
      },
    };
  }
  return null;
}

/** Số phiên bản có thư mục `v<N>` (kể cả thư mục mồ côi chưa từng được con trỏ trỏ tới), tăng dần. */
async function listRevs(tilesDir) {
  let names;
  try { names = await fs.readdir(tilesDir, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return names.filter(d => d.isDirectory() && /^v[1-9]\d*$/.test(d.name)).map(d => Number(d.name.slice(1))).sort((a, b) => a - b);
}

/** Ghi JSON nguyên tử: tệp tạm cùng thư mục + rename (thử lại EPERM/EBUSY của Windows như store.mjs). */
export async function writeJsonAtomic(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  try {
    await fs.writeFile(tmp, JSON.stringify(value, null, 2));
    await renameWithRetry(tmp, file);
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

/** mtimeMs của các tệp đầu vào (khoá: đường dẫn tương đối dataRoot, '/'); tệp không có bị bỏ. */
async function inputMtimes(dataRoot, duAn) {
  const rels = ['du-an.json', 'nen.json', 'lo.json', 'cong-trinh.json', 'khao-sat.json'].map(f => `du-an/${duAn}/${f}`).concat('mo-hinh/thu-vien.json');
  const out = {};
  for (const rel of rels) {
    try { out[rel] = (await fs.stat(path.join(dataRoot, ...rel.split('/')))).mtimeMs; } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  return out;
}

/**
 * Dựng và công bố phiên bản mới của dự án `duAn` dưới `<dataRoot>/tiles/<duAn>/`.
 * rev = max(hien-hanh.rev, mọi thư mục v<N> có sẵn) + 1 — thư mục `v<N>` mồ côi (dựng bị ngắt giữa rename và đổi con trỏ) không
 * bao giờ bị ghi đè.
 * `validate(dir) → { errors: string[], warnings?: string[] }` (mặc định: 3d-tiles-validator); có lỗi → không công bố.
 * `validateTimeoutMs`: trần thời gian của validator mặc định (bỏ qua khi tiêm `validate`).
 * `hooks.afterRename()` (chỉ cho test): gọi ngay sau rename `.tmp-<rev>` → `v<rev>`, trước khi đổi con trỏ.
 * `hooks.onLocked()`: gọi ngay sau khi lấy được khoá, trước mọi việc khác (worker ghi trang-thai.json ở đây).
 * Khoá dựng `<tiles>/<duAn>/.khoa` (acquireLock) lấy TRƯỚC khi dọn `.tmp-*` và chọn rev, nhả trong finally ở mọi nhánh. Lần dựng
 * khác đang giữ khoá → { loi: DANG_DUNG } ngay, không đụng `.tmp-*`, con trỏ hay nhật ký. `lockMaxAgeMs`: trần tuổi khoá
 * (acquireLock, chỉ cho test).
 * → { rev, dir } | { loi }. Không ném lỗi (trừ khi chính việc ghi nhật ký / tạo khoá hỏng).
 */
export async function buildProject({ dataRoot, duAn, log = () => {}, keep = 3, validate, validateTimeoutMs = VALIDATE_TIMEOUT_MS, lockMaxAgeMs = LOCK_MAX_AGE_MS, hooks = {} } = {}) {
  if (typeof duAn !== 'string' || !ID_RE.test(duAn)) return { loi: `id dự án không hợp lệ: ${duAn}` };
  const tilesDir = path.join(dataRoot, 'tiles', duAn);
  const lock = await acquireLock(tilesDir, { maxAgeMs: lockMaxAgeMs });
  if (!lock) return { loi: DANG_DUNG };
  try {
    await hooks.onLocked?.();
    return await buildLocked({ dataRoot, duAn, tilesDir, log, keep, validate: validate ?? (dir => defaultValidate(dir, { timeoutMs: validateTimeoutMs })), hooks });
  } finally {
    await lock.release();
  }
}

async function buildLocked({ dataRoot, duAn, tilesDir, log, keep, validate, hooks }) {
  const t0 = Date.now();
  const logFile = path.join(tilesDir, 'nhat-ky-dung.jsonl');
  const appendLog = async entry => {
    await fs.mkdir(tilesDir, { recursive: true });
    await fs.appendFile(logFile, JSON.stringify({ thoiGian: new Date().toISOString(), ...entry }) + '\n');
  };

  let rev = null, tmp = null, renamed = false;
  try {
    for (const n of await cleanTmp(tilesDir)) log(`dọn ${n} còn sót`);
    const pointer = await readJsonOr(path.join(tilesDir, 'hien-hanh.json'), null);
    rev = Math.max(Number.isInteger(pointer?.rev) ? pointer.rev : 0, ...(await listRevs(tilesDir)), 0) + 1;
    // mtime TRƯỚC khi đọc: tệp đổi trong lúc dựng thì lần poll sau thấy khác và dựng lại
    const dauVao = await inputMtimes(dataRoot, duAn);
    const store = createStore(dataRoot);
    const canh = await store.readCanh(duAn);

    tmp = path.join(tilesDir, `.tmp-${rev}`);
    await fs.mkdir(tmp, { recursive: true });
    const { layers, network, areaRing, proj, stats } = await buildEngineLayers(canh, { outDir: tmp });
    let boQua = 0;
    const readModel = async file => {
      try { return await store.readBytes(`mo-hinh/${file}`); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    };
    const ct = await buildCongTrinhLayer(canh, {
      proj, readModel, outDir: tmp,
      log: m => { if (String(m).startsWith(SKIP_PREFIX)) boQua++; log(m); },
    });
    if (ct) layers['cong-trinh'] = ct;
    if (!Object.keys(layers).length) throw new Error('không lớp nào có đối tượng');

    // transform ENU→ECEF ở gốc từng lớp
    const h = ellipsoidHeight(canh.duAn);
    const transform = enuToEcef(canh.duAn.goc.lon, canh.duAn.goc.lat, h);
    const roots = {};
    for (const lop of Object.keys(layers)) {
      const f = path.join(tmp, lop, 'tileset.json');
      const ts = JSON.parse(await fs.readFile(f, 'utf8'));
      ts.root.transform = [...transform];
      await fs.writeFile(f, JSON.stringify(ts, null, 2));
      roots[lop] = { lop, root: ts.root, geometricError: ts.geometricError };
    }
    const inTatCa = TAT_CA_LAYERS.filter(l => roots[l]);
    if (inTatCa.length) {
      await fs.mkdir(path.join(tmp, 'tat-ca'));
      await fs.writeFile(path.join(tmp, 'tat-ca', 'tileset.json'), JSON.stringify(tatCaTileset(inTatCa.map(l => roots[l])), null, 2));
    }
    await fs.writeFile(path.join(tmp, 'mang-duong.json'), JSON.stringify(network ?? []));

    // cảnh báo: instancing (viewer không hỗ trợ thì cây/đèn/xe đỗ biến mất) + cảnh báo của validator
    const canhBao = [];
    let instancing = false;
    for (const lop of Object.keys(layers)) {
      for (const f of (await fs.readdir(path.join(tmp, lop))).filter(n => n.endsWith('.glb')).sort()) {
        if (await glbUsesInstancing(path.join(tmp, lop, f))) { instancing = true; break; }
      }
      if (instancing) break;
    }
    if (instancing) canhBao.push('EXT_mesh_gpu_instancing');

    const kq = await validate(tmp);
    const errors = kq?.errors ?? [];
    if (errors.length) {
      const e = new Error(`kiểm tile: ${errors.length} lỗi — ${errors[0]}`);
      e.loiKiem = errors.slice(0, MAX_CANH_BAO);
      throw e;
    }
    const warnings = kq?.warnings ?? [];
    for (const w of warnings.slice(0, MAX_CANH_BAO)) canhBao.push(`kiểm: ${w}`);
    if (warnings.length > MAX_CANH_BAO) canhBao.push(`kiểm: tổng ${warnings.length} cảnh báo, chỉ giữ ${MAX_CANH_BAO}`);

    // vùng: hộp bao areaRing (độ) + độ cao ellipsoid thấp/cao nhất của hình (m)
    let tay = Infinity, nam = Infinity, dong = -Infinity, bac = -Infinity;
    for (const [x, y] of areaRing) {
      const [lon, lat] = proj.toLL(x, y);
      tay = Math.min(tay, lon); dong = Math.max(dong, lon); nam = Math.min(nam, lat); bac = Math.max(bac, lat);
    }
    const ys = Object.values(layers).flatMap(l => [l.box.min[1], l.box.max[1]]);
    const ngayDung = new Date().toISOString();
    const meta = {
      rev, ngayDung,
      goc: { lon: canh.duAn.goc.lon, lat: canh.duAn.goc.lat },
      caoDo: canh.duAn.caoDo ?? { ...CAO_DO_MAC_DINH },
      vung: { tay, nam, dong, bac, thap: h + Math.min(...ys), cao: h + Math.max(...ys) },
      layers: Object.fromEntries(Object.entries(layers).map(([lop, l]) => [lop, {
        bytes: l.bytes, files: l.files, tiles: l.tiles, box: l.box,
        boundingVolume: { box: transformBox(roots[lop].root.boundingVolume.box, transform) },
        geometricError: roots[lop].geometricError,
      }])),
      tatCa: inTatCa,
      dauVao,
      canhBao,
      stats,
      boQua,
      thoiGianMs: 0,
    };
    meta.thoiGianMs = Date.now() - t0;
    await fs.writeFile(path.join(tmp, 'meta.json'), JSON.stringify(meta, null, 2));

    // công bố: thư mục đầy đủ trước, con trỏ sau, dọn bản cũ sau cùng
    const dir = path.join(tilesDir, `v${rev}`);
    await renameWithRetry(tmp, dir);
    renamed = true;
    await hooks.afterRename?.();
    await writeJsonAtomic(path.join(tilesDir, 'hien-hanh.json'), { rev, ngayDung });
    // đã công bố: từ đây lỗi chỉ được ghi lại, không làm lần dựng thất bại
    try {
      const revs = await listRevs(tilesDir);
      for (const old of revs.slice(0, Math.max(0, revs.length - Math.max(1, keep)))) {
        if (old === rev) continue;
        try { await fs.rm(path.join(tilesDir, `v${old}`), { recursive: true, force: true, maxRetries: 5 }); } catch (e) { log(`không xoá được v${old}: ${e.message}`); }
      }
      await appendLog({
        rev, ok: true, thoiGianMs: Date.now() - t0,
        layers: Object.fromEntries(Object.entries(layers).map(([lop, l]) => [lop, { bytes: l.bytes, files: l.files, tiles: l.tiles }])),
        stats, boQua,
      });
    } catch (e) {
      log(`đã công bố v${rev} nhưng dọn/ghi nhật ký hỏng: ${e.message}`);
    }
    return { rev, dir };
  } catch (e) {
    if (tmp && !renamed) await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    // rename xong mà con trỏ chưa đổi: v<rev> chưa từng công bố → xoá (tiến trình bị kill ở đây thì thư mục mồ côi còn lại;
    // lần sau chọn rev lớn hơn mọi v<N> nên không đụng, và nó bị xoá như bản cũ khi ngoài `keep`)
    if (renamed) await fs.rm(path.join(tilesDir, `v${rev}`), { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    const loi = e?.message ?? String(e);
    await appendLog({ rev, loi, ...(e?.loiKiem ? { loiKiem: e.loiKiem } : {}) });
    return { loi };
  }
}
