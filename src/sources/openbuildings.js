// Open Buildings (Google + Microsoft, bản gộp của VIDA) trên source.coop.
// File GeoParquet chia theo nước và theo ô S2 cấp 6 (mỗi file tới vài GB). Ta chỉ đọc:
//   1) phần chân file (metadata, vài trăm KB),
//   2) những nhóm dòng / trang có hộp bao giao với khu đã vẽ (lọc bằng thống kê min/max của cột bbox),
// qua yêu cầu HTTP Range, nên không bao giờ tải cả file.
import { asyncBufferFromUrl, cachedAsyncBuffer, parquetMetadataAsync, parquetReadObjects } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';
import { cellId, levelOf, toSignedString } from '../s2.js';

const HOST = 'https://data.source.coop';
const DATASET = 'vida/google-microsoft-open-buildings';
const BYTE_CAP = 160 * 1024 * 1024; // giới hạn an toàn cho mỗi lần dựng

/** Liệt kê các file S2 của một nước (S3 ListObjectsV2). Trả Map<tên ô có dấu, {url, size}>. */
async function listCountry(iso3, signal) {
  const cacheKey = `tinymap.ob.list.${iso3}`;
  try {
    const cached = JSON.parse(localStorage.getItem(cacheKey) || 'null');
    if (cached && Date.now() - cached.t < 7 * 864e5) return new Map(cached.entries);
  } catch { /* bộ nhớ trình duyệt bị chặn: bỏ qua */ }

  const prefixShort = `geoparquet/by_country_s2/country_iso=${iso3}/`;
  const attempts = [
    token => `${HOST}/${DATASET}?list-type=2&prefix=${encodeURIComponent(prefixShort)}${token ? '&continuation-token=' + encodeURIComponent(token) : ''}`,
    token => `${HOST}/vida?list-type=2&prefix=${encodeURIComponent('google-microsoft-open-buildings/' + prefixShort)}${token ? '&continuation-token=' + encodeURIComponent(token) : ''}`,
  ];
  let lastErr;
  for (const make of attempts) {
    try {
      const entries = [];
      let token = null;
      for (let page = 0; page < 20; page++) {
        const res = await fetch(make(token), { signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const xml = new DOMParser().parseFromString(await res.text(), 'application/xml');
        for (const c of xml.getElementsByTagName('Contents')) {
          const key = c.getElementsByTagName('Key')[0]?.textContent || '';
          const size = Number(c.getElementsByTagName('Size')[0]?.textContent || 0);
          const m = key.match(/(-?\d+)\.parquet$/);
          if (!m) continue;
          const path = key.startsWith('google-microsoft-open-buildings/') ? `${HOST}/vida/${key}` : `${HOST}/${DATASET}/${key}`;
          entries.push([m[1], { url: path, size }]);
        }
        const truncated = xml.getElementsByTagName('IsTruncated')[0]?.textContent === 'true';
        token = xml.getElementsByTagName('NextContinuationToken')[0]?.textContent;
        if (!truncated || !token) break;
      }
      if (!entries.length) throw new Error('thư mục rỗng');
      try { localStorage.setItem(cacheKey, JSON.stringify({ t: Date.now(), entries })); } catch { /* bỏ qua */ }
      return new Map(entries);
    } catch (e) {
      if (signal?.aborted) throw e;
      lastErr = e;
    }
  }
  throw lastErr || new Error('không liệt kê được');
}

/** Bọc AsyncBuffer để đếm số byte thật sự tải về và chặn khi vượt giới hạn. */
function countingBuffer(buf, onBytes, signal) {
  let total = 0;
  return {
    byteLength: buf.byteLength,
    async slice(start, end) {
      if (signal?.aborted) throw new DOMException('Đã huỷ', 'AbortError');
      const ab = await buf.slice(start, end);
      total += ab.byteLength;
      onBytes(total, ab.byteLength);
      if (total > BYTE_CAP) throw new Error(`đã đọc quá ${Math.round(BYTE_CAP / 1048576)} MB, dừng để giữ trình duyệt nhẹ`);
      return ab;
    },
  };
}

// --- Geohash (dự phòng khi file không có cột bbox) ---
const GH = '0123456789bcdefghjkmnpqrstuvwxyz';
function geohash(lat, lon, prec) {
  let la = [-90, 90], lo = [-180, 180], bit = 0, ch = 0, even = true, out = '';
  while (out.length < prec) {
    const r = even ? lo : la, v = even ? lon : lat, mid = (r[0] + r[1]) / 2;
    if (v >= mid) { ch = (ch << 1) | 1; r[0] = mid; } else { ch <<= 1; r[1] = mid; }
    even = !even;
    if (++bit === 5) { out += GH[ch]; bit = 0; ch = 0; }
  }
  return out;
}
function geohashCover(s, w, n, e, prec = 6) {
  const cells = new Set();
  const stepLat = 0.0027, stepLon = 0.0054; // nhỏ hơn kích thước ô geohash cấp 6
  for (let la = s; la <= n + stepLat; la += stepLat)
    for (let lo = w; lo <= e + stepLon; lo += stepLon) cells.add(geohash(Math.min(la, n), Math.min(lo, e), prec));
  return [...cells];
}

// --- WKB -> GeoJSON (khi thư viện không tự giải mã GeoParquet) ---
function parseWKB(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 0;
  const readGeom = () => {
    const le = dv.getUint8(o) === 1; o += 1;
    let type = dv.getUint32(o, le); o += 4;
    const hasZ = (type & 0x80000000) !== 0 || (type >= 1000 && type < 2000) || (type >= 3000);
    const hasSRID = (type & 0x20000000) !== 0;
    type = (type & 0xffff) % 1000;
    if (hasSRID) o += 4;
    const dim = hasZ ? 3 : 2;
    const pt = () => { const p = [dv.getFloat64(o, le), dv.getFloat64(o + 8, le)]; o += 8 * dim; return p; };
    const ring = () => { const n = dv.getUint32(o, le); o += 4; const r = []; for (let i = 0; i < n; i++) r.push(pt()); return r; };
    if (type === 3) { const n = dv.getUint32(o, le); o += 4; const rings = []; for (let i = 0; i < n; i++) rings.push(ring()); return { type: 'Polygon', coordinates: rings }; }
    if (type === 6) { const n = dv.getUint32(o, le); o += 4; const polys = []; for (let i = 0; i < n; i++) polys.push(readGeom().coordinates); return { type: 'MultiPolygon', coordinates: polys }; }
    throw new Error('kiểu hình học không hỗ trợ: ' + type);
  };
  return readGeom();
}

function toGeoJSON(g) {
  if (!g) return null;
  if (g.type && g.coordinates) return g;
  if (g instanceof Uint8Array) return parseWKB(g);
  if (typeof g === 'string' && /^[0-9a-f]+$/i.test(g) && g.length % 2 === 0) {
    const b = new Uint8Array(g.length / 2);
    for (let i = 0; i < b.length; i++) b[i] = parseInt(g.substr(i * 2, 2), 16);
    return parseWKB(b);
  }
  return null;
}

function statNum(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof Uint8Array && v.byteLength === 8) return new DataView(v.buffer, v.byteOffset, 8).getFloat64(0, true);
  return null;
}

/**
 * Đọc nhà Open Buildings trong hộp [s, w, n, e].
 * Trả { buildings: [{ id, rings:[[lon,lat]...], confidence, source }], bytes, files, rowGroups }.
 */
export async function fetchOpenBuildings({ iso3, s, w, n, e, signal, onProgress = () => {} }) {
  if (!iso3) throw new Error('chưa biết mã nước');
  onProgress({ stage: 'list', text: `Tìm file của ${iso3}` });

  let targets = [];
  try {
    const files = await listCountry(iso3, signal);
    const anyId = files.keys().next().value;
    const level = levelOf(BigInt(anyId));
    const ids = new Set();
    for (const [la, lo] of [[s, w], [s, e], [n, w], [n, e], [(s + n) / 2, (w + e) / 2]]) ids.add(toSignedString(cellId(la, lo, level)));
    for (const id of ids) if (files.has(id)) targets.push({ name: `${id}.parquet`, ...files.get(id) });
    if (!targets.length) return { buildings: [], bytes: 0, files: [], rowGroups: [0, 0], note: 'khu này không có dữ liệu Open Buildings' };
  } catch (err) {
    if (signal?.aborted) throw err;
    // Không liệt kê được: dùng file cả nước (vẫn chỉ đọc phần byte cần thiết).
    targets = [{ name: `${iso3}.parquet`, url: `${HOST}/${DATASET}/geoparquet/by_country/country_iso=${iso3}/${iso3}.parquet`, size: undefined }];
  }

  const out = [];
  let bytes = 0, rgTotal = 0, rgUsed = 0;
  for (const t of targets) {
    const base = await asyncBufferFromUrl({ url: t.url, byteLength: t.size, requestInit: { signal } });
    const counted = countingBuffer(base, (tot, d) => { bytes += d; onProgress({ stage: 'read', bytes, fileSize: t.size, file: t.name }); }, signal);
    const file = cachedAsyncBuffer(counted);
    onProgress({ stage: 'meta', text: `Đọc chân file ${t.name}`, fileSize: t.size, file: t.name });
    const meta = await parquetMetadataAsync(file);

    // Cột hình học chính theo metadata GeoParquet.
    let geomCol = 'geometry';
    const geoKV = (meta.key_value_metadata || []).find(kv => kv.key === 'geo');
    if (geoKV) { try { geomCol = JSON.parse(geoKV.value).primary_column || geomCol; } catch { /* giữ mặc định */ } }
    const names = new Set(meta.schema.map(el => el.name));
    const hasBBox = names.has('bbox') && names.has('xmin');

    let filter;
    if (hasBBox) {
      filter = { $and: [{ 'bbox.xmin': { $lte: e } }, { 'bbox.xmax': { $gte: w } }, { 'bbox.ymin': { $lte: n } }, { 'bbox.ymax': { $gte: s } }] };
    } else if (names.has('geohash')) {
      filter = { $or: geohashCover(s, w, n, e).map(g => ({ geohash: { $gte: g, $lt: g + '~' } })) };
    } else {
      throw new Error('file không có cột bbox/geohash để lọc theo vùng');
    }

    // Đếm nhóm dòng còn lại sau khi lọc bằng thống kê (để hiển thị tiến độ minh bạch).
    rgTotal += meta.row_groups.length;
    if (hasBBox) {
      for (const rg of meta.row_groups) {
        const st = {};
        for (const c of rg.columns) {
          const p = c.meta_data?.path_in_schema?.join('.');
          if (p && p.startsWith('bbox.')) st[p] = c.meta_data.statistics;
        }
        const xmin = statNum(st['bbox.xmin']?.min_value), xmax = statNum(st['bbox.xmax']?.max_value);
        const ymin = statNum(st['bbox.ymin']?.min_value), ymax = statNum(st['bbox.ymax']?.max_value);
        if (xmin == null || xmax == null || ymin == null || ymax == null) { rgUsed++; continue; }
        if (xmin <= e && xmax >= w && ymin <= n && ymax >= s) rgUsed++;
      }
    } else rgUsed += meta.row_groups.length;
    onProgress({ stage: 'plan', rowGroups: [rgUsed, rgTotal], file: t.name, fileSize: t.size });

    const cols = [geomCol];
    if (names.has('confidence')) cols.push('confidence');
    if (names.has('bf_source')) cols.push('bf_source');
    const rows = await parquetReadObjects({
      file, metadata: meta, columns: cols, filter, usePageIndex: true, compressors, utf8: false,
    });
    const dec = new TextDecoder();
    let k = 0;
    for (const r of rows) {
      const g = toGeoJSON(r[geomCol]);
      if (!g) continue;
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      let src = r.bf_source;
      if (src instanceof Uint8Array) src = dec.decode(src);
      for (const rings of polys) {
        out.push({ id: `${t.name}:${k++}`, rings, confidence: r.confidence == null ? null : Number(r.confidence), source: src || '' });
      }
    }
  }
  return { buildings: out, bytes, files: targets.map(t => ({ name: t.name, size: t.size })), rowGroups: [rgUsed, rgTotal] };
}
