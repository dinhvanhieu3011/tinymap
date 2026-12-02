// Tự điền trang demo sa bàn: công trình theo lô (mẫu xưởng S/M/L/XL, trạm theo mã lô), cây, cột đèn — CHỈ qua HTTP của máy chủ
// đang chạy (kiểm hợp lệ, rev, nhật ký, chặn Host vẫn áp dụng). Không đọc/ghi data/ trực tiếp.
//   node scripts/saban/auto-fill.mjs --du-an songkhoai [--may-chu http://127.0.0.1:8080] [--cau-hinh scripts/saban/demo-quy-tac.json]
//                                    [--xoa] [--khong-cay] [--khong-den]
// Mọi chỗ đặt do script tạo mang thuocTinh { nguon: 'demo-tu-dong', quyTac }. Mỗi lần chạy: XOÁ các chỗ đặt có nhãn đó trước
// (lô nguyên tử ≤ 500 việc), rồi đặt lại — chỗ đặt không có nhãn (người dùng đặt tay) không bị đụng tới. --xoa: chỉ xoá.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planFill, mergeConfig, splitTagged, featuresOf, NGUON, PART_SEP } from './auto-fill-lib.mjs';
import { buildTreeGlb, buildLampGlb } from './make-demo-models.mjs';
import { splitTemplate, lotSizeOf } from './demo-templates.mjs';
import { densityOf } from '../../src/saban/lots.js';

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
  return { base, get: p => req('GET', p), post: (p, o) => req('POST', p, o) };
}

/** Bảo đảm có mẫu tạm trong thư viện (cùng byte → máy chủ trả mẫu cũ). → Asset. */
async function ensureModel(api, ten, loai, build) {
  const buf = await build();
  const r = await api.post(`/api/mo-hinh?ten=${encodeURIComponent(ten)}&loai=${loai}`, { buf });
  return r.mh;
}

/**
 * Tách các mẫu "cả lô" được dùng (xưởng + lô đặc biệt + sân bóng) thành phần (demo-templates.mjs), tải phần lên thư viện.
 * → Map id mẫu → { parts: Asset[], bbox (khung xếp), cover (m² tính mật độ) }.
 * Khung xếp = khung lô của mẫu theo extras lot_size_m/lot_bbox_m (gốc tây-nam, [0,R]×[−S,0]) nếu có, ngược lại hộp bao mẫu.
 * cover = tổng diện tích đáy các phần 'cong-trinh' (đúng như trang tính mật độ: hợp các khối bao).
 */
async function prepareUnits(api, assets, names, { log, perBuilding = true }) {
  const units = new Map();
  for (const a of assets) {
    if (!names.some(n => a.ten === n || (a.ten.startsWith(n + ' (') && !a.ten.includes(PART_SEP)))) continue;
    const res = await fetch(new URL(`/files/mo-hinh/${a.file}`, api.base));
    if (!res.ok) { log(`  (không tải được tệp mẫu ${a.ten}: HTTP ${res.status} — dùng nguyên mẫu)`); continue; }
    const { meta, parts } = await splitTemplate(Buffer.from(await res.arrayBuffer()), { perBuilding });
    if (!parts.length) { log(`  (không nhận ra cấu trúc khối nhà của ${a.ten} — dùng nguyên mẫu)`); continue; }
    const base = a.ten.replace(/\s*\(.*\)\s*$/, '');
    const up = [];
    for (const p of parts) {
      const ten = `${base}${PART_SEP}${p.ten} (demo)`;
      const r = await api.post(`/api/mo-hinh?ten=${encodeURIComponent(ten)}&loai=${p.loai}`, { buf: p.buf });
      up.push({ ...r.mh, ten: r.mh.ten || ten });
    }
    const ls = lotSizeOf(meta);
    const lotBbox = ls ? { x: ls[0], y: a.bbox.y, z: ls[1], min: [0, a.bbox.min[1], -ls[1]], max: [ls[0], a.bbox.max[1], 0] } : null;
    // hộp bao các phần (không có tấm nền)
    const mn = [0, 1, 2].map(i => Math.min(...up.map(p => p.bbox.min[i]))), mx = [0, 1, 2].map(i => Math.max(...up.map(p => p.bbox.max[i])));
    const partsBbox = { x: mx[0] - mn[0], y: mx[1] - mn[1], z: mx[2] - mn[2], min: mn, max: mx };
    const bld = up.filter(p => p.loai === 'cong-trinh');
    const cover = bld.reduce((s, p) => s + p.bbox.x * p.bbox.z, 0);
    const bn = [0, 1, 2].map(i => Math.min(...bld.map(p => p.bbox.min[i]))), bx = [0, 1, 2].map(i => Math.max(...bld.map(p => p.bbox.max[i])));
    const bldBbox = bld.length ? { x: bx[0] - bn[0], y: bx[1] - bn[1], z: bx[2] - bn[2], min: bn, max: bx } : null;
    units.set(a.id, { parts: up, lotBbox, partsBbox, bldBbox, cover });
    const b = lotBbox ?? partsBbox;
    log(`  ${a.ten}: ${up.length} phần (${up.filter(p => p.loai === 'cong-trinh').length} khối nhà, đáy nhà ${Math.round(cover)} m², khung ${b.x.toFixed(0)}×${b.z.toFixed(0)} m)`);
  }
  return units;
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
          // việc xoá chỉ hợp lệ với chỗ đặt còn tồn tại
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

const pct = v => `${(v * 100).toFixed(1)}%`;

/**
 * Chạy tự điền qua HTTP. → { removed, created, summary, density: { min, avg, max, over: [] }, ms }.
 * opts: { base, duAn, cfg (đã trộn), xoa, cay, den, khaoSat, log }.
 */
export async function runAutoFill({ base, duAn, cfg, xoa = false, cay = true, den = true, khaoSat = [], log = console.log }) {
  const t0 = Date.now();
  const api = client(base);
  const canhPath = `/api/du-an/${encodeURIComponent(duAn)}/canh`;
  let canh = await api.get(canhPath);
  log(`Dự án ${canh.duAn?.ten ?? duAn}: ${canh.lo.length} lô, ${canh.congTrinh.length} chỗ đặt (rev ${canh.revCongTrinh}), ${canh.thuVien.length} mẫu.`);

  // 1. gỡ chỗ đặt có nhãn demo
  const { demo, giu } = splitTagged(canh.congTrinh);
  let rev = canh.revCongTrinh;
  if (demo.length) {
    log(`Xoá ${demo.length} chỗ đặt nhãn ${NGUON} (giữ ${giu.length} chỗ đặt tay)…`);
    rev = await sendBatches(api, duAn, demo.map(id => ({ op: 'xoa', id })), { rev, log, label: 'xoa' });
  } else log(`Không có chỗ đặt nhãn ${NGUON} cũ (giữ ${giu.length} chỗ đặt tay).`);
  if (xoa) return { removed: demo.length, created: 0, summary: null, ms: Date.now() - t0 };

  // 2. mẫu tạm
  const lib = (await api.get('/api/mo-hinh')).mh;
  const alias = new Map();
  if (cay) { const a = await ensureModel(api, cfg.cay.mau, 'cay', buildTreeGlb); alias.set(a.id, cfg.cay.mau); }
  if (den) { const a = await ensureModel(api, cfg.den.mau, 'den', buildLampGlb); alias.set(a.id, cfg.den.mau); }
  let units = new Map();
  if (cfg.tachMau !== false) {
    log('Tách mẫu "cả lô" thành khối nhà + sân (để mật độ tính đúng phần nhà):');
    const names = [...Object.values(cfg.mauXuong || {}), ...Object.values(cfg.loDacBiet || {}), cfg.sanBong?.mau, cfg.tamagawa?.lo ? cfg.tamagawa.mau : null].filter(Boolean);
    units = await prepareUnits(api, lib.filter(a => !a.ten.includes(PART_SEP)), names, { log });
  }
  const lib2 = (await api.get('/api/mo-hinh')).mh;
  // mẫu tạm có thể đã bị đổi tên trong thư viện: tra theo id vừa nhận, gán tên cấu hình
  const assets = lib2.map(a => (alias.has(a.id) ? { ...a, ten: alias.get(a.id) } : a))
    .sort((p, q) => alias.has(q.id) - alias.has(p.id));

  // 3. kế hoạch trên cảnh đã gỡ nhãn demo
  canh = { ...canh, congTrinh: giu };
  const t1 = Date.now();
  const plan = planFill(canh, assets, cfg, { cay, den, khaoSat, units });
  log(`Lập kế hoạch: ${plan.items.length} chỗ đặt trong ${((Date.now() - t1) / 1000).toFixed(1)} s.`);

  // 4. ghi
  rev = await sendBatches(api, duAn, plan.items, { rev, log, label: 'them' });

  // 5. kiểm mật độ sau khi ghi (đọc lại máy chủ)
  const after = await api.get(canhPath);
  const amap = new Map(after.thuVien.map(a => [a.id, a]));
  const blds = after.congTrinh.filter(c => amap.get(c.moHinh)?.loai === 'cong-trinh');
  const dens = [];
  const over = [], overTay = [];
  const indIds = new Set(plan.industrial.map(l => l.id));
  for (const lot of after.lo) {
    const isInd = indIds.has(lot.id);
    const mine = blds.filter(c => c.lo?.includes(lot.id));
    if (!isInd && !mine.length) continue;
    const ll = plan.localLots.find(l => l.id === lot.id);
    let d;
    try { d = densityOf(lot, ll, mine, amap, plan.proj); } catch (e) { log(`  (không tính được mật độ ${lot.ma}: ${e.message})`); continue; }
    if (isInd) dens.push({ ma: lot.ma, matDo: d.matDo });
    if (d.vuot) {
      // vượt vì riêng chỗ đặt demo, hay do công trình đặt tay của người dùng?
      const demoOnly = densityOf(lot, ll, mine.filter(c => c.thuocTinh?.nguon === NGUON), amap, plan.proj);
      (demoOnly.vuot ? over : overTay).push(`${lot.ma} ${pct(d.matDo)}`);
    }
  }
  const built = dens.filter(d => d.matDo > 0);
  const density = {
    min: built.length ? Math.min(...built.map(d => d.matDo)) : 0,
    max: built.length ? Math.max(...built.map(d => d.matDo)) : 0,
    avg: built.length ? built.reduce((s, d) => s + d.matDo, 0) / built.length : 0,
    over, overTay, lots: dens,
  };
  const s = plan.summary;
  const created = plan.items.length;
  log('\n===== TÓM TẮT TỰ ĐIỀN =====');
  for (const [ten, n] of Object.entries(s.mau).sort()) log(`  ${ten.padEnd(32)} ${String(n).padStart(5)}`);
  log(`  ${'Công trình (tổng)'.padEnd(32)} ${String(s.congTrinh).padStart(5)}${s.bienThe ? `  (xưởng đủ lô ${s.bienThe['du-lo']}, chỉ khối nhà ${s.bienThe.gon}, chỉ nhà xưởng ${s.bienThe['nha-xuong']});${s.choDat} chỗ đặt khối/phần` : ''}`);
  log(`  ${'Cây (đường / lô xanh / viền lô)'.padEnd(32)} ${String(s.cay.duong + s.cay.loXanh + s.cay.vienLo).padStart(5)}  (${s.cay.duong} / ${s.cay.loXanh} / ${s.cay.vienLo}${s.cay.tia ? `; tỉa ${s.cay.tia} vì vượt trần` : ''})`);
  log(`  ${'Cột đèn'.padEnd(32)} ${String(s.den).padStart(5)}`);
  log(`  ${'Tổng chỗ đặt mới'.padEnd(32)} ${String(created).padStart(5)}  (đã xoá ${demo.length} cũ; giữ ${giu.length} đặt tay)`);
  log(`  Mật độ lô công nghiệp có xưởng (${built.length}/${plan.industrial.length}): min ${pct(density.min)}, tb ${pct(density.avg)}, max ${pct(density.max)}`);
  log(`  Lô vượt chỉ tiêu mật độ do chỗ đặt demo: ${over.length ? over.join(', ') : 'không có'}`);
  if (overTay.length) log(`  Lô vượt chỉ tiêu do công trình ĐẶT TAY (không do script, không đụng tới): ${overTay.join(', ')}`);
  log(`  Tam giác ước tính (công trình): ${s.tam.toLocaleString('vi-VN')}`);
  if (s.chuaCoMau.length) log(`  Lô chưa có mẫu (để trống): ${s.chuaCoMau.join(', ')}`);
  if (s.boQua.length) {
    log(`  Bỏ qua ${s.boQua.length}:`);
    for (const b of s.boQua) log(`    - ${b.ma}: ${b.lyDo}`);
  }
  log(`  Thời gian: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return { removed: demo.length, created, summary: s, density, ms: Date.now() - t0, rev };
}

function parseArgs(argv) {
  const o = { mayChu: 'http://127.0.0.1:8080', cauHinh: path.join(ROOT, 'scripts/saban/demo-quy-tac.json'), xoa: false, cay: true, den: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--du-an') o.duAn = argv[++i];
    else if (a === '--may-chu') o.mayChu = argv[++i];
    else if (a === '--cau-hinh') o.cauHinh = argv[++i];
    else if (a === '--xoa') o.xoa = true;
    else if (a === '--khong-cay') o.cay = false;
    else if (a === '--khong-den') o.den = false;
    else throw new Error(`tham số lạ: ${a}`);
  }
  if (!o.duAn) throw new Error('thiếu --du-an <mã>');
  return o;
}

async function readKhaoSat(rel) {
  if (!rel) return [];
  try {
    const j = JSON.parse(await fs.readFile(path.resolve(ROOT, rel), 'utf8'));
    return featuresOf(j.congtrinh).filter(f => f.properties?.loai === 'san_bong');
  } catch { return []; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const o = parseArgs(process.argv.slice(2));
    let user = {};
    try { user = JSON.parse(await fs.readFile(o.cauHinh, 'utf8')); } catch (e) {
      if (e.code !== 'ENOENT') throw new Error(`không đọc được cấu hình ${o.cauHinh}: ${e.message}`);
      console.log(`(không có ${o.cauHinh}: dùng quy tắc mặc định)`);
    }
    const cfg = mergeConfig(user);
    await runAutoFill({ base: o.mayChu, duAn: o.duAn, cfg, xoa: o.xoa, cay: o.cay, den: o.den, khaoSat: await readKhaoSat(cfg.sanBong?.khaoSat) });
  } catch (e) {
    if (e?.cause?.code === 'ECONNREFUSED') console.error('lỗi: không kết nối được máy chủ — chạy `npm start` trước (hoặc --may-chu <địa chỉ>).');
    else console.error('lỗi:', e?.message ?? e);
    process.exit(1);
  }
}
