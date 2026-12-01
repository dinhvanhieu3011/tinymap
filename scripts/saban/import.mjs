#!/usr/bin/env node
// Nhập lớp quy hoạch → data/du-an/<id>/ (spec 5.3).
//   PGURL=postgres://… node scripts/saban/import.mjs --du-an songkhoai --cau-hinh scripts/saban/songkhoai.json
//   node scripts/saban/import.mjs --du-an songkhoai --cau-hinh scripts/saban/songkhoai.json --shp <thư mục>
// Thêm --ghi-de để thay dự án đã có (thư mục cũ đổi tên thành <id>.bak-<YYYYMMDD-HHmmss>).
import fs from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createStore } from '../../server/store.mjs';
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

const ngay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** deps.createStore: để thử lỗi ghi giữa chừng; deps.rename: để thử lỗi đổi tên (mặc định fs.rename). */
export async function chay(argv, env = process.env, out = console, deps = {}) {
  let v;
  try {
    ({ values: v } = parseArgs({
      args: argv,
      options: {
        'du-an': { type: 'string' }, 'cau-hinh': { type: 'string' }, shp: { type: 'string' }, 'ghi-de': { type: 'boolean', default: false },
      },
      strict: true,
    }));
  } catch (e) {
    throw new Loi(`${e.message}\ncách dùng: node scripts/saban/import.mjs --du-an <id> --cau-hinh <file> [--shp <thư mục>] [--ghi-de]`);
  }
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
  try {
    for (const [name, value] of Object.entries(files)) await store.writeJson(path.join('du-an', tmpName, name), value);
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
  out.log(`  ${stats.lo} lô (${stats.coMa} có mã, ${stats.tuSinhMa} tự sinh mã)`);
  out.log(`  ${stats.duongCoBeRong} đường có bề rộng`);
  out.log(`  ${stats.nuoc} mặt nước`);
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
