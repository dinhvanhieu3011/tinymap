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
import { modelRoutes } from './routes-models.mjs';
import { ctRoutes } from './routes-ct.mjs';

const gzip = promisify(zlib.gzip);

// Trùng khoá với PAGES trong build.mjs; không import tĩnh để chạy production không cần esbuild.
const PAGE_NAMES = ['index', 'saban', 'chitiet'];
const MODEL_FILE_RE = /^[0-9a-f]{64}\.(glb|png)$/;
const MODEL_TYPES = { glb: 'model/gltf-binary', png: 'image/png' };
const SEC = { 'X-Content-Type-Options': 'nosniff' };

class HttpError extends Error {
  /** close: đóng kết nối sau phản hồi (thân yêu cầu chưa đọc hết). extra: trường thêm vào thân JSON lỗi. */
  constructor(status, loi, { close = false, extra } = {}) {
    super(loi);
    this.status = status;
    this.loi = loi;
    this.close = close;
    this.extra = extra;
  }
}

const READ_METHODS = ['GET', 'HEAD'];
const ROUTE_METHODS = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE']);
const DEFAULT_JSON_LIMIT = 1_048_576;

/**
 * Đọc thân yêu cầu thành Buffer, đếm byte khi nhận. Vượt `limit` → HttpError(413, close) và ngừng đọc
 * (trình xử lý lỗi trả 413 rồi đóng kết nối). Không treo: client ngắt giữa chừng → HttpError(400).
 */
export function readBody(req, { limit = DEFAULT_JSON_LIMIT } = {}) {
  return new Promise((resolve, reject) => {
    const tooLarge = () => new HttpError(413, `Thân yêu cầu quá lớn (tối đa ${limit} byte).`, { close: true });
    const cl = req.headers['content-length'];
    if (cl !== undefined && Number(cl) > limit) { reject(tooLarge()); return; }
    const chunks = [];
    let size = 0;
    let done = false;
    const settle = (fn, v) => {
      if (done) return;
      done = true;
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onGone);
      req.off('close', onGone);
      fn(v);
    };
    const onData = c => {
      size += c.length;
      if (size > limit) { req.pause(); settle(reject, tooLarge()); } else chunks.push(c);
    };
    const onEnd = () => settle(resolve, Buffer.concat(chunks));
    const onGone = () => { if (!req.complete) settle(reject, new HttpError(400, 'Yêu cầu bị ngắt giữa chừng.', { close: true })); };
    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onGone);
    req.on('close', onGone);
  });
}

/** Đọc thân JSON: Content-Type phải application/json (415), rỗng/hỏng → 400, vượt limit → 413. */
export async function readJsonBody(req, { limit = DEFAULT_JSON_LIMIT } = {}) {
  const ct = String(req.headers['content-type'] ?? '').trim().toLowerCase();
  if (!ct.startsWith('application/json')) throw new HttpError(415, 'Content-Type phải là application/json.', { close: true });
  const buf = await readBody(req, { limit });
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Thân yêu cầu không phải JSON hợp lệ.');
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
  if (e instanceof HttpError) return { status: e.status, loi: e.loi, extra: e.extra };
  if (e instanceof StoreError) {
    if (e.code === 'CONFLICT') return { status: 409, loi: 'Dữ liệu đã bị đổi ở nơi khác — tải lại rồi thử lại.', extra: { revHienTai: e.revHienTai } };
    if (e.code === 'TOO_LARGE') return { status: 413, loi: 'Dữ liệu quá lớn.' };
    if (e.code === 'BAD_ID') return { status: 400, loi: 'Mã dự án không hợp lệ.' };
    if (e.code === 'NOT_FOUND') return { status: 404, loi: 'Không tìm thấy dự án.' };
    if (e.code === 'CORRUPT') return { status: 500, loi: `Dữ liệu dự án bị hỏng hoặc thiếu: ${e.file ?? 'không rõ file'}.` };
    return { status: 500, loi: 'Lỗi dữ liệu máy chủ.' };
  }
  return { status: 500, loi: 'Lỗi máy chủ nội bộ.' };
}

export function createServer({ dataRoot, distRoot, dev = false, log = console.error, extraRoutes = [], maxUploadMb } = {}) {
  if (!dataRoot || !distRoot) throw new TypeError('createServer cần dataRoot và distRoot');
  // Giới hạn tải GLB: tham số, hoặc SABAN_MAX_UPLOAD_MB, mặc định 200 MB.
  const uploadMb = maxUploadMb ?? Number(process.env.SABAN_MAX_UPLOAD_MB || 200);
  if (!Number.isFinite(uploadMb) || uploadMb <= 0) throw new TypeError(`maxUploadMb/SABAN_MAX_UPLOAD_MB phải là số dương, nhận ${uploadMb}`);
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

  const sendNoContent = res => { res.writeHead(204, { ...SEC, 'Cache-Control': 'no-store' }); res.end(); };
  const ctx = { store, log, readBody, readJsonBody, sendJson, sendNoContent, HttpError, maxUploadBytes: Math.floor(uploadMb * 1024 * 1024) };

  // Bảng route: { method, match(seg) → boolean, handler(req, res, ctx, seg) }. Route GET phục vụ cả HEAD.
  // Route ghi thêm ở module riêng (routes-models.mjs…) hoặc qua `extraRoutes`.
  const apiDuAn = (s, n, tail) => s.length === n && s[0] === 'api' && s[1] === 'du-an' && (tail === undefined || s[3] === tail);
  const routes = [
    { method: 'GET', match: s => s.length === 1 && s[0] === '', handler: (req, res) => {
      res.writeHead(302, { ...SEC, Location: '/saban.html', 'Cache-Control': 'no-store' });
      res.end();
    } },
    { method: 'GET', match: s => s.length === 1 && s[0].endsWith('.html') && PAGE_NAMES.includes(s[0].slice(0, -5)),
      handler: (req, res, c, s) => servePage(req, res, s[0].slice(0, -5)) },
    { method: 'GET', match: s => apiDuAn(s, 2),
      handler: async (req, res) => sendJson(req, res, 200, await store.listProjects(), { compress: true }) },
    { method: 'GET', match: s => apiDuAn(s, 4, 'canh'),
      handler: async (req, res, c, s) => sendJson(req, res, 200, await store.readCanh(s[2]), { compress: true }) },
    { method: 'GET', match: s => apiDuAn(s, 4, 'lo-goc'),
      handler: async (req, res, c, s) => sendJson(req, res, 200, await store.readLoGoc(s[2]), { compress: true }) },
    { method: 'GET', match: s => s.length === 3 && s[0] === 'files' && s[1] === 'mo-hinh' && MODEL_FILE_RE.test(s[2]),
      handler: (req, res, c, s) => serveModel(req, res, s[2]) },
    ...modelRoutes(ctx),
    ...ctRoutes(ctx),
    ...extraRoutes,
  ];
  for (const r of routes) {
    if (!ROUTE_METHODS.has(r.method) || typeof r.match !== 'function' || typeof r.handler !== 'function') {
      throw new TypeError('route cần method (GET/POST/PATCH/PUT/DELETE), match(seg), handler(req, res, ctx, seg)');
    }
  }

  async function route(req, res) {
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

    const matched = routes.filter(r => r.match(seg));
    if (!matched.length) throw new HttpError(404, 'Không tìm thấy đường dẫn.');
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    const hit = matched.find(r => r.method === method);
    if (hit) return hit.handler(req, res, ctx, seg);
    const allow = [...new Set(matched.map(r => r.method))].flatMap(m => (m === 'GET' ? READ_METHODS : [m])).join(', ');
    res.setHeader('Allow', allow);
    throw new HttpError(405, `Phương thức không được hỗ trợ (cho phép: ${allow}).`);
  }

  const server = http.createServer((req, res) => {
    route(req, res).catch(async e => {
      const { status, loi, extra } = describeError(e);
      if (status >= 500) {
        const where = String(req.url ?? '').split(/[?#]/, 1)[0];
        log(`[saban] ${req.method} ${where} → ${status}: ${e?.name ?? 'Error'} ${e?.code ?? ''} ${e?.message ?? e}`);
      }
      try {
        if (res.headersSent) { res.destroy(); return; }
        if (e instanceof HttpError && e.close) {
          // Thân yêu cầu chưa đọc hết: bỏ phần còn lại (không lưu) để client nhận được phản hồi thay vì bị RST;
          // quá 2 giây mà client vẫn chưa gửi xong thì ngắt hẳn kết nối.
          req.resume();
          const t = setTimeout(() => { if (!req.complete) req.socket?.destroy(); }, 2000);
          t.unref();
          res.once('close', () => clearTimeout(t));
          req.once('end', () => clearTimeout(t));
        }
        await sendJson(req, res, status, { loi, ...extra });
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
