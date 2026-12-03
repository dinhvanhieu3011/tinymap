// SỬA VỊ TRÍ + MÀU MÁI công trình khoanh tay (src/assets/songkhoai.json → congtrinh) theo ảnh vệ tinh Esri z18.
//   node scripts/saban/ap-lech-khoanh.mjs [--khong-ghi] [--z 18]
// 1) Đo lệch từng vành (do-lech-khoanh.mjs measure: 3 phép dò độc lập — cạnh 1,2 px, cạnh 2,2 px, vùng trong/ngoài).
//    Kết luận (đã đo trên dữ liệu thật, xem .superpowers/demo5-report.md): KHÔNG có lệch toàn cục (trung vị ≈ 1 m, độ tản > 3 m) —
//    lệch là do khoanh tay sai TỪNG nhà. Nên:
//      - dò TIN CẬY và |dời| ≥ 1,5 m → dời vành đó (properties.lech_da_sua_m = { dx, dy }), vành gốc lưu ở songkhoai.goc.json;
//      - dò không tin cậy nhưng vành ĐÃ khớp (điểm cạnh tại chỗ gần cực đại: tăng < 1,12, hoặc kết quả |dời| ≤ 1,5 m) → giữ;
//      - còn lại → properties.can_khoanh_lai = true (không dời, không lấy màu từ ảnh: trả màu AI chọn lúc khoanh).
// 2) Lấy lại màu mái (nhom 'nha', vành đã kiểm): co 2 m, bỏ điểm bóng (độ chói < 0,25 trung vị) và vệt nền, trung vị
//    (do-lech-lib.mjs roofColorFiltered) → mau_mai, nguon_mau; mau_mai_cu giữ màu AI ban đầu.
// Ghi: congtrinh (giữ nguyên phần còn lại của tệp từng byte) + trường gốc lech_ap_dung_m { dx: 0, dy: 0, ngay, cach } (không dời toàn cục).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { measure } from './do-lech-khoanh.mjs';
import { tileBytes, makeDecoder, isPlaceholder } from './mau-mai-tu-anh.mjs';
import { lonLatToPixel, tilesOf, TILE, fromHex, isBlueish, hueSat } from './mau-mai-lib.mjs';
import { shiftRingLonLat, roofColorFiltered, robustShift } from './do-lech-lib.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DATA = path.join(ROOT, 'src/assets/songkhoai.json');
const GOC = path.join(ROOT, 'src/assets/songkhoai.goc.json');
export const NGUON_MAU2 = z => `Esri World Imagery z${z}, trung vị điểm ảnh mái (co 2 m, bỏ bóng/nền), vị trí đã kiểm`;
const NGUON_AI = 'AI chọn lúc khoanh (vị trí chưa khớp ảnh — cần khoanh lại)';
const MIN_SHIFT = 1.5;

/** Quyết định cho một vành đo được: 'doi' | 'giu' | 'khoanh-lai'. */
export function verdict(it) {
  const d = it.d, m = Math.hypot(d.dx, d.dy);
  // mặt đất (sân, hồ: mép mờ, cỏ cùng màu nền) chỉ dời khi cả 3 phép dò đồng ý
  if (it.ok && (it.nhom === 'nha' || d.by === '3 phép')) return m >= MIN_SHIFT ? 'doi' : 'giu';
  if (it.r.gain < 1.12 || (m <= MIN_SHIFT && Math.hypot(it.r.best.dx, it.r.best.dy) <= MIN_SHIFT)) return 'giu';
  return 'khoanh-lai';
}

const ringOf = g => (g?.type === 'Polygon' ? g.coordinates[0] : g?.type === 'MultiPolygon' ? g.coordinates[0][0] : null);

async function main() {
  const argv = process.argv.slice(2);
  const z = Number((argv.includes('--z') && argv[argv.indexOf('--z') + 1]) || 18);
  const write = !argv.includes('--khong-ghi');
  const text = await fs.readFile(DATA, 'utf8');
  const data = JSON.parse(text);
  // vành gốc: lần chạy trước đã dời thì đo lại từ vành GỐC (tệp .goc.json) — chạy lại không dời chồng
  let goc = null;
  try { goc = JSON.parse(await fs.readFile(GOC, 'utf8')); } catch { /* chưa có */ }
  const all = data.congtrinh;
  if (goc?.congtrinh?.length === all.length) all.forEach((f, i) => { if (f.properties?.lech_da_sua_m) f.geometry = goc.congtrinh[i].geometry; });
  const orig = all.map(f => structuredClone(f.geometry));

  const items = await measure({ z, features: all, log: () => {} });
  const byF = new Map(items.map(it => [it.f, it]));
  const rows = [];
  for (const f of all) {
    const it = byF.get(f), p = f.properties;
    if (!it) continue;
    const v = verdict(it);
    delete p.lech_da_sua_m; delete p.can_khoanh_lai;
    if (v === 'doi') {
      f.geometry = { type: 'Polygon', coordinates: [shiftRingLonLat(ringOf(f.geometry), it.d.dx, it.d.dy)] };
      p.lech_da_sua_m = { dx: it.d.dx, dy: it.d.dy };
    } else if (v === 'khoanh-lai') p.can_khoanh_lai = true;
    rows.push({ f, it, v });
  }
  const conf = items.filter(i => i.ok && i.nhom === 'nha');
  const g = robustShift(conf.map(i => i.d));
  console.log(`đo ${items.length} vành; nhà tin cậy ${conf.length}: trung vị dx ${g.dx} dy ${g.dy} m, tản ${g.spread.toFixed(2)} m`);
  console.log(`dời ${rows.filter(r => r.v === 'doi').length}, giữ ${rows.filter(r => r.v === 'giu').length}, cần khoanh lại ${rows.filter(r => r.v === 'khoanh-lai').length}`);

  // màu mái
  const dec = await makeDecoder();
  const decoded = new Map();
  const getPixel = (ix, iy) => {
    const t = decoded.get(`${Math.floor(ix / TILE)}/${Math.floor(iy / TILE)}`);
    if (!t) return null;
    const x = ix - Math.floor(ix / TILE) * TILE, y = iy - Math.floor(iy / TILE) * TILE, o = (y * t.w + x) * 3;
    return [t.rgb[o], t.rgb[o + 1], t.rgb[o + 2]];
  };
  const colRows = [];
  try {
    for (const { f, v } of rows) {
      const p = f.properties;
      if (p.nhom !== 'nha') continue;
      const ai = p.mau_mai_cu ?? p.mau_mai; // màu AI chọn lúc khoanh (mau_mai_cu do lần lấy mẫu đầu ghi)
      const truoc = p.mau_mai;
      let moi = ai, nguon = NGUON_AI, info = null;
      if (v !== 'khoanh-lai') {
        const ring = ringOf(f.geometry);
        const ringPx = ring.map(([lo, la]) => lonLatToPixel(lo, la, z));
        for (const [tx, ty] of tilesOf(ringPx, 16)) {
          const k = `${tx}/${ty}`;
          if (!decoded.has(k)) { const b = await tileBytes(z, tx, ty); const t = b ? await dec.decode(b) : null; decoded.set(k, t && !isPlaceholder(t) ? t : null); }
        }
        info = roofColorFiltered(ring, z, getPixel, { insetM: 2 });
        if (info) { moi = info.hex; nguon = NGUON_MAU2(z); }
      }
      const next = {};
      for (const [k, val] of Object.entries(p)) {
        if (k === 'mau_mai_cu' || k === 'nguon_mau') continue;
        next[k] = k === 'mau_mai' ? moi : val;
        if (k === 'mau_mai') { next.mau_mai_cu = ai; next.nguon_mau = nguon; }
      }
      f.properties = next;
      colRows.push({ ten: p.ten, v, ai, truoc, moi, info });
    }
  } finally { await dec.close(); }

  const hueOf = h => { const c = fromHex(h); return c ? hueSat(c) : null; };
  const hueChanged = (a, b) => {
    const A = hueOf(a), B = hueOf(b); if (!A || !B) return false;
    let d = Math.abs(A.hue - B.hue); if (d > 180) d = 360 - d;
    return Math.max(A.sat, B.sat) >= 0.15 && d >= 40;
  };
  console.log(`\n${'Tên'.padEnd(46)} quyết định  AI       lần 1    → mới      bóng nền  điểm`);
  for (const r of colRows) console.log(`${String(r.ten).slice(0, 46).padEnd(46)} ${r.v.padEnd(10)}  ${r.ai}  ${r.truoc}  → ${r.moi}  ${String(r.info?.dropShadow ?? '').padStart(4)} ${String(r.info?.dropBleed ?? '').padStart(4)} ${String(r.info?.n ?? '').padStart(5)}${isBlueish(fromHex(r.moi) || [0, 0, 0]) ? '  xanh dương' : ''}`);
  const blue = colRows.filter(r => isBlueish(fromHex(r.moi) || [0, 0, 0]));
  console.log(`\nmái lấy từ ảnh: ${colRows.filter(r => r.v !== 'khoanh-lai').length}; xanh dương: ${blue.length} (${blue.map(r => r.ten).join(', ')})`);
  console.log(`đổi sắc độ rõ (≥ 40°, bão hoà ≥ 0,15) so với lần 1: ${colRows.filter(r => hueChanged(r.truoc, r.moi)).length}`);
  const xb = colRows.find(r => /xanh dương/.test(r.ten));
  if (xb) { const c = fromHex(xb.moi); console.log(`"${xb.ten}": ${xb.moi} (${xb.v}) — B > R + 15: ${c[2] > c[0] + 15 ? 'ĐẠT' : 'KHÔNG'}`); }

  if (write) {
    data.congtrinh = all;
    const out = {};
    for (const [k, v] of Object.entries(data)) {
      out[k] = v;
      if (k === 'nguon') out.lech_ap_dung_m = {
        dx: 0, dy: 0, ngay: new Date().toISOString().slice(0, 10),
        cach: `không dời toàn cục (trung vị nhà tin cậy dx ${g.dx} dy ${g.dy} m, tản ${g.spread.toFixed(1)} m > 3 m — lệch do khoanh từng nhà); ` +
          `dời riêng ${rows.filter(r => r.v === 'doi').length} vành dò tin cậy (properties.lech_da_sua_m), ${rows.filter(r => r.v === 'khoanh-lai').length} vành can_khoanh_lai; ` +
          'vành gốc: src/assets/songkhoai.goc.json; scripts/saban/ap-lech-khoanh.mjs',
      };
    }
    if (!('lech_ap_dung_m' in out)) out.lech_ap_dung_m = { dx: 0, dy: 0 };
    // giữ nguyên định dạng gốc (một dòng): chỉ thay đoạn congtrinh, chèn lech_ap_dung_m sau nguon
    const before = JSON.parse(text);
    let t2 = text;
    if ('lech_ap_dung_m' in before) t2 = t2.replace(`,"lech_ap_dung_m":${JSON.stringify(before.lech_ap_dung_m)}`, '');
    const oldSeg = JSON.stringify(JSON.parse(t2).congtrinh);
    if (!t2.includes(oldSeg)) throw new Error('không tìm thấy đoạn congtrinh nguyên văn — không ghi');
    t2 = t2.replace(oldSeg, () => JSON.stringify(all));
    const nguonSeg = `"nguon":${JSON.stringify(before.nguon)}`;
    if (!t2.includes(nguonSeg)) throw new Error('không tìm thấy "nguon" nguyên văn — không ghi');
    t2 = t2.replace(nguonSeg, () => `${nguonSeg},"lech_ap_dung_m":${JSON.stringify(out.lech_ap_dung_m)}`);
    JSON.parse(t2);
    await fs.writeFile(DATA, t2);
    if (!goc) await fs.writeFile(GOC, JSON.stringify({ ghi_chu: 'Vành GỐC (AI khoanh, trước khi sửa lệch) của src/assets/songkhoai.json → congtrinh, cùng thứ tự. scripts/saban/ap-lech-khoanh.mjs', congtrinh: all.map((f, i) => ({ ten: f.properties.ten, geometry: orig[i] })) }) + '\n');
    console.log(`\nđã ghi ${path.relative(ROOT, DATA)}${goc ? '' : ' + ' + path.relative(ROOT, GOC)}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(e => { console.error('lỗi:', e?.stack ?? e); process.exit(1); });
}
