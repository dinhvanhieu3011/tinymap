// Route thư viện mô hình GLB (spec 5.5, 5.7): nhập, đổi tên/loại, thay file, ảnh xem trước, xoá, liệt kê.
// index.mjs gọi modelRoutes(ctx) và đưa vào bảng route. Tệp `<sha>.glb|png` bất biến, theo băm: không bao giờ bị xoá
// (thay file/xoá mô hình chỉ đổi thư viện) — "dọn rác" tệp mồ côi là việc làm sau.
import { createHash } from 'node:crypto';
import { ModelError, prepareModel, saveModel, hintLoai, canhBaoDonVi } from './models.mjs';

const LIB = 'mo-hinh/thu-vien.json';
const LIB_DEFAULTS = { rev: 0, mh: [] };
const LOAI = ['cong-trinh', 'cay', 'den', 'khac'];
const HE_SO = [0.001, 0.01, 1];
const GLB_TYPES = ['model/gltf-binary', 'application/octet-stream'];
const MAX_PNG = 2 * 1024 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_TEN = 80;
const MAX_GHI_CHU = 2000;
const LOI_CONFLICT = 'Dữ liệu đã bị đổi ở nơi khác — tải lại rồi thử lại.';

const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);
const sha256 = data => createHash('sha256').update(data).digest('hex');

/** Bỏ ký tự điều khiển, cắt khoảng trắng, tối đa MAX_TEN ký tự (theo điểm mã). Rỗng → ''. */
function cleanTen(v) {
  const s = String(v).replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
  return Array.from(s).slice(0, MAX_TEN).join('').trim();
}

export function modelRoutes(ctx) {
  const { store, readBody, readJsonBody, sendJson, sendNoContent, HttpError, maxUploadBytes } = ctx;

  // Lỗi sớm khi thân yêu cầu chưa đọc: close để máy chủ xả phần còn lại và client nhận được phản hồi.
  const early = (status, loi, extra) => new HttpError(status, loi, { close: true, extra });
  const query = req => new URL(req.url, 'http://localhost').searchParams;
  const ctype = req => String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();

  function needType(req, allowed) {
    if (!allowed.includes(ctype(req))) throw early(415, `Content-Type phải là ${allowed.join(' hoặc ')}.`);
  }
  function parseRev(q) {
    const v = q.get('rev');
    if (v === null) throw early(400, 'Thiếu rev (số phiên bản thư viện hiện tại).');
    if (!/^\d+$/.test(v)) throw early(400, 'rev phải là số nguyên không âm.');
    return Number(v);
  }
  function parseHeSo(q, fallback) {
    const v = q.get('heSo');
    if (v === null) return fallback;
    const n = Number(v);
    if (v.trim() === '' || !HE_SO.includes(n)) throw early(400, 'heSo phải là 0.001, 0.01 hoặc 1.');
    return n;
  }
  function parseLoai(q) {
    const v = q.get('loai');
    if (v === null) return undefined;
    if (!LOAI.includes(v)) throw early(400, `loai phải là một trong: ${LOAI.join(', ')}.`);
    return v;
  }
  function parseTen(q) {
    const v = q.get('ten');
    if (v === null) return 'Mô hình';
    const t = cleanTen(v);
    if (!t) throw early(400, 'Tên mô hình trống.');
    return t;
  }

  async function readLib() {
    const d = await store.readJsonSafe(LIB);
    return { mh: Array.isArray(d?.mh) ? d.mh : [], rev: Number.isFinite(d?.rev) ? d.rev : 0 };
  }
  /** Kiểm sớm (trước khi đọc thân/tối ưu): mô hình có tồn tại (404) và rev còn mới (409). Kiểm lại trong updateDoc. */
  async function precheck(id, rev) {
    const lib = await readLib();
    const mh = lib.mh.find(a => a?.id === id);
    if (!mh) throw early(404, 'Không tìm thấy mô hình.');
    if (rev !== lib.rev) throw early(409, LOI_CONFLICT, { revHienTai: lib.rev });
    return mh;
  }
  const notFound = () => new HttpError(404, 'Không tìm thấy mô hình.');

  async function withModelErrors(fn) {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ModelError) throw new HttpError(422, e.message, { extra: { ma: e.code } });
      throw e;
    }
  }

  const apiMh = (s, n, tail) => s.length === n && s[0] === 'api' && s[1] === 'mo-hinh' && (tail === undefined || s[3] === tail);

  return [
    { method: 'GET', match: s => apiMh(s, 2),
      handler: async (req, res) => sendJson(req, res, 200, await readLib(), { compress: true }) },

    // Nhập mới. Không cần rev (thêm vào cuối, cùng byte → trả Asset cũ). `ten`/`loai`/`heSo` chỉ áp cho mô hình MỚI;
    // đổi mô hình có sẵn bằng PATCH / PUT file.
    { method: 'POST', match: s => apiMh(s, 2),
      handler: async (req, res) => {
        needType(req, GLB_TYPES);
        const q = query(req);
        const heSo = parseHeSo(q, 1);
        const loai = parseLoai(q);
        const ten = parseTen(q);
        const buf = await readBody(req, { limit: maxUploadBytes });
        const asset = await withModelErrors(() => saveModel({ store, buf, ten, loai: loai ?? hintLoai(ten), heSo }));
        const { canhBao = [], ...mh } = asset;
        await sendJson(req, res, 201, { mh, canhBao, rev: (await readLib()).rev });
      } },

    { method: 'PATCH', match: s => apiMh(s, 3),
      handler: async (req, res, c, s) => {
        const body = await readJsonBody(req);
        if (!isObj(body)) throw new HttpError(400, 'Thân yêu cầu phải là đối tượng JSON.');
        if (!Number.isInteger(body.rev) || body.rev < 0) throw new HttpError(400, 'Thiếu rev (số nguyên không âm).');
        const patch = {};
        if (body.ten !== undefined) {
          const t = typeof body.ten === 'string' ? cleanTen(body.ten) : '';
          if (!t) throw new HttpError(400, 'Tên mô hình trống hoặc không hợp lệ.');
          patch.ten = t;
        }
        if (body.loai !== undefined) {
          if (!LOAI.includes(body.loai)) throw new HttpError(400, `loai phải là một trong: ${LOAI.join(', ')}.`);
          patch.loai = body.loai;
        }
        if (body.ghiChu !== undefined) {
          if (typeof body.ghiChu !== 'string' || body.ghiChu.length > MAX_GHI_CHU) throw new HttpError(400, `ghiChu phải là chuỗi ≤ ${MAX_GHI_CHU} ký tự.`);
          patch.ghiChu = body.ghiChu;
        }
        if (!Object.keys(patch).length) throw new HttpError(400, 'Không có trường nào để sửa (ten, loai, ghiChu).');
        let out;
        const r = await store.updateDoc(LIB, doc => {
          const mh = (doc.mh ?? []).find(a => a?.id === s[2]);
          if (!mh) throw notFound();
          Object.assign(mh, patch);
          out = mh;
        }, { rev: body.rev, defaults: LIB_DEFAULTS });
        await sendJson(req, res, 200, { mh: out, rev: r.rev });
      } },

    // Thay file, giữ id (mọi chỗ đặt chỉ tham chiếu `moHinh = id`). ?heSo= mặc định giữ heSo hiện có; cùng byte + heSo khác
    // → cập nhật tại chỗ (chạy lại đường ống để tính lại bbox). File cũ KHÔNG bị xoá. Bản tối ưu ĐỔI (sha mới) → ảnh xem trước
    // cũ không còn đúng: đặt `anh = null` cùng lần ghi (trình duyệt dựng lại ảnh rồi PUT /anh); chỉ đổi heSo thì giữ `anh`.
    { method: 'PUT', match: s => apiMh(s, 4, 'file'),
      handler: async (req, res, c, s) => {
        needType(req, GLB_TYPES);
        const q = query(req);
        const rev = parseRev(q);
        const cu = await precheck(s[2], rev);
        const heSo = parseHeSo(q, cu.heSo ?? 1);
        const buf = await readBody(req, { limit: maxUploadBytes });
        const p = await withModelErrors(() => prepareModel({ store, buf, heSo }));
        let out;
        const r = await store.updateDoc(LIB, doc => {
          const mh = (doc.mh ?? []).find(a => a?.id === s[2]);
          if (!mh) throw notFound();
          const trung = doc.mh.find(a => a !== mh && a?.file === p.file);
          if (trung) throw new HttpError(409, 'File này đã là của một mô hình khác trong thư viện.', { extra: { trungVoi: trung.id } });
          if (mh.file !== p.file) mh.anh = null;
          Object.assign(mh, { file: p.file, bbox: p.bbox, heSo: p.heSo, dungLuong: p.dungLuong, nodes: p.nodes, tris: p.tris });
          out = mh;
        }, { rev, defaults: LIB_DEFAULTS });
        await sendJson(req, res, 200, { mh: out, canhBao: canhBaoDonVi(out.bbox), rev: r.rev });
      } },

    { method: 'PUT', match: s => apiMh(s, 4, 'anh'),
      handler: async (req, res, c, s) => {
        needType(req, ['image/png']);
        const rev = parseRev(query(req));
        await precheck(s[2], rev);
        const buf = await readBody(req, { limit: MAX_PNG });
        if (buf.length < PNG_MAGIC.length || !buf.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
          throw new HttpError(422, 'Không phải ảnh PNG.', { extra: { ma: 'BAD_PNG' } });
        }
        const file = `${sha256(buf)}.png`;
        if (!(await store.statPath(`mo-hinh/${file}`))) await store.writeBytes(`mo-hinh/${file}`, buf);
        let out;
        const r = await store.updateDoc(LIB, doc => {
          const mh = (doc.mh ?? []).find(a => a?.id === s[2]);
          if (!mh) throw notFound();
          mh.anh = file;
          out = mh;
        }, { rev, defaults: LIB_DEFAULTS });
        await sendJson(req, res, 200, { mh: out, rev: r.rev });
      } },

    // Xoá. Còn chỗ đặt ở BẤT KỲ dự án nào → 409 (kèm số chỗ) trừ khi ?ca-cho-dat=1. Thứ tự: quét (lỗi hỏng → 500, chưa xoá gì)
    // → gỡ chỗ đặt từng dự án (kèm nhật ký) → gỡ Asset. Nhờ vậy mất điện giữa chừng không để lại chỗ đặt trỏ vào mô hình đã xoá.
    // Nếu thư viện đổi rev đúng lúc giữa các bước thì Asset còn, chỗ đặt đã gỡ (người dùng đã yêu cầu) — thử lại.
    { method: 'DELETE', match: s => apiMh(s, 3),
      handler: async (req, res, c, s) => {
        const id = s[2];
        const q = query(req);
        const rev = parseRev(q);
        await precheck(id, rev);
        const dung = await store.listPlacementsUsing(id);
        if (dung.length) {
          if (q.get('ca-cho-dat') !== '1') {
            const soCho = dung.reduce((n, d) => n + d.soCho, 0);
            throw new HttpError(409, `Mô hình đang được đặt ở ${soCho} chỗ (${dung.length} dự án). Gỡ các chỗ đặt trước hoặc xoá kèm chỗ đặt.`,
              { extra: { soCho, duAn: dung.map(d => ({ id: d.duAn, soCho: d.soCho })) } });
          }
          for (const d of dung) {
            let removed = [];
            await store.updateDoc(`du-an/${d.duAn}/cong-trinh.json`, doc => {
              const ct = Array.isArray(doc.ct) ? doc.ct : [];
              removed = ct.filter(x => x?.moHinh === id);
              doc.ct = ct.filter(x => x?.moHinh !== id);
            }, { defaults: { rev: 0, ct: [] } });
            if (removed.length) {
              await store.appendLog(d.duAn, { lenh: 'ct.xoa-hang-loat', du_lieu: { moHinh: id, ctIds: removed.map(x => x.id) }, truoc: removed });
            }
          }
        }
        await store.updateDoc(LIB, doc => {
          const i = (doc.mh ?? []).findIndex(a => a?.id === id);
          if (i < 0) throw notFound();
          doc.mh.splice(i, 1);
        }, { rev, defaults: LIB_DEFAULTS });
        sendNoContent(res);
      } },
  ];
}
