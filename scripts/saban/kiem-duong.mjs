#!/usr/bin/env node
// Kiểm mạng đường sa bàn của một dự án đã nhập (spec §8): in bảng, thoát mã 1 nếu trượt.
//   node scripts/saban/kiem-duong.mjs --du-an songkhoai [--chi-tiet]
// Dữ liệu đọc từ SABAN_DATA (mặc định data/). Chỉ đọc, không ghi tệp nào.
import fs from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { buildEngineModel } from '../../src/saban/engine-model.js';
import { buildRoadNet } from '../../src/saban/roadnet.js';
import { ID_RE } from './lib.mjs';
import { kiemDuong, inBang } from './kiem-duong-lib.mjs';

/** Đọc dự án, dựng mạng đường như trang sa bàn (cùng vùng dựng areaRing của buildEngineModel) → { kq, net }. */
export async function kiemDuAn(duAnDir) {
  const doc = async name => JSON.parse(await fs.readFile(path.join(duAnDir, name), 'utf8'));
  const [duAn, nen, loDoc] = await Promise.all([doc('du-an.json'), doc('nen.json'), doc('lo.json')]);
  const lots = loDoc.lo ?? loDoc;
  const M = buildEngineModel({ duAn, nen, lo: lots, congTrinh: [], thuVien: [] });
  const warns = [];
  const net = buildRoadNet({ nen, lots, hienTrang: duAn.hienTrang, proj: M.proj, areaRing: M.areaRing, warn: m => warns.push(m) });
  const kq = kiemDuong({ net, nen, lots, proj: M.proj, areaRing: M.areaRing });
  return { kq, net, warns };
}

export async function chay(argv, env = process.env, out = console) {
  let v;
  try {
    ({ values: v } = parseArgs({ args: argv, options: { 'du-an': { type: 'string' }, 'chi-tiet': { type: 'boolean' } }, strict: true }));
  } catch (e) {
    throw new Error(`${e.message}\ncách dùng: node scripts/saban/kiem-duong.mjs --du-an <id> [--chi-tiet]`);
  }
  const id = v['du-an'];
  if (!id || !ID_RE.test(id)) throw new Error(`--du-an thiếu hoặc không hợp lệ (a-z, 0-9, gạch ngang): ${id ?? ''}`);
  const { kq, net, warns } = await kiemDuAn(path.resolve(env.SABAN_DATA || 'data', 'du-an', id));
  const s = net.stats;
  out.log(`${id}: ${s.edges} cạnh, ${s.lanes} lòng (${s.built} đã xây, ${s.unbuilt} chưa xây), ${s.junctions} ngã giao, ${s.gapsClosed} đầu hở đã nối, ${Math.round(s.ms)} ms`);
  for (const w of warns) out.log(`cảnh báo: ${w}`);
  out.log(inBang(kq, { chiTiet: true }));
  if (v['chi-tiet']) for (const d of kq.dong) if (d.chiTiet?.length) out.log(`\n${d.ten}:\n  ${d.chiTiet.join('\n  ')}`);
  return kq;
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
  chay(process.argv.slice(2)).then(kq => process.exit(kq.dat ? 0 : 1), e => {
    console.error(`lỗi: ${process.env.SABAN_DEBUG ? (e.stack || e.message) : e.message}`);
    process.exit(2);
  });
}
