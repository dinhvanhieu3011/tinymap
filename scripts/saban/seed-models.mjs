#!/usr/bin/env node
// Nạp 13 mẫu GLB trong models/ vào thư viện mô hình (spec 5.7).
//   node scripts/saban/seed-models.mjs [--thu-muc models] [--ghi-de]      (dữ liệu: SABAN_DATA, mặc định data)
// Danh sách tệp cố định bên dưới (KHÔNG gồm kcn_song_khoai_full / kcn_song_khoai_masterplan: bản toàn khu, không phải mẫu).
// Tên có hậu tố cỡ lô (m) chỉ với xưởng mẫu và chỉ khi GLB có extras.lot_size_m (không đoán cỡ khi thiếu).
// Gọi saveModel trực tiếp (không qua HTTP), loại cong-trinh, hệ số 1. Tệp thiếu → cảnh báo (stderr) rồi bỏ qua.
// Mã thoát: 1 nếu không nạp được tệp nào HOẶC có tệp nạp LỖI (GLB hỏng…); chỉ thiếu tệp mà vẫn nạp được ≥ 1 → 0.
// Chạy lại không nhân đôi: cùng bản tối ưu → cùng sha → saveModel trả Asset cũ, không ghi gì.
// --ghi-de: với mô hình ĐÃ có trong thư viện, đặt lại tên hiển thị về tên chuẩn của script (updateDoc, tăng rev nếu có đổi);
// không có --ghi-de thì tên đã sửa tay được giữ nguyên.
// Chạy khi máy chủ ĐANG DỪNG: script và máy chủ có hàng đợi ghi riêng, ghi thư viện song song sẽ đè nhau. Trước khi nạp,
// script dò GET http://127.0.0.1:<PORT|8080>/api/du-an (500 ms); có trả lời → báo và thoát mã 2 (trừ khi --ca-khi-may-chu-chay).
import fs from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createStore } from '../../server/store.mjs';
import { inspectGlb, saveModel, ModelError } from '../../server/models.mjs';

/** [tên tệp không đuôi, tên hiển thị, có hậu tố cỡ lô (đọc từ extras.lot_size_m) trong tên hay không] */
export const MAU = [
  ['factory_template_S', 'Xưởng mẫu S', true],
  ['factory_template_M', 'Xưởng mẫu M', true],
  ['factory_template_L', 'Xưởng mẫu L', true],
  ['factory_template_XL', 'Xưởng mẫu XL', true],
  ['factory_tamagawa', 'Nhà máy Tamagawa'],
  ['amata_operations_office', 'Nhà điều hành Amata'],
  ['football_pitch_7aside', 'Sân bóng đá 7 người'],
  ['raw_water_intake_pump_station', 'Trạm bơm nước thô'],
  ['water_supply_plant', 'Trạm cấp nước sạch'],
  ['substation_110kv', 'Trạm biến áp 110 kV số 1'],
  ['substation_110kv_02', 'Trạm biến áp 110 kV số 2'],
  ['wastewater_treatment_plant', 'Trạm xử lý nước thải số 1'],
  ['wastewater_treatment_plant_02', 'Trạm xử lý nước thải số 2'],
];

/** extras.lot_size_m ("200 x 300") trên node bất kỳ → "200×300"; không có → null. */
function kichThuocLo(buf) {
  const { json } = inspectGlb(buf);
  for (const n of json.nodes ?? []) {
    const v = n?.extras?.lot_size_m;
    if (typeof v === 'string' && /^\s*\d+(\.\d+)?\s*[x×]\s*\d+(\.\d+)?\s*$/i.test(v)) return v.trim().replace(/\s*[x×]\s*/i, '×');
  }
  return null;
}

/**
 * Máy chủ sa bàn có đang chạy ở `url` không (GET /api/du-an trả lời trong `timeoutMs`)? Không bao giờ ném.
 * Máy chủ và script mỗi bên có hàng đợi ghi riêng: ghi thư viện song song sẽ đè nhau.
 */
export async function mayChuDangChay({ url, timeoutMs = 500, fetchImpl = globalThis.fetch } = {}) {
  try {
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    await r.body?.cancel?.().catch(() => {});
    return true; // có máy trả lời HTTP (mã gì cũng được) ở cổng đó
  } catch {
    return false;
  }
}

/** URL dò máy chủ theo PORT (mặc định 8080). */
export const urlDo = (env = process.env) => `http://127.0.0.1:${String(env.PORT ?? '').trim() || 8080}/api/du-an`;

/**
 * Chặn nạp khi máy chủ đang chạy (trừ khi `caKhiMayChuChay`). Trả mã thoát (2) khi phải dừng, null khi được chạy tiếp.
 */
export async function chanKhiMayChuChay({ caKhiMayChuChay = false, env = process.env, fetchImpl, warn = console.error } = {}) {
  if (!(await mayChuDangChay({ url: urlDo(env), fetchImpl }))) return null;
  if (caKhiMayChuChay) {
    warn('cảnh báo: máy chủ sa bàn đang chạy — vẫn nạp vì có --ca-khi-may-chu-chay (có thể ghi đè thay đổi thư viện đang diễn ra)');
    return null;
  }
  warn('Máy chủ sa bàn đang chạy: dừng nó rồi nạp lại (tránh ghi đè thư viện). Thêm --ca-khi-may-chu-chay để vẫn chạy.');
  return 2;
}

const mb = n => (n / 1048576).toFixed(2);
const pad = (s, n) => String(s).padEnd(n);

export async function seed({ thuMuc = 'models', dataRoot = 'data', ghiDe = false, out = console.log, warn = console.error } = {}) {
  const store = createStore(dataRoot);
  const rows = [];
  let thieu = 0;
  let loi = 0;
  for (const [file, ten0, coLo] of MAU) {
    let buf;
    try {
      buf = await fs.readFile(path.join(thuMuc, `${file}.glb`));
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      warn(`cảnh báo: thiếu ${file}.glb trong ${thuMuc} — bỏ qua`);
      thieu++;
      continue;
    }
    let kt = null;
    try {
      kt = coLo ? kichThuocLo(buf) : null; // chỉ xưởng mẫu, và chỉ khi GLB có lot_size_m
    } catch { /* GLB hỏng: để saveModel báo lỗi bên dưới */ }
    const ten = kt ? `${ten0} (${kt} m)` : ten0;
    let a;
    try {
      a = await saveModel({ store, buf, ten, loai: 'cong-trinh', heSo: 1 });
    } catch (e) {
      if (!(e instanceof ModelError)) throw e;
      warn(`lỗi: ${file}.glb không nhập được (${e.message}) — bỏ qua`);
      loi++;
      continue;
    }
    if (ghiDe && a.ten !== ten) {
      await store.updateDoc('mo-hinh/thu-vien.json', doc => {
        const m = (doc.mh ?? []).find(x => x?.id === a.id);
        if (m) m.ten = ten;
      }, { defaults: { rev: 0, mh: [] } });
      a.ten = ten;
    }
    rows.push({ ten: a.ten, goc: a.dungLuong.goc, toiUu: a.dungLuong.toiUu, id: a.id });
  }
  const w = Math.max(10, ...rows.map(r => Array.from(r.ten).length));
  out(`${pad('Tên', w)}  ${pad('Dung lượng (MB)', 17)}  id`);
  for (const r of rows) out(`${pad(r.ten, w)}  ${pad(`${mb(r.goc)} → ${mb(r.toiUu)}`, 17)}  ${r.id}`);
  const g = rows.reduce((n, r) => n + r.goc, 0);
  const t = rows.reduce((n, r) => n + r.toiUu, 0);
  out(`Tổng: ${rows.length}/${MAU.length} mẫu, ${mb(g)} → ${mb(t)} MB${thieu ? `, ${thieu} thiếu tệp` : ''}${loi ? `, ${loi} LỖI nhập` : ''}`);
  return { rows, thieu, loi };
}

function laMain() {
  if (!process.argv[1]) return false;
  const norm = p => {
    let r;
    try { r = realpathSync(p); } catch { r = path.resolve(p); }
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  return norm(process.argv[1]) === norm(fileURLToPath(import.meta.url));
}

if (laMain()) {
  const { values } = parseArgs({ options: {
    'thu-muc': { type: 'string', default: 'models' }, 'ghi-de': { type: 'boolean', default: false },
    'ca-khi-may-chu-chay': { type: 'boolean', default: false },
  } });
  chanKhiMayChuChay({ caKhiMayChuChay: values['ca-khi-may-chu-chay'] }).then(async code => {
    if (code != null) process.exit(code);
    const { rows, loi } = await seed({ thuMuc: values['thu-muc'], dataRoot: process.env.SABAN_DATA || 'data', ghiDe: values['ghi-de'] });
    if (!rows.length || loi) process.exit(1);
  }).catch(e => {
    console.error(`lỗi: ${e.message}`);
    process.exit(1);
  });
}
