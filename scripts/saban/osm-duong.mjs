#!/usr/bin/env node
// Tải đường OSM hiện trạng (way["highway"]) quanh dự án → nen.json khóa `osmDuong` (spec §5.1);
// nếu cấu hình có `hienTrang` thì chép vào du-an.json (§5.2). Chạy lại = thay toàn bộ osmDuong.
//   node scripts/saban/osm-duong.mjs --du-an songkhoai --cau-hinh scripts/saban/songkhoai.json
// Chỉ gửi khung bao (số) tới Overpass, User-Agent `tinymap-saban`. Dữ liệu đọc từ SABAN_DATA (mặc định data/).
import fs from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { MIRRORS } from '../../src/sources/overpass.js';
import { ID_RE, bboxDuAn, osmQuery, osmToFeatures } from './lib.mjs';

const USER_AGENT = 'tinymap-saban';
const TIMEOUT_MS = 100_000;

async function hoiMotMay(m, query, fetchImpl, timeoutMs) {
  const res = await fetchImpl(m.url, {
    method: 'POST',
    body: 'data=' + encodeURIComponent(query),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (!json || !Array.isArray(json.elements)) throw new Error('phản hồi không hợp lệ');
  if (json.remark && /runtime error|timed out|out of memory/i.test(json.remark)) throw new Error(json.remark);
  return json;
}

/** Thử lần lượt từng máy; trả JSON đầu tiên hợp lệ, hết máy → ném Error "Overpass". */
async function hoiOverpass(query, fetchImpl, mirrors, timeoutMs) {
  const loi = [];
  for (const m of mirrors) {
    try { return await hoiMotMay(m, query, fetchImpl, timeoutMs); } catch (e) { loi.push(`${m.name}: ${e.message}`); }
  }
  throw new Error('Không máy Overpass nào trả lời được. ' + loi.join(' · '));
}

async function ghiJson(file, value) {
  const tam = `${file}.tmp-${process.pid}`;
  try {
    await fs.writeFile(tam, JSON.stringify(value, null, 2));
    await fs.rename(tam, file);
  } catch (e) {
    await fs.rm(tam, { force: true }).catch(() => {});
    throw e;
  }
}

/**
 * Tải đường OSM cho dự án ở duAnDir (có du-an.json, nen.json, lo.json) và ghi nen.osmDuong.
 * cfg.hienTrang (nếu có) được chép vào du-an.json. Mạng hỏng → ném, không đụng tệp nào.
 */
export async function taiOsmDuong({ duAnDir, cfg = {}, fetchImpl = fetch, mirrors = MIRRORS, timeoutMs = TIMEOUT_MS }) {
  const doc = async (name) => JSON.parse(await fs.readFile(path.join(duAnDir, name), 'utf8'));
  const [nen, loDoc, duAn] = await Promise.all([doc('nen.json'), doc('lo.json'), doc('du-an.json')]);
  const bbox = bboxDuAn(nen, loDoc.lo);
  const json = await hoiOverpass(osmQuery(bbox), fetchImpl, mirrors, timeoutMs);
  const features = osmToFeatures(json);
  await ghiJson(path.join(duAnDir, 'nen.json'), { ...nen, osmDuong: { type: 'FeatureCollection', features } });
  if (cfg.hienTrang) await ghiJson(path.join(duAnDir, 'du-an.json'), { ...duAn, hienTrang: cfg.hienTrang });
  return { soDuong: features.length };
}

export async function chay(argv, env = process.env, out = console, deps = {}) {
  let v;
  try {
    ({ values: v } = parseArgs({ args: argv, options: { 'du-an': { type: 'string' }, 'cau-hinh': { type: 'string' } }, strict: true }));
  } catch (e) {
    throw new Error(`${e.message}\ncách dùng: node scripts/saban/osm-duong.mjs --du-an <id> [--cau-hinh <file>]`);
  }
  const id = v['du-an'];
  if (!id || !ID_RE.test(id)) throw new Error(`--du-an thiếu hoặc không hợp lệ (a-z, 0-9, gạch ngang): ${id ?? ''}`);
  let cfg = {};
  if (v['cau-hinh']) {
    try { cfg = JSON.parse(await fs.readFile(v['cau-hinh'], 'utf8')); } catch (e) { throw new Error(`không đọc được cấu hình ${v['cau-hinh']}: ${e.message}`); }
  }
  const duAnDir = path.resolve(env.SABAN_DATA || 'data', 'du-an', id);
  const { soDuong } = await taiOsmDuong({ duAnDir, cfg, ...deps });
  out.log(`Đã lưu ${soDuong} đường OSM`);
  if (cfg.hienTrang) out.log('Đã chép hienTrang vào du-an.json');
  return { soDuong };
}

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
    console.error(`lỗi: ${process.env.SABAN_DEBUG ? (e.stack || e.message) : e.message}`);
    process.exit(1);
  });
}
