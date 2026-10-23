// Bộ nhớ đệm IndexedDB cho kết quả đã tải (dựng lại cùng khu thì không phải hỏi lại máy chủ miễn phí).
const DB = 'tinymap', STORE = 'areas', VERSION = 1;
const TTL = 3 * 864e5;

function open() {
  return new Promise((res, rej) => {
    let req;
    try { req = indexedDB.open(DB, VERSION); } catch (e) { rej(e); return; }
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

export async function cacheGet(key) {
  try {
    const db = await open();
    return await new Promise(res => {
      const r = db.transaction(STORE).objectStore(STORE).get(key);
      r.onsuccess = () => { const v = r.result; res(v && Date.now() - v.t < TTL ? v.data : null); };
      r.onerror = () => res(null);
    });
  } catch { return null; }
}

export async function cachePut(key, data) {
  try {
    const db = await open();
    db.transaction(STORE, 'readwrite').objectStore(STORE).put({ t: Date.now(), data }, key);
  } catch { /* bỏ qua */ }
}

export function areaKey(ring) {
  return 'v1:' + ring.map(p => p[0].toFixed(5) + ',' + p[1].toFixed(5)).join(';');
}
