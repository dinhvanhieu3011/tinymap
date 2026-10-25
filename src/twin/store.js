// Bộ dữ liệu theo quy hoạch: mỗi quy hoạch một bản ghi (IndexedDB 'tinymap-plans'), kèm chỉnh sửa theo mã lô.

/** Tên file -> mã quy hoạch: 'Phú Hà (3).zip' / 'PhuHa_v2.zip' -> 'phuha'. */
export function planId(fileName) {
  return String(fileName).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()
    .replace(/\.[a-z0-9]+$/, '').replace(/_v\d+|-v\d+|\s*\(\d+\)/g, '').replace(/[^a-z0-9]/g, '');
}

const keyOf = (f, keyField) => String(f.properties?.[keyField] ?? '').trim();

/** Nhập lại: thay toàn bộ lô, giữ chỉnh sửa của lô còn tồn tại (khớp theo mã lô). */
export function mergeReimport(oldRec, features, keyField) {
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
    id: oldRec?.id, name: oldRec?.name, catalog: null, ...oldRec,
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

export async function importPlan(file) {
  const rec = JSON.parse(await file.text());
  if (!rec || !rec.id || !Array.isArray(rec.features)) throw new Error('File không phải bản quy hoạch đã xuất');
  return { overrides: {}, catalog: null, ...rec };
}
