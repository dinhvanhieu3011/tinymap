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

export async function cacheGet(key, ttl = TTL) {
  try {
    const db = await open();
    return await new Promise(res => {
      const r = db.transaction(STORE).objectStore(STORE).get(key);
      r.onsuccess = () => { const v = r.result; res(v && Date.now() - v.t < ttl ? v.data : null); };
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

// Open Buildings là dữ liệu tĩnh: lưu riêng theo ô lưới 0,02° (~2 km), không hết hạn, dùng chung cho mọi khu vẽ trong cùng ô.
const OB_STEP = 0.02;
export function obBox(s, w, n, e) {
  const lo = v => Math.floor(v / OB_STEP) * OB_STEP, hi = v => Math.ceil(v / OB_STEP) * OB_STEP;
  return [lo(s), lo(w), hi(n), hi(e)].map(v => +v.toFixed(5));
}
export const obKey = (iso3, box) => 'ob1:' + iso3 + ':' + box.join(',');
