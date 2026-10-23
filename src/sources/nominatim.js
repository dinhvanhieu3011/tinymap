// Nominatim: tìm địa điểm + lấy tên khu và mã nước.
import { iso2to3 } from '../countries.js';

const BASE = 'https://nominatim.openstreetmap.org';

export async function searchPlaces(q, signal) {
  const url = `${BASE}/search?format=jsonv2&limit=6&addressdetails=1&accept-language=vi&q=${encodeURIComponent(q)}`;
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Nominatim trả lỗi ${res.status}`);
  const rows = await res.json();
  return rows.map(r => ({
    name: r.name || r.display_name.split(',')[0],
    detail: r.display_name,
    lat: +r.lat, lon: +r.lon,
    bbox: r.boundingbox ? r.boundingbox.map(Number) : null, // [s, n, w, e]
  }));
}

/** Tên khu kiểu "Khương Thượng, Đống Đa" + mã nước 2 và 3 chữ. */
export async function reverseGeocode(lat, lon, signal) {
  const url = `${BASE}/reverse?format=jsonv2&zoom=16&addressdetails=1&accept-language=vi&lat=${lat}&lon=${lon}`;
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Nominatim trả lỗi ${res.status}`);
  const r = await res.json();
  const a = r.address || {};
  const local = a.quarter || a.suburb || a.neighbourhood || a.village || a.hamlet || a.town || a.city_block || '';
  const district = a.city_district || a.district || a.county || a.city || a.state || '';
  const label = [local, district].filter(Boolean).filter((v, i, arr) => arr.indexOf(v) === i).join(', ') ||
    (r.display_name ? r.display_name.split(',').slice(0, 2).join(',') : 'Vùng mới');
  const iso2 = (a.country_code || '').toUpperCase();
  return { label, iso2, iso3: iso2to3(iso2), country: a.country || '' };
}
