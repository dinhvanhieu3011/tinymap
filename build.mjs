// Đóng gói mỗi trang thành MỘT file <out>/<tên>.html (JS + CSS nhúng sẵn).
//   node build.mjs              -> build index, saban, chitiet vào dist/
//   node build.mjs --out <dir>  -> vào thư mục khác (hoặc biến môi trường TINYMAP_OUT)
//   node build.mjs --serve      -> chạy thử tại http://localhost:5173 (/, /saban.html, /chitiet.html)
import * as esbuild from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const PAGES = { index: 'src/main.js', saban: 'src/saban/main.js', chitiet: 'src/chitiet/main.js', xem: 'src/xem/main.js' };

// Thoát `</script` để mã nhúng không đóng sớm thẻ <script> (esbuild thường đã thoát, đây là lớp phòng thủ).
export const escapeInlineScript = js => js.replace(/<\/script/gi, '<\\/script');

// Nhúng CSS + JS vào mẫu HTML; JS phải đi qua escapeInlineScript để không đóng sớm thẻ <script>.
export function inlinePage(tpl, css, js) {
  const safeJs = escapeInlineScript(js);
  return tpl
    .replace('<!--STYLES-->', () => `<style>\n${css}\n</style>`)
    .replace('<!--SCRIPT-->', () => `<script>\n${safeJs}\n</script>`);
}

export async function bundlePage(name, { dev = false } = {}) {
  if (!Object.hasOwn(PAGES, name)) throw new Error(`Trang không tồn tại: ${name}`);
  const res = await esbuild.build({
    entryPoints: [path.join(HERE, PAGES[name])], absWorkingDir: HERE,
    bundle: true, format: 'iife', minify: !dev, sourcemap: false, write: false, outdir: 'dist',
    target: ['es2020'], legalComments: 'none', logLevel: 'warning',
    loader: { '.png': 'dataurl', '.svg': 'dataurl', '.jpg': 'dataurl', '.zip': 'binary' },
    // Khoá Goong mặc định lấy từ biến môi trường lúc build (không lưu trong mã nguồn): GOONG_KEY=... npm run build
    define: { __GOONG_KEY__: JSON.stringify(process.env.GOONG_KEY || '') },
  });
  const js = res.outputFiles.find(f => f.path.endsWith('.js')).text;
  const css = res.outputFiles.find(f => f.path.endsWith('.css'))?.text || '';
  const tpl = await readFile(path.join(HERE, `${name}.html`), 'utf8');
  return inlinePage(tpl, css, js);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--serve')) {
    http.createServer(async (req, res) => {
      try {
        const p = new URL(req.url, 'http://x').pathname;
        const name = p === '/' || p === '/index.html' ? 'index' : p.replace(/^\/|\.html$/g, '');
        if (!Object.hasOwn(PAGES, name)) { res.writeHead(404); res.end('Không tìm thấy'); return; }
        const html = await bundlePage(name, { dev: true });
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(html);
      } catch (e) { res.writeHead(500); res.end(String(e)); }
    }).listen(5173, () => console.log('Tiny Map: http://localhost:5173'));
  } else {
    const i = process.argv.indexOf('--out');
    if (i >= 0 && !process.argv[i + 1]) { console.error('lỗi: --out cần một thư mục'); process.exit(1); }
    const out = (i >= 0 ? process.argv[i + 1] : process.env.TINYMAP_OUT) || 'dist';
    await mkdir(out, { recursive: true });
    for (const name of Object.keys(PAGES)) {
      const html = await bundlePage(name);
      const file = path.join(out, `${name}.html`);
      await writeFile(file, html);
      console.log(`${file}  ${(html.length / 1024).toFixed(0)} KB`);
    }
  }
}
