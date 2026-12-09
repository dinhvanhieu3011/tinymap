// Dựng cảnh sa bàn bằng BỘ DỰNG CỦA TRANG OSM (World: src/scene/world.js + builders/materials) — cùng kiểu nhìn trang Phú Hà:
// nền sáng, xưởng mái dốc theo lô (planLandUse), đường có vạch kẻ + vỉa hè + nút giao, kênh xanh, cây dọc đường, cột đèn, xe chạy,
// xe đỗ; công trình khảo sát (khoanh từ ảnh, src/assets/songkhoai.json) dựng đúng hiện trạng (mái theo mau_mai, cao theo cao_uoc_m).
// Lô có mô hình GLB "thay lô" (chỗ đặt thuocTinh.thayLo) chỉ trải nền — mô hình do lớp công trình (placement.js) vẽ.
// Phần riêng của sa bàn vẽ thêm trên đó: viền lô mảnh, lô chọn (viền cam + phủ mờ), nhãn mã lô; chọn lô bằng toán (lotAt).
// Toạ độ cục bộ quanh duAn.goc (phép chiếu ellipsoid, proj.js): x Đông, y Bắc (m) → three.js (x, cao, −y).
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { lotToLocal, lotAt } from './lots.js';
import { buildEngineModel, lotsWithModels } from './engine-model.js';
import { pointInPolygon } from '../geo.js';
import { buildSurveyedLotRoads } from './duong-noi-bo-mesh.js';

const EDGE_Y = 0.22;       // viền lô (trên mặt cỏ/sân phẳng của bộ dựng: 0,01–0,03 m)
const LABEL_MIN_PX = 34;
const LABEL_MAX = 80;
const HILITE = '#ff7a45';
const EDGE_COLOR = '#b4ae9f';

/** Tam giác hoá một phần (vành ngoài + lỗ) → đẩy vào pos (đỉnh tam giác, mặt hướng lên). */
function triangulate(part, y, pos) {
  const v2 = p => new THREE.Vector2(p[0], p[1]);
  let tris;
  try { tris = THREE.ShapeUtils.triangulateShape(part[0].map(v2), part.slice(1).map(r => r.map(v2))); } catch { return 0; }
  const all = part.flat();
  for (const t of tris) {
    let [a, b, c] = t.map(i => all[i]);
    if (!a || !b || !c) continue;
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0) [b, c] = [c, b];
    pos.push(a[0], y, -a[1], b[0], y, -b[1], c[0], y, -c[1]);
  }
  return tris.length;
}
function pushRingEdges(ring, y, out) {
  for (let i = 0, n = ring.length; i < n; i++) { const a = ring[i], b = ring[(i + 1) % n]; out.push(a[0], y, -a[1], b[0], y, -b[1]); }
}

/**
 * Dựng sa bàn trên `world` (một World). opts: { surveyed: GeoJSON features khảo sát | null, density, treeDensity, engineBuildings: true = vẽ cả nhà bộ dựng không có GLB (mặc định bỏ) }.
 * Trả { proj, localLots, lotMeshes: Map<lotId, { start, count }>, highlight, updateLabels, home, probe, dispose, areaRing, R,
 *   setNen, getNen, engine (số liệu bộ dựng), footprintsInLot(lotId) → vành đáy nhà của bộ dựng (khảo sát + ước tính) trong lô,
 *   buildingsInLot(lotId) → bản ghi nhà, skipLots }.
 */
export function buildSaban(world, canh, opts = {}) {
  const res = { group: new THREE.Group(), layer: null, objects: [], extra: [] };
  try {
    return construct(world, canh, res, opts);
  } catch (e) {
    release(world, res);
    throw e;
  }
}

function release(world, res) {
  world.model.remove(res.group);
  const mats = new Set();
  for (const o of res.objects) { o.geometry?.dispose(); for (const m of [].concat(o.material || [])) mats.add(m); }
  for (const m of mats) m.dispose();
  for (const x of res.extra) x.dispose();
  res.layer?.remove();
  res.objects = []; res.extra = []; res.layer = null;
  world.clear?.();
}

function construct(world, canh, res, opts) {
  const { duAn, lo: lots = [] } = canh;
  const t0 = performance.now();
  const skipLots = lotsWithModels(canh);
  const M = buildEngineModel(canh, { surveyed: opts.surveyed || null, skipLots, density: opts.density ?? 0.7 });
  const tModel = performance.now() - t0;
  const { proj, areaRing } = M;
  const built = world.setModel({
    // công trình chỉ hiện khi gán lô + file GLB (lớp công trình đặt mẫu): nhà bộ dựng (khảo sát/ước tính), pin mặt trời, xe đỗ KHÔNG vẽ.
    // M.buildings vẫn giữ làm vết chân tham chiếu khi đặt mẫu (footprintsInLot) và cho đường nội bộ.
    areaRing, osm: M.osm, buildings: opts.engineBuildings ? M.buildings : [], pois: [], seed: M.seed,
    treeDensity: opts.treeDensity ?? 0.75, lampsOn: true, keepView: true, trafficProfile: 'industrial',
    groundColor: M.groundColor, yardOk: M.yardOk, siteOk: M.siteOk, treeOk: M.treeOk, solar: opts.engineBuildings ? M.solar : [], parked: opts.engineBuildings ? M.parked : [], extraLamps: M.edgeLamps, proj,
  });
  world.setTrafficOverlay(false);
  const engine = { ...built, buildings: M.buildings.length, survey: M.buildings.filter(b => b.source === 'survey').length, skipLots: skipLots.size, modelMs: Math.round(tModel), setModelMs: Math.round(performance.now() - t0 - tModel) };

  const group = res.group;
  group.name = 'Sa bàn';
  world.model.add(group);
  const add = (obj, name) => { obj.name = name; group.add(obj); res.objects.push(obj); return obj; };

  // ---------- lô → mét cục bộ ----------
  const localLots = lots.map(l => lotToLocal(l, proj));
  let R = 50;
  for (const [x, y] of areaRing) R = Math.max(R, Math.hypot(x, y));

  // nhà của bộ dựng theo lô (tâm nhà trong lô) — cho mật độ và kiểm thử
  const byLot = new Map();
  for (const b of M.buildings) {
    const id = lotAt(b.c[0], b.c[1], localLots);
    if (!id) continue;
    if (!byLot.has(id)) byLot.set(id, []);
    byLot.get(id).push(b);
  }

  // ---------- lô: tam giác (chỉ cho probe + phủ lô chọn) + viền mảnh ----------
  const pos = [], edges = [], lotMeshes = new Map();
  localLots.forEach(ll => {
    const start = pos.length / 3;
    for (const part of ll.rings) {
      triangulate(part, 0.3, pos);
      for (const ring of part) pushRingEdges(ring, EDGE_Y, edges);
    }
    lotMeshes.set(ll.id, { start, count: pos.length / 3 - start });
  });
  const lotPos = new Float32Array(pos);
  const edgeGeo = new THREE.BufferGeometry();
  edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(edges, 3));
  const edgeMat = new THREE.LineBasicMaterial({ color: EDGE_COLOR });
  add(new THREE.LineSegments(edgeGeo, edgeMat), 'Viền lô');

  // ---------- lô chọn: viền cam dày + phủ mờ ----------
  const hiMat = new LineMaterial({ color: HILITE, linewidth: 3, depthTest: false, depthWrite: false, transparent: true });
  const fillMat = new THREE.MeshBasicMaterial({ color: HILITE, transparent: true, opacity: 0.22, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8 });
  res.extra.push(hiMat, fillMat);
  let hiLine = null, hiFill = null, selected = null;
  function highlight(id) {
    if (selected === id) return;
    for (const o of [hiLine, hiFill]) if (o) { group.remove(o); o.geometry.dispose(); }
    hiLine = hiFill = null;
    selected = id && lotMeshes.has(id) ? id : null;
    if (!selected) return;
    const ll = localLots.find(l => l.id === selected);
    const segs = [];
    for (const part of ll.rings) for (const ring of part) pushRingEdges(ring, EDGE_Y + 0.05, segs);
    if (!segs.length) return;
    const g = new LineSegmentsGeometry();
    g.setPositions(segs);
    hiLine = new LineSegments2(g, hiMat);
    hiLine.name = 'Lô chọn';
    hiLine.renderOrder = 6;
    group.add(hiLine);
    const e = lotMeshes.get(selected);
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(lotPos.slice(e.start * 3, (e.start + e.count) * 3), 3));
    hiFill = new THREE.Mesh(fg, fillMat);
    hiFill.name = 'Lô chọn (phủ)';
    hiFill.renderOrder = 5;
    group.add(hiFill);
  }

  // ---------- nhãn mã lô ----------
  const xd = new Set(duAn.loXayDung || []);
  const layer = res.layer = document.createElement('div');
  layer.className = 'saban-labels';
  world.host.appendChild(layer);
  const labels = [];
  localLots.forEach((ll, i) => {
    const lot = lots[i];
    const ma = lot.ma == null ? '' : String(lot.ma);
    if (!xd.has(lot.chiTieu?.phanLop) || !ma || !ll.rings.length) return;
    const el = document.createElement('div');
    el.className = 'saban-label';
    el.textContent = ma;
    el.style.display = 'none';
    layer.appendChild(el);
    labels.push({ el, id: ll.id, pos: new THREE.Vector3(ll.center[0], 0, -ll.center[1]), size: Math.max(1, ll.size), w: ma.length * 7 + 14, shown: false, tx: '' });
  });
  const v = new THREE.Vector3(), sz = new THREE.Vector2();
  function updateLabels() {
    world.renderer.getSize(sz);
    hiMat.resolution.set(sz.x, sz.y);
    if (!labels.length) return;
    const W = world.host.clientWidth, H = world.host.clientHeight;
    const cam = world.camera;
    const fpx = cam.isPerspectiveCamera ? H / (2 * Math.tan((cam.fov * Math.PI) / 360)) : 0;
    const cand = [];
    for (const l of labels) {
      v.copy(l.pos).project(cam);
      if (!(v.z < 1 && v.x > -1 && v.x < 1 && v.y > -1 && v.y < 1)) { l.cand = false; continue; }
      const px = cam.isPerspectiveCamera ? (l.size * fpx) / Math.max(1, cam.position.distanceTo(l.pos)) : (l.size * cam.zoom * H) / (cam.top - cam.bottom);
      l.px = px; l.sx = ((v.x + 1) / 2) * W; l.sy = ((1 - v.y) / 2) * H;
      l.cand = px >= LABEL_MIN_PX || l.id === selected;
      if (l.cand) cand.push(l);
    }
    cand.sort((a, b) => (b.id === selected) - (a.id === selected) || b.px - a.px);
    const placed = [];
    for (const l of cand) {
      const box = [l.sx - l.w / 2, l.sy - 10, l.sx + l.w / 2, l.sy + 10];
      l.cand = placed.length < LABEL_MAX && !placed.some(b => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);
      if (l.cand) placed.push(box);
    }
    for (const l of labels) {
      if (l.cand !== l.shown) { l.el.style.display = l.cand ? '' : 'none'; l.shown = l.cand; }
      if (l.cand) {
        const tx = `translate(${l.sx.toFixed(1)}px, ${l.sy.toFixed(1)}px) translate(-50%, -50%)`;
        if (tx !== l.tx) { l.el.style.transform = tx; l.tx = tx; }
        l.el.classList.toggle('is-sel', l.id === selected);
      }
    }
  }

  // ---------- toàn cảnh: 3/4 từ phía Nam lệch Tây 20°, nghiêng 50°, cả khu lọt 92 % khung ----------
  const homePts = localLots.flatMap(l => l.rings.map(p => p[0]).flat());
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (const [x, y] of homePts) { if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
  function home() {
    world.resetView();
    const cam = world.camera;
    if (!cam.isPerspectiveCamera) return;
    const pitch = 50 * Math.PI / 180, az = -20 * Math.PI / 180;
    const cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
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
    let lo = world.controls.minDistance, hi = Math.max(lo * 2, world.controls.maxDistance);
    for (let k = 0; k < 30; k++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
    world.controls.target.set(cx, 0, -cy);
    place(hi);
    world.controls.update();
  }
  home();

  // ---------- nền: 've-tinh' (mặc định: ảnh Esri LÀ mặt đất — main.js nạp) | 'so-do' (nền sáng kiểu bản vẽ, không ảnh) ----------
  // Vệ tinh: ẩn khối nền sáng (mặt + hông) và mọi mảng phẳng của bộ dựng (cỏ, sân, bãi đỗ ước tính, mặt đất khảo sát) — chúng phủ
  // lên ảnh thật; giữ đường + mặt nước (theo SHP), nhà, cây, đèn, rào. Viền lô mảnh, trắng mờ (đọc được trên ảnh).
  let nenMode = 'so-do';
  const flatOnes = () => world.model.children.filter(o => o.name === 'Nền' || o.name === 'Mảng xanh');
  // đường nội bộ lô CÓ khảo sát (duong-noi-bo-mesh.js): chỉ nền Sơ đồ (ảnh vệ tinh đã có đường thật); dựng lười lần đầu cần
  let noiBo = null;
  const ensureNoiBo = () => {
    if (noiBo || !opts.surveyed?.length) return noiBo;
    noiBo = buildSurveyedLotRoads({ M, canh, localLots, surveyed: opts.surveyed });
    engine.noiBo = { ms: noiBo.ms, lots: noiBo.mesh?.userData.lots || [] };
    if (noiBo.mesh) add(noiBo.mesh, 'Đường nội bộ');
    return noiBo;
  };
  const setNen = mode => {
    nenMode = mode === 've-tinh' ? 've-tinh' : 'so-do';
    const sat = nenMode === 've-tinh';
    if (!sat) ensureNoiBo();
    if (noiBo?.mesh) noiBo.mesh.visible = !sat;
    for (const o of flatOnes()) o.visible = !sat;
    edgeMat.color.set(sat ? '#ffffff' : EDGE_COLOR);
    edgeMat.transparent = sat;
    edgeMat.opacity = sat ? 0.45 : 1;
    edgeMat.needsUpdate = true;
    return nenMode;
  };

  function dispose() {
    highlight(null);
    release(world, res);
  }

  /** Móc kiểm thử (tests/e2e/saban.mjs): vẽ RIÊNG lô lotId trắng trên nền đen, đọc điểm ảnh tại [[x, y]…] → [[r, g, b, a]…]. */
  function probe(lotId, points) {
    const e = lotMeshes.get(lotId);
    if (!e || !e.count) return points.map(() => [0, 0, 0, 0]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(lotPos.slice(e.start * 3, (e.start + e.count) * 3), 3));
    const m = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, fog: false, toneMapped: false });
    const sc = new THREE.Scene();
    sc.add(new THREE.Mesh(g, m));
    const r = world.renderer, gl = r.getContext(), cv = r.domElement, rect = cv.getBoundingClientRect();
    const clear = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha();
    r.setClearColor(0x000000, 0);
    r.render(sc, world.camera);
    const out = points.map(([x, y]) => {
      const px = new Uint8Array(4);
      gl.readPixels(Math.floor(((x - rect.left) * cv.width) / rect.width), Math.floor(cv.height - ((y - rect.top) * cv.height) / rect.height), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return [...px];
    });
    r.setClearColor(clear, alpha);
    g.dispose(); m.dispose();
    return out;
  }

  const buildingsInLot = id => byLot.get(id) || [];
  /** Đáy nhà bộ dựng trong lô (vành ngoài) — mật độ trên thẻ lô cộng thêm phần này. */
  const footprintsInLot = id => buildingsInLot(id).map(b => b.rings[0]);
  const inLot = (id, x, y) => { const ll = localLots.find(l => l.id === id); return !!ll && ll.rings.some(p => pointInPolygon(x, y, p)); };

  return {
    proj, localLots, lotMeshes, highlight, updateLabels, home, probe, dispose, areaRing, R, setNen, getNen: () => nenMode,
    engine, skipLots, buildingsInLot, footprintsInLot, inLot, model: M,
  };
}
