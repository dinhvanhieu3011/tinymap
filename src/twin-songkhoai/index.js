// Chế độ twin KCN Sông Khoai (bản sao của src/twin/ cho Phú Hà): sim + dòng cảnh báo + HUD big screen, cập nhật mỗi giây.
import { makeSim } from './sim.js';
import { eventCache, diffEvents, applyStates, mergeLive, setState } from './events.js';
import { Hud } from './hud.js';
import { runTour } from './tour.js';
import { makeEditor } from './editor.js';
import { fromGeoJSON } from '../landuse.js';
import { weatherText } from '../sources/weather.js';
import { bboxOf } from '../geo.js';

const HOUR = 3600e3, MIN = 60e3, WX_KEY = 'tinymap.twin.wx', MAX_EVENTS = 300;
const VN = { timeZone: 'Asia/Ho_Chi_Minh', hour12: false };
const hhmm = t => new Intl.DateTimeFormat('vi-VN', { ...VN, hour: '2-digit', minute: '2-digit' }).format(t);
/** Khoá giờ của state.weather.map ('YYYY-MM-DDTHH', giờ địa phương VN). */
const wxKey = t => new Date(t + 7 * HOUR).toISOString().slice(0, 13);

let active = null, lastSaved = null;

/** Thời tiết cho HUD: có số liệu thì lưu lại (chỉ khi trực tiếp, chỉ khi chữ đổi); không có thì dùng bản lưu kèm giờ cập nhật (spec 7b). */
export function weatherLine(weather, t, storage = globalThis.localStorage, live = true) {
  const w = weather?.map?.get(wxKey(t));
  if (w) {
    const text = `${weatherText(w.code)} · ${Math.round(w.temp)}°C · gió ${Math.round(w.wind)} km/h`;
    if (live && text !== lastSaved) {
      try { storage?.setItem(WX_KEY, JSON.stringify({ text, at: t })); lastSaved = text; } catch { /* bỏ qua */ }
    }
    return text;
  }
  try {
    const c = JSON.parse(storage?.getItem(WX_KEY) || 'null');
    if (c?.text) return `${c.text} (lần cập nhật ${hhmm(c.at)})`;
  } catch { /* bỏ qua */ }
  return 'Chưa có thời tiết';
}

/**
 * opts: { world, store, rec, proj, infra, sites, lat, lon, onRebuild, onReplace?(rec), getWeather?, onLayout?(on), camImg?{ cam1: dataURL… } }
 * onLayout(true/false): main.js ẩn/hiện bảng cũ + bản đồ 2D.
 * onClock(t | null): main.js đặt đồng hồ ngày/đêm 3D theo t (ms UTC) khi tua lại; null = về giờ thật.
 */
export const LEASE_COLORS = { vacant: '#64748b', reserved: '#a78bfa', negotiating: '#f59e0b', signed: '#38bdf8', building: '#facc15', operating: '#22c55e' };
const SCALE = [[0x22, 0xc5, 0x5e], [0xfa, 0xcc, 0x15], [0xef, 0x44, 0x44]]; // xanh → vàng → đỏ
const hex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
/** k ∈ [0,1] lượng tử 8 bậc (đổi màu thưa để không tô lại công trình mỗi giây). */
export function scaleColor(k) {
  const q = Math.round(Math.max(0, Math.min(1, k)) * 8) / 8, i = q < 0.5 ? 0 : 1, t = q < 0.5 ? q * 2 : q * 2 - 1;
  return hex(SCALE[i].map((a, j) => a + (SCALE[i + 1][j] - a) * t));
}
/** Màu lô theo module: { map, outline } ; map null = không tô. */
export function lotTint(module, snap) {
  const lots = Object.entries(snap.lots);
  if (module === 'lease') return { map: Object.fromEntries(lots.filter(([, l]) => LEASE_COLORS[l.status]).map(([k, l]) => [k, LEASE_COLORS[l.status]])), outline: [] };
  const f = module === 'energy' ? l => l.powerMW : module === 'ghg' ? l => l.co2tDay : null;
  if (!f) return { map: null, outline: [] };
  const max = Math.max(1e-9, ...lots.map(([, l]) => f(l)));
  return { map: Object.fromEntries(lots.filter(([, l]) => f(l) > 0).map(([k, l]) => [k, scaleColor(f(l) / max)])), outline: module === 'ghg' ? snap.ghg.mandatory : [] };
}
/** Camera gần (x, y) nhất theo khoảng cách phẳng; cams: [{ c:[lon,lat] }], toXY: proj.toXY. */
export function nearestCamera(cams, [x, y], toXY) {
  let best = null, bd = Infinity;
  for (const c of cams || []) { const [cx, cy] = toXY(...c.c), d = Math.hypot(cx - x, cy - y); if (d < bd) { bd = d; best = c; } }
  return best;
}
/** Nhóm phân khu theo tiền tố kyhieu (CN-01 ⇒ CN). */
export const zoneOf = key => String(key).match(/^[A-ZĐ]+/i)?.[0].toUpperCase() ?? '';
/** Vòng lô (mét) theo mã lô + nhóm phân khu. Mã lô từ file ⇒ đối tượng không prototype ('constructor', '__proto__' là mã thường). */
export function lotGeometry(features, keyField = 'kyhieu', toXY) {
  const lotRings = Object.create(null), zones = Object.create(null);
  for (const f of features) {
    const k = String(f.properties?.[keyField || 'kyhieu'] ?? '').trim();
    if (k && k !== 'null') (lotRings[k] ||= []).push(f.rings.map(r => r.map(([lo, la]) => toXY(lo, la))));
  }
  for (const k of Object.keys(lotRings)) (zones[zoneOf(k)] ||= []).push(k);
  return { lotRings, zones };
}

export function enterTwin(opts) {
  exitTwin();
  const { world, store, rec, proj, infra, sites, lat, lon, onRebuild, onReplace, getWeather = () => null, onLayout, onClock, camImg = {} } = opts;
  const features = fromGeoJSON(rec.name || rec.id, rec.features).features;
  const sim = makeSim({ features, keyField: rec.keyField, overrides: rec.overrides, infra, sites, seed: rec.id, lat, lon, field: rec.field });
  const host = document.getElementById('twinHud');
  let timeAt = null, prev = null, lastSnap = null, histHour = -1, hist = null, months = null, playing = false, clockMin = -1;
  const window6h = eventCache(sim), states = new Map(); // states: id → 'ack' | 'done' do người dùng đặt, sống qua tua lại
  /** Cảnh báo 6 giờ trước t (lưới phút), kèm trạng thái đã đặt. */
  const eventsAt = t => { const m = Math.floor(t / MIN) * MIN; return applyStates(window6h(m - 6 * HOUR, m), states); };
  let live = [], events = live, leftAt = -Infinity; // leftAt: nhịp trực tiếp cuối trước khi tua
  /** Về trực tiếp: giữ nguyên danh sách cũ, chỉ bù chuyển trạng thái xảy ra sau leftAt; tick đầu diff từ phút hiện tại. */
  function goLive() {
    const now = Date.now(), m = Math.floor(now / MIN) * MIN;
    live = mergeLive(applyStates(live, states), eventsAt(now), leftAt).slice(-MAX_EVENTS); // trạng thái đặt lúc tua áp lại cho bản trực tiếp
    events = live; prev = sim.snapshot(m);
  }
  goLive(); // dải cảnh báo có sẵn nội dung khi mở

  // ---- hình học lô (mét) cho tô màu / chọn lô / bay máy quay ----
  const { lotRings, zones } = lotGeometry(features, rec.keyField, proj.toXY);
  const bboxOfLots = keys => bboxOf(keys.flatMap(k => lotRings[k].map(p => p[0]).flat()));
  const lotCenter = k => { const [x0, y0, x1, y1] = bboxOfLots([k]); return [(x0 + x1) / 2, (y0 + y1) / 2]; };
  world.setLots(lotRings);
  // bay máy quay cần phối cảnh: Isometric (trực giao) khoá góc nghiêng ⇒ tạm về phong cách mặc định, thoát thì trả lại
  const style0 = world.camera === world.ortho ? world.style : null;
  if (style0) world.setStyle('default');
  // giảm chuyển động: bay gần như tức thì
  const flyMs = () => (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 150 : undefined);
  const flyBox = ([x0, y0, x1, y1]) => world.flyTo({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, dist: Math.max(220, 1.3 * Math.hypot(x1 - x0, y1 - y0)), pitch: 50, ms: flyMs() });

  // ---- ghim: hạ tầng + cổng + camera cố định, sự kiện đang mở thêm theo tick ----
  const PXY = (id, [x, y], color, label, pulse) => ({ id, x, y, color, label, pulse });
  const P = (id, [lon, lat], color, label, pulse) => PXY(id, proj.toXY(lon, lat), color, label, pulse);
  const SITE = { tba: ['#facc15', 'TBA'], xlnt: ['#22d3ee', 'XLNT'], trambom: ['#38bdf8', 'Trạm bơm'] };
  const fixedPins = [], siteAt = {};
  for (const t of Object.keys(SITE)) (infra?.points || []).filter(p => p.t === t).forEach((p, i) => {
    const id = t === 'tba' ? 'TBA-' + String(i + 1).padStart(2, '0') : t + (i + 1); // khớp id trạm của sim
    fixedPins.push(P(id, p.c, SITE[t][0], t === 'tba' ? id : SITE[t][1]));
    if (t === 'xlnt' && !i) siteAt.xlnt = p.c;
    siteAt[id] = p.c;
  });
  for (const g of sites?.gates || []) { fixedPins.push(P(g.id, g.c, '#5eead4', g.name)); siteAt.gate ||= g.c; }
  for (const c of sites?.cameras || []) { fixedPins.push(P(c.id, c.c, '#94a3b8', '')); siteAt[c.id] = c.c; }
  // ảnh 360 của tour VR (10/2025): bấm ghim mở đúng ảnh đó trong tour
  for (const v of sites?.vr360 || []) fixedPins.push({ ...P('vr:' + v.id, v.c, '#e879f9', '360° ' + v.label), href: v.url });
  let pinSig = null;
  function refreshPins() {
    // sự kiện đang mở: đỏ nháy, cam đứng yên; cùng chỗ thì đỏ thắng
    const open = events.filter(e => e.state !== 'done' && (e.level === 'red' || e.level === 'amber')).sort((a, b) => (a.level === 'red' ? 0 : 1) - (b.level === 'red' ? 0 : 1));
    const sig = open.map(e => e.id).join() + '|' + twin.selected;
    if (sig === pinSig) return;
    pinSig = sig;
    const evPins = [], seen = new Set();
    for (const e of open) {
      const k = e.at.lot ?? e.at.site, xy = e.at.lot ? lotRings[k] && lotCenter(k) : siteAt[k] && proj.toXY(...siteAt[k]);
      if (xy && !seen.has(k)) { seen.add(k); evPins.push(PXY('ev:' + e.id, xy, e.level === 'red' ? '#ef4444' : '#f59e0b', e.text, e.level === 'red')); }
    }
    const sel = lotRings[twin.selected] ? [PXY('sel', lotCenter(twin.selected), '#fde047', 'Lô ' + twin.selected, true)] : [];
    world.setPins([...fixedPins, ...evPins, ...sel]);
  }
  let tintSig = null;
  function refreshTint(snap) {
    const { map, outline } = lotTint(twin.module, snap), sig = JSON.stringify([map, outline]);
    if (sig !== tintSig) { tintSig = sig; world.setLotTint(map, outline); }
  }
  function flyLevel(level, zone = hud.zone) {
    if (level === 'site') { world.resetView(); return Promise.resolve(); }
    if (level === 'zone') return zones[zone] ? flyBox(bboxOfLots(zones[zone])) : Promise.resolve();
    const k = twin.selected && lotRings[twin.selected] ? twin.selected : sim.lots.find(l => l.leasable)?.key;
    return k ? flyBox(bboxOfLots([k])) : Promise.resolve();
  }

  const twin = {
    sim, rec, store, proj, world, onRebuild, onReplace, selected: null, module: 'overview',
    get events() { return events; },
    get snap() { return lastSnap; },
    setModule(name) { twin.module = name; hud.setModule(name); if (lastSnap) refreshTint(lastSnap); },
    /** t: ms UTC để tua lại; null = về trực tiếp. */
    setTime(t) {
      if (t == null || t >= Date.now()) { if (timeAt == null) return; timeAt = null; playing = false; goLive(); onClock?.(null); }
      else { if (timeAt == null) leftAt = prev?.t ?? Date.now(); timeAt = t; events = eventsAt(t); onClock?.(t); }
      histHour = -1; tick();
    },
    /** Phát tua (1 giờ / 2 giây); đang trực tiếp thì phát từ 24 giờ trước. */
    setPlaying(on) {
      if (on && timeAt == null) twin.setTime(Date.now() - 24 * HOUR);
      playing = !!on; hud.setReplay(timeAt, Date.now(), playing);
    },
    /** Chọn lô: ghim + thẻ lô; b = công trình đã bấm (form rút gọn đổi mẫu riêng nó). */
    selectLot(key, b = null) { twin.selected = key; refreshPins(); editor.showLot(key, b); },
    openCatalog() { editor.openCatalog(); },
    closeLot() { twin.selected = null; refreshPins(); editor.closeLot(); },
    /** Bay tới hạ tầng/cổng/camera theo id (TBA-01, gate...). */
    flySite(id) { const c = siteAt[id]; if (!c) return Promise.resolve(); const [x, y] = proj.toXY(...c); return world.flyTo({ x, y, dist: 260, pitch: 55, ms: flyMs() }); },
    setLevel: l => hud.setLevel(l),
    hideEvent: () => hud.showEvent(null),
    formOpen: () => editor.formOpen,
    flyLevel, lotCenter,
    /** Tự chạy: bật/tắt; tourMs (chỉ kiểm thử) rút ngắn mỗi điểm dừng. */
    toggleTour() { if (tour) stopTour(); else startTour(); },
    get touring() { return !!tour; },
    destroy() { exitTwin(); },
  };
  const hud = new Hud(host, {
    title: sites?.title,
    zones: Object.keys(zones).sort(),
    onModule: name => twin.setModule(name),
    onLevel: (level, zone) => flyLevel(level, zone),
    onEvent: e => focusEvent(e),
    onEventDone: e => { setState(states, e, 'done'); pinSig = null; refreshPins(); },
    onTour: () => twin.toggleTour(),
    onSeek: t => twin.setTime(t),
    onLive: () => twin.setTime(null),
    onPlay: () => twin.setPlaying(!playing),
    onExit: exitTwin,
    onCatalog: () => twin.openCatalog(),
  });
  twin.hud = hud;
  const editor = makeEditor(twin, host);
  twin.editor = editor;
  const showCam = c => c && hud.setCamera({ id: c.id, name: c.name, src: camImg[c.img] });
  showCam(sites?.cameras?.[0]);
  // Sông Khoai: chưa có camera ⇒ ô camera phát video drone của tour VR360; không có video thì ẩn ô
  if (!sites?.cameras?.length && sites?.videos?.length) hud.setDroneVideo({ ...sites.videos[0], label: 'Video drone VR360 · 10/2025 (không trực tiếp)' });
  else hud.camEl.hidden = !sites?.cameras?.length;
  /** Bấm sự kiện: bay tới lô/điểm, mở camera gần nhất, new ⇒ ack (chỉ trong phiên; ack:false cho tour). */
  function focusEvent(e, { ack = true } = {}) {
    const k = e.at.lot ?? e.at.site, xy = e.at.lot ? lotRings[k] && lotCenter(k) : siteAt[k] && proj.toXY(...siteAt[k]);
    if (ack && e.state === 'new') { e.state = 'ack'; setState(states, e, 'ack'); }
    hud.showEvent(e);
    if (!xy) return Promise.resolve();
    showCam(nearestCamera(sites?.cameras, xy, proj.toXY));
    return e.at.lot ? flyBox(bboxOfLots([k])) : world.flyTo({ x: xy[0], y: xy[1], dist: 260, pitch: 55, ms: flyMs() });
  }
  twin.focusEvent = focusEvent;
  twin.module = hud.module;

  /** Chuỗi theo giờ 12 giờ qua (tính lại khi sang giờ mới). */
  function history(t) {
    const solar = [], power = [], cod = [], veh = [];
    for (let i = 11; i >= 0; i--) {
      const s = sim.snapshot(t - i * HOUR);
      solar.push(s.power.solarMW); power.push(s.power.totalMW); cod.push(s.water.wwtp.COD); veh.push(s.traffic.vehPerH);
    }
    return { solar, power, cod, veh };
  }

  function tick() {
    const t = timeAt ?? Date.now(), snap = (lastSnap = sim.snapshot(t));
    if (timeAt == null) {
      live.push(...diffEvents(prev, snap));
      if (live.length > MAX_EVENTS) live = live.slice(-MAX_EVENTS);
      events = live; prev = snap;
      // trực tiếp: ngày/đêm 3D theo giờ máy, mỗi phút một lần (tua lại tự đặt qua setTime)
      const m = Math.floor(t / MIN);
      if (m !== clockMin) { clockMin = m; onClock?.(null); }
    } else clockMin = -1; // về trực tiếp ⇒ đồng bộ ngay nhịp đầu
    const hr = Math.floor(t / HOUR);
    if (hr !== histHour) {
      histHour = hr; hist = history(t);
      // ponytail: sim không có lịch sử hợp đồng (spec 7b) nên lấp đầy 6 tháng là đường tăng dần tới số hiện tại
      months = [0.8, 0.85, 0.89, 0.93, 0.97, 1].map(k => k * snap.lease.occupancyPct);
    }
    hud.render(snap, events, { lots: sim.lots, hist, months, sites });
    editor.render(snap);
    hud.setReplay(timeAt, Date.now(), playing);
    refreshTint(snap);
    refreshPins();
    hud.setWeather(weatherLine(getWeather(), t, globalThis.localStorage, timeAt == null));
  }

  let tour = null;
  function startTour() {
    if (editor.formOpen) { hud.hint('Đóng form sửa trước khi chạy tự động'); return; }
    while (editor.close()); // thẻ lô / bảng cấu hình (không còn chỉnh chưa lưu)
    hud.setCamBig(false);
    const ac = (tour = new AbortController());
    hud.setTour(true);
    runTour(twin, { signal: ac.signal, ms: twin.tourMs }).catch(e => console.warn(e)).finally(() => { if (tour === ac) stopTour(); });
  }
  function stopTour() { if (tour) hud.showEvent(null); tour?.abort(); tour = null; hud.setTour(false); }
  // chạm chuột / cuộn / phím ⇒ dừng tour (trừ nút tour, nút ẩn bảng, phím bổ trợ/Tab; Esc, H xử lý ở onKey)
  const onTouch = e => {
    if (!tour || e.target?.closest?.('#twinTourBtn, #twinPanelsBtn')) return;
    if (e.type === 'keydown' && /^(Escape|h|H|Shift|Control|Alt|Meta|Tab|AltGraph|CapsLock)$/.test(e.key)) return;
    stopTour();
  };
  for (const t of ['pointerdown', 'wheel', 'keydown']) document.addEventListener(t, onTouch, true);
  const onKey = e => {
    // đang gõ: ô chữ; thanh tua, nút, ô chọn phân khu (<select>) không tính — H/Esc vẫn chạy, phím khác <select> tự xử lý
    const a = document.activeElement, typing = a?.tagName === 'TEXTAREA' || (a?.tagName === 'INPUT' && !/^(range|button|checkbox|radio)$/.test(a.type));
    if ((e.key === 'h' || e.key === 'H') && !e.ctrlKey && !e.metaKey && !e.altKey && !typing && !editor.editing) { hud.panelsBtn.click(); return; }
    if (e.key !== 'Escape') return;
    if (tour) { e.preventDefault(); stopTour(); return; } // Esc dừng tour trước, lần sau mới đóng/thoát
    if (editor.close()) { e.preventDefault(); return; } // Esc đóng form → thẻ lô → bảng cấu hình trước, lần sau mới thoát
    if (typing) return;
    if (hud.camBig) hud.setCamBig(false); // Esc thu camera phóng to trước, lần sau mới thoát twin
    else hud.cb.onExit();
  };
  document.addEventListener('keydown', onKey);
  world.onLotPick = (key, sx, sy, b) => { twin.selectLot(key, b); return true; };
  twin.refresh = () => tick();
  onLayout?.(true);
  tick();
  // phát tua: 1 giờ / 2 giây, tới hiện tại thì về trực tiếp
  const timer = setInterval(() => (playing ? twin.setTime(timeAt + HOUR / 2) : tick()), 1000);
  active = { twin, cleanup() { stopTour(); clearInterval(timer); document.removeEventListener('keydown', onKey); for (const t of ['pointerdown', 'wheel', 'keydown']) document.removeEventListener(t, onTouch, true); hud.destroy(); if (timeAt != null) onClock?.(null); world.onLotPick = null; world.setLotTint(null); world.setPins([]); world.setLots({}); if (style0 && world.style === 'default') world.setStyle(style0); onLayout?.(false); } };
  if (new URLSearchParams(location.search).has('test')) window.__twin = twin;
  return twin;
}

export function exitTwin() {
  if (!active) return;
  const a = active;
  active = null;
  a.cleanup();
  if (window.__twin === a.twin) delete window.__twin;
}

export const twinActive = () => !!active;
