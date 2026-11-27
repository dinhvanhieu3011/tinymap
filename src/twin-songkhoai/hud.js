// Khung giao diện big screen của twin: tiêu đề, đồng hồ + thời tiết, cấp nhìn, menu module, 2 cột bảng, dải cảnh báo, ô camera.
// Dựng DOM một lần mỗi module; render() mỗi giây chỉ ghi textContent / thuộc tính SVG.
import * as charts from './charts.js';
import { QCVN40 as QCVN } from './sim.js';

const nf0 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const f0 = v => nf0.format(v), f1 = v => nf1.format(v);
// Sông Khoai chưa có dữ liệu camera, cổng, bãi xe, đầu báo: hiện rõ thay vì 0/0 hay số mô phỏng
const NO_DATA = 'Chưa có dữ liệu';
const numOr = v => (typeof v === 'number' ? f0(v) : v);
const noCam = s => !s.security.camerasTotal;
const VN = { timeZone: 'Asia/Ho_Chi_Minh', hour12: false };
const clockFmt = new Intl.DateTimeFormat('vi-VN', { ...VN, hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dateFmt = new Intl.DateTimeFormat('vi-VN', { ...VN, weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
export const hhmmVN = t => new Intl.DateTimeFormat('vi-VN', { ...VN, hour: '2-digit', minute: '2-digit' }).format(t);

export const MODULES = [
  ['overview', 'Tổng quan'], ['lease', 'Cho thuê'], ['energy', 'Năng lượng'], ['env', 'Môi trường'],
  ['ghg', 'KNK'], ['security', 'An ninh'], ['traffic', 'Giao thông'],
];
export const EV_STATE = { new: 'Mới', ack: 'Đã tiếp nhận', done: 'Đã xử lý' };
/** Thanh tua: giá trị −288..0, mỗi nấc 5 phút tính lùi từ mốc 5 phút gần nhất ≤ now; 0 = trực tiếp (null). */
export const STEP = 5 * 60e3, SPAN = 288;
export const sliderToTime = (v, now) => (v >= 0 ? null : Math.floor(now / STEP) * STEP + Math.max(-SPAN, v) * STEP);
// đang tua thì luôn ≤ −1 (không rơi về nấc trực tiếp khi t sát hiện tại)
export const timeToSlider = (t, now) => (t == null ? 0 : Math.max(-SPAN, Math.min(-1, Math.floor((t - Math.floor(now / STEP) * STEP) / STEP))));
export const LEVELS = [['site', 'Toàn khu'], ['zone', 'Phân khu'], ['lot', 'Lô']];

const top = (obj, f, n) => Object.entries(obj).map(([k, v]) => [k, f(v)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, n);

// ---- bảng theo module: [tiêu đề, ...mục]; mục là [kiểu, ...] ----
// big: [getter, đơn vị, định dạng]; row: [nhãn, getter, định dạng, vượt?]; list: [getter -> [[nhãn, giá trị]], số dòng]
const wwtp = ['Nước thải (QCVN 40)',
  ['row', 'COD (mg/L)', s => s.water.wwtp.COD, f0, v => v > QCVN.COD],
  ['row', 'BOD₅ (mg/L)', s => s.water.wwtp.BOD5, f0, v => v > QCVN.BOD5],
  ['row', 'TSS (mg/L)', s => s.water.wwtp.TSS, f0, v => v > QCVN.TSS],
  ['row', 'pH', s => s.water.wwtp.pH, f1, v => v < QCVN.pH[0] || v > QCVN.pH[1]]];
const leaseDonut = ['Cho thuê đất',
  ['donut', s => s.lease.occupancyPct],
  ['row', 'Đã thuê', s => s.lease.signed, f0], ['row', 'Đàm phán', s => s.lease.negotiating, f0], ['row', 'Trống', s => s.lease.vacant, f0]];
const tbaLoad = s => Math.max(0, ...s.power.tba.map(t => t.loadPct));
const solar = ['Điện mặt trời', ['big', s => s.power.solarMW, 'MW đang phát', f1], ['spark', (s, c) => c.hist.solar]];
const camRow = ['row', 'Camera hoạt động', s => (noCam(s) ? NO_DATA : `${f0(s.security.camerasOnline)}/${f0(s.security.camerasTotal)}`), String];

const PANELS = {
  overview: [
    [leaseDonut, ['Năng lượng', ['gauge', tbaLoad], ['big', s => s.power.totalMW, 'MW', f1], ['tba']], solar],
    [wwtp,
      ['KNK hôm nay', ['big', s => s.ghg.todayT, 'tCO₂e', f0], ['row', 'DN thuộc diện kiểm kê', s => s.ghg.mandatory.length, f0], ['row', 'Tránh nhờ mặt trời (t)', s => s.ghg.solarAvoidedT, f1]],
      ['Giao thông cổng', ['row', 'Xe/giờ', s => s.traffic.vehPerH, f0], ['row', 'Container/giờ', s => s.traffic.containersPerH, f0], ['row', 'Chờ ở cổng (phút)', s => (s.hasGates ? s.traffic.gateWaitMin : NO_DATA), numOr, v => typeof v === 'number' && v >= 10], ['row', 'Bãi đỗ trống', (s, c) => (c.sites?.parking?.length ? s.traffic.parkingFreePct : NO_DATA), v => (typeof v === 'number' ? f0(v) + '%' : v)]]],
  ],
  lease: [
    [leaseDonut, ['Lấp đầy theo tháng', ['bars', (s, c) => c.months, 6, true]],
      ['Lô trống lớn nhất', ['list', (s, c) => c.lots.filter(l => l.leasable && (l.status === 'vacant' || l.status === 'reserved')).sort((a, b) => b.areaHa - a.areaHa).map(l => [l.key, f1(l.areaHa) + ' ha']), 3]]],
    [['Đang đàm phán', ['big', s => s.lease.negotiating, 'lô', f0], ['list', (s, c) => c.lots.filter(l => l.status === 'negotiating').map(l => [l.key, f1(l.areaHa) + ' ha']), 2]],
      ['Doanh thu cho thuê', ['big', s => s.lease.revenueMUSD, 'triệu USD', f1], ['row', 'Tỷ lệ lấp đầy', s => s.lease.occupancyPct, v => f1(v) + '%']],
      ['Hợp đồng sắp hết hạn', ['list', (s, c) => c.lots.filter(l => l.leaseEnd && l.company).sort((a, b) => a.leaseEnd.localeCompare(b.leaseEnd)).map(l => [`${l.key} · ${l.company}`, l.leaseEnd.slice(0, 4)]), 3]]],
  ],
  energy: [
    [['Tải toàn khu', ['gauge', tbaLoad], ['big', s => s.power.totalMW, 'MW', f1]], ['Trạm biến áp', ['tba']], solar],
    [['Tiêu thụ 12 giờ qua', ['big', (s, c) => c.hist.power.at(-1) ?? 0, 'MW giờ gần nhất', f1], ['spark', (s, c) => c.hist.power]],
      ['Tự cấp từ mặt trời', ['big', s => 100 * s.power.solarMW / Math.max(0.01, s.power.totalMW), '%', f1]],
      ['Lô dùng điện lớn nhất', ['list', s => top(s.lots, l => l.powerMW, 3).map(([k, v]) => [k, f1(v) + ' MW']), 3]]],
  ],
  env: [
    [['Không khí', ['big', s => s.env.aqi, 'AQI', f0], ['row', 'PM2.5 (µg/m³)', s => s.env.pm25, f1, v => v > 50]],
      ['Tiếng ồn', ['big', s => s.env.noiseDb, 'dBA', f0]],
      ['Cấp nước', ['big', s => s.water.supplyM3h, 'm³/h', f0], ['row', 'Áp lực (bar)', s => s.water.pressureBar, f1]]],
    [wwtp, ['COD 12 giờ qua', ['spark', (s, c) => c.hist.cod]], ['Trạm XLNT', ['big', s => s.water.wwtp.flowM3h, 'm³/h', f0]]],
  ],
  ghg: [
    [['KNK hôm nay', ['big', s => s.ghg.todayT, 'tCO₂e', f0]],
      ['Theo phạm vi', ['bars', s => [s.ghg.scope1, s.ghg.scope2, s.ghg.scope3], 3], ['row', 'Phạm vi 1 / 2 / 3', s => `${f0(s.ghg.scope1)} / ${f0(s.ghg.scope2)} / ${f0(s.ghg.scope3)}`, String]],
      ['Tránh nhờ mặt trời', ['big', s => s.ghg.solarAvoidedT, 'tCO₂e', f1]]],
    [['DN thuộc diện kiểm kê', ['big', s => s.ghg.mandatory.length, 'doanh nghiệp', f0], ['list', s => s.ghg.mandatory.map(k => [k, '']), 2]],
      ['Hạn nộp báo cáo 31/3', ['big', s => s.ghg.daysToDeadline, 'ngày nữa', f0]],
      ['Lô phát thải lớn nhất', ['list', s => top(s.lots, l => l.co2tDay, 3).map(([k, v]) => [k, f0(v) + ' t/ngày']), 3]]],
  ],
  security: [
    [['Camera', ['big', s => (noCam(s) ? NO_DATA : s.security.camerasOnline), 'đang hoạt động', numOr], camRow],
      ['Báo khói / cháy', ['big', s => s.security.smoke.length, 'điểm đang báo', f0], ['list', s => s.security.smoke.map(k => ['Lô ' + k, 'đang báo']), 1]],
      ['Nhân lực trong ca', ['big', s => s.people.onShift, 'người', f0]]],
    [['Cảnh báo 6 giờ qua', ['row', 'Mức đỏ', (s, c) => c.events.filter(e => e.level === 'red').length, f0], ['row', 'Mức cam', (s, c) => c.events.filter(e => e.level === 'amber').length, f0], ['row', 'Chưa xử lý', (s, c) => c.events.filter(e => e.state !== 'done').length, f0]],
      ['Camera mất tín hiệu', ['list', s => s.security.offline.map(id => [id, 'mất tín hiệu']), 3, s => (noCam(s) ? NO_DATA : 'Không có')]],
      ['Đầu báo cháy', ['row', 'Đang giám sát', (s, c) => c.sites?.smoke?.length || NO_DATA, numOr], ['row', 'Đang báo', s => s.security.smoke.length, f0, v => v > 0]]],
  ],
  traffic: [
    [['Lưu lượng', ['big', s => s.traffic.vehPerH, 'xe/giờ', f0], ['row', 'Container/giờ', s => s.traffic.containersPerH, f0]],
      ['Xe/giờ, 12 giờ qua', ['spark', (s, c) => c.hist.veh]],
      ['Chờ ở cổng', ['big', s => (s.hasGates ? s.traffic.gateWaitMin : NO_DATA), 'phút', numOr]]],
    [['Bãi đỗ', ['big', (s, c) => (c.sites?.parking?.length ? s.traffic.parkingFreePct : NO_DATA), '% còn trống', numOr], ['list', (s, c) => (c.sites?.parking || []).map(p => [p.name, f0(p.slots * s.traffic.parkingFreePct / 100) + ' chỗ']), 2, '']],
      ['Cổng ra vào', ['list', (s, c) => (c.sites?.gates || []).map(g => [g.name, '']), 4, NO_DATA]],
      ['Nhân lực trong ca', ['big', s => s.people.onShift, 'người', f0]]],
  ],
};

const h = (tag, cls, text, parent) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
};
const setText = (e, v) => { if (e.textContent !== v) e.textContent = v; };

export class Hud {
  constructor(host, { onModule, onLevel, onEvent, onEventDone, onTour, onSeek, onLive, onPlay, onExit, onCatalog, title = 'KCN PHÚ HÀ · DIGITAL TWIN', zones = [] } = {}) {
    this.host = host;
    this.cb = { onModule, onLevel, onEvent, onEventDone, onTour, onSeek, onLive, onPlay, onExit, onCatalog };
    host.replaceChildren();
    host.classList.add('twin');
    host.hidden = false;
    // ---- thanh tiêu đề ----
    const hdr = h('header', 'twin-hdr', null, host);
    const left = h('div', 'twin-hdr__l', null, hdr);
    this.screenEl = h('span', 'twin-screen', '◧ Tổng quan KCN', left);
    h('div', 'twin-title', title, hdr);
    const right = h('div', 'twin-hdr__r', null, hdr);
    this.replayTag = h('span', 'twin-replay-tag', '', right);
    this.replayTag.hidden = true;
    h('span', 'twin-sim-tag', 'GIẢ LẬP', right).title = 'Mọi số liệu vận hành là mô phỏng, không phải số đo thật';
    this.wxEl = h('span', 'twin-wx', '', right);
    const clk = h('span', 'twin-clock', null, right);
    this.clockEl = h('b', null, '--:--:--', clk);
    this.dateEl = h('small', null, '', clk);
    // ---- cấp nhìn ----
    const nav = h('nav', 'twin-levels', null, host);
    nav.setAttribute('aria-label', 'Cấp nhìn');
    this.levelBtns = LEVELS.map(([id, name]) => {
      const b = h('button', 'twin-tab', name, nav);
      b.type = 'button'; b.dataset.level = id;
      b.addEventListener('click', () => { this.setLevel(id); onLevel?.(id, this.zone); });
      return b;
    });
    // phân khu: nhóm lô theo tiền tố ký hiệu (CN, CX, MN...)
    this.zone = zones.includes('CN') ? 'CN' : zones[0];
    if (zones.length) {
      const sel = h('select', 'twin-zone', null, nav);
      sel.setAttribute('aria-label', 'Phân khu');
      for (const z of zones) { const o = h('option', null, z, sel); o.value = z; }
      sel.value = this.zone;
      sel.addEventListener('change', () => { this.zone = sel.value; this.setLevel('zone'); onLevel?.('zone', this.zone); });
    }
    // ---- nút công cụ (trái thanh tiêu đề) ----
    const tools = h('div', 'twin-tools', null, left);
    const tog = h('button', 'twin-btn', 'Ẩn bảng', tools);
    tog.type = 'button'; tog.id = 'twinPanelsBtn';
    tog.addEventListener('click', () => {
      const off = host.classList.toggle('twin--bare');
      tog.textContent = off ? 'Hiện bảng' : 'Ẩn bảng';
    });
    if (onCatalog) { const b = h('button', 'twin-btn', 'Cấu hình mẫu', tools); b.type = 'button'; b.id = 'twinCatalogBtn'; b.addEventListener('click', () => onCatalog()); }
    if (onTour) { const b = (this.tourBtn = h('button', 'twin-btn', '▶ Tự chạy', tools)); b.type = 'button'; b.id = 'twinTourBtn'; b.addEventListener('click', () => onTour()); }
    this.panelsBtn = tog;
    this.hintEl = h('span', 'twin-hint', '', tools);
    this.hintEl.setAttribute('role', 'status');
    const ex = h('button', 'twin-btn twin-btn--exit', 'Thoát twin', tools);
    ex.type = 'button'; ex.id = 'twinExit';
    ex.addEventListener('click', () => onExit?.());
    // ---- hai cột ----
    this.cols = [h('aside', 'twin-col twin-col--l', null, host), h('aside', 'twin-col twin-col--r', null, host)];
    // ---- ô camera: ảnh tĩnh + hiệu ứng CSS; bấm/Enter ⇒ phóng to, Esc (index.js) thu lại ----
    this.camVeil = h('div', 'twin-cam-veil', null, host);
    this.camVeil.hidden = true;
    this.camVeil.addEventListener('click', () => this.setCamBig(false));
    this.camEl = h('div', 'twin-cam', null, host);
    this.camEl.tabIndex = 0;
    this.camEl.setAttribute('role', 'button');
    this.camImg = h('img', 'twin-cam__img', null, this.camEl);
    this.camImg.alt = '';
    h('div', 'twin-cam__off', 'MẤT TÍN HIỆU', this.camEl);
    h('div', 'twin-cam__live', '● LIVE', this.camEl);
    this.camClock = h('div', 'twin-cam__clock', '', this.camEl);
    this.camName = h('div', 'twin-cam__name', '', this.camEl);
    this.camEl.addEventListener('click', () => this.setCamBig(!this.camBig));
    this.camEl.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.setCamBig(!this.camBig); } });
    // ---- thẻ sự kiện đang xem ----
    this.cardEl = h('section', 'twin-evcard', null, host);
    this.cardEl.hidden = true;
    const ch = h('div', 'twin-evcard__h', null, this.cardEl);
    this.cardDot = h('i', 'twin-dot', null, ch);
    this.cardTime = h('time', null, '', ch);
    this.cardState = h('b', 'twin-evcard__state', '', ch);
    const cx = h('button', 'twin-evcard__x', '×', ch);
    cx.type = 'button'; cx.setAttribute('aria-label', 'Đóng thẻ sự kiện');
    cx.addEventListener('click', () => { this.card = null; this.cardEl.hidden = true; });
    this.cardText = h('p', null, '', this.cardEl);
    this.cardDone = h('button', 'twin-btn', 'Đã xử lý', this.cardEl);
    this.cardDone.type = 'button';
    this.cardDone.addEventListener('click', () => {
      if (!this.card) return;
      this.card.state = 'done';
      if (this.last) this.render(...this.last); else this._card();
      onEventDone?.(this.card);
    });
    // ---- menu module ----
    const menu = h('nav', 'twin-modules', null, host);
    menu.setAttribute('aria-label', 'Module');
    this.modBtns = MODULES.map(([id, name]) => {
      const b = h('button', 'twin-tab', name, menu);
      b.type = 'button'; b.dataset.module = id;
      b.addEventListener('click', () => onModule ? onModule(id) : this.setModule(id));
      return b;
    });
    // ---- dải đáy: cảnh báo + thanh tua lại 24 giờ ----
    const strip = h('footer', 'twin-strip', null, host);
    this.alarmEl = h('div', 'twin-alarms', null, strip);
    this.slots = Array.from({ length: 5 }, () => {
      const b = h('button', 'twin-alarm', null, this.alarmEl);
      b.type = 'button';
      const dot = h('i', 'twin-dot', null, b), t = h('time', null, '', b), x = h('span', null, '', b);
      b.addEventListener('click', () => b._ev && onEvent?.(b._ev));
      return { b, dot, t, x };
    });
    this.replayEl = h('div', 'twin-replay', null, strip);
    this.playBtn = h('button', 'twin-btn', '▶', this.replayEl);
    this.playBtn.type = 'button'; this.playBtn.setAttribute('aria-label', 'Phát tua nhanh');
    this.playBtn.addEventListener('click', () => onPlay?.());
    this.seekEl = h('input', 'twin-seek', null, this.replayEl);
    Object.assign(this.seekEl, { type: 'range', min: -SPAN, max: 0, step: 1, value: 0 });
    this.seekEl.setAttribute('aria-label', 'Tua lại 24 giờ qua');
    this.seekEl.addEventListener('input', () => onSeek?.(sliderToTime(+this.seekEl.value, Date.now())));
    this.liveBtn = h('button', 'twin-btn twin-live', 'Trực tiếp', this.replayEl);
    this.liveBtn.type = 'button';
    this.liveBtn.addEventListener('click', () => onLive?.());
    this.setLevel('site');
    this.setModule('overview');
  }

  setLevel(id) { this.level = id; for (const b of this.levelBtns) b.classList.toggle('on', b.dataset.level === id); }

  /** Dựng lại hai cột cho module (chỉ khi đổi module). */
  setModule(id) {
    if (!PANELS[id]) return;
    this.module = id;
    for (const b of this.modBtns) b.classList.toggle('on', b.dataset.module === id);
    this.screenEl.textContent = '◧ ' + (id === 'overview' ? 'Tổng quan KCN' : MODULES.find(m => m[0] === id)[1]);
    this.updaters = [];
    this._tbaN = 0;
    PANELS[id].forEach((col, i) => {
      this.cols[i].replaceChildren();
      for (const [title, ...items] of col) {
        const p = h('section', 'twin-panel', null, this.cols[i]);
        h('h3', null, title, p);
        const body = h('div', 'twin-panel__b', null, p);
        for (const it of items) this._item(body, it);
      }
    });
    if (this.last) this.render(...this.last);
  }

  _item(body, [kind, ...a]) {
    const up = this.updaters;
    if (kind === 'big') {
      const [get, unit, fmt] = a, w = h('div', 'twin-bigrow', null, body), v = h('b', 'twin-big', '—', w);
      const u = h('small', null, unit, w);
      up.push((s, c) => {
        const x = fmt(get(s, c)), none = x === NO_DATA; // chưa có dữ liệu: chữ nhỏ, không kèm đơn vị
        setText(v, x); v.classList.toggle('twin-big--none', none); u.hidden = none;
      });
    } else if (kind === 'row') {
      const [label, get, fmt, bad] = a, r = h('div', 'twin-row', null, body);
      h('span', null, label, r);
      const v = h('b', 'twin-val', '—', r);
      up.push((s, c) => { const x = get(s, c); setText(v, fmt(x)); v.classList.toggle('twin-bad', !!bad?.(x)); });
    } else if (kind === 'list') {
      const [get, n, emptyText = 'Không có'] = a, rows = Array.from({ length: n }, () => {
        const r = h('div', 'twin-row twin-row--list', null, body);
        return [r, h('span', null, '', r), h('b', 'twin-val', '', r)];
      });
      const empty = h('div', 'twin-empty', typeof emptyText === 'string' ? emptyText : 'Không có', body);
      up.push((s, c) => {
        const xs = get(s, c);
        rows.forEach(([r, l, v], i) => { r.hidden = !xs[i]; if (xs[i]) { setText(l, xs[i][0]); setText(v, xs[i][1]); } });
        empty.hidden = xs.length > 0;
        if (typeof emptyText === 'function') setText(empty, emptyText(s, c));
      });
    } else if (kind === 'tba') {
      const box = h('div', 'twin-tba', null, body), rows = [];
      up.push(s => {
        s.power.tba.forEach((t, i) => {
          if (!rows[i]) {
            const r = h('div', 'twin-tba__r', null, box);
            h('span', null, t.id, r);
            rows[i] = { bar: h('i', null, null, h('div', 'twin-meter', null, r)), v: h('b', 'twin-val', '', r) };
          }
          setText(rows[i].v, f0(t.loadPct) + '%');
          rows[i].bar.style.width = Math.min(100, t.loadPct).toFixed(1) + '%';
          rows[i].bar.classList.toggle('twin-bad', t.loadPct >= 85);
        });
      });
    } else {
      const [get, n, hi] = a, chart = kind === 'donut' ? charts.donut(0, '') : kind === 'gauge' ? charts.gauge(0)
        : kind === 'spark' ? charts.spark([]) : charts.bars(Array(n).fill(0), { highlightLast: hi });
      body.appendChild(chart);
      up.push((s, c) => { const x = get(s, c); kind === 'donut' ? chart.set(x, f0(x) + '%') : chart.set(x); });
    }
  }

  /** ctx: { lots, hist{solar,power,cod,veh}, months, sites, events } do index.js tính. */
  render(snap, events = [], ctx = {}) {
    this.last = [snap, events, ctx];
    const c = { ...ctx, events };
    for (const u of this.updaters) u(snap, c);
    setText(this.clockEl, clockFmt.format(snap.t));
    setText(this.dateEl, dateFmt.format(snap.t));
    const recent = events.slice(-5).reverse();
    this.slots.forEach(({ b, dot, t, x }, i) => {
      const e = recent[i];
      b.hidden = !e; b._ev = e;
      if (!e) return;
      dot.className = 'twin-dot twin-dot--' + e.level;
      b.classList.toggle('twin-alarm--done', e.state === 'done');
      setText(t, hhmmVN(e.t)); setText(x, e.text);
    });
    setText(this.camClock, clockFmt.format(snap.t));
    this.camEl.classList.toggle('twin-cam--off', !!this.cam && snap.security.offline.includes(this.cam.id));
    this._card();
  }

  /** cam: { id, name, src }. Đổi camera ⇒ chạy lại hiệu ứng chuyển ảnh. */
  setCamera(cam) {
    if (!cam || cam.id === this.cam?.id) return;
    this.cam = cam;
    setText(this.camName, cam.name);
    this.camEl.setAttribute('aria-label', 'Camera ' + cam.name + ', bấm để phóng to');
    if (cam.src) this.camImg.src = cam.src;
    this.camImg.classList.remove('twin-cam__img--in');
    void this.camImg.offsetWidth; // khởi động lại animation
    this.camImg.classList.add('twin-cam__img--in');
    if (this.last) this.render(...this.last);
  }
  /** Sông Khoai chưa có camera: ô camera phát video drone của tour VR360 (quay 10/2025, không phải trực tiếp).
   *  Video chỉ tải khi gọi (preload=none), tắt tiếng, lặp; bấm ô để phóng to như camera. */
  setDroneVideo(v) {
    if (!v?.url) return;
    this.camEl.classList.add('twin-cam--video');
    this.camImg.hidden = true;
    if (!this.camVideo) {
      this.camVideo = document.createElement('video');
      this.camVideo.className = 'twin-cam__img';
      Object.assign(this.camVideo, { muted: true, loop: true, playsInline: true, preload: 'none' });
      this.camEl.prepend(this.camVideo);
    }
    if (v.thumb) this.camVideo.poster = v.thumb;
    this.camVideo.src = v.url;
    this.camVideo.play().catch(() => {}); // trình duyệt chặn tự phát / mất mạng: vẫn còn ảnh poster
    setText(this.camName, v.label);
    this.camEl.setAttribute('aria-label', v.label + ', bấm để phóng to');
  }
  /** Phóng to: lớp phủ trong suốt dưới ô (nền tối là box-shadow) bắt cú bấm ra ngoài ⇒ thu lại. */
  setCamBig(on) { this.camBig = !!on; this.camEl.classList.toggle('twin-cam--big', this.camBig); this.camVeil.hidden = !this.camBig; }

  /** Thẻ sự kiện đang xem (sau khi bấm một mục trong dải cảnh báo). */
  showEvent(e) { this.card = e; this._card(); }
  _card() {
    const e = this.card;
    this.cardEl.hidden = !e;
    if (!e) return;
    this.cardDot.className = 'twin-dot twin-dot--' + e.level;
    setText(this.cardTime, hhmmVN(e.t));
    setText(this.cardText, e.text);
    setText(this.cardState, EV_STATE[e.state]);
    this.cardEl.classList.toggle('twin-evcard--done', e.state === 'done');
    this.cardDone.hidden = e.state === 'done';
  }

  /** t: giờ đang tua (null = trực tiếp). Viền hổ phách + nhãn "XEM LẠI hh:mm" khi tua. */
  setReplay(t, now, playing) {
    const sig = `${t}|${timeToSlider(t, now)}|${playing}`;
    if (sig === this._rsig) return; // chỉ chạm DOM khi đổi (gọi mỗi giây)
    this._rsig = sig;
    const on = t != null;
    this.host.classList.toggle('twin--replay', on);
    this.replayTag.hidden = !on;
    if (on) setText(this.replayTag, 'XEM LẠI ' + hhmmVN(t));
    const v = String(timeToSlider(t, now));
    if (this.seekEl.value !== v) this.seekEl.value = v;
    this.seekEl.setAttribute('aria-valuetext', on ? 'Xem lại ' + hhmmVN(t) : 'Trực tiếp');
    this.liveBtn.disabled = !on;
    setText(this.playBtn, playing ? '❚❚' : '▶');
    this.playBtn.setAttribute('aria-label', playing ? 'Dừng tua' : 'Phát tua nhanh');
  }

  setWeather(text) { setText(this.wxEl, text); }
  /** Nhắc ngắn cạnh nút công cụ, tự tắt sau 3 s. */
  hint(text) { setText(this.hintEl, text); clearTimeout(this._hintT); this._hintT = setTimeout(() => setText(this.hintEl, ''), 3000); }
  setTour(on) { if (this.tourBtn) { setText(this.tourBtn, on ? '■ Dừng' : '▶ Tự chạy'); this.tourBtn.setAttribute('aria-pressed', String(!!on)); } }

  destroy() { clearTimeout(this._hintT); this.host.replaceChildren(); this.host.classList.remove('twin', 'twin--bare'); this.host.hidden = true; }
}
