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

const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);
const corrupt = (file, why) => new StoreError('CORRUPT', `${file} sai cấu trúc: ${why}`, { file });

/** du-an.json: object, goc.lon/goc.lat là số hữu hạn (trang chiếu mọi thứ quanh goc). */
function checkDuAn(d) {
  if (!isObj(d)) throw corrupt('du-an.json', 'không phải object');
  if (!isObj(d.goc) || !Number.isFinite(d.goc.lon) || !Number.isFinite(d.goc.lat)) throw corrupt('du-an.json', 'goc.lon/goc.lat phải là số');
  for (const k of ['mauLoaiDat']) if (d[k] != null && !isObj(d[k])) throw corrupt('du-an.json', `${k} phải là object`);
  if (d.loXayDung != null && !Array.isArray(d.loXayDung)) throw corrupt('du-an.json', 'loXayDung phải là mảng');
}

/**
 * nen.json: object; mỗi lớp (ranh, duong, longDuong, nuoc) nếu có phải là mảng hoặc GeoJSON có `type`
 * (FeatureCollection / Feature / hình học trần) — đúng những gì src/saban/scene.js nhận.
 */
function checkNen(n) {
  if (!isObj(n)) throw corrupt('nen.json', 'không phải object');
  for (const k of ['ranh', 'duong', 'longDuong', 'nuoc']) {
    const v = n[k];
    if (v == null || Array.isArray(v)) continue;
    if (!isObj(v) || typeof v.type !== 'string') throw corrupt('nen.json', `${k} phải là mảng hoặc GeoJSON`);
    if (v.type === 'FeatureCollection' && !Array.isArray(v.features)) throw corrupt('nen.json', `${k}.features phải là mảng`);
  }
}

export function createStore(root) {
  const base = path.resolve(root);
  const queues = new Map(); // đường dẫn tuyệt đối → promise cuối hàng đợi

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
    const [duAn, nen, lo, ct, tv] = await Promise.all([
      readJsonFile(path.join(dir, 'du-an.json'), 'du-an.json'),
      readJsonFile(path.join(dir, 'nen.json'), 'nen.json'),
      readJsonFile(path.join(dir, 'lo.json'), 'lo.json'),
      readJsonFile(path.join(dir, 'cong-trinh.json'), 'cong-trinh.json', { optional: true }),
      readJsonFile(path.join(base, 'mo-hinh', 'thu-vien.json'), 'thu-vien.json', { optional: true }),
    ]);
    if (!lo || !Array.isArray(lo.lo)) throw new StoreError('CORRUPT', 'lo.json sai cấu trúc', { file: 'lo.json' });
    checkDuAn(duAn);
    checkNen(nen);
    return { duAn, nen, lo: lo.lo, congTrinh: ct?.ct ?? [], thuVien: tv?.mh ?? [] };
  }

  async function readLoGoc(id) {
    const dir = await projectDir(id);
    const v = await readJsonFile(path.join(dir, 'lo-goc.json'), 'lo-goc.json');
    if (!Array.isArray(v)) throw new StoreError('CORRUPT', 'lo-goc.json sai cấu trúc', { file: 'lo-goc.json' });
    return v;
  }

  function writeJson(relPath, value) {
    const abs = path.resolve(base, relPath);
    if (abs !== base && !abs.startsWith(base + path.sep)) {
      return Promise.reject(new StoreError('BAD_PATH', `đường dẫn ngoài root: ${relPath}`));
    }
    const run = async () => {
      await fs.mkdir(path.dirname(abs), { recursive: true });
      const tmp = `${abs}.tmp-${process.pid}-${++tmpSeq}`;
      try {
        await fs.writeFile(tmp, JSON.stringify(value, null, 2));
        await fs.rename(tmp, abs);
      } catch (e) {
        await fs.rm(tmp, { force: true });
        throw e;
      }
    };
    const prev = queues.get(abs) ?? Promise.resolve();
    const next = prev.then(run, run);
    const tail = next.catch(() => {});
    queues.set(abs, tail);
    tail.then(() => { if (queues.get(abs) === tail) queues.delete(abs); });
    return next;
  }

  return { listProjects, readCanh, readLoGoc, writeJson };
}
