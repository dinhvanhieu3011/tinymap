#!/usr/bin/env node
// Nạp công trình khảo sát (khoanh từ ảnh vệ tinh) từ src/assets/songkhoai.json → <data>/du-an/<id>/khao-sat.json.
//   node scripts/saban/seed-khao-sat.mjs [--du-an songkhoai] [--data data]
// Ghi { features: congtrinh }; in số feature. Chạy lại thì ghi đè.
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { ID_RE } from '../../server/store.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const { values } = parseArgs({
  options: { 'du-an': { type: 'string', default: 'songkhoai' }, data: { type: 'string', default: 'data' } },
});
const id = values['du-an'];
if (!ID_RE.test(id)) {
  console.error(`id dự án không hợp lệ: ${id}`);
  process.exit(1);
}

const src = path.join(repo, 'src/assets/songkhoai.json');
const congtrinh = JSON.parse(await fs.readFile(src, 'utf8')).congtrinh;
if (!Array.isArray(congtrinh)) {
  console.error('songkhoai.json không có mảng congtrinh');
  process.exit(1);
}

const dir = path.resolve(values.data, 'du-an', id);
await fs.mkdir(dir, { recursive: true });
await fs.writeFile(path.join(dir, 'khao-sat.json'), JSON.stringify({ features: congtrinh }));
console.log(`${congtrinh.length} công trình khảo sát → ${path.join(dir, 'khao-sat.json')}`);
