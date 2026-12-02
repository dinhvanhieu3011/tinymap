// Thư viện GLB trên giao diện: nhập (kéo thả/chọn nhiều tệp), lọc, thẻ, đổi tên/loại, thay file, xoá, thanh lớp.
// Chữ từ dữ liệu chỉ đi qua textContent; ảnh chỉ từ tên tệp đúng mẫu <sha256>.png. Dùng được ở bất kỳ phần tử chứa nào.
import {
  LOAI, LOAI_NHAN, filterAssets, fmtSize, layerCountsFromMap, describeUploadError, suggestHeSo,
} from './assets.js';
import * as defaultApi from './api.js';
import { renderPreview } from './glb.js';

const PNG_RE = /^[0-9a-f]{64}\.png$/;
const HE_SO = [0.001, 0.01, 1];
const heSoText = v => String(v).replace('.', ',');
const fmtDim = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const STORE_KEY = 'saban.thu-vien.lop';
const MAX_ROWS = 20;
const isGlb = f => /\.glb$/i.test(f?.name || '');
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
const defaultLayers = () => ({
  visible: Object.fromEntries(LOAI.map(k => [k, true])),
  locked: Object.fromEntries(LOAI.map(k => [k, false])),
});

function loadLayers() {
  const out = defaultLayers();
  try {
    const raw = JSON.parse(sessionStorage.getItem(STORE_KEY) || 'null');
    for (const k of LOAI) {
      if (typeof raw?.visible?.[k] === 'boolean') out.visible[k] = raw.visible[k];
      if (typeof raw?.locked?.[k] === 'boolean') out.locked[k] = raw.locked[k];
    }
  } catch { /* kho bị chặn hoặc hỏng: dùng mặc định */ }
  return out;
}
function saveLayers(s) {
  try { sessionStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch { /* kho bị chặn */ }
}
const copyLayers = s => ({ visible: { ...s.visible }, locked: { ...s.locked } });

/**
 * Gắn thư viện vào el.
 * Tuỳ chọn: assets, placedCounts (Map id → số chỗ), glb (createGlbCache; thiếu → không dựng ảnh), api (mặc định ./api.js),
 * render (mặc định renderPreview), onUse(asset|null), onChanged(list), onConflict(err), onLayers({visible, locked}), now.
 * onLayers được gọi một lần lúc gắn (trạng thái khôi phục từ sessionStorage) rồi mỗi khi bấm công tắc.
 * Trả { setAssets(list), setCounts(map), setActive(id|null), dispose() }.
 */
export function mountLibrary(el, {
  assets = [], placedCounts = new Map(), glb = null, api = defaultApi, render = renderPreview,
  onUse, onChanged, onConflict, onLayers, now = Date.now,
} = {}) {
  let disposed = false;
  const state = { assets: [...assets], counts: new Map(placedCounts), loai: null, tim: '', active: null, rove: null };
  const ui = { menuId: null, form: null }; // form: { id, kind, soCho?, msg?, draft? }
  const layers = loadLayers();
  const failedPreview = new Map(); // id → file đã dựng ảnh hỏng (chỉ lỗi KHÔNG phải xung đột)
  let stale = false; // rev thư viện cũ (đã báo onConflict): nền ngừng dựng ảnh tới khi chủ gọi setAssets
  const MENU = {}; // dấu hiệu "menu đang mở" của một item
  let uploading = 0;
  let autoRunning = false;
  let seq = 0;
  let chain = Promise.resolve();
  const rows = []; // dòng tiến độ

  // ---------- khung ----------
  el.replaceChildren();
  el.classList.add('lib');
  const banner = h('div', 'lib-banner');
  banner.setAttribute('role', 'status');
  banner.hidden = true;
  const bannerMsg = h('span', null, 'Dữ liệu vừa thay đổi ở nơi khác — đã tải lại');
  const bannerX = btn('lib-x', '×', 'Đóng thông báo');
  bannerX.addEventListener('click', () => { banner.hidden = true; });
  banner.append(bannerMsg, bannerX);

  const tools = h('div', 'lib-tools');
  const search = h('input', 'lib-search');
  search.type = 'search';
  search.placeholder = 'Tìm mô hình…';
  search.setAttribute('aria-label', 'Tìm mô hình theo tên');
  const chips = h('div', 'lib-chips');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', 'Lọc theo loại');
  const chipBtns = new Map();
  for (const [key, text] of [[null, 'Tất cả'], ...LOAI.map(k => [k, LOAI_NHAN[k]])]) {
    const b = btn('lib-chip', text);
    b.dataset.loai = key ?? '';
    b.setAttribute('aria-pressed', String(key === null));
    b.addEventListener('click', () => { state.loai = key; paintChips(); renderGrid(); });
    chipBtns.set(key, b);
    chips.append(b);
  }
  tools.append(search, chips);

  const drop = h('div', 'lib-drop');
  drop.setAttribute('role', 'group');
  drop.setAttribute('aria-label', 'Vùng thả tệp GLB để nhập');
  const dropText = h('span', 'lib-drop__text', 'Kéo thả tệp .glb vào đây');
  const pick = btn('lib-btn lib-pick', 'Chọn tệp .glb');
  const fileIn = h('input', 'lib-file');
  fileIn.type = 'file';
  fileIn.multiple = true;
  fileIn.accept = '.glb,.gltf,model/gltf-binary';
  fileIn.hidden = true;
  fileIn.tabIndex = -1;
  fileIn.setAttribute('aria-hidden', 'true');
  drop.append(dropText, pick, fileIn);

  const prog = h('ul', 'lib-prog');
  prog.setAttribute('aria-label', 'Tiến độ nhập');
  prog.setAttribute('aria-live', 'polite');

  const count = h('div', 'lib-count');
  const grid = h('div', 'lib-grid');
  grid.setAttribute('role', 'listbox');
  grid.setAttribute('aria-label', 'Thư viện mô hình');
  const empty = h('p', 'lib-empty');
  empty.hidden = true;
  const body = h('div', 'lib-body');
  body.append(drop, prog, count, grid, empty);

  const bar = h('div', 'lib-layers');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Lớp trên sa bàn');
  const layerEls = {};
  for (const k of LOAI) {
    const row = h('div', 'lib-lay');
    const name = h('span', 'lib-lay__name', LOAI_NHAN[k]);
    const n = h('span', 'lib-lay__n', '0');
    n.title = 'Số đối tượng đã đặt';
    const vis = h('button', 'lib-sw', 'Hiện');
    vis.type = 'button';
    vis.setAttribute('role', 'switch');
    vis.setAttribute('aria-label', `Hiện lớp ${LOAI_NHAN[k]}`);
    vis.dataset.lop = k;
    vis.dataset.kind = 'visible';
    const lock = h('button', 'lib-sw', 'Khoá');
    lock.type = 'button';
    lock.setAttribute('role', 'switch');
    lock.setAttribute('aria-label', `Khoá lớp ${LOAI_NHAN[k]}`);
    lock.dataset.lop = k;
    lock.dataset.kind = 'locked';
    row.append(name, n, vis, lock);
    bar.append(row);
    layerEls[k] = { n, vis, lock };
  }
  el.append(banner, tools, body, bar);

  // ---------- phần vẽ nhỏ ----------
  function paintChips() {
    for (const [k, b] of chipBtns) b.setAttribute('aria-pressed', String(k === state.loai));
  }
  function paintLayers() {
    const c = layerCountsFromMap(state.counts, state.assets);
    for (const k of LOAI) {
      const e = layerEls[k];
      e.n.textContent = String(c[k]);
      for (const kind of ['visible', 'locked']) {
        const b = e[kind === 'visible' ? 'vis' : 'lock'];
        b.setAttribute('aria-checked', String(layers[kind][k]));
        b.classList.toggle('is-on', layers[kind][k]);
      }
    }
  }
  bar.addEventListener('click', e => {
    const b = e.target.closest('.lib-sw');
    if (!b) return;
    layers[b.dataset.kind][b.dataset.lop] = !layers[b.dataset.kind][b.dataset.lop];
    saveLayers(layers);
    paintLayers();
    onLayers?.(copyLayers(layers));
  });

  // ---------- thẻ ----------
  const openId = () => ui.form?.id ?? ui.menuId;
  const popOf = id => (ui.form?.id === id ? ui.form : ui.menuId === id ? MENU : null);

  function thumb(a) {
    const t = h('div', 'lib-thumb');
    const letter = () => { const l = h('span', 'lib-letter', (String(a.ten || '?').trim()[0] || '?').toUpperCase()); l.setAttribute('aria-hidden', 'true'); return l; };
    if (typeof a.anh === 'string' && PNG_RE.test(a.anh)) {
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.decoding = 'async';
      img.alt = '';
      img.addEventListener('error', () => img.replaceWith(letter()));
      img.src = `/files/mo-hinh/${a.anh}`;
      t.append(img);
    } else t.append(letter());
    return t;
  }

  function buildCard(a) {
    const card = h('div', 'lib-card');
    card.setAttribute('role', 'option');
    card.dataset.id = a.id;
    card.tabIndex = state.rove === a.id ? 0 : -1;
    const sel = state.active === a.id;
    card.setAttribute('aria-selected', String(sel));
    card.classList.toggle('is-sel', sel);
    const n = state.counts.get(a.id) || 0;
    const meta = h('div', 'lib-meta');
    meta.append(h('span', 'lib-loai', LOAI_NHAN[a.loai] || LOAI_NHAN.khac));
    if (a.dungLuong) meta.append(h('span', 'lib-size', `${fmtSize(a.dungLuong.goc)} → ${fmtSize(a.dungLuong.toiUu)}`));
    meta.append(h('span', 'lib-used', n > 0 ? `đã đặt ${n} chỗ` : 'chưa đặt'));
    const info = h('div', 'lib-info');
    const name = h('div', 'lib-name', a.ten || '(không tên)');
    name.title = a.ten || '';
    info.append(name, meta);
    card.append(thumb(a), info);
    return card;
  }

  function buildItem(a) {
    const item = h('div', 'lib-item');
    item.setAttribute('role', 'presentation');
    item.dataset.id = a.id;
    const open = openId() === a.id;
    item.classList.toggle('is-open', open);
    const mb = btn('lib-menu-btn', '⋯', `Tuỳ chọn ${a.ten || 'mô hình'}`);
    mb.setAttribute('aria-haspopup', 'menu');
    mb.setAttribute('aria-expanded', String(ui.menuId === a.id));
    mb.dataset.id = a.id;
    item.append(buildCard(a), mb);
    item.__pop = popOf(a.id);
    if (ui.form?.id === a.id) item.append(buildForm(a));
    else if (ui.menuId === a.id) item.append(buildMenu(a));
    return item;
  }

  function buildMenu(a) {
    const m = h('div', 'lib-pop lib-menu');
    m.setAttribute('role', 'menu');
    m.setAttribute('aria-label', `Tuỳ chọn ${a.ten || 'mô hình'}`);
    for (const [kind, text] of [['rename', 'Đổi tên / loại'], ['replace', 'Thay file…'], ['delete', 'Xoá']]) {
      const b = h('button', 'lib-mi' + (kind === 'delete' ? ' is-danger' : ''), text);
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.dataset.act = kind;
      b.dataset.focusKey = `mi-${kind}`;
      b.tabIndex = -1;
      b.addEventListener('click', () => {
        ui.menuId = null;
        ui.form = { id: a.id, kind, draft: { ten: a.ten || '', loai: a.loai }, msg: '' };
        renderGrid({ focus: 'form', id: a.id });
      });
      m.append(b);
    }
    m.addEventListener('keydown', e => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const items = [...m.querySelectorAll('[role=menuitem]')];
      const i = items.indexOf(document.activeElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
    });
    return m;
  }

  function lockForm(form, on) {
    for (const c of form.querySelectorAll('button,input,select')) c.disabled = on;
  }

  function buildForm(a) {
    const f = ui.form;
    const form = h('form', 'lib-pop lib-form');
    form.noValidate = true;
    const msg = h('div', 'lib-form__msg');
    msg.setAttribute('role', 'alert');
    msg.textContent = f.msg || '';
    msg.hidden = !f.msg;
    const cancel = btn('lib-btn', 'Huỷ');
    cancel.dataset.focusKey = 'cancel';
    cancel.addEventListener('click', () => closePop(a.id));
    const buttons = h('div', 'lib-form__btns');
    const showErr = t => { f.msg = t; msg.textContent = t; msg.hidden = !t; };

    if (f.kind === 'rename') {
      form.setAttribute('aria-label', 'Đổi tên / loại');
      const li = h('label', 'lib-field');
      li.append(h('span', null, 'Tên'));
      const ten = h('input');
      ten.type = 'text';
      ten.maxLength = 120;
      ten.value = f.draft.ten;
      ten.dataset.autofocus = '1';
      ten.dataset.focusKey = 'ten';
      ten.addEventListener('input', () => { f.draft.ten = ten.value; });
      li.append(ten);
      const ll = h('label', 'lib-field');
      ll.append(h('span', null, 'Loại'));
      const loai = h('select');
      for (const k of LOAI) {
        const o = h('option', null, LOAI_NHAN[k]);
        o.value = k;
        loai.append(o);
      }
      loai.dataset.focusKey = 'loai';
      loai.value = LOAI.includes(f.draft.loai) ? f.draft.loai : 'khac';
      loai.addEventListener('change', () => { f.draft.loai = loai.value; });
      ll.append(loai);
      const save = btn('lib-btn lib-btn--primary', 'Lưu');
      save.type = 'submit';
      save.dataset.focusKey = 'save';
      buttons.append(save, cancel);
      form.append(li, ll, msg, buttons);
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const name = ten.value.trim();
        if (!name) { showErr('Tên không được để trống.'); ten.focus(); return; }
        const patch = {};
        const live = assetOf(a.id) || a;
        if (name !== live.ten) patch.ten = name;
        if (loai.value !== live.loai) patch.loai = loai.value;
        if (!Object.keys(patch).length) { closePop(a.id); return; }
        lockForm(form, true);
        try {
          const out = await api.patchModel(a.id, patch);
          if (disposed) return;
          mergeAsset(out.mh);
          closePop(a.id);
        } catch (err) {
          if (disposed) return;
          lockForm(form, false);
          if (!conflict(err)) showErr(describeUploadError(err));
        }
      });
    } else if (f.kind === 'replace') {
      form.setAttribute('aria-label', 'Thay file');
      const lh = h('label', 'lib-field');
      lh.append(h('span', null, 'Hệ số'));
      const he = h('select');
      he.dataset.focusKey = 'he';
      for (const v of HE_SO) {
        const o = h('option', null, heSoText(v));
        o.value = String(v);
        he.append(o);
      }
      he.value = HE_SO.includes(a.heSo) ? String(a.heSo) : '1';
      lh.append(he);
      const fi = h('input');
      fi.type = 'file';
      fi.accept = '.glb,model/gltf-binary';
      fi.hidden = true;
      fi.tabIndex = -1;
      fi.setAttribute('aria-hidden', 'true');
      const choose = btn('lib-btn lib-btn--primary', 'Chọn tệp .glb…');
      choose.dataset.autofocus = '1';
      choose.dataset.focusKey = 'choose';
      choose.addEventListener('click', () => fi.click());
      buttons.append(choose, cancel);
      form.append(lh, fi, msg, buttons);
      fi.addEventListener('change', async () => {
        const file = fi.files?.[0];
        fi.value = '';
        if (!file) return;
        if (!isGlb(file)) { showErr('Chỉ nhận .glb'); return; }
        lockForm(form, true);
        showErr('');
        msg.hidden = false;
        msg.textContent = 'Đang thay file…';
        try {
          const out = await api.replaceModelFile(a.id, file, { heSo: Number(he.value) });
          if (disposed) return;
          mergeAsset(out.mh);
          const cb = (out.canhBao || []).includes('nghi-sai-don-vi');
          if (cb) addRow({ name: file.name, state: 'xong', msg: 'đã thay file', file, assetId: a.id, canhBao: true, bbox: out.mh.bbox, heSo: out.mh.heSo });
          closePop(a.id);
          if (out.mh.anh == null) previewTask(out.mh);
        } catch (err) {
          if (disposed) return;
          lockForm(form, false);
          if (!conflict(err)) showErr(describeUploadError(err));
          else msg.hidden = true;
        }
      });
    } else { // delete | delete-cho
      form.setAttribute('aria-label', 'Xác nhận xoá');
      form.classList.add('lib-confirm');
      const q = f.kind === 'delete-cho'
        ? `Đang đặt ở ${f.soCho} chỗ — xoá cả các chỗ đặt?`
        : `Xoá «${a.ten || 'mô hình'}»?`;
      const qe = h('p', 'lib-confirm__q', q);
      const ok = btn('lib-btn lib-btn--danger', f.kind === 'delete-cho' ? 'Xoá cả chỗ đặt' : 'Xoá');
      ok.dataset.autofocus = '1';
      ok.dataset.focusKey = 'ok';
      buttons.append(ok, cancel);
      form.append(qe, msg, buttons);
      ok.addEventListener('click', async () => {
        lockForm(form, true);
        try {
          await api.deleteModel(a.id, { caCho: f.kind === 'delete-cho' });
          if (disposed) return;
          removeAsset(a.id);
        } catch (err) {
          if (disposed) return;
          if (conflict(err)) return;
          const soCho = err?.body?.soCho;
          if (err?.status === 409 && Number.isFinite(soCho) && f.kind === 'delete') {
            ui.form = { id: a.id, kind: 'delete-cho', soCho, msg: '' };
            renderGrid({ focus: 'form', id: a.id });
            return;
          }
          lockForm(form, false);
          showErr(describeUploadError(err));
        }
      });
    }
    return form;
  }

  function closePop(id) {
    ui.menuId = null;
    ui.form = null;
    renderGrid({ focus: 'menu', id });
  }

  // ---------- dữ liệu ----------
  function changed() {
    onChanged?.(state.assets.map(a => ({ ...a })));
  }
  function mergeAsset(mh, { notify = true } = {}) {
    if (!mh || typeof mh.id !== 'string') return;
    const { canhBao, ...a } = mh; // canhBao chỉ nằm trong phản hồi, không phải phần của Asset
    const i = state.assets.findIndex(x => x.id === a.id);
    if (i >= 0) state.assets[i] = a; else state.assets.push(a);
    pruneFailed();
    renderGrid();
    if (notify) changed();
  }
  function removeAsset(id) {
    const order = filterAssets(state.assets, { loai: state.loai, tim: state.tim }).map(a => a.id);
    const idx = order.indexOf(id);
    const neighbour = idx < 0 ? null : (order[idx + 1] ?? order[idx - 1] ?? null);
    state.assets = state.assets.filter(a => a.id !== id);
    state.counts.delete(id);
    if (ui.form?.id === id) ui.form = null;
    if (ui.menuId === id) ui.menuId = null;
    if (state.active === id) { state.active = null; onUse?.(null); }
    state.rove = neighbour && neighbour !== id ? neighbour : null;
    renderGrid();
    changed();
    const to = neighbour ? [...grid.querySelectorAll('.lib-card')].find(c => c.dataset.id === neighbour) : null;
    if (to) to.focus(); else search.focus();
  }
  function pruneFailed() {
    for (const [id, file] of failedPreview) if (assetOf(id)?.file !== file) failedPreview.delete(id);
  }
  /** true khi đã xử lý: xung đột rev → báo host nạp lại + biểu ngữ. soCho/trungVoi do nơi gọi xử lý. */
  function conflict(err) {
    if (err?.revHienTai === undefined) return false;
    stale = true;
    ui.menuId = null;
    ui.form = null;
    banner.hidden = false;
    try { onConflict?.(err); } catch (e) { console.warn('[library] onConflict lỗi:', e); }
    renderGrid();
    return true;
  }

  // ---------- lưới ----------
  function renderGrid(opt = {}) {
    if (disposed) return;
    const prev = document.activeElement;
    const inGrid = !!prev && grid.contains(prev);
    const prevId = inGrid ? prev.closest('.lib-item')?.dataset.id ?? null : null;
    const prevWas = !inGrid ? null : prev.classList.contains('lib-card') ? 'card' : prev.classList.contains('lib-menu-btn') ? 'menu' : prev.closest('.lib-pop') ? 'pop' : null;
    const prevKey = prevWas === 'pop' ? prev.dataset.focusKey ?? null : null;
    if (openId() && !state.assets.some(a => a.id === openId())) { ui.menuId = null; ui.form = null; }
    const shown = filterAssets(state.assets, { loai: state.loai, tim: state.tim });
    if (!shown.some(a => a.id === state.rove)) state.rove = shown.find(a => a.id === state.active)?.id ?? shown[0]?.id ?? null;
    // item đang mở menu/biểu mẫu được GIỮ NGUYÊN (không dựng lại: giữ tiêu điểm, chữ đã gõ, trạng thái khoá khi đang gửi); chỉ vá thẻ
    const old = new Map([...grid.children].map(i => [i.dataset.id, i]));
    const desired = [];
    for (const a of shown) {
      const o = old.get(a.id);
      const pop = popOf(a.id);
      if (o && pop && o.__pop === pop) { patchItem(o, a); old.delete(a.id); desired.push(o); } else desired.push(buildItem(a));
    }
    for (const o of old.values()) o.remove();
    let cur = grid.firstElementChild;
    for (const d of desired) {
      if (cur === d) cur = cur.nextElementSibling; else grid.insertBefore(d, cur);
    }
    while (cur) { const n = cur.nextElementSibling; cur.remove(); cur = n; }
    count.textContent = state.assets.length ? `${shown.length} / ${state.assets.length} mô hình` : '';
    empty.hidden = shown.length > 0;
    empty.textContent = state.assets.length ? 'Không có mô hình nào khớp.' : 'Thư viện trống — thả tệp .glb để nhập.';
    paintLayers();
    // trả tiêu điểm
    const find = id => (id ? [...grid.children].find(i => i.dataset.id === id) : null);
    if (opt.focus === 'form') {
      find(opt.id)?.querySelector('[data-autofocus]')?.focus();
    } else if (opt.focus === 'menu') {
      find(opt.id)?.querySelector('.lib-menu-btn')?.focus();
    } else if (opt.focus === 'menuitem') {
      find(opt.id)?.querySelector('[role=menuitem]')?.focus();
    } else if (prevId && document.activeElement !== prev) {
      const it = find(prevId);
      if (it) {
        if (prevWas === 'menu') it.querySelector('.lib-menu-btn')?.focus();
        else if (prevWas === 'pop') { if (prevKey) [...it.querySelectorAll('[data-focus-key]')].find(c => c.dataset.focusKey === prevKey)?.focus(); }
        else it.querySelector('.lib-card')?.focus();
      }
    }
    pumpAuto();
  }
  function patchItem(o, a) {
    const oldCard = o.querySelector('.lib-card');
    const had = document.activeElement === oldCard;
    const card = buildCard(a);
    oldCard.replaceWith(card);
    if (had) card.focus();
    o.querySelector('.lib-menu-btn')?.setAttribute('aria-label', `Tuỳ chọn ${a.ten || 'mô hình'}`);
  }

  function toggleUse(a) {
    if (state.active === a.id) { state.active = null; state.rove = a.id; renderGrid(); onUse?.(null); }
    else { state.active = a.id; state.rove = a.id; renderGrid(); onUse?.(a); }
  }
  const assetOf = id => state.assets.find(a => a.id === id);

  grid.addEventListener('click', e => {
    const mb = e.target.closest('.lib-menu-btn');
    if (mb) {
      const id = mb.dataset.id;
      const was = ui.menuId === id;
      ui.form = null;
      ui.menuId = was ? null : id;
      renderGrid({ focus: was ? 'menu' : 'menuitem', id });
      return;
    }
    const card = e.target.closest('.lib-card');
    if (card) { const a = assetOf(card.dataset.id); if (a) toggleUse(a); }
  });
  grid.addEventListener('keydown', e => {
    const card = e.target.classList?.contains('lib-card') ? e.target : null;
    if (!card) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const a = assetOf(card.dataset.id);
      if (a) toggleUse(a);
      return;
    }
    const keys = ['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const cards = [...grid.querySelectorAll('.lib-card')];
    const i = cards.indexOf(card);
    const to = e.key === 'Home' ? cards[0] : e.key === 'End' ? cards[cards.length - 1]
      : cards[i + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1)];
    if (!to) return;
    card.tabIndex = -1;
    to.tabIndex = 0;
    state.rove = to.dataset.id;
    to.focus();
  });
  const onElKeydown = e => {
    if (e.key !== 'Escape' || !openId()) return;
    e.stopPropagation();
    e.preventDefault();
    closePop(openId());
  };
  el.addEventListener('keydown', onElKeydown);
  const onDocClick = e => {
    if (!ui.menuId) return;
    const it = [...grid.children].find(i => i.dataset.id === ui.menuId);
    if (it && !it.contains(e.target)) { ui.menuId = null; renderGrid(); }
  };
  document.addEventListener('click', onDocClick, true);

  search.addEventListener('input', () => { state.tim = search.value; renderGrid(); });

  // ---------- nhập ----------
  function addRow(init) {
    const r = { id: `${now()}-${++seq}`, state: 'cho', msg: '', ...init };
    r.el = h('li', 'lib-row');
    rows.push(r);
    prog.append(r.el);
    while (rows.length > MAX_ROWS) {
      const i = rows.findIndex(x => (x.state === 'xong' || x.state === 'loi') && !x.canhBao);
      if (i < 0) break;
      rows[i].el.remove();
      rows.splice(i, 1);
    }
    paintRow(r);
    return r;
  }
  function removeRow(r) {
    r.el.remove();
    const i = rows.indexOf(r);
    if (i >= 0) rows.splice(i, 1);
  }
  const STATE_TEXT = { cho: 'đang chờ', tai: 'đang tải', 'toi-uu': 'đang tối ưu', anh: 'đang dựng ảnh', ap: 'đang áp hệ số', xong: 'xong' };
  function paintRow(r) {
    if (disposed) return;
    const li = r.el;
    li.dataset.state = r.state;
    const head = h('div', 'lib-row__head');
    const nm = h('span', 'lib-row__name', r.name);
    nm.title = r.name;
    const st = h('span', 'lib-row__st', r.state === 'loi' ? `lỗi: ${r.msg}` : (STATE_TEXT[r.state] || r.state) + (r.state === 'xong' && r.msg ? ` — ${r.msg}` : ''));
    head.append(nm, st);
    if (r.state === 'xong' || r.state === 'loi') {
      const x = btn('lib-x', '×', `Bỏ dòng ${r.name}`);
      x.addEventListener('click', () => removeRow(r));
      head.append(x);
    }
    li.replaceChildren(head);
    if (r.canhBao && r.bbox) {
      const box = h('div', 'lib-unit');
      box.setAttribute('role', 'alert');
      box.append(h('p', 'lib-unit__q', `Kích thước ${fmtDim.format(r.bbox.x)}×${fmtDim.format(r.bbox.y)}×${fmtDim.format(r.bbox.z)} m có vẻ sai đơn vị`));
      const sug = suggestHeSo(r.bbox, r.heSo ?? 1);
      const bs = h('div', 'lib-unit__btns');
      for (const v of HE_SO) {
        const b = btn('lib-btn' + (v === sug ? ' is-sug' : ''), heSoText(v), `Áp hệ số ${heSoText(v)}`);
        b.dataset.heSo = String(v);
        if (v === sug) b.title = 'Gợi ý';
        b.disabled = r.state === 'ap' || r.state === 'anh' || r.state === 'tai' || r.state === 'toi-uu';
        b.addEventListener('click', () => fixUnit(r, v));
        bs.append(b);
      }
      box.append(bs);
      li.append(box);
    }
  }
  function setRow(r, state_, extra = {}) {
    Object.assign(r, extra, { state: state_ });
    paintRow(r);
  }

  async function fixUnit(r, heSo) {
    if (r.state === 'ap' || !r.file) return;
    setRow(r, 'ap');
    uploading++;
    try {
      const out = await api.replaceModelFile(r.assetId, r.file, { heSo });
      if (disposed) return;
      mergeAsset(out.mh);
      const cb = (out.canhBao || []).includes('nghi-sai-don-vi');
      setRow(r, 'xong', { canhBao: cb, bbox: out.mh.bbox, heSo: out.mh.heSo, msg: `hệ số ${heSoText(heSo)}` });
      if (out.mh.anh == null) await makePreview(out.mh);
    } catch (err) {
      if (disposed) return;
      if (conflict(err)) { setRow(r, 'loi', { canhBao: false, msg: describeUploadError(err) }); return; }
      setRow(r, 'loi', { msg: describeUploadError(err) }); // giữ canhBao + bbox: nút hệ số còn đó để thử lại
    } finally {
      uploading--;
      if (!uploading) pumpAuto();
    }
  }

  /** → 'ok' | 'fail' | 'conflict' | 'skip'. Xung đột: đã gọi onConflict, KHÔNG ghi vào failedPreview. */
  async function makePreview(asset) {
    if (!glb || disposed) return 'skip';
    try {
      const clone = await glb.instantiate(asset);
      const blob = await render(clone, { size: 256 });
      const out = await api.uploadPreview(asset.id, blob);
      if (disposed) return 'skip';
      mergeAsset(out.mh, { notify: false });
      return 'ok';
    } catch (err) {
      if (disposed) return 'skip';
      if (conflict(err)) return 'conflict';
      failedPreview.set(asset.id, asset.file);
      console.warn('[library] không dựng được ảnh xem trước:', err?.message || err);
      return 'fail';
    }
  }
  const previewTask = asset => { uploading++; makePreview(asset).finally(() => { uploading--; if (!uploading) pumpAuto(); }); };

  async function pumpAuto() {
    if (autoRunning || disposed || !glb || stale) return;
    autoRunning = true;
    try {
      while (!disposed && !uploading && !stale) {
        const a = state.assets.find(x => x.anh == null && !failedPreview.has(x.id));
        if (!a) break;
        const res = await makePreview(a);
        if (res === 'conflict') break; // chờ chủ nạp lại (setAssets) rồi chạy tiếp
        await sleep(120);
      }
    } finally { autoRunning = false; }
  }

  async function processFile(r) {
    uploading++;
    let slow;
    try {
      setRow(r, 'tai');
      slow = setTimeout(() => { if (r.state === 'tai') setRow(r, 'toi-uu'); }, 350);
      const opts = { ten: r.name.replace(/\.glb$/i, '') };
      if (state.loai) opts.loai = state.loai;
      const out = await api.uploadModel(r.file, opts);
      clearTimeout(slow);
      if (disposed) return;
      mergeAsset(out.mh);
      const cb = (out.canhBao || []).includes('nghi-sai-don-vi');
      Object.assign(r, { assetId: out.mh.id, canhBao: cb, bbox: out.mh.bbox, heSo: out.mh.heSo });
      setRow(r, 'anh');
      if (out.mh.anh == null) await makePreview(out.mh);
      setRow(r, 'xong');
    } catch (err) {
      clearTimeout(slow);
      if (disposed) return;
      conflict(err);
      setRow(r, 'loi', { msg: describeUploadError(err) });
    } finally {
      uploading--;
    }
  }

  function enqueue(fileList) {
    const files = [...fileList];
    for (const f of files) {
      if (!isGlb(f)) { addRow({ name: f.name, state: 'loi', msg: 'Chỉ nhận .glb' }); continue; }
      const r = addRow({ name: f.name, file: f });
      uploading++; // giữ chỗ để nền không chen ngang khi còn tệp chờ
      chain = chain.then(() => processFile(r)).catch(() => {}).finally(() => { uploading--; if (!uploading) pumpAuto(); });
    }
  }
  pick.addEventListener('click', () => fileIn.click());
  fileIn.addEventListener('change', () => { const fs = [...fileIn.files]; fileIn.value = ''; if (fs.length) enqueue(fs); });
  const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
  let dragDepth = 0; // đếm dragenter/dragleave lồng nhau (relatedTarget có thể null) để is-over không chớp
  drop.addEventListener('dragenter', e => { if (hasFiles(e)) { e.preventDefault(); dragDepth++; drop.classList.add('is-over'); } });
  drop.addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; drop.classList.add('is-over'); } });
  drop.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) drop.classList.remove('is-over'); });
  drop.addEventListener('drop', e => {
    e.preventDefault();
    dragDepth = 0;
    drop.classList.remove('is-over');
    if (e.dataTransfer?.files?.length) enqueue(e.dataTransfer.files);
  });
  // thả tệp ra ngoài vùng thả: không để trình duyệt mở tệp (mất trang)
  const onWinDrag = e => { if (hasFiles(e)) e.preventDefault(); };
  window.addEventListener('dragover', onWinDrag);
  window.addEventListener('drop', onWinDrag);

  // ---------- khởi động ----------
  paintChips();
  renderGrid();
  onLayers?.(copyLayers(layers));
  setTimeout(pumpAuto, 0);

  return {
    setAssets(list) {
      state.assets = [...(list || [])];
      if (state.active && !assetOf(state.active)) state.active = null;
      stale = false; // chủ đã nạp lại: nền được chạy tiếp
      pruneFailed();
      renderGrid();
    },
    setCounts(map) {
      state.counts = new Map(map || []);
      renderGrid();
    },
    setActive(id) {
      state.active = id && assetOf(id) ? id : null;
      renderGrid();
    },
    dispose() {
      disposed = true;
      document.removeEventListener('click', onDocClick, true);
      el.removeEventListener('keydown', onElKeydown);
      window.removeEventListener('dragover', onWinDrag);
      window.removeEventListener('drop', onWinDrag);
      el.replaceChildren();
      el.classList.remove('lib');
    },
  };
}
