// Đóng gói thành MỘT file dist/index.html (JS + CSS nhúng sẵn), mở trực tiếp hoặc đưa lên bất kỳ hosting tĩnh nào.
//   node build.mjs           -> build
//   node build.mjs --serve   -> chạy thử tại http://localhost:5173
import * as esbuild from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import http from 'node:http';

const serve = process.argv.includes('--serve');

async function bundle() {
  const res = await esbuild.build({
    entryPoints: ['src/main.js'],
    bundle: true, format: 'iife', minify: !serve, sourcemap: false, write: false, outdir: 'dist',
    target: ['es2020'], legalComments: 'none', logLevel: 'warning',
    loader: { '.png': 'dataurl', '.svg': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl', '.zip': 'binary' },
    // Khoá Goong mặc định lấy từ biến môi trường lúc build (không lưu trong mã nguồn): GOONG_KEY=... npm run build
    define: { __GOONG_KEY__: JSON.stringify(process.env.GOONG_KEY || '') },
  });
  const js = res.outputFiles.find(f => f.path.endsWith('.js')).text;
  const css = res.outputFiles.find(f => f.path.endsWith('.css'))?.text || '';
  const tpl = await readFile('index.html', 'utf8');
  const safeJs = js.replace(/<\/script/gi, '<\\/script');
  return tpl
    .replace('<!--STYLES-->', () => `<style>\n${css}\n</style>`)
    .replace('<!--SCRIPT-->', () => `<script>\n${safeJs}\n</script>`);
}

if (serve) {
  http.createServer(async (req, res) => {
    try {
      const html = await bundle();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
    } catch (e) { res.writeHead(500); res.end(String(e)); }
  }).listen(5173, () => console.log('Tiny Map: http://localhost:5173'));
} else {
  const html = await bundle();
  await mkdir('dist', { recursive: true });
  await writeFile('dist/index.html', html);
  console.log(`dist/index.html  ${(html.length / 1024).toFixed(0)} KB`);
}
