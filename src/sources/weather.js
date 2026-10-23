// Thời tiết theo giờ từ Open-Meteo (miễn phí, không cần khoá). Chỉ dùng cho thẻ thời tiết và hiệu ứng mưa/mây.
const CODES = {
  0: 'Trời quang', 1: 'Ít mây', 2: 'Có mây', 3: 'Nhiều mây', 45: 'Sương mù', 48: 'Sương mù đóng băng',
  51: 'Mưa phùn nhẹ', 53: 'Mưa phùn', 55: 'Mưa phùn dày', 56: 'Mưa phùn lạnh', 57: 'Mưa phùn lạnh',
  61: 'Mưa nhỏ', 63: 'Mưa vừa', 65: 'Mưa to', 66: 'Mưa lạnh', 67: 'Mưa lạnh to',
  71: 'Tuyết nhẹ', 73: 'Tuyết', 75: 'Tuyết dày', 77: 'Hạt tuyết', 80: 'Mưa rào nhẹ', 81: 'Mưa rào', 82: 'Mưa rào rất to',
  85: 'Mưa tuyết', 86: 'Mưa tuyết to', 95: 'Dông', 96: 'Dông kèm mưa đá', 99: 'Dông kèm mưa đá to',
};
export function weatherText(code) { return CODES[code] ?? '—'; }
export function weatherKind(code) {
  if (code == null) return 'clear';
  if (code >= 95) return 'storm';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if (code >= 71 && code <= 86) return 'snow';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 2) return 'cloud';
  return 'clear';
}

/** Lấy dữ liệu theo giờ quanh một ngày (từ 7 ngày trước tới 7 ngày sau). Trả Map<"YYYY-MM-DDTHH", {...}>. */
export async function fetchWeather(lat, lon, signal) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    `&hourly=temperature_2m,weather_code,relative_humidity_2m,wind_speed_10m,cloud_cover&past_days=7&forecast_days=8&timezone=auto`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  const j = await res.json();
  const h = j.hourly;
  const map = new Map();
  h.time.forEach((t, i) => map.set(t.slice(0, 13), {
    temp: h.temperature_2m[i], code: h.weather_code[i], humidity: h.relative_humidity_2m[i],
    wind: h.wind_speed_10m[i], cloud: h.cloud_cover[i],
  }));
  return { map, tz: j.timezone, utcOffsetSec: j.utc_offset_seconds };
}
