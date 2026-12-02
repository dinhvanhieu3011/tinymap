// Tự điền trang demo sa bàn: MỘT khối nhà theo hình lô cho mỗi lô CN-*/CC-* (GLB đùn riêng từng lô), mẫu thật cho lô đặc biệt
// (trạm, nhà điều hành, sân bóng — thu nhỏ đều cho vừa lô), cây; cột đèn chỉ khi --den. CHỈ qua HTTP của máy chủ đang chạy
// (kiểm hợp lệ, rev, nhật ký, chặn Host vẫn áp dụng). Không đọc/ghi data/ trực tiếp.
//   node scripts/saban/auto-fill.mjs --du-an songkhoai [--may-chu http://127.0.0.1:8080] [--cau-hinh scripts/saban/demo-quy-tac.json]
//                                    [--xoa] [--don-thu-vien] [--khong-cay] [--den]
// Mọi chỗ đặt do script tạo mang thuocTinh { nguon: 'demo-tu-dong', quyTac }. Thứ tự mỗi lần chạy:
//   (1) xoá chỗ đặt có nhãn đó (lô nguyên tử ≤ 500 việc) — chỗ đặt không nhãn (người dùng đặt tay) không bị đụng;
//   (2) --don-thu-vien: xoá khỏi thư viện các mẫu tên kết thúc "(demo)" KHÔNG được chỗ đặt không nhãn nào dùng (trừ mẫu cây/đèn
//       tạm và các khối "Khối xưởng … (demo)" sẽ dùng lại) — DELETE /api/mo-hinh/:id?ca-cho-dat=1;
//   (3) tải GLB khối từng lô + đặt; (4) mẫu thật lô đặc biệt; (5) cây; (6) đèn (--den).
// --xoa: chỉ bước (1) (và (2) nếu kèm --don-thu-vien).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planFill, mergeConfig, splitTagged, featuresOf, blockItem, blockName, NGUON, PART_SEP } from './auto-fill-lib.mjs';
import { buildTreeGlb, buildLampGlb, buildBlockGlb, TREE_NAME, LAMP_NAME } from './make-demo-models.mjs';
import { splitTemplate } from './demo-templates.mjs';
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
  return { base, get: p => req('GET', p), post: (p, o) => req('POST', p, o), del: p => req('DELETE', p) };
}

/** Tải GLB lên thư viện (cùng byte → máy chủ trả mẫu cũ). → Asset. */
async function upload(api, ten, loai, buf) {
  const r = await api.post(`/api/mo-hinh?ten=${encodeURIComponent(ten)}&loai=${loai}`, { buf });
  return { ...r.mh, ten: r.mh.ten || ten };
}

/**
 * Mẫu thật "cả lô" dùng ở lô đặc biệt/sân bóng → tách phần (bỏ tấm nền `ground` tràn lô, mỗi khối nhà một phần 'cong-trinh'
 * để mật độ tính đúng phần nhà). → Map id mẫu → { parts, partsBbox, cover }.
 */
async function prepareUnits(api, assets, names, { log }) {
  const units = new Map();
  for (const a of assets) {
    if (!names.some(n => a.ten === n || (a.ten.startsWith(n + ' (') && !a.ten.includes(PART_SEP)))) continue;
    const res = await fetch(new URL(`/files/mo-hinh/${a.file}`, api.base));
    if (!res.ok) { log(`  (không tải được tệp mẫu ${a.ten}: HTTP ${res.status} — dùng nguyên mẫu)`); continue; }
    const { parts } = await splitTemplate(Buffer.from(await res.arrayBuffer()), { perBuilding: true });
    if (!parts.length) { log(`  (không nhận ra cấu trúc khối nhà của ${a.ten} — dùng nguyên mẫu)`); continue; }
    const base = a.ten.replace(/\s*\(.*\)\s*$/, '');
    const up = [];
    for (const p of parts) up.push(await upload(api, `${base}${PART_SEP}${p.ten} (demo)`, p.loai, p.buf));
    const mn = [0, 1, 2].map(i => Math.min(...up.map(p => p.bbox.min[i]))), mx = [0, 1, 2].map(i => Math.max(...up.map(p => p.bbox.max[i])));
    const partsBbox = { x: mx[0] - mn[0], y: mx[1] - mn[1], z: mx[2] - mn[2], min: mn, max: mx };
    const cover = up.filter(p => p.loai === 'cong-trinh').reduce((s, p) => s + p.bbox.x * p.bbox.z, 0);
    units.set(a.id, { parts: up, partsBbox, cover });
    log(`  ${a.ten}: ${up.length} phần (khung ${partsBbox.x.toFixed(0)}×${partsBbox.z.toFixed(0)} m)`);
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
 * Mẫu "(demo)" được phép xoá khỏi thư viện: tên kết thúc "(demo)", không thuộc `giuTen`, KHÔNG có chỗ đặt không nhãn nào (ở mọi dự án
 * đã biết) trỏ tới. Thuần — test được. → mảng Asset.
 */
export function demoModelsToRemove(lib, untagged, giuTen = []) {
  const used = new Set(untagged.map(c => c.moHinh));
  const keep = new Set(giuTen);
  return lib.filter(a => /\(demo\)\s*$/.test(a.ten || '') && !keep.has(a.ten) && !used.has(a.id));
}

/** (2) dọn thư viện. Mẫu dùng bởi chỗ đặt không nhãn ở BẤT KỲ dự án nào thì giữ. → số mẫu đã xoá. */
async function cleanLibrary(api, { log, giuTen }) {
  const projects = await api.get('/api/du-an');
  const untagged = [];
  for (const p of projects || []) {
    const c = await api.get(`/api/du-an/${encodeURIComponent(p.id)}/canh`);
    untagged.push(...(c.congTrinh || []).filter(ct => ct?.thuocTinh?.nguon !== NGUON));
  }
  let lib = await api.get('/api/mo-hinh');
  const del = demoModelsToRemove(lib.mh, untagged, giuTen);
  log(`Dọn thư viện: ${del.length} mẫu "(demo)" không còn dùng (thư viện ${lib.mh.length} mẫu).`);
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

const pct = v => `${(v * 100).toFixed(1)}%`;

/**
 * Chạy tự điền qua HTTP. → { removed, created, deletedModels, libBefore, libAfter, summary, blocks, density, ms, rev }.
 * opts: { base, duAn, cfg (đã trộn), xoa, donThuVien, cay, den, khaoSat, log }.
 */
export async function runAutoFill({ base, duAn, cfg, xoa = false, donThuVien = false, cay = true, den = false, khaoSat = [], log = console.log }) {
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

  // 2. dọn mẫu "(demo)" cũ (phần tách của xưởng mẫu, khối cũ…) — giữ mẫu cây/đèn tạm
  let deletedModels = 0;
  if (donThuVien) deletedModels = await cleanLibrary(api, { log, giuTen: [cfg.cay?.mau ?? TREE_NAME, cfg.den?.mau ?? LAMP_NAME] });
  if (xoa) {
    const libAfter = (await api.get('/api/mo-hinh')).mh.length;
    return { removed: demo.length, created: 0, deletedModels, libBefore, libAfter, summary: null, ms: Date.now() - t0 };
  }

  // mẫu tạm + tách mẫu thật của lô đặc biệt
  const lib = (await api.get('/api/mo-hinh')).mh;
  const alias = new Map();
  if (cay) { const a = await upload(api, cfg.cay.mau, 'cay', await buildTreeGlb()); alias.set(a.id, cfg.cay.mau); }
  if (den) { const a = await upload(api, cfg.den.mau, 'den', await buildLampGlb()); alias.set(a.id, cfg.den.mau); }
  log('Tách mẫu thật của lô đặc biệt (bỏ tấm nền, mỗi khối nhà một phần):');
  const names = [...Object.values(cfg.loDacBiet || {}), cfg.sanBong?.mau].filter(Boolean);
  const units = await prepareUnits(api, lib.filter(a => !a.ten.includes(PART_SEP) && !/\(demo\)\s*$/.test(a.ten)), names, { log });
  const lib2 = (await api.get('/api/mo-hinh')).mh;
  const assets = lib2.map(a => (alias.has(a.id) ? { ...a, ten: alias.get(a.id) } : a))
    .sort((p, q) => alias.has(q.id) - alias.has(p.id));

  // kế hoạch trên cảnh đã gỡ nhãn demo
  canh = { ...canh, congTrinh: giu };
  const t1 = Date.now();
  const plan = planFill(canh, assets, cfg, { cay, den, khaoSat, units });
  log(`Lập kế hoạch: ${plan.blocks.length} khối theo hình lô + ${plan.items.length} chỗ đặt khác trong ${((Date.now() - t1) / 1000).toFixed(1)} s.`);

  // 3. GLB khối từng lô
  const tB = Date.now();
  const blockItems = [];
  let bytes = 0;
  for (const b of plan.blocks) {
    const buf = await buildBlockGlb({ ring: b.ring, height: b.height, origin: b.origin, ma: b.ma, extras: { lo: b.ma, cao_m: b.height, mat_do_pct: Math.round(b.coverage * 1000) / 10, nguon: NGUON } });
    bytes += buf.length;
    const a = await upload(api, blockName(b.ma), 'cong-trinh', buf);
    blockItems.push(blockItem(b, a, plan.proj));
  }
  log(`  ${plan.blocks.length} GLB khối (${(bytes / 1024).toFixed(0)} KB, ${((Date.now() - tB) / 1000).toFixed(1)} s)`);

  // 4–6. ghi: khối, mẫu đặc biệt, cây, đèn
  const all = [...blockItems, ...plan.items];
  rev = await sendBatches(api, duAn, all, { rev, log, label: 'them' });

  // kiểm mật độ sau khi ghi (đọc lại máy chủ)
  const after = await api.get(canhPath);
  const amap = new Map(after.thuVien.map(a => [a.id, a]));
  const blds = after.congTrinh.filter(c => amap.get(c.moHinh)?.loai === 'cong-trinh');
  const dens = [], over = [], overTay = [];
  const built = new Set(plan.blocks.map(b => b.lotId));
  for (const lot of after.lo) {
    const mine = blds.filter(c => c.lo?.includes(lot.id));
    if (!mine.length) continue;
    const ll = plan.localLots.find(l => l.id === lot.id);
    let d;
    try { d = densityOf(lot, ll, mine, amap, plan.proj); } catch (e) { log(`  (không tính được mật độ ${lot.ma}: ${e.message})`); continue; }
    if (built.has(lot.id)) dens.push({ ma: lot.ma, matDo: d.matDo });
    if (d.vuot) {
      const demoOnly = densityOf(lot, ll, mine.filter(c => c.thuocTinh?.nguon === NGUON), amap, plan.proj);
      (demoOnly.vuot ? over : overTay).push(`${lot.ma} ${pct(d.matDo)}`);
    }
  }
  const density = {
    min: dens.length ? Math.min(...dens.map(d => d.matDo)) : 0,
    max: dens.length ? Math.max(...dens.map(d => d.matDo)) : 0,
    avg: dens.length ? dens.reduce((s, d) => s + d.matDo, 0) / dens.length : 0,
    over, overTay, lots: dens,
  };
  const libAfter = after.thuVien.length;
  const s = plan.summary;
  log('\n===== TÓM TẮT TỰ ĐIỀN =====');
  log(`  Khối theo hình lô (CN ${plan.blocks.filter(b => b.cls !== 'CC').length}, CC ${plan.blocks.filter(b => b.cls === 'CC').length}): ${plan.blocks.length}`);
  for (const d of s.dacBiet) log(`  ${d.ma.padEnd(8)} ${d.mau.padEnd(30)} tiLe ${d.tiLe}`);
  log(`  Cây: ${s.cay.duong + s.cay.loXanh + s.cay.vienLo + s.cay.ranh} (đường ${s.cay.duong} / lô xanh ${s.cay.loXanh} / ranh ${s.cay.ranh} / viền lô ${s.cay.vienLo}${s.cay.tia ? `; tỉa ${s.cay.tia}` : ''})`);
  log(`  Cột đèn: ${s.den}${den ? '' : ' (tắt — bật bằng --den)'}`);
  log(`  Tổng chỗ đặt mới: ${all.length} (đã xoá ${demo.length} cũ; giữ ${giu.length} đặt tay)`);
  log(`  Mật độ lô có khối (${dens.length}): min ${pct(density.min)}, tb ${pct(density.avg)}, max ${pct(density.max)}`);
  log(`  Lô vượt chỉ tiêu do chỗ đặt demo: ${over.length ? over.join(', ') : 'không có'}`);
  if (overTay.length) log(`  Lô vượt chỉ tiêu do công trình ĐẶT TAY (không đụng tới): ${overTay.join(', ')}`);
  if (s.chuaCoMau.length) log(`  Lô đặc biệt chưa có mẫu (để trống): ${s.chuaCoMau.join(', ')}`);
  if (s.boQua.length) { log(`  Bỏ qua ${s.boQua.length}:`); for (const b of s.boQua) log(`    - ${b.ma}: ${b.lyDo}`); }
  log(`  Thư viện: ${libBefore} → ${libAfter} mẫu${donThuVien ? ` (xoá ${deletedModels} mẫu "(demo)" cũ)` : ''}`);
  log(`  Thời gian: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return { removed: demo.length, created: all.length, deletedModels, libBefore, libAfter, summary: s, blocks: plan.blocks, density, ms: Date.now() - t0, rev };
}

function parseArgs(argv) {
  const o = { mayChu: 'http://127.0.0.1:8080', cauHinh: path.join(ROOT, 'scripts/saban/demo-quy-tac.json'), xoa: false, donThuVien: false, cay: true, den: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--du-an') o.duAn = argv[++i];
    else if (a === '--may-chu') o.mayChu = argv[++i];
    else if (a === '--cau-hinh') o.cauHinh = argv[++i];
    else if (a === '--xoa') o.xoa = true;
    else if (a === '--don-thu-vien') o.donThuVien = true;
    else if (a === '--khong-cay') o.cay = false;
    else if (a === '--den') o.den = true;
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
    await runAutoFill({ base: o.mayChu, duAn: o.duAn, cfg, xoa: o.xoa, donThuVien: o.donThuVien, cay: o.cay, den: o.den, khaoSat: await readKhaoSat(cfg.sanBong?.khaoSat) });
  } catch (e) {
    if (e?.cause?.code === 'ECONNREFUSED') console.error('lỗi: không kết nối được máy chủ — chạy `npm start` trước (hoặc --may-chu <địa chỉ>).');
    else console.error('lỗi:', e?.message ?? e);
    process.exit(1);
  }
}
