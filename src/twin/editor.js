// Thẻ lô + form sửa (bấm lô / bấm nhà) và bảng "Cấu hình mẫu" (mẫu nhà/cây theo loại đất, ảnh, xuất/nhập JSON).
// Mọi chữ từ dữ liệu (tên DN, mã lô, file nhập) ghi bằng textContent.
import { HOUSE_TEMPLATES, TREE_TEMPLATES, defaultCatalog } from './catalog.js';
import { STATUSES } from './sim.js';
import { CATEGORIES } from '../landuse.js';
import { exportPlan, importPlan } from './store.js';

export const STATUS_VN = { vacant: 'Trống', reserved: 'Giữ chỗ', negotiating: 'Đàm phán', signed: 'Đã ký', building: 'Đang xây', operating: 'Đang hoạt động' };
// loại đất có trong bảng cấu hình: [mã, có mẫu nhà]
const CAT_ROWS = [['industrial', true], ['public', true], ['utility', true], ['green', false], ['buffer', false]];
export const MAX_COMPANY = 60;
const IW = 160, IH = 120;
const nf1 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const isImg = s => typeof s === 'string' && /^data:image\/(jpeg|png);base64,/.test(s); // ảnh nhập từ JSON lạ: chỉ nhận data URL
const has = (T, id) => Object.hasOwn(T, id ?? '');

const h = (tag, cls, text, parent) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
};
const btn = (cls, text, parent, fn) => { const b = h('button', cls, text, parent); b.type = 'button'; b.addEventListener('click', fn); return b; };

/** Ảnh tải lên ⇒ JPEG 160×120 (cắt giữa cho đầy khung). */
function fitImage(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\//.test(file.type)) return reject(new Error('Không phải file ảnh'));
    const fr = new FileReader();
    fr.onerror = () => reject(fr.error);
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Không đọc được ảnh'));
      img.onload = () => {
        const cv = document.createElement('canvas'); cv.width = IW; cv.height = IH;
        const k = Math.max(IW / img.width, IH / img.height), w = img.width * k, hh = img.height * k;
        cv.getContext('2d').drawImage(img, (IW - w) / 2, (IH - hh) / 2, w, hh);
        resolve(cv.toDataURL('image/jpeg', 0.85));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

/**
 * twin: { rec, store, sim, world, onRebuild, onReplace?, refresh? }. host: #twinHud.
 * Trả { showLot(key, building?), openCatalog(), render(snap), close() ⇒ true nếu vừa đóng gì đó, destroy() }.
 */
export function makeEditor(twin, host) {
  const { rec, store, sim, world } = twin;
  let snap = null;
  const tiles = []; // { img, key } để điền ảnh khi chụp xong

  const catalog = () => { // bản ghi nhập từ JSON có thể thiếu/sai dạng
    const c = rec.catalog;
    if (!c || typeof c !== 'object' || !c.byCat || typeof c.byCat !== 'object') rec.catalog = { ...defaultCatalog(), ...(c?.images && typeof c.images === 'object' && { images: c.images }) };
    return rec.catalog;
  };
  const imgOf = key => { const s = rec.catalog?.images?.[key]; return isImg(s) ? s : ''; };
  const fillTiles = () => {
    for (let i = tiles.length; i--;) { // bỏ thẻ của form/bảng đã dựng lại
      const t = tiles[i];
      if (!t.img.isConnected) { tiles.splice(i, 1); continue; }
      const s = imgOf(t.key); if (s && t.img.src !== s) t.img.src = s;
    }
  };
  /** Lưu bản ghi; lỗi (hết dung lượng, IndexedDB bị chặn...) thì báo, không ném. */
  let warnedMem = false;
  async function persist(msgEl) {
    rec.savedAt = Date.now();
    try {
      await store.put(rec);
      if (!store.persistent && !warnedMem && msgEl) { warnedMem = true; msgEl.textContent = 'Trình duyệt không cho lưu: chỉnh sửa sẽ mất khi tải lại trang.'; }
      return true;
    } catch (e) {
      console.warn(e);
      if (msgEl) msgEl.textContent = 'Không lưu được vào trình duyệt: ' + (e?.message || e);
      return false;
    }
  }
  let imgJob = null;
  /** Chụp ảnh mẫu còn thiếu (lười, lần đầu cần), lưu vào rec.catalog.images. */
  function ensureImages() {
    return (imgJob ||= (async () => {
      const im = (catalog().images ||= {});
      let n = 0, failed = false;
      for (const [kind, T] of [['house', HOUSE_TEMPLATES], ['tree', TREE_TEMPLATES]]) for (const [id, t] of Object.entries(T)) {
        if (isImg(im[kind + ':' + id])) continue;
        try { im[kind + ':' + id] = await world.snapshotTemplate(t, kind); n++; } catch (e) { failed = true; console.warn('Không chụp được ảnh mẫu', id, e); }
      }
      if (failed) imgJob = null; // lần mở sau chụp lại ảnh còn thiếu
      if (n) await persist();
      fillTiles();
    })());
  }

  /** Lưới thẻ chọn mẫu. value null = "Mặc định" (khi withDefault). upload: thêm nút "Tải ảnh lên" thay ảnh. */
  function grid(parent, kind, value, onPick, { withDefault = true, upload = false, msg } = {}) {
    const T = kind === 'house' ? HOUSE_TEMPLATES : TREE_TEMPLATES, box = h('div', 'ed-grid', null, parent), btns = [];
    const set = v => { for (const b of btns) b.setAttribute('aria-pressed', String(b._id === v)); };
    const items = [...(withDefault ? [[null, { name: 'Mặc định' }]] : []), ...Object.entries(T)];
    for (const [id, t] of items) {
      const cell = h('div', 'ed-cell', null, box);
      const b = btn('ed-tile', null, cell, () => { set(id); onPick(id); });
      b._id = id;
      const img = h('img', null, null, b); img.alt = ''; img.width = IW; img.height = IH;
      if (id) { tiles.push({ img, key: kind + ':' + id }); const s0 = imgOf(kind + ':' + id); if (s0) img.src = s0; } else img.hidden = true;
      h('span', null, t.name, b);
      btns.push(b);
      if (upload && id) {
        const lab = h('label', 'ed-up', 'Tải ảnh lên', cell), inp = h('input', null, null, lab);
        inp.type = 'file'; inp.accept = 'image/*';
        inp.addEventListener('change', async () => {
          const f = inp.files[0]; inp.value = '';
          if (!f) return;
          try { (catalog().images ||= {})[kind + ':' + id] = await fitImage(f); fillTiles(); await persist(msg); } catch (e) { if (msg) msg.textContent = e.message; }
        });
      }
    }
    set(value ?? null);
    return { set };
  }

  // ================= thẻ lô =================
  const card = h('section', 'twin-lotcard', null, host);
  card.hidden = true;
  card.setAttribute('aria-label', 'Thẻ lô');
  const cardHead = h('div', 'twin-lotcard__h', null, card);
  const cardTitle = h('h3', null, '', cardHead);
  btn('twin-evcard__x', '×', cardHead, () => closeCard()).setAttribute('aria-label', 'Đóng thẻ lô');
  const rowsEl = h('div', 'twin-lotcard__rows', null, card);
  const FIELDS = [
    ['cat', 'Loại đất'], ['area', 'Diện tích'], ['status', 'Trạng thái'], ['company', 'Doanh nghiệp'], ['industry', 'Ngành'],
    ['country', 'Quốc gia'], ['rent', 'Giá thuê'], ['leaseEnd', 'Hạn hợp đồng'], ['power', 'Điện'], ['workers', 'Lao động'], ['co2', 'CO₂e/ngày'], ['ghg', 'Kiểm kê KNK'],
  ];
  const val = {};
  for (const [k, label] of FIELDS) { const r = h('div', 'twin-row', null, rowsEl); h('span', null, label, r); val[k] = h('b', 'twin-val', '—', r); }
  const actions = h('div', 'ed-actions', null, card);
  const editBtn = btn('twin-btn', 'Sửa', actions, () => openForm());
  const objBox = h('div', 'ed-obj', null, card); objBox.hidden = true;
  const form = h('form', 'ed-form', null, card); form.hidden = true;
  let curKey = null, curB = null;

  function lotOf(key) { return sim.lots.find(l => l.key === key); }
  function render(s = snap) {
    snap = s;
    if (card.hidden || !curKey) return;
    const l = lotOf(curKey), m = s?.lots?.[curKey];
    if (!l) return;
    const set = (k, v) => { const t = v == null || v === '' ? '—' : String(v); if (val[k].textContent !== t) val[k].textContent = t; };
    set('cat', CATEGORIES[l.cat]?.label ?? l.cat);
    set('area', nf1.format(l.areaHa) + ' ha');
    set('status', l.leasable ? STATUS_VN[l.status] : 'Không cho thuê');
    set('company', l.company); set('industry', l.industry); set('country', l.country);
    set('rent', l.rentUSD != null ? nf0.format(l.rentUSD) + ' USD/m²' : null);
    set('leaseEnd', l.leaseEnd);
    set('power', m ? nf1.format(m.powerMW) + ' MW' : null);
    set('workers', m ? nf0.format(m.workers) + ' người' : null);
    set('co2', m ? nf1.format(m.co2tDay) + ' t' : null);
    const mand = s?.ghg?.mandatory?.includes(curKey);
    set('ghg', mand ? `Thuộc diện · còn ${nf0.format(s.ghg.daysToDeadline)} ngày tới 31/3` : 'Không');
    val.ghg.classList.toggle('twin-bad', !!mand);
    val.power.dataset.mw = m ? String(m.powerMW) : '';
  }

  function showLot(key, b = null) {
    curKey = key; curB = b?.lot === key ? b : null;
    cardTitle.textContent = 'Lô ' + key;
    form.hidden = true; editBtn.hidden = false;
    card.hidden = false; catPanel.hidden = true;
    buildObj();
    render();
  }
  function closeCard() { card.hidden = true; form.hidden = true; curKey = null; curB = null; }

  // ---- form rút gọn: mẫu riêng cho đúng công trình đã bấm ----
  // ponytail: chỉ công trình; cây riêng lẻ chưa bấm được (InstancedMesh không mang mã lô/chỉ số) — thêm khi cần, đổi cả lô qua "Mẫu cây".
  // ponytail: objectId = 'plan/N' theo thứ tự dựng; đổi mẫu nhà cả lô (khác lưới) có thể dời số của lô sau — cần mã ổn định theo lô nếu dùng nhiều.
  function buildObj() {
    objBox.replaceChildren();
    objBox.hidden = !curB;
    if (!curB) return;
    const id = curB.objId, key = curKey;
    if (!id) { objBox.hidden = true; return; }
    h('h4', null, 'Công trình ' + id, objBox);
    let pick = rec.overrides?.[key]?.objects?.[id]?.house ?? null;
    grid(objBox, 'house', pick, v => { pick = v; });
    const msg = h('p', 'ed-msg', '', objBox);
    btn('twin-btn', 'Lưu công trình', objBox, async () => {
      const ov = { ...rec.overrides?.[key] }, objs = { ...ov.objects };
      if (pick) objs[id] = { house: pick }; else delete objs[id];
      if (Object.keys(objs).length) ov.objects = objs; else delete ov.objects;
      setOv(key, ov);
      msg.textContent = '';
      if (await persist(msg) && !msg.textContent) msg.textContent = 'Đã lưu';
      twin.onRebuild?.();
    });
    ensureImages();
  }

  function setOv(key, ov) {
    rec.overrides ||= {};
    if (Object.keys(ov).length) rec.overrides[key] = ov; else delete rec.overrides[key];
  }

  // ---- form sửa lô ----
  function openForm() {
    const key = curKey, l = lotOf(key), ov = { ...rec.overrides?.[key] };
    form.replaceChildren();
    form.hidden = false; editBtn.hidden = true;
    const field = (label, el) => { const w = h('label', 'ed-field', null, form); h('span', null, label, w); w.appendChild(el); return el; };
    let status = null, company = null;
    if (l.leasable) {
      status = field('Trạng thái', h('select', 'ed-in'));
      for (const s of STATUSES) { const o = h('option', null, STATUS_VN[s], status); o.value = s; }
      status.value = l.status;
      company = field('Tên doanh nghiệp', h('input', 'ed-in'));
      company.maxLength = MAX_COMPANY; company.value = String(l.company ?? '').slice(0, MAX_COMPANY);
    }
    let house = has(HOUSE_TEMPLATES, ov.house) ? ov.house : null, tree = has(TREE_TEMPLATES, ov.tree) ? ov.tree : null;
    h('span', 'ed-lab', 'Mẫu nhà', form);
    grid(form, 'house', house, v => { house = v; });
    const levels = field('Số tầng (1–12, trống = theo quy hoạch)', h('input', 'ed-in'));
    Object.assign(levels, { type: 'number', min: 1, max: 12, step: 1, value: ov.levels ?? '' });
    h('span', 'ed-lab', 'Mẫu cây', form);
    grid(form, 'tree', tree, v => { tree = v; });
    const msg = h('p', 'ed-msg', '', form);
    const row = h('div', 'ed-actions', null, form);
    const ok = h('button', 'twin-btn ed-save', 'Lưu', row); ok.type = 'submit';
    btn('twin-btn', 'Huỷ', row, () => { form.hidden = true; editBtn.hidden = false; });
    ensureImages();
    form.onsubmit = async e => {
      e.preventDefault();
      const lv = levels.value === '' ? null : Number(levels.value);
      if (lv != null && !(Number.isInteger(lv) && lv >= 1 && lv <= 12)) { msg.textContent = 'Số tầng phải là số nguyên 1–12'; return; }
      const next = { ...ov };
      const put = (k, v) => { if (v == null || v === '') delete next[k]; else next[k] = v; };
      if (status && (status.value !== l.status || ov.status !== undefined)) put('status', status.value);
      if (company) { const c = company.value.trim().slice(0, MAX_COMPANY); if (c !== String(l.company ?? '') || ov.company !== undefined) put('company', c); }
      if (!['signed', 'building', 'operating'].includes(next.status ?? l.status)) delete next.company; // lô chưa thuê: không giữ tên DN
      put('house', house); put('levels', lv); put('tree', tree);
      const geo = ['house', 'levels', 'tree'].some(k => next[k] !== ov[k]);
      setOv(key, next);
      sim.setOverride(key, { status: next.status, company: next.company });
      msg.textContent = '';
      const saved = await persist(msg);
      // lưu lỗi / kho tạm: giữ form mở với thông báo (chỉnh vẫn áp trong phiên)
      if (saved && !msg.textContent) { form.hidden = true; editBtn.hidden = false; }
      twin.refresh?.(); // tick lại ngay: điện/lao động theo trạng thái mới
      if (geo) twin.onRebuild?.();
    };
  }

  // ================= bảng cấu hình mẫu =================
  const catPanel = h('section', 'twin-catalog', null, host);
  catPanel.hidden = true;
  catPanel.setAttribute('aria-label', 'Cấu hình mẫu');
  function openCatalog() {
    closeCard();
    catPanel.replaceChildren();
    catPanel.hidden = false;
    const head = h('div', 'twin-lotcard__h', null, catPanel);
    h('h3', null, 'Cấu hình mẫu theo loại đất', head);
    btn('twin-evcard__x', '×', head, () => { catPanel.hidden = true; }).setAttribute('aria-label', 'Đóng bảng cấu hình');
    const msg = h('p', 'ed-msg', '', catPanel);
    const io = h('div', 'ed-actions', null, catPanel);
    btn('twin-btn', 'Xuất dữ liệu', io, () => {
      const a = h('a', null, null), url = URL.createObjectURL(exportPlan(rec));
      a.href = url; a.download = `${rec.id}-${new Date().toISOString().slice(0, 10)}.json`;
      a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    const lab = h('label', 'twin-btn ed-import', 'Nhập dữ liệu', io), inp = h('input', null, null, lab);
    inp.type = 'file'; inp.accept = '.json,application/json';
    inp.addEventListener('change', async () => {
      const f = inp.files[0]; inp.value = '';
      if (!f) return;
      try {
        const next = await importPlan(f);
        if (next.id !== rec.id) throw new Error(`File là quy hoạch "${String(next.id).slice(0, 40)}", không phải ${rec.id}`);
        msg.textContent = 'Đã nhập, đang dựng lại…';
        await twin.onReplace?.(next); // main.js: lưu, dựng lại, vào lại twin với bản ghi mới (lưu hỏng thì main.js báo đỏ)
      } catch (e) { msg.textContent = 'Không nhập được: ' + e.message; }
    });
    const cat = catalog();
    for (const [c, withHouse] of CAT_ROWS) {
      const sec = h('div', 'ed-catrow', null, catPanel);
      h('h4', null, CATEGORIES[c].label, sec);
      const by = (cat.byCat[c] ||= {});
      const pick = k => async v => { if (v) by[k] = v; else delete by[k]; await persist(msg); twin.onRebuild?.(); };
      if (withHouse) { h('span', 'ed-lab', 'Mẫu nhà', sec); grid(sec, 'house', by.house ?? null, pick('house'), { withDefault: false, upload: true, msg }); }
      h('span', 'ed-lab', 'Mẫu cây', sec); grid(sec, 'tree', by.tree ?? null, pick('tree'), { upload: true, msg });
    }
    ensureImages();
  }

  return {
    showLot, openCatalog, render, closeLot: closeCard,
    get open() { return !card.hidden || !catPanel.hidden; },
    /** Form sửa lô / form công trình đang mở (có thể còn chỉnh chưa lưu). */
    get formOpen() { return !card.hidden && (!form.hidden || !objBox.hidden); },
    /** Đang mở form sửa / bảng cấu hình (phím tắt H tạm tắt). */
    get editing() { return !card.hidden && !form.hidden || !catPanel.hidden; },
    /** Esc: đóng form → thẻ → bảng; true nếu vừa đóng gì đó. */
    close() {
      if (!form.hidden) { form.hidden = true; editBtn.hidden = false; return true; }
      if (!card.hidden) { closeCard(); return true; }
      if (!catPanel.hidden) { catPanel.hidden = true; return true; }
      return false;
    },
    destroy() { card.remove(); catPanel.remove(); },
  };
}
