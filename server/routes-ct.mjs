// Route chỗ đặt công trình theo dự án (spec 5.4, 5.5): đặt, sửa, xoá, lô nguyên tử.
// index.mjs gọi ctRoutes(ctx) và đưa vào bảng route. Mọi lệnh ghi cần `rev` của cong-trinh.json (thiếu tệp = rev 0);
// kiểm rev nằm TRONG store.updateDoc nên an toàn khi song song.
import { randomBytes } from 'node:crypto';
import { StoreError } from './store.mjs';
import { validatePlacement, validatePatch, MAX_CT_PER_PROJECT } from './placements.mjs';

const LIB = 'mo-hinh/thu-vien.json';
const CT_DEFAULTS = { rev: 0, ct: [] };
const MAX_VIEC = 500;
const BODY_LIMIT = 64 * 1024;
const BATCH_BODY_LIMIT = 4 * 1024 * 1024;
const LOG_TT_BYTES = 1024;

const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);
const ctFile = id => `du-an/${id}/cong-trinh.json`;

export function ctRoutes(ctx) {
  const { store, log = () => {}, readJsonBody, sendJson, sendNoContent, HttpError } = ctx;

  const apiCt = (s, n) => s.length === n && s[0] === 'api' && s[1] === 'du-an' && s[3] === 'cong-trinh';
  const isLoLoat = s => s[4] === 'lo-loat';

  function parseRevBody(body) {
    if (!isObj(body)) throw new HttpError(400, 'Thân yêu cầu phải là đối tượng JSON.');
    if (!Number.isInteger(body.rev) || body.rev < 0) throw new HttpError(400, 'Thiếu rev (số nguyên không âm của cong-trinh.json).');
    return body.rev;
  }

  /** Bối cảnh kiểm: tồn tại dự án (404/400), id lô của dự án, thư viện mô hình. */
  async function loadCtx(duAn) {
    const lotIds = await store.readLotIds(duAn);
    const lib = await store.readJsonSafe(LIB);
    const assets = new Map((Array.isArray(lib?.mh) ? lib.mh : []).filter(a => typeof a?.id === 'string').map(a => [a.id, a]));
    return { assets, lotIds };
  }

  /** Nhật ký là phụ: lỗi ghi không làm hỏng yêu cầu đã thành công. */
  async function note(duAn, lenh, du_lieu) {
    try {
      await store.appendLog(duAn, { lenh, du_lieu });
    } catch (e) {
      log(`[saban] ghi nhật ký ${lenh} (${duAn}) lỗi: ${e?.code ?? ''} ${e?.message ?? e}`);
    }
  }

  /** Trạng thái đang tiến triển của tài liệu: Map id → chỗ đặt (lập chỉ mục một lần, mọi tra cứu O(1)). */
  function open(doc) {
    if (doc.ct === undefined) doc.ct = [];
    if (!Array.isArray(doc.ct)) throw new StoreError('CORRUPT', 'ct phải là mảng', { file: 'cong-trinh.json' });
    const byId = new Map();
    for (const c of doc.ct) if (typeof c?.id === 'string') byId.set(c.id, c);
    return { doc, byId, added: [], removed: false };
  }
  function close(st) {
    const { doc, byId, added, removed } = st;
    if (removed) doc.ct = doc.ct.filter(c => byId.get(c?.id) === c);
    for (const c of added) if (byId.get(c.id) === c) doc.ct.push(c);
  }

  function newId(byId) {
    for (;;) {
      const id = `ct-${randomBytes(4).toString('hex')}`;
      if (!byId.has(id)) return id;
    }
  }
  const tooMany = () => new HttpError(422, `Mỗi dự án tối đa ${MAX_CT_PER_PROJECT} chỗ đặt.`);

  function create(st, value, now) {
    if (st.byId.size >= MAX_CT_PER_PROJECT) throw tooMany();
    const c = {
      id: newId(st.byId), moHinh: value.moHinh, ten: value.ten, trangThai: value.trangThai,
      lon: value.lon, lat: value.lat, z: value.z, xoay: value.xoay, tiLe: value.tiLe,
      lo: value.lo, thuocTinh: value.thuocTinh, ngayTao: now, ngaySua: now,
    };
    st.byId.set(c.id, c);
    st.added.push(c);
    return c;
  }
  function modify(c, patch, now) {
    Object.assign(c, patch, { ngaySua: now });
    return c;
  }
  function drop(st, c) {
    st.byId.delete(c.id);
    st.removed = true;
  }
  const notFound = () => new HttpError(404, 'Không tìm thấy công trình.');

  /** thuocTinh cho nhật ký: chuỗi JSON > 1 KB → cắt còn 1 KB (giữ dòng nhật ký nhỏ). */
  function ttLog(v) {
    const s = JSON.stringify(v ?? {});
    return Buffer.byteLength(s) <= LOG_TT_BYTES ? v : { cat: Buffer.from(s).subarray(0, LOG_TT_BYTES).toString('utf8') };
  }
  /** Giá trị CŨ của các khoá sắp đổi (để nhật ký đủ dựng lại thao tác). */
  function before(c, keys) {
    const out = {};
    for (const k of keys) out[k] = k === 'thuocTinh' ? ttLog(c[k]) : structuredClone(c[k]);
    return out;
  }
  /** Tóm tắt chỗ đặt bị xoá cho nhật ký (không cả tài liệu). */
  const summary = c => ({ id: c.id, moHinh: c.moHinh, lon: c.lon, lat: c.lat, xoay: c.xoay, tiLe: c.tiLe, thuocTinh: ttLog(c.thuocTinh) });

  return [
    { method: 'POST', match: s => apiCt(s, 4),
      handler: async (req, res, c, s) => {
        const duAn = s[2];
        const body = await readJsonBody(req, { limit: BODY_LIMIT });
        const rev = parseRevBody(body);
        const vctx = await loadCtx(duAn);
        const v = validatePlacement(body, vctx);
        if (!v.ok) throw new HttpError(v.ma === 'MO_HINH' ? 404 : 400, v.loi);
        let ct;
        const r = await store.updateDoc(ctFile(duAn), doc => {
          const st = open(doc);
          ct = create(st, v.value, new Date().toISOString());
          close(st);
        }, { rev, defaults: CT_DEFAULTS });
        await note(duAn, 'ct.them', { id: ct.id, moHinh: ct.moHinh });
        await sendJson(req, res, 201, { ct, rev: r.rev });
      } },

    { method: 'POST', match: s => apiCt(s, 5) && isLoLoat(s),
      handler: async (req, res, c, s) => {
        const duAn = s[2];
        const body = await readJsonBody(req, { limit: BATCH_BODY_LIMIT });
        const rev = parseRevBody(body);
        if (!Array.isArray(body.viec) || !body.viec.length) throw new HttpError(400, 'viec phải là mảng không rỗng.');
        if (body.viec.length > MAX_VIEC) throw new HttpError(422, `Một lô tối đa ${MAX_VIEC} việc.`);
        const vctx = await loadCtx(duAn);
        const fail = (i, loi) => new HttpError(422, `Việc ${i}: ${loi}`, { extra: { viec: i } });
        let ket;
        let tom;
        const r = await store.updateDoc(ctFile(duAn), doc => {
          const st = open(doc);
          const now = new Date().toISOString();
          const k = [];
          const t = { them: [], sua: [], xoa: [], daXoa: [] }; // daXoa: tóm tắt chỗ đặt bị xoá (như ct.xoa)
          body.viec.forEach((it, i) => {
            if (!isObj(it)) throw fail(i, 'việc phải là object.');
            if (it.op === 'them') {
              const v = validatePlacement(it, vctx);
              if (!v.ok) throw fail(i, v.loi);
              if (st.byId.size >= MAX_CT_PER_PROJECT) throw fail(i, tooMany().loi);
              const ct = create(st, v.value, now);
              k.push({ op: 'them', ct: { ...ct } });
              t.them.push(ct.id);
            } else if (it.op === 'sua' || it.op === 'xoa') {
              if (typeof it.id !== 'string') throw fail(i, 'thiếu id.');
              const ct = st.byId.get(it.id);
              if (!ct) throw fail(i, 'không tìm thấy công trình.');
              if (it.op === 'sua') {
                const v = validatePatch(it, vctx);
                if (!v.ok) throw fail(i, v.loi);
                const truoc = before(ct, Object.keys(v.value));
                modify(ct, v.value, now);
                k.push({ op: 'sua', ct: { ...ct } });
                t.sua.push({ id: ct.id, khoa: Object.keys(v.value), truoc });
              } else {
                const tom = summary(ct);
                drop(st, ct);
                k.push({ op: 'xoa', id: it.id });
                t.xoa.push(it.id);
                t.daXoa.push(tom);
              }
            } else {
              throw fail(i, "op phải là 'them', 'sua' hoặc 'xoa'.");
            }
          });
          close(st);
          ket = k;
          tom = t;
        }, { rev, defaults: CT_DEFAULTS });
        await note(duAn, 'ct.loat', tom);
        await sendJson(req, res, 200, { ket, rev: r.rev });
      } },

    { method: 'PATCH', match: s => apiCt(s, 5) && !isLoLoat(s),
      handler: async (req, res, c, s) => {
        const [, , duAn, , ctId] = s;
        const body = await readJsonBody(req, { limit: BODY_LIMIT });
        const rev = parseRevBody(body);
        const vctx = await loadCtx(duAn);
        const v = validatePatch(body, vctx);
        if (!v.ok) throw new HttpError(400, v.loi);
        let ct;
        let truoc;
        const r = await store.updateDoc(ctFile(duAn), doc => {
          const st = open(doc);
          const cur = st.byId.get(ctId);
          if (!cur) throw notFound();
          truoc = before(cur, Object.keys(v.value));
          ct = modify(cur, v.value, new Date().toISOString());
        }, { rev, defaults: CT_DEFAULTS });
        await note(duAn, 'ct.sua', { id: ctId, khoa: Object.keys(v.value), truoc });
        await sendJson(req, res, 200, { ct, rev: r.rev });
      } },

    { method: 'DELETE', match: s => apiCt(s, 5) && !isLoLoat(s),
      handler: async (req, res, c, s) => {
        const [, , duAn, , ctId] = s;
        const q = new URL(req.url, 'http://localhost').searchParams.get('rev');
        if (q === null) throw new HttpError(400, 'Thiếu rev (số phiên bản cong-trinh.json hiện tại).');
        if (!/^\d+$/.test(q)) throw new HttpError(400, 'rev phải là số nguyên không âm.');
        await store.readLotIds(duAn); // dự án phải tồn tại (404/400)
        let tom;
        await store.updateDoc(ctFile(duAn), doc => {
          const st = open(doc);
          const cur = st.byId.get(ctId);
          if (!cur) throw notFound();
          tom = summary(cur);
          drop(st, cur);
          close(st);
        }, { rev: Number(q), defaults: CT_DEFAULTS });
        await note(duAn, 'ct.xoa', tom);
        sendNoContent(res);
      } },
  ];
}
