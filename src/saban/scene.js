// Dựng cảnh sa bàn trên Stage: nền khu (ranh), đường, mặt nước, lô phẳng tô màu theo loại đất, viền, nhãn mã lô.
// Toạ độ cục bộ quanh duAn.goc (phép chiếu ellipsoid WGS84, src/saban/proj.js): x Đông, y Bắc (m) → three.js (x, cao, −y).
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { ensureCCW, cleanRing, ringArea } from '../geo.js';
import { makeEllipsoidProjection } from './proj.js';
import { makeMask, roadMaterial, waterMaterial } from '../scene/materials.js';
import { buildGround, buildRoads, buildWater } from '../scene/builders.js';
import { roadsFromLines } from '../landuse.js';
import { lotToLocal } from './lots.js';

const LOT_Y = 0.06;        // mặt lô
const EDGE_Y = 0.09;       // viền lô
const DEFAULT_COLOR = '#cfcfcf';
const GROUND_COLOR = '#ddd6c6';
const LABEL_MIN_PX = 34;   // lô nhỏ hơn chừng này trên màn hình thì ẩn nhãn (camera xa)
const LABEL_MAX = 80;      // số nhãn tối đa hiện cùng lúc
const HILITE = '#ff7a45';
const LOT_SAT_OPACITY = 0.34; // độ đục mặt lô ở nền vệ tinh (ảnh vẫn thấy qua lô)

/** nen.* có thể là mảng Feature, FeatureCollection, Feature hay hình học trần → mảng hình học. */
function geomsOf(x) {
  if (!x) return [];
  if (Array.isArray(x)) return x.flatMap(geomsOf);
  if (x.type === 'FeatureCollection') return (x.features || []).flatMap(geomsOf);
  if (x.type === 'Feature') return x.geometry ? geomsOf(x.geometry) : [];
  if (x.type === 'GeometryCollection') return (x.geometries || []).flatMap(geomsOf);
  return x.type && x.coordinates ? [x] : [];
}
function featuresOf(x) {
  if (!x) return [];
  if (Array.isArray(x)) return x.flatMap(featuresOf);
  if (x.type === 'FeatureCollection') return x.features || [];
  if (x.type === 'Feature') return [x];
  return x.type && x.coordinates ? [{ type: 'Feature', properties: {}, geometry: x }] : [];
}
function polygonsOf(g) {
  return g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
}

/** Bao lồi (chuỗi đơn điệu), CCW. */
function convexHull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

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
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    out.push(a[0], y, -a[1], b[0], y, -b[1]);
  }
}

/**
 * Dựng sa bàn vào stage.model.
 * Trả { proj, localLots, lotMeshes: Map<lotId, { mesh, start, count }>, highlight(lotId|null), updateLabels(), dispose(), areaRing, R }.
 * lotMeshes: mọi lô nằm chung một lưới (ít lệnh vẽ); start/count là dải đỉnh của lô trong lưới đó.
 */
export function buildSaban(stage, canh) {
  // tài nguyên phải trả lại cả khi dựng hỏng giữa chừng
  const res = { group: new THREE.Group(), layer: null, mask: null, objects: [], extra: [] };
  try {
    return construct(stage, canh, res);
  } catch (e) {
    release(stage, res);
    throw e;
  }
}

function release(stage, res) {
  stage.model.remove(res.group);
  const mats = new Set();
  for (const o of res.objects) { o.geometry?.dispose(); for (const m of [].concat(o.material || [])) mats.add(m); }
  for (const m of mats) m.dispose();
  for (const x of res.extra) x.dispose();
  res.mask?.dispose();
  res.layer?.remove();
  res.objects = []; res.extra = []; res.mask = null; res.layer = null;
}

function construct(stage, canh, res) {
  const { duAn, nen = {}, lo: lots = [] } = canh;
  const proj = makeEllipsoidProjection(duAn.goc.lat, duAn.goc.lon);
  const group = res.group;
  group.name = 'Sa bàn';
  stage.model.add(group);
  const add = (obj, name) => { obj.name = name; group.add(obj); res.objects.push(obj); return obj; };

  // ---------- lô → mét cục bộ ----------
  const localLots = lots.map(l => lotToLocal(l, proj));

  // ---------- ranh khu ----------
  const ranhRings = [];
  for (const g of geomsOf(nen.ranh)) for (const poly of polygonsOf(g)) {
    const r = cleanRing(poly[0].map(c => proj.toXY(c[0], c[1])));
    if (r.length >= 3 && Math.abs(ringArea(r)) > 1) ranhRings.push(ensureCCW(r));
  }
  let groundRings = ranhRings;
  let areaRing;
  if (ranhRings.length === 1) areaRing = ranhRings[0];
  else {
    const pts = ranhRings.length ? ranhRings.flat() : localLots.flatMap(l => l.rings.flatMap(p => p[0]));
    areaRing = pts.length >= 3 ? ensureCCW(convexHull(pts)) : [[-200, -200], [200, -200], [200, 200], [-200, 200]];
    if (!ranhRings.length) groundRings = [areaRing];
  }
  // mặt nạ cắt đường/nước: một vòng bao mọi phần ranh
  res.mask = makeMask(areaRing);
  let R = 50;
  for (const r of groundRings) for (const [x, y] of r) R = Math.max(R, Math.hypot(x, y));

  // ---------- nền ----------
  const groundMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  const groundMeshes = [];
  for (const r of groundRings) {
    const m = add(new THREE.Mesh(buildGround(r, Math.max(8, Math.min(40, R / 120)), GROUND_COLOR), groundMat), 'Nền');
    m.receiveShadow = true;
    groundMeshes.push(m);
  }

  // ---------- mặt nước ----------
  const waterAreas = [], waterLines = [];
  for (const f of featuresOf(nen.nuoc)) {
    const g = f.geometry;
    if (!g) continue;
    for (const poly of polygonsOf(g)) {
      const rings = poly.map(r => cleanRing(r.map(c => proj.toXY(c[0], c[1])))).filter(r => r.length >= 3);
      if (rings.length) waterAreas.push({ rings });
    }
    const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const cs of lines) {
      const pts = cleanRing(cs.map(c => proj.toXY(c[0], c[1])));
      if (pts.length >= 2) waterLines.push({ pts, width: +f.properties?.rong || 8 });
    }
  }
  if (waterAreas.length || waterLines.length) {
    const wg = buildWater(waterAreas, waterLines);
    if (wg) add(new THREE.Mesh(wg, waterMaterial()), 'Mặt nước').receiveShadow = true;
  }

  // ---------- đường ----------
  const roadFeatures = featuresOf(nen.duong).filter(f => /LineString/.test(f.geometry?.type || ''));
  if (roadFeatures.length) {
    const { roads, junctions } = roadsFromLines(roadFeatures, proj);
    if (roads.length) {
      const rb = buildRoads(roads, [], areaRing, junctions);
      add(new THREE.Mesh(rb.surface, roadMaterial()), 'Đường').receiveShadow = true;
    }
  }

  // ---------- lô: một lưới phẳng màu theo loại đất + một lớp viền ----------
  const pos = [], edges = [], lotMeshes = new Map();
  const ranges = [];
  localLots.forEach((ll, i) => {
    const start = pos.length / 3;
    for (const part of ll.rings) {
      triangulate(part, LOT_Y, pos);
      for (const ring of part) pushRingEdges(ring, EDGE_Y, edges);
    }
    ranges.push({ start, count: pos.length / 3 - start, color: lots[i].chiTieu?.phanLop });
  });
  const colors = new Float32Array(pos.length);
  const c = new THREE.Color();
  for (const rg of ranges) {
    c.set(duAn.mauLoaiDat?.[rg.color] ?? DEFAULT_COLOR);
    for (let k = rg.start; k < rg.start + rg.count; k++) colors.set([c.r, c.g, c.b], k * 3);
  }
  const baseColors = colors.slice();
  const lotGeo = new THREE.BufferGeometry();
  lotGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  lotGeo.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
  lotGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  // đẩy mặt lô lên trước nền: chênh 6 cm nhỏ hơn sai số độ sâu khi nhìn toàn khu
  const lotMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const lotMesh = add(new THREE.Mesh(lotGeo, lotMat), 'Lô');
  lotMesh.receiveShadow = true;
  localLots.forEach((ll, i) => lotMeshes.set(ll.id, { mesh: lotMesh, start: ranges[i].start, count: ranges[i].count }));

  // viền: nét mảnh luôn nổi trên mặt lô (đợt 1 chỉ có nền phẳng nên bỏ kiểm tra độ sâu)
  const edgeGeo = new THREE.BufferGeometry();
  edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(edges, 3));
  const edgeMat = new THREE.LineBasicMaterial({ color: 0x2b2f36, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false });
  const edgeMesh = add(new THREE.LineSegments(edgeGeo, edgeMat), 'Viền lô');
  edgeMesh.renderOrder = 5;

  // viền nổi bật lô đang chọn: nét dày theo điểm ảnh
  const hiMat = new LineMaterial({ color: HILITE, linewidth: 3, depthTest: false, depthWrite: false, transparent: true });
  res.extra.push(hiMat);
  const hiColor = new THREE.Color(HILITE);
  let hiLine = null;
  let selected = null;

  function setLotColor(id, lighten) {
    const e = lotMeshes.get(id);
    if (!e) return;
    // màu đỉnh ở không gian tuyến tính: pha nhẹ sắc cam nổi bật + sáng thêm chút, vẫn nhận ra loại đất
    const attr = lotGeo.getAttribute('color'), acc = [hiColor.r, hiColor.g, hiColor.b];
    for (let k = e.start * 3; k < (e.start + e.count) * 3; k++) {
      attr.array[k] = lighten ? Math.min(1, (baseColors[k] * 0.62 + acc[k % 3] * 0.38) * 1.12) : baseColors[k];
    }
    attr.needsUpdate = true;
  }

  function highlight(id) {
    if (selected === id) return;
    if (selected) setLotColor(selected, false);
    if (hiLine) { group.remove(hiLine); hiLine.geometry.dispose(); hiLine = null; }
    selected = id && lotMeshes.has(id) ? id : null;
    if (!selected) return;
    setLotColor(selected, true);
    const ll = localLots.find(l => l.id === selected);
    const segs = [];
    for (const part of ll.rings) for (const ring of part) pushRingEdges(ring, EDGE_Y + 0.02, segs);
    if (!segs.length) return;
    const g = new LineSegmentsGeometry();
    g.setPositions(segs);
    hiLine = new LineSegments2(g, hiMat);
    hiLine.name = 'Lô chọn';
    hiLine.renderOrder = 6;
    group.add(hiLine);
  }

  // ---------- nhãn mã lô (HTML, không nhận chuột) ----------
  const xd = new Set(duAn.loXayDung || []);
  const layer = res.layer = document.createElement('div');
  layer.className = 'saban-labels';
  stage.host.appendChild(layer);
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
    stage.renderer.getSize(sz);
    hiMat.resolution.set(sz.x, sz.y);
    if (!labels.length) return;
    const W = stage.host.clientWidth, H = stage.host.clientHeight;
    const cam = stage.camera;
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
    // lô chọn trước, rồi lô to trước; bỏ nhãn đè nhau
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

  // toàn cảnh 3/4: nhìn từ phía Nam lệch Tây 20° (Bắc gần như lên trên), nghiêng 50°, tâm khung bao khu; lùi đủ xa để cả
  // khung bao khu lọt màn hình
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (const r of groundRings) for (const [x, y] of r) {
    if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
  }
  function home() {
    stage.resetView(); // huỷ chuyến bay, đặt lại camera chuẩn của Stage (gồm isometric)
    const cam = stage.camera;
    if (!cam.isPerspectiveCamera) return;
    const pitch = 50 * Math.PI / 180; // rad từ phương thẳng đứng
    const az = -20 * Math.PI / 180;   // máy quay lệch về phía Tây của hướng Nam
    const cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
    const place = d => {
      const hd = d * Math.sin(pitch);
      cam.position.set(cx + hd * Math.sin(az), d * Math.cos(pitch), -cy + hd * Math.cos(az));
      cam.lookAt(cx, 0, -cy);
      cam.updateMatrixWorld();
    };
    // tìm nhị phân khoảng lùi nhỏ nhất để mọi đỉnh ranh nằm trong 92% khung hình
    const pts = groundRings.flat(), v = new THREE.Vector3();
    const fits = d => {
      place(d);
      for (const [x, y] of pts) {
        v.set(x, 0, -y).project(cam);
        if (v.z >= 1 || Math.abs(v.x) > 0.92 || Math.abs(v.y) > 0.92) return false;
      }
      return true;
    };
    let lo = stage.controls.minDistance, hi = Math.max(lo * 2, stage.controls.maxDistance);
    for (let k = 0; k < 30; k++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
    stage.controls.target.set(cx, 0, -cy);
    place(hi);
    stage.controls.update();
  }

  stage.setBounds(R);
  home();

  /**
   * Kiểu nền: 'so-do' (nền đặc, lô tô đặc — như đợt 1) | 've-tinh' (ẩn nền đặc để thấy ảnh vệ tinh của stage.basemap bên dưới;
   * lô tô mờ ~34 % + viền sáng đậm để ảnh vẫn đọc được qua lô). Ảnh vệ tinh do main.js nạp/gỡ.
   */
  let nenMode = 'so-do';
  function setNen(mode) {
    nenMode = mode === 've-tinh' ? 've-tinh' : 'so-do';
    const sat = nenMode === 've-tinh';
    for (const m of groundMeshes) m.visible = !sat;
    lotMat.transparent = sat;
    lotMat.opacity = sat ? LOT_SAT_OPACITY : 1;
    lotMat.depthWrite = !sat;
    lotMat.needsUpdate = true;
    edgeMat.color.set(sat ? 0xfff3c4 : 0x2b2f36);
    edgeMat.opacity = sat ? 0.9 : 0.55;
    return nenMode;
  }

  function dispose() {
    highlight(null); // trả hình học viền chọn
    release(stage, res);
  }

  /**
   * Móc kiểm thử/gỡ lỗi (tests/e2e/saban.mjs): vẽ RIÊNG lô lotId màu trắng trên nền đen trong suốt bằng đúng
   * đỉnh của lưới lô và camera hiện tại, đọc điểm ảnh tại các điểm client [[x, y]…] → [[r, g, b, a]…].
   * Đọc ngay trong cùng lượt JS nên khung kế tiếp vẽ lại cảnh thật; không đổi trạng thái cảnh.
   */
  function probe(lotId, points) {
    const e = lotMeshes.get(lotId);
    if (!e || !e.count) return points.map(() => [0, 0, 0, 0]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(lotGeo.getAttribute('position').array.slice(e.start * 3, (e.start + e.count) * 3), 3));
    const m = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, fog: false, toneMapped: false });
    const sc = new THREE.Scene();
    sc.add(new THREE.Mesh(g, m));
    const r = stage.renderer, gl = r.getContext(), cv = r.domElement, rect = cv.getBoundingClientRect();
    const clear = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha();
    r.setClearColor(0x000000, 0);
    r.render(sc, stage.camera);
    const out = points.map(([x, y]) => {
      const px = new Uint8Array(4);
      gl.readPixels(Math.floor(((x - rect.left) * cv.width) / rect.width), Math.floor(cv.height - ((y - rect.top) * cv.height) / rect.height), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return [...px];
    });
    r.setClearColor(clear, alpha);
    g.dispose(); m.dispose();
    return out;
  }

  return { proj, localLots, lotMeshes, highlight, updateLabels, home, probe, dispose, areaRing, R, setNen, getNen: () => nenMode };
}
