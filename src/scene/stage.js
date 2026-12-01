// Sân khấu 3D dùng chung: renderer, camera, điều khiển, ánh sáng theo giờ, trời/sương, mưa, bay máy quay, vòng khung hình, xuất ảnh.
// Không phụ thuộc OSM/giao thông/nhà: trang nào cũng dựng cảnh riêng trên đó (World cho trang OSM, sa bàn cho trang lô).
import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { U } from './materials.js';
import { sunPosition } from './sun.js';
import { Basemap } from './basemap.js';
const lerp = (a, b, t) => a + (b - a) * t;
const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Stage {
  constructor(host, { onFrame } = {}) {
    this.host = host;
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
    this.style = 'default';
    this.weather = { kind: 'clear', cloud: 0 };
    this._last = performance.now();
    this._initRain();

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(host);
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  /** Bán kính khu R (m): tầm xa camera, khung bóng đổ, giới hạn lùi xa, hộp mưa. */
  setBounds(R) {
    this.radius = R;
    this.persp.far = Math.max(20000, R * 14); this.persp.updateProjectionMatrix();
    this.ortho.near = -R * 10; this.ortho.far = R * 20;

    // khung bóng đổ phủ khu
    const sc = this.sun.shadow.camera;
    sc.left = -R * 1.15; sc.right = R * 1.15; sc.top = R * 1.15; sc.bottom = -R * 1.15;
    sc.near = 1; sc.far = R * 6;
    sc.updateProjectionMatrix();
    this.sun.shadow.mapSize.set(R > 900 ? 4096 : 3072, R > 900 ? 4096 : 3072);
    if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }

    this.controls.maxDistance = R * 6;
    this._rainBox(R);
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
    return { altitudeDeg: altitude * 180 / Math.PI, bearing, night };
  }

  setWeather(w) {
    this.weather = w || { kind: 'clear', cloud: 0 };
    this.rain.visible = this.weather.kind === 'rain' || this.weather.kind === 'storm';
    if (this._lastTime) this.setTime(this._lastTime);
  }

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


  // ---------------- bay máy quay ----------------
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

  // ---------------- chọn điểm trên màn hình ----------------
  _ray(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    return ray;
  }
  /** Giao điểm gần nhất của tia qua điểm màn hình (clientX, clientY) với objects (không duyệt con), hoặc null. */
  raycast(clientX, clientY, objects) {
    return this._ray(clientX, clientY).intersectObjects(objects, false)[0] ?? null;
  }
  /** Điểm trên mặt đất y = 0 dưới (clientX, clientY): { x Đông, y Bắc } (m), hoặc null. */
  groundAt(clientX, clientY) {
    const g = this._ray(clientX, clientY).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
    return g ? { x: g.x, y: -g.z } : null;
  }

  // ---------------- vòng khung hình ----------------
  /** Việc riêng mỗi khung hình của lớp con (trước khi vẽ). */
  tick(dt) {} // eslint-disable-line no-unused-vars

  frame() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this._last) / 1000);
    this._last = now;
    U.uTime.value += dt;
    if (this._fly) this._stepFly();
    this.controls.update();
    if (this.rain.visible) this._stepRain(dt);
    this.tick(dt);
    this.renderer.render(this.scene, this.camera);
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
}

function rgbToHex(s) { return s || null; }
