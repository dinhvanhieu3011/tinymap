// Route công bố 3D Tiles (spec 5.5). index.mjs gọi tilesRoutes(ctx, { tilesRoot, quyenFile }) và gắn CORS_3D cho mọi đường dẫn /3d/….
//   GET /3d/                                  danh mục dự án người gọi đọc được (JSON)
//   GET /3d/<duAn>/[?f=html]                  danh mục lớp người gọi đọc được (JSON | HTML)
//   GET /3d/<duAn>/<lop>/tileset.json         tileset nhỏ sinh động: gốc trỏ `../v<rev>/<lop>/tileset.json` (tương đối)
//   GET /3d/<duAn>/v<rev>/<lop>/<tệp…>        tệp tile bất biến (.json | .glb), có Range một khoảng
//   GET /3d/<duAn>/{meta,mang-duong}.json     của bản hiện hành (meta bỏ `dauVao`, chỉ giữ lớp đọc được)
//   GET /3d/k/<khoa>/…                        như trên, người gọi xác định bằng khoá
//   OPTIONS /3d/…                             204 + CORS
// Không có quyền và không tồn tại trả CÙNG một 404 (thân, header). Quyền kiểm TRƯỚC mọi thao tác đĩa (lấy từ tệp quyền, không từ
// readdir), nên lời từ chối không phụ thuộc dự án/lớp có tồn tại hay không. Mã dự án `k` bị chiếm làm tiền tố khoá.
// Tệp tile: chỉ dưới `<tilesRoot>/<duAn>/v<rev>/<lop>/`, mỗi đoạn [A-Za-z0-9._-] (không bắt đầu/kết thúc bằng '.'), kiểm path.relative
// rồi realpath (symlink/junction được theo, nhưng đích phải còn trong `<tilesRoot>/<duAn>`), mở rồi fstat: chỉ tệp thường.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { ID_RE } from '../store.mjs';
import { loadQuyen, canRead, LOP_3D, TAT_CA_LOP } from './quyen.mjs';

/** Header CORS trên mọi phản hồi /3d/ (kể cả lỗi). */
export const CORS_3D = Object.freeze({
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, ETag',
});
/** Header thêm cho OPTIONS (preflight). */
export const CORS_PREFLIGHT = Object.freeze({
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, If-None-Match, If-Modified-Since, Content-Type',
  'Access-Control-Max-Age': '86400',
});
export const IMMUTABLE = 'public, max-age=31536000, immutable';
/** Thân 404 duy nhất của /3d/ (không tồn tại = không có quyền). */
export const KHONG_THAY = 'Không tìm thấy.';

const MO_TA = {
  'duong-nuoc': 'Đường, cầu, trụ cầu, đèn tín hiệu, mặt nước, tường rào',
  'nha': 'Nhà (khối chính, chi tiết, bồn)',
  'cay-den': 'Cây, đèn, xe đỗ, pin mặt trời',
  'cong-trinh': 'Công trình đặt từ thư viện mô hình',
  'mat-phang': 'Khối nền, mảng xanh, sân, bãi đỗ, vỉa hè, dải phân cách',
  'lo': 'Mặt phẳng lô đất kèm thuộc tính',
  'tat-ca': 'Tileset gộp: đường-nước, nhà, cây-đèn, công trình',
};
const TYPES = { '.json': 'application/json; charset=utf-8', '.glb': 'model/gltf-binary' };
const REV_RE = /^v[1-9]\d{0,8}$/;
const SEG_RE = /^[A-Za-z0-9_-](?:[A-Za-z0-9._-]{0,253}[A-Za-z0-9_-])?$/;
// tên thiết bị của Windows (CON, NUL.glb…): mở chúng không ra tệp trên đĩa
const WIN_DEVICE_RE = /^(con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(\.|$)/i;
const MAX_DEPTH = 4;
const SEC = { 'X-Content-Type-Options': 'nosniff' };

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const inside = (base, p) => { const r = path.relative(base, p); return r !== '' && !r.startsWith('..') && !path.isAbsolute(r); };

export function tilesRoutes(ctx, { tilesRoot, quyenFile } = {}) {
  if (!tilesRoot || !quyenFile) throw new TypeError('tilesRoutes cần tilesRoot và quyenFile');
  const { HttpError, log } = ctx;
  const root = path.resolve(tilesRoot);
  const quyen = loadQuyen(quyenFile, { log });
  const notFound = () => new HttpError(404, KHONG_THAY);
  // bản đã công bố là bất biến: nhớ thông tin của rev gần nhất theo dự án
  const cache = new Map();

  function send(req, res, status, headers, body) {
    res.writeHead(status, { ...SEC, ...headers, 'Content-Length': body.length });
    res.end(req.method === 'HEAD' ? undefined : body);
  }
  const sendJson = (req, res, value) => send(req, res, 200, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-cache' }, Buffer.from(JSON.stringify(value), 'utf8'));

  async function readJson(p) {
    return JSON.parse(await fsp.readFile(p, 'utf8'));
  }
  /** Con trỏ bản hiện hành → rev | null (không có, hỏng → null). */
  async function currentRev(duAn) {
    try {
      const p = await readJson(path.join(root, duAn, 'hien-hanh.json'));
      return Number.isInteger(p?.rev) && p.rev > 0 ? { rev: p.rev, ngayDung: p.ngayDung ?? null } : null;
    } catch {
      return null;
    }
  }
  /** Bản hiện hành: { rev, ngayDung, meta, lops: { lop → { bytes, tiles, boundingVolume, geometricError } } } | null. */
  async function current(duAn) {
    const ptr = await currentRev(duAn);
    if (!ptr) return null;
    const hit = cache.get(duAn);
    if (hit && hit.rev === ptr.rev) return { ...hit, ngayDung: ptr.ngayDung ?? hit.ngayDung };
    const dir = path.join(root, duAn, `v${ptr.rev}`);
    let meta, ts = null;
    try {
      meta = await readJson(path.join(dir, 'meta.json'));
      if (Array.isArray(meta.tatCa) && meta.tatCa.length) ts = await readJson(path.join(dir, 'tat-ca', 'tileset.json'));
    } catch (e) {
      // bản hiện hành thiếu/hỏng: coi như chưa công bố (một dự án hỏng không làm hỏng danh mục chung)
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') log(`[3d] ${duAn} v${ptr.rev}: không đọc được meta/tat-ca (${e.code ?? e.name})`);
      return null;
    }
    const lops = {};
    for (const [lop, l] of Object.entries(isObj(meta.layers) ? meta.layers : {})) {
      if (LOP_3D.includes(lop) && lop !== 'tat-ca' && isObj(l)) lops[lop] = { bytes: l.bytes, tiles: l.tiles, boundingVolume: l.boundingVolume, geometricError: l.geometricError };
    }
    const tatCa = Array.isArray(meta.tatCa) ? meta.tatCa.filter(l => lops[l]) : [];
    if (tatCa.length && isObj(ts?.root)) {
      lops['tat-ca'] = {
        bytes: tatCa.reduce((s, l) => s + (lops[l].bytes ?? 0), 0),
        tiles: tatCa.reduce((s, l) => s + (lops[l].tiles ?? 0), 0),
        boundingVolume: ts.root.boundingVolume,
        geometricError: ts.geometricError,
      };
    }
    const v = { rev: ptr.rev, ngayDung: ptr.ngayDung ?? meta.ngayDung ?? null, meta, lops };
    cache.set(duAn, v);
    return v;
  }
  async function trangThai(duAn) {
    try {
      const t = await readJson(path.join(root, duAn, 'trang-thai.json'));
      return { dangDung: t?.dangDung === true, loi: typeof t?.loi === 'string' ? t.loi : null };
    } catch {
      return { dangDung: false, loi: null };
    }
  }

  // Lớp (theo thứ tự LOP_3D) người gọi đọc được trong dự án — chỉ từ tệp quyền, không chạm đĩa tile.
  const readable = (q, khoa, duAn) => LOP_3D.filter(lop => canRead(q, { khoa, duAn, lop }));
  // tệp dưới v<rev>/<lop>/: được đọc lop, hoặc lop thuộc tat-ca và được đọc tat-ca (tileset ngoài của tat-ca trỏ sang đó)
  const canReadFiles = (q, khoa, duAn, lop) => canRead(q, { khoa, duAn, lop }) || (TAT_CA_LOP.includes(lop) && canRead(q, { khoa, duAn, lop: 'tat-ca' }));

  /**
   * Mở `abs` (phải nằm dưới `base`, `base` nằm trong `project`). Symlink/junction được theo, nhưng sau realpath: thư mục `base` vẫn
   * phải nằm trong (hoặc là) thư mục dự án, và tệp phải nằm trong `base`. Chỉ tệp thường (fstat trên chính handle đã mở).
   * → { fh, size } | null.
   */
  async function openInside(project, base, abs) {
    if (!inside(project, base) || !inside(base, abs)) return null;
    let real, realBase, realProject;
    try {
      [real, realBase, realProject] = await Promise.all([fsp.realpath(abs), fsp.realpath(base), fsp.realpath(project)]);
    } catch (e) {
      if (['ENOENT', 'ENOTDIR', 'ELOOP', 'EINVAL', 'ENAMETOOLONG', 'EACCES', 'EPERM', 'EISDIR'].includes(e.code)) return null;
      throw e;
    }
    if (!inside(realProject, realBase) || !inside(realBase, real)) return null;
    let fh;
    try {
      fh = await fsp.open(real, 'r');
    } catch (e) {
      if (['ENOENT', 'ENOTDIR', 'EISDIR', 'EACCES', 'EPERM'].includes(e.code)) return null;
      throw e;
    }
    try {
      const st = await fh.stat();
      if (!st.isFile()) { await fh.close(); return null; }
      return { fh, size: st.size };
    } catch (e) {
      await fh.close();
      throw e;
    }
  }

  /** "bytes=a-b" | "bytes=a-" | "bytes=-n" (một khoảng) → { start, end } | 'khong-thoa' | null (bỏ qua, trả cả tệp). */
  function parseRange(h, size) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(h).trim());
    if (!m || (m[1] === '' && m[2] === '')) return null;
    let start, end;
    if (m[1] === '') {
      const n = Number(m[2]);
      if (n === 0) return 'khong-thoa';
      start = Math.max(0, size - n); end = size - 1;
    } else {
      start = Number(m[1]);
      end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
      if (m[2] !== '' && Number(m[2]) < start) return null;
    }
    if (start >= size) return 'khong-thoa';
    return { start, end };
  }

  async function serveFile(req, res, duAn, base, abs, { cache: cc, range = false }) {
    const f = await openInside(path.join(root, duAn), base, abs);
    if (!f) throw notFound();
    const { fh, size } = f;
    const headers = { ...SEC, 'Content-Type': TYPES[path.extname(abs)], 'Cache-Control': cc };
    let status = 200, start = 0, end = size - 1;
    if (range) {
      headers['Accept-Ranges'] = 'bytes';
      const r = req.headers.range !== undefined && req.headers['if-range'] === undefined ? parseRange(req.headers.range, size) : null;
      if (r === 'khong-thoa') {
        await fh.close();
        res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}`, 'Content-Length': 0 });
        res.end();
        return;
      }
      if (r) { status = 206; ({ start, end } = r); headers['Content-Range'] = `bytes ${start}-${end}/${size}`; }
    }
    headers['Content-Length'] = size === 0 ? 0 : end - start + 1;
    res.writeHead(status, headers);
    if (req.method === 'HEAD' || size === 0) { await fh.close(); res.end(); return; }
    const rs = fh.createReadStream({ start, end, autoClose: true });
    pipeline(rs, res, err => {
      if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
        log(`[3d] lỗi đọc ${path.relative(root, abs)}: ${err.code ?? err.message}`);
        res.destroy();
      }
    });
  }

  function catalogueHtml(c) {
    const rows = c.layers.map(l => `<tr><td><a href="${esc(l.url)}">${esc(l.lop)}</a></td><td>${esc(l.moTa)}</td><td>${esc(l.tiles)}</td><td>${esc(((l.bytes ?? 0) / 1048576).toFixed(1))} MB</td></tr>`).join('\n');
    const trangThaiDong = c.dangDung ? 'đang cập nhật…' : c.loi ? `lỗi dựng: ${c.loi}` : 'sẵn sàng';
    return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>3D Tiles — ${esc(c.duAn)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:16px;max-width:900px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ccc;padding:4px 8px;text-align:left}</style>
</head><body>
<h1>3D Tiles — ${esc(c.duAn)}</h1>
<p>Phiên bản v${esc(c.rev)} · dựng lúc ${esc(c.ngayDung ?? '')} · ${esc(trangThaiDong)}</p>
<p>Vùng: kinh độ ${esc(c.vung?.tay)}–${esc(c.vung?.dong)}, vĩ độ ${esc(c.vung?.nam)}–${esc(c.vung?.bac)}, cao ${esc(c.vung?.thap)}–${esc(c.vung?.cao)} m (ellipsoid)</p>
<table><thead><tr><th>Lớp</th><th>Nội dung</th><th>Số ô</th><th>Dung lượng</th></tr></thead><tbody>
${rows}
</tbody></table>
</body></html>
`;
  }

  async function handleGet(req, res, seg) {
    const q = quyen.get();
    let rest = seg.slice(1);
    let khoa = null;
    let prefix = '/3d/';
    if (rest[0] === 'k') {
      if (rest.length < 2) throw notFound();
      khoa = rest[1];
      prefix = `/3d/k/${encodeURIComponent(khoa)}/`;
      rest = rest.slice(2);
    }

    // GET /3d/ — danh mục dự án: ứng viên lấy từ tệp quyền (không readdir)
    if (rest.length === 0 || (rest.length === 1 && rest[0] === '')) {
      const ids = new Set();
      if (khoa === null) { if (isObj(q.congKhai)) for (const id of Object.keys(q.congKhai)) ids.add(id); }
      else { for (const e of Object.values(q.khoa ?? {})) if (isObj(e?.lop)) for (const id of Object.keys(e.lop)) ids.add(id); }
      const duAns = [];
      for (const duAn of [...ids].filter(id => ID_RE.test(id) && id !== 'k').sort()) {
        const lops = readable(q, khoa, duAn);
        if (!lops.length) continue;
        const v = await current(duAn);
        if (!v || !lops.some(l => v.lops[l])) continue;
        duAns.push({ duAn, rev: v.rev, ngayDung: v.ngayDung, url: `${prefix}${duAn}/` });
      }
      if (khoa !== null && !duAns.length) throw notFound();
      sendJson(req, res, { duAn: duAns });
      return;
    }

    const duAn = rest[0];
    if (!ID_RE.test(duAn) || duAn === 'k') throw notFound();
    const lops = readable(q, khoa, duAn);
    if (!lops.length) throw notFound();
    const sub = rest.slice(1);

    // GET /3d/<duAn>/ — danh mục lớp
    if (sub.length === 0 || (sub.length === 1 && sub[0] === '')) {
      const v = await current(duAn);
      const layers = v ? lops.filter(l => v.lops[l]) : [];
      if (!layers.length) throw notFound();
      const tt = await trangThai(duAn);
      const c = {
        duAn, rev: v.rev, ngayDung: v.ngayDung, dangDung: tt.dangDung, loi: tt.loi,
        goc: v.meta.goc ?? null, vung: v.meta.vung ?? null,
        layers: layers.map(lop => ({
          lop, moTa: MO_TA[lop], url: `${prefix}${duAn}/${lop}/tileset.json`,
          bytes: v.lops[lop].bytes ?? null, tiles: v.lops[lop].tiles ?? null, boundingVolume: v.lops[lop].boundingVolume,
        })),
      };
      if (new URL(req.url, 'http://x').searchParams.get('f') === 'html') {
        send(req, res, 200, {
          'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
        }, Buffer.from(catalogueHtml(c), 'utf8'));
      } else {
        sendJson(req, res, c);
      }
      return;
    }

    // GET /3d/<duAn>/<lop>/tileset.json — tileset nhỏ trỏ bản hiện hành
    if (sub.length === 2 && sub[1] === 'tileset.json' && LOP_3D.includes(sub[0])) {
      const lop = sub[0];
      if (!lops.includes(lop)) throw notFound();
      const v = await current(duAn);
      const l = v?.lops[lop];
      if (!l) throw notFound();
      // không transform ở đây: gốc tileset của lớp đã mang ENU→ECEF (áp đúng một lần); boundingVolume của meta đã ở ECEF
      sendJson(req, res, {
        asset: { version: '1.1' },
        geometricError: l.geometricError,
        root: { boundingVolume: l.boundingVolume, geometricError: l.geometricError, refine: 'ADD', content: { uri: `../v${v.rev}/${lop}/tileset.json` } },
      });
      return;
    }

    // GET /3d/<duAn>/meta.json | mang-duong.json — của bản hiện hành
    if (sub.length === 1 && (sub[0] === 'meta.json' || sub[0] === 'mang-duong.json')) {
      const v = await current(duAn);
      if (!v || !lops.some(l => v.lops[l])) throw notFound();
      if (sub[0] === 'meta.json') {
        const { dauVao, layers, ...m } = v.meta;
        sendJson(req, res, { ...m, layers: Object.fromEntries(Object.entries(isObj(layers) ? layers : {}).filter(([l]) => canReadFiles(q, khoa, duAn, l))) });
        return;
      }
      const base = path.join(root, duAn, `v${v.rev}`);
      await serveFile(req, res, duAn, base, path.join(base, 'mang-duong.json'), { cache: 'no-cache' });
      return;
    }

    // GET /3d/<duAn>/v<rev>/<lop>/<tệp…> — bất biến
    if (sub.length >= 3 && sub.length <= 2 + MAX_DEPTH && REV_RE.test(sub[0]) && LOP_3D.includes(sub[1])) {
      const lop = sub[1];
      if (!canReadFiles(q, khoa, duAn, lop)) throw notFound();
      const file = sub.slice(2);
      if (!file.every(s => SEG_RE.test(s) && !WIN_DEVICE_RE.test(s))) throw notFound();
      if (!TYPES[path.extname(file[file.length - 1])]) throw notFound();
      const base = path.join(root, duAn, sub[0], lop);
      await serveFile(req, res, duAn, base, path.join(base, ...file), { cache: IMMUTABLE, range: true });
      return;
    }
    throw notFound();
  }

  const is3d = s => s[0] === '3d';
  return [
    { method: 'GET', match: is3d, handler: (req, res, c, seg) => handleGet(req, res, seg) },
    { method: 'OPTIONS', match: is3d, handler: (req, res) => {
      res.writeHead(204, { ...SEC, ...CORS_PREFLIGHT, 'Cache-Control': 'no-cache' });
      res.end();
    } },
  ];
}
