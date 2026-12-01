// Bảng lô: ô tìm + công tắc "Chỉ lô xây dựng" + danh sách + thẻ chi tiết. Chữ từ dữ liệu chỉ đi qua textContent.
import { filterLots, fmtHa } from './lots.js';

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
 * Gắn bảng lô vào el. onPick(lotId) khi người dùng chọn một lô trong danh sách.
 * Trả { select(lotId|null) } — đánh dấu dòng, mở/đóng thẻ chi tiết (không gọi lại onPick).
 */
export function mountPanel(el, { lots, loXayDung = [], onPick } = {}) {
  const byId = new Map(lots.map(l => [l.id, l]));
  const state = { tim: '', chiXayDung: true, selected: null };

  el.replaceChildren();
  const tools = h('div', 'lp-tools');
  const search = h('input', 'lp-search');
  search.type = 'search';
  search.placeholder = 'Tìm mã lô…';
  search.setAttribute('aria-label', 'Tìm mã lô');
  const toggle = h('label', 'lp-toggle');
  const chk = h('input');
  chk.type = 'checkbox';
  chk.checked = true;
  chk.className = 'lp-only';
  toggle.append(chk, h('span', null, 'Chỉ lô xây dựng'));
  tools.append(search, toggle);

  const count = h('div', 'lp-count');
  const list = h('ul', 'lp-list');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Danh sách lô');
  const card = h('section', 'lp-card');
  card.hidden = true;
  el.append(tools, count, list, card);

  const rows = new Map();

  function renderList() {
    const shown = filterLots(lots, { chiXayDung: state.chiXayDung, tim: state.tim, loXayDung });
    rows.clear();
    const frag = document.createDocumentFragment();
    for (const l of shown) {
      const li = h('li', 'lp-row');
      li.dataset.id = l.id;
      li.setAttribute('role', 'option');
      li.tabIndex = 0;
      li.append(h('span', 'lp-ma', l.ma || '(không mã)'), h('span', 'lp-loai', l.chiTieu?.loaiDat || ''), h('span', 'lp-dt', fmtHa(l.chiTieu?.dienTichM2)));
      if (l.id === state.selected) li.classList.add('is-sel');
      li.setAttribute('aria-selected', String(l.id === state.selected));
      rows.set(l.id, li);
      frag.append(li);
    }
    list.replaceChildren(frag);
    if (!shown.length) list.append(h('li', 'lp-empty', 'Không có lô nào khớp.'));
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
    row('Công trình', '0 (đợt 2)');
    card.replaceChildren(head, dl);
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
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      (e.key === 'ArrowDown' ? li.nextElementSibling : li.previousElementSibling)?.focus();
    }
  });

  renderList();
  return { select };
}
