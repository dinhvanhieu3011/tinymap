// Dựng KCN theo HIỆN TRẠNG (ảnh vệ tinh của tour VR360) thay cho nhà theo mẫu quy hoạch.
// Dữ liệu: src/assets/songkhoai-hientrang.json (scripts/build_songkhoai_hientrang.py).
//   - Nhà xưởng: chỉ các khối mái nhận được trên ảnh. Lô không có nhà ⇒ để trống.
//   - Nhà dân: Open Buildings trong ranh giới, đã lọc bỏ nhà trên nền đã san (giải toả).
//   - Nền lô: màu trung bình của ảnh trong lô (đất san nền, ruộng, cỏ...).
//   - Cây: các cụm cây nhận được trên ảnh (rừng thưa).
//   - Nước: lớp mặt nước của CSDL (đã cắt theo ranh giới khu), không lấy từ ảnh.
import { ensureCCW, ringArea, ringCentroid, bboxOf, hashSeed } from './geo.js';

const FLOOR_H = 3.2;

/** Chiều cao mặc định theo diện tích mái: xưởng lớn 1 tầng cao ~12 m, nhà nhỏ thấp hơn. Không đo được từ ảnh. */
export function roofHeight(areaM2) {
  if (areaM2 >= 20000) return 13;
  if (areaM2 >= 5000) return 11;
  return 8;
}

const toXY = (proj, ring) => ring.map(([lon, lat]) => proj.toXY(lon, lat));

/**
 * @param ht    nội dung songkhoai-hientrang.json
 * @param water FeatureCollection-like: mảng Feature (MultiPolygon/Polygon) mặt nước, lon/lat
 * @param lots  mảng Feature lô (MultiPolygon, lon/lat, properties.kyhieu)
 * @param proj  phép chiếu cục bộ { toXY(lon, lat) }
 * @returns { buildings, greens, waters } theo định dạng của scene (toạ độ mét cục bộ)
 */
export function currentState({ ht, water = [], lots = [], proj, seed = 1 }) {
  const buildings = (ht?.buildings || []).map((b, i) => {
    const ring = ensureCCW(toXY(proj, b.ring.slice(0, -1)));
    const height = roofHeight(b.areaM2);
    return {
      id: 'ht/' + i, source: 'hientrang', cat: 'industrial', landuse: 'Hiện trạng (ảnh VR360)', landuseText: '',
      rings: [ring], c: ringCentroid(ring), area: Math.abs(ringArea(ring)), bbox: bboxOf(ring),
      seed: hashSeed('ht' + seed + ':' + i), height, minHeight: 0, levels: Math.max(1, Math.round(height / FLOOR_H)),
      estimated: true, type: 'industrial', color: '#d9dcdf', roofColor: '#c8ccd1', roofShape: 'flat',
      plain: true, worship: false, mark: null, name: '', lot: null, objId: null, kind: 'factory',
    };
  });

  const H = (ht?.houses || []).map((h, i) => {
    const ring = ensureCCW(toXY(proj, h.ring.slice(0, -1)));
    const area = Math.abs(ringArea(ring)), r = hashSeed('hh' + seed + ':' + i);
    const levels = 1 + (r % 3); // nhà dân 1–3 tầng (không đo được từ ảnh)
    return {
      id: 'hh/' + i, source: 'hientrang', cat: 'residential', landuse: 'Nhà dân hiện trạng', landuseText: '',
      rings: [ring], c: ringCentroid(ring), area, bbox: bboxOf(ring), seed: r, height: levels * FLOOR_H + 0.6, minHeight: 0,
      levels, estimated: true, type: 'house', color: null, roofColor: null, roofShape: null,
      plain: false, worship: false, mark: null, name: '', lot: null, objId: null, kind: 'house',
    };
  });
  buildings.push(...H);

  const greens = [];
  const ground = ht?.lotGround || {};
  for (const f of lots) {
    const col = ground[f.properties?.kyhieu];
    if (!col) continue;
    const g = f.geometry;
    for (const poly of g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates]) {
      const rings = poly.map(r => toXY(proj, r.slice(0, -1))).filter(r => r.length >= 3);
      if (rings.length) greens.push({ kind: 'paved', color: col, rings });
    }
  }
  for (const t of ht?.trees || []) greens.push({ kind: 'wood', rings: [toXY(proj, t.ring.slice(0, -1))] });

  const waters = [];
  for (const f of water) {
    const g = f.geometry;
    for (const poly of g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates]) {
      const rings = poly.map(r => toXY(proj, r.slice(0, -1))).filter(r => r.length >= 3);
      if (rings.length) waters.push({ rings });
    }
  }
  return { buildings, greens, waters };
}
