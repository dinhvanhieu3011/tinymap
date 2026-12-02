// Bảng lô: ô tìm + công tắc "Chỉ lô xây dựng" + danh sách + thẻ chi tiết. Chữ từ dữ liệu chỉ đi qua textContent.
import { defaultChiXayDung, filterLots, fmtHa } from './lots.js';
import { LOAI_NHAN } from './assets.js';

function h(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

const fmtNum = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
const blank = v => v == null || v === '' || (typeof v === 'number' && !Number.isFinite(v));
const num = v => (blank(v) ? '—' : typeof v === 'number' ? fmtNum.format(v) : String(v));

/**
 * Gắn bảng lô vào el. onPick(lotId|null) khi người dùng chọn một lô trong danh sách (hoặc đóng thẻ → null).
 * cardEl (tuỳ chọn): phần tử chứa thẻ chi tiết đặt ngoài el — để thẻ vẫn thấy khi bảng thu gọn trên màn hẹp;
 * thiếu thì thẻ nằm cuối el.
 * getLotExtras(lotId) → { cts: Placement[], density: { matDo, vuot, dienTichDay, dienTichLo }|null, choDat: Placement[] } (tuỳ chọn,
 *   do chủ cấp): có thì thẻ lô thêm "Công trình (N)", "Mật độ xây dựng", "Chờ đặt lại (N)"; thiếu → thẻ đợt 1 y nguyên.
 *   getAsset(id) (tuỳ chọn) cho nhãn loại của công trình; onPickPlacement(ctId) khi bấm một công trình trong danh sách.
 * Trả { select(lotId|null), refresh() } — select đánh dấu dòng, mở/đóng thẻ chi tiết (không gọi lại onPick);
 *   refresh() vẽ lại thẻ lô hiện tại (chủ gọi sau khi công trình đổi).
 */
export function mountPanel(el, { lots, loXayDung = [], onPick, cardEl = null, getLotExtras = null, getAsset = null, onPickPlacement = null } = {}) {
  const byId = new Map(lots.map(l => [l.id, l]));
  // dự án chưa khai loXayDung → tắt lọc mặc định, để danh sách không trống
  const state = { tim: '', chiXayDung: defaultChiXayDung(loXayDung), selected: null };

  el.replaceChildren();
  const tools = h('div', 'lp-tools');
  const search = h('input', 'lp-search');
  search.type = 'search';
  search.placeholder = 'Tìm mã lô…';
  search.setAttribute('aria-label', 'Tìm mã lô');
  const toggle = h('label', 'lp-toggle');
  const chk = h('input');
  chk.type = 'checkbox';
  chk.checked = state.chiXayDung;
  chk.className = 'lp-only';
  toggle.append(chk, h('span', null, 'Chỉ lô xây dựng'));
  tools.append(search, toggle);

  const count = h('div', 'lp-count');
  const list = h('ul', 'lp-list');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Danh sách lô');
  const empty = h('p', 'lp-empty', 'Không có lô nào khớp.');
  empty.hidden = true;
  const card = cardEl || h('section');
  card.classList.add('lp-card');
  card.setAttribute('aria-label', 'Thông tin lô');
  card.hidden = true;
  el.append(tools, count, list, empty);
  if (!cardEl) el.append(card);

  const rows = new Map();

  function renderList() {
    const shown = filterLots(lots, { chiXayDung: state.chiXayDung, tim: state.tim, loXayDung });
    rows.clear();
    const frag = document.createDocumentFragment();
    for (const l of shown) {
      const li = h('li', 'lp-row');
      li.dataset.id = l.id;
      li.setAttribute('role', 'option');
      li.tabIndex = -1;
      li.append(h('span', 'lp-ma', l.ma || '(không mã)'), h('span', 'lp-loai', l.chiTieu?.loaiDat || ''), h('span', 'lp-dt', fmtHa(l.chiTieu?.dienTichM2)));
      if (l.id === state.selected) li.classList.add('is-sel');
      li.setAttribute('aria-selected', String(l.id === state.selected));
      rows.set(l.id, li);
      frag.append(li);
    }
    list.replaceChildren(frag);
    empty.hidden = shown.length > 0;
    rove(rows.get(state.selected) || list.firstElementChild);
    count.textContent = `${shown.length} / ${lots.length} lô`;
  }

  function renderCard() {
    const l = byId.get(state.selected);
    card.hidden = !l;
    if (!l) { card.replaceChildren(); return; }
    const t = l.chiTieu || {};
    const head = h('div', 'lp-card__head');
    const close = h('button', 'lp-close', '×');
    close.type = 'button';
    close.title = 'Bỏ chọn';
    close.setAttribute('aria-label', 'Bỏ chọn lô');
    close.addEventListener('click', () => { select(null); onPick?.(null); });
    head.append(h('h2', 'lp-card__ma', l.ma || '(không mã)'), close);
    const dl = h('dl', 'lp-dl');
    const row = (k, v, note) => {
      const dd = h('dd', null, v);
      if (note) dd.append(h('small', 'lp-note', note));
      dl.append(h('dt', null, k), dd);
    };
    row('Loại đất', t.loaiDat || '—');
    row('Diện tích', fmtHa(t.dienTichM2), 'tính từ hình');
    row('Mật độ XD', blank(t.matDo) ? '—' : `${num(t.matDo)}%`);
    row('Tầng cao', num(t.tangCao));
    row('Hệ số SDĐ', num(t.hsSdd));
    const extras = getLotExtras ? safeExtras(l.id) : null;
    if (!getLotExtras) row('Công trình', '0 (đợt 2)');
    card.replaceChildren(head, dl);
    if (getLotExtras) card.append(...lotExtras(l, extras, { getAsset, onPickPlacement }));
  }
  function safeExtras(id) {
    try { return getLotExtras(id) || {}; } catch { return {}; }
  }

  // roving tabindex: đúng một dòng nhận Tab
  function rove(li) {
    for (const r of list.querySelectorAll('.lp-row[tabindex="0"]')) if (r !== li) r.tabIndex = -1;
    if (li) li.tabIndex = 0;
  }

  function select(id) {
    id = id && byId.has(id) ? id : null;
    const prev = rows.get(state.selected);
    if (prev) { prev.classList.remove('is-sel'); prev.setAttribute('aria-selected', 'false'); }
    state.selected = id;
    const cur = rows.get(id);
    if (cur) {
      cur.classList.add('is-sel');
      cur.setAttribute('aria-selected', 'true');
      cur.scrollIntoView({ block: 'nearest' });
      rove(cur);
    }
    renderCard();
  }

  search.addEventListener('input', () => { state.tim = search.value; renderList(); });
  chk.addEventListener('change', () => { state.chiXayDung = chk.checked; renderList(); });
  const pick = li => { if (!li?.dataset.id) return; select(li.dataset.id); onPick?.(li.dataset.id); };
  list.addEventListener('click', e => pick(e.target.closest('.lp-row')));
  list.addEventListener('keydown', e => {
    const li = e.target.closest('.lp-row');
    if (!li) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(li); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const to = e.key === 'ArrowDown' ? li.nextElementSibling : e.key === 'ArrowUp' ? li.previousElementSibling
        : e.key === 'Home' ? list.firstElementChild : list.lastElementChild;
      if (to) { rove(to); to.focus(); }
    }
  });

  renderList();
  return { select, refresh() { if (state.selected) renderCard(); } };
}

const fmtPct = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** getAsset có thể thiếu / ném lỗi / không biết mẫu (đã xoá) → null. */
function safeAsset(getAsset, ct) {
  try { return typeof getAsset === 'function' ? getAsset(ct?.moHinh) || null : null; } catch { return null; }
}

function placementButton(ct, getAsset, onPick, extraCls) {
  const li = h('li', 'lc-item');
  const b = h('button', `lc-ct${extraCls ? ' ' + extraCls : ''}`);
  b.type = 'button';
  b.dataset.id = ct.id;
  const asset = safeAsset(getAsset, ct);
  b.append(h('span', 'lc-ct__ten', ct.ten || '(không tên)'), h('span', 'lc-ct__loai', asset ? (LOAI_NHAN[asset.loai] || 'Khác') : ''));
  if (onPick) b.addEventListener('click', () => onPick(ct.id));
  li.append(b);
  return li;
}

/** Số dòng nút công trình tối đa trong một danh sách (thẻ lô, Ngoài lô); phần còn lại gộp một dòng "… và N công trình khác". */
export const LIST_MAX = 50;
const COUNT_ONLY = new Set(['cay', 'den']);

/** Cây/đèn cùng mẫu từ chừng này chỗ trở lên: chỉ một dòng đếm (ít hơn: vẫn từng nút để bấm chọn được). */
export const COUNT_MIN = 6;

/**
 * Vẽ danh sách chỗ đặt vào ul: cây/đèn cùng mẫu ≥ COUNT_MIN chỗ chỉ đếm theo mẫu ("Cây tạm (demo): 112"); còn lại mỗi chỗ
 * một nút, tối đa LIST_MAX, dư → một dòng "… và N công trình khác". Trả ul.
 */
function placementList(cts, getAsset, onPick) {
  const ul = h('ul', 'lc-list');
  const byAsset = new Map();
  for (const ct of cts) {
    const a = safeAsset(getAsset, ct);
    if (a && COUNT_ONLY.has(a.loai)) {
      const k = a.id ?? ct.moHinh;
      if (!byAsset.has(k)) byAsset.set(k, { ten: a.ten || '(không tên)', loai: a.loai, list: [] });
      byAsset.get(k).list.push(ct);
    }
  }
  const counted = new Set();
  const counts = [];
  for (const c of byAsset.values()) if (c.list.length >= COUNT_MIN) { counts.push(c); for (const ct of c.list) counted.add(ct); }
  const rest = cts.filter(ct => !counted.has(ct));
  for (const c of counts) c.n = c.list.length;
  for (const ct of rest.slice(0, LIST_MAX)) ul.append(placementButton(ct, getAsset, onPick));
  if (rest.length > LIST_MAX) ul.append(h('li', 'lc-item lc-more', `… và ${rest.length - LIST_MAX} công trình khác`));
  for (const c of counts) {
    const li = h('li', 'lc-item lc-count');
    li.append(h('span', 'lc-ct__ten', `${c.ten}: ${c.n}`), h('span', 'lc-ct__loai', LOAI_NHAN[c.loai] || ''));
    ul.append(li);
  }
  return ul;
}

/** Ba mục thêm của thẻ lô (đợt 2): Công trình (N), Mật độ xây dựng, Chờ đặt lại (N). */
function lotExtras(lot, ex, { getAsset, onPickPlacement }) {
  const cts = Array.isArray(ex.cts) ? ex.cts : [];
  const cho = Array.isArray(ex.choDat) ? ex.choDat : [];
  const d = ex.density || null;
  const out = [];

  const secCt = h('section', 'lc-sec lc-cts');
  secCt.append(h('h3', 'lc-h', `Công trình (${cts.length})`));
  if (cts.length) secCt.append(placementList(cts, getAsset, onPickPlacement));
  else secCt.append(h('p', 'lc-empty', 'Chưa có công trình.'));
  out.push(secCt);

  const secD = h('section', 'lc-sec lc-density');
  const limitRaw = lot?.chiTieu?.matDo;
  const limit = limitRaw == null || limitRaw === '' ? NaN : Number(limitRaw);
  const known = d && Number.isFinite(d.matDo);
  const over = known && d.vuot === true;
  if (over) secD.classList.add('is-over');
  secD.append(h('h3', 'lc-h', 'Mật độ xây dựng'));
  const val = h('div', 'lc-density__v');
  const cur = known ? `${fmtPct.format(d.matDo * 100)}%` : '—';
  val.append(h('b', 'lc-density__n', cur), h('span', 'lc-density__lim', Number.isFinite(limit) ? ` / ${fmtNum.format(limit)}%` : ' / —'));
  secD.append(val);
  if (known && Number.isFinite(d.dienTichDay) && Number.isFinite(d.dienTichLo)) secD.append(h('div', 'lc-density__a', `${fmtNum.format(Math.round(d.dienTichDay))} m² / ${fmtNum.format(Math.round(d.dienTichLo))} m²`));
  secD.append(h('small', 'lc-note', 'ước tính theo khối bao'));
  if (over) {
    const w = h('p', 'lc-warn', 'Vượt chỉ tiêu mật độ');
    w.setAttribute('role', 'status');
    secD.append(w);
  }
  out.push(secD);

  const secW = h('section', 'lc-sec lc-wait');
  secW.append(h('h3', 'lc-h', `Chờ đặt lại (${cho.length})`));
  if (cho.length) {
    const ul = h('ul', 'lc-list');
    for (const ct of cho) {
      // chưa có vị trí trên cảnh → không chọn được; chỗ giữ cho thao tác "Đặt lại" của đợt 4 (chưa có hành động)
      const li = h('li', 'lc-item lc-wait__row');
      const asset = safeAsset(getAsset, ct);
      li.dataset.id = ct.id;
      const ph = h('span', 'lc-ph', 'Đặt lại');
      ph.setAttribute('aria-hidden', 'true');
      ph.title = 'Có ở đợt sau';
      li.append(h('span', 'lc-ct__ten', ct.ten || '(không tên)'), h('span', 'lc-ct__loai', asset ? (LOAI_NHAN[asset.loai] || 'Khác') : ''), ph);
      ul.append(li);
    }
    secW.append(ul);
  } else secW.append(h('p', 'lc-empty', 'Không có'));
  out.push(secW);
  return out;
}

/** Danh sách "Ngoài lô" cho chủ (Task 10) vẽ vào el: nút công trình bấm → onPickPlacement(ctId). */
export function renderOutsideList(el, cts, getAsset, onPickPlacement) {
  el.replaceChildren();
  const list = cts || [];
  el.append(h('h3', 'lc-h', `Ngoài lô (${list.length})`));
  if (!list.length) { el.append(h('p', 'lc-empty', 'Không có')); return; }
  el.append(placementList(list, getAsset, onPickPlacement));
}
