// Trang sa bàn KCN: tải gói cảnh của một dự án, dựng nền + lô lên Stage, bảng bên (tab Lô | Thư viện), lớp công trình,
// thẻ lô (mật độ) và thẻ công trình. Mọi thay đổi công trình được ghi lên máy chủ qua api.js (có rev chống ghi đè).
//   saban.html?du-an=<id>   (thiếu → dự án đầu tiên của /api/du-an)
//
// main.js là nơi DUY NHẤT xử lý: bấm chuột trên cảnh (chọn công trình / lô / bỏ chọn), phím Esc, lệnh ghi máy chủ.
//   Bấm: (1) đang đặt mẫu → lớp công trình tự xử lý; (2) cú bấm bắt đầu trên tay nắm → bỏ qua; (3) trúng công trình → chọn nó;
//   (4) trúng lô → chọn lô; (5) đất trống → bỏ chọn cả hai.
//   Esc: đang đặt → thoát đặt; đang chọn công trình → bỏ chọn; đang chọn lô → bỏ chọn. Lớp công trình tạo với
//   handleEscape: false nên không tự xử lý Esc (không phụ thuộc thứ tự trình nghe). Ô nhập/thẻ/menu tự xử lý Esc của
//   mình (stopPropagation) nên không tới đây.
// Dữ liệu: state.cts = bản máy chủ đã xác nhận. Kéo tay nắm cập nhật cảnh trước (lạc quan); ghi lỗi → layer.setPlacements(state.cts)
//   đưa đối tượng về chỗ cũ. 409 (rev cũ) → báo "Có người vừa sửa", chờ hàng ghi rỗi, nạp lại cảnh, giữ chọn nếu còn.
import './saban.css';
import { World } from '../scene/world.js';
import {
  getCanh, listProjects, addPlacement, patchPlacement, deletePlacement, flushWrites, ApiConflict, getTileStatus, onWriteDone,
} from './api.js';
import { banXemText, createBanXemPoller } from './ban-xem.js';
import { buildSaban } from './scene.js';
import { mountPanel, renderOutsideList } from './panel.js';
import {
  lotAt, lotsOfFootprint, footprintOf, densityOf, placementsByLot, choDat, snapAngleToLot,
} from './lots.js';
import { createGlbCache } from './glb.js';
import { createPlacementLayer } from './placement.js';
import { isMeaningfulChange, shouldWrite, nextDuplicate, validBbox, isClick, PAGE_MIN_INSTANCES } from './placement-logic.js';
import { PROVIDERS, resolveProvider } from '../scene/basemap.js';
import { createImagery } from './imagery.js';
import { calibrateExposure } from './exposure.js';
import { bboxOf } from '../geo.js';
import { mountLibrary } from './library.js';
import { placedCounts } from './assets.js';
import { mountPlacementCard } from './card.js';
import { detailUrl } from './card-logic.js';

const $ = id => document.getElementById(id);
const app = $('app'), host = $('stage'), panelEl = $('panel');
const statusEl = $('status'), statusMsg = $('status-msg'), retryBtn = $('btn-retry');
const tenEl = $('ten-du-an');
const narrow = window.matchMedia('(max-width: 720px)');
const round6 = v => Math.round(v * 1e6) / 1e6 + 0;
const POS_KEYS = ['lon', 'lat', 'z', 'xoay', 'tiLe'];

let built = null;   // kết quả buildSaban
const state = {
  duAnId: null, canh: null,
  cts: [],               // danh sách công trình máy chủ đã xác nhận
  assets: new Map(),     // id → Asset
  selectedCt: null, selectedLot: null, activeAsset: null,
};
const saban = {
  stage: null, canh: null, select, ready: false, state,
  get built() { return built; },
  layer: null, library: null, card: null, panel: null, glb: null,
  /** Hàm kiểm thử: đặt một mẫu tại (lon, lat) qua đúng đường ghi của trang → id công trình mới. */
  place: (assetId, lon, lat, xoay = 0) => placeAt({ moHinh: assetId, lon, lat, xoay }),
  placements: () => state.cts.map(ct => ({ ...ct })),
  reload: () => reloadData({ toast: false }),
  /** Số lệnh ghi công trình đã gửi (e2e đếm để kiểm "không ghi thừa"). */
  writes: 0,
  /** Kiểu nền hiện tại ('ve-tinh' | 'so-do') và đổi kiểu (như bấm công tắc). */
  get nen() { return nen; },
  setNen: v => setNen(v),
};
window.saban = saban;

let panel = null, layer = null, library = null, card = null, glb = null;
let loading = false;
let pickBound = false;

// ---------------- dòng trạng thái bản xem công khai ----------------
// Chỉ đọc /api/du-an/<id>/ban-xem: 15 s một lần khi trang hiện, ~1,5 s sau mỗi lệnh ghi thành công (onWriteDone), ngừng khi ẩn/đóng trang.
const banXemEl = $('ban-xem');
function showBanXem(st) {
  const v = banXemText(st);
  banXemEl.hidden = v.hidden;
  banXemEl.textContent = v.text;
  if (v.title) banXemEl.title = v.title; else banXemEl.removeAttribute('title');
  // chi tiết lỗi cho trình đọc màn hình (không cần hover): nút văn bản ẩn khỏi mắt, nối bằng aria-describedby; chỉ textContent
  const moTa = $('ban-xem-mo-ta');
  moTa.textContent = v.title || '';
  if (v.title) banXemEl.setAttribute('aria-describedby', 'ban-xem-mo-ta'); else banXemEl.removeAttribute('aria-describedby');
  if (v.kieu) banXemEl.dataset.kieu = v.kieu; else delete banXemEl.dataset.kieu;
}
const banXem = createBanXemPoller({
  fetchStatus: getTileStatus,
  onStatus: showBanXem,
  isVisible: () => document.visibilityState === 'visible',
});
saban.banXem = banXem;
document.addEventListener('visibilitychange', () => banXem.visibilityChanged());
window.addEventListener('pagehide', () => banXem.stop());
window.addEventListener('pageshow', ev => { if (ev.persisted && state.duAnId) banXem.start(state.duAnId); });
onWriteDone(() => banXem.afterSave());

// ---------------- khung trạng thái + băng báo ----------------
function showStatus(msg, { error = false } = {}) {
  statusMsg.textContent = msg;
  statusEl.classList.toggle('is-error', error);
  statusEl.setAttribute('role', error ? 'alert' : 'status');
  retryBtn.hidden = !error;
  statusEl.hidden = false;
}
function hideStatus() { statusEl.hidden = true; }

let toastTimer = null;
function toast(msg, { error = false } = {}) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.toggle('is-error', error);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 6000);
}

function setPanelOpen(open) {
  app.classList.toggle('panel-closed', !open);
  $('btn-panel').setAttribute('aria-expanded', String(open));
}
/** Màn hẹp chỉ hiện một tấm đáy: 'lot' (thẻ lô) hoặc 'pc' (thẻ công trình). */
function setSheet(which) { app.dataset.sheet = which; }

// ---------------- tab Lô | Thư viện ----------------
const tabs = [$('tab-lo'), $('tab-tv')];
function selectTab(tab, { focus = false } = {}) {
  app.dataset.tab = tab === tabs[1] ? 'tv' : 'lo'; // màn hẹp: tab Thư viện mở thì ẩn tấm đáy (không che lưới mẫu)
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on;
  }
  if (focus) tab.focus();
}
for (const t of tabs) t.addEventListener('click', () => selectTab(t));
$('panel').querySelector('[role=tablist]').addEventListener('keydown', e => {
  const i = tabs.indexOf(document.activeElement);
  if (i < 0) return;
  const to = e.key === 'ArrowRight' ? tabs[(i + 1) % tabs.length] : e.key === 'ArrowLeft' ? tabs[(i + tabs.length - 1) % tabs.length]
    : e.key === 'Home' ? tabs[0] : e.key === 'End' ? tabs[tabs.length - 1] : null;
  if (!to) return;
  e.preventDefault();
  selectTab(to, { focus: true });
});

// ---------------- thanh công cụ ----------------
function paintTools() {
  const placing = !!layer?.isPlacing();
  const a = placing ? layer.placingAsset() : null;
  $('placing').hidden = !placing;
  app.dataset.placing = placing ? '1' : '';
  $('placing-name').textContent = a?.ten || '';
  const sel = !!state.selectedCt && !!layer;
  const mode = layer?.getMode?.() ?? 'translate';
  for (const [id, m] of [['mode-g', 'translate'], ['mode-r', 'rotate']]) {
    const b = $(id);
    b.disabled = !sel;
    b.setAttribute('aria-pressed', String(sel && mode === m));
  }
}
$('placing-x').addEventListener('click', () => stopPlacing());
$('mode-g').addEventListener('click', () => { layer?.setMode('translate'); paintTools(); });
$('mode-r').addEventListener('click', () => { layer?.setMode('rotate'); paintTools(); });

function stopPlacing() {
  layer?.endPlacing();
  state.activeAsset = null;
  library?.setActive(null);
  paintTools();
}

// ---------------- nền: Vệ tinh | Sơ đồ ----------------
// ?nen=so-do|ve-tinh (ưu tiên) > sessionStorage > mặc định 've-tinh': ẢNH VỆ TINH THẬT là mặt đất (chủ dự án: "nền đất và công trình
// tách biệt, theo hình ảnh thực tế"); 'so-do' = nền sáng kiểu bản vẽ quy hoạch. Ảnh do TRÌNH DUYỆT tải từ Esri (imagery.js, nhiều
// tầng, z18 quanh điểm nhìn); không tải được (mất mạng / bị chặn / CORS) → báo một lần, về "Sơ đồ", không ném lỗi.
const NEN_KEY = 'saban.nen';
const NEN_Q = new URLSearchParams(location.search).get('nen');
const validNen = v => (v === 've-tinh' || v === 'so-do' ? v : null);
function initialNen() {
  const q = validNen(NEN_Q);
  if (q) return q;
  try { return validNen(sessionStorage.getItem(NEN_KEY)) || 've-tinh'; } catch { return 've-tinh'; }
}
let nen = initialNen();
let nenWarned = false;
let nenToken = 0;
function paintNen() {
  for (const b of document.querySelectorAll('[data-nen]')) b.setAttribute('aria-pressed', String(b.dataset.nen === nen));
  app.dataset.nen = nen;
}
/** Áp kiểu nền lên cảnh hiện tại (built): nạp/gỡ ảnh vệ tinh, đổi độ đục lô, dòng nguồn ảnh. */
async function applyNen() {
  paintNen();
  const stage = saban.stage, attr = $('nen-attr');
  if (!stage || !built) return;
  const tok = ++nenToken;
  built.setNen(nen);
  if (nen !== 've-tinh') { saban.imagery?.clear(); attr.hidden = true; return; }
  let provider;
  try { provider = await resolveProvider('esri'); } catch { provider = { id: 'esri', ...PROVIDERS.esri }; }
  if (tok !== nenToken || !built) return;
  attr.textContent = provider.attribution;
  attr.hidden = false;
  try {
    saban.imagery.show(provider, built.proj, bboxOf(built.areaRing));
  } catch (e) {
    console.warn('[saban] ảnh vệ tinh', e);
    onNenError();
  }
}
function onNenError() {
  if (nen !== 've-tinh') return;
  if (!nenWarned) { nenWarned = true; toast('Không tải được ảnh vệ tinh (mất mạng hoặc máy chủ ảnh từ chối) — chuyển về nền Sơ đồ.', { error: true }); }
  setNen('so-do', { remember: false });
}
function setNen(v, { remember = true } = {}) {
  const n = validNen(v);
  if (!n) return;
  nen = n;
  if (remember) { try { sessionStorage.setItem(NEN_KEY, n); } catch { /* bỏ qua */ } }
  applyNen();
}
for (const b of document.querySelectorAll('[data-nen]')) b.addEventListener('click', () => setNen(b.dataset.nen));
paintNen();

// ---------------- dữ liệu dẫn xuất ----------------
const ctById = id => state.cts.find(c => c.id === id) || null;
const assetOf = id => (id == null ? undefined : state.assets.get(id));
const lotById = id => state.canh?.lo.find(l => l.id === id) || null;
const lotTitle = id => lotById(id)?.ma || id;

/** id lô (giao ≥ 5 % đáy, lô chính trước) của chỗ đặt ct; mẫu không có bbox → lô chứa điểm đặt. */
function lotsFor(ct) {
  if (!built || !Number.isFinite(ct?.lon) || !Number.isFinite(ct?.lat)) return [];
  const a = assetOf(ct.moHinh);
  if (a && validBbox(a.bbox) && Number.isFinite(a.bbox.x) && Number.isFinite(a.bbox.z)) {
    return lotsOfFootprint(footprintOf(ct, a, built.proj), built.localLots).map(r => r.id);
  }
  const [x, y] = built.proj.toXY(ct.lon, ct.lat);
  const id = lotAt(x, y, built.localLots);
  return id ? [id] : [];
}

let byLotCache = null;
const byLot = () => (byLotCache ??= placementsByLot(state.cts));

function getLotExtras(lotId) {
  const lot = lotById(lotId), ll = built?.localLots.find(l => l.id === lotId);
  const cts = byLot().get(lotId) || [];
  // nhà của bộ dựng: khảo sát luôn tính; xưởng ƯỚC TÍNH chỉ tính khi lô chưa có công trình đặt (đặt rồi thì công trình thay chỗ ước tính)
  const placed = cts.some(ct => assetOf(ct.moHinh)?.loai === 'cong-trinh');
  const extra = built ? built.buildingsInLot(lotId).filter(b => b.source === 'survey' || !placed).map(b => b.rings[0]) : [];
  const density = lot && ll ? densityOf(lot, ll, state.cts, state.assets, built.proj, extra) : null;
  const cho = choDat(state.cts).filter(ct => Array.isArray(ct.lo) && ct.lo.includes(lotId));
  return { cts, density, choDat: cho };
}

function renderOutside() {
  const list = byLot().get('ngoai') || [];
  $('outside-sum').textContent = `Ngoài lô (${list.length})`;
  renderOutsideList($('outside'), list, id => assetOf(id), id => pickPlacementFromList(id));
}

/** Sau mọi thay đổi state.cts / state.assets: vẽ lại cảnh, đếm thư viện, thẻ lô, danh sách ngoài lô, thẻ công trình. */
function afterCtsChange() {
  byLotCache = null;
  layer?.setPlacements(state.cts);
  library?.setCounts(placedCounts(state.cts));
  panel?.refresh();
  renderOutside();
  $('demo-note').hidden = !state.cts.some(c => c?.thuocTinh?.nguon === 'demo-tu-dong');
  if (state.selectedCt) {
    const ct = ctById(state.selectedCt);
    if (ct) {
      card?.show(ct);
      // dời sang lô khác: thẻ lô theo lô chính mới
      const main = ct.lo?.[0] ?? null;
      if (main !== state.selectedLot) selectLot(main);
    }
  }
  paintTools();
}

function replaceCt(ct) {
  const i = state.cts.findIndex(c => c.id === ct.id);
  if (i >= 0) state.cts[i] = ct; else state.cts.push(ct);
}

// ---------------- lỗi ghi ----------------
/** Lỗi ghi: 409 rev cũ → nạp lại; lỗi khác → báo + đưa cảnh về bản máy chủ. Trả lại lỗi để nơi gọi (thẻ) hiện tại chỗ. */
function onWriteError(e) {
  if (e instanceof ApiConflict && e.revHienTai !== undefined) {
    toast('Có người vừa sửa — đã tải lại dữ liệu');
    reloadData({ toast: false });
  } else {
    toast(`Không lưu được: ${e?.message || 'lỗi không rõ'}`, { error: true });
    layer?.setPlacements(state.cts); // đối tượng vừa kéo về chỗ cũ
  }
  return e;
}

// ---------------- lệnh ghi công trình ----------------
let writeGen = 0;              // tăng mỗi khi một lệnh ghi bắt đầu (reloadData so để không áp ảnh chụp cũ hơn lệnh ghi mới)
const inFlight = new Map();    // id công trình → số PATCH đang bay
function beginWrite() { writeGen++; saban.writes++; }

async function placeAt({ moHinh, lon, lat, xoay = 0 }) {
  const asset = assetOf(moHinh);
  const body = { moHinh, lon, lat, xoay: round6(xoay), z: 0, tiLe: 1 };
  if (asset?.ten) body.ten = asset.ten;
  body.lo = lotsFor(body);
  beginWrite();
  const out = await addPlacement(state.duAnId, body);
  replaceCt(out.ct);
  afterCtsChange();
  layer?.select(out.ct.id);
  return out.ct.id;
}

/** Nhân bản (nút trong thẻ): bản sao dời 10 m về Đông. */
async function duplicateCt(id) {
  const ct = ctById(id);
  if (!ct || !built) return null;
  return addBody(nextDuplicate(ct, { dx: 10 }, built.proj));
}

/** Tạo công trình từ thân có sẵn (Ctrl+D của lớp / nút Nhân bản), lo tính lại theo vị trí mới. */
async function addBody(src) {
  const body = { ...src, lo: lotsFor(src) };
  if (body.xoay !== undefined) body.xoay = round6(body.xoay);
  beginWrite();
  const out = await addPlacement(state.duAnId, body);
  replaceCt(out.ct);
  afterCtsChange();
  layer?.select(out.ct.id);
  return out.ct.id;
}

/**
 * Ghi patch cho công trình id. lo tính lại khi vị trí/xoay/tỉ lệ đổi. → ct mới | null (bỏ qua: không đổi thật và không có
 * PATCH nào đang bay cho id này). Đang có PATCH bay thì bản đã xác nhận đã cũ (kéo P0→P1→P0 trước khi P1 trả về): vẫn gửi —
 * hàng ghi của api.js tuần tự hoá nên máy chủ kết thúc ở thao tác cuối của người dùng.
 */
async function writePatch(id, patch) {
  const prev = ctById(id);
  if (!prev) throw new Error('Công trình không còn.');
  const p = { ...patch };
  if (p.xoay !== undefined && Number.isFinite(p.xoay)) p.xoay = round6(p.xoay);
  if (POS_KEYS.some(k => p[k] !== undefined)) p.lo = lotsFor({ ...prev, ...p });
  if (!shouldWrite({ changed: isMeaningfulChange(prev, p), inFlight: inFlight.get(id) || 0 })) return null;
  beginWrite();
  inFlight.set(id, (inFlight.get(id) || 0) + 1);
  try {
    const out = await patchPlacement(state.duAnId, id, p);
    replaceCt(out.ct);
    layer?.update(id, out.ct);
    afterCtsChange();
    return out.ct;
  } finally {
    const n = (inFlight.get(id) || 1) - 1;
    if (n > 0) inFlight.set(id, n); else inFlight.delete(id);
  }
}

async function removeCt(id) {
  beginWrite();
  await deletePlacement(state.duAnId, id);
  state.cts = state.cts.filter(c => c.id !== id);
  if (state.selectedCt === id) layer?.select(null);
  afterCtsChange();
}

// ---------------- nạp lại (409 / đổi thư viện) ----------------
let reloading = null, reloadAgain = false;
/** Chờ hàng ghi rỗi, đọc lại /canh, áp vào lớp/thư viện/bảng; giữ chọn lô/công trình nếu còn. Gọi chồng → chạy thêm một lượt. */
function reloadData({ toast: say = false } = {}) {
  if (reloading) { reloadAgain = true; return reloading; }
  reloading = (async () => {
    try {
      do {
        reloadAgain = false;
        await flushWrites();
        const gen = writeGen;
        const canh = await getCanh(state.duAnId);
        // có lệnh ghi bắt đầu trong lúc đọc: ảnh chụp có thể cũ hơn nó (rev lùi, ghi đè cảnh) — đọc lại sau khi nó xong
        if (gen !== writeGen) { reloadAgain = true; continue; }
        applyData(canh);
      } while (reloadAgain);
      if (say) toast('Có người vừa sửa — đã tải lại dữ liệu');
    } catch (e) {
      toast(`Không tải lại được: ${e?.message || 'lỗi không rõ'}`, { error: true });
    } finally {
      reloading = null;
    }
  })();
  return reloading;
}

function applyData(canh) {
  state.canh = canh;
  saban.canh = canh;
  state.cts = Array.isArray(canh.congTrinh) ? canh.congTrinh : [];
  state.assets = new Map((canh.thuVien || []).map(a => [a.id, a]));
  library?.setAssets(canh.thuVien || []); // cũng mở lại vòng dựng ảnh nền (dừng sau xung đột)
  if (state.activeAsset) {
    const a = assetOf(state.activeAsset.id);
    if (!a) stopPlacing();
    else if (a !== state.activeAsset) refreshActiveAsset(a);
  }
  afterCtsChange();
  if (state.selectedCt && !ctById(state.selectedCt)) layer?.select(null);
  if (state.selectedLot && !lotById(state.selectedLot)) selectLot(null);
}

function refreshActiveAsset(a) {
  const old = state.activeAsset;
  state.activeAsset = a;
  // đổi tệp/bbox/hệ số/tên: dựng lại bóng đặt với mẫu mới (beginPlacing bỏ chọn — giữ lại chọn cũ)
  if (layer?.isPlacing() && (old.file !== a.file || old.heSo !== a.heSo || JSON.stringify(old.bbox) !== JSON.stringify(a.bbox) || old.ten !== a.ten)) {
    const keep = state.selectedCt;
    layer.beginPlacing(a);
    if (keep && ctById(keep)) layer.select(keep);
    library?.setActive(a.id);
  }
  paintTools();
}

// ---------------- chọn ----------------
/** Chọn lô (hoặc bỏ chọn với null): sáng lô trên cảnh, mở thẻ, đánh dấu trong danh sách. */
function select(lotId, { fly = false } = {}) {
  return selectLot(lotId, { fly });
}
function selectLot(lotId, { fly = false } = {}) {
  if (!built) return null;
  const id = lotId && built.lotMeshes.has(lotId) ? lotId : null;
  state.selectedLot = id;
  built.highlight(id);
  panel?.select(id);
  if (id && fly) {
    const ll = built.localLots.find(l => l.id === id);
    saban.stage.flyTo({ x: ll.center[0], y: ll.center[1], dist: Math.max(220, ll.size * 2.4), pitch: 38 });
  }
  return id;
}

/** Sự kiện 'chon' của lớp: đồng bộ thẻ công trình + lô chính của nó. */
function onLayerSelect(id) {
  if ((id ?? null) !== state.selectedCt) $('pc-card').scrollTop = 0; // công trình khác: thẻ cuộn về đầu
  state.selectedCt = id ?? null;
  const ct = id ? ctById(id) : null;
  if (ct) {
    card?.show(ct);
    selectLot(ct.lo?.[0] ?? null);
    setSheet('pc');
  } else {
    card?.show(null);
    setSheet('lot');
  }
  paintTools();
}

function pickPlacementFromList(id) {
  if (!layer || !ctById(id)) return;
  layer.select(id);
  layer.focus(id);
  if (narrow.matches) setPanelOpen(false);
}

/**
 * Công trình khảo sát (khoanh từ ảnh vệ tinh) của dự án: data/du-an/<id>/khao-sat.json qua readCanh → canh.khaoSat;
 * dự án không có tệp: null. Bộ dựng cảnh vẽ chúng đúng hiện trạng (nhiều nhà mỗi lô), trừ lô đã có mô hình GLB đặt sẵn.
 */
function surveyedFor(canh) {
  return canh?.khaoSat ?? null;
}

function noonToday(lat, lon) {
  const d = new Date();
  // 05:00 UTC ≈ 12:00 giờ Việt Nam (UTC+7)
  return { utcMs: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 5, 0), lat, lon, hour: 12 };
}

// ---------------- bấm trên cảnh (một nơi duy nhất) ----------------
function bindPicking(stage) {
  const cv = stage.renderer.domElement;
  let down = null;
  // gắn TRƯỚC tay nắm/lớp công trình: lúc pointerup ở đây lớp chưa phát 'dat', consumedPointer() đã có từ pointerdown
  cv.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, button: e.button, isPrimary: e.isPrimary }; });
  cv.addEventListener('pointerup', e => {
    const d = down;
    down = null;
    if (!built || !isClick(d, { x: e.clientX, y: e.clientY })) return;
    if (layer?.isPlacing()) return;            // (1) lớp tự đặt
    if (layer?.consumedPointer?.()) return;    // (2) bấm trên tay nắm
    const hit = layer?.pickAt(e.clientX, e.clientY);
    // bộ dựng cảnh (World) tự hiện chú thích nhà khi bấm — trúng công trình đặt thì thẻ công trình thay chỗ chú thích
    if (hit) { if (stage.tipEl) stage.tipEl.hidden = true; layer.select(hit); return; } // (3) công trình
    const g = stage.groundAt(e.clientX, e.clientY);
    const lot = g ? lotAt(g.x, g.y, built.localLots) : null;
    layer?.select(null);                       // (4)/(5)
    selectLot(lot);
    setSheet('lot');
  });
}

// ---------------- Esc (một nơi duy nhất) ----------------
const isTyping = t => !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '') || t.isContentEditable === true);
window.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (isTyping(e.target)) return;
  if (layer?.isPlacing()) { stopPlacing(); return; }
  if (state.selectedCt) { layer?.select(null); selectLot(null); return; }
  if (state.selectedLot) selectLot(null);
});
// chế độ tay nắm có thể đổi bằng phím G/R trong lớp: vẽ lại nút sau mỗi phím
window.addEventListener('keyup', () => paintTools());

// ---------------- lắp các phần ----------------
function mountParts(stage) {
  glb ??= createGlbCache();
  saban.glb = glb;
  layer = createPlacementLayer({
    stage, proj: built.proj, glb, getAsset: assetOf,
    handleEscape: false, // Esc định tuyến ở trình nghe chung bên dưới
    minInstances: PAGE_MIN_INSTANCES, // mọi lớp từ 6 chỗ cùng mẫu vẽ instanced (demo: ~10 000 chỗ đặt)
    onChange: ev => {
      switch (ev.kieu) {
        case 'chon': onLayerSelect(ev.id); break;
        // 409 khi đặt: cú bấm đó bị bỏ (báo + nạp lại), thoát chế độ đặt để người dùng thấy cảnh mới rồi chọn mẫu lại
        case 'dat': placeAt(ev).catch(e => { if (e instanceof ApiConflict) stopPlacing(); onWriteError(e); }); break;
        case 'sua': writePatch(ev.id, { lon: ev.lon, lat: ev.lat, z: ev.z, xoay: ev.xoay, tiLe: ev.tiLe })
          // bỏ qua vì không đổi thật (và không lệnh nào đang bay): đưa cảnh về bản đã xác nhận để xoá nhiễu số.
          // Có lệnh đang bay thì KHÔNG đặt lại (bản đã xác nhận đang cũ — sẽ kéo đối tượng về chỗ sai).
          .then(r => { if (!r && !inFlight.get(ev.id)) layer?.setPlacements(state.cts); })
          .catch(onWriteError); break;
        case 'xoa': askDelete(ev.id); break;
        case 'nhan-ban': addBody(ev.body).catch(onWriteError); break;
        case 'huy-dat':
          state.activeAsset = null;
          library?.setActive(null);
          if (ev.loi) toast(`Không đặt được: ${ev.loi}`, { error: true });
          paintTools();
          break;
        default: break;
      }
    },
  });
  saban.layer = layer;

  card = mountPlacementCard($('pc-card'), {
    getAsset: assetOf,
    lotTitle,
    onPatch: (id, patch) => writePatch(id, patch).catch(e => { throw onWriteError(e); }),
    onDelete: id => removeCt(id).catch(e => { throw onWriteError(e); }),
    onDuplicate: id => duplicateCt(id).catch(e => { throw onWriteError(e); }),
    onClose: () => { layer?.select(null); },
    onOpenDetail: ct => { window.open(detailUrl(state.duAnId, ct.id), '_blank', 'noopener'); },
    snapAngle: ct => (built && Number.isFinite(ct?.lon) ? snapAngleToLot(built.proj.toXY(ct.lon, ct.lat), built.localLots) : null),
  });
  saban.card = card;

  panel = mountPanel($('lot-panel'), {
    lots: state.canh.lo,
    loXayDung: state.canh.duAn.loXayDung || [],
    cardEl: $('lot-card'),
    getLotExtras,
    getAsset: assetOf,
    onPickPlacement: id => pickPlacementFromList(id),
    onPick: lotId => {
      layer?.select(null);
      selectLot(lotId, { fly: !!lotId });
      setSheet('lot');
      // màn hẹp: thu bảng để thấy lô; thẻ chi tiết nằm ngoài bảng nên vẫn hiện
      if (lotId && narrow.matches) setPanelOpen(false);
    },
  });
  saban.panel = panel;

  library = mountLibrary($('library'), {
    assets: state.canh.thuVien || [],
    placedCounts: placedCounts(state.cts),
    glb,
    onUse: a => {
      if (a) {
        state.activeAsset = assetOf(a.id) || a;
        layer.beginPlacing(state.activeAsset);
        if (narrow.matches) setPanelOpen(false); // màn hẹp: thu ngăn kéo để bấm được xuống sa bàn
      } else {
        layer.endPlacing();
        state.activeAsset = null;
      }
      paintTools();
    },
    onChanged: list => {
      state.assets = new Map(list.map(a => [a.id, a]));
      const before = state.cts.length;
      state.cts = state.cts.filter(c => state.assets.has(c.moHinh)); // mẫu đã xoá kèm chỗ đặt
      if (state.activeAsset) {
        const a = assetOf(state.activeAsset.id);
        if (!a) stopPlacing(); else refreshActiveAsset(a);
      }
      afterCtsChange();
      // xoá mẫu kèm chỗ đặt đổi cong-trinh.json ngoài hàng ghi của trang (rev cũ): nạp lại cho đồng bộ
      if (state.cts.length !== before) reloadData({ toast: false });
    },
    onConflict: () => { toast('Có người vừa sửa — đã tải lại dữ liệu'); reloadData({ toast: false }); },
    onLayers: ({ visible, locked }) => { layer.setVisibility(visible); layer.setLocked(locked); },
  });
  saban.library = library;
  for (const el of [$('library'), $('pc-card'), $('lot-panel')]) el.setAttribute('data-no-shortcuts', '');
}

/** Delete trên cảnh: mở bước xác nhận Xoá của thẻ công trình (không xoá ngay). */
function askDelete(id) {
  if (state.selectedCt !== id) layer?.select(id);
  setSheet('pc');
  const del = $('pc-card').querySelector('[data-focus-key="del"]');
  if (del && !del.disabled) del.click(); // thẻ chuyển sang "Xoá «…»? [Xoá] [Huỷ]" và đặt tiêu điểm vào nút Xoá
}

function unmountParts() {
  library?.dispose(); library = null;
  card?.dispose(); card = null;
  layer?.dispose(); layer = null;
  panel = null;
  Object.assign(saban, { layer: null, library: null, card: null, panel: null });
  state.selectedCt = null; state.selectedLot = null; state.activeAsset = null;
}

async function resolveProjectId() {
  const q = new URLSearchParams(location.search).get('du-an');
  if (q) return q;
  const list = await listProjects();
  if (!Array.isArray(list) || !list.length) return null;
  return list[0].id;
}

async function load() {
  if (loading) return;
  loading = true;
  saban.ready = false;
  showStatus('Đang tải sa bàn…');
  try {
    if (!saban.stage) {
      // World = bộ dựng cảnh của trang OSM (kiểu nhìn trang Phú Hà): đường vạch kẻ, cây, đèn, xe chạy, dựng dần theo ô
      const tip = document.createElement('div');
      tip.className = 'saban-tip';
      tip.hidden = true;
      host.appendChild(tip);
      saban.stage = new World(host, { labelsEl: host, tipEl: tip, onFrame: () => { built?.updateLabels(); saban.imagery?.update(); } });
      saban.imagery = createImagery(saban.stage);
      saban.imagery.onError = () => onNenError(); // 4 ô ảnh đầu đều lỗi
    }
    if (!pickBound) { bindPicking(saban.stage); pickBound = true; }
    const id = await resolveProjectId();
    if (!id) {
      tenEl.textContent = 'Chưa có dự án';
      showStatus('Chưa có dự án nào. Nhập lớp quy hoạch bằng scripts/saban/import.mjs rồi tải lại trang.', { error: true });
      return;
    }
    await flushWrites(); // rev công trình dùng chung mọi dự án trong api.js: không để lệnh cũ chen vào dữ liệu mới
    const canh = await getCanh(id);
    unmountParts();
    if (built) { built.dispose(); built = null; }
    state.duAnId = id;
    state.canh = canh;
    saban.canh = canh;
    state.cts = Array.isArray(canh.congTrinh) ? canh.congTrinh : [];
    state.assets = new Map((canh.thuVien || []).map(a => [a.id, a]));
    byLotCache = null;
    const ten = canh.duAn?.ten || id;
    tenEl.textContent = ten;
    document.title = `${ten} — Sa bàn`;

    const tB = performance.now();
    built = buildSaban(saban.stage, canh, { surveyed: surveyedFor(canh) });
    saban.timing = { buildMs: Math.round(performance.now() - tB) };
    saban.stage.setTime(noonToday(canh.duAn.goc.lat, canh.duAn.goc.lon));
    saban.exposure = calibrateExposure(saban.stage); // mặt ngang trong nắng = đúng albedo: ảnh/mái không cháy trắng
    applyNen();
    mountParts(saban.stage);
    const tPl = performance.now();
    layer.setPlacements(state.cts);
    saban.timing.setPlacementsMs = performance.now() - tPl;
    $('demo-note').hidden = !state.cts.some(c => c?.thuocTinh?.nguon === 'demo-tu-dong');
    renderOutside();
    setSheet('lot');
    paintTools();
    hideStatus();
    saban.ready = true;
    banXem.start(id);
  } catch (e) {
    console.warn('[saban]', e);
    tenEl.textContent = 'Lỗi';
    showStatus(e?.message || 'Lỗi tải dữ liệu', { error: true });
  } finally {
    loading = false;
  }
}

retryBtn.addEventListener('click', () => load());
$('btn-home').addEventListener('click', () => built?.home());
$('btn-panel').addEventListener('click', () => setPanelOpen(app.classList.contains('panel-closed')));
setPanelOpen(!narrow.matches);
narrow.addEventListener('change', ev => setPanelOpen(!ev.matches));

load();
