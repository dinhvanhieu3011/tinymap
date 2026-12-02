// Thẻ công trình: ảnh, tên (sửa được), loại, file, lô, bảng số (VN2000 giả định + kinh/vĩ độ, z, xoay, tỉ lệ),
// thuộc tính tự do, nút Xem chi tiết / Nhân bản / Xoá (xác nhận tại chỗ) / Xoay song song cạnh lô.
// Chữ từ dữ liệu chỉ đi qua textContent/value; ảnh chỉ từ tên tệp đúng mẫu <sha256>.png. Không innerHTML.
import { LOAI_NHAN } from './assets.js';
import { VN2000_GIA_DINH } from './vn2000.js';
import {
  fieldsFromPlacement, patchFromEdit, lotsLabel, validateProp, parsePropValue, propValueText, normaliseXoay, MAX_KEY, MAX_PROPS,
} from './card-logic.js';

const PNG_RE = /^[0-9a-f]{64}\.png$/;
const GLB_RE = /^([0-9a-f]{64})\.glb$/;
const MAX_TEN = 120;
let uid = 0;

function h(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function btn(cls, text, label) {
  const b = h('button', cls, text);
  b.type = 'button';
  if (label) b.setAttribute('aria-label', label);
  return b;
}
const isThenable = r => r && typeof r.then === 'function';
const errText = e => (e && typeof e.message === 'string' && e.message) || (typeof e === 'string' ? e : 'không rõ');
const hasPosition = ct => Number.isFinite(ct?.lon) && Number.isFinite(ct?.lat);
const fmtAngle = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });

const FIELDS = [
  { k: 'e', label: 'Đông (E)', unit: 'm', tip: 'VN2000 (giả định). Quy ước trắc địa Việt Nam: X = Bắc, Y = Đông — ở đây E = Đông, N = Bắc. Chỉ đúng khi cách kinh tuyến trục 107°45′ dưới 6°.' },
  { k: 'n', label: 'Bắc (N)', unit: 'm', tip: 'VN2000 (giả định). Quy ước trắc địa Việt Nam: X = Bắc, Y = Đông — ở đây E = Đông, N = Bắc. Chỉ đúng khi cách kinh tuyến trục 107°45′ dưới 6°.' },
  { k: 'lon', label: 'Kinh độ', unit: '°', tip: 'WGS84, độ thập phân' },
  { k: 'lat', label: 'Vĩ độ', unit: '°', tip: 'WGS84, độ thập phân' },
  { k: 'z', label: 'Cao độ z', unit: 'm', tip: 'Cao độ so với mặt nền sa bàn' },
  { k: 'xoay', label: 'Góc xoay', unit: '°', tip: 'Theo chiều kim đồng hồ, tính từ hướng Bắc' },
  { k: 'tiLe', label: 'Tỉ lệ', unit: '×', tip: 'Từ 0,01 đến 100' },
];

/**
 * Gắn thẻ công trình vào el (đã là phần tử riêng; mountPlacementCard thêm class pc-card và ẩn khi chưa chọn).
 * deps = { getAsset(id), lotTitle(lotId), onPatch(id, patch) (có thể trả Promise), onDelete(id), onDuplicate(id), onClose(),
 *          onOpenDetail(ct), snapAngle(ct) → độ|null, params = VN2000_GIA_DINH }
 * Trả { show(ct|null), setLots(list?), dispose() }.
 */
export function mountPlacementCard(el, deps = {}) {
  const params = deps.params || VN2000_GIA_DINH;
  const ns = `pc${++uid}`;
  let disposed = false;
  let cur = null;           // công trình đang hiển thị (bản mới nhất)
  const busyIds = new Set(); // id công trình có patch đang bay (theo từng yêu cầu: thẻ khác không bị ảnh hưởng)
  let rebuilding = false;   // đang thay DOM: blur do replaceChildren gây ra KHÔNG được commit
  const actionIds = new Set(); // id công trình có Nhân bản / Xoá đang chờ Promise của chủ
  let confirming = false;
  let lotsById = new Map();
  let propsSig = null;
  let ui = null;            // phần tử của thẻ đang dựng

  el.classList.add('pc-card');
  el.hidden = true;
  el.setAttribute('aria-label', 'Thông tin công trình');

  const getAsset = id => { try { return deps.getAsset?.(id) || null; } catch { return null; } };
  const lotTitle = id => (deps.lotTitle ? deps.lotTitle(id) : (lotsById.get(id)?.ma || id));

  // ---------- gửi patch (một lần, khoá bảng khi Promise chưa xong) ----------
  /** Trả Promise<boolean> (true = đã áp). focusKey: ô lấy lại tiêu điểm khi xong (nếu tiêu điểm đã rơi về body). */
  /** DOM đang có còn đúng công trình đang hiển thị và không đang dựng lại? Sửa dở dang khi chủ đổi thẻ bị BỎ (không gửi cho ai). */
  const live = () => !rebuilding && !disposed && !!cur && !!ui && cur.id === ui.id;
  // Mọi đường kết thúc (thành công / từ chối / ném đồng bộ / finally) chỉ động vào DOM, trạng thái, tiêu điểm khi
  // cur?.id còn đúng id đã gửi; thẻ đã chuyển sang công trình khác thì chỉ gỡ dấu "đang gửi" của chính yêu cầu đó.
  const isBusy = () => !!cur && busyIds.has(cur.id);
  async function send(patch, focusKey) {
    if (!cur || isBusy()) return false;
    const id = cur.id;
    let r;
    try { r = deps.onPatch(id, patch); } catch (e) { fail(id, e); return false; }
    if (!isThenable(r)) { applyLocal(id, patch); return true; }
    busyIds.add(id);
    syncBusy();
    try {
      await r;
      if (disposed) return false;
      applyLocal(id, patch);
      return true;
    } catch (e) {
      if (disposed) return false;
      fail(id, e);
      return false;
    } finally {
      busyIds.delete(id);
      if (!disposed && cur?.id === id) {
        syncBusy();
        if (focusKey) refocus(focusKey);
      }
    }
  }
  function applyLocal(id, patch) {
    if (!cur || cur.id !== id) return;
    cur = { ...cur, ...patch };
    showErr('');
    refreshAll(true);
  }
  function fail(id, e) {
    if (!cur || cur.id !== id) return; // thẻ đã sang công trình khác: bỏ qua, không đụng thẻ mới
    showErr(`lỗi: ${errText(e)}`);
    refreshAll(true); // khôi phục giá trị cũ
  }
  function syncBusy() {
    const b = isBusy();
    if (ui) { ui.body.disabled = b; ui.name.disabled = b; ui.snap.disabled = b; ui.body.setAttribute('aria-busy', String(b)); }
  }
  function showErr(text) {
    if (!ui) return;
    ui.err.textContent = text;
    ui.err.hidden = !text;
  }
  function findKey(key) {
    return [...el.querySelectorAll('[data-focus-key]')].find(n => n.dataset.focusKey === key) || null;
  }
  function refocus(key) {
    const a = document.activeElement;
    if (a && a !== document.body && a !== ui?.body && !el.contains(a)) return; // người dùng đã chuyển đi nơi khác
    if (a && a !== document.body && el.contains(a) && !a.disabled) return;     // tiêu điểm còn hợp lệ
    findKey(key)?.focus();
  }
  const nextKey = e => (e?.relatedTarget && el.contains(e.relatedTarget) ? e.relatedTarget.dataset?.focusKey : null) || null;
  /** Nút Nhân bản / Xoá: lỗi hiện "lỗi: …"; nút khoá tới khi Promise của chủ xong (bấm đúp chỉ gọi một lần). */
  async function guard(fn) {
    if (!cur || actionIds.has(cur.id)) return false;
    const id = cur.id;
    actionIds.add(id);
    const lock = v => { if (cur?.id === id) for (const b of ui?.actions?.querySelectorAll('button') || []) b.disabled = v; };
    try {
      const r = fn();
      if (isThenable(r)) { lock(true); await r; }
      return true;
    } catch (e) {
      if (!disposed && cur?.id === id) showErr(`lỗi: ${errText(e)}`);
      return false;
    } finally {
      actionIds.delete(id);
      if (!disposed) lock(false);
    }
  }

  // ---------- dựng khung (khi đổi công trình) ----------
  function build() {
    ui = { id: cur.id, fields: {} }; // mọi trình nghe của DOM này gắn với công trình ui.id (xem live())
    el.replaceChildren();
    const head = h('div', 'pc-head');
    ui.img = h('div', 'pc-thumb');
    const titleBox = h('div', 'pc-title');
    const nameId = `${ns}-ten`;
    const nameLab = h('label', 'pc-sr', 'Tên công trình');
    nameLab.htmlFor = nameId;
    ui.name = h('input', 'pc-name');
    ui.name.id = nameId;
    ui.name.type = 'text';
    ui.name.maxLength = MAX_TEN;
    ui.name.autocomplete = 'off';
    ui.name.dataset.focusKey = 'ten';
    ui.nameMsg = h('div', 'pc-fmsg');
    ui.nameMsg.hidden = true;
    ui.name.setAttribute('aria-describedby', `${ns}-ten-msg`);
    ui.nameMsg.id = `${ns}-ten-msg`;
    ui.sub = h('div', 'pc-sub');
    titleBox.append(nameLab, ui.name, ui.nameMsg, ui.sub);
    const close = btn('pc-close', '×', 'Đóng thẻ công trình');
    close.title = 'Đóng';
    close.addEventListener('click', () => deps.onClose?.());
    head.append(ui.img, titleBox, close);

    ui.err = h('div', 'pc-err');
    ui.err.setAttribute('role', 'alert');
    ui.err.hidden = true;

    ui.info = h('dl', 'pc-info');

    ui.body = h('fieldset', 'pc-body'); // disabled khi có patch đang bay
    ui.body.append(h('legend', 'pc-sr', 'Chỉnh sửa công trình'));

    // bảng số
    const numSec = h('section', 'pc-sec');
    const numHead = h('div', 'pc-sec__head');
    numHead.append(h('h3', 'pc-h', 'Vị trí'), h('span', 'pc-badge-sys', params.ten || 'VN2000 (giả định)'));
    ui.noPos = h('p', 'pc-note', 'Chưa có vị trí trên cảnh — chờ đặt lại.');
    ui.noPos.hidden = true;
    const grid = h('div', 'pc-grid');
    for (const f of FIELDS) {
      const wrap = h('div', 'pc-f');
      wrap.dataset.field = f.k;
      const id = `${ns}-${f.k}`;
      const lab = h('label', 'pc-f__l');
      lab.htmlFor = id;
      lab.title = f.tip;
      lab.append(f.label, h('span', 'pc-unit', ` (${f.unit})`));
      const input = h('input', 'pc-num');
      input.id = id;
      input.type = 'text';
      input.inputMode = 'decimal';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.title = f.tip;
      input.dataset.focusKey = f.k;
      const msg = h('div', 'pc-fmsg');
      msg.id = `${id}-msg`;
      msg.hidden = true;
      msg.setAttribute('role', 'alert');
      const rec = { k: f.k, input, msg, wrap, dirty: false };
      ui.fields[f.k] = rec;
      input.addEventListener('input', () => { rec.dirty = true; clearInvalid(rec); });
      input.addEventListener('blur', e => commitField(rec, false, nextKey(e)));
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); commitField(rec, true); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); revertField(rec); }
      });
      wrap.append(lab, input, msg);
      grid.append(wrap);
    }
    ui.snap = btn('pc-btn pc-snap', 'Xoay song song cạnh lô');
    ui.snap.dataset.focusKey = 'snap';
    ui.snap.hidden = true;
    ui.snap.addEventListener('click', () => {
      const a = deps.snapAngle?.(cur);
      if (Number.isFinite(a)) send({ xoay: normaliseXoay(a) }, 'snap');
    });
    numSec.append(numHead, ui.noPos, grid, ui.snap);

    // thuộc tính
    const propSec = h('section', 'pc-sec');
    ui.propHead = h('h3', 'pc-h', 'Thuộc tính');
    ui.propList = h('ul', 'pc-props');
    const add = h('div', 'pc-add');
    ui.addK = h('input', 'pc-prop-in pc-addk');
    ui.addK.type = 'text';
    ui.addK.placeholder = 'Khoá';
    ui.addK.setAttribute('aria-label', 'Khoá thuộc tính mới');
    ui.addK.autocomplete = 'off';
    ui.addK.dataset.focusKey = 'add-k';
    ui.addV = h('input', 'pc-prop-in pc-addv');
    ui.addV.type = 'text';
    ui.addV.placeholder = 'Giá trị';
    ui.addV.setAttribute('aria-label', 'Giá trị thuộc tính mới');
    ui.addV.autocomplete = 'off';
    ui.addV.dataset.focusKey = 'add-v';
    ui.addB = btn('pc-btn pc-addb', 'Thêm');
    ui.addB.dataset.focusKey = 'add-b';
    ui.propMsg = h('div', 'pc-fmsg');
    ui.propMsg.setAttribute('role', 'alert');
    ui.propMsg.hidden = true;
    const owner = ui;
    const doAdd = async () => {
      if (!live() || isBusy() || ui !== owner) return;
      const key = owner.addK.value.trim();
      const existing = Object.keys(cur?.thuocTinh || {});
      const v = validateProp(key, owner.addV.value, existing);
      if (!v.ok) { setPropMsg(v.loi); owner.addK.setAttribute('aria-invalid', 'true'); return; }
      setPropMsg('');
      const next = Object.fromEntries([...Object.entries(cur.thuocTinh || {}), [key, parsePropValue(owner.addV.value)]]);
      if (await send({ thuocTinh: next }, 'add-k')) { owner.addK.value = ''; owner.addV.value = ''; }
    };
    ui.addB.addEventListener('click', doAdd);
    for (const i of [ui.addK, ui.addV]) {
      i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
      i.addEventListener('input', () => { setPropMsg(''); });
    }
    add.append(ui.addK, ui.addV, ui.addB);
    propSec.append(ui.propHead, ui.propList, add, ui.propMsg);

    // nút
    ui.actions = h('div', 'pc-actions');

    ui.body.append(numSec, propSec);
    el.append(head, ui.err, ui.info, ui.body, ui.actions);

    // tên
    ui.name.addEventListener('input', () => { ui.name.dataset.dirty = '1'; ui.nameMsg.hidden = true; ui.name.removeAttribute('aria-invalid'); });
    ui.name.addEventListener('blur', e => commitName(false, nextKey(e)));
    ui.name.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); commitName(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); revertName(); }
    });
    propsSig = null;
    confirming = false;
  }

  // ---------- tên ----------
  function revertName() {
    ui.name.value = cur?.ten ?? '';
    delete ui.name.dataset.dirty;
    ui.nameMsg.hidden = true;
    ui.name.removeAttribute('aria-invalid');
  }
  function commitName(fromEnter, key = null) {
    if (!live() || isBusy() || !ui.name.dataset.dirty) return;
    const t = ui.name.value.trim();
    if (!t) {
      ui.nameMsg.textContent = 'Tên không được để trống.';
      ui.nameMsg.hidden = false;
      ui.name.setAttribute('aria-invalid', 'true');
      return;
    }
    delete ui.name.dataset.dirty;
    if (t === cur.ten) { ui.name.value = t; return; }
    send({ ten: t }, fromEnter ? 'ten' : key);
  }

  // ---------- ô số ----------
  function setInvalid(rec, loi) {
    rec.input.setAttribute('aria-invalid', 'true');
    rec.input.setAttribute('aria-describedby', rec.msg.id);
    rec.wrap.classList.add('is-bad');
    rec.msg.textContent = loi;
    rec.msg.hidden = false;
  }
  function clearInvalid(rec) {
    rec.input.removeAttribute('aria-invalid');
    rec.input.removeAttribute('aria-describedby');
    rec.wrap.classList.remove('is-bad');
    rec.msg.hidden = true;
    rec.msg.textContent = '';
  }
  const formatted = k => fieldsFromPlacement(cur, params)[k];
  function revertField(rec) {
    rec.dirty = false;
    clearInvalid(rec);
    rec.input.value = formatted(rec.k);
  }
  function commitField(rec, fromEnter, key = null) {
    if (!live() || isBusy() || !rec.dirty || rec.input.disabled) return;
    const r = patchFromEdit(rec.k, rec.input.value, cur, params);
    if (r.loi) { setInvalid(rec, r.loi); return; }
    rec.dirty = false;
    clearInvalid(rec);
    if (!r.patch) { rec.input.value = formatted(rec.k); return; }
    send(r.patch, fromEnter ? rec.k : key);
  }

  // ---------- thuộc tính ----------
  function setPropMsg(text) {
    ui.propMsg.textContent = text;
    ui.propMsg.hidden = !text;
    if (!text) ui.addK.removeAttribute('aria-invalid');
  }
  function renderProps(force) {
    const props = cur.thuocTinh && typeof cur.thuocTinh === 'object' ? cur.thuocTinh : {};
    const sig = JSON.stringify(props);
    if (!force && sig === propsSig) return;
    const dirtyIn = [...ui.propList.querySelectorAll('input')].find(i => i.dataset.dirty);
    if (!force && dirtyIn) return;
    propsSig = sig;
    const active = document.activeElement;
    const key = ui.propList.contains(active) ? active.dataset.focusKey : null;
    const entries = Object.entries(props);
    ui.propHead.textContent = `Thuộc tính (${entries.length})`;
    const frag = document.createDocumentFragment();
    for (const [k, v] of entries) {
      const li = h('li', 'pc-prop');
      const kEl = h('span', 'pc-prop__k', k);
      kEl.title = k;
      const val = h('input', 'pc-prop-in pc-prop__v');
      val.type = 'text';
      val.value = propValueText(v);
      val.autocomplete = 'off';
      val.setAttribute('aria-label', `Giá trị «${k}»`);
      val.dataset.focusKey = `v:${k}`;
      const del = btn('pc-x', '×', `Xoá thuộc tính «${k}»`);
      del.dataset.focusKey = `x:${k}`;
      val.addEventListener('input', () => { val.dataset.dirty = '1'; });
      const commit = (fromEnter, key = null) => {
        if (!val.dataset.dirty || isBusy() || !live()) return;
        delete val.dataset.dirty;
        if (val.value === propValueText(cur.thuocTinh?.[k])) return;
        const next = Object.fromEntries(Object.entries(cur.thuocTinh || {}).map(([kk, vv]) => [kk, kk === k ? parsePropValue(val.value) : vv]));
        send({ thuocTinh: next }, fromEnter ? `v:${k}` : key);
      };
      val.addEventListener('blur', e => commit(false, nextKey(e)));
      val.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); commit(true); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); val.value = propValueText(cur?.thuocTinh?.[k]); delete val.dataset.dirty; }
      });
      del.addEventListener('click', () => {
        const next = Object.fromEntries(Object.entries(cur.thuocTinh || {}).filter(([kk]) => kk !== k));
        send({ thuocTinh: next }, 'add-k');
      });
      li.append(kEl, val, del);
      frag.append(li);
    }
    if (!entries.length) frag.append(h('li', 'pc-empty', 'Chưa có thuộc tính.'));
    ui.propList.replaceChildren(frag);
    ui.addB.disabled = entries.length >= MAX_PROPS;
    ui.addK.maxLength = MAX_KEY;
    if (key) findKey(key)?.focus();
  }

  // ---------- phần thông tin tĩnh + nút ----------
  function renderInfo() {
    const asset = getAsset(cur.moHinh);
    const letter = (cur.ten || asset?.ten || '?').trim().charAt(0).toUpperCase() || '?';
    const png = typeof asset?.anh === 'string' && PNG_RE.test(asset.anh) ? asset.anh : null;
    ui.img.replaceChildren();
    if (png) {
      const img = h('img');
      img.alt = '';
      img.loading = 'lazy';
      img.src = `/files/mo-hinh/${png}`;
      img.addEventListener('error', () => ui.img.replaceChildren(h('span', 'pc-letter', letter)), { once: true });
      ui.img.append(img);
    } else ui.img.append(h('span', 'pc-letter', letter));
    const loai = asset ? (LOAI_NHAN[asset.loai] || 'Khác') : 'Mô hình đã xoá';
    ui.sub.textContent = asset ? `${loai} · ${asset.ten || ''}`.replace(/ · $/, '') : loai;
    const m = GLB_RE.exec(asset?.file || '');
    const dl = ui.info;
    const row = (k, node) => dl.append(h('dt', null, k), node);
    dl.replaceChildren();
    row('Loại', h('dd', null, loai));
    const file = h('dd', 'pc-mono', m ? `${m[1].slice(0, 8)}….glb` : '—');
    if (asset?.file) file.title = asset.file;
    row('File mô hình', file);
    const lo = h('dd', 'pc-lo');
    lo.append(h('span', null, lotsLabel(cur, lotTitle)));
    if (cur.trangThai === 'cho-dat') lo.append(h('span', 'pc-badge', 'Chờ đặt lại'));
    row('Lô', lo);
  }
  function renderActions() {
    ui.actions.replaceChildren();
    if (confirming) {
      const q = h('p', 'pc-confirm__q', `Xoá «${cur.ten || 'công trình'}»?`);
      const ok = btn('pc-btn pc-btn--danger', 'Xoá');
      ok.dataset.focusKey = 'del-ok';
      const no = btn('pc-btn', 'Huỷ');
      no.dataset.focusKey = 'del-no';
      const row = h('div', 'pc-actions__row');
      row.append(ok, no);
      ui.actions.classList.add('is-confirm');
      ui.actions.append(q, row);
      no.addEventListener('click', () => { confirming = false; renderActions(); findKey('del')?.focus(); });
      ok.addEventListener('click', () => guard(() => deps.onDelete?.(cur.id)));
      ui.actions.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); confirming = false; renderActions(); findKey('del')?.focus(); } };
      if (actionIds.has(cur.id)) { ok.disabled = true; no.disabled = true; } else ok.focus();
      return;
    }
    ui.actions.classList.remove('is-confirm');
    ui.actions.onkeydown = null;
    const detail = btn('pc-btn pc-btn--primary', 'Xem chi tiết');
    const dup = btn('pc-btn', 'Nhân bản');
    const del = btn('pc-btn pc-btn--ghost', 'Xoá');
    del.dataset.focusKey = 'del';
    detail.addEventListener('click', () => deps.onOpenDetail?.(cur));
    dup.addEventListener('click', () => guard(() => deps.onDuplicate?.(cur.id)));
    del.addEventListener('click', () => { confirming = true; renderActions(); });
    ui.actions.append(detail, dup, del);
    if (actionIds.has(cur.id)) for (const b of [dup, del]) b.disabled = true;
  }

  // ---------- đồng bộ ----------
  function refreshAll(force) {
    if (!cur || !ui) return;
    renderInfo();
    const pos = hasPosition(cur);
    ui.noPos.hidden = pos;
    for (const rec of Object.values(ui.fields)) {
      rec.input.disabled = !pos;
      if (force || !rec.dirty) { rec.dirty = false; clearInvalid(rec); rec.input.value = pos ? formatted(rec.k) : ''; }
    }
    if (force || !ui.name.dataset.dirty) { ui.name.value = cur.ten ?? ''; delete ui.name.dataset.dirty; ui.nameMsg.hidden = true; ui.name.removeAttribute('aria-invalid'); }
    const a = pos ? deps.snapAngle?.(cur) : null;
    ui.snap.hidden = !Number.isFinite(a);
    if (Number.isFinite(a)) ui.snap.textContent = `Xoay song song cạnh lô (${fmtAngle.format(normaliseXoay(a))}°)`;
    renderProps(force);
  }

  /**
   * Đổi công trình hiển thị. Sửa dở dang (ô đã gõ nhưng chưa commit) của công trình cũ bị BỎ im lặng: không gửi cho
   * công trình cũ lẫn mới. Gỡ DOM cũ TRƯỚC khi gán cur mới, và chặn commit trong lúc gỡ (blur do replaceChildren gây ra).
   */
  function show(ct) {
    if (disposed) return;
    if (!ct) {
      rebuilding = true;
      try { el.replaceChildren(); } finally { rebuilding = false; }
      cur = null; ui = null; confirming = false;
      el.hidden = true;
      return;
    }
    const same = cur && ui && cur.id === ct.id;
    if (same) { cur = ct; el.hidden = false; refreshAll(false); return; }
    rebuilding = true;
    try {
      el.replaceChildren(); // blur của ô đang có tiêu điểm xảy ra ở đây — live() trả false
      cur = ct;
      ui = null;
      el.hidden = false;
      build();
      syncBusy(); renderActions(); refreshAll(true);
    } finally { rebuilding = false; }
  }

  return {
    show,
    /** list: [{ id, ma }] tuỳ chọn (dùng khi deps.lotTitle vắng); luôn vẽ lại phần "Lô". */
    setLots(list) {
      if (disposed) return;
      if (Array.isArray(list)) lotsById = new Map(list.map(l => [l.id, l]));
      if (cur && ui) renderInfo();
    },
    dispose() { disposed = true; cur = null; ui = null; el.replaceChildren(); el.hidden = true; el.classList.remove('pc-card'); },
  };
}
