// Cảnh 3D: renderer, camera, ánh sáng theo giờ, phong cách hiển thị, nhãn, chọn nhà, xuất ảnh/GLB.
import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { U, makeMask, buildingMaterial, roadMaterial, glowMaterial, trafficMaterial, waterMaterial, flatMaterial, lampMaterial, lampPoolMaterial } from './materials.js';
import {
  buildGround, buildBuildings, buildTanks, autoBridges, buildSignals, buildRoads, buildPiers, buildWater, buildGreens, buildBarriers,
  placeTrees, buildTrees, paintTraffic, placeLamps, buildLamps, buildSolar, buildParked,
} from './builders.js';
import { Traffic, congestion, models as vehicleModels } from './traffic.js';
import { vehicleMaterial } from './materials.js';
import { sunPosition } from './sun.js';
import { collectLodItems, updateGlbLod, DEFAULT_PX_MIN } from './glb-lod.js';
import { Basemap } from './basemap.js';
import { buildUtilities } from './utilities.js';
import { pointInPolygon } from '../geo.js';
const lerp = (a, b, t) => a + (b - a) * t;
const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class World {
  constructor(host, { labelsEl, tipEl, onFrame } = {}) {
    this.host = host;
    this.labelsEl = labelsEl;
    this.tipEl = tipEl;
    this.onFrame = onFrame;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setClearColor(0x000000, 0);
    host.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    // môi trường phản chiếu (kính, kim loại) + sương xa cho chiều sâu như ảnh phối cảnh
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pm.dispose();
    this.scene.fog = new THREE.Fog(0xd9ecfb, 3000, 12000);
    this.persp = new THREE.PerspectiveCamera(34, 1, 1, 20000);
    this.ortho = new THREE.OrthographicCamera(-100, 100, 100, -100, -5000, 20000);
    this.camera = this.persp;
    this.persp.position.set(600, 600, 600);

    this.controls = new MapControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = 1.38;
    this.controls.minDistance = 25;
    this.controls.screenSpacePanning = false;
    this.controls.zoomToCursor = true;

    // ánh sáng
    this.hemi = new THREE.HemisphereLight(0xdbe9ff, 0x8a7d66, 1.0);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0003;
    this.sun.shadow.normalBias = 0.6;
    this.scene.add(this.sun, this.sun.target);
    this.moon = new THREE.DirectionalLight(0x9db4ff, 0.0);
    this.moon.position.set(-300, 500, 200);
    this.scene.add(this.moon);

    this.model = new THREE.Group();
    this.scene.add(this.model);
    this.basemap = new Basemap(this.scene);
    this.radius = 400;
    this.trafficOn = false;
    this.style = 'default';
    this.weather = { kind: 'clear', cloud: 0 };
    this._last = performance.now();
    this.labels = [];
    this.pins = [];
    this.buildings = [];
    this.lotRings = {};
    this.glbRoot = null; this.glbLod = []; this._glbLodKey = ''; this.glbLodStat = null; // frame() chạy trước setModel
    this._initRain();
    this._bindPicking();

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(host);
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  // ---------------- dựng mô hình ----------------
  clear() {
    for (const o of [...this.model.children]) {
      this.model.remove(o);
      o.traverse(n => { if (n.geometry) n.geometry.dispose(); });
    }
    this.traffic = null;
    this.labels.forEach(l => l.el.remove());
    this.labels = [];
    this.buildings = [];
    this.trafficSpans = null;
    this._trafficHour = null;
    this.glowMesh = null;
    this.glbRoot = null;
    this.glbLod = [];
    this._glbLodKey = '';
    this.chunks = null;
    this.buildingMeshes = [];
    this._disposeTint(); // setModel dựng lại theo _tint
  }

  /** data: { areaRing (CCW, mét), osm, buildings, pois, seed, treeDensity, lampsOn, keepView } */
  setModel(data) {
    this.clear();
    const { areaRing, osm, buildings, seed } = data;
    makeMask(areaRing);
    this.areaRing = areaRing;
    this.buildings = buildings;
    let R = 50;
    for (const [x, y] of areaRing) R = Math.max(R, Math.hypot(x, y));
    this.radius = R;
    let a2 = 0; for (let i = 0, n = areaRing.length, j = n - 1; i < n; j = i++) a2 += (areaRing[j][0] - areaRing[i][0]) * (areaRing[j][1] + areaRing[i][1]);
    const scale = Math.max(1, Math.abs(a2 / 2) / 2e6); // khu lớn hơn 2 km² thì nới giới hạn cây, đèn
    this.persp.far = Math.max(20000, R * 14); this.persp.updateProjectionMatrix();
    this.ortho.near = -R * 10; this.ortho.far = R * 20;

    const add = (mesh, { cast = false, receive = true, name } = {}) => {
      mesh.castShadow = cast; mesh.receiveShadow = receive; if (name) mesh.name = name;
      this.model.add(mesh); return mesh;
    };

    const ground = new THREE.Mesh(buildGround(areaRing, 14, data.groundColor), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    add(ground, { name: 'Nền' });
    this.groundMesh = ground;    this.util = null;
    if (data.utilities) {
      this.util = buildUtilities(data.utilities, data.proj);
      this.model.add(this.util.group);
    }

    const greens = buildGreens(osm.greens);
    if (greens) add(new THREE.Mesh(greens, flatMaterial('green')), { name: 'Mảng xanh' });

    const water = buildWater(osm.waterAreas, osm.waterLines);
    if (water) add(new THREE.Mesh(water, waterMaterial()), { name: 'Mặt nước' });

    const allRoads = autoBridges(osm.roads, osm.waterAreas, osm.waterLines);
    const roads = buildRoads(allRoads, osm.rails, areaRing, osm.junctions || []);
    this.junctions = osm.junctions || [];
    add(new THREE.Mesh(roads.surface, roadMaterial()), { name: 'Đường' });
    if (roads.sides) { const m = roadMaterial(); m.side = THREE.DoubleSide; add(new THREE.Mesh(roads.sides, m), { cast: true, name: 'Cầu' }); }
    if (roads.piers.length) add(buildPiers(roads.piers), { cast: true, name: 'Trụ cầu' });
    if (roads.signals.length) this.model.add(buildSignals(roads.signals));
    if (roads.glow) { this.glowMesh = add(new THREE.Mesh(roads.glow, glowMaterial()), { receive: false, name: '_glow' }); this.glowMesh.renderOrder = 2; }
    if (roads.traffic) {
      this.trafficMesh = add(new THREE.Mesh(roads.traffic, trafficMaterial()), { receive: false, name: '_traffic' });
      this.trafficMesh.renderOrder = 3;
      this.trafficMesh.visible = this.trafficOn;
      this.trafficSpans = roads.trafficSpans;
    } else this.trafficMesh = null;

    const barriers = buildBarriers(osm.barriers, areaRing);
    if (barriers) add(new THREE.Mesh(barriers, new THREE.MeshStandardMaterial({ color: 0xcbc2b0, roughness: 0.9 })), { cast: true, name: 'Tường rào' });

    // cột đèn: đường xe (có cao độ, gồm cả cầu) + lối đi bộ mặt đất
    const lamps = data.fixedLamps ? data.fixedLamps : placeLamps({ network: roads.network, paths: osm.roads.filter(rd => rd.path && !(rd.layer > 0)), areaRing, seed, max: Math.round(Math.min(14000, 4000 * scale)) }).concat(data.extraLamps || []);
    this.lampCount = lamps.length;
    const trees = placeTrees({ osm, buildings, areaRing, seed, density: data.treeDensity ?? 0.7, yardOk: data.yardOk, max: Math.round(Math.min(60000, 24000 * scale)) });
    this.treeCount = trees.length;

    this.traffic = new Traffic(roads.network, areaRing, seed, data.trafficProfile || 'city');
    this.traffic.group.name = '_vehicles';
    this.model.add(this.traffic.group);

    // nhà, cây, đèn, pin mặt trời, xe đỗ: chia theo ô, dựng dần từ chỗ đang nhìn ra ngoài
    this._prepareChunks({ buildings, trees, lamps, solar: data.solar || [], parked: data.parked || [], seed });
    this.lampsOn = data.lampsOn !== false;
    if (this.glowMesh) this.glowMesh.visible = this.lampsOn;

    this._makeLabels(data.pois || []);

    // khung bóng đổ phủ khu
    const sc = this.sun.shadow.camera;
    sc.left = -R * 1.15; sc.right = R * 1.15; sc.top = R * 1.15; sc.bottom = -R * 1.15;
    sc.near = 1; sc.far = R * 6;
    sc.updateProjectionMatrix();
    this.sun.shadow.mapSize.set(R > 900 ? 4096 : 3072, R > 900 ? 4096 : 3072);
    if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }

    this.controls.maxDistance = R * 6;
    if (!data.keepView) this.resetView();
    this._rainBox(R);
    if (this._lastTime) this.setTime(this._lastTime);
    this.setUnderground(!!(this.util && this.undergroundOn));
    if (this._tint) this._buildTint();
    return { trees: trees.length, lamps: lamps.length, chunks: this.chunks.length };
  }

  /** Thêm các nhóm GLB công trình (đã đặt, từ placeLotGlbs) vào cảnh. Gọi sau setModel vì setModel xoá cảnh cũ. */
  addGlbModels(groups) {
    if (this.glbRoot) { this.model.remove(this.glbRoot); this.glbRoot = null; }
    this.glbLod = []; this._glbLodKey = '';
    if (!groups.length) return;
    const root = new THREE.Group();
    root.name = 'Công trình GLB';
    for (const g of groups) root.add(g);
    root.visible = !this.undergroundOn;
    this.model.add(root);
    this.glbRoot = root;
    this.glbLod = collectLodItems(groups);
  }

  /** Ngưỡng ẩn chi tiết nhỏ của công trình GLB (px trên màn hình); 0 = luôn hiện hết. */
  setGlbDetailPx(px) { this.glbDetailPx = Math.max(0, +px || 0); this._glbLodKey = ''; }

  /** Chỉ tính lại khi camera hoặc ngưỡng đổi. Trả { shown, total } mới nhất. */
  _updateGlbLod() {
    if (!this.glbLod.length || !this.glbRoot?.visible) return this.glbLodStat;
    const cam = this.camera, h = this.renderer.domElement.clientHeight || 1, px = this.glbDetailPx ?? DEFAULT_PX_MIN;
    cam.updateMatrixWorld();
    const key = cam.matrixWorld.elements.join() + '|' + cam.projectionMatrix.elements.join() + '|' + cam.zoom + '|' + h + '|' + px;
    if (key === this._glbLodKey) return this.glbLodStat;
    this._glbLodKey = key;
    return (this.glbLodStat = updateGlbLod(this.glbLod, cam, h, px));
  }

  setLamps(on) {
    this.lampsOn = on;
    if (this.glowMesh) this.glowMesh.visible = on;
    for (const c of this.chunks || []) if (c.lampGroup) c.lampGroup.visible = on;
  }

  // ---------------- dựng dần theo ô ----------------
  _prepareChunks({ buildings, trees, lamps, solar, parked, seed }) {
    const cs = Math.max(300, Math.min(700, this.radius / 3));
    this.chunkSize = cs;
    const map = new Map();
    const get = (x, y) => {
      const i = Math.floor(x / cs), j = Math.floor(y / cs), k = i + ',' + j;
      let c = map.get(k);
      if (!c) map.set(k, (c = { key: k, cx: (i + 0.5) * cs, cy: (j + 0.5) * cs, buildings: [], trees: [], lamps: [], solar: [], parked: [], built: false }));
      return c;
    };
    for (const b of buildings) get(b.c[0], b.c[1]).buildings.push(b);
    for (const t of trees) get(t.x, t.y).trees.push(t);
    for (const l of lamps) get(l.x, l.y).lamps.push(l);
    for (const p of solar) get(p.x, p.y).solar.push(p);
    for (const p of parked) get(p.x, p.y).parked.push(p);
    this.chunks = [...map.values()];
    this.chunkSeed = seed;
    this.treeLite = trees.length > 30000;
    this.chunkRoot = new THREE.Group();
    this.chunkRoot.name = 'Chi tiết';
    this.model.add(this.chunkRoot);
    this._mats = this._mats || { building: buildingMaterial(), lamp: lampMaterial(), pool: lampPoolMaterial(), vehicle: vehicleMaterial(), carGeo: vehicleModels().car };
    this.buildingMeshes = [];
    this._lodAcc = 1;
    this._reportChunks();
  }

  _buildChunk(c) {
    const g = new THREE.Group();
    g.name = 'Ô ' + c.key;
    const near = o => { o.userData.near = true; return o; };
    const rest = c.buildings;
    if (rest.length) {
      const bb = buildBuildings(rest);
      const m = new THREE.Mesh(bb.geometry, this._mats.building);
      m.castShadow = m.receiveShadow = true; m.name = 'Nhà';
      m.userData.buildings = rest;
      g.add(m); this.buildingMeshes.push(m); this._tintBuildings(m);
      if (bb.detail) { const d = new THREE.Mesh(bb.detail, this._mats.building); d.castShadow = d.receiveShadow = true; d.name = 'Chi tiết nhà'; d.userData.buildings = rest; g.add(near(d)); this.buildingMeshes.push(d); this._tintBuildings(d); }
      if (bb.tanks.length) { const t = buildTanks(bb.tanks); t.name = 'Bồn nước'; g.add(near(t)); }
    }
    if (c.trees.length) {
      // một nửa số cây luôn hiện, nửa còn lại chỉ hiện khi nhìn gần
      const major = [], minor = [];
      c.trees.forEach((t, i) => (i % 2 ? minor : major).push(t));
      const h = hashChunk(c.key) ^ this.chunkSeed;
      for (const m of buildTrees(major, h, this.treeLite)) { m.name = 'Cây'; g.add(m); }
      if (minor.length) for (const m of buildTrees(minor, h ^ 0x55, this.treeLite)) { m.name = 'Cây'; g.add(near(m)); }
    }
    if (c.lamps.length) {
      const lg = buildLamps(c.lamps, this._mats.lamp, this._mats.pool);
      lg.name = 'Đèn đường';
      for (const o of lg.children) if (o.name === 'Cột đèn') near(o);
      lg.visible = this.lampsOn;
      c.lampGroup = lg;
      g.add(lg);
    }
    if (c.solar.length) { const m = buildSolar(c.solar); m.name = 'Pin mặt trời'; g.add(m); }
    if (c.parked.length) { const m = buildParked(c.parked, this._mats.carGeo, this._mats.vehicle); m.name = 'Xe đỗ'; g.add(near(m)); }
    c.group = g;
    c.built = true;
    this.chunkRoot.add(g);
    this._lodChunk(c);
  }

  /** Dựng các ô chưa dựng, gần tâm nhìn trước, trong ~10 ms mỗi khung hình. */
  _pump() {
    if (!this.chunks) return;
    const pending = this.chunks.filter(c => !c.built);
    if (!pending.length) return;
    const tx = this.controls.target.x, ty = -this.controls.target.z;
    pending.sort((a, b) => Math.hypot(a.cx - tx, a.cy - ty) - Math.hypot(b.cx - tx, b.cy - ty));
    const t0 = performance.now();
    let k = 0;
    while (k < pending.length && (k === 0 || performance.now() - t0 < 10)) this._buildChunk(pending[k++]);
    this._reportChunks();
  }
  buildAllChunks() { for (const c of this.chunks || []) if (!c.built) this._buildChunk(c); this._reportChunks(); }
  _reportChunks() {
    if (!this.chunks) return;
    const done = this.chunks.filter(c => c.built).length;
    if (this.onChunks) this.onChunks(done, this.chunks.length);
  }

  /** Ẩn chi tiết nhỏ (cột đèn, bồn nước, xe đỗ, nửa số cây) ở các ô xa camera. */
  _lodChunk(c) {
    const p = this.camera.position;
    const d = Math.hypot(c.cx - p.x, -c.cy - p.z, p.y * 0.6);
    const nearD = Math.max(900, this.chunkSize * 2.6) / (this.camera === this.ortho ? Math.max(0.3, 1 / this.ortho.zoom) : 1);
    const isNear = d < nearD;
    c.group.traverse(o => { if (o.userData.near) o.visible = isNear; });
  }

  // ---------------- thời gian, thời tiết ----------------
  /** t: { utcMs, lat, lon, hour (giờ địa phương thập phân) } */
  setTime(t) {
    this._lastTime = t;
    const { altitude, bearing } = sunPosition(t.utcMs, t.lat, t.lon);
    const sinA = Math.sin(altitude);
    const night = 1 - ss(-0.1, 0.05, sinA);
    const low = 1 - ss(0.05, 0.45, sinA); // nắng chiều/sáng sớm
    U.uNight.value = night;

    const cloud = this.weather.kind === 'rain' || this.weather.kind === 'storm' ? 0.75 : Math.min(1, (this.weather.cloud || 0) / 100) * 0.6;
    const az = bearing * Math.PI / 180;
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(altitude), Math.max(0.05, Math.sin(altitude)), -Math.cos(az) * Math.cos(altitude)).normalize();
    const R = this.radius;
    this.sun.position.copy(dir).multiplyScalar(R * 2.5);
    this.sun.target.position.set(0, 0, 0);
    this.sun.intensity = 2.6 * ss(-0.02, 0.25, sinA) * (1 - cloud * 0.75);
    this.sun.color.setRGB(1, lerp(0.97, 0.62, low), lerp(0.92, 0.4, low));
    this.sun.castShadow = this.sun.intensity > 0.05;
    this.moon.intensity = 0.32 * night;
    this.hemi.intensity = lerp(1.05, 0.3, night) * (1 - cloud * 0.15);
    this.hemi.color.setRGB(lerp(0.86, 0.26, night), lerp(0.91, 0.34, night), lerp(1.0, 0.78, night));
    this.hemi.groundColor.setRGB(lerp(0.55, 0.06, night), lerp(0.5, 0.06, night), lerp(0.42, 0.14, night));
    U.uRain.value = this.weather.kind === 'rain' || this.weather.kind === 'storm' ? 1 : 0;

    // nền trời (gradient CSS sau canvas trong suốt)
    const top = new THREE.Color(), bot = new THREE.Color();
    const day = [new THREE.Color('#8ec3f0'), new THREE.Color('#d9ecfb')];
    const dusk = [new THREE.Color('#3f4f8f'), new THREE.Color('#f2a36f')];
    const nt = [new THREE.Color('#06113a'), new THREE.Color('#123175')];
    const grey = [new THREE.Color('#8d99a8'), new THREE.Color('#c9d0d8')];
    top.copy(day[0]).lerp(grey[0], cloud).lerp(dusk[0], low * (1 - night)).lerp(nt[0], night);
    bot.copy(day[1]).lerp(grey[1], cloud).lerp(dusk[1], low * (1 - night)).lerp(nt[1], night);
    this.host.style.background = `linear-gradient(180deg, #${top.getHexString()} 0%, #${bot.getHexString()} 100%)`;
    // sương: màu chân trời, bắt đầu ngoài khu, dày hơn khi mây/mưa
    this.scene.fog.color.copy(bot);
    this.scene.fog.near = R * (2.2 - cloud);
    this.scene.fog.far = R * (8 - cloud * 4);
    this.scene.environmentIntensity = lerp(0.55, 0.08, night);

    if (this.traffic) {
      const hour = t.hour;
      if (this._trafficHour == null || Math.abs(this._trafficHour - hour) > 0.08) {
        this._trafficHour = hour;
        this.vehicleCount = this.traffic.setHour(hour);
        if (this.trafficMesh) this.jammed = paintTraffic(this.trafficMesh.geometry, this.trafficSpans, rd => congestion(rd, hour));
      }
    }
    return { altitudeDeg: altitude * 180 / Math.PI, bearing, night };
  }

  setWeather(w) {
    this.weather = w || { kind: 'clear', cloud: 0 };
    this.rain.visible = this.weather.kind === 'rain' || this.weather.kind === 'storm';
    if (this._lastTime) this.setTime(this._lastTime);
  }

  setTrafficOverlay(on) { this.trafficOn = on; if (this.trafficMesh) this.trafficMesh.visible = on; }

  // ---------------- phong cách ----------------
  setStyle(name) {
    this.style = name;
    const cv = this.renderer.domElement;
    cv.style.filter = name === 'illustration' ? 'saturate(0.78) sepia(0.3) contrast(1.05) brightness(1.04) hue-rotate(-6deg)' : '';
    cv.style.imageRendering = name === 'pixel' ? 'pixelated' : '';
    this.renderer.setPixelRatio(name === 'pixel' ? 0.32 : Math.min(window.devicePixelRatio || 1, 2));
    const wantOrtho = name === 'isometric';
    if (wantOrtho !== (this.camera === this.ortho)) {
      const target = this.controls.target.clone();
      if (wantOrtho) {
        const d = this.radius * 3;
        const az = Math.PI / 4;
        this.ortho.position.set(target.x + d * Math.sin(az) * 0.8165, target.y + d * 0.5774, target.z + d * Math.cos(az) * 0.8165);
        this.ortho.zoom = 1;
        this.camera = this.ortho;
        this.controls.minPolarAngle = this.controls.maxPolarAngle = Math.acos(0.5774);
      } else {
        this.persp.position.copy(target).add(new THREE.Vector3(1, 1.1, 1).normalize().multiplyScalar(this.radius * 1.6));
        this.camera = this.persp;
        this.controls.minPolarAngle = 0; this.controls.maxPolarAngle = 1.38;
      }
      this.controls.object = this.camera;
      this.camera.lookAt(target);
      this.controls.update();
    }
    this.resize();
  }


  // ---------------- tô màu lô, ghim, bay máy quay (twin) ----------------
  /** lots: { [lotKey]: [rings (mét, x Đông, y Bắc), ...] } — một mã lô có thể gồm nhiều đa giác. */
  setLots(lots) { this.lotRings = lots || {}; if (this._tint) this._buildTint(); }

  /** Mã lô chứa điểm (x, y) hoặc null. */
  lotAt(x, y) {
    for (const [k, polys] of Object.entries(this.lotRings)) if (polys.some(r => pointInPolygon(x, y, r))) return k;
    return null;
  }

  /**
   * Tô mặt nền lô (một mesh gộp, y = 0.08) + pha màu công trình có `lot` khớp. map null ⇒ trả màu gốc.
   * outline: mã lô có viền đỏ nhấp nháy (vd. lô thuộc diện kiểm kê KNK).
   */
  setLotTint(map, outline = []) {
    this._tint = map ? { map, outline, cols: Object.fromEntries(Object.entries(map).map(([k, c]) => [k, new THREE.Color(c)])) } : null;
    this._buildTint();
    for (const m of this.buildingMeshes || []) this._tintBuildings(m);
  }
  _disposeTint() {
    for (const k of ['_tintMesh', '_tintEdge']) {
      const o = this[k];
      if (o) { o.parent?.remove(o); o.geometry.dispose(); o.material.dispose(); this[k] = null; }
    }
  }
  _buildTint() {
    this._disposeTint();
    const t = this._tint;
    if (!t) return;
    const pos = [], col = [], idx = [], c = new THREE.Color();
    const v2 = r => { const a = r.map(p => new THREE.Vector2(p[0], p[1])); if (a.length > 1 && a[0].equals(a.at(-1))) a.pop(); return a; };
    for (const [key, hex] of Object.entries(t.map)) {
      c.set(hex);
      for (const rings of this.lotRings[key] || []) {
        const outer = v2(rings[0]), holes = rings.slice(1).map(v2), base = pos.length / 3;
        if (outer.length < 3) continue;
        let tris;
        try { tris = THREE.ShapeUtils.triangulateShape(outer, holes); } catch { continue; } // lô suy biến: bỏ, không làm hỏng tick()
        for (const p of [outer, ...holes].flat()) { pos.push(p.x, 0.08, -p.y); col.push(c.r, c.g, c.b); }
        for (const f of tris) idx.push(base + f[0], base + f[1], base + f[2]);
      }
    }
    if (idx.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx);
      // MeshBasic không chịu ánh sáng: ban đêm vẫn sáng như phát quang
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      m.name = '_lotTint'; m.renderOrder = 1;
      this.model.add(m); this._tintMesh = m;
    }
    // viền: dải 2.5 m dọc mép lô (đường 1 px của WebGL quá mảnh trên màn lớn)
    const ep = [], w = 1.25;
    for (const key of t.outline) for (const rings of this.lotRings[key] || []) for (const r of rings) {
      for (let i = 0; i < r.length; i++) {
        const [ax, ay] = r[i], [bx, by] = r[(i + 1) % r.length], L = Math.hypot(bx - ax, by - ay);
        if (L < 1e-6) continue;
        const nx = -(by - ay) / L * w, ny = (bx - ax) / L * w;
        for (const [x, y] of [[ax + nx, ay + ny], [ax - nx, ay - ny], [bx - nx, by - ny], [ax + nx, ay + ny], [bx - nx, by - ny], [bx + nx, by + ny]]) ep.push(x, 0.12, -y);
      }
    }
    if (ep.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(ep, 3));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      m.name = '_lotEdge'; m.renderOrder = 2;
      this.model.add(m); this._tintEdge = m;
    }
  }
  /** Pha màu đỉnh của một mesh nhà theo _tint (giữ màu gốc trong userData.color0). */
  _tintBuildings(m) {
    const col = m.geometry.attributes.color, bi = m.geometry.attributes.bIndex, cols = this._tint?.cols;
    if (!col || !bi || (!cols && !m.userData.color0)) return;
    const o = (m.userData.color0 ||= col.array.slice()), a = col.array, list = m.userData.buildings;
    for (let i = 0, n = col.count; i < n; i++) {
      const c = cols?.[list[bi.getX(i)]?.lot], j = i * 3;
      if (c) { a[j] = o[j] * 0.4 + c.r * 0.6; a[j + 1] = o[j + 1] * 0.4 + c.g * 0.6; a[j + 2] = o[j + 2] * 0.4 + c.b * 0.6; }
      else { a[j] = o[j]; a[j + 1] = o[j + 1]; a[j + 2] = o[j + 2]; }
    }
    col.needsUpdate = true;
  }

  /** pins: [{ id, x, y, color, label, pulse?, href? }] — nhãn HTML hình giọt nước, chiếu mỗi khung hình như nhãn địa điểm.
   *  href: ghim là liên kết, bấm mở tab mới (vd. ảnh 360 của tour VR). */
  setPins(pins) {
    this.pins.forEach(p => p.el.remove());
    this.pins = (pins || []).map(p => {
      const el = document.createElement(p.href ? 'a' : 'div');
      el.className = 'pin' + (p.pulse ? ' pin--pulse' : '') + (p.href ? ' pin--link' : '');
      if (p.href) { el.href = p.href; el.target = '_blank'; el.rel = 'noopener'; }
      el.style.setProperty('--c', p.color || '#38bdf8');
      el.dataset.id = p.id;
      if (p.label) { const s = document.createElement('span'); s.textContent = p.label; el.appendChild(s); el.title = p.label; }
      this.labelsEl.appendChild(el);
      return { el, pos: new THREE.Vector3(p.x, 6, -p.y) };
    });
  }

  /** Bay tới (x, y): dist = khoảng cách camera, pitch = độ nghiêng (độ, 0 = nhìn thẳng xuống). Người dùng kéo/cuộn ⇒ resolve sớm. */
  flyTo({ x, y, dist, pitch, ms = 1200 }) {
    this._fly?.done();
    const c = this.controls, sph = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(c.target));
    const from = { t: c.target.clone(), r: sph.radius, phi: sph.phi };
    const to = {
      t: new THREE.Vector3(x, 0, -y),
      r: Math.max(c.minDistance, Math.min(c.maxDistance, dist ?? sph.radius)),
      phi: Math.min(c.maxPolarAngle, Math.max(0.01, pitch == null ? sph.phi : pitch * Math.PI / 180)),
    };
    return new Promise(resolve => {
      const f = { from, to, theta: sph.theta, t0: performance.now(), ms: Math.max(1, ms) };
      f.done = () => { if (this._fly === f) this._fly = null; c.removeEventListener('start', f.done); resolve(); };
      c.addEventListener('start', f.done);
      this._fly = f;
    });
  }
  _stepFly() {
    const f = this._fly, k = Math.min(1, (performance.now() - f.t0) / f.ms), e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
    const c = this.controls;
    c.target.lerpVectors(f.from.t, f.to.t, e);
    this.camera.position.copy(c.target).add(new THREE.Vector3().setFromSphericalCoords(lerp(f.from.r, f.to.r, e), lerp(f.from.phi, f.to.phi, e), f.theta));
    this.camera.lookAt(c.target);
    if (k >= 1) f.done();
  }

  // ---------------- camera ----------------
  resetView() {
    this._fly?.done(); // huỷ chuyến bay đang chạy, nếu không nó ghi đè camera
    const R = this.radius;
    this.controls.target.set(0, 0, 0);
    if (this.camera === this.ortho) {
      this.ortho.zoom = 1;
      this.ortho.position.set(R * 3 * 0.577, R * 3 * 0.577, R * 3 * 0.577);
      this.ortho.updateProjectionMatrix();
    } else {
      const d = R * 1.75, pol = 0.95, az = -0.5;
      this.persp.position.set(d * Math.sin(pol) * Math.sin(az), d * Math.cos(pol), d * Math.sin(pol) * Math.cos(az));
    }
    this.camera.lookAt(0, 0, 0);
    this.controls.update();
  }
  zoom(f) {
    if (this.camera === this.ortho) { this.ortho.zoom = Math.max(0.3, Math.min(12, this.ortho.zoom / f)); this.ortho.updateProjectionMatrix(); }
    else {
      const off = this.persp.position.clone().sub(this.controls.target);
      const len = Math.max(this.controls.minDistance, Math.min(this.controls.maxDistance, off.length() * f));
      this.persp.position.copy(this.controls.target).add(off.setLength(len));
    }
    this.controls.update();
  }
  rotate(deg) {
    const off = this.camera.position.clone().sub(this.controls.target);
    off.applyAxisAngle(new THREE.Vector3(0, 1, 0), deg * Math.PI / 180);
    this.camera.position.copy(this.controls.target).add(off);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
  }
  faceNorth() {
    const off = this.camera.position.clone().sub(this.controls.target);
    const horiz = Math.hypot(off.x, off.z);
    off.set(0, off.y, horiz);
    this.camera.position.copy(this.controls.target).add(off);
    this.controls.update();
  }
  /** Hướng nhìn (độ, 0 = Bắc) và độ nghiêng camera (0 = nhìn thẳng xuống). */
  heading() {
    const off = this.camera.position.clone().sub(this.controls.target);
    const bearing = (Math.atan2(-off.x, off.z) * 180 / Math.PI + 360) % 360; // hướng camera đang nhìn tới
    const tilt = Math.acos(Math.max(-1, Math.min(1, off.y / off.length()))) * 180 / Math.PI;
    return { bearing, tilt };
  }

  resize() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    const R = this.radius * 1.15;
    this.ortho.left = -R * w / h; this.ortho.right = R * w / h; this.ortho.top = R; this.ortho.bottom = -R;
    this.ortho.updateProjectionMatrix();
  }

  // ---------------- mưa ----------------
  _initRain() {
    const N = 4000;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(N * 6), 3));
    this.rain = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xbcd3f0, transparent: true, opacity: 0.45 }));
    this.rain.visible = false;
    this.rain.frustumCulled = false;
    this.scene.add(this.rain);
    this._rainBox(400);
  }
  _rainBox(R) {
    const a = this.rain.geometry.attributes.position.array;
    for (let i = 0; i < a.length; i += 6) {
      const x = (Math.random() * 2 - 1) * R, z = (Math.random() * 2 - 1) * R, y = Math.random() * R * 0.6;
      a[i] = x; a[i + 1] = y; a[i + 2] = z; a[i + 3] = x + 0.3; a[i + 4] = y - 2.2; a[i + 5] = z;
    }
    this.rain.geometry.attributes.position.needsUpdate = true;
  }
  _stepRain(dt) {
    const a = this.rain.geometry.attributes.position.array, top = this.radius * 0.6;
    for (let i = 0; i < a.length; i += 6) {
      a[i + 1] -= 70 * dt; a[i + 4] -= 70 * dt;
      if (a[i + 4] < 0) { a[i + 1] = top; a[i + 4] = top - 2.2; }
    }
    this.rain.geometry.attributes.position.needsUpdate = true;
  }

  // ---------------- nhãn địa điểm ----------------
  _makeLabels(pois) {
    const prio = { worship: 0, heritage: 1, tourism: 2, civic: 3, park: 4 };
    const list = pois.slice().sort((a, b) => prio[a.cat] - prio[b.cat]).slice(0, 28);
    const seen = new Set();
    for (const p of list) {
      if (seen.has(p.name)) continue;
      seen.add(p.name);
      const el = document.createElement('div');
      el.className = 'poi ' + (p.cat === 'worship' || p.cat === 'heritage' ? 'poi--accent' : '');
      el.textContent = p.name;
      el.title = p.name;
      this.labelsEl.appendChild(el);
      // gắn nhãn lên nóc nhà gần nhất
      let h = 8;
      for (const b of this.buildings) {
        if (p.x >= b.bbox[0] && p.x <= b.bbox[2] && p.y >= b.bbox[1] && p.y <= b.bbox[3]) { h = Math.max(h, b.height + 2); }
      }
      this.labels.push({ el, pos: new THREE.Vector3(p.x, h + 4, -p.y) });
    }
  }
  _updateLabels() {
    if (!this.labels.length && !this.pins.length) return;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const v = new THREE.Vector3();
    for (const l of [...this.labels, ...this.pins]) {
      v.copy(l.pos).project(this.camera);
      const vis = v.z < 1 && v.x > -1.05 && v.x < 1.05 && v.y > -1.05 && v.y < 1.05;
      l.el.style.display = vis ? '' : 'none';
      if (vis) l.el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px) translate(-50%, -100%)`;
    }
  }

  /** Chế độ xem ngầm: nền, mặt đường, mảng xanh, nước trong suốt + hiện ống/cáp ngầm. */
  setUnderground(on) {
    this.undergroundOn = on;
    if (this.util) this.util.under.visible = on;
    if (this.basemap?.group) this.basemap.group.visible = !on; // ảnh nền nằm ngay dưới mặt đất, che ống
    if (this.chunkRoot) this.chunkRoot.visible = !on; // nhà, cây, đèn che mạng lưới
    if (this.glbRoot) this.glbRoot.visible = !on;
    if (this.traffic) this.traffic.group.visible = !on;
    // mặt đất, đường, nước ẩn hẳn; nét bó vỉa (trong nhóm ngầm) giữ định hướng
    for (const o of this.model.children) if (['Nền', 'Đường', 'Mảng xanh', 'Mặt nước', 'Cầu', 'Trụ cầu', 'Tường rào'].includes(o.name)) o.visible = !on;
    if (this.trafficMesh) this.trafficMesh.visible = !on && !!this.trafficOn;
    if (this.glowMesh) this.glowMesh.visible = !on && this.lampsOn;
  }

  // ---------------- chọn nhà để xem nguồn ----------------
  _bindPicking() {
    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
    el.addEventListener('pointerup', e => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
      const rect = el.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(ndc, this.camera);
      // hạ tầng kỹ thuật (ống, trạm, họng cứu hoả...) ưu tiên trước nhà
      const uHit = this.util ? ray.intersectObjects(this.util.pick.filter(m => m.parent.visible), false)[0] : null;
      if (uHit) {
        const { info, list } = uHit.object.userData;
        const lines = [`<b>${escapeHtml(info.title)}</b>`, ...info.lines.filter(Boolean).map(escapeHtml)];
        if (info.each && list && uHit.instanceId != null) lines.push(escapeHtml(list[uHit.instanceId].p));
        this.tipEl.innerHTML = lines.join('<br>');
        this.tipEl.style.left = `${e.clientX - rect.left}px`; this.tipEl.style.top = `${e.clientY - rect.top}px`;
        this.tipEl.hidden = false;
        return;
      }
      if (this.undergroundOn && this.util) { this.tipEl.hidden = true; return; } // chế độ ngầm: chỉ chọn hạ tầng
      const hit = this.buildingMeshes?.length ? ray.intersectObjects(this.buildingMeshes, false)[0] : null;
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      // công trình GLB: trúng mô hình (gần hơn nhà, nếu có) thì chọn đúng lô của nó
      const gHit = this.glbRoot?.visible ? ray.intersectObject(this.glbRoot, true)[0] : null;
      if (gHit && (!hit || gHit.distance <= hit.distance) && gHit.object.userData.lot && this.onLotPick?.(gHit.object.userData.lot, sx, sy)) { this.tipEl.hidden = true; return; }
      // onLotPick trả true = đã xử lý (twin); không thì rơi về tip nhà / onGroundPick như cũ
      if (!hit) {
        // mặt đất y = 0: báo toạ độ (x Đông, y Bắc) cho ngoài, vd. tra ô đất quy hoạch
        const g = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
        const lot = g && this.onLotPick ? this.lotAt(g.x, -g.z) : null;
        if (lot && this.onLotPick(lot, sx, sy)) { this.tipEl.hidden = true; return; }
        if (!g || !this.onGroundPick?.(g.x, -g.z, sx, sy)) this.tipEl.hidden = true;
        return;
      }
      const b = hit.object.userData.buildings[hit.object.geometry.attributes.bIndex.getX(hit.face.a)];
      if (!b) return;
      if (b.lot && this.onLotPick?.(b.lot, sx, sy, b)) { this.tipEl.hidden = true; return; }
      this.showTip(b, sx, sy);
    });
  }
  showTip(b, x, y) {
    const fmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
    const lines = [];
    if (b.source === 'osm') {
      lines.push(`<b>${b.name ? escapeHtml(b.name) : 'Nhà OpenStreetMap'}</b>`);
      lines.push(`<a href="https://www.openstreetmap.org/${b.id.split('/')[1]}/${b.osmId}" target="_blank" rel="noopener">OSM ${b.id.split('/')[1]} ${b.osmId}</a> · loại ${escapeHtml(b.type)}`);
    } else if (b.source === 'plan') {
      lines.push(`<b>Theo quy hoạch: ${escapeHtml(b.landuse)}</b>`);
      lines.push(`${escapeHtml(b.landuseText || '')} · công trình ước tính, không phải hiện trạng`);
    } else if (b.source === 'gen') {
      lines.push('<b>Nhà lấp đầy (ước tính)</b>');
      lines.push('Không có trong OSM hay Open Buildings. Kéo “Mật độ nhà” về 0 để tắt.');
    } else {
      lines.push('<b>Nhà Open Buildings</b>');
      lines.push(`${escapeHtml(b.provider || 'Google/Microsoft')} · độ tin cậy ${b.confidence == null ? 'không ghi' : fmt.format(b.confidence)}`);
    }
    lines.push(`${fmt.format(b.height)} m · ${b.levels} tầng${b.estimated ? ' (ước tính)' : ''} · ${fmt.format(Math.round(b.area))} m²`);
    this.tipEl.innerHTML = lines.join('<br>');
    this.tipEl.style.left = `${x}px`; this.tipEl.style.top = `${y}px`;
    this.tipEl.hidden = false;
  }

  /**
   * Ảnh minh hoạ một mẫu (danh mục mẫu twin): dựng riêng trên WebGLRenderTarget 160×120 ⇒ JPEG data URL.
   * tpl: HOUSE_TEMPLATES[x] (kind 'house') hoặc TREE_TEMPLATES[x] (kind 'tree'). Khối đơn giản, cùng màu tường/mái/tán của mẫu.
   */
  snapshotTemplate(tpl, kind) {
    const W = 160, H = 120, sc = new THREE.Scene(), mats = [], geos = [];
    sc.background = new THREE.Color(0x0b2a47);
    sc.add(new THREE.HemisphereLight(0xdbe9ff, 0x4a4438, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(30, 50, 40); sc.add(sun);
    const mesh = (g, color, x = 0, y = 0, z = 0) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true });
      const o = new THREE.Mesh(g, m); o.position.set(x, y, z); sc.add(o); mats.push(m); geos.push(g); return o;
    };
    let size;
    if (kind === 'house') {
      const h = tpl.floorH + (tpl.levels[0] - 1) * 3.2, w = tpl.kind === 'factory' || tpl.kind === 'warehouse' ? 26 : 16, d = w * 0.6;
      mesh(new THREE.BoxGeometry(w, h, d), tpl.wall, 0, h / 2, 0);
      if (tpl.roofShape === 'gabled') { // mái dốc hai mái: tam giác đùn dọc nóc
        const tri = new THREE.Shape([new THREE.Vector2(-d / 2 - 0.3, 0), new THREE.Vector2(d / 2 + 0.3, 0), new THREE.Vector2(0, 2.4)]);
        const rg = new THREE.ExtrudeGeometry(tri, { depth: w + 0.6, bevelEnabled: false }); rg.translate(0, 0, -(w + 0.6) / 2); rg.rotateY(Math.PI / 2);
        mesh(rg, tpl.roof, 0, h, 0);
      } else mesh(new THREE.BoxGeometry(w + 0.4, 0.6, d + 0.4), tpl.roof, 0, h + 0.3, 0);
      mesh(new THREE.BoxGeometry(w * 1.6, 0.2, d * 2), 0x3b4552, 0, -0.1, 0);
      size = Math.max(w, h * 1.4);
    } else {
      mesh(new THREE.CylinderGeometry(0.16, 0.24, 3, 6), 0x6b4a33, 0, 1.5, 0);
      if (tpl.shape === 1) { mesh(new THREE.IcosahedronGeometry(2.3, 0), tpl.color, 0, 4.6, 0); mesh(new THREE.IcosahedronGeometry(1.6, 0), tpl.color, 0.9, 5.9, 0.4); }
      else if (tpl.shape === 2) mesh(new THREE.IcosahedronGeometry(1.7, 0), tpl.color, 0, 6.2, 0).scale.set(1, 2, 1);
      else mesh(new THREE.IcosahedronGeometry(2.4, 1), tpl.color, 0, 4.7, 0);
      mesh(new THREE.CylinderGeometry(4, 4, 0.2, 16), 0x3b4552, 0, -0.1, 0);
      size = 9;
    }
    const cam = new THREE.PerspectiveCamera(30, W / H, 0.1, 1000);
    const yMid = kind === 'house' ? size * 0.3 : 4;
    cam.position.set(size * 1.25, yMid + size * 0.8, size * 1.6); cam.lookAt(0, yMid, 0);
    const rt = new THREE.WebGLRenderTarget(W, H, { samples: 4 }), r = this.renderer, prev = r.getRenderTarget();
    const px = new Uint8Array(W * H * 4);
    try {
      r.setRenderTarget(rt); r.clear(); r.render(sc, cam);
      r.readRenderTargetPixels(rt, 0, 0, W, H, px);
    } finally {
      r.setRenderTarget(prev); rt.dispose(); mats.forEach(m => m.dispose()); geos.forEach(g => g.dispose());
    }
    // render target ra màu tuyến tính ⇒ đổi sang sRGB; đảo dòng (WebGL đọc từ đáy)
    const lut = new Uint8ClampedArray(256).map((_, i) => { const c = i / 255; return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055); });
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d'), img = g.createImageData(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W * 4; x++) {
      const v = px[(H - 1 - y) * W * 4 + x];
      img.data[y * W * 4 + x] = x % 4 === 3 ? 255 : lut[v];
    }
    g.putImageData(img, 0, 0);
    return Promise.resolve(cv.toDataURL('image/jpeg', 0.85));
  }

  // ---------------- vòng lặp ----------------
  frame() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this._last) / 1000);
    this._last = now;
    U.uTime.value += dt;
    if (this._fly) this._stepFly();
    this.controls.update();
    if (this._tintEdge) this._tintEdge.material.opacity = (this._reduceMotion ||= matchMedia('(prefers-reduced-motion: reduce)')).matches ? 1 : 0.55 + 0.45 * Math.sin(U.uTime.value * 5);
    if (this.traffic) this.traffic.update(dt);
    if (this.rain.visible) this._stepRain(dt);
    this._pump();
    this._lodAcc += dt;
    if (this._lodAcc > 0.3 && this.chunks) { this._lodAcc = 0; for (const c of this.chunks) if (c.built) this._lodChunk(c); }
    this._updateGlbLod();
    this.renderer.render(this.scene, this.camera);
    this._updateLabels();
    if (this.onFrame) this.onFrame(dt);
  }

  // ---------------- xuất ----------------
  async exportPNG() {
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const cv = document.createElement('canvas');
    cv.width = src.width; cv.height = src.height;
    const g = cv.getContext('2d');
    // vẽ nền trời giống trên màn hình
    const m = /linear-gradient\(180deg, (#[0-9a-f]{6}) 0%, (#[0-9a-f]{6}) 100%\)/i.exec(this.host.style.background) || [];
    const grad = g.createLinearGradient(0, 0, 0, cv.height);
    grad.addColorStop(0, rgbToHex(m[1]) || '#8ec3f0'); grad.addColorStop(1, rgbToHex(m[2]) || '#d9ecfb');
    g.fillStyle = grad; g.fillRect(0, 0, cv.width, cv.height);
    if (src.style.filter) g.filter = src.style.filter;
    g.drawImage(src, 0, 0);
    return new Promise(res => cv.toBlob(res, 'image/png'));
  }

  async exportGLB() {
    const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
    this.buildAllChunks();
    for (const c of this.chunks || []) c.group.traverse(o => { if (o.userData.near) o.visible = true; });
    for (const it of this.glbLod) it.mesh.visible = true; // xuất đủ chi tiết, không theo cỡ trên màn hình
    this._glbLodKey = '';
    const group = new THREE.Group();
    for (const o of this.model.children) if (!o.name.startsWith('_')) group.add(o.clone());
    const drop = [];
    group.traverse(o => { if (o !== group && o.name.startsWith('_')) drop.push(o); });
    drop.forEach(o => o.parent && o.parent.remove(o));
    return new Promise((resolve, reject) => {
      new GLTFExporter().parse(group, glb => resolve(new Blob([glb], { type: 'model/gltf-binary' })), reject, { binary: true });
    });
  }
}

function hashChunk(k) { let h = 2166136261; for (let i = 0; i < k.length; i++) { h ^= k.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function rgbToHex(s) { return s || null; }
