// Nền ẢNH VỆ TINH của sa bàn (Esri World Imagery) — lớp riêng của trang sa bàn, không dùng Basemap chung (một mức zoom, mờ dần,
// tối đa 160 ô — ở khu 8 × 5 km chỉ được z15, nhoè khi nhìn gần).
//   - nhiều tầng (imagery-plan.js): z13/z15 tĩnh quanh khu, z16–z18 động quanh điểm nhìn (z18 = mức cao nhất Esri có ở đây);
//   - ĐỤC hoàn toàn, không mờ dần trong khu; vẽ TRƯỚC mọi thứ (renderOrder âm), không ghi/không thử chiều sâu → không "đánh
//     nhau" chiều sâu với mặt đất/đường/sân của cảnh (nguyên nhân sọc trắng răng cưa ở mép khu khi ảnh nằm dưới nền 0,4 m và
//     camera ở xa ~8 km: sai số chiều sâu ~ vài mét). Tầng chi tiết vẽ sau tầng thô (renderOrder theo z).
//   - chiếu sáng như mái nhà (MeshStandard nhám, nhận bóng đổ): mặt phẳng nằm ngang có cùng hệ số sáng với mái bằng → mái lấy màu
//     từ ảnh (mau_mai) hiện ra đúng tông với ảnh xung quanh.
//   - ô đã tải giữ lại (tối đa MAX_DYN ô động, bỏ ô cũ nhất ngoài kế hoạch hiện tại); trình duyệt đệm HTTP (Esri max-age 1 ngày).
import * as THREE from 'three';
import { defaultLevels, planTiles } from './imagery-plan.js';

const MAX_DYN = 700;
const PARALLEL = 6;

export function createImagery(stage) {
  const group = new THREE.Group();
  group.name = '_anh-ve-tinh';
  stage.scene.add(group);
  const loader = new THREE.TextureLoader();
  loader.setCrossOrigin('anonymous');
  const maxAniso = Math.min(8, stage.renderer.capabilities.getMaxAnisotropy?.() || 1);

  let st = null; // { provider, proj, levels, tiles: Map key → { mesh, dyn, used } , queue, inflight, token }
  let token = 0;
  const stats = { requested: 0, loaded: 0, failed: 0, maxZ: 0 };
  let lastKey = '', lastPlanAt = 0;
  let onError = null;

  function material(tex) {
    const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 1, metalness: 0, envMapIntensity: 0.9, depthWrite: false, depthTest: false });
    return m;
  }

  function clear() {
    token++;
    for (const t of st?.tiles.values() || []) { group.remove(t.mesh); t.mesh.geometry.dispose(); t.mesh.material.map?.dispose(); t.mesh.material.dispose(); }
    st = null;
    lastKey = '';
    Object.assign(stats, { requested: 0, loaded: 0, failed: 0, maxZ: 0 });
  }

  /** provider: { url (mẫu {z}/{x}/{y}), maxZoom }; proj; siteBB: hộp khu (mét cục bộ). */
  function show(provider, proj, siteBB) {
    clear();
    const maxZ = provider.maxZoom ?? 18;
    st = { provider, proj, levels: defaultLevels(siteBB).filter(l => l.z <= maxZ), tiles: new Map(), queue: [], inflight: 0, token };
    update(true);
  }

  function viewOf() {
    const c = stage.controls.target, p = stage.camera.position;
    return { x: c.x, y: -c.z, d: p.distanceTo(c) };
  }

  function pump() {
    if (!st) return;
    while (st.inflight < PARALLEL && st.queue.length) {
      const t = st.queue.shift();
      if (st.tiles.has(t.key)) continue;
      const tok = token, s = st;
      s.inflight++;
      stats.requested++;
      const url = s.provider.url.replaceAll('{z}', t.z).replaceAll('{x}', t.x).replaceAll('{y}', t.y);
      s.tiles.set(t.key, { mesh: null, dyn: t.dyn, used: performance.now(), pending: true });
      loader.load(url, tex => {
        s.inflight--;
        if (tok !== token) { tex.dispose(); return; }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = maxAniso;
        const g = new THREE.PlaneGeometry(t.x1 - t.x0, t.y1 - t.y0);
        g.rotateX(-Math.PI / 2);
        g.translate((t.x0 + t.x1) / 2, 0, -(t.y0 + t.y1) / 2);
        const mesh = new THREE.Mesh(g, material(tex));
        mesh.name = 'Ảnh ' + t.key;
        mesh.receiveShadow = true;
        mesh.renderOrder = -100 + t.z; // thô trước, chi tiết sau; tất cả trước cảnh
        group.add(mesh);
        const rec = s.tiles.get(t.key);
        if (rec) { rec.mesh = mesh; rec.pending = false; } else { group.remove(mesh); g.dispose(); mesh.material.dispose(); tex.dispose(); }
        stats.loaded++;
        stats.maxZ = Math.max(stats.maxZ, t.z);
        pump();
      }, undefined, () => {
        s.inflight--;
        if (tok !== token) return;
        s.tiles.delete(t.key);
        stats.failed++;
        if (stats.failed === 4 && stats.loaded === 0) onError?.();
        pump();
      });
    }
  }

  /** Gọi mỗi khung hình: điểm nhìn đổi đáng kể (≥ 15 % khoảng cách hoặc dời ≥ 8 % khoảng cách) → lập lại kế hoạch ô. */
  function update(force = false) {
    if (!st) return;
    const v = viewOf();
    const q = Math.max(20, v.d * 0.08);
    const key = `${Math.round(v.x / q)},${Math.round(v.y / q)},${Math.round(Math.log(v.d) / 0.15)}`;
    const now = performance.now();
    if (!force && (key === lastKey || now - lastPlanAt < 250)) return;
    lastKey = key; lastPlanAt = now;
    const plan = planTiles(st.levels, v, st.proj);
    const want = new Set(plan.map(t => t.key));
    for (const k of want) { const r = st.tiles.get(k); if (r) r.used = now; }
    st.queue = plan.filter(t => !st.tiles.has(t.key));
    // giới hạn ô động: bỏ ô động cũ nhất không thuộc kế hoạch hiện tại
    const dyn = [...st.tiles.entries()].filter(([k, r]) => r.dyn && !r.pending && !want.has(k));
    const nDyn = [...st.tiles.values()].filter(r => r.dyn).length;
    if (nDyn > MAX_DYN) {
      dyn.sort((a, b) => a[1].used - b[1].used);
      for (const [k, r] of dyn.slice(0, nDyn - MAX_DYN)) {
        group.remove(r.mesh); r.mesh.geometry.dispose(); r.mesh.material.map?.dispose(); r.mesh.material.dispose(); st.tiles.delete(k);
      }
    }
    pump();
  }

  return {
    group, show, clear, update,
    get stats() { return { ...stats, tiles: st ? [...st.tiles.values()].filter(r => r.mesh).length : 0, queued: st?.queue.length ?? 0, inflight: st?.inflight ?? 0 }; },
    /** Ô đã tải của mức z (kiểm thử). */
    tilesAt: z => (st ? [...st.tiles.entries()].filter(([k, r]) => r.mesh && k.startsWith(z + '/')).length : 0),
    set onError(fn) { onError = fn; },
    get active() { return !!st; },
    dispose() { clear(); stage.scene.remove(group); },
  };
}
