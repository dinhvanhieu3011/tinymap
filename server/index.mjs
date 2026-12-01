// Máy chủ HTTP sa bàn: trang tĩnh trong dist/ + API đọc dự án + file mô hình (spec mục 5.1, 5.5).
// Chỉ dùng built-in của Node. Chạy: node server/index.mjs [--dev]   (PORT, HOST, SABAN_DATA)
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createStore, StoreError } from './store.mjs';

const gzip = promisify(zlib.gzip);

// Trùng khoá với PAGES trong build.mjs; không import tĩnh để chạy production không cần esbuild.
const PAGE_NAMES = ['index', 'saban', 'chitiet'];
const MODEL_FILE_RE = /^[0-9a-f]{64}\.(glb|png)$/;
const MODEL_TYPES = { glb: 'model/gltf-binary', png: 'image/png' };
const SEC = { 'X-Content-Type-Options': 'nosniff' };

class HttpError extends Error {
  constructor(status, loi) {
    super(loi);
    this.status = status;
    this.loi = loi;
  }
}

function acceptsGzip(req) {
  const h = String(req.headers['accept-encoding'] ?? '');
  return h.split(',').some(p => {
    const [name, ...params] = p.trim().toLowerCase().split(';');
    if (name !== 'gzip') return false;
    const q = params.map(s => s.trim()).find(s => s.startsWith('q='));
    return !q || Number(q.slice(2)) > 0;
  });
}

function sendBuffer(req, res, status, headers, body) {
  res.writeHead(status, { ...SEC, ...headers, 'Content-Length': body.length });
  res.end(req.method === 'HEAD' ? undefined : body);
}

async function sendJson(req, res, status, value, { compress = false } = {}) {
  let body = Buffer.from(JSON.stringify(value), 'utf8');
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  if (compress) {
    headers.Vary = 'Accept-Encoding';
    if (acceptsGzip(req)) {
      body = await gzip(body);
      headers['Content-Encoding'] = 'gzip';
    }
  }
  sendBuffer(req, res, status, headers, body);
}

// Lỗi → { status, loi }. Không lộ stack hay đường dẫn đĩa ra ngoài.
function describeError(e) {
  if (e instanceof HttpError) return { status: e.status, loi: e.loi };
  if (e instanceof StoreError) {
    if (e.code === 'BAD_ID') return { status: 400, loi: 'Mã dự án không hợp lệ.' };
    if (e.code === 'NOT_FOUND') return { status: 404, loi: 'Không tìm thấy dự án.' };
    if (e.code === 'CORRUPT') return { status: 500, loi: `Dữ liệu dự án bị hỏng hoặc thiếu: ${e.file ?? 'không rõ file'}.` };
    return { status: 500, loi: 'Lỗi dữ liệu máy chủ.' };
  }
  return { status: 500, loi: 'Lỗi máy chủ nội bộ.' };
}

export function createServer({ dataRoot, distRoot, dev = false, log = console.error } = {}) {
  if (!dataRoot || !distRoot) throw new TypeError('createServer cần dataRoot và distRoot');
  const store = createStore(dataRoot);
  const modelDir = path.resolve(dataRoot, 'mo-hinh');

  async function servePage(req, res, name) {
    let html;
    if (dev) {
      const { bundlePage } = await import('../build.mjs');
      html = await bundlePage(name, { dev: true });
    } else {
      try {
        html = await fsp.readFile(path.join(distRoot, `${name}.html`));
      } catch (e) {
        if (e.code === 'ENOENT' || e.code === 'ENOTDIR' || e.code === 'EISDIR') {
          throw new HttpError(404, `Chưa có ${name}.html trong dist — chạy npm run build.`);
        }
        throw e;
      }
    }
    sendBuffer(req, res, 200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': dev ? 'no-store' : 'no-cache',
    }, Buffer.from(html));
  }

  async function serveModel(req, res, ten) {
    const abs = path.join(modelDir, ten);
    let st;
    try {
      st = await fsp.stat(abs);
    } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') throw new HttpError(404, 'Không tìm thấy file mô hình.');
      throw e;
    }
    if (!st.isFile()) throw new HttpError(404, 'Không tìm thấy file mô hình.');
    const headers = {
      ...SEC,
      'Content-Type': MODEL_TYPES[ten.slice(ten.lastIndexOf('.') + 1)],
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Length': st.size,
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') { res.end(); return; }
    const rs = fs.createReadStream(abs);
    // pipeline huỷ luồng đọc khi client ngắt, và huỷ phản hồi khi đọc lỗi.
    pipeline(rs, res, err => {
      if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
        log(`[saban] lỗi đọc ${ten}: ${err.code ?? err.message}`);
        res.destroy();
      }
    });
  }

  async function route(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      throw new HttpError(405, 'Phương thức không được hỗ trợ (chỉ GET, HEAD).');
    }
    const rawUrl = req.url ?? '';
    if (!rawUrl.startsWith('/')) throw new HttpError(400, 'Đường dẫn không hợp lệ.');
    const rawPath = rawUrl.split(/[?#]/, 1)[0];
    // Giải mã từng đoạn đúng một lần; %2F trong đoạn không tách thêm đoạn.
    let seg;
    try {
      seg = rawPath.split('/').slice(1).map(decodeURIComponent);
    } catch {
      throw new HttpError(400, 'Đường dẫn mã hoá sai.');
    }

    if (seg.length === 1 && seg[0] === '') {
      res.writeHead(302, { ...SEC, Location: '/saban.html', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    if (seg.length === 1 && seg[0].endsWith('.html')) {
      const name = seg[0].slice(0, -5);
      if (PAGE_NAMES.includes(name)) return servePage(req, res, name);
    }
    if (seg[0] === 'api' && seg[1] === 'du-an') {
      if (seg.length === 2) return sendJson(req, res, 200, await store.listProjects(), { compress: true });
      if (seg.length === 4 && seg[3] === 'canh') return sendJson(req, res, 200, await store.readCanh(seg[2]), { compress: true });
      if (seg.length === 4 && seg[3] === 'lo-goc') return sendJson(req, res, 200, await store.readLoGoc(seg[2]), { compress: true });
    }
    if (seg.length === 3 && seg[0] === 'files' && seg[1] === 'mo-hinh' && MODEL_FILE_RE.test(seg[2])) {
      return serveModel(req, res, seg[2]);
    }
    throw new HttpError(404, 'Không tìm thấy đường dẫn.');
  }

  const server = http.createServer((req, res) => {
    route(req, res).catch(async e => {
      const { status, loi } = describeError(e);
      if (status >= 500) {
        const where = String(req.url ?? '').split(/[?#]/, 1)[0];
        log(`[saban] ${req.method} ${where} → ${status}: ${e?.name ?? 'Error'} ${e?.code ?? ''} ${e?.message ?? e}`);
      }
      try {
        if (res.headersSent) { res.destroy(); return; }
        await sendJson(req, res, status, { loi });
      } catch {
        res.destroy();
      }
    });
  });

  // Yêu cầu HTTP hỏng: trả 400 nếu còn ghi được, không để lỗi nổi lên làm sập tiến trình.
  server.on('clientError', (err, socket) => {
    if (socket.writable && !socket.destroyed) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    } else {
      socket.destroy();
    }
  });
  return server;
}

/** PORT từ biến môi trường: trống → 8080; số nguyên 0–65535 (0 = để hệ điều hành chọn); sai → null. */
export function parsePort(v) {
  if (v == null || String(v).trim() === '') return 8080;
  const s = String(v).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n <= 65535 ? n : null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dev = process.argv.includes('--dev');
  const port = parsePort(process.env.PORT);
  if (port == null) {
    console.error(`lỗi: PORT không hợp lệ: ${JSON.stringify(process.env.PORT)} (cần số nguyên 0–65535; 0 = cổng bất kỳ)`);
    process.exit(1);
  }
  const host = process.env.HOST || '127.0.0.1';
  const dataRoot = process.env.SABAN_DATA || 'data';
  const server = createServer({ dataRoot, distRoot: 'dist', dev });
  server.on('error', e => {
    console.error(`Không mở được cổng ${host}:${port}: ${e.code ?? e.message}`);
    process.exit(1);
  });
  server.listen(port, host, () => {
    const shown = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
    console.log(`Sa bàn: http://${shown}:${server.address().port}  (${dev ? 'dev' : 'dist'}, dữ liệu: ${dataRoot}, HOST=${host} — đặt biến HOST để đổi địa chỉ lắng nghe)`);
  });
}
