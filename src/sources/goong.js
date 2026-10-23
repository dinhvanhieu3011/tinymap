// Goong (REST API key): gợi ý địa chỉ Việt Nam, lấy toạ độ, và tên phường/quận.
// Khoá miễn phí: 1.000 yêu cầu/ngày, 5 yêu cầu/giây. Nên giới hạn khoá theo tên miền trong trang quản lý của Goong.
const BASE = 'https://rsapi.goong.io';

/* global __GOONG_KEY__ */
const BUILD_KEY = typeof __GOONG_KEY__ === 'string' ? __GOONG_KEY__ : '';

export function goongKey() {
  try { const k = localStorage.getItem('tinymap.goongKey'); if (k != null) return k.trim(); } catch { /* bỏ qua */ }
  return BUILD_KEY;
}
export function setGoongKey(k) {
  try { localStorage.setItem('tinymap.goongKey', (k || '').trim()); } catch { /* bỏ qua */ }
}

async function get(path, params, signal) {
  const key = goongKey();
  if (!key) throw new Error('chưa có khoá Goong');
  const qs = new URLSearchParams({ ...params, api_key: key });
  const res = await fetch(`${BASE}${path}?${qs}`, { signal });
  if (res.status === 429) throw new Error('Goong: hết lượt miễn phí hôm nay hoặc gọi quá nhanh');
  if (res.status === 401 || res.status === 403) throw new Error('Goong: khoá không hợp lệ hoặc bị giới hạn tên miền');
  if (!res.ok) throw new Error(`Goong trả lỗi ${res.status}`);
  const j = await res.json();
  if (j.status && j.status !== 'OK' && j.status !== 'ZERO_RESULTS') throw new Error('Goong: ' + (j.error_message || j.status));
  return j;
}

/** Gợi ý theo chuỗi gõ vào, ưu tiên quanh tâm bản đồ. */
export async function goongAutocomplete(input, near, signal) {
  const params = { input, limit: '6', more_compound: 'true' };
  if (near) params.location = `${near.lat.toFixed(5)},${near.lon.toFixed(5)}`;
  const j = await get('/Place/AutoComplete', params, signal);
  return (j.predictions || []).map(p => ({
    source: 'goong',
    name: p.structured_formatting?.main_text || p.description,
    detail: p.structured_formatting?.secondary_text || p.description,
    description: p.description,
    placeId: p.place_id,
  }));
}

/** Toạ độ của một gợi ý: Place Detail, lỗi thì geocode lại theo mô tả. */
export async function goongResolve(item, signal) {
  try {
    const j = await get('/Place/Detail', { place_id: item.placeId }, signal);
    const loc = j.result?.geometry?.location;
    if (loc && isFinite(loc.lat) && isFinite(loc.lng)) return { lat: +loc.lat, lon: +loc.lng };
  } catch (e) { if (signal?.aborted) throw e; }
  const j = await get('/geocode', { address: item.description }, signal);
  const loc = j.results?.[0]?.geometry?.location;
  if (!loc) throw new Error('Goong không tìm được toạ độ');
  return { lat: +loc.lat, lon: +loc.lng };
}

/** Tên khu kiểu "Khương Thượng, Đống Đa" từ toạ độ (chỉ có ở Việt Nam). */
export async function goongReverse(lat, lon, signal) {
  const j = await get('/Geocode', { latlng: `${lat},${lon}` }, signal);
  const c = (j.results || []).map(r => r.compound).find(x => x && (x.commune || x.district));
  if (!c) return null;
  const label = [c.commune, c.district].filter(Boolean).join(', ') || c.province;
  return { label, province: c.province || '', iso2: 'VN', iso3: 'VNM' };
}
