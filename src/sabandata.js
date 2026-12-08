// Dữ liệu sa bàn: gộp quy hoạch (lô, loại đất, chỉ tiêu) với bảng hiện trạng (src/assets/songkhoai-lo.json)
// thành danh sách lô theo hợp đồng của src/scene/models/index.js.
import { ensureCCW, ringArea } from './geo.js';

// Chức năng lô hạ tầng theo QĐ phê duyệt quy hoạch chi tiết 1/500 (amatavn.com).
export const HT_KIND = {
  'HT-01': 'xlnt', 'HT-04': 'xlnt', 'HT-07': 'xlnt',
  'HT-02': 'capnuoc', 'HT-03': 'capnuoc', 'HT-05': 'capnuoc',
  'HT-06': 'tba110', 'HT-08': 'tba110',
};
// Chỉ tiêu quy hoạch mặc định theo tiền tố mã lô: mật độ xây dựng, chiều cao (cận dưới tầng cao quy hoạch).
const PLAN = {
  CN: { coverage: 0.7, height: 10 },
  HT: { coverage: 0.7, height: 8 },
  CC: { coverage: 0.7, height: 8 },
  CX: { coverage: 0, height: 0 },
  CD: { coverage: 0, height: 0 },
};

const prefix = key => String(key).match(/^[A-ZĐ]+/i)?.[0].toUpperCase() ?? '';

/** Mẫu mặc định của lô theo mã. */
export function defaultKind(key) {
  if (HT_KIND[key]) return HT_KIND[key];
  const p = prefix(key);
  if (p === 'CN') return 'factory';
  if (p === 'CC') return 'dichvu';
  if (p === 'CX' || p === 'CD') return 'cayxanh';
  if (p === 'HT') return 'cayxanh'; // HT-Sxx: đất hạ tầng không có ký hiệu, QĐ 1/500 không gán chức năng ⇒ để cỏ, không dựng công trình
  return 'factory';
}

/**
 * features: lô quy hoạch (Feature, MultiPolygon lon/lat, properties.kyhieu, dientich)
 * table:    songkhoai-lo.json { [mã lô]: { state, kind?, spec?, evidence?, density?, params?, note? } }
 * toXY:     (lon, lat) => [x, y] mét cục bộ
 * roofs:    khối mái ảnh theo lô { [mã lô]: [ring lon/lat] } (tuỳ chọn, gợi ý vị trí nhà xưởng đã xây)
 * glbReady: Set tên file GLB đã tải được; lô có row.glb thuộc tập này thì mang lot.glb { file, at?, yaw? }, khác thì lot.glb = null
 * @returns mỗi mảnh đa giác của lô một phần tử (lô nhiều mảnh ⇒ nhiều phần tử cùng key)
 */
export function sabanLots({ features, table = {}, toXY, roofs = {}, glbReady = null }) {
  const out = [];
  for (const f of features) {
    const key = String(f.properties?.kyhieu ?? '').trim();
    if (!key) continue;
    const row = table[key] || {};
    const kind = row.kind || defaultKind(key);
    const base = PLAN[prefix(key)] || PLAN.CN;
    const g = f.geometry;
    const polys = g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates];
    polys.forEach((poly, i) => {
      const ring = ensureCCW(poly[0].slice(0, -1).map(([lo, la]) => toXY(lo, la)));
      if (ring.length < 3) return;
      out.push({
        key, part: i, kind,
        state: row.state === 'built' ? 'built' : 'demo',
        ring, areaM2: Math.abs(ringArea(ring)),
        params: { ...base, density: row.density || 'thua', landuse: f.properties?.phanloai || '', ...(row.params || {}),
          ...(row.params?.pumpLL && { pumpXY: toXY(...row.params.pumpLL) }) }, // điểm trên ảnh (lon/lat) đổi sang mét
        spec: row.spec || null,
        // mô hình GLB thay bản vẽ tay: chỉ khi file đã tải được (glbReady); at lon/lat -> mét
        glb: row.glb && glbReady?.has(row.glb.file)
          ? { file: row.glb.file, ...(row.glb.at && { at: toXY(...row.glb.at) }), ...(row.glb.yaw != null && { yaw: row.glb.yaw }) }
          : null,
        evidence: row.evidence || [],
        note: row.note || '',
        roofs: (i === 0 ? roofs[key] || [] : []).map(r => r.slice(0, -1).map(([lo, la]) => toXY(lo, la))),
        // đối tượng vẽ tay từ ảnh (traced), lon/lat -> mét; chỉ gắn vào mảnh 0 của lô
        traced: i === 0 && row.traced ? row.traced.map(o => ({ ...o,
          ...(o.ring && { ring: o.ring.slice(0, -1).map(([lo, la]) => toXY(lo, la)) }),
          ...(o.c && { c: toXY(...o.c) }) })) : null,
      });
    });
  }
  return out;
}

/** Đếm lô (theo mã, không theo mảnh) theo trạng thái, cho chú giải. */
export function countStates(lots) {
  const seen = new Map();
  for (const l of lots) seen.set(l.key, l.state);
  let built = 0, demo = 0;
  for (const s of seen.values()) (s === 'built' ? built++ : demo++);
  return { built, demo, total: built + demo };
}
