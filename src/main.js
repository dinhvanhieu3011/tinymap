import 'leaflet/dist/leaflet.css';
import './styles.css';
import './twin/hud.css'; // nạp ở đây để src/twin/*.js vẫn import được trong Node (test)
import './twin-songkhoai/hud.css'; // CSS riêng của bản sao Sông Khoai; class trùng với twin/hud.css là chủ ý
import { Map2D } from './map2d.js';
import { World } from './scene/world.js';
import { searchPlaces, reverseGeocode } from './sources/nominatim.js';
import { goongKey, setGoongKey, goongAutocomplete, goongResolve, goongReverse } from './sources/goong.js';
import { buildQuery, fetchOverpass, FALLBACK_DELAY_MS } from './sources/overpass.js';
import { fetchOpenBuildings } from './sources/openbuildings.js';
import { fetchWeather, weatherText, weatherKind } from './sources/weather.js';
import { parseOSM } from './osm.js';
import { mergeBuildings, MIN_CONFIDENCE } from './merge.js';
import { generateInfill } from './infill.js';
import { readShapefile, fromGeoJSON, detectField, categorize, planLandUse, planOutline, CATEGORIES } from './landuse.js';
import phuha from './assets/phuha.json';
import phuhaHT from './assets/phuha-hatang.json';
import phuhaTwin from './assets/phuha-twin.json';
import skConfig from './assets/songkhoai-twin.json';
import { mountSongKhoai } from './songkhoai.js';
import skSites from './assets/songkhoai-sites.json';
import skHT from './assets/songkhoai-hatang.json';
import skNow from './assets/songkhoai-hientrang.json';
import skLo from './assets/songkhoai-lo.json';
import skSpecs from './assets/songkhoai-specs.json';
import { sabanLots } from './sabandata.js';
import { buildLots } from './scene/models/index.js';
import { mountSaban } from './saban.js';
import { loadGlbModels, placeLotGlbs } from './scene/glb-models.js';
import skVR from './assets/songkhoai-vr360.json';
import skPhotoUrl from './assets/songkhoai-vr360-anh.webp'; // ảnh hiện trạng ghép từ mặt nhìn xuống ảnh 360 (scripts/vr_mosaic.py --web)
import skPhotoMeta from './assets/songkhoai-vr360-anh.json';
import cam1 from './assets/cam/cam1.jpg'; // ảnh camera nạp ở đây (không ở twin/) để Node test vẫn import được twin/index.js
import cam2 from './assets/cam/cam2.jpg';
import cam3 from './assets/cam/cam3.jpg';
import cam4 from './assets/cam/cam4.jpg';
import { openStore, planId, mergeReimport } from './twin/store.js';
import * as twinPh from './twin/index.js';
import * as twinSk from './twin-songkhoai/index.js';
import { defaultCatalog } from './twin/catalog.js';
import { UTIL } from './scene/utilities.js';
import { connectToOsm } from './planroads.js';
import L from 'leaflet';
import { makeProjection, ensureCCW, lonLatRingAreaM2, hashSeed, pointInPolygon } from './geo.js';
import { cacheGet, cachePut, areaKey, obBox, obKey } from './cache.js';
import { bearingName, bearingShort } from './scene/sun.js';
import { rush } from './scene/traffic.js';
import { CityAudio } from './audio.js';
import { PROVIDERS, resolveProvider, googleKey, setGoogleKey, googleCopyright, customTiles, setCustomTiles, validTemplate } from './scene/basemap.js';
import { bboxOf } from './geo.js';

const $ = id => document.getElementById(id);
const nf = new Intl.NumberFormat('vi-VN');
const nf1 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Giới hạn diện tích: khu phố thường 6 km²; khi dựng theo bản đồ quy hoạch (vùng ngoại thành, ít dữ liệu OSM) cho tới 40 km².
const MAX_KM2_CITY = 6, MAX_KM2_PLAN = 40, WARN_KM2 = 2.5;
const maxKm2 = () => (state.landuse ? MAX_KM2_PLAN : MAX_KM2_CITY);

// Khu ví dụ: Khương Thượng – Kim Liên, Đống Đa, Hà Nội
const EXAMPLE = [[105.8238, 21.0028], [105.8338, 21.0028], [105.8338, 21.0105], [105.8238, 21.0105]];

const state = {
  ring: null, areaM2: 0, building: false,
  center: null, label: '', tzOffsetH: 7, weather: null,
  date: null, minutes: 720, playing: false,
  trafficOn: false, model: null, buildSec: 0, stats: null, last: null,
  tune: loadTune(),
};

function loadTune() {
  const def = { house: 0.7, tree: 0.75, lamps: true, base: null };
  try { return { ...def, ...JSON.parse(localStorage.getItem('tinymap.tune') || '{}') }; } catch { return def; }
}
function saveTune() { try { localStorage.setItem('tinymap.tune', JSON.stringify(state.tune)); } catch { /* bỏ qua */ } }

// ================= Khởi tạo =================
const toastEl = $('toast');
let toastTimer;
function toast(msg, bad = false, ms = 5200) {
  toastEl.textContent = msg; toastEl.className = 'toast' + (bad ? ' bad' : ''); toastEl.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (toastEl.hidden = true), ms);
}

const map2d = new Map2D($('map'), { onChange: onMapChange });
const world = new World($('viewport'), { labelsEl: $('labels'), tipEl: $('tip'), onFrame });const audio = new CityAudio();
window.tinymap = { world, map2d, state }; // tiện gỡ lỗi trong DevTools

function onMapChange(ev) {
  if (ev.type === 'mode') {
    $('toolRect').classList.toggle('active', ev.mode === 'rect');
    $('toolPoly').classList.toggle('active', ev.mode === 'polygon');
    if (ev.mode === 'rect') setStatus('Kéo chuột để vẽ hình chữ nhật', 'Thả chuột để chốt vùng. Bấm Esc để huỷ.', 'on');
    else if (ev.mode === 'polygon') setStatus('Bấm từng điểm để vẽ đa giác', 'Bấm đúp, Enter hoặc bấm lại điểm đầu để chốt. Esc để huỷ.', 'on');
    else refreshStatus();
  } else if (ev.type === 'draft') {
    $('stTitle').textContent = `Đang vẽ · ${nf2.format(ev.areaM2 / 1e6)} km²`;
  } else if (ev.type === 'shape') {
    state.ring = ev.ring; state.areaM2 = ev.areaM2;
    refreshStatus();
  } else if (ev.type === 'tooSmall') {
    toast('Vùng quá nhỏ. Hãy vẽ khu rộng hơn 0,002 km².');
  }
}

function setStatus(title, sub, dot = '') {
  $('stTitle').textContent = title; $('stSub').textContent = sub;
  $('stDot').className = 'dot' + (dot ? ' dot--' + dot : '');
}
function refreshStatus() {
  const btn = $('btnBuild');
  if (!state.ring) {
    setStatus('Chưa có vùng', 'Tìm hoặc phóng tới khu bạn muốn, rồi chọn công cụ vẽ ở trên.');
    btn.disabled = true; return;
  }
  const km2 = state.areaM2 / 1e6;
  if (km2 > maxKm2()) {
    setStatus(`Vùng đã vẽ · ${nf2.format(km2)} km²`, `Quá rộng. Hãy vẽ khu dưới ${maxKm2()} km² để trình duyệt chạy mượt.`, 'bad');
    btn.disabled = true; return;
  }
  setStatus(`Vùng đã vẽ · ${nf2.format(km2)} km²`, km2 > WARN_KM2 ? 'Khu khá rộng, sẽ tải lâu hơn một chút.' : 'Sẵn sàng. Dữ liệu tải song song rồi dựng ngay bên phải.', km2 > WARN_KM2 ? 'warn' : 'on');
  btn.disabled = state.building;
}

// ================= Tìm kiếm =================
const q = $('q'), results = $('results');
let searchTimer, searchCtrl, lastResults = [];
q.addEventListener('input', () => {
  $('qClear').hidden = !q.value;
  clearTimeout(searchTimer);
  if (q.value.trim().length < 2) { results.hidden = true; return; }
  searchTimer = setTimeout(runSearch, 450);
});
q.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); if (lastResults[0] && !results.hidden) choosePlace(lastResults[0]); else runSearch(); }
  if (e.key === 'Escape') { results.hidden = true; q.blur(); }
});
$('qClear').addEventListener('click', () => { q.value = ''; $('qClear').hidden = true; results.hidden = true; q.focus(); });
document.addEventListener('keydown', e => {
  if (e.key === '/' && document.activeElement !== q && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) { e.preventDefault(); q.focus(); q.select(); }
});
document.addEventListener('click', e => { if (!$('search').contains(e.target)) results.hidden = true; });

async function runSearch() {
  const text = q.value.trim();
  if (!text) return;
  if (searchCtrl) searchCtrl.abort();
  searchCtrl = new AbortController();
  results.hidden = false;
  results.innerHTML = '<li class="empty">Đang tìm…</li>';
  let note = '';
  try {
    lastResults = null;
    if (goongKey()) {
      const c = map2d.map.getCenter();
      try { lastResults = await goongAutocomplete(text, { lat: c.lat, lon: c.lng }, searchCtrl.signal); }
      catch (err) { if (err.name === 'AbortError') throw err; note = err.message + ' · đang dùng Nominatim'; }
    }
    if (!lastResults || (!lastResults.length && !note)) {
      const nomi = await searchPlaces(text, searchCtrl.signal);
      lastResults = (lastResults || []).concat(nomi.map(r => ({ ...r, source: 'osm' })));
    }
    results.innerHTML = '';
    if (note) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = note; results.appendChild(li); }
    if (!lastResults.length) { results.innerHTML = '<li class="empty">Không tìm thấy. Thử tên phường, quận hoặc địa danh khác.</li>'; return; }
    for (const r of lastResults) {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      const b = document.createElement('b'); b.textContent = r.name;
      const tag = document.createElement('span'); tag.className = 'src-tag'; tag.textContent = r.source === 'goong' ? 'Goong' : 'OSM';
      b.appendChild(tag);
      const s = document.createElement('small'); s.textContent = r.detail;
      li.append(b, s);
      li.addEventListener('click', () => choosePlace(r));
      results.appendChild(li);
    }
  } catch (err) {
    if (err.name === 'AbortError') return;
    results.innerHTML = '';
    const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'Không tìm được: ' + err.message;
    results.appendChild(li);
  }
}
async function choosePlace(r) {
  results.hidden = true;
  q.value = r.name; $('qClear').hidden = false;
  if (r.source === 'goong' && r.lat == null) {
    try { Object.assign(r, await goongResolve(r)); }
    catch (err) { toast(err.message, true); return; }
  }
  map2d.showPlace(r.lat, r.lon, r.name, r.bbox);
  if (!state.ring) setStatus('Đã tới ' + r.name, 'Chọn công cụ vẽ chữ nhật hoặc đa giác ở góc trên để khoanh khu.');
}

// ================= Công cụ vẽ, nút =================
$('toolRect').addEventListener('click', () => map2d.setMode('rect'));
$('toolPoly').addEventListener('click', () => map2d.setMode('polygon'));
$('toolClear').addEventListener('click', () => map2d.clear());
$('mapIn').addEventListener('click', () => map2d.map.zoomIn());
$('mapOut').addEventListener('click', () => map2d.map.zoomOut());
$('btnBuild').addEventListener('click', () => build());
// Khu ví dụ có bản đồ quy hoạch nhúng sẵn
// Khu có đủ lớp quy hoạch (sử dụng đất + tim đường + đường sắt + đèn), xuất sẵn từ CSDL GIS (schema geogis, bảng *_ph)
const PRESETS = {
  phuha: rec => ({
    ...fromGeoJSON(phuha.name, rec.features, phuha.roads, {
      rails: phuha.rails, lamps: phuha.lamps.map(f => f.geometry.coordinates), utilities: phuhaHT,
    }), id: 'phuha', boundary: phuha.boundary,
  }),
  // KCN Sông Khoai: lô, tim đường, đường sắt, hạ tầng sinh từ CSDL kcnsongkhoai (scripts/build_songkhoai_data.py)
  songkhoai: rec => ({
    ...fromGeoJSON(skSites.name, rec.features, skSites.roads, { rails: skSites.rails, utilities: skHT }),
    id: 'songkhoai', boundary: skSites.boundary,
    saban: { table: skLo.lots, roofs: skLo.roofs, water: skSites.water, lots: rec.features }, // bản sao 3D: quy hoạch + hiện trạng, mẫu chi tiết từng lô
  }),
};
// Mỗi quy hoạch có twin một module riêng (Sông Khoai là bản sao của twin Phú Hà). Chỉ một module chạy tại một lúc.
const TWINS = { phuha: twinPh, songkhoai: twinSk };
const TWIN_DATA = {
  phuha: () => ({ infra: phuhaHT, sites: phuhaTwin }),
  songkhoai: () => ({ infra: skHT, sites: { ...skSites, occupied: skNow.occupied, vr360: skVR.panoramas, videos: skVR.videos } }), // trạng thái lô theo ảnh hiện trạng
};
const twinActive = () => twinPh.twinActive() || twinSk.twinActive();
const exitTwin = () => { twinPh.exitTwin(); twinSk.exitTwin(); }; // module không chạy thì exitTwin là no-op
// Bộ dữ liệu theo quy hoạch (IndexedDB 'tinymap-plans'): lấy từ kho, chưa có thì tạo từ JSON nhúng sẵn
const planStore = openStore();
planStore.then(st => { if (!st.persistent) toast('Trình duyệt không cho lưu dữ liệu: chỉnh sửa sẽ mất khi tải lại trang.', false, 7000); });
const planRecs = new Map(); // id quy hoạch -> bản ghi đang dùng (chung đối tượng với twin.rec): buildScene đọc overrides + catalog
const SEED_RECS = {
  phuha: () => ({ id: 'phuha', name: phuha.name, keyField: 'kyhieu', features: phuha.landuse, field: 'kyhieu', overrides: {}, catalog: null, savedAt: Date.now() }),
  // Sông Khoai: kyhieu là mã lô (CN-01), loại đất nằm ở phanloai
  songkhoai: () => ({ id: 'songkhoai', name: skSites.name, keyField: 'kyhieu', features: skSites.lots.features, field: 'phanloai', overrides: {}, catalog: null, savedAt: Date.now() }),
};
async function planRec(id) {
  if (planRecs.has(id)) return planRecs.get(id);
  const st = await planStore;
  let rec = await st.get(id).catch(() => null);
  if (!rec) {
    rec = SEED_RECS[id]();
    await st.put(rec).catch(console.warn); // lưu lỗi vẫn dùng dữ liệu gốc
  }
  planRecs.set(id, rec);
  return rec;
}
/**
 * Thay bản ghi quy hoạch (nhập lại SHP / nhập JSON): lưu, dựng lại cảnh, đang twin thì vào lại với bản mới.
 * Lưu hỏng: vẫn áp bản ghi trong phiên, báo đỏ và trả false.
 */
async function replacePlan(rec) {
  const lu = PRESETS[rec.id](rec); // dựng thử trước: hỏng thì ném lỗi, chưa lưu / chưa thay gì
  const saved = await (await planStore).put(rec).then(() => true, e => (console.warn(e), false));
  planRecs.set(rec.id, rec);
  const wasTwin = twinActive();
  await loadLanduse(null, null, lu);
  if (wasTwin) await startTwin(); // vào twin ẩn toast ⇒ báo sau
  if (!saved) toast(UNSAVED, true, 10000);
  return saved;
}
const UNSAVED = 'Đã nhập nhưng không lưu được: dữ liệu sẽ mất khi tải lại trang';
const presetOf = async id => PRESETS[id]?.(await planRec(id));
luStore('readonly', s => s.get('landuse')).then(async v => v && loadLanduse(v.files, v, v.preset && await presetOf(v.preset))).catch(console.warn);
const skLayers = mountSongKhoai(map2d.map, { ...skConfig, photo: {
  url: skPhotoUrl, meta: skPhotoMeta,
  lots: { type: 'FeatureCollection', features: skSites.lots.features.map(f => ({ ...f, properties: { key: f.properties.kyhieu, built: skLo.lots[f.properties.kyhieu]?.state === 'built' } })) },
} }, $('paneMap'));
$('btnSongKhoai').addEventListener('click', () => {
  const on = !skLayers.isOpen();
  if (on) skLayers.open(); else skLayers.close();
  $('btnSongKhoai').setAttribute('aria-pressed', String(on));
});
$('btnExamplePh').addEventListener('click', async () => {
  await loadLanduse(null, null, await presetOf('phuha'));
  // dựng đúng theo ranh giới quy hoạch
  const b = phuha.boundary, ring = (b.type === 'MultiPolygon' ? b.coordinates[0] : b.coordinates)[0];
  map2d.setRing(ring.slice(0, -1));
  await build();
  if (canTwin()) startTwin();
});
$('btnExampleSK').addEventListener('click', async () => {
  await loadLanduse(null, null, await presetOf('songkhoai'));
  // ranh giới là MultiPolygon 4 mảnh rời: vạch đường bao từ các lô như "Dựng cả khu", không lấy mảnh đầu
  map2d.setRing(planOutline(state.landuse.features));
  await build(); // sa bàn là màn hình mặc định: không tự vào twin (nút Twin vẫn còn)
});

// ================= Chế độ twin (Phú Hà, Sông Khoai) =================
const canTwin = () => !!TWINS[state.landuse?.id] && !!state.model && !!state.last?.proj;
function syncTwinBtn() {
  const b = $('btnTwin');
  b.hidden = !canTwin() || twinActive();
  b.textContent = state.landuse?.id === 'songkhoai' ? 'Twin Sông Khoai' : 'Twin';
}
async function startTwin() {
  if (!canTwin()) return;
  sabanUI?.destroy(); sabanUI = null; // twin dùng chung cảnh, bỏ giao diện sa bàn
  const id = state.landuse.id;
  const c = state.center || { lat: 20.81, lon: 105.87 };
  exitTwin(); // đổi từ twin này sang twin kia: không để HUD cũ
  TWINS[id].enterTwin({
    world, store: await planStore, rec: await planRec(id), proj: state.last.proj, ...TWIN_DATA[id](), camImg: { cam1, cam2, cam3, cam4 },
    lat: c.lat, lon: c.lon, onRebuild: rebuildScene, onReplace: replacePlan, getWeather: () => state.weather,
    onClock(t) { // twin tua lại: ngày/đêm + xe theo t; null = về giờ thật
      if (state.playing) $('btnPlay').click(); // dừng vòng ngày/đêm tự chạy, không thì onFrame ghi đè giờ tua
      if (t == null) initClock();
      else {
        const d = new Date(t + state.tzOffsetH * 3600e3);
        state.date = dateIn.value = d.toISOString().slice(0, 10);
        state.minutes = d.getUTCHours() * 60 + d.getUTCMinutes();
        slider.value = String(state.minutes);
      }
      applyTime();
    },
    onLayout(on) {
      if (on) toastEl.hidden = true;
      $('app').classList.toggle('twin-on', on);
      toggleOnly3d(on);
      syncTwinBtn();
    },
  });
}
$('btnTwin').addEventListener('click', startTwin);

function toggleOnly3d(force) {
  const app = $('app');
  const on = force ?? !app.classList.contains('only3d');
  app.classList.toggle('only3d', on);
  $('btnFullText').textContent = on ? 'Thoát toàn màn hình' : 'Toàn màn hình';
  setTimeout(() => { map2d.invalidate(); world.resize(); }, 30);
}
$('btnFull').addEventListener('click', () => toggleOnly3d());
$('full3d').addEventListener('click', () => toggleOnly3d());

// vách chia kéo được
(() => {
  const div = $('divider'), panes = $('panes');
  let drag = false;
  div.addEventListener('pointerdown', e => { drag = true; div.classList.add('dragging'); div.setPointerCapture(e.pointerId); });
  div.addEventListener('pointermove', e => {
    if (!drag) return;
    const r = panes.getBoundingClientRect();
    const vertical = matchMedia('(max-width: 760px)').matches;
    if (vertical) {
      const pct = Math.max(15, Math.min(80, ((e.clientY - r.top) / r.height) * 100));
      panes.style.gridTemplateRows = `${pct}% 6px 1fr`;
    } else {
      const pct = Math.max(15, Math.min(80, ((e.clientX - r.left) / r.width) * 100));
      document.documentElement.style.setProperty('--left', pct + '%');
    }
    map2d.invalidate();
  });
  const end = () => { drag = false; div.classList.remove('dragging'); map2d.invalidate(); };
  div.addEventListener('pointerup', end); div.addEventListener('pointercancel', end);
  div.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const cur = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--left')) || 42;
    document.documentElement.style.setProperty('--left', Math.max(15, Math.min(80, cur + (e.key === 'ArrowLeft' ? -3 : 3))) + '%');
    map2d.invalidate();
  });
})();

// 3D: điều khiển
$('zIn').addEventListener('click', () => world.zoom(0.75));
$('zOut').addEventListener('click', () => world.zoom(1.33));
$('rotL').addEventListener('click', () => world.rotate(-30));
$('rotR').addEventListener('click', () => world.rotate(30));
$('resetView').addEventListener('click', () => world.resetView());
$('compass').addEventListener('click', () => world.faceNorth());
$('btnTraffic').addEventListener('click', () => {
  state.trafficOn = !state.trafficOn;
  $('btnTraffic').setAttribute('aria-pressed', String(state.trafficOn));
  world.setTrafficOverlay(state.trafficOn);
});
$('btnUnder').addEventListener('click', () => {
  const on = $('btnUnder').getAttribute('aria-pressed') !== 'true';
  $('btnUnder').setAttribute('aria-pressed', String(on));
  world.setUnderground(on);
  if (on) toast('Xem ngầm: ' + Object.values(UTIL).map(u => u.label).join(', ') + '. Bấm vào ống để xem thông tin.', false, 6000);
});
$('styleSel').addEventListener('change', e => world.setStyle(e.target.value));
$('btnSound').addEventListener('click', () => {
  const on = !audio.on;
  if (on) { if (!audio.start()) { toast('Trình duyệt không hỗ trợ âm thanh.'); return; } } else audio.stop();
  $('btnSound').setAttribute('aria-pressed', String(on));
  $('soundIcon').innerHTML = on
    ? '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.8"/>'
    : '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="m16 9.5 4 5m0-5-4 5" stroke="currentColor" stroke-width="1.8"/>';
});
$('btnDownload').addEventListener('click', e => {
  e.stopPropagation();
  const m = $('dlMenu'); m.hidden = !m.hidden;
  $('btnDownload').setAttribute('aria-expanded', String(!m.hidden));
});
document.addEventListener('click', () => { $('dlMenu').hidden = true; });
function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const fileBase = () => 'tinymap-' + (state.label || 'khu').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
$('dlPng').addEventListener('click', async () => { if (!state.model) return toast('Chưa có mô hình để chụp.'); saveBlob(await world.exportPNG(), fileBase() + '.png'); });
$('dlGlb').addEventListener('click', async () => {
  if (!state.model) return toast('Chưa có mô hình để xuất.');
  toast('Đang đóng gói mô hình .glb…', false, 2500);
  try { saveBlob(await world.exportGLB(), fileBase() + '.glb'); } catch (err) { toast('Xuất GLB lỗi: ' + err.message, true); }
});
$('creditsBtn').addEventListener('click', () => { $('credits').hidden = !$('credits').hidden; });
$('infoCard').addEventListener('click', () => { if (state.stats) $('infoDetail').hidden = !$('infoDetail').hidden; });
$('weatherCard').addEventListener('click', () => {
  const more = $('wxMore'); more.hidden = !more.hidden;
  $('weatherCard').setAttribute('aria-expanded', String(!more.hidden));
});

// ================= Bảng chỉnh mật độ =================
function tuneLabel() {
  const h = Math.round(state.tune.house * 100), t = Math.round(state.tune.tree * 100);
  $('denHouseVal').textContent = h === 0 ? 'Chỉ dữ liệu thật' : `${h}%`;
  $('denTreeVal').textContent = t === 0 ? 'Chỉ cây trong OSM' : `${t}%`;
}
$('denHouse').value = String(Math.round(state.tune.house * 100));
$('denTree').value = String(Math.round(state.tune.tree * 100));
$('lampsOn').checked = state.tune.lamps;
tuneLabel();
$('btnTune').addEventListener('click', e => {
  e.stopPropagation();
  const p = $('tunePanel'); p.hidden = !p.hidden;
  $('btnTune').setAttribute('aria-expanded', String(!p.hidden));
});
$('tunePanel').addEventListener('click', e => e.stopPropagation());
document.addEventListener('click', () => { $('tunePanel').hidden = true; $('btnTune').setAttribute('aria-expanded', 'false'); });
$('denHouse').addEventListener('input', () => { state.tune.house = +$('denHouse').value / 100; tuneLabel(); });
$('denTree').addEventListener('input', () => { state.tune.tree = +$('denTree').value / 100; tuneLabel(); });
$('denHouse').addEventListener('change', () => { saveTune(); rebuildScene(); });

$('denTree').addEventListener('change', () => { saveTune(); rebuildScene(); });
$('lampsOn').addEventListener('change', () => {
  state.tune.lamps = $('lampsOn').checked; saveTune();
  world.setLamps(state.tune.lamps);
});

function goongStatus() {
  const k = goongKey();
  $('goongStatus').textContent = k ? `Đang dùng Goong cho tìm kiếm (khoá …${k.slice(-4)})` : 'Chưa có khoá: tìm kiếm dùng Nominatim.';
}
$('goongKey').value = goongKey();
goongStatus();
$('goongSave').addEventListener('click', () => { setGoongKey($('goongKey').value); goongStatus(); toast(goongKey() ? 'Đã lưu khoá Goong trong trình duyệt này.' : 'Đã xoá khoá Goong.'); });

// ================= Bản đồ quy hoạch (Shapefile) =================
let landuseLayer = null;
// Giữ file quy hoạch qua các lần mở trang (IndexedDB, chỉ trong trình duyệt này).
function luStore(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('tinymap-landuse', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', mode), req = fn(tx.objectStore('kv'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    };
  });
}
const luSave = v => luStore('readwrite', s => s.put(v, 'landuse')).catch(console.warn);
async function loadLanduse(files, saved, preset) {
  if (!preset && (!files || !files.length)) return;
  try {
    const lu = preset || await readShapefile(files = [...files]);
    if (!preset && !saved) { // nhập lại Phú Hà: thay lô, giữ chỉnh sửa
      const main = files.find(f => /\.(zip|shp|geojson|json)$/i.test(f.name));
      if (main && planId(main.name) === 'phuha') return reimportPhuHa(lu);
    }
    lu.field = saved?.field && saved.field in (lu.features[0]?.properties || {}) ? saved.field : detectField(lu.features);
    for (const f of lu.features) f.bbox = bboxOfRing(f.rings[0]);
    lu.name = lu.name.replace(/^[0-9a-f]{6,}-\d+_/i, ''); // bỏ tiền tố tên file tải lên
    lu.files = files;
    if (!TWINS[lu.id]) exitTwin(); // twin chỉ cho quy hoạch có module twin
    if (!lu.saban) { sabanUI?.destroy(); sabanUI = null; }
    state.landuse = lu;
    applyLanduseField();
    if (!saved) {
      luSave(preset ? { preset: preset.id, field: lu.field } : { files, field: lu.field });
      const [x0, y0, x1, y1] = lu.bbox;
      map2d.map.fitBounds([[y0, x0], [y1, x1]], { padding: [20, 20] });
      toast(`Đã nạp ${lu.name}: ${nf.format(lu.features.length)} lô. Vẽ một khu (dưới ${maxKm2()} km²) rồi bấm Dựng khu này.`, false, 7000);
    }
    refreshStatus();
    if (state.last) rebuildScene();
    syncTwinBtn();
  } catch (err) {
    console.error(err);
    toast('Không đọc được file quy hoạch: ' + err.message, true, 9000);
  }
}
async function reimportPhuHa(lu) {
  const old = await planRec('phuha');
  const feats = lu.features.map(f => ({ type: 'Feature', properties: f.properties, geometry: { type: 'Polygon', coordinates: f.rings } }));
  const { rec, kept, dropped, replaced } = mergeReimport(old, feats, old.keyField, 'phuha'); // lỗi thì giữ bản cũ
  if (await replacePlan(rec)) toast(`Đã thay ${replaced} lô, giữ chỉnh sửa của ${kept} lô, bỏ ${dropped}`, false, 7000);
}
function bboxOfRing(r) { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const [x, y] of r) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); } return [a, b, c, d]; }

function applyLanduseField() {
  const lu = state.landuse;
  const counts = {};
  for (const f of lu.features) { f.cat = categorize(f.properties, lu.field); counts[f.cat] = (counts[f.cat] || 0) + 1; }
  if (landuseLayer) map2d.map.removeLayer(landuseLayer);
  landuseLayer = L.geoJSON({ type: 'FeatureCollection', features: lu.features.map(f => ({ type: 'Feature', properties: { cat: f.cat, label: f.properties[lu.field] }, geometry: { type: 'Polygon', coordinates: f.rings } })) }, {
    style: ft => ({ color: CATEGORIES[ft.properties.cat].map, weight: 0.6, fillColor: CATEGORIES[ft.properties.cat].map, fillOpacity: 0.38, opacity: 0.9 }),
    // chuỗi Leaflet hiểu là HTML ⇒ nhãn từ file đi qua escapeHtml
    onEachFeature: (ft, layer) => layer.bindTooltip(escapeHtml(`${ft.properties.label ?? ''} · ${CATEGORIES[ft.properties.cat].label}`), { sticky: true }),
    interactive: true,
  }).addTo(map2d.map);
  if (map2d.shape) map2d.shape.bringToFront();
  // chú giải
  const box = $('luLegend');
  box.hidden = false;
  $('luName').textContent = lu.name;
  const sel = $('luField');
  sel.innerHTML = '';
  for (const k of Object.keys(lu.features[0].properties || {})) { const o = document.createElement('option'); o.value = k; o.textContent = k; sel.appendChild(o); }
  sel.value = lu.field;
  const list = $('luCats');
  list.innerHTML = '';
  for (const [k, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
    const li = document.createElement('li');
    const sw = document.createElement('i'); sw.style.background = CATEGORIES[k].map;
    const t = document.createElement('span'); t.textContent = CATEGORIES[k].label;
    const c = document.createElement('small'); c.textContent = nf.format(n);
    li.append(sw, t, c);
    list.appendChild(li);
  }
}
// Click mặt đất trên cảnh 3D: hiện thuộc tính ô đất quy hoạch tại đó
world.onGroundPick = (x, y, sx, sy) => {
  const lu = state.landuse, proj = state.last?.proj;
  if (!lu || !proj) return false;
  const [lon, lat] = proj.toLL(x, y);
  const f = lu.features.find(f => lon >= f.bbox[0] && lon <= f.bbox[2] && lat >= f.bbox[1] && lat <= f.bbox[3] && pointInPolygon(lon, lat, f.rings));
  if (!f) return false;
  const tip = $('tip');
  const head = document.createElement('b');
  head.textContent = `${f.properties[lu.field] ?? ''} · ${CATEGORIES[f.cat].label}`;
  tip.replaceChildren(head, ...Object.entries(f.properties).flatMap(([k, v]) => [document.createElement('br'), `${k}: ${v ?? ''}`]));
  tip.style.left = `${sx}px`; tip.style.top = `${sy}px`;
  tip.hidden = false;
  return true;
};
$('toolShp').addEventListener('click', () => $('shpInput').click());
$('shpInput').addEventListener('change', e => { loadLanduse(e.target.files); e.target.value = ''; });
$('luField').addEventListener('change', e => { state.landuse.field = e.target.value; luSave(state.landuse.id ? { preset: state.landuse.id, field: e.target.value } : { files: state.landuse.files, field: e.target.value }); applyLanduseField(); if (state.last) rebuildScene(); });
$('luWhole').addEventListener('click', () => {
  if (!state.landuse) return;
  try {
    const ring = planOutline(state.landuse.features);
    map2d.setRing(ring);
    const km2 = lonLatRingAreaM2(ring) / 1e6;
    if (km2 > maxKm2()) { toast(`Cả khu rộng ${nf2.format(km2)} km², vượt giới hạn ${maxKm2()} km². Hãy vẽ một phần.`, true, 8000); return; }
    build();
  } catch (err) { toast('Không vạch được đường bao khu: ' + err.message, true); }
});
$('luShow').addEventListener('change', e => { if (landuseLayer) e.target.checked ? landuseLayer.addTo(map2d.map) : map2d.map.removeLayer(landuseLayer); });
$('luRemove').addEventListener('click', () => {
  state.landuse = null;
  luStore('readwrite', s => s.delete('landuse')).catch(console.warn);
  if (landuseLayer) map2d.map.removeLayer(landuseLayer);
  landuseLayer = null;
  $('luLegend').hidden = true;
  exitTwin(); syncTwinBtn();
  if (state.last) rebuildScene();
});
(() => {
  const pane = $('paneMap');
  let depth = 0;
  pane.addEventListener('dragenter', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { depth++; pane.classList.add('dropping'); e.preventDefault(); } });
  pane.addEventListener('dragover', e => { if (pane.classList.contains('dropping')) e.preventDefault(); });
  pane.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; pane.classList.remove('dropping'); } });
  pane.addEventListener('drop', e => { e.preventDefault(); depth = 0; pane.classList.remove('dropping'); loadLanduse(e.dataTransfer.files); });
})();

// ================= Bản đồ nền (2D + quanh khu trong 3D) =================
const baseSel = $('baseSel');
for (const [id, p] of Object.entries(PROVIDERS)) { const o = document.createElement('option'); o.value = id; o.textContent = p.label; baseSel.appendChild(o); }
function currentBase() { return state.tune.base || (googleKey() ? 'google-satellite' : 'esri'); }
function syncBaseUI() {
  baseSel.value = currentBase();
  const hasG = !!googleKey();
  for (const o of baseSel.options) if (PROVIDERS[o.value].google) o.disabled = !hasG;
  $('googleKey').value = googleKey();
  for (const o of baseSel.options) if (PROVIDERS[o.value].custom) o.disabled = !validTemplate(customTiles());
  $('customTiles').value = customTiles();
  $('googleStatus').textContent = hasG ? `Đã có khoá Google (…${googleKey().slice(-4)}).` : 'Chưa có khoá: Google vệ tinh/bản đồ bị tắt.';
}
let baseToken = 0;
async function applyBasemap() {
  const id = currentBase(), tok = ++baseToken;
  let provider = null;
  try { provider = id === 'none' ? null : await resolveProvider(id); }
  catch (err) { toast(err.message + ' · dùng vệ tinh Esri thay thế', true, 8000); provider = await resolveProvider('esri'); }
  if (tok !== baseToken) return;
  map2d.setBase(provider);
  const attr = $('mapAttr');
  if (!provider || !state.last) { world.basemap.clear(); attr.hidden = !provider; if (provider) attr.textContent = provider.attribution; return; }
  const info = await world.basemap.show(provider, state.last.proj, bboxOf(state.last.areaRing), world.radius);
  if (world.undergroundOn) world.setUnderground(true);
  attr.hidden = false;
  attr.innerHTML = '';
  if (PROVIDERS[provider.id]?.google) {
    const logo = document.createElement('b'); logo.className = 'gmaps'; logo.textContent = 'Google Maps';
    const cr = document.createElement('span'); cr.textContent = '';
    attr.append(logo, cr);
    try { if (info) cr.textContent = ' ' + await googleCopyright(PROVIDERS[provider.id].google, info.z, info.n, info.s, info.e, info.w); } catch { /* bỏ qua */ }
  } else attr.textContent = provider.attribution;
}
baseSel.addEventListener('change', () => { state.tune.base = baseSel.value; saveTune(); applyBasemap(); });
$('customSave').addEventListener('click', () => {
  const u = $('customTiles').value.trim();
  if (u && !validTemplate(u)) { toast('Đường dẫn cần bắt đầu bằng http(s):// và có đủ {x}, {y}, {z}.', true); return; }
  setCustomTiles(u);
  state.tune.base = u ? 'custom' : (state.tune.base === 'custom' ? 'esri' : state.tune.base);
  saveTune(); syncBaseUI(); applyBasemap();
  toast(u ? 'Đã lưu đường dẫn ô ảnh và chuyển sang nền tuỳ chỉnh.' : 'Đã xoá đường dẫn ô ảnh tuỳ chỉnh.');
});
world.basemap.onError = () => twinActive() || toast('Ảnh nền không tải được trong cảnh 3D (máy chủ ảnh từ chối hoặc không cho dùng trong WebGL/CORS). Bản đồ 2D vẫn có thể hiện được.', true, 9000);
$('googleSave').addEventListener('click', () => {
  setGoogleKey($('googleKey').value);
  if (!googleKey() && PROVIDERS[state.tune.base || '']?.google) state.tune.base = 'esri';
  if (googleKey() && !state.tune.base) state.tune.base = 'google-satellite';
  saveTune(); syncBaseUI(); applyBasemap();
  toast(googleKey() ? 'Đã lưu khoá Google Maps trong trình duyệt này.' : 'Đã xoá khoá Google Maps.');
});
syncBaseUI();
applyBasemap();

// tiến độ dựng dần
world.onChunks = (done, total) => {
  const pill = $('chunkPill');
  pill.hidden = done >= total;
  pill.textContent = `Đang dựng dần quanh chỗ đang nhìn · ${done}/${total} ô`;
};

// ================= Thời gian =================
const slider = $('tSlider'), dateIn = $('tDate');
function localNow(offsetH) {
  const d = new Date(Date.now() + offsetH * 3600e3);
  return { date: d.toISOString().slice(0, 10), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
function initClock() {
  const n = localNow(state.tzOffsetH);
  state.date = n.date; state.minutes = n.minutes;
  dateIn.value = state.date; slider.value = String(state.minutes);
}
slider.addEventListener('input', () => { state.minutes = +slider.value; applyTime(); });
dateIn.addEventListener('change', () => { if (dateIn.value) { state.date = dateIn.value; applyTime(); } });
$('btnPlay').addEventListener('click', () => {
  state.playing = !state.playing;
  $('btnPlay').setAttribute('aria-pressed', String(state.playing));
  $('playIcon').innerHTML = state.playing ? '<path d="M7.5 5.5h3v13h-3zM13.5 5.5h3v13h-3z" fill="currentColor"/>' : '<path d="M8 5.5v13l10-6.5z" fill="currentColor"/>';
});

const hhmm = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`;
let lastWeatherKey = null;
function applyTime() {
  const c = state.center || { lat: 21.0066, lon: 105.8288 };
  const [y, mo, d] = state.date.split('-').map(Number);
  const utcMs = Date.UTC(y, mo - 1, d, 0, 0) + state.minutes * 60e3 - state.tzOffsetH * 3600e3;
  const hour = state.minutes / 60;
  const t = world.setTime({ utcMs, lat: c.lat, lon: c.lon, hour });
  $('tClock').textContent = hhmm(state.minutes);
  const night = t.night > 0.5;
  let desc;
  if (night) desc = 'Ban đêm · đèn đã bật';
  else if (t.altitudeDeg < 6) desc = (hour < 12 ? 'Bình minh' : 'Hoàng hôn') + ` · mặt trời ${Math.round(t.altitudeDeg)}°`;
  else desc = `Mặt trời ${Math.round(t.altitudeDeg)}°, hướng ${bearingName(t.bearing)}`;
  $('tDesc').textContent = desc;
  $('btnPlay').classList.toggle('day', !night);
  if (audio.on) audio.setLevel(rush(hour) * (night ? 0.5 : 1));
  updateWeatherCard(night);
  updateTrafficLine();
}

function updateWeatherCard(night) {
  const now = localNow(state.tzOffsetH);
  const isNow = now.date === state.date && Math.abs(now.minutes - state.minutes) < 20;
  $('wxWhen').textContent = (isNow ? 'Bây giờ ' : 'Lúc ') + hhmm(state.minutes) + (now.date === state.date ? '' : ' · ' + state.date.split('-').reverse().slice(0, 2).join('/'));
  const key = `${state.date}T${String(Math.floor(state.minutes / 60)).padStart(2, '0')}`;
  const w = state.weather?.map.get(key);
  if (w) {
    $('wxTemp').textContent = Math.round(w.temp) + '°';
    $('wxText').textContent = weatherText(w.code);
    $('wxMore').textContent = `Độ ẩm ${Math.round(w.humidity)}% · gió ${Math.round(w.wind)} km/h · mây ${Math.round(w.cloud)}%`;
  } else {
    $('wxTemp').textContent = '--°';
    $('wxText').textContent = state.weather ? 'Ngoài khoảng dự báo' : 'Thời tiết';
    $('wxMore').textContent = state.weather ? 'Open-Meteo chỉ có dữ liệu 7 ngày trước tới 7 ngày sau.' : 'Chưa có dữ liệu thời tiết.';
  }
  const kind = w ? weatherKind(w.code) : 'clear';
  $('wxIcon').innerHTML = weatherIcon(kind, night);
  if (key !== lastWeatherKey) { lastWeatherKey = key; world.setWeather({ kind, cloud: w?.cloud ?? 0 }); }
}

function weatherIcon(kind, night) {
  const sun = '<circle cx="12" cy="12" r="4.2" fill="#ffc24a"/><g stroke="#ffc24a" stroke-width="1.8" stroke-linecap="round"><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/></g>';
  const moon = '<path d="M19 14.5A7.5 7.5 0 1 1 9.5 5a6 6 0 0 0 9.5 9.5z" fill="#e8e6ff"/>';
  const cloud = '<path d="M7 18.5h10a4 4 0 0 0 .4-8 5.5 5.5 0 0 0-10.6 1.4A3.4 3.4 0 0 0 7 18.5z" fill="#cfd5de"/>';
  const rain = cloud + '<g stroke="#8fb7ff" stroke-width="1.7" stroke-linecap="round"><path d="M9 20.5l-.8 2M13 20.5l-.8 2M17 20.5l-.8 2"/></g>';
  const body = kind === 'rain' || kind === 'storm' ? rain : kind === 'cloud' || kind === 'fog' ? cloud : night ? moon : sun;
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
}

function updateTrafficLine() {
  if (!state.model || !world.traffic) return;
  const spans = world.trafficSpans ? world.trafficSpans.length : 0;
  const pct = Math.round(world.traffic.avgSpeedRatio() * 100);
  const jam = world.jammed || 0;
  $('infoTraffic').hidden = false;
  const dot = $('infoTraffic').querySelector('.dot');
  dot.className = 'dot ' + (pct > 75 ? 'dot--ok' : pct > 55 ? 'dot--warn' : 'dot--bad');
  $('infoTrafficText').textContent = `Giao thông mô phỏng ${hhmm(state.minutes)} · ${nf.format(jam)}/${nf.format(spans)} đoạn đông · ~${pct}% tốc độ thông thoáng`;
  if (state.stats) renderInfoLine();
}

// ================= Mỗi khung hình =================
let hudAcc = 0;
function onFrame(dt) {
  if (state.playing) {
    state.minutes = (state.minutes + dt * 18) % 1440;
    slider.value = String(Math.floor(state.minutes));
    applyTime();
  }
  hudAcc += dt;
  if (hudAcc > 0.1) {
    hudAcc = 0;
    const h = world.heading();
    $('cmpDeg').textContent = `${Math.round(h.bearing)}° ${bearingShort(h.bearing)}`;
    $('cmpTilt').textContent = `nghiêng ${Math.round(h.tilt)}°`;
    $('compassIcon').style.transform = `rotate(${-h.bearing}deg)`;
  }
}

// ================= Tiến độ =================
const PG = {
  pct: 0, target: 0, timer: null,
  set(id, cls, val) { const li = $(id); li.className = cls; if (val != null) li.querySelector('.vl').textContent = val; },
  log(msg) { const li = document.createElement('li'); li.textContent = msg; $('pgLog').appendChild(li); },
  show(areaText) {
    $('progress').hidden = false; $('pgArea').textContent = areaText; $('pgLog').innerHTML = '';
    for (const id of ['pgOsm', 'pgOb', 'pgMerge', 'pgBuild']) this.set(id, 'idle', '');
    this.pct = 0; this.target = 0; this.render();
    clearInterval(this.timer);
    this.timer = setInterval(() => { this.pct += (this.target - this.pct) * 0.18; this.render(); }, 60);
  },
  to(v) { this.target = Math.max(this.target, Math.min(100, v)); },
  render() { const p = Math.round(this.pct); $('pgPct').textContent = p; $('pgBar').style.width = p + '%'; },
  hide(delay = 700) { this.to(100); setTimeout(() => { clearInterval(this.timer); $('progress').hidden = true; }, delay); },
};
const fmtBytes = b => b < 1048576 ? nf1.format(b / 1024) + ' KB' : b < 1073741824 ? nf1.format(b / 1048576) + ' MB' : nf2.format(b / 1073741824) + ' GB';

// ================= Dựng =================
async function build(ringArg) {
  const ring = ringArg || state.ring;
  if (!ring || state.building) return;
  const km2 = lonLatRingAreaM2(ring) / 1e6;
  if (km2 > maxKm2()) { toast(`Khu ${nf2.format(km2)} km² quá rộng. Hãy vẽ dưới ${maxKm2()} km².`, true); return; }
  state.building = true; refreshStatus();
  exitTwin();
  const t0 = performance.now();
  const lons = ring.map(p => p[0]), lats = ring.map(p => p[1]);
  const s = Math.min(...lats), n = Math.max(...lats), w = Math.min(...lons), e = Math.max(...lons);
  const lat0 = (s + n) / 2, lon0 = (w + e) / 2;
  state.center = { lat: lat0, lon: lon0 };
  PG.show(`${nf2.format(km2)} km²`);
  $('infoTitle').textContent = 'Đang dựng…';
  $('infoLine').textContent = 'Đang gọi OpenStreetMap, Open Buildings và Nominatim.';
  $('infoTraffic').hidden = true; $('infoDetail').hidden = true;

  const key = areaKey(ring);
  // có bản đồ quy hoạch: dựng hoàn toàn từ SHP, không cần tải OSM / Open Buildings / Nominatim
  const cached = state.landuse ? { osm: { elements: [] }, ob: { buildings: [], note: 'dùng bản đồ quy hoạch' }, nom: { label: state.landuse.name } } : await cacheGet(key);
  if (state.landuse) PG.log('Dựng từ bản đồ quy hoạch ' + state.landuse.name);
  else if (cached) PG.log('Dùng dữ liệu đã lưu trong trình duyệt (dưới 3 ngày).');
  const toCache = { ...(cached || {}) };

  // --- 1) OSM qua Overpass (có máy dự phòng) ---
  PG.set('pgOsm', 'run', 'overpass-api.de…');
  let osmTicker = setInterval(() => PG.to(Math.min(40, PG.target + 1.2)), 250);
  const pOsm = cached?.osm ? Promise.resolve({ json: cached.osm, mirror: 'bộ nhớ đệm', ms: 0 }) : fetchOverpass(buildQuery(s, w, n, e), {
    onEvent(type, d) {
      if (type === 'start') PG.log(`Overpass: hỏi ${d.mirror}${d.at > 100 ? ` sau ${nf1.format(d.at / 1000)} s` : ''}`);
      if (type === 'fallback') { PG.log(`Overpass: quá ${FALLBACK_DELAY_MS / 1000} s, hỏi thêm máy dự phòng`); PG.set('pgOsm', 'run', 'hỏi thêm máy dự phòng…'); }
      if (type === 'fail') PG.log(`Overpass: ${d.mirror} lỗi (${d.error})`);
      if (type === 'win') PG.log(`Overpass: dùng ${d.mirror} (${nf1.format(d.ms / 1000)} s)`);
    },
  });

  // --- 2) Nominatim (tên khu + mã nước) -> 3) Open Buildings ---
  // Tên khu: Goong (nếu có khoá) cho tên phường/quận Việt Nam chuẩn hơn; Nominatim cho mã nước. Chạy song song.
  const pNom = cached?.nom ? Promise.resolve(cached.nom) : (async () => {
    const [nomi, goo] = await Promise.all([
      reverseGeocode(lat0, lon0).catch(err => { PG.log('Nominatim lỗi: ' + err.message); return null; }),
      goongKey() ? goongReverse(lat0, lon0).catch(err => { PG.log(err.message); return null; }) : Promise.resolve(null),
    ]);
    if (goo && (!nomi || nomi.iso2 === 'VN')) { PG.log(`Goong: ${goo.label}`); return { ...(nomi || goo), label: goo.label }; }
    return nomi;
  })();
  PG.set('pgOb', 'run', 'chờ mã nước…');
  const pOb = pNom.then(async nom => {
    if (cached?.ob) return cached.ob;
    if (!nom?.iso3) throw new Error('không xác định được nước của khu này');
    PG.log(`Nominatim: ${nom.label} · ${nom.iso2}/${nom.iso3}`);
    // Open Buildings là dữ liệu tĩnh: đọc theo ô lưới cố định, lưu không hết hạn, khu nào nằm trong ô đã lưu thì khỏi đọc lại
    const box = obBox(s, w, n, e), okey = obKey(nom.iso3, box);
    const hit = await cacheGet(okey, Infinity);
    if (hit) { PG.log('Open Buildings: dùng dữ liệu đã lưu trong trình duyệt.'); return { ...hit, bytes: 0 }; }
    const res = await fetchOpenBuildings({
      iso3: nom.iso3, s: box[0], w: box[1], n: box[2], e: box[3],
      onProgress(p) {
        if (p.stage === 'list') PG.set('pgOb', 'run', 'tìm file theo ô S2…');
        if (p.stage === 'meta') { PG.set('pgOb', 'run', 'đọc chân file…'); PG.log(`Open Buildings: ${p.file}${p.fileSize ? ' (' + fmtBytes(p.fileSize) + ')' : ''}`); }
        if (p.stage === 'plan') PG.log(`Open Buildings: ${nf.format(p.rowGroups[0])}/${nf.format(p.rowGroups[1])} nhóm dòng giao với khu`);
        if (p.stage === 'read') { PG.set('pgOb', 'run', `đã đọc ${fmtBytes(p.bytes)}${p.fileSize ? ' / ' + fmtBytes(p.fileSize) : ''}`); PG.to(Math.min(70, PG.target + 0.4)); }
      },
    });
    if (!res.note) cachePut(okey, res); // ponytail: bản "không có dữ liệu" không lưu để lần sau thử lại
    return res;
  });
  const pWeather = fetchWeather(lat0, lon0).catch(err => { PG.log('Open-Meteo lỗi: ' + err.message); return null; });

  let osmRes;
  try {
    osmRes = await pOsm;
  } catch (err) {
    clearInterval(osmTicker);
    PG.set('pgOsm', 'fail', 'không tải được');
    PG.log(err.message);
    $('infoTitle').textContent = 'Chưa dựng được';
    $('infoLine').textContent = 'Không máy Overpass nào trả lời. Thử lại sau ít phút hoặc vẽ khu nhỏ hơn.';
    toast('Không tải được dữ liệu OpenStreetMap. ' + err.message, true, 9000);
    state.building = false; refreshStatus();
    setTimeout(() => { clearInterval(PG.timer); }, 100);
    return;
  }
  clearInterval(osmTicker);
  toCache.osm = osmRes.json;
  PG.set('pgOsm', 'done', `${osmRes.mirror} · ${nf.format(osmRes.json.elements.length)} đối tượng`);
  PG.to(45);

  const nom = await pNom;
  if (nom) toCache.nom = nom;
  state.label = nom?.label || 'Vùng mới';

  let obRes = null, obErr = null;
  try {
    obRes = await pOb;
    PG.set('pgOb', obRes.buildings.length || !obRes.note ? 'done' : 'warn',
      obRes.note || (obRes.bytes ? `${nf.format(obRes.buildings.length)} nhà · đọc ${fmtBytes(obRes.bytes)}` : `${nf.format(obRes.buildings.length)} nhà`));
  } catch (err) {
    obErr = err;
    PG.set('pgOb', 'warn', 'bỏ qua, chỉ dùng nhà OSM');
    PG.log('Open Buildings: ' + err.message);
  }
  PG.to(78);

  // --- Ghép ---
  PG.set('pgMerge', 'run', '');
  await nextFrame();
  const proj = makeProjection(lat0, lon0);
  const areaRing = ensureCCW(ring.map(p => proj.toXY(p[0], p[1])));
  const osm = parseOSM(osmRes.json, proj, areaRing);
  const merged = mergeBuildings({ osm, obRaw: obRes?.buildings || [], proj, area: areaRing });
  const ms = merged.stats;
  PG.set('pgMerge', 'done', `${nf.format(osm.buildings.length)} OSM + ${nf.format(ms.kept)} OB`);
  PG.log(`Ghép: giữ ${ms.kept}/${ms.obTotal} nhà OB · bỏ ${ms.lowConfidence} tin cậy < ${String(MIN_CONFIDENCE).replace('.', ',')}, ${ms.overlapOSM} trùng OSM, ${ms.onRoad} trên lòng đường, ${ms.onWater} trên mặt nước, ${ms.outside} ngoài khu`);
  PG.to(84);

  // --- Dựng ---
  PG.set('pgBuild', 'run', '');
  await nextFrame();
  const seed = hashSeed(key);
  let built;
  if (state.landuse?.saban) await ensureGlbModels(); // mô hình GLB công trình tải trước vì buildScene chạy đồng bộ
  state.last = { areaRing, osm, merged, seed, proj, ring };
  try {
    built = buildScene(state.last, false);
  } catch (err) {
    console.error(err);
    PG.set('pgBuild', 'fail', 'lỗi');
    toast('Dựng mô hình lỗi: ' + err.message, true, 9000);
    state.building = false; refreshStatus();
    return;
  }
  state.model = true;
  state.buildSec = (performance.now() - t0) / 1000;
  state.stats = { km2, osmCount: osm.buildings.length, obCount: ms.kept, merge: ms, trees: built.trees, gen: built.gen, plan: built.plan, lamps: built.lamps, mirror: osmRes.mirror, obRes, obErr, roads: osm.roads.length, pois: osm.pois.length };
  PG.set('pgBuild', 'done', `${nf1.format(state.buildSec)} s`);
  PG.hide();

  // thời tiết + múi giờ
  const wx = await Promise.race([pWeather, new Promise(r => setTimeout(() => r(null), 2500))]);
  if (wx) { state.weather = wx; state.tzOffsetH = wx.utcOffsetSec / 3600; }
  else { state.tzOffsetH = Math.round(lon0 / 15); pWeather.then(v => { if (v) { state.weather = v; lastWeatherKey = null; applyTime(); } }); }
  if (!state.clockSet) { initClock(); state.clockSet = true; } // giờ hiện tại theo múi giờ của khu
  $('infoTitle').textContent = state.label;
  renderInfo();
  applyTime();
  if (!state.landuse) cachePut(key, toCache);
  applyBasemap();
  state.building = false; refreshStatus();
  syncTwinBtn();
  // thu hẹp bản đồ để cảnh 3D rộng hơn
  if (!matchMedia('(max-width: 760px)').matches) document.documentElement.style.setProperty('--left', '28%');
  setTimeout(() => { map2d.invalidate(); if (map2d.shape) map2d.map.fitBounds(map2d.shape.getBounds(), { padding: [24, 24] }); }, 60);
}

/** Dựng cảnh từ dữ liệu đã tải: thêm nhà lấp đầy theo mật độ, cây và đèn theo bảng chỉnh. */
function buildScene(last, keepView) {
  const { areaRing, merged, seed, proj, ring } = last;
  let osm = last.osm, buildings = merged.buildings, plan = null;
  // Bản đồ quy hoạch (nếu đã nạp): dựng hoàn toàn từ SHP, bỏ nhà/đường/cây/nước của OSM và Open Buildings
  if (state.landuse && proj) {
    const lons = ring.map(p => p[0]), lats = ring.map(p => p[1]);
    const bb = [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
    const parcels = state.landuse.features.filter(f => f.bbox[0] <= bb[2] && f.bbox[2] >= bb[0] && f.bbox[1] <= bb[3] && f.bbox[3] >= bb[1])
      .map(f => ({ rings: f.rings, cat: f.cat, label: String(f.properties[state.landuse.field] ?? ''), props: f.properties }));
    if (parcels.length) {
      osm = parseOSM({ elements: [] }, proj, areaRing); buildings = [];
      const lu = state.landuse;
      // đường sắt của lớp quy hoạch (vd. đường sắt đô thị chạy giữa dải phân cách)
      for (const f of lu.rails || []) for (const cs of f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates]) {
        const pts = cs.map(c => proj.toXY(c[0], c[1]));
        if (pts.length >= 2) osm.rails.push({ id: 'plan-rail-' + osm.rails.length, kind: 'light_rail', pts, layer: 0, bridge: false, nodes: pts.map(() => null), width: 7.5 });
      }
      const rec = planRecs.get(lu.id) ?? null; // chỉnh tay + bảng cấu hình mẫu (quy hoạch có bản ghi)
      plan = planLandUse({ parcels, proj, areaRing, osm, realBuildings: buildings, seed, density: lu.saban ? 0 : state.tune.house, roadLines: lu.roadLines, overrides: rec?.overrides, catalog: rec?.catalog ?? defaultCatalog(), keyOf: p => { const v = p.props?.[rec?.keyField || 'kyhieu']; return v == null ? null : String(v).trim(); } });
      if (lu.saban) { // bản sao 3D: mỗi lô dựng bằng mẫu chi tiết theo bảng hiện trạng; nước theo lớp mặt nước CSDL
        const lots = sabanLots({ features: lu.saban.lots, table: lu.saban.table, roofs: lu.saban.roofs, toXY: (lo, la) => proj.toXY(lo, la), glbReady: new Set(glbModels.keys()) });
        const m = buildLots(lots, { seed, specs: skSpecs });
        const waters = lu.saban.water.flatMap(f => (f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [f.geometry.coordinates])
          .map(poly => ({ rings: poly.map(r => r.slice(0, -1).map(([lo, la]) => proj.toXY(lo, la))).filter(r => r.length >= 3) })));
        Object.assign(plan, { greens: m.greens, paved: [], waters: waters.concat(m.waters), edgeTrees: [], edgeLamps: [], buildings: m.buildings, solar: [], parked: [], barriers: plan.barriers.concat(m.barriers) });
        state.saban = { lots };
      }
      osm = {
        ...osm,
        greens: osm.greens.concat(plan.paved.map(p => ({ kind: 'paved', color: p.color, rings: p.rings })), plan.greens),
        waterAreas: osm.waterAreas.concat(plan.waters.map(w => ({ rings: w.rings }))),
        trees: osm.trees.concat(plan.edgeTrees),
        barriers: osm.barriers.concat(plan.barriers),
      };
      // tim đường quy hoạch: nối đầu cụt vào đường OSM gần nhất để xe chạy liên thông
      const linked = connectToOsm(osm.roads, plan.roads, plan.junctions);
      osm.roads = linked.osmRoads.concat(linked.planRoads);
      osm.junctions = linked.junctions;
      buildings = buildings.concat(plan.buildings);
    }
  }
  const gen = plan ? [] : generateInfill({
    osm, buildings, areaRing, seed, density: state.tune.house,
    allowRings: plan && plan.coverage > 0.35 ? plan.allowRings : null, blockRings: plan ? plan.blockRings : null,
  });
  $('btnUnder').hidden = !(plan && state.landuse.utilities);
  sabanUI?.destroy(); sabanUI = null; // giao diện sa bàn dựng lại theo cảnh mới
  const built = world.setModel({
    areaRing, osm, buildings: buildings.concat(gen), pois: osm.pois, seed,
    treeDensity: state.tune.tree, lampsOn: state.tune.lamps, keepView,
    trafficProfile: plan?.counts?.industrial ? 'industrial' : 'city',
    groundColor: plan?.groundColor, yardOk: plan?.yardOk, solar: plan?.solar, parked: plan?.parked, extraLamps: plan?.edgeLamps,
    utilities: plan ? state.landuse.utilities : null, proj,
    fixedLamps: plan && state.landuse.lamps ? state.landuse.lamps.map(c => { const [x, y] = proj.toXY(c[0], c[1]); return { x, y, base: 0.05, yaw: 0, tall: true, reach: 1.4 }; }) : null,
  });
  if (plan && state.landuse?.saban && state.saban?.lots) { // công trình GLB (setModel đã xoá cảnh cũ)
    const placed = placeLotGlbs(state.saban.lots, glbModels);
    world.addGlbModels(placed.map(p => p.group));
    state.saban.glbInfo = new Map(placed.map(p => [p.lot.key, { file: p.lot.glb.file, scale: p.placement.scale, fits: p.placement.fits }]));
    for (const p of placed) if (!p.placement.fits && !p.lot.glb.at) console.warn(`Mô hình GLB của lô ${p.lot.key} vượt ranh lô dù đã co ${Math.round(p.placement.scale * 100)}%`);
  }
  if (plan && state.landuse?.saban && state.saban?.lots && !twinActive()) // sa bàn là màn hình mặc định của Sông Khoai
    sabanUI = mountSaban({ host: $('pane3d'), world, lots: state.saban.lots, vr360: skVR.panoramas, proj, glb: state.saban.glbInfo });
  return { ...built, gen: gen.length, plan: plan ? { buildings: plan.buildings.length, counts: plan.counts, coverage: plan.coverage, solar: plan.solar.length, roads: plan.roads.length } : null };
}

let rebuildTimer;
let sabanUI = null; // giao diện sa bàn (chú giải, thẻ lô) khi đang xem Sông Khoai
const glbModels = new Map(); // tên file GLB -> mô hình đã chuẩn bị; tải một lần, dùng lại cho mọi lần dựng (file thiếu thì thử lại lần build sau)
async function ensureGlbModels() {
  const names = Object.values(skLo.lots).filter(l => l.glb).map(l => l.glb.file);
  const missing = [...new Set(names)].filter(n => !glbModels.has(n));
  if (missing.length) for (const [k, v] of await loadGlbModels(missing)) glbModels.set(k, v);
}
function rebuildScene() {
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(() => {
    if (!state.last || state.building) return;
    const built = buildScene(state.last, true);
    Object.assign(state.stats, { trees: built.trees, gen: built.gen, plan: built.plan, lamps: built.lamps });
    applyTime();
    renderInfo();
  }, 180);
}

function renderInfoLine() {
  const st = state.stats;
  const cars = world.vehicleCount ?? 0;
  const extra = [st.plan?.buildings ? `+${nf.format(st.plan.buildings)} ${state.landuse?.saban ? 'trên sa bàn' : 'theo quy hoạch'}` : '', st.gen ? `+${nf.format(st.gen)} lấp đầy` : ''].filter(Boolean).join(', ');
  const gen = extra ? ` (${extra})` : '';
  $('infoLine').textContent = `${nf2.format(st.km2)} km² · dựng ${nf1.format(state.buildSec)} s · ${nf.format(st.osmCount + st.obCount)} nhà${gen} · ${nf.format(st.trees)} cây · ${nf.format(st.lamps || 0)} đèn · ${nf.format(cars)} xe`;
}

function renderInfo() {
  const st = state.stats, m = st.merge;
  renderInfoLine();
  const d = $('infoDetail');
  d.innerHTML = '';
  const row = (html) => { const div = document.createElement('div'); div.innerHTML = html; d.appendChild(div); };
  row(`<b>${nf.format(st.osmCount)}</b> nhà OpenStreetMap (ưu tiên) · <b>${nf.format(st.obCount)}</b> nhà Open Buildings`);
  if (st.obErr) row(`Open Buildings không dùng được: ${escapeHtml(st.obErr.message)}`);
  else row(`Bỏ ${nf.format(m.lowConfidence)} nhà tin cậy &lt; ${String(MIN_CONFIDENCE).replace('.', ',')}, ${nf.format(m.overlapOSM)} trùng OSM, ${nf.format(m.onRoad)} trên lòng đường, ${nf.format(m.onWater)} trên mặt nước`);
  if (st.plan) {
    const cats = Object.entries(st.plan.counts).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${CATEGORIES[k].label} ${n}`).join(', ');
    row(`Quy hoạch <b>${escapeHtml(state.landuse?.name || '')}</b>: ${nf.format(Object.values(st.plan.counts).reduce((a, b) => a + b, 0))} lô trong khu (${escapeHtml(cats)}). <b>${nf.format(st.plan.buildings)}</b> công trình dựng theo quy hoạch là <b>ước tính</b>${st.plan.solar ? `, ${nf.format(st.plan.solar)} dãy pin mặt trời` : ''}${st.plan.roads ? `, ${nf.format(st.plan.roads)} đoạn đường dò từ khe giữa các lô` : ''}.`);
  }
  if (st.gen) row(`<b>${nf.format(st.gen)}</b> nhà lấp đầy chỗ trống là <b>ước tính</b>, không có trong dữ liệu. Chỉnh ở nút mật độ góc trên phải.`);
  row(`<span class="mono">Overpass: ${escapeHtml(st.mirror)}${st.obRes?.bytes ? ` · Open Buildings: đọc ${fmtBytes(st.obRes.bytes)}, ${nf.format(st.obRes.rowGroups[0])}/${nf.format(st.obRes.rowGroups[1])} nhóm dòng` : ''}</span>`);
  row('<span class="mono">Bấm vào một ngôi nhà để xem nó đến từ nguồn nào.</span>');
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

// ================= Bắt đầu =================
initClock();
applyTime();
const params = new URLSearchParams(location.search);
map2d.setRing(EXAMPLE); // khung ban đầu; ?noauto thì dừng ở đây (kiểm thử tự bấm nút)
if (!params.has('noauto')) $('btnExamplePh').click(); // mở thẳng KCN Phú Hà, vào twin
