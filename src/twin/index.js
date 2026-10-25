// Chế độ twin (trung tâm điều hành KCN Phú Hà): sim + dòng cảnh báo + HUD big screen, cập nhật mỗi giây.
import { makeSim } from './sim.js';
import { eventsBetween, diffEvents } from './events.js';
import { Hud } from './hud.js';
import { fromGeoJSON } from '../landuse.js';
import { weatherText } from '../sources/weather.js';

const HOUR = 3600e3, WX_KEY = 'tinymap.twin.wx', MAX_EVENTS = 300;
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
 * opts: { world, store, rec, proj, infra, sites, lat, lon, onRebuild, getWeather?, onLayout?(on) }
 * onLayout(true/false): main.js ẩn/hiện bảng cũ + bản đồ 2D.
 */
export function enterTwin(opts) {
  exitTwin();
  const { world, store, rec, proj, infra, sites, lat, lon, onRebuild, getWeather = () => null, onLayout } = opts;
  const features = fromGeoJSON(rec.name || rec.id, rec.features).features;
  const sim = makeSim({ features, keyField: rec.keyField, overrides: rec.overrides, infra, sites, seed: rec.id, lat, lon, field: rec.field });
  const host = document.getElementById('twinHud');
  let timeAt = null, prev = null, histHour = -1, hist = null, months = null;
  const t0 = Date.now();
  let events = eventsBetween(sim, t0 - 6 * HOUR, t0); // dải cảnh báo có sẵn nội dung khi mở

  const twin = {
    sim, rec, store, proj, world, onRebuild, selected: null, module: 'overview',
    get events() { return events; },
    setModule(name) { twin.module = name; hud.setModule(name); },
    setTime(t) { timeAt = t; prev = null; histHour = -1; tick(); },
    selectLot(key) { twin.selected = key; }, // Task 9: thẻ lô
    destroy() { exitTwin(); },
  };
  const hud = new Hud(host, {
    title: sites?.title,
    onModule: name => twin.setModule(name),
    onLevel: () => {}, // Task 6: bay máy quay theo cấp nhìn
    onEvent: () => {}, // Task 7: bay tới + mở camera
    onTogglePanels: () => {},
    onSeek: t => twin.setTime(t), // Task 8: thanh tua lại
    onExit: exitTwin,
  });
  twin.hud = hud;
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
    const t = timeAt ?? Date.now(), snap = sim.snapshot(t);
    if (timeAt == null) {
      if (prev) events.push(...diffEvents(prev, snap));
      if (events.length > MAX_EVENTS) events = events.slice(-MAX_EVENTS);
      prev = snap;
    }
    const hr = Math.floor(t / HOUR);
    if (hr !== histHour) {
      histHour = hr; hist = history(t);
      // ponytail: sim không có lịch sử hợp đồng (spec 7b) nên lấp đầy 6 tháng là đường tăng dần tới số hiện tại
      months = [0.8, 0.85, 0.89, 0.93, 0.97, 1].map(k => k * snap.lease.occupancyPct);
    }
    hud.render(snap, events, { lots: sim.lots, hist, months, sites });
    hud.setWeather(weatherLine(getWeather(), t, globalThis.localStorage, timeAt == null));
  }

  const onKey = e => { if (e.key === 'Escape' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) hud.cb.onExit(); };
  document.addEventListener('keydown', onKey);
  onLayout?.(true);
  tick();
  const timer = setInterval(tick, 1000);
  active = { twin, cleanup() { clearInterval(timer); document.removeEventListener('keydown', onKey); hud.destroy(); onLayout?.(false); } };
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
