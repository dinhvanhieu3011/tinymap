// Chạy lần lượt mọi kiểm thử trình duyệt (Playwright) và in bảng tóm tắt. Chỉ dùng built-in của Node.
//   npm run test:e2e        (cần `npx playwright install chromium` một lần)
// Mỗi script tự dựng máy chủ cổng 0 trên thư mục tạm (không đụng data/). Ảnh chụp ra tests/out/.
// Thoát mã 1 nếu có script nào thoát ≠ 0.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SCRIPTS = [
  ['saban.mjs'],
  ['saban-dat.mjs'],
  ['saban-ban-xem.mjs'],
  ['xem.mjs'],
  ['xem-so-anh.mjs'], // chỉ fixture; phần Sông Khoai cần cờ --that (chạy tay)
  ['placement-smoke.mjs'],
  ['library-smoke.mjs'],
  ['card-smoke.mjs'],
  ['demo-fill.mjs'],
  ['osm-smoke.mjs', 'fix'],
];

function run([file, ...args]) {
  return new Promise(resolve => {
    const t0 = Date.now();
    console.log(`\n===== ${[file, ...args].join(' ')} =====`);
    const p = spawn(process.execPath, [path.join(ROOT, 'tests/e2e', file), ...args], { cwd: ROOT, stdio: 'inherit' });
    p.on('error', e => { console.error(`không chạy được ${file}: ${e.message}`); resolve({ file, args, code: -1, s: (Date.now() - t0) / 1000 }); });
    p.on('exit', (code, signal) => resolve({ file, args, code: code ?? (signal ? `tín hiệu ${signal}` : -1), s: (Date.now() - t0) / 1000 }));
  });
}

const results = [];
for (const s of SCRIPTS) results.push(await run(s));

const name = r => [r.file, ...r.args].join(' ');
const w = Math.max(...results.map(r => name(r).length), 6);
console.log('\n===== tóm tắt e2e =====');
console.log(`${'Script'.padEnd(w)}  Mã thoát  Giây`);
for (const r of results) console.log(`${name(r).padEnd(w)}  ${String(r.code).padEnd(8)}  ${r.s.toFixed(1)}`);
const failed = results.filter(r => r.code !== 0);
console.log(failed.length ? `THẤT BẠI: ${failed.length}/${results.length} script` : `ĐẠT: ${results.length}/${results.length} script`);
process.exit(failed.length ? 1 : 0);
