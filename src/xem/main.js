// Trang xem (chỉ đọc) — spec 5.6: 3D Tiles đã công bố + Stage của trang sửa (ánh sáng theo giờ, trời, sương, mưa) + ảnh vệ tinh
// (imagery.js) + xe chạy (Traffic từ mang-duong.json). Không gọi /api/…, không dựng engine, không import mã chế độ sửa.
//   xem.html?du-an=<id>[&khoa=<khoá ≥ 32 ký tự>][&nen=ve-tinh|so-do]
// Tile được đặt về hệ cục bộ của cảnh (frame.js) nên dùng chung camera, Stage, imagery. Ba bộ nạp TilesRenderer (chung bộ đệm
// LRU / hàng tải mặc định của thư viện): `tat-ca` (đường-nước, nhà, cây-đèn, công trình), `lo` (viền lô + bấm chọn lô), `mat-phang`
// (chỉ nền Sơ đồ). Mỗi tile nạp xong: adoptScene gắn lại vật liệu vá shader dùng chung (cửa sổ, vạch đường, sóng nước, đèn đêm).
import './xem.css';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { TilesRenderer } from '3d-tiles-renderer/three';
import { GLTFExtensionsPlugin } from '3d-tiles-renderer/three/plugins';
import { Stage } from '../scene/stage.js';
import { Traffic } from '../scene/traffic.js';
import { PROVIDERS, resolveProvider } from '../scene/basemap.js';
import { createImagery } from '../saban/imagery.js';
import { makeEllipsoidProjection } from '../saban/proj.js';
import { calibrateExposure } from '../saban/exposure.js';
import { sceneFromGoc, sceneFromEcef, enuToEcefMatrix, heightOf, placeGroup } from './frame.js';
import { makeMats, adoptScene, openMask } from './adopt.js';
import { featureOf, cardOf, boundaryEdges, featureTriangles } from './features.js';
import { bboxOfVung, areaRingOf, radiusOf } from './vung.js';
import { hashSeed } from '../geo.js';

const $ = id => document.getElementById(id);
const host = $('stage');
const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;      // = server/store.mjs ID_RE; 'k' là tiền tố khoá
const KHOA_RE = /^[A-Za-z0-9_-]{32,256}$/;
const LOP_RE = /\/(duong-nuoc|nha|cay-den|cong-trinh|mat-phang|lo)\/tileset\.json$/;
const EDGE_SODO = '#b4ae9f', HILITE = '#ff7a45';
const EDGE_Y = 0.07; // viền lô cao hơn mặt lô (0,15 m) → 0,22 m như trang sửa

// Thiết lập bộ nạp (xem báo cáo task 11). errorTarget 24 px: lá chi tiết (cột đèn, nửa số cây, xe đỗ, chi tiết nhà; cha
// geometricError 28 m) nạp khi cách camera ≲ 1,6 km ở màn 860 px — gần bằng ngưỡng 'nhìn gần' của trang sửa (_lodChunk ≥ 900 m,
// ô 700 m → 1,8 km); mặc định 16 px nạp tới ~2,5 km, gấp đôi dữ liệu so với trang sửa thấy.
// 2026-12-09: chủ dự án muốn thấy chi tiết ngay từ lúc vào (toàn cảnh) → 1 px: mọi ô đều nạp tới mức chi tiết nhất (cả khu nhỏ vài chục MB).
const ERROR_TARGET = 1;

const xem = {
  ready: false, error: null, nen: null, duAn: null, rev: null,
  stage: null, imagery: null, tiles: {}, traffic: null, areaRing: null,
  /** performance.now() (ms từ lúc điều hướng) của khung hình đầu có ≥ 1 ô nhà đang hiện. */
  firstBuildingFrame: null,
  frame: null, frameCheck: null, picked: null,
  stats() {
    const out = {};
    for (const [k, t] of Object.entries(this.tiles)) if (t) out[k] = { ...t.stats, loadProgress: t.loadProgress, visibleTiles: t.visibleTiles.size };
    return out;
  },
};
window.xem = xem;

// ---------------- khung trạng thái, băng báo, dòng trạng thái ----------------
function showStatus(msg, { error = false } = {}) {
  $('status-msg').textContent = msg;
  $('status').classList.toggle('is-error', error);
  $('status').setAttribute('role', error ? 'alert' : 'status');
  $('status').hidden = false;
}
let toastTimer = null;
function toast(msg, { error = false } = {}) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.toggle('is-error', error);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 6000);
}
const two = n => String(n).padStart(2, '0');
function fmtDate(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${two(d.getHours())}:${two(d.getMinutes())} ${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()}`;
}

// ---------------- tham số địa chỉ (khoá: đọc một lần rồi xoá khỏi thanh địa chỉ, không ghi ra đâu) ----------------
function readParams() {
  const u = new URL(location.href);
  const duAn = u.searchParams.get('du-an');
  const khoa = u.searchParams.get('khoa');
  const nen = u.searchParams.get('nen');
  if (khoa !== null) {
    u.searchParams.delete('khoa');
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  }
  return { duAn, khoa, nen: nen === 'so-do' || nen === 've-tinh' ? nen : 've-tinh' };
}

class NotFound extends Error {}
/** GET JSON; 404 → NotFound; thông báo lỗi không chứa đường dẫn (có thể mang khoá). */
async function getJson(url) {
  let r;
  try { r = await fetch(url, { credentials: 'omit' }); } catch { throw new Error('mất kết nối tới máy chủ'); }
  if (r.status === 404) throw new NotFound();
  if (!r.ok) throw new Error(`máy chủ trả ${r.status}`);
  return r.json();
}

/** Bộ nạp tile: lỗi HTTP ném Error không kèm đường dẫn (thư viện in lỗi tileset gốc kèm URL — có thể mang khoá). */
// Thứ tự tải: ô lớp cay-den (cây, đèn, xe đỗ — Sông Khoai: 2,2 MB ở mức xa, gấp 5 lần nhà + đường + công trình cộng lại) chờ tới
// khung hình đầu có nhà (hoặc tối đa DEFER_MS), để băng thông đầu dành cho nhà, đường, nước, công trình. Không đổi dữ liệu.
const DEFER_MS = 0; // chi tiết ngay từ đầu: không chờ nhà rồi mới tải cây/đèn
let releaseDeferred = null;
const deferred = new Promise(r => { releaseDeferred = r; });
setTimeout(() => releaseDeferred(), DEFER_MS);
const waitDeferred = signal => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(new DOMException('huỷ', 'AbortError')); return; }
  const onAbort = () => reject(new DOMException('huỷ', 'AbortError'));
  signal?.addEventListener('abort', onAbort, { once: true });
  deferred.then(() => { signal?.removeEventListener('abort', onAbort); resolve(); });
});
// Khoá không nằm trong rootURL của TilesRenderer (đọc được qua window.xem.tiles, có trong sự kiện load-error của thư viện): dựng
// bằng chỗ giữ `<khoa>`, chỉ thay bằng khoá thật ngay trước khi tải (preprocessURL).
const KHOA_HOLDER = '<khoa>';
let khoaThat = null;
const FETCH_PLUGIN = () => ({
  name: 'XEM_FETCH',
  preprocessURL: url => (khoaThat && typeof url === 'string' ? url.replace(`/3d/k/${KHOA_HOLDER}/`, `/3d/k/${encodeURIComponent(khoaThat)}/`) : url),
  fetchData: async (url, opts) => {
    if (/\/cay-den\/[^/]+\.glb$/.test(String(url))) await waitDeferred(opts?.signal);
    const r = await fetch(url, { ...opts, credentials: 'omit' });
    if (!r.ok) throw new Error(`tile: máy chủ trả ${r.status}`);
    return r;
  },
});

// ---------------- nạp ----------------
const mats = makeMats();
let stage = null, imagery = null, groupMatrix = null, base = '', meta = null, provider = null;
let lotEdgeMat = null, hiFillMat = null, hiLineMat = null, hilite = null;
let homePts = [];
const pending = { building: false };

function makeTiles(lop, { metadata = true } = {}) {
  const t = new TilesRenderer(`${khoaThat ? `/3d/k/${KHOA_HOLDER}/${encodeURIComponent(xem.duAn)}` : base}/${lop}/tileset.json`);
  t.registerPlugin(FETCH_PLUGIN());
  // autoDispose: false — không có DRACO/KTX2 (bản 0.5.4 gọi dispose() trên loader null khi gỡ plugin)
  t.registerPlugin(new GLTFExtensionsPlugin({ meshoptDecoder: MeshoptDecoder, metadata, rtc: false, autoDispose: false }));
  t.errorTarget = ERROR_TARGET;
  t.setCamera(stage.camera);
  t.setResolutionFromRenderer(stage.camera, stage.renderer);
  placeGroup(t.group, groupMatrix);
  t.group.name = `_3dtiles-${lop}`;
  t.addEventListener('load-model', ({ scene }) => {
    adoptScene(scene, mats);
    if (lop === 'lo') adoptLots(scene);
  });
  t.addEventListener('dispose-model', ({ scene }) => {
    scene.traverse(o => {
      if (o.isInstancedMesh) o.dispose(); // instanceMatrix/instanceColor trên GPU
      if (o.userData.xemOwned) o.geometry.dispose();
    });
  });
  t.addEventListener('load-tileset', ({ tileset, url }) => onTileset(tileset, url));
  t.addEventListener('load-error', ({ tile }) => {
    if (tile) return;
    // gốc tileset hỏng: tat-ca là bắt buộc; lớp phụ (lo, mat-phang) chỉ tắt tính năng của nó
    if (lop === 'tat-ca') failLoad(new Error('không nạp được tileset'));
    else degrade([lop], { dispose: true });
  });
  if (lop === 'tat-ca') {
    t.addEventListener('tile-visibility-change', ({ scene, visible }) => {
      if (!visible || xem.firstBuildingFrame != null) return;
      let has = false;
      scene.traverse(o => { if (o.material === mats.nha) has = true; });
      if (has) pending.building = true;
    });
    t.addEventListener('tiles-load-end', () => afterFirstFrame());
  }
  stage.scene.add(t.group);
  return t;
}

/** Lô: mặt chỉ để bấm chọn (không vẽ), viền vẽ bằng LineSegments cùng hệ với mặt. */
function adoptLots(scene) {
  const add = [];
  scene.traverse(o => {
    if (!o.isMesh || o.material?.name !== 'lo') return;
    o.visible = false; // Raycaster không xét visible: vẫn bấm được
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(boundaryEdges(o.geometry), 3));
    const line = new THREE.LineSegments(g, lotEdgeMat);
    line.name = '_vien-lo';
    line.userData.xemOwned = true;
    line.raycast = () => {};
    line.matrixAutoUpdate = false;
    line.matrix.copy(o.matrix).premultiply(new THREE.Matrix4().makeTranslation(0, EDGE_Y, 0));
    add.push([o.parent, line]);
  });
  for (const [p, l] of add) p.add(l);
}

/** Tileset ngoài vừa nạp: kiểm transform gốc khớp meta (không thì đặt lại nhóm theo transform thật); duong-nuoc → vùng xe chạy. */
function onTileset(tileset, url) {
  const lop = LOP_RE.exec(String(url).split('?')[0])?.[1];
  const tr = tileset?.root?.transform;
  if (lop && Array.isArray(tr) && tr.length === 16) {
    const want = enuToEcefMatrix(meta.goc.lon, meta.goc.lat, heightOf(meta.caoDo)).elements;
    const diff = Math.max(...tr.map((v, i) => Math.abs(v - want[i]) / (i >= 12 && i < 15 ? 1e3 : 1)));
    xem.frameCheck = { lop, maxDiff: diff, ok: diff < 1e-6 };
    if (diff >= 1e-6) {
      groupMatrix = sceneFromEcef(tr);
      xem.frame = groupMatrix.toArray();
      for (const t of Object.values(xem.tiles)) if (t) placeGroup(t.group, groupMatrix);
    }
  }
  if (lop === 'duong-nuoc' && !xem.areaRing) {
    xem.areaRing = areaRingOf(tileset, bboxOfVung(meta.vung, meta.goc));
    stage.setBounds(radiusOf(xem.areaRing));
    maybeTraffic();
  }
}

let network = null, networkAsked = false;
function maybeTraffic() {
  if (xem.traffic || !network || !xem.areaRing) return;
  const seed = hashSeed('saban:' + xem.duAn); // = engine-model.js (seed của bộ dựng cảnh)
  const tr = new Traffic(network, xem.areaRing, seed, 'industrial');
  tr.group.name = '_vehicles';
  stage.scene.add(tr.group);
  xem.traffic = tr;
  trafficHour = null;
  applyHour();
}

/** Sau khung hình đầu có nhà (hoặc khi tat-ca nạp xong): mới tải lớp lô và mạng đường — không tranh băng thông khung đầu. */
let afterDone = false;
function afterFirstFrame() {
  if (afterDone || !meta) return;
  afterDone = true;
  releaseDeferred();
  if (!xem.tiles.lo && layerOk('lo')) xem.tiles.lo = makeTiles('lo');
  if (!networkAsked) {
    networkAsked = true;
    getJson(`${base}/mang-duong.json`).then(n => { network = Array.isArray(n) ? n : []; maybeTraffic(); })
      .catch(() => toast('Không tải được mạng đường — tắt xe chạy.', { error: true }));
  }
}

// ---------------- lớp phụ không đọc được (khoá/quyền công khai thiếu lớp, hoặc gốc lớp hỏng) ----------------
// meta.json của máy chủ chỉ liệt kê lớp người gọi đọc được (routes-3d.mjs). lo, mat-phang không thuộc tat-ca: thiếu thì trang vẫn
// chạy, chỉ tắt viền + chọn lô (lo) hoặc nền Sơ đồ (mat-phang). Thông báo không bao giờ chứa khoá.
const TEN_LOP = { lo: 'lô đất', 'mat-phang': 'mặt phẳng (nền Sơ đồ)' };
xem.degraded = [];
const layerOk = lop => !!meta?.layers?.[lop] && !xem.degraded.includes(lop);
function degrade(lops, { dispose = false } = {}) {
  const fresh = lops.filter(l => !xem.degraded.includes(l));
  if (!fresh.length) return;
  xem.degraded.push(...fresh);
  for (const l of fresh) {
    const t = xem.tiles[l];
    if (dispose && t) { stage.scene.remove(t.group); queueMicrotask(() => t.dispose()); }
    if (t !== undefined) xem.tiles[l] = null;
  }
  if (fresh.includes('lo')) { clearHilite(); if (xem.picked?.cls === 'lo') { xem.picked = null; showCard(null); } }
  if (fresh.includes('mat-phang')) {
    const b = document.querySelector('[data-nen="so-do"]');
    b.disabled = true;
    b.title = 'Không có quyền xem lớp mặt phẳng';
    if (xem.nen === 'so-do') setNen('ve-tinh');
  }
  const ai = khoaThat ? 'Khóa này' : 'Bản xem công khai';
  toast(`${ai} không có quyền xem lớp ${fresh.map(l => TEN_LOP[l]).join(', ')} — ${fresh.map(l => (l === 'lo' ? 'tắt viền và chọn lô' : 'tắt nền Sơ đồ')).join(', ')}.`);
}

function failLoad(e) {
  if (xem.error) return;
  xem.error = e instanceof NotFound ? 'khong-thay' : (e?.message || 'lỗi');
  showStatus(e instanceof NotFound ? 'Không tìm thấy dự án hoặc không có quyền xem.' : `Không tải được bản xem: ${e?.message || 'lỗi không rõ'}`, { error: true });
  $('ten-du-an').textContent = 'Lỗi';
}

// ---------------- giờ trong ngày ----------------
let hour = 12, trafficHour = null;
function timeAt(h) {
  const d = new Date();
  // giờ Việt Nam = UTC+7 (như noonToday của trang sửa: 05:00 UTC = 12:00)
  return { utcMs: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0) + (h - 7) * 3600e3, lat: meta.goc.lat, lon: meta.goc.lon, hour: h };
}
function applyHour() {
  if (!stage || !meta) return;
  stage.setTime(timeAt(hour));
  if (xem.traffic && (trafficHour == null || Math.abs(trafficHour - hour) > 0.08)) { trafficHour = hour; xem.traffic.setHour(hour); }
  $('gio-v').textContent = `${two(Math.floor(hour) % 24)}:${two(Math.round((hour % 1) * 60))}`;
}
$('gio').addEventListener('input', e => { hour = Number(e.target.value); applyHour(); });

// ---------------- nền: Vệ tinh | Sơ đồ ----------------
let nenWarned = false, nenToken = 0;
function paintNen() {
  for (const b of document.querySelectorAll('[data-nen]')) b.setAttribute('aria-pressed', String(b.dataset.nen === xem.nen));
}
async function setNen(v) {
  if (v !== 've-tinh' && v !== 'so-do') return;
  if (v === 'so-do' && meta && !layerOk('mat-phang')) return; // nút đã tắt (degrade)
  xem.nen = v;
  paintNen();
  if (!stage || !meta) return;
  const tok = ++nenToken;
  const sat = v === 've-tinh';
  lotEdgeMat.color.set(sat ? '#ffffff' : EDGE_SODO);
  lotEdgeMat.transparent = sat;
  lotEdgeMat.opacity = sat ? 0.45 : 1;
  lotEdgeMat.needsUpdate = true;
  if (!sat) {
    imagery.clear();
    $('nen-attr').hidden = true;
    if (!xem.tiles['mat-phang']) xem.tiles['mat-phang'] = makeTiles('mat-phang', { metadata: false });
    return;
  }
  if (xem.tiles['mat-phang']) {
    const t = xem.tiles['mat-phang'];
    stage.scene.remove(t.group);
    t.dispose();
    xem.tiles['mat-phang'] = null;
  }
  try { provider ??= await resolveProvider('esri'); } catch { provider = { id: 'esri', ...PROVIDERS.esri }; }
  if (tok !== nenToken) return;
  $('nen-attr').textContent = provider.attribution;
  $('nen-attr').hidden = false;
  imagery.show(provider, makeEllipsoidProjection(meta.goc.lat, meta.goc.lon), bboxOfVung(meta.vung, meta.goc));
}
function onNenError() {
  if (xem.nen !== 've-tinh') return;
  const soDo = layerOk('mat-phang');
  if (!nenWarned) { nenWarned = true; toast(`Không tải được ảnh vệ tinh (mất mạng hoặc máy chủ ảnh từ chối)${soDo ? ' — chuyển về nền Sơ đồ' : ''}.`, { error: true }); }
  if (soDo) setNen('so-do');
}
for (const b of document.querySelectorAll('[data-nen]')) b.addEventListener('click', () => setNen(b.dataset.nen));
xem.setNen = setNen;

// ---------------- toàn cảnh: như built.home() của trang sửa (3/4 từ Nam lệch Tây 20°, nghiêng 50°, khu lọt 92 % khung) ----------------
function home() {
  stage.resetView();
  const cam = stage.camera;
  if (!cam.isPerspectiveCamera || !homePts.length) return;
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (const [x, y] of homePts) { bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); by0 = Math.min(by0, y); by1 = Math.max(by1, y); }
  const pitch = 50 * Math.PI / 180, az = -20 * Math.PI / 180, cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
  const place = d => {
    const hd = d * Math.sin(pitch);
    cam.position.set(cx + hd * Math.sin(az), d * Math.cos(pitch), -cy + hd * Math.cos(az));
    cam.lookAt(cx, 0, -cy);
    cam.updateMatrixWorld();
  };
  const pv = new THREE.Vector3();
  const fits = d => {
    place(d);
    for (const [x, y] of homePts) { pv.set(x, 0, -y).project(cam); if (pv.z >= 1 || Math.abs(pv.x) > 0.92 || Math.abs(pv.y) > 0.92) return false; }
    return true;
  };
  let lo = stage.controls.minDistance, hi = Math.max(lo * 2, stage.controls.maxDistance);
  for (let k = 0; k < 30; k++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
  stage.controls.target.set(cx, 0, -cy);
  place(hi);
  stage.controls.update();
}
$('btn-home').addEventListener('click', () => stage && home());
xem.home = () => home();

// ---------------- bấm chọn: nhà / công trình (tat-ca) trước, rồi lô ----------------
function showCard(c) {
  if (!c) { $('card').hidden = true; return; }
  $('card-t').textContent = c.title;
  const dl = $('card-dl');
  dl.replaceChildren();
  for (const [k, v] of c.lines) {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    dl.append(dt, dd);
  }
  $('card').hidden = false;
}
function clearHilite() {
  if (!hilite) return;
  stage.scene.remove(hilite);
  hilite.traverse(o => o.geometry?.dispose());
  hilite = null;
}
function hiliteLot(hit, id) {
  clearHilite();
  const mesh = hit.object;
  const tris = featureTriangles(mesh.geometry, id);
  if (!tris.length) return;
  const fill = new THREE.BufferGeometry();
  fill.setAttribute('position', new THREE.BufferAttribute(tris, 3));
  const line = new THREE.BufferGeometry();
  line.setAttribute('position', new THREE.BufferAttribute(boundaryEdges(fill), 3));
  const g = new THREE.Group();
  g.name = '_lo-chon';
  g.matrixAutoUpdate = false;
  mesh.updateWorldMatrix(true, false);
  g.matrix.copy(mesh.matrixWorld).premultiply(new THREE.Matrix4().makeTranslation(0, EDGE_Y + 0.05, 0));
  const f = new THREE.Mesh(fill, hiFillMat); f.renderOrder = 5;
  const l = new THREE.LineSegments(line, hiLineMat); l.renderOrder = 6;
  g.add(f, l);
  stage.scene.add(g);
  hilite = g;
}
function pick(clientX, clientY) {
  const ray = stage._ray(clientX, clientY);
  const all = xem.tiles['tat-ca'];
  const h1 = all ? ray.intersectObject(all.group, true)[0] : null;
  const f1 = featureOf(h1);
  if (f1 && f1.cls !== 'lo') {
    clearHilite();
    xem.picked = f1;
    showCard(cardOf(f1));
    return;
  }
  const lo = xem.tiles.lo;
  const h2 = lo ? ray.intersectObject(lo.group, true)[0] : null;
  const f2 = featureOf(h2);
  if (f2 && (!h1 || h2.distance <= h1.distance + 1)) {
    xem.picked = f2;
    hiliteLot(h2, f2.id);
    showCard(cardOf(f2));
    return;
  }
  xem.picked = null;
  clearHilite();
  showCard(null);
}
function bindPicking() {
  const cv = stage.renderer.domElement;
  let down = null;
  cv.addEventListener('pointerdown', e => { down = e.button === 0 && e.isPrimary ? [e.clientX, e.clientY] : null; });
  cv.addEventListener('pointerup', e => {
    const d = down;
    down = null;
    if (!d || Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 4) return;
    pick(e.clientX, e.clientY);
  });
}
$('card-x').addEventListener('click', () => { xem.picked = null; clearHilite(); showCard(null); });
window.addEventListener('keydown', e => { if (e.key === 'Escape') { xem.picked = null; clearHilite(); showCard(null); } });
xem.pick = pick;

// ---------------- vòng khung hình ----------------
let lineAcc = 0;
function tick(dt) {
  stage.camera.updateMatrixWorld();
  for (const t of Object.values(xem.tiles)) {
    if (!t) continue;
    t.setResolutionFromRenderer(stage.camera, stage.renderer);
    t.update();
  }
  xem.traffic?.update(dt);
}
function onFrame(dt) {
  imagery?.update();
  if (pending.building && xem.firstBuildingFrame == null) {
    xem.firstBuildingFrame = performance.now();
    pending.building = false;
    afterFirstFrame();
  }
  lineAcc += dt;
  if (lineAcc > 0.5 && meta) {
    lineAcc = 0;
    const t = xem.tiles['tat-ca'];
    const loading = t && t.loadProgress < 1 ? ` · đang tải ${Math.round(t.loadProgress * 100)} %` : '';
    $('line').textContent = `Bản v${meta.rev} · dựng lúc ${fmtDate(meta.ngayDung)}${loading}`;
  }
}

async function load() {
  const p = readParams();
  xem.nen = p.nen;
  paintNen();
  if (!p.duAn || !ID_RE.test(p.duAn) || p.duAn === 'k') { failLoad(new Error('thiếu hoặc sai mã dự án (?du-an=…)')); return; }
  if (p.khoa !== null && !KHOA_RE.test(p.khoa)) { failLoad(new Error('khoá xem không hợp lệ')); return; }
  xem.duAn = p.duAn;
  khoaThat = p.khoa;
  base =p.khoa ? `/3d/k/${encodeURIComponent(p.khoa)}/${encodeURIComponent(p.duAn)}` : `/3d/${encodeURIComponent(p.duAn)}`;
  $('ten-du-an').textContent = p.duAn;
  document.title = `${p.duAn} — Sa bàn 3D`;
  try {
    meta = await getJson(`${base}/meta.json`);
    if (!meta?.goc || !meta?.vung || !Number.isInteger(meta.rev)) throw new Error('meta.json thiếu goc/vung/rev');
  } catch (e) {
    failLoad(e);
    return;
  }
  xem.rev = meta.rev;

  openMask();
  stage = new Stage(host, { onFrame });
  stage.tick = tick;
  xem.stage = stage;
  imagery = createImagery(stage);
  imagery.onError = () => onNenError();
  xem.imagery = imagery;
  lotEdgeMat = new THREE.LineBasicMaterial({ color: EDGE_SODO });
  hiFillMat = new THREE.MeshBasicMaterial({ color: HILITE, transparent: true, opacity: 0.22, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8, side: THREE.DoubleSide });
  hiLineMat = new THREE.LineBasicMaterial({ color: HILITE, depthTest: false, depthWrite: false, transparent: true });

  // khung: bán kính theo hộp vùng (thay bằng vùng xe chạy khi lớp duong-nuoc nạp), toàn cảnh theo hộp lô
  const bb = bboxOfVung(meta.vung, meta.goc);
  stage.setBounds(radiusOf([[bb[0], bb[1]], [bb[2], bb[1]], [bb[2], bb[3]], [bb[0], bb[3]]]));
  const lb = meta.layers?.lo?.box;
  homePts = lb ? [[lb.min[0], -lb.max[2]], [lb.max[0], -lb.min[2]]] : [[bb[0], bb[1]], [bb[2], bb[3]]];
  home();
  stage.setTime(timeAt(hour));
  xem.exposure = calibrateExposure(stage); // như trang sửa: mặt ngang trong nắng = đúng albedo (đo một lần, lúc trưa)
  applyHour();

  groupMatrix = sceneFromGoc(meta.goc, heightOf(meta.caoDo));
  xem.frame = groupMatrix.toArray();
  xem.tiles['tat-ca'] = makeTiles('tat-ca');
  const thieu = ['lo', 'mat-phang'].filter(l => !meta.layers?.[l]);
  if (thieu.length) degrade(thieu);
  setNen(xem.nen === 'so-do' && !layerOk('mat-phang') ? 've-tinh' : xem.nen);
  bindPicking();
  $('status').hidden = true;
  xem.ready = true;
}

load().catch(e => failLoad(e));
