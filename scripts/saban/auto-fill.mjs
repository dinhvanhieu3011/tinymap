// Tự điền trang demo sa bàn (đợt 3): MẪU GLB CỦA CHỦ DỰ ÁN KHỚP THEO LÔ. CHỈ qua HTTP của máy chủ đang chạy (kiểm hợp lệ, rev,
// nhật ký, chặn Host vẫn áp dụng). Không đọc/ghi data/ trực tiếp.
//   node scripts/saban/auto-fill.mjs --du-an songkhoai [--may-chu http://127.0.0.1:8080] [--xoa] [--don-thu-vien]
//
// Cảnh của trang do bộ dựng OSM-app vẽ (src/saban/scene.js): đường, cây, đèn, xe, xưởng ước tính và công trình KHẢO SÁT (khoanh
// từ ảnh — src/assets/songkhoai.json). Script này chỉ đặt mô hình GLB "thay lô":
//   - lô đặc biệt (CC-01 nhà điều hành, HT-* trạm, HC-02 trạm bơm nếu vừa) và lô CN KHÔNG có dữ liệu khảo sát (mẫu xưởng theo hạng
//     S/M/L/XL, không vừa thì hạng nhỏ hơn); sân bóng ở lô cây xanh công cộng lớn nhất vừa sân;
//   - mỗi lô MỘT GLB riêng (scripts/saban/fit-template.mjs): lõi mẫu giữ nguyên, sân/rào/cây cắt theo lô, mặt tiền ra đường;
//     tải lên thư viện "<tên mẫu> — <mã lô>" (loai cong-trinh), đặt MỘT chỗ ở tâm lô (xoay 0, tiLe 1 — hướng/tỉ lệ đã nướng vào GLB).
//   - lô CN và CC-01: GLB có thêm `site/internal_road` — đường vòng quanh nhà trong rào (src/saban/duong-noi-bo.js), rộng theo hạng;
//   - lô CN CÓ khảo sát: không GLB (bộ dựng vẽ từ dữ liệu khảo sát). Không đặt cây/đèn GLB (bộ dựng tự vẽ).
// Mọi chỗ đặt mang thuocTinh { nguon: 'demo-tu-dong', quyTac, thayLo: true, lo, mau_goc, xoay_mau, tiLe_mau, day (đáy lõi) }.
// Thứ tự: (1) xoá chỗ đặt có nhãn; (2) --don-thu-vien: xoá mẫu do script tạo ("… (demo)", "… — <mã lô>") không được chỗ đặt TAY
// nào dùng (13 mẫu gốc và mẫu của chỗ đặt tay giữ nguyên); (3) khớp + tải + đặt. Chạy lại cho kết quả y hệt (tất định).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitTagged, featuresOf, roadLines, NGUON } from './auto-fill-lib.mjs';
import { planFitJobs, assetByName, fittedName, isGeneratedName, ringsToAttr } from './fit-template-lib.mjs';
import { fitTemplateGlb } from './fit-template.mjs';
import { ringWidthOf } from '../../src/saban/duong-noi-bo.js';
import { makeEllipsoidProjection } from '../../src/saban/proj.js';
import { lotToLocal, lotAt } from '../../src/saban/lots.js';
import { ringArea, cleanRing, ringCentroid } from '../../src/geo.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const BATCH = 500;

export class HttpErr extends Error {
  constructor(status, body) { super(`HTTP ${status}: ${body?.loi ?? JSON.stringify(body)}`); this.status = status; this.body = body; }
}

function client(base) {
  const url = p => new URL(p, base).toString();
  async function req(method, p, { json, buf, type } = {}) {
    const headers = {};
    let body;
    if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    if (buf) { headers['Content-Type'] = type || 'model/gltf-binary'; body = buf; }
    const r = await fetch(url(p), { method, headers, body });
    const text = await r.text();
    let out = null;
    try { out = text ? JSON.parse(text) : null; } catch { out = { loi: text.slice(0, 200) }; }
    if (!r.ok) throw new HttpErr(r.status, out);
    return out;
  }
  return { base, get: p => req('GET', p), post: (p, o) => req('POST', p, o), del: p => req('DELETE', p) };
}

async function upload(api, ten, loai, buf) {
  const r = await api.post(`/api/mo-hinh?ten=${encodeURIComponent(ten)}&loai=${loai}`, { buf });
  return { ...r.mh, ten: r.mh.ten || ten };
}

/** Gửi các việc theo lô ≤ 500, giữ rev; 409 → đọc lại rev (GET /canh) và thử lại tối đa 5 lần. */
async function sendBatches(api, duAn, viec, { rev, log, label }) {
  let done = 0;
  for (let i = 0; i < viec.length; i += BATCH) {
    const chunk = viec.slice(i, i + BATCH);
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await api.post(`/api/du-an/${encodeURIComponent(duAn)}/cong-trinh/lo-loat`, { json: { rev, viec: chunk } });
        rev = r.rev;
        break;
      } catch (e) {
        if (e.status !== 409 || attempt >= 5) throw e;
        const c = await api.get(`/api/du-an/${encodeURIComponent(duAn)}/canh`);
        log(`  409 (rev cũ ${rev}) → rev mới ${c.revCongTrinh}, thử lại`);
        if (label === 'xoa') {
          const ids = new Set((c.congTrinh || []).map(x => x.id));
          chunk.splice(0, chunk.length, ...chunk.filter(v => ids.has(v.id)));
          if (!chunk.length) { rev = c.revCongTrinh; break; }
        }
        rev = c.revCongTrinh;
      }
    }
    done += chunk.length;
    log(`  ${label}: ${done}/${viec.length}`);
  }
  return rev;
}

/**
 * Mẫu do script tạo được phép xoá: tên "(demo)" hoặc "… — <mã lô>", không thuộc `giuTen`, KHÔNG có chỗ đặt không nhãn nào (ở mọi
 * dự án) trỏ tới. Mẫu gốc (tên khác) không bao giờ bị chọn. Thuần — test được. → mảng Asset.
 */
export function demoModelsToRemove(lib, untagged, giuTen = []) {
  const used = new Set(untagged.map(c => c.moHinh));
  const keep = new Set(giuTen);
  return lib.filter(a => isGeneratedName(a.ten) && !keep.has(a.ten) && !used.has(a.id));
}

async function cleanLibrary(api, { log, giuTen = [] }) {
  const projects = await api.get('/api/du-an');
  const untagged = [];
  for (const p of projects || []) {
    const c = await api.get(`/api/du-an/${encodeURIComponent(p.id)}/canh`);
    untagged.push(...(c.congTrinh || []).filter(ct => ct?.thuocTinh?.nguon !== NGUON));
  }
  let lib = await api.get('/api/mo-hinh');
  const del = demoModelsToRemove(lib.mh, untagged, giuTen);
  log(`Dọn thư viện: ${del.length} mẫu do script tạo không còn dùng (thư viện ${lib.mh.length} mẫu).`);
  let n = 0;
  for (const a of del) {
    for (let attempt = 0; ; attempt++) {
      try { await api.del(`/api/mo-hinh/${encodeURIComponent(a.id)}?rev=${lib.rev}&ca-cho-dat=1`); n++; break; } catch (e) {
        if (e.status === 404) break;
        if (e.status !== 409 || attempt >= 5) throw e;
      } finally { lib = await api.get('/api/mo-hinh'); }
    }
  }
  return n;
}

/** thuocTinh.day: đáy các khối lõi (≤ 3000 ký tự — thuocTinh tối đa 4 KB): bỏ khối nhỏ nhất tới khi vừa. */
function dayAttr(rings, origin) {
  let rs = rings.slice().sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)));
  let s = ringsToAttr(rs, origin);
  while (s.length > 3000 && rs.length > 1) { rs = rs.slice(0, -1); s = ringsToAttr(rs, origin); }
  return s.length > 3000 ? '' : s;
}

const fmt = v => (Math.round(v * 10) / 10).toFixed(1);

/** Lô có công trình khảo sát (mã lô theo vị trí tâm nhà; nhóm 'nha'). */
export function surveyedLotsOf(features, localLots, lots, proj) {
  const out = new Set();
  for (const f of features || []) {
    if (f.properties?.nhom !== 'nha') continue;
    const g = f.geometry, ring = g?.type === 'Polygon' ? g.coordinates[0] : g?.type === 'MultiPolygon' ? g.coordinates[0][0] : null;
    if (!ring) continue;
    const c = ringCentroid(cleanRing(ring.map(q => proj.toXY(q[0], q[1]))));
    const id = lotAt(c[0], c[1], localLots);
    const ma = id ? lots.find(l => l.id === id)?.ma : null;
    if (ma) out.add(String(ma));
    else if (f.properties?.lo) out.add(String(f.properties.lo));
  }
  return out;
}

/**
 * Chạy tự điền qua HTTP. → { removed, created, deletedModels, libBefore, libAfter, fitted: [...], skipped: [...], ms, rev }.
 * opts: { base, duAn, xoa, donThuVien, khaoSat (GeoJSON features khảo sát), log, fetchTemplate? (tên → Buffer, mặc định tải từ máy chủ) }.
 */
export async function runAutoFill({ base, duAn, xoa = false, donThuVien = false, khaoSat = [], log = console.log }) {
  const t0 = Date.now();
  const api = client(base);
  const canhPath = `/api/du-an/${encodeURIComponent(duAn)}/canh`;
  let canh = await api.get(canhPath);
  const libBefore = canh.thuVien.length;
  log(`Dự án ${canh.duAn?.ten ?? duAn}: ${canh.lo.length} lô, ${canh.congTrinh.length} chỗ đặt (rev ${canh.revCongTrinh}), ${libBefore} mẫu.`);

  // 1. gỡ chỗ đặt có nhãn demo
  const { demo, giu } = splitTagged(canh.congTrinh);
  let rev = canh.revCongTrinh;
  if (demo.length) {
    log(`Xoá ${demo.length} chỗ đặt nhãn ${NGUON} (giữ ${giu.length} chỗ đặt tay)…`);
    rev = await sendBatches(api, duAn, demo.map(id => ({ op: 'xoa', id })), { rev, log, label: 'xoa' });
  } else log(`Không có chỗ đặt nhãn ${NGUON} cũ (giữ ${giu.length} chỗ đặt tay).`);

  // 2. dọn mẫu do script tạo
  let deletedModels = 0;
  if (donThuVien) deletedModels = await cleanLibrary(api, { log });
  if (xoa) {
    const libAfter = (await api.get('/api/mo-hinh')).mh.length;
    return { removed: demo.length, created: 0, deletedModels, libBefore, libAfter, fitted: [], skipped: [], ms: Date.now() - t0 };
  }

  // 3. kế hoạch
  const lib = (await api.get('/api/mo-hinh')).mh;
  const assets = new Map(lib.map(a => [a.id, a]));
  const proj = makeEllipsoidProjection(canh.duAn.goc.lat, canh.duAn.goc.lon);
  const localLots = canh.lo.map(l => lotToLocal(l, proj));
  const llById = new Map(localLots.map(l => [l.id, l]));
  const roads = roadLines(canh.nen, proj, { rongMacDinh: 12, heSoLoGioi: 1, rongMin: 6, rongMax: 120 });
  const surveyedLots = surveyedLotsOf(khaoSat, localLots, canh.lo, proj);
  const occupied = new Set();
  for (const ct of giu) {
    if (ct.trangThai === 'cho-dat' || assets.get(ct.moHinh)?.loai !== 'cong-trinh') continue;
    for (const id of ct.lo || []) { const ma = canh.lo.find(l => l.id === id)?.ma; if (ma) occupied.add(String(ma)); }
  }
  const lotArea = l => { const ll = llById.get(l.id); return ll ? ll.rings.reduce((s, p) => s + Math.abs(ringArea(p[0])), 0) : 0; };
  const { jobs, skipped } = planFitJobs(canh.lo, { surveyedLots, occupied, lotArea });
  log(`Kế hoạch: ${jobs.filter(j => j.kind !== 'san-bong').length} lô cần mẫu khớp lô (+ dò sân bóng); lô CN có khảo sát (dựng từ khảo sát): ${[...surveyedLots].filter(m => /^CN-/.test(m)).sort().join(', ') || 'không'}.`);

  // 4. khớp từng lô
  const tplCache = new Map();
  const template = async a => {
    if (!tplCache.has(a.file)) {
      const r = await fetch(new URL(`/files/mo-hinh/${a.file}`, base));
      if (!r.ok) throw new Error(`không tải được tệp mẫu ${a.ten}: HTTP ${r.status}`);
      tplCache.set(a.file, Buffer.from(await r.arrayBuffer()));
    }
    return tplCache.get(a.file);
  };
  const fitted = [], viec = [];
  let pitchDone = false, bytes = 0;
  for (const job of jobs) {
    if (job.kind === 'san-bong' && pitchDone) continue;
    const ll = llById.get(job.lotId);
    if (!ll?.rings.length) { skipped.push({ ma: job.ma, lyDo: 'lô rỗng' }); continue; }
    let part = ll.rings[0];
    for (const p of ll.rings) if (Math.abs(ringArea(p[0])) > Math.abs(ringArea(part[0]))) part = p;
    const reasons = [];
    let done = null;
    for (let k = 0; k < job.tries.length; k++) {
      const a = assetByName(lib, job.tries[k]);
      if (!a) { reasons.push(`không có mẫu "${job.tries[k]}" trong thư viện`); continue; }
      // xưởng: chỉ mẫu cuối (nhỏ nhất) được thu nhỏ đều; trước đó thử mẫu nhỏ hơn
      // đường nội bộ: lô CN (mẫu xưởng) và CC (nhà điều hành) — không cho trạm HT/HC, sân bóng
      const duongNoiBo = job.kind === 'xuong' || /^CC-/.test(job.ma) ? ringWidthOf(job.ma) : 0;
      const r = await fitTemplateGlb(await template(a), { ma: job.ma, rings: part }, roads, { mauGoc: a.ten, noScale: job.kind === 'xuong' && k < job.tries.length - 1, duongNoiBo });
      if (!r.ok) { reasons.push(`${a.ten}: ${r.lyDo}`); continue; }
      done = { a, r };
      break;
    }
    if (!done) {
      if (job.kind !== 'san-bong') skipped.push({ ma: job.ma, lyDo: reasons.join('; ') || 'không khớp được' });
      continue;
    }
    const { a, r } = done;
    bytes += r.buf.length;
    const up = await upload(api, fittedName(a.ten, job.ma), 'cong-trinh', r.buf);
    const [lon, lat] = proj.toLL(r.origin[0], r.origin[1]);
    const quyTac = job.kind === 'xuong' ? `khop-lo:${/Xưởng mẫu (\w+)/.exec(a.ten)?.[1] ?? 'xuong'}` : job.kind === 'san-bong' ? `san-bong:${job.ma}` : `lo-dac-biet:${job.ma}`;
    viec.push({
      // z = đáy thấp nhất của mẫu (ao lắng, phao bơm âm dưới mặt đất): lớp công trình nâng mẫu theo bbox.min.y, z bù lại để mặt
      // đất của mẫu (y = 0) nằm đúng mặt đất sa bàn
      op: 'them', moHinh: up.id, ten: up.ten, lon, lat, z: Math.min(0, Math.round((up.bbox?.min?.[1] ?? 0) * 100) / 100) + 0, xoay: 0, tiLe: 1, lo: [job.lotId],
      thuocTinh: {
        nguon: NGUON, quyTac, thayLo: true, lo: job.ma, mau_goc: a.ten, xoay_mau: Math.round(r.extras.xoay * 10) / 10, tiLe_mau: r.extras.tiLe,
        bo_nha: r.bo.nha.join(', ') || '—', bo_cay: r.bo.cay, cay_moi: r.extras.cay_moi, day: dayAttr(r.coreRings, r.origin),
      },
    });
    fitted.push({ ma: job.ma, kind: job.kind, mau: a.ten, duong: r.extras.duong_noi_bo || null, xoay: r.extras.xoay, tiLe: r.extras.tiLe, roadDist: r.fit.roadDist, boNha: r.bo.nha, boTuong: r.bo.tuong, boKhac: r.bo.khac, boCay: r.bo.cay, cayMoi: r.extras.cay_moi, coreNames: r.keptCore, kb: Math.round(r.buf.length / 1024), modelId: up.id });
    if (job.kind === 'san-bong') pitchDone = true;
  }
  if (!pitchDone && jobs.some(j => j.kind === 'san-bong')) skipped.push({ ma: '(sân bóng)', lyDo: 'không lô cây xanh công cộng nào vừa sân' });
  log(`  ${fitted.length} GLB khớp lô (${(bytes / 1024 / 1024).toFixed(1)} MB).`);

  // 5. ghi
  rev = await sendBatches(api, duAn, viec, { rev, log, label: 'them' });
  const libAfter = (await api.get('/api/mo-hinh')).mh.length;

  log('\n===== TÓM TẮT TỰ ĐIỀN (mẫu khớp lô) =====');
  log(`  ${'Lô'.padEnd(9)} ${'Mẫu'.padEnd(28)} xoay°   tỉ lệ  bỏ (nhà | tường | khác | cây)  + cây rào`);
  for (const f of fitted) log(`  ${f.ma.padEnd(9)} ${f.mau.slice(0, 28).padEnd(28)} ${fmt(f.xoay).padStart(5)}  ${String(f.tiLe).padStart(5)}  ${f.boNha.join(',') || '—'} | ${f.boTuong.join(',') || '—'} | ${f.boKhac.join(',') || '—'} | ${f.boCay}  +${f.cayMoi}`);
  const dn = fitted.filter(f => f.duong);
  if (dn.length) {
    const c = k => dn.filter(f => f.duong.kieu === k && (k !== 'vong' || !f.duong.giam)).length;
    log(`  Đường nội bộ: ${dn.length} lô — vòng ${c('vong')}, vòng hẹp ${dn.filter(f => f.duong.kieu === 'vong' && f.duong.giam).length}, chữ U ${c('chu-U')}, chỉ cổng ${c('cong')}, không ${dn.filter(f => !f.duong.kieu).length}`);
    for (const f of dn) if (f.duong.kieu !== 'vong' || f.duong.giam) log(`    - ${f.ma}: ${f.duong.kieu || 'không'} ${f.duong.rong_m} m — ${f.duong.lyDo || ''}`);
  }
  if (skipped.length) { log(`  Bỏ qua ${skipped.length}:`); for (const b of skipped) log(`    - ${b.ma}: ${b.lyDo}`); }
  log(`  Lô CN dựng từ khảo sát (không GLB): ${[...surveyedLots].filter(m => /^CN-/.test(m)).length}`);
  log(`  Tổng chỗ đặt mới: ${viec.length} (đã xoá ${demo.length} cũ; giữ ${giu.length} đặt tay)`);
  log(`  Thư viện: ${libBefore} → ${libAfter} mẫu${donThuVien ? ` (xoá ${deletedModels} mẫu do script tạo)` : ''}`);
  log(`  Thời gian: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return { removed: demo.length, created: viec.length, deletedModels, libBefore, libAfter, fitted, skipped, surveyedLots: [...surveyedLots], ms: Date.now() - t0, rev };
}

function parseArgs(argv) {
  const o = { mayChu: 'http://127.0.0.1:8080', xoa: false, donThuVien: false, khaoSat: path.join(ROOT, 'src/assets/songkhoai.json') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--du-an') o.duAn = argv[++i];
    else if (a === '--may-chu') o.mayChu = argv[++i];
    else if (a === '--xoa') o.xoa = true;
    else if (a === '--don-thu-vien') o.donThuVien = true;
    else if (a === '--khao-sat') o.khaoSat = argv[++i];
    else if (a === '--cau-hinh' || a === '--den' || a === '--khong-den' || a === '--khong-cay') { if (a === '--cau-hinh') i++; console.log(`(bỏ qua ${a}: đợt 3 không đặt cây/đèn GLB — bộ dựng cảnh tự vẽ)`); }
    else throw new Error(`tham số lạ: ${a}`);
  }
  if (!o.duAn) throw new Error('thiếu --du-an <mã>');
  return o;
}

/** Công trình khảo sát (GeoJSON features) từ tệp JSON có khoá congtrinh (src/assets/songkhoai.json) hoặc FeatureCollection. */
export async function readKhaoSat(file) {
  if (!file) return [];
  try { const j = JSON.parse(await fs.readFile(file, 'utf8')); return featuresOf(j.congtrinh ?? j); } catch { return []; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const o = parseArgs(process.argv.slice(2));
    await runAutoFill({ base: o.mayChu, duAn: o.duAn, xoa: o.xoa, donThuVien: o.donThuVien, khaoSat: o.duAn === 'songkhoai' ? await readKhaoSat(o.khaoSat) : [] });
  } catch (e) {
    if (e?.cause?.code === 'ECONNREFUSED') console.error('lỗi: không kết nối được máy chủ — chạy `npm start` trước (hoặc --may-chu <địa chỉ>).');
    else console.error('lỗi:', e?.message ?? e);
    process.exit(1);
  }
}
