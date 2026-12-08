// Đóng gói thành MỘT file dist/index.html (JS + CSS nhúng sẵn), mở trực tiếp hoặc đưa lên bất kỳ hosting tĩnh nào.
//   node build.mjs           -> build
//   node build.mjs --serve   -> chạy thử tại http://localhost:5173
import * as esbuild from 'esbuild';
import { readFile, writeFile, mkdir, readdir, copyFile } from 'node:fs/promises';
import http from 'node:http';

const serve = process.argv.includes('--serve');
const GLB_DIR = 'src/assets/models/songkhoai'; // mô hình công trình Sông Khoai: file rời, chỉ tải khi vào Sông Khoai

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
      const m = /^\/models\/songkhoai\/([\w.-]+\.glb)$/.exec(new URL(req.url, 'http://x').pathname);
      if (m) {
        const buf = await readFile(`${GLB_DIR}/${m[1]}`);
        res.writeHead(200, { 'Content-Type': 'model/gltf-binary', 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
        return res.end(buf);
      }
      const html = await bundle();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
    } catch (e) { res.writeHead(500); res.end(String(e)); }
  }).listen(5173, () => console.log('Tiny Map: http://localhost:5173'));
} else {
  const html = await bundle();
  await mkdir('dist', { recursive: true });
  await writeFile('dist/index.html', html);
  await mkdir('dist/models/songkhoai', { recursive: true });
  for (const f of (await readdir(GLB_DIR)).filter(f => f.endsWith('.glb'))) await copyFile(`${GLB_DIR}/${f}`, `dist/models/songkhoai/${f}`);
  console.log(`dist/index.html  ${(html.length / 1024).toFixed(0)} KB`);
}
