#!/usr/bin/env node
// Nhập lớp quy hoạch → data/du-an/<id>/ (spec 5.3).
//   PGURL=postgres://… node scripts/saban/import.mjs --du-an songkhoai --cau-hinh scripts/saban/songkhoai.json
//   node scripts/saban/import.mjs --du-an songkhoai --cau-hinh scripts/saban/songkhoai.json --shp <thư mục>
// Thêm --ghi-de để thay dự án đã có (thư mục cũ đổi tên thành <id>.bak-<YYYYMMDD-HHmmss>).
import fs from 'node:fs/promises';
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
const ngay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** deps.createStore: để thử lỗi ghi giữa chừng. */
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
  const layers = v.shp ? await loadFromShp(v.shp, cfg, { warn }) : await loadFromPg(cfg, env, { warn });
  for (const r of REQUIRED) if (!layers[r]?.length) throw new Loi(`lớp bắt buộc "${r}" trống hoặc thiếu`);

  const stats = {};
  const files = buildProject({ id, ten: cfg.ten, layers, cfg, now: ngay(), loai, stats, warn });

  // Mọi thứ đã đọc và dựng xong trong bộ nhớ. Ghi cả bốn file vào thư mục tạm cùng cấp (id không bắt đầu bằng '.',
  // nên listProjects bỏ qua); chỉ khi ghi đủ mới đổi tên: cũ → .bak, tạm → <id>. Lỗi → xoá thư mục tạm, dự án cũ nguyên vẹn.
  const tmpName = `.${id}.tmp-${process.pid}`;
  const tmpDir = path.resolve(root, 'du-an', tmpName);
  let bak = null;
  try {
    await fs.rm(tmpDir, { recursive: true, force: true });
    for (const [name, value] of Object.entries(files)) await store.writeJson(path.join('du-an', tmpName, name), value);
    if (coSan) {
      bak = `${dir}.bak-${stamp()}`;
      await fs.rename(dir, bak);
    }
    try {
      await fs.rename(tmpDir, dir);
    } catch (e) {
      if (bak) { await fs.rename(bak, dir).catch(() => {}); bak = null; } // trả bản cũ về chỗ cũ
      throw e;
    }
  } catch (e) {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    throw new Loi(`ghi dự án "${id}" thất bại: ${e.message}. Dự án cũ (nếu có) giữ nguyên.`);
  }

  out.log(`Đã nhập "${id}" → ${dir}`);
  if (bak) out.log(`Bản cũ: ${bak}`);
  out.log(`  ${stats.lo} lô (${stats.coMa} có mã, ${stats.tuSinhMa} tự sinh mã)`);
  out.log(`  ${stats.duongCoBeRong} đường có bề rộng`);
  out.log(`  ${stats.nuoc} mặt nước`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  chay(process.argv.slice(2)).catch((e) => {
    // Lỗi dự kiến: chỉ thông điệp, không stack (trừ khi SABAN_DEBUG). Luôn che PGURL/mật khẩu.
    const msg = process.env.SABAN_DEBUG ? (e.stack || e.message) : e.message;
    console.error(`lỗi: ${redact(msg, process.env.PGURL)}`);
    process.exit(1);
  });
}
