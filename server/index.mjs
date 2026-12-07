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
import { tilesRoutes, CORS_3D } from './tiles/routes-3d.mjs';
import { statusRoutes } from './tiles/routes-status.mjs';
import { createTilesAuto } from './tiles/auto.mjs';

const gzip = promisify(zlib.gzip);

// Trùng khoá với PAGES trong build.mjs; không import tĩnh để chạy production không cần esbuild.
const PAGE_NAMES = ['index', 'saban', 'chitiet', 'xem'];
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
// OPTIONS: chỉ route /3d/ khai (preflight CORS); đường dẫn khác không có route OPTIONS nên vẫn 405 như cũ.
const ROUTE_METHODS = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS']);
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
  // so đúng kiểu media (bỏ tham số "; charset=…"): application/jsonx, application/json-patch+json… → 415
  const ct = String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
  if (ct !== 'application/json') throw new HttpError(415, 'Content-Type phải là application/json.', { close: true });
  const buf = await readBody(req, { limit });
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Thân yêu cầu không phải JSON hợp lệ.');
  }
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/** Tên máy (bỏ cổng, chữ thường) của giá trị Host / authority: 'a.b:80' → 'a.b', '[::1]:8080' → '[::1]'. Sai dạng → null. */
export function hostName(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return null;
  const m = s.match(/^(\[[0-9a-f:.]+\]|[^:[\]/\s@]+)(?::(\d{1,5}))?$/);
  return m ? m[1] : null;
}

/** Một mục danh sách cho phép (từ HOST / SABAN_ALLOWED_HOSTS) → tên máy chuẩn; IPv6 trần được bọc []. */
function normAllowed(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return null;
  if (s.includes(':') && !s.startsWith('[') && /^[0-9a-f:.]+$/.test(s)) return `[${s}]`;
  return hostName(s);
}

/**
 * Danh sách Host được phép (chống DNS rebinding): localhost / 127.0.0.1 / [::1] + HOST (khi không phải 0.0.0.0/::)
 * + SABAN_ALLOWED_HOSTS (phân cách dấu phẩy). Mọi cổng đều nhận.
 */
export function defaultAllowedHosts(env = process.env) {
  const out = new Set(LOOPBACK);
  const h = String(env.HOST ?? '').trim();
  if (h && h !== '0.0.0.0' && h !== '::') { const n = normAllowed(h); if (n) out.add(n); }
  for (const x of String(env.SABAN_ALLOWED_HOSTS ?? '').split(',')) { const n = normAllowed(x); if (n) out.add(n); }
  return [...out];
}

/**
 * Chặn yêu cầu từ trang lạ (spec: máy chủ chỉ cho máy này/mạng đã khai): Host phải thuộc danh sách (thiếu → 403);
 * lệnh ghi còn bị chặn khi có Origin mà tên máy không thuộc danh sách, hoặc Sec-Fetch-Site: cross-site. Trả lỗi hoặc null.
 */
export function checkRequestOrigin(req, allowed) {
  const host = hostName(req.headers.host);
  if (!host || !allowed.has(host)) return 'Host không được phép (chỉ nhận localhost hoặc tên đã khai trong SABAN_ALLOWED_HOSTS).';
  if (WRITE_METHODS.has(req.method)) {
    const origin = req.headers.origin;
    if (origin !== undefined) {
      let oh = null;
      try { oh = origin === 'null' ? null : hostName(new URL(origin).host); } catch { oh = null; }
      if (!oh || !allowed.has(oh)) return 'Lệnh ghi từ trang khác nguồn bị từ chối.';
    }
    if (String(req.headers['sec-fetch-site'] ?? '').toLowerCase() === 'cross-site') return 'Lệnh ghi từ trang khác nguồn bị từ chối.';
  }
  return null;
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

/**
 * Đoạn đường dẫn thô (trước ?#) giải mã từng đoạn; đoạn mã hoá sai giữ nguyên. Chỉ dùng để nhận ra /3d/ và che khoá khi in log —
 * định tuyến vẫn giải mã ở route() và trả 400 khi sai.
 */
function rawSegments(url) {
  return String(url ?? '').split(/[?#]/, 1)[0].split('/').slice(1).map(s => { try { return decodeURIComponent(s); } catch { return s; } });
}
/** Đường dẫn để in log: /3d/k/<khoa>/… chỉ giữ 4 ký tự đầu của khoá. */
export function logPath(url) {
  const s = rawSegments(url);
  if (s[0] === '3d' && s[1] === 'k' && s.length > 2) return `/3d/k/${s[2].slice(0, 4)}…/${s.slice(3).join('/')}`;
  return String(url ?? '').split(/[?#]/, 1)[0];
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

/**
 * allowedHosts: danh sách tên máy (không cổng) được phép trong Host; mặc định defaultAllowedHosts(process.env).
 * Thiếu Host (HTTP/1.0) → 403 như Host lạ.
 * tiles: bật dựng tile tự động (tiles/auto.mjs) — true/false; không truyền → theo SABAN_TILES === '1'. Tắt (mặc định): không lịch,
 * không tiến trình con, không hẹn giờ. Bật: mỗi lần ghi JSON của store lên lịch dựng; `server.tiles = { scheduler, start, stop,
 * idle }` — lịch chỉ chạy sau `server.tiles.start()` (CLI gọi khi đã lắng nghe), dừng và giết worker khi server 'close'.
 * tilesQuietMs / tilesPollMs: thời gian gộp / chu kỳ poll (mặc định 90 s / 5 phút); tilesRun(duAn): thay worker thật (test).
 */
export function createServer({ dataRoot, distRoot, dev = false, log = console.error, extraRoutes = [], maxUploadMb, allowedHosts, tilesRoot, quyenFile,
  tiles, tilesQuietMs, tilesPollMs, tilesRun } = {}) {
  if (!dataRoot || !distRoot) throw new TypeError('createServer cần dataRoot và distRoot');
  const allowed = new Set((allowedHosts ?? defaultAllowedHosts()).map(normAllowed).filter(Boolean));
  // Giới hạn tải GLB: tham số, hoặc SABAN_MAX_UPLOAD_MB, mặc định 200 MB.
  const uploadMb = maxUploadMb ?? Number(process.env.SABAN_MAX_UPLOAD_MB || 200);
  if (!Number.isFinite(uploadMb) || uploadMb <= 0) throw new TypeError(`maxUploadMb/SABAN_MAX_UPLOAD_MB phải là số dương, nhận ${uploadMb}`);
  const tilesOn = tiles === undefined ? process.env.SABAN_TILES === '1' : tiles === true;
  let auto = null;
  const store = createStore(dataRoot, tilesOn ? { onWrite: p => auto?.touch(p) } : {});
  if (tilesOn) auto = createTilesAuto({ dataRoot, distRoot, store, log, run: tilesRun, quietMs: tilesQuietMs, pollMs: tilesPollMs });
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
    // /api/du-an/<id>/ban-xem: trạng thái bản xem công khai cho trang sửa (chỉ đọc, kể cả khi tắt dựng tile)
    ...statusRoutes(ctx, { tilesRoot: tilesRoot ?? path.join(dataRoot, 'tiles') }),
    // /3d/…: chỉ GET/HEAD/OPTIONS (lệnh ghi → 405 Allow: GET, HEAD, OPTIONS)
    ...tilesRoutes(ctx, { tilesRoot: tilesRoot ?? path.join(dataRoot, 'tiles'), quyenFile: quyenFile ?? path.join(dataRoot, '3d-quyen.json') }),
    ...extraRoutes,
  ];
  for (const r of routes) {
    if (!ROUTE_METHODS.has(r.method) || typeof r.match !== 'function' || typeof r.handler !== 'function') {
      throw new TypeError('route cần method (GET/POST/PATCH/PUT/DELETE/OPTIONS), match(seg), handler(req, res, ctx, seg)');
    }
  }

  async function route(req, res) {
    // CORS cho mọi phản hồi /3d/ (kể cả 403/404/405/500): đặt trước mọi kiểm tra, writeHead sau đó gộp vào
    if (rawSegments(req.url)[0] === '3d') for (const [k, v] of Object.entries(CORS_3D)) res.setHeader(k, v);
    // Trước mọi định tuyến: chống DNS rebinding / CSRF (Host lạ, Origin lạ, Sec-Fetch-Site: cross-site khi ghi).
    const cam = checkRequestOrigin(req, allowed);
    if (cam) throw new HttpError(403, cam, { close: WRITE_METHODS.has(req.method) });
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
        log(`[saban] ${req.method} ${logPath(req.url)} → ${status}: ${e?.name ?? 'Error'} ${e?.code ?? ''} ${e?.message ?? e}`);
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
  if (auto) {
    server.tiles = { scheduler: auto.scheduler, start: auto.start, stop: auto.stop, idle: auto.idle };
    server.on('close', () => auto.stop());
  }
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
    if (server.tiles) {
      server.tiles.start();
      console.log('Dựng tile tự động: bật (SABAN_TILES=1)');
    }
    const wild = host === '0.0.0.0' || host === '::';
    const shown = wild ? 'localhost' : host;
    console.log(`Sa bàn: http://${shown}:${server.address().port}  (${dev ? 'dev' : 'dist'}, dữ liệu: ${dataRoot}, HOST=${host} — đặt biến HOST để đổi địa chỉ lắng nghe)`);
    console.log(`Host được phép: ${defaultAllowedHosts().join(', ')}`);
    if (wild) {
      console.warn(`Cảnh báo: HOST=${host} mở cho cả mạng và CHƯA có đăng nhập — ai vào được máy này đều sửa/xoá được dữ liệu. `
        + 'Máy khác trong mạng LAN cần SABAN_ALLOWED_HOSTS=<ip-hoặc-tên-máy-này> (nếu không sẽ nhận 403).');
    }
  });
}
