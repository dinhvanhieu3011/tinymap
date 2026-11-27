import { HOUSE_TEMPLATES, TREE_TEMPLATES } from './catalog.js';
import { STATUSES } from './sim.js';
import { fromGeoJSON } from '../landuse.js';
// Bộ dữ liệu theo quy hoạch: mỗi quy hoạch một bản ghi (IndexedDB 'tinymap-plans'), kèm chỉnh sửa theo mã lô.

/** Tên file -> mã quy hoạch: 'Phú Hà (3).zip' / 'PhuHa_v2.zip' -> 'phuha'. */
export function planId(fileName) {
  return String(fileName).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()
    .replace(/\.[a-z0-9]+$/, '').replace(/_v\d+|-v\d+|\s*\(\d+\)/g, '').replace(/[^a-z0-9]/g, '');
}

const keyOf = (f, keyField) => String(f.properties?.[keyField] ?? '').trim();

/** Nhập lại: thay toàn bộ lô, giữ chỉnh sửa của lô còn tồn tại (khớp theo mã lô). */
export function mergeReimport(oldRec, features, keyField, id, name = id) {
  const keys = new Set(features.map(f => keyOf(f, keyField)).filter(Boolean));
  if (!keys.size) throw new Error('Thiếu cột mã lô: ' + keyField);
  const overrides = {};
  let kept = 0, dropped = 0;
  for (const [k, v] of Object.entries(oldRec?.overrides || {})) {
    if (keys.has(k)) { overrides[k] = v; kept++; } else dropped++;
  }
  const sample = features[0].properties || {};
  const field = oldRec?.field in sample ? oldRec.field : keyField;
  const rec = {
    id, name, catalog: null, ...oldRec,
    keyField, features, field, overrides, savedAt: Date.now(),
  };
  return { rec, kept, dropped, replaced: features.length };
}

function memoryStore() {
  const m = new Map();
  return {
    persistent: false,
    get: async id => m.get(id),
    put: async rec => { m.set(rec.id, rec); },
    list: async () => [...m.values()],
    del: async id => { m.delete(id); },
  };
}

/** Mở kho; IndexedDB không dùng được thì rơi về bộ nhớ (persistent: false). */
export async function openStore() {
  let db;
  try {
    db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('tinymap-plans', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('plans', { keyPath: 'id' });
      open.onerror = () => reject(open.error);
      open.onsuccess = () => resolve(open.result);
    });
  } catch { return memoryStore(); }
  const run = (mode, fn) => new Promise((resolve, reject) => {
    const tx = db.transaction('plans', mode), req = fn(tx.objectStore('plans'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
  return {
    persistent: true,
    get: id => run('readonly', s => s.get(id)),
    put: rec => run('readwrite', s => s.put(rec)),
    list: () => run('readonly', s => s.getAll()),
    del: id => run('readwrite', s => s.delete(id)),
  };
}

export const exportPlan = rec => new Blob([JSON.stringify(rec)], { type: 'application/json' });

export const MAX_IMPORT = 20 * 1024 * 1024;
const BAD_KEY = new Set(['__proto__', 'constructor', 'prototype']);
const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);
const entries = v => (isObj(v) ? Object.entries(v).filter(([k]) => !BAD_KEY.has(k)) : []);
const str = (v, n = 60) => (v == null ? undefined : String(v).slice(0, n));
const known = (T, id) => (typeof id === 'string' && Object.hasOwn(T, id) ? id : undefined);
const num = v => (Number.isFinite(v) ? v : undefined);
const IMG = /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/;
const drop = o => { for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k]; return o; };

/** Chỉnh tay từ nguồn lạ (file nhập): chỉ giữ trường biết, mẫu có thật, số tầng 1–12, chữ ≤ 60 ký tự. */
export function sanitizeOverrides(v) {
  const out = {};
  for (const [key, o] of entries(v)) {
    if (!isObj(o)) continue;
    const lv = Number.isFinite(o.levels) ? Math.max(1, Math.min(12, Math.round(o.levels))) : undefined;
    const objs = {};
    for (const [id, x] of entries(o.objects)) { const house = known(HOUSE_TEMPLATES, x?.house); if (house) objs[id] = { house }; }
    const r = drop({
      status: STATUSES.includes(o.status) ? o.status : undefined,
      company: str(o.company), industry: str(o.industry), country: str(o.country), leaseEnd: str(o.leaseEnd, 10),
      capitalMUSD: num(o.capitalMUSD), rentUSD: num(o.rentUSD), buildPct: num(o.buildPct),
      house: known(HOUSE_TEMPLATES, o.house), tree: known(TREE_TEMPLATES, o.tree), levels: lv,
      objects: Object.keys(objs).length ? objs : undefined,
    });
    if (Object.keys(r).length) out[key] = r;
  }
  return out;
}
/** Bảng cấu hình mẫu từ nguồn lạ: null nếu hỏng; ảnh chỉ nhận data URL JPEG/PNG. */
export function sanitizeCatalog(v) {
  if (!isObj(v)) return null;
  const byCat = {}, images = {};
  for (const [cat, x] of entries(v.byCat)) { const r = drop({ house: known(HOUSE_TEMPLATES, x?.house), tree: known(TREE_TEMPLATES, x?.tree) }); if (Object.keys(r).length) byCat[cat] = r; }
  for (const [k, src] of entries(v.images)) if (typeof src === 'string' && src.length < 2e6 && IMG.test(src)) images[k] = src;
  return { byCat, images };
}

/** Đọc bản đã xuất; kiểm đủ (cỡ file, lô dựng được, chỉnh tay/cấu hình hợp lệ) trước khi trả về — chưa lưu gì. */
export async function importPlan(file) {
  if (file.size > MAX_IMPORT) throw new Error('File quá lớn (> 20 MB)');
  let rec;
  try { rec = JSON.parse(await file.text()); } catch { throw new Error('File không phải JSON'); }
  if (!isObj(rec) || typeof rec.id !== 'string' || !rec.id || !Array.isArray(rec.features)) throw new Error('File không phải bản quy hoạch đã xuất');
  if (rec.overrides != null && !isObj(rec.overrides)) throw new Error('Chỉnh tay (overrides) sai dạng');
  if (rec.catalog != null && !isObj(rec.catalog)) throw new Error('Cấu hình mẫu (catalog) sai dạng');
  fromGeoJSON(String(rec.name ?? rec.id), rec.features); // ném lỗi nếu không có đa giác / sai toạ độ
  return {
    id: rec.id, name: String(rec.name ?? rec.id).slice(0, 200), keyField: typeof rec.keyField === 'string' ? rec.keyField : 'kyhieu',
    features: rec.features, field: typeof rec.field === 'string' ? rec.field : 'kyhieu',
    overrides: sanitizeOverrides(rec.overrides), catalog: sanitizeCatalog(rec.catalog), savedAt: Number.isFinite(rec.savedAt) ? rec.savedAt : Date.now(),
  };
}
