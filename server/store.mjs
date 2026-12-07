// Store đọc/ghi dữ liệu sa bàn trên đĩa (spec mục 5.4). Chỉ dùng built-in của Node.
import fs from 'node:fs/promises';
import path from 'node:path';

/** Mẫu id dự án (dùng chung với công cụ nhập). */
export const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export class StoreError extends Error {
  constructor(code, message, extra = {}) {
    super(message || code);
    this.name = 'StoreError';
    this.code = code;
    Object.assign(this, extra);
  }
}

let tmpSeq = 0;

const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const defaultSleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * rename có thử lại: Windows ném EPERM/EBUSY/EACCES khi đè lên tệp đang có handle đọc.
 * Lùi 2 ms, gấp đôi, trần 50 ms, tối đa `maxTries` lần gọi (~1,5 s). Mã lỗi khác ném ngay; hết lần thì ném lỗi CUỐI.
 */
export async function renameWithRetry(from, to, { fsImpl = fs, sleep = defaultSleep, maxTries = 40 } = {}) {
  let delay = 2;
  for (let i = 1; ; i++) {
    try {
      return await fsImpl.rename(from, to);
    } catch (e) {
      if (!RETRY_CODES.has(e?.code) || i >= maxTries) throw e;
      await sleep(delay);
      delay = Math.min(delay * 2, 50);
    }
  }
}

const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);
const corrupt = (file, why) => new StoreError('CORRUPT', `${file} sai cấu trúc: ${why}`, { file });

/** du-an.json: object, goc.lon/goc.lat là số hữu hạn (trang chiếu mọi thứ quanh goc). */
function checkDuAn(d) {
  if (!isObj(d)) throw corrupt('du-an.json', 'không phải object');
  if (!isObj(d.goc) || !Number.isFinite(d.goc.lon) || !Number.isFinite(d.goc.lat)) throw corrupt('du-an.json', 'goc.lon/goc.lat phải là số');
  for (const k of ['mauLoaiDat']) if (d[k] != null && !isObj(d[k])) throw corrupt('du-an.json', `${k} phải là object`);
  if (d.loXayDung != null && !Array.isArray(d.loXayDung)) throw corrupt('du-an.json', 'loXayDung phải là mảng');
  const c = d.caoDo;
  if (c != null && (!isObj(c) || !Number.isFinite(c.geoidN) || !Number.isFinite(c.sanNen) || typeof c.nguon !== 'string')) {
    throw corrupt('du-an.json', 'caoDo phải là { geoidN: số, sanNen: số, nguon: chuỗi }');
  }
}

/**
 * nen.json: object; mỗi lớp (ranh, duong, longDuong, nuoc) nếu có phải là mảng hoặc GeoJSON có `type`
 * (FeatureCollection / Feature / hình học trần) — đúng những gì src/saban/scene.js nhận.
 */
function checkNen(n) {
  if (!isObj(n)) throw corrupt('nen.json', 'không phải object');
  for (const k of ['ranh', 'duong', 'longDuong', 'nuoc', 'osmDuong']) {
    const v = n[k];
    if (v == null || Array.isArray(v)) continue;
    if (!isObj(v) || typeof v.type !== 'string') throw corrupt('nen.json', `${k} phải là mảng hoặc GeoJSON`);
    if (v.type === 'FeatureCollection' && !Array.isArray(v.features)) throw corrupt('nen.json', `${k}.features phải là mảng`);
  }
}

/**
 * `onWrite(relPath)`: gọi sau mỗi lần ghi JSON thành công (writeJson, updateDoc) với đường dẫn tương đối root dạng '/'
 * (vd. 'du-an/mau/cong-trinh.json') — máy chủ dùng để lên lịch dựng tile. Không gọi cho writeBytes / appendLog, không gọi khi ghi hỏng
 * hay mutate ném. onWrite ném lỗi (kể cả promise bị từ chối) → nuốt, lần ghi vẫn thành công như cũ.
 */
export function createStore(root, { renameSleep, onWrite } = {}) {
  const base = path.resolve(root);
  const queues = new Map(); // đường dẫn tuyệt đối → promise cuối hàng đợi
  const notify = abs => {
    if (typeof onWrite !== 'function') return;
    try {
      const r = onWrite(path.relative(base, abs).split(path.sep).join('/'));
      if (typeof r?.catch === 'function') r.catch(() => {});
    } catch { /* lịch dựng hỏng không được làm hỏng lần ghi */ }
  };

  function checkId(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new StoreError('BAD_ID', `id không hợp lệ: ${id}`);
  }

  async function readJsonFile(abs, name, { optional = false } = {}) {
    let text;
    try {
      text = await fs.readFile(abs, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') {
        if (optional) return undefined;
        throw new StoreError('CORRUPT', `thiếu ${name}`, { file: name });
      }
      throw e;
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new StoreError('CORRUPT', `JSON hỏng: ${name}`, { file: name });
    }
  }

  async function projectDir(id) {
    checkId(id);
    const dir = path.join(base, 'du-an', id);
    let st;
    try {
      st = await fs.stat(dir);
    } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') throw new StoreError('NOT_FOUND', `không có dự án ${id}`);
      throw e;
    }
    if (!st.isDirectory()) throw new StoreError('NOT_FOUND', `không có dự án ${id}`);
    return dir;
  }

  async function listProjects() {
    let names;
    try {
      names = await fs.readdir(path.join(base, 'du-an'), { withFileTypes: true });
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
    const out = [];
    for (const d of names) {
      if (!d.isDirectory() || !ID_RE.test(d.name)) continue;
      try {
        const j = await readJsonFile(path.join(base, 'du-an', d.name, 'du-an.json'), 'du-an.json');
        if (j && typeof j === 'object') out.push({ id: d.name, ten: j.ten ?? d.name });
      } catch (e) {
        if (!(e instanceof StoreError)) throw e; // thư mục hỏng: bỏ qua
      }
    }
    return out.sort((a, b) => a.id.localeCompare(b.id));
  }

  async function readCanh(id) {
    const dir = await projectDir(id);
    const [duAn, nen, lo, ct, tv, ks] = await Promise.all([
      readJsonFile(path.join(dir, 'du-an.json'), 'du-an.json'),
      readJsonFile(path.join(dir, 'nen.json'), 'nen.json'),
      readJsonFile(path.join(dir, 'lo.json'), 'lo.json'),
      readJsonFile(path.join(dir, 'cong-trinh.json'), 'cong-trinh.json', { optional: true }),
      readJsonFile(path.join(base, 'mo-hinh', 'thu-vien.json'), 'thu-vien.json', { optional: true }),
      readJsonFile(path.join(dir, 'khao-sat.json'), 'khao-sat.json', { optional: true }),
    ]);
    if (!lo || !Array.isArray(lo.lo)) throw new StoreError('CORRUPT', 'lo.json sai cấu trúc', { file: 'lo.json' });
    checkDuAn(duAn);
    checkNen(nen);
    if (ks !== undefined && !(isObj(ks) && Array.isArray(ks.features))) throw corrupt('khao-sat.json', 'features phải là mảng');
    const revOf = d => (Number.isFinite(d?.rev) ? d.rev : 0);
    return { duAn, nen, lo: lo.lo, congTrinh: ct?.ct ?? [], thuVien: tv?.mh ?? [], revCongTrinh: revOf(ct), revThuVien: revOf(tv), khaoSat: ks?.features ?? null };
  }

  /** Tập id lô của dự án (từ lo.json). Dự án không có → NOT_FOUND, id sai → BAD_ID. */
  async function readLotIds(id) {
    const dir = await projectDir(id);
    const lo = await readJsonFile(path.join(dir, 'lo.json'), 'lo.json');
    if (!lo || !Array.isArray(lo.lo)) throw new StoreError('CORRUPT', 'lo.json sai cấu trúc', { file: 'lo.json' });
    return new Set(lo.lo.map(l => l?.id).filter(x => typeof x === 'string'));
  }

  async function readLoGoc(id) {
    const dir = await projectDir(id);
    const v = await readJsonFile(path.join(dir, 'lo-goc.json'), 'lo-goc.json');
    if (!Array.isArray(v)) throw new StoreError('CORRUPT', 'lo-goc.json sai cấu trúc', { file: 'lo-goc.json' });
    return v;
  }

  /** relPath → đường dẫn tuyệt đối, bảo đảm nằm trong root (ném BAD_PATH). */
  function resolveInside(relPath) {
    const abs = path.resolve(base, String(relPath));
    if (abs === base || !abs.startsWith(base + path.sep)) {
      throw new StoreError('BAD_PATH', `đường dẫn ngoài root: ${relPath}`);
    }
    return abs;
  }

  /** Xếp `run` vào hàng đợi của tệp `abs` (mọi thao tác ghi cùng tệp dùng chung một hàng). */
  function enqueue(abs, run) {
    const prev = queues.get(abs) ?? Promise.resolve();
    const next = prev.then(run, run);
    const tail = next.catch(() => {});
    queues.set(abs, tail);
    tail.then(() => { if (queues.get(abs) === tail) queues.delete(abs); });
    return next;
  }

  /** Ghi nguyên tử: tmp cùng thư mục rồi rename (thử lại khi Windows báo tệp đang bận); lỗi thì dọn tmp. */
  async function atomicWrite(abs, data) {
    await fs.mkdir(path.dirname(abs), { recursive: true });
    const tmp = `${abs}.tmp-${process.pid}-${++tmpSeq}`;
    try {
      await fs.writeFile(tmp, data);
      await renameWithRetry(tmp, abs, { sleep: renameSleep });
    } catch (e) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
  }

  function writeJson(relPath, value) {
    let abs;
    try { abs = resolveInside(relPath); } catch (e) { return Promise.reject(e); }
    return enqueue(abs, async () => { await atomicWrite(abs, JSON.stringify(value, null, 2)); notify(abs); });
  }

  function writeBytes(relPath, buf) {
    let abs;
    try { abs = resolveInside(relPath); } catch (e) { return Promise.reject(e); }
    return enqueue(abs, () => atomicWrite(abs, buf));
  }

  async function readBytes(relPath) {
    return fs.readFile(resolveInside(relPath));
  }

  async function statPath(relPath) {
    try {
      return await fs.stat(resolveInside(relPath));
    } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
      throw e;
    }
  }

  /** Đọc JSON trong root; thiếu → undefined, hỏng → CORRUPT. */
  async function readJsonSafe(relPath) {
    return readJsonFile(resolveInside(relPath), String(relPath), { optional: true });
  }

  /**
   * Đọc–sửa–ghi một tài liệu JSON có `rev`, tuần tự theo tệp. Thiếu tệp → bắt đầu từ bản sao `defaults` (rev 0).
   * `rev` truyền vào và ≠ doc.rev → CONFLICT (kèm revHienTai). `mutate` ném → tệp giữ nguyên.
   */
  function updateDoc(relPath, mutate, { rev, defaults } = {}) {
    let abs;
    try { abs = resolveInside(relPath); } catch (e) { return Promise.reject(e); }
    return enqueue(abs, async () => {
      let doc = await readJsonFile(abs, String(relPath), { optional: true });
      if (doc === undefined) doc = structuredClone(defaults ?? {});
      if (!isObj(doc)) throw corrupt(String(relPath), 'không phải object');
      const cur = Number.isFinite(doc.rev) ? doc.rev : 0;
      if (rev !== undefined && rev !== cur) {
        throw new StoreError('CONFLICT', `rev cũ: ${rev}, hiện tại: ${cur}`, { revHienTai: cur });
      }
      const out = (await mutate(doc)) ?? doc;
      if (!isObj(out)) throw new StoreError('BAD_DOC', 'mutate phải trả object');
      out.rev = cur + 1;
      await atomicWrite(abs, JSON.stringify(out, null, 2));
      notify(abs);
      return { doc: out, rev: out.rev };
    });
  }

  /** Thêm đúng một dòng JSON `{ t, ...entry }` vào du-an/<id>/nhat-ky.jsonl, tuần tự theo tệp. */
  async function appendLog(id, entry) {
    const dir = await projectDir(id);
    const abs = path.join(dir, 'nhat-ky.jsonl');
    const line = JSON.stringify({ t: new Date().toISOString(), ...entry }) + '\n';
    return enqueue(abs, () => fs.appendFile(abs, line));
  }

  /**
   * Quét MỌI dự án (mọi du-an/<id>/cong-trinh.json) tìm chỗ đặt dùng mô hình `moHinhId` → [{ duAn, soCho, ctIds }] (chỉ dự án có chỗ đặt).
   * Dự án chưa có cong-trinh.json bị bỏ qua; tệp hỏng/sai cấu trúc → CORRUPT (file = đường dẫn tương đối) — không đoán.
   */
  async function listPlacementsUsing(moHinhId) {
    let dirs;
    try {
      dirs = await fs.readdir(path.join(base, 'du-an'), { withFileTypes: true });
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
    const out = [];
    for (const d of dirs.filter(x => x.isDirectory() && ID_RE.test(x.name)).sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = `du-an/${d.name}/cong-trinh.json`;
      const doc = await readJsonFile(resolveInside(rel), rel, { optional: true });
      if (doc === undefined) continue;
      if (!isObj(doc) || (doc.ct != null && !Array.isArray(doc.ct))) throw corrupt(rel, 'ct phải là mảng');
      const ctIds = (doc.ct ?? []).filter(c => c?.moHinh === moHinhId).map(c => c.id);
      if (ctIds.length) out.push({ duAn: d.name, soCho: ctIds.length, ctIds });
    }
    return out;
  }

  return { listProjects, readCanh, readLotIds, readLoGoc, readJsonSafe, writeJson, updateDoc, appendLog, writeBytes, readBytes, statPath, listPlacementsUsing };
}
