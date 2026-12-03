#!/usr/bin/env node
// Nhập lớp quy hoạch → data/du-an/<id>/ (spec 5.3).
//   PGURL=postgres://… node scripts/saban/import.mjs --du-an songkhoai --cau-hinh scripts/saban/songkhoai.json
//   node scripts/saban/import.mjs --du-an songkhoai --cau-hinh scripts/saban/songkhoai.json --shp <thư mục>
// Thêm --osm để tải luôn đường OSM hiện trạng sau khi ghi dự án (cần mạng; mặc định KHÔNG gọi mạng).
// Thêm --ghi-de để thay dự án đã có (thư mục cũ đổi tên thành <id>.bak-<YYYYMMDD-HHmmss>). --ghi-de GIỮ công trình đặt sẵn
// (cong-trinh.json + nhat-ky.jsonl chép nguyên byte sang bản mới); thêm --bo-cong-trinh để bỏ chúng (chỉ còn trong .bak).
import fs from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createStore } from '../../server/store.mjs';
import { taiOsmDuong } from './osm-duong.mjs';
import { ID_RE, REQUIRED, buildProject, loadFromPg, loadFromShp, redact } from './lib.mjs';

class Loi extends Error {}

const pad = (n) => String(n).padStart(2, '0');
function stamp(d = new Date()) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}
/** Xoá thư mục tạm `.<id>.tmp-<pid>` sót lại từ lần nhập bị ngắt (chỉ đúng id này, mọi pid). */
async function xoaTamCu(duAnDir, id) {
  let names;
  try { names = await fs.readdir(duAnDir); } catch { return; }
  const prefix = `.${id}.tmp-`;
  for (const n of names) {
    if (n.startsWith(prefix) && /^\d+$/.test(n.slice(prefix.length))) {
      await fs.rm(path.join(duAnDir, n), { recursive: true, force: true });
    }
  }
}

/** Tệp của người dùng trong thư mục dự án (không do lệnh nhập sinh ra) được mang sang khi --ghi-de. */
export const TEP_GIU = ['cong-trinh.json', 'nhat-ky.jsonl'];

/**
 * Chép TEP_GIU (có thì chép, nguyên byte) từ thư mục cũ sang thư mục tạm. Trả { soCt, tep }.
 * cong-trinh.json hỏng → vẫn chép, cảnh báo (soCt = 0). Lỗi chép → ném (lệnh nhập dừng, bản cũ giữ nguyên).
 */
async function chepCongTrinh(cu, tam, copyFile, warn) {
  const tep = [];
  let soCt = 0;
  for (const name of TEP_GIU) {
    const from = path.join(cu, name);
    const co = await fs.stat(from).then(s => s.isFile(), () => false);
    if (!co) continue;
    if (name === 'cong-trinh.json') {
      try {
        const doc = JSON.parse(await fs.readFile(from, 'utf8'));
        if (!Array.isArray(doc?.ct)) throw new Error('ct không phải mảng');
        soCt = doc.ct.length;
      } catch (e) {
        warn(`cong-trinh.json cũ bị hỏng (${e.message}) — vẫn chép sang nguyên trạng; máy chủ sẽ báo lỗi dữ liệu cho tới khi sửa tay`);
      }
    }
    await copyFile(from, path.join(tam, name));
    tep.push(name);
  }
  return { soCt, tep };
}

const ngay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** deps.createStore: để thử lỗi ghi giữa chừng; deps.rename: để thử lỗi đổi tên (mặc định fs.rename); deps.copyFile: lỗi chép. */
export async function chay(argv, env = process.env, out = console, deps = {}) {
  let v;
  try {
    ({ values: v } = parseArgs({
      args: argv,
      options: {
        'du-an': { type: 'string' }, 'cau-hinh': { type: 'string' }, shp: { type: 'string' }, 'ghi-de': { type: 'boolean', default: false },
        'bo-cong-trinh': { type: 'boolean', default: false }, osm: { type: 'boolean', default: false },
      },
      strict: true,
    }));
  } catch (e) {
    throw new Loi(`${e.message}\ncách dùng: node scripts/saban/import.mjs --du-an <id> --cau-hinh <file> [--shp <thư mục>] [--ghi-de [--bo-cong-trinh]] [--osm]`);
  }
  if (v['bo-cong-trinh'] && !v['ghi-de']) throw new Loi('--bo-cong-trinh chỉ dùng kèm --ghi-de');
  const id = v['du-an'];
  if (!id || !ID_RE.test(id)) throw new Loi(`--du-an thiếu hoặc không hợp lệ (a-z, 0-9, gạch ngang): ${id ?? ''}`);
  if (!v['cau-hinh']) throw new Loi('thiếu --cau-hinh <file>');
  if (!v.shp && !env.PGURL) throw new Loi('thiếu biến môi trường PGURL (hoặc dùng --shp <thư mục>)');

  let cfg;
  try { cfg = JSON.parse(await fs.readFile(v['cau-hinh'], 'utf8')); } catch (e) { throw new Loi(`không đọc được cấu hình ${v['cau-hinh']}: ${e.message}`); }

  const root = env.SABAN_DATA || 'data';
  const store = (deps.createStore ?? createStore)(root);
  const dir = path.resolve(root, 'du-an', id);
  const coSan = await fs.stat(dir).then(() => true, () => false);
  if (coSan && !v['ghi-de']) throw new Loi(`dự án "${id}" đã có (${dir}); thêm --ghi-de để thay (thư mục cũ được sao lưu)`);

  const warn = (m) => out.warn(`cảnh báo: ${m}`);
  const loai = v.shp ? 'shp' : 'postgis';
  const tep = {};
  const layers = v.shp ? await loadFromShp(v.shp, cfg, { warn, tep }) : await loadFromPg(cfg, env, { warn });
  for (const r of REQUIRED) if (!layers[r]?.length) throw new Loi(`lớp bắt buộc "${r}" trống hoặc thiếu`);

  const stats = {};
  const files = buildProject({ id, ten: cfg.ten, layers, cfg, now: ngay(), loai, tep, stats, warn });
  const rename = deps.rename ?? fs.rename;

  // Mọi thứ đã đọc và dựng xong trong bộ nhớ. Ghi cả bốn file vào thư mục tạm cùng cấp (tên bắt đầu bằng '.',
  // nên listProjects bỏ qua); chỉ khi ghi đủ mới đổi tên: cũ → .bak, tạm → <id>. Lỗi → xoá thư mục tạm, trả bản cũ về.
  const duAnDir = path.resolve(root, 'du-an');
  await xoaTamCu(duAnDir, id);
  const tmpName = `.${id}.tmp-${process.pid}`;
  const tmpDir = path.join(duAnDir, tmpName);
  let bak = null;
  let mat = null; // bản cũ nằm ở .bak mà không trả về được
  const giuCongTrinh = coSan && !v['bo-cong-trinh'];
  let giu = null; // { soCt, tep: [tên tệp đã chép] }
  try {
    for (const [name, value] of Object.entries(files)) await store.writeJson(path.join('du-an', tmpName, name), value);
    // --ghi-de: chép NGUYÊN BYTE công trình đặt sẵn + nhật ký sang thư mục tạm TRƯỚC khi đổi chỗ (lỗi → bản cũ giữ nguyên).
    // id lô cũ không còn: máy chủ lọc ở lần ghi kế tiếp; chỗ đặt có lo: [] vẫn hợp lệ.
    if (giuCongTrinh) giu = await chepCongTrinh(dir, tmpDir, deps.copyFile ?? fs.copyFile, warn);
    if (coSan) {
      bak = `${dir}.bak-${stamp()}`;
      await rename(dir, bak);
    }
    try {
      await rename(tmpDir, dir);
    } catch (e) {
      if (bak) { // trả bản cũ về chỗ cũ; chỉ coi là "giữ nguyên" khi trả được thật
        try { await rename(bak, dir); bak = null; } catch (e2) { mat = { bak, loi: e2 }; }
      }
      throw e;
    }
  } catch (e) {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    if (mat) {
      throw new Loi(`ghi dự án "${id}" thất bại: ${e.message}. KHÔNG trả được bản cũ về (${mat.loi.message}): `
        + `dự án cũ đang nằm ở ${mat.bak} — đổi tên thư mục đó về ${dir} để khôi phục.`);
    }
    throw new Loi(`ghi dự án "${id}" thất bại: ${e.message}. Dự án cũ (nếu có) giữ nguyên.`);
  }

  out.log(`Đã nhập "${id}" → ${dir}`);
  if (bak) out.log(`Bản cũ: ${bak}`);
  if (coSan) {
    if (giuCongTrinh) out.log(`Giữ lại ${giu.soCt} công trình đặt sẵn`);
    else out.log(`Bỏ công trình đặt sẵn (--bo-cong-trinh); bản cũ còn trong ${bak}`);
    // nhật ký là phụ: lỗi ghi không làm hỏng lần nhập đã xong
    const line = JSON.stringify({ t: new Date().toISOString(), lenh: 'nhap-lai', du_lieu: { giuCongTrinh } }) + '\n';
    await fs.appendFile(path.join(dir, 'nhat-ky.jsonl'), line).catch(e => warn(`không ghi được nhật ký: ${e.message}`));
  }
  out.log(`  ${stats.lo} lô (${stats.coMa} có mã, ${stats.tuSinhMa} tự sinh mã)`);
  out.log(`  ${stats.duongCoBeRong} đường có bề rộng`);
  out.log(`  ${stats.nuoc} mặt nước`);
  if (v.osm) {
    const { soDuong } = await (deps.taiOsmDuong ?? taiOsmDuong)({ duAnDir: dir, cfg });
    out.log(`  Đã lưu ${soDuong} đường OSM`);
  }
}

/** Có phải file đang chạy trực tiếp (node import.mjs)? So realpath hai phía (junction/symlink), không phân biệt hoa/thường trên Windows. */
function laMain() {
  if (!process.argv[1]) return false;
  const norm = (p) => {
    let r;
    try { r = realpathSync(p); } catch { r = path.resolve(p); }
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  return norm(process.argv[1]) === norm(fileURLToPath(import.meta.url));
}

if (laMain()) {
  chay(process.argv.slice(2)).catch((e) => {
    // Lỗi dự kiến: chỉ thông điệp, không stack (trừ khi SABAN_DEBUG). Luôn che PGURL/mật khẩu.
    const msg = process.env.SABAN_DEBUG ? (e.stack || e.message) : e.message;
    console.error(`lỗi: ${redact(msg, process.env.PGURL)}`);
    process.exit(1);
  });
}
