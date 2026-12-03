// Công cụ nhập lớp quy hoạch (spec 5.3): đọc PostGIS / shapefile → data/du-an/<id>/*.json.
// Phần thuần (toLots, assignRoadWidths, buildProject) không đụng I/O; đọc nguồn nằm ở loadFromPg / loadFromShp.
import fs from 'node:fs/promises';
import path from 'node:path';
import getShapefile, { parseShp, parseDbf, combine } from 'shpjs';
import { distToSegment } from '../../src/geo.js';
import { makeEllipsoidProjection, lonLatPolygonAreaM2 } from '../../src/saban/proj.js';
import { ID_RE } from '../../server/store.mjs';

export { ID_RE };
const NAME_RE = /^[A-Za-z0-9_]+$/;
const ROLES = ['lo', 'ranh', 'timDuong', 'matCat', 'nuoc', 'longDuong'];
const REQUIRED = ['lo', 'ranh'];
const AREA_ROLES = new Set(['lo', 'ranh', 'nuoc']); // vùng (3); còn lại là đường (2)
const DEFAULT_PHU = { matCat: ['phanloai', 'tendoituon', 'ghichu'] };
const SQL_SCHEMA = 'geogis';

// ---------------- thuộc tính ----------------
/** Lấy thuộc tính theo tên cột, không phân biệt hoa/thường. */
function prop(props, name) {
  if (!props || !name) return undefined;
  if (name in props) return props[name];
  const low = String(name).toLowerCase();
  for (const k of Object.keys(props)) if (k.toLowerCase() === low) return props[k];
  return undefined;
}
const str = (v) => (v == null ? '' : String(v).trim());
function num(v) {
  const s = str(v).replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// ---------------- hình học ----------------
function polygonsOf(geom) {
  if (!geom) return [];
  if (geom.type === 'Polygon') return [geom.coordinates];
  if (geom.type === 'MultiPolygon') return geom.coordinates;
  if (geom.type === 'GeometryCollection') return (geom.geometries || []).flatMap(polygonsOf);
  return [];
}

/** Diện tích m² của Polygon/MultiPolygon: vành ngoài trừ các lỗ, cộng mọi phần (bán kính cục bộ ellipsoid WGS84). */
export function polygonAreaM2(geom) {
  return lonLatPolygonAreaM2(geom);
}

function toPolygonGeom(geom) {
  const ps = polygonsOf(geom).filter(p => p.length && p[0].length >= 4);
  if (!ps.length) return null;
  return ps.length === 1 ? { type: 'Polygon', coordinates: ps[0] } : { type: 'MultiPolygon', coordinates: ps };
}

// ---------------- lô ----------------
/**
 * Feature → Lot[]. cfg: { cot, tienTo, nguonBang, warn?, stats? }.
 * Khoá lô: cột `cot.gid` nếu có giá trị, không thì số thứ tự hàng 1-based trong đầu vào.
 *   → id lô `lo-<khoá>`: theo gid với PostGIS, theo SỐ HÀNG với shapefile (DBF không có gid) — ổn định giữa các lần
 *     nhập cùng một nguồn, nhưng đổi nguồn (shp ↔ PostGIS) thì id khác.
 * Truy nguồn: nguonBang = bảng PostGIS hoặc tên file đã đọc; nguonGid = gid thật (null nếu nguồn không có cột gid);
 * nguonHang = số hàng 1-based trong đầu vào (luôn có).
 * Mã trống → `<tiền tố>-<001..>` đánh theo khoá tăng dần trong từng tiền tố.
 */
export function toLots(features, cfg = {}) {
  const cot = cfg.cot || {};
  const warn = cfg.warn || (() => {});
  const rows = [];
  features.forEach((f, i) => {
    const geom = toPolygonGeom(f.geometry);
    const p = f.properties || {};
    const gidRaw = prop(p, cot.gid ?? 'gid');
    const coGid = str(gidRaw) !== '';
    const gid = coGid ? (num(gidRaw) ?? str(gidRaw)) : i + 1;
    if (!geom) { warn(`bỏ lô ${coGid ? 'gid' : 'hàng'}=${gid}: không có đa giác`); return; }
    rows.push({ gid, coGid, hang: i + 1, p, geom });
  });
  rows.sort((a, b) => (typeof a.gid === 'number' && typeof b.gid === 'number' ? a.gid - b.gid : String(a.gid).localeCompare(String(b.gid))));

  const counter = {};
  const seen = new Set();
  let coMa = 0, tuSinh = 0;
  const lots = rows.map(({ gid, coGid, hang, p, geom }) => {
    let ma = str(prop(p, cot.ma));
    const phanLop = str(prop(p, cot.phanLop));
    if (ma) coMa++;
    else {
      const tt = cfg.tienTo?.[phanLop] ?? 'LO';
      counter[tt] = (counter[tt] || 0) + 1;
      ma = `${tt}-${String(counter[tt]).padStart(3, '0')}`;
      tuSinh++;
    }
    const frag = String(gid).replace(/[^A-Za-z0-9_-]/g, '-');
    const goc = `lo-${frag}`;
    let id = goc;
    for (let k = 2; seen.has(id); k++) id = `${goc}-${k}`;
    if (id !== goc) warn(`gid ${gid} trùng → id ${id}`);
    seen.add(id);
    return {
      id,
      ma,
      geom,
      chiTieu: {
        dienTichM2: polygonAreaM2(geom),
        matDo: num(prop(p, cot.matDo)),
        tangCao: str(prop(p, cot.tangCao)) || null,
        hsSdd: num(prop(p, cot.hsSdd)),
        loaiDat: str(prop(p, cot.loaiDat)) || null,
        phanLop: phanLop || null,
      },
      nguon: 'nhap',
      tu: [],
      nguonBang: cfg.nguonBang ?? null,
      nguonGid: coGid ? gid : null,
      nguonHang: hang,
    };
  });
  if (cfg.stats) { cfg.stats.coMa = coMa; cfg.stats.tuSinhMa = tuSinh; }
  return lots;
}

// ---------------- bề rộng đường ----------------
function lineCoords(geom) {
  if (!geom) return [];
  if (geom.type === 'LineString') return [geom.coordinates];
  if (geom.type === 'MultiLineString') return geom.coordinates;
  if (geom.type === 'GeometryCollection') return (geom.geometries || []).flatMap(lineCoords);
  return [];
}

function widthOf(props) {
  for (const col of ['ghichu', 'tendoituon']) {
    const m = str(prop(props, col)).match(/(\d+(?:[.,]\d+)?)\s*m\b/i);
    if (m) return parseFloat(m[1].replace(',', '.'));
  }
  return null;
}

/** Trung điểm theo chiều dài của đường (mảng điểm đã chiếu). */
function polylineMid(pts) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  let half = len / 2;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (half <= seg && seg > 0) {
      const t = half / seg;
      return [pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1])];
    }
    half -= seg;
  }
  return pts[0];
}

/**
 * Gán bề rộng (nhãn `thongso`, vd. "45 m") cho tim đường gần nhất trong maxDistM.
 * Trả bản sao tim đường; `properties.logioi` = lớn nhất trong các nhãn gán cho nó, không có nhãn → không đặt.
 */
export function assignRoadWidths(centerlines, labels, maxDistM = 80) {
  const out = centerlines.map(f => ({ ...f, properties: { ...(f.properties || {}) } }));
  const allPts = out.flatMap(f => lineCoords(f.geometry).flat());
  if (!allPts.length) return out;
  const lon0 = allPts.reduce((s, p) => s + p[0], 0) / allPts.length;
  const lat0 = allPts.reduce((s, p) => s + p[1], 0) / allPts.length;
  const pr = makeEllipsoidProjection(lat0, lon0);
  const proj = out.map(f => lineCoords(f.geometry).map(l => l.map(c => pr.toXY(c[0], c[1]))));

  for (const lb of labels) {
    if (str(prop(lb.properties, 'phanloai')).toLowerCase() !== 'thongso') continue;
    const w = widthOf(lb.properties);
    const parts = lineCoords(lb.geometry);
    if (w == null || !parts.length) continue;
    const longest = parts.map(l => l.map(c => pr.toXY(c[0], c[1]))).sort((a, b) => b.length - a.length)[0];
    const [mx, my] = polylineMid(longest);
    let best = -1, bestD = Infinity;
    proj.forEach((lines, i) => {
      for (const pts of lines) {
        for (let k = 1; k < pts.length; k++) {
          const d = distToSegment(mx, my, pts[k - 1][0], pts[k - 1][1], pts[k][0], pts[k][1]);
          if (d < bestD) { bestD = d; best = i; }
        }
      }
    });
    if (best >= 0 && bestD <= maxDistM) {
      const cur = out[best].properties.logioi;
      if (cur == null || w > cur) out[best].properties.logioi = w;
    }
  }
  return out;
}

// ---------------- dựng dự án ----------------
function bboxCenter(features) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const visit = (c) => {
    if (typeof c[0] === 'number') {
      x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]);
    } else c.forEach(visit);
  };
  for (const f of features) for (const rings of polygonsOf(f.geometry)) visit(rings);
  return { lon: (x0 + x1) / 2, lat: (y0 + y1) / 2 };
}

function ranhGeom(ranh) {
  const ps = ranh.flatMap(f => polygonsOf(f.geometry));
  if (!ps.length) return null;
  return ps.length === 1 ? { type: 'Polygon', coordinates: ps[0] } : { type: 'MultiPolygon', coordinates: ps };
}

const fc = (features) => ({ type: 'FeatureCollection', features });

/**
 * layers: { lo, ranh, timDuong, matCat, nuoc, longDuong } — mỗi vai trò là mảng Feature (WGS84).
 * loai: 'postgis' | 'shp' (chọn bộ cột `cot` / `cotShp`). stats (tuỳ chọn) được điền số liệu tóm tắt.
 * tep: với shp — { vai trò: tên file đã đọc } (loadFromShp điền); ghi vào nguồn thay cho tên bảng PostGIS.
 */
export function buildProject({ id, ten, layers, cfg, now, loai = 'shp', tep = {}, stats = {}, warn }) {
  const L = Object.fromEntries(ROLES.map(r => [r, layers[r] || []]));
  const shp = loai === 'shp';
  const cot = shp ? (cfg.cotShp || cfg.cot) : cfg.cot;
  const nguonBang = shp ? (tep.lo ?? null) : (cfg.bang?.lo ?? null);
  const lo = toLots(L.lo, { cot, tienTo: cfg.tienTo, nguonBang, warn, stats });
  const ranh = ranhGeom(L.ranh);
  if (!lo.length) throw new Error('không có lô nào để nhập');
  if (!ranh) throw new Error('lớp ranh không có đa giác');
  const duong = assignRoadWidths(L.timDuong, L.matCat);
  const { lon, lat } = bboxCenter(L.ranh);
  Object.assign(stats, {
    lo: lo.length,
    duongCoBeRong: duong.filter(f => f.properties.logioi != null).length,
    nuoc: L.nuoc.length,
  });
  return {
    'du-an.json': {
      id,
      ten: ten ?? cfg.ten ?? id,
      crs: null,
      goc: { lon, lat },
      mauLoaiDat: cfg.mauLoaiDat || {},
      loXayDung: cfg.loXayDung || [],
      nguon: shp ? { loai, tep: { ...tep }, ngayNhap: now } : { loai, bang: cfg.bang, ngayNhap: now },
      ...(cfg.hienTrang ? { hienTrang: cfg.hienTrang } : {}),
    },
    'nen.json': { ranh, duong: fc(duong), longDuong: L.longDuong, nuoc: fc(L.nuoc) },
    'lo-goc.json': lo,
    'lo.json': { rev: 1, lo },
  };
}

// ---------------- đường OSM hiện trạng (spec §5.1) ----------------
const OSM_KEEP = ['highway', 'name', 'oneway', 'lanes', 'width', 'construction'];

/** Câu Overpass QL lấy mọi way["highway"] trong khung [s, w, n, e]. */
export function osmQuery([s, w, n, e]) {
  return `[out:json][timeout:90];way["highway"](${s},${w},${n},${e});out tags geom;`;
}

/** Phản hồi Overpass (`out tags geom`) → Feature LineString; properties chỉ giữ id + OSM_KEEP. */
export function osmToFeatures(json) {
  const out = [];
  for (const el of json?.elements ?? []) {
    if (el?.type !== 'way' || !Array.isArray(el.geometry) || el.geometry.length < 2) continue;
    const properties = { id: el.id };
    for (const k of OSM_KEEP) if (el.tags?.[k] != null) properties[k] = el.tags[k];
    out.push({
      type: 'Feature',
      properties,
      geometry: { type: 'LineString', coordinates: el.geometry.map(p => [p.lon, p.lat]) },
    });
  }
  return out;
}

/** Khung [s, w, n, e] (độ) chứa mọi lô + ranh, nới padM mét mỗi phía. lo: mảng { geom }. */
export function bboxDuAn(nen, lo, padM = 300) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const visit = (c) => {
    if (typeof c[0] === 'number') {
      x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]);
    } else c.forEach(visit);
  };
  for (const l of lo || []) for (const ring of polygonsOf(l.geom)) visit(ring);
  for (const ring of polygonsOf(nen?.ranh)) visit(ring);
  if (!Number.isFinite(x0)) throw new Error('không có lô/ranh để tính khung bao');
  const pj = makeEllipsoidProjection((y0 + y1) / 2, (x0 + x1) / 2);
  const dLat = padM / pj.ky, dLon = padM / pj.kx;
  return [y0 - dLat, x0 - dLon, y1 + dLat, x1 + dLon];
}

// ---------------- đọc PostGIS ----------------
function checkName(v, what) {
  if (typeof v !== 'string' || !NAME_RE.test(v)) throw new Error(`${what} không hợp lệ trong cấu hình: ${JSON.stringify(v)}`);
  return v;
}

/** Cột thuộc tính cần lấy cho từng vai trò (tên lấy từ cấu hình, đã kiểm). */
function columnsFor(role, cfg) {
  const cols = role === 'lo' ? Object.values(cfg.cot || {}) : (cfg.cotPhu?.[role] ?? DEFAULT_PHU[role] ?? []);
  return [...new Set(cols.map(c => checkName(c, `tên cột (${role})`)))];
}

/** SQL chỉ đọc cho từng vai trò có bảng trong cfg.bang. Không nội suy giá trị người dùng: chỉ tên đã qua kiểm. */
export function buildQueries(cfg) {
  const schema = checkName(cfg.luocDo ?? SQL_SCHEMA, 'lược đồ');
  const geom = checkName(cfg.cotHinh ?? 'geom', 'cột hình');
  const out = [];
  for (const role of ROLES) {
    const bang = cfg.bang?.[role];
    if (!bang) {
      if (REQUIRED.includes(role)) throw new Error(`cấu hình thiếu bảng bắt buộc: ${role}`);
      continue;
    }
    checkName(bang, `tên bảng (${role})`);
    const dim = AREA_ROLES.has(role) ? 3 : 2;
    const sel = [...columnsFor(role, cfg), `ST_AsGeoJSON(ST_CollectionExtract(ST_MakeValid(${geom}), ${dim})) AS g`];
    // ORDER BY để thứ tự hàng (và hậu tố chống trùng id suy ra từ thứ tự) ổn định giữa các lần nhập.
    const order = role === 'lo' && cfg.cot?.gid ? checkName(cfg.cot.gid, 'cột gid') : '1';
    out.push({ role, sql: `SELECT ${sel.join(', ')} FROM ${schema}.${bang} ORDER BY ${order}` });
  }
  return out;
}

/** Thay chuỗi kết nối và mật khẩu trong text bằng *** (để không lộ ra log/lỗi). */
export function redact(text, url) {
  let t = String(text ?? '');
  if (!url) return t;
  const secrets = [url];
  try {
    const u = new URL(url);
    for (const p of [u.password, decodeURIComponent(u.password)]) if (p) secrets.push(p);
  } catch { /* không phải URL: chỉ che nguyên chuỗi */ }
  for (const sct of secrets.sort((a, b) => b.length - a.length)) t = t.split(sct).join('***');
  return t;
}

/** Bản sao Error với message/stack đã che. */
export function redactError(e, url) {
  if (!url) return e;
  const out = new Error(redact(e?.message ?? e, url));
  out.name = e?.name ?? 'Error';
  out.code = e?.code;
  out.stack = redact(e?.stack ?? out.message, url);
  return out;
}

/**
 * Đọc mọi lớp từ PostGIS. Kết nối CHỈ từ env.PGURL; phiên đặt chỉ-đọc ngay câu đầu.
 * opts.Client: để thử (mặc định `pg.Client`). Trả { lo, ranh, timDuong, matCat, nuoc, longDuong } (mảng Feature).
 */
export async function loadFromPg(cfg, env = process.env, opts = {}) {
  try {
    return await loadFromPgRaw(cfg, env, opts);
  } catch (e) {
    throw redactError(e, env.PGURL);
  }
}

async function loadFromPgRaw(cfg, env, { Client, warn = () => {} } = {}) {
  if (!env.PGURL) throw new Error('thiếu biến môi trường PGURL (hoặc dùng --shp <thư mục>)');
  const queries = buildQueries(cfg);
  for (const role of ROLES) if (!cfg.bang?.[role]) warn(`cấu hình không có bảng cho "${role}" → bỏ qua`);
  if (!Client) ({ default: { Client } } = await import('pg'));
  const layers = Object.fromEntries(ROLES.map(r => [r, []]));
  const client = new Client({ connectionString: env.PGURL, options: '-c default_transaction_read_only=on' });
  await client.connect();
  try {
    await client.query('SET default_transaction_read_only = on');
    for (const { role, sql } of queries) {
      const { rows } = await client.query(sql);
      let bo = 0;
      for (const { g, ...properties } of rows) {
        const geometry = typeof g === 'string' ? JSON.parse(g) : g;
        if (!geometry) { bo++; continue; }
        layers[role].push({ type: 'Feature', properties, geometry });
      }
      if (bo) warn(`${role}: bỏ ${bo} hàng không có hình học`);
    }
  } finally {
    await client.end();
  }
  return layers;
}

// ---------------- đọc shapefile / geojson ----------------
const toAB = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);

function featuresOf(x) {
  if (Array.isArray(x)) return x.flatMap(featuresOf);
  if (!x) return [];
  if (x.type === 'FeatureCollection') return x.features || [];
  if (x.type === 'Feature') return [x];
  if (x.type) return [{ type: 'Feature', properties: {}, geometry: x }];
  return [];
}

/** Mọi toạ độ nằm trong [-180,180] × [-90,90]? */
function inLonLat(x) {
  if (Array.isArray(x)) {
    if (typeof x[0] === 'number') return Math.abs(x[0]) <= 180 && Math.abs(x[1]) <= 90;
    return x.every(inLonLat);
  }
  if (!x || typeof x !== 'object') return true;
  if (x.type === 'GeometryCollection') return (x.geometries || []).every(inLonLat);
  return inLonLat(x.coordinates ?? []);
}

async function readFeatures(dir, files, base, warn = () => {}) {
  const get = (ext) => files.get(`${base}.${ext}`.toLowerCase());
  const read = (name) => fs.readFile(path.join(dir, name));
  const gj = get('geojson') || get('json');
  if (gj) return { file: gj, feats: featuresOf(JSON.parse((await read(gj)).toString('utf8'))) };
  const zip = get('zip');
  if (zip) return { file: zip, feats: featuresOf(await getShapefile(toAB(await read(zip)))) };
  const shp = get('shp'), dbf = get('dbf');
  if (shp) {
    const prjName = get('prj'), cpgName = get('cpg');
    const prj = prjName ? (await read(prjName)).toString('utf8') : undefined;
    const cpg = cpgName ? (await read(cpgName)).toString('utf8') : undefined;
    const geoms = parseShp(toAB(await read(shp)), prj);
    if (!prjName) {
      if (!inLonLat(geoms)) throw new Error(`${base}.shp không có .prj và toạ độ ngoài khoảng kinh/vĩ độ → cần .prj`);
      warn(`${base}.shp không có .prj → giả định WGS84`);
    }
    if (!dbf) return { file: shp, feats: featuresOf(combine([geoms, geoms.map(() => ({}))])) };
    return { file: shp, feats: featuresOf(combine([geoms, parseDbf(toAB(await read(dbf)), cpg)])) };
  }
  return null;
}

/**
 * Đọc các lớp từ một thư mục: `<tên>.geojson` | `.zip` | `.shp`(+`.dbf`,`.prj`,`.cpg`). Thiếu lớp phụ → cảnh báo + [].
 * opts.tep (tuỳ chọn): object được điền { vai trò: tên file thật đã đọc } — để ghi nguồn.
 */
export async function loadFromShp(dir, cfg = {}, { warn = () => {}, tep = {} } = {}) {
  let names;
  try { names = await fs.readdir(dir); } catch { throw new Error(`không đọc được thư mục --shp: ${dir}`); }
  const files = new Map(names.map(n => [n.toLowerCase(), n]));
  const layers = {};
  for (const role of ROLES) {
    const base = (cfg.tepShp?.[role] ?? role);
    const got = await readFeatures(dir, files, String(base).toLowerCase(), warn);
    if (got == null) {
      warn(`không thấy lớp "${role}" (${base}.*) trong ${dir} → bỏ qua`);
      layers[role] = [];
    } else {
      layers[role] = got.feats;
      tep[role] = got.file;
    }
  }
  return layers;
}

export { REQUIRED, ROLES };
