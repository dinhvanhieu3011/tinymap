// Cảnh OSM trên Stage: dựng mô hình từ OSM/quy hoạch (nhà, cây, đèn, đường, nước, xe), dựng dần theo ô, nhãn, chọn nhà, xem ngầm, xuất GLB.
import * as THREE from 'three';
import { makeMask } from './materials.js';
import { composeStatic, chunkify, composeChunk, makeChunkMaterials } from './compose.js';
import { Traffic, congestion } from './traffic.js';
import { paintTraffic } from './builders.js';
import { buildUtilities } from './utilities.js';
import { Stage } from './stage.js';

export class World extends Stage {
  constructor(host, { labelsEl, tipEl, onFrame } = {}) {
    // Stage đã bật vòng khung hình; khung đầu chạy ở requestAnimationFrame sau, khi các trường dưới đây đã có
    super(host, { onFrame });
    this.labelsEl = labelsEl;
    this.tipEl = tipEl;
    this.trafficOn = false;
    this.labels = [];
    this.buildings = [];
    this._bindPicking();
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
    this.chunks = null;
    this.buildingMeshes = [];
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
    this.setBounds(R); // radius, tầm xa camera, khung bóng đổ, maxDistance, hộp mưa

    const st = composeStatic(data);
    this.util = null;
    this.glowMesh = null;
    this.trafficMesh = null;
    for (const { name, object, cast, receive } of st.items) {
      if (object.isMesh) { object.castShadow = cast; object.receiveShadow = receive; } // nhóm (đèn giao thông) tự đặt từng mesh
      this.model.add(object);
      if (name === 'Nền') {
        this.groundMesh = object;
        if (data.utilities) { // hạ tầng ngầm ngay sau nền (giữ thứ tự cũ)
          this.util = buildUtilities(data.utilities, data.proj);
          this.model.add(this.util.group);
        }
      } else if (name === '_glow') this.glowMesh = object;
      else if (name === '_traffic') { this.trafficMesh = object; object.visible = this.trafficOn; this.trafficSpans = st.trafficSpans; }
    }
    this.junctions = st.junctions;
    const { trees, lamps } = st;
    this.lampCount = lamps.length;
    this.treePositions = trees; // kiểm thử (e2e): vị trí cây đã đặt
    this.treeCount = trees.length;

    this.traffic = new Traffic(st.network, areaRing, seed, data.trafficProfile || 'city');
    this.traffic.group.name = '_vehicles';
    this.model.add(this.traffic.group);

    // nhà, cây, đèn, pin mặt trời, xe đỗ: chia theo ô, dựng dần từ chỗ đang nhìn ra ngoài
    this._prepareChunks({ buildings, trees, lamps, solar: data.solar || [], parked: data.parked || [], seed });
    this.lampsOn = data.lampsOn !== false;
    if (this.glowMesh) this.glowMesh.visible = this.lampsOn;

    this._makeLabels(data.pois || []);

    if (!data.keepView) this.resetView();
    if (this._lastTime) this.setTime(this._lastTime);
    this.setUnderground(!!(this.util && this.undergroundOn));
    return { trees: trees.length, lamps: lamps.length, chunks: this.chunks.length };
  }

  setLamps(on) {
    this.lampsOn = on;
    if (this.glowMesh) this.glowMesh.visible = on;
    for (const c of this.chunks || []) if (c.lampGroup) c.lampGroup.visible = on;
  }

  // ---------------- dựng dần theo ô ----------------
  _prepareChunks({ buildings, trees, lamps, solar, parked, seed }) {
    const { chunks, chunkSize } = chunkify({ buildings, trees, lamps, solar, parked }, this.radius);
    this.chunkSize = chunkSize;
    this.chunks = chunks;
    this.chunkSeed = seed;
    this.treeLite = trees.length > 30000;
    this.chunkRoot = new THREE.Group();
    this.chunkRoot.name = 'Chi tiết';
    this.model.add(this.chunkRoot);
    this._mats = this._mats || makeChunkMaterials();
    this.buildingMeshes = [];
    this._lodAcc = 1;
    this._reportChunks();
  }

  _buildChunk(c) {
    const r = composeChunk(c, { mats: this._mats, chunkSeed: this.chunkSeed, treeLite: this.treeLite, lampsOn: this.lampsOn });
    for (const m of r.buildingMeshes) this.buildingMeshes.push(m);
    if (r.lampGroup) c.lampGroup = r.lampGroup;
    c.group = r.group;
    c.built = true;
    this.chunkRoot.add(r.group);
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

  // ---------------- thời gian, giao thông ----------------
  /** t: { utcMs, lat, lon, hour (giờ địa phương thập phân) } — Stage lo nắng/trời/sương, ở đây thêm giao thông theo giờ. */
  setTime(t) {
    const res = super.setTime(t);
    if (this.traffic) {
      const hour = t.hour;
      if (this._trafficHour == null || Math.abs(this._trafficHour - hour) > 0.08) {
        this._trafficHour = hour;
        this.vehicleCount = this.traffic.setHour(hour);
        if (this.trafficMesh) this.jammed = paintTraffic(this.trafficMesh.geometry, this.trafficSpans, rd => congestion(rd, hour));
      }
    }
    return res;
  }

  setTrafficOverlay(on) { this.trafficOn = on; if (this.trafficMesh) this.trafficMesh.visible = on; }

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
    if (!this.labels.length) return;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const v = new THREE.Vector3();
    for (const l of this.labels) {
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
      // hạ tầng kỹ thuật (ống, trạm, họng cứu hoả...) ưu tiên trước nhà
      const uHit = this.util ? this.raycast(e.clientX, e.clientY, this.util.pick.filter(m => m.parent.visible)) : null;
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
      const hit = this.buildingMeshes?.length ? this.raycast(e.clientX, e.clientY, this.buildingMeshes) : null;
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      if (!hit) {
        // mặt đất y = 0: báo toạ độ (x Đông, y Bắc) cho ngoài, vd. tra ô đất quy hoạch
        const g = this.groundAt(e.clientX, e.clientY);
        if (!g || !this.onGroundPick?.(g.x, g.y, sx, sy)) this.tipEl.hidden = true;
        return;
      }
      const b = hit.object.userData.buildings[hit.object.geometry.attributes.bIndex.getX(hit.face.a)];
      if (!b) return;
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
    } else if (b.source === 'survey') {
      lines.push(`<b>${escapeHtml(b.name || 'Công trình hiện trạng')}</b>`);
      lines.push(`Lô ${escapeHtml(b.lot || '?')} · khoanh từ ảnh vệ tinh 8/1/2026 (AI, chưa duyệt) · cao ${b.estimated ? 'ước lượng' : 'theo ' + escapeHtml(b.heightSource)}`);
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

  // ---------------- mỗi khung hình (Stage.frame gọi trước khi vẽ) ----------------
  tick(dt) {
    if (this.traffic) this.traffic.update(dt);
    this._pump();
    this._lodAcc += dt;
    if (this._lodAcc > 0.3 && this.chunks) { this._lodAcc = 0; for (const c of this.chunks) if (c.built) this._lodChunk(c); }
    this.camera.updateMatrixWorld(); // tick chạy trước render: cập nhật ma trận camera để nhãn chiếu đúng khung này
    this._updateLabels();
  }

  // ---------------- xuất ----------------
  async exportGLB() {
    const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
    this.buildAllChunks();
    for (const c of this.chunks || []) c.group.traverse(o => { if (o.userData.near) o.visible = true; });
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

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
