// Màn hình sa bàn KCN Sông Khoai: chú giải (Đã xây / Demo), bấm lô xem thẻ thông tin.
// Chữ từ dữ liệu luôn ghi bằng textContent.
import { countStates } from './sabandata.js';

const KIND_VN = {
  factory: 'Nhà máy', cayxanh: 'Cây xanh', dichvu: 'Dịch vụ', xlnt: 'Trạm xử lý nước thải', capnuoc: 'Trạm cấp nước',
  tba110: 'Trạm biến áp 110 kV', trambom: 'Trạm bơm', vanphong: 'Văn phòng', matnuoc: 'Mặt nước (hồ)',
};
const nf = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });

function el(tag, cls, text, parent) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}

/**
 * host: phần tử chứa (pane 3D). world: World (onLotPick, setLots). lots: từ sabanLots. toXY không cần.
 * vr360: [{ label, url, c:[lon,lat] }], proj: { toXY }. Trả { destroy() }.
 */
export function mountSaban({ host, world, lots, vr360 = [], proj, glb = new Map() }) {
  const byKey = new Map();
  for (const l of lots) {
    const e = byKey.get(l.key);
    if (e) { e.rings.push([l.ring]); e.areaM2 += l.areaM2; } else byKey.set(l.key, { ...l, rings: [[l.ring]] });
  }
  world.setLots(Object.fromEntries([...byKey].map(([k, v]) => [k, v.rings])));

  const root = el('div', 'saban', null, host);
  const legend = el('div', 'saban-legend', null, root);
  el('b', null, 'Sa bàn KCN Sông Khoai', legend);
  const c = countStates(lots);
  const row = (cls, label, n) => { const r = el('div', 'saban-legend__row', null, legend); el('i', cls, null, r); el('span', null, label, r); el('b', null, String(n), r); };
  row('saban-sw saban-sw--built', 'Đã xây: màu thật, viền xanh', c.built);
  row('saban-sw saban-sw--demo', 'Demo theo quy hoạch: trắng', c.demo);
  el('small', null, 'Bấm vào lô để xem thông tin', legend);

  const card = el('div', 'saban-card', null, root);
  card.hidden = true;
  const close = () => { card.hidden = true; };
  const vrXY = vr360.map(v => ({ ...v, xy: proj.toXY(v.c[0], v.c[1]) }));

  function show(key) {
    const l = byKey.get(key);
    if (!l) return false;
    card.replaceChildren();
    const h = el('div', 'saban-card__h', null, card);
    el('b', null, key, h);
    el('span', l.state === 'built' ? 'saban-tag saban-tag--built' : 'saban-tag saban-tag--demo', l.state === 'built' ? 'Đã xây' : 'Demo', h);
    const x = el('button', 'saban-card__x', '×', h); x.type = 'button'; x.setAttribute('aria-label', 'Đóng'); x.addEventListener('click', close);
    const kv = (k, v) => { if (v == null || v === '') return; const r = el('div', 'saban-card__row', null, card); el('span', null, k, r); el('b', null, v, r); };
    kv('Loại đất', l.params.landuse);
    kv('Diện tích', `${nf.format(l.areaM2 / 1e4)} ha`);
    if (l.params.coverage) kv('Mật độ xây dựng (QH)', `${Math.round(l.params.coverage * 100)}%`);
    kv('Công trình', KIND_VN[l.kind] || l.kind);
    kv('Trạng thái', l.state === 'built' ? 'Đã xây, dựng theo hiện trạng' : 'Chưa xây, dựng theo quy hoạch (demo)');
    const g = glb.get(key);
    if (g) kv('Mô hình 3D', `${g.file}.glb${g.scale < 0.995 ? `, thu nhỏ ${Math.round(g.scale * 100)}%` : ''}${g.fits ? '' : ', một phần ngoài ranh lô'}`);
    if (l.evidence.length) kv('Nguồn', l.evidence.join(', '));
    if (l.note) el('p', 'saban-card__note', l.note, card);
    // ảnh 360 gần nhất (trong 800 m)
    const [cx, cy] = l.ring.reduce((s, p) => [s[0] + p[0] / l.ring.length, s[1] + p[1] / l.ring.length], [0, 0]);
    const near = vrXY.map(v => ({ v, d: Math.hypot(v.xy[0] - cx, v.xy[1] - cy) })).sort((a, b) => a.d - b.d)[0];
    if (near && near.d < 800) {
      const a = el('a', 'saban-card__vr', `Xem ảnh 360° gần nhất: ${near.v.label} (${Math.round(near.d)} m)`, card);
      a.href = near.v.url; a.target = '_blank'; a.rel = 'noopener';
    }
    card.hidden = false;
    return true;
  }

  const prevPick = world.onLotPick;
  world.onLotPick = key => show(key);
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  return {
    show,
    destroy() { world.onLotPick = prevPick; document.removeEventListener('keydown', onKey); root.remove(); world.setLots({}); },
  };
}
