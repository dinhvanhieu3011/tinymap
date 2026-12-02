// Trang thử lớp công trình (placement.js) khi saban.html chưa nối nó (Task 10 nối). Đóng gói bằng esbuild trong
// tests/e2e/placement-smoke.mjs và phục vụ ở /placement-harness.html của máy chủ thử.
//   ?du-an=<id> (mặc định mau). Bày ra window.harness = { stage, built, layer, glb, canh, assets, events, ready }.
import { World } from '../../../src/scene/world.js';
import { buildSaban } from '../../../src/saban/scene.js';
import { createGlbCache } from '../../../src/saban/glb.js';
import { createPlacementLayer } from '../../../src/saban/placement.js';
import { PAGE_MIN_INSTANCES } from '../../../src/saban/placement-logic.js';

const harness = { ready: false, events: [], error: null };
window.harness = harness;

async function main() {
  const id = new URLSearchParams(location.search).get('du-an') || 'mau';
  const res = await fetch(`/api/du-an/${encodeURIComponent(id)}/canh`);
  if (!res.ok) throw new Error(`Không tải được cảnh ${id}: HTTP ${res.status}`);
  const canh = await res.json();
  const host = document.getElementById('stage');
  const tip = document.createElement('div'); tip.hidden = true; host.appendChild(tip);
  const stage = new World(host, { labelsEl: host, tipEl: tip, onFrame: () => harness.built?.updateLabels() });
  const built = buildSaban(stage, canh);
  stage.setTime({ utcMs: Date.UTC(2026, 5, 1, 5, 0), lat: canh.duAn.goc.lat, lon: canh.duAn.goc.lon, hour: 12 });
  const assets = new Map(canh.thuVien.map(a => [a.id, a]));
  const glb = createGlbCache();
  const make = (opts = {}) => createPlacementLayer({
    stage, proj: built.proj, glb, getAsset: aid => assets.get(aid),
    onChange: ev => harness.events.push(ev), ...opts,
  });
  const layer = make();
  layer.setPlacements(canh.congTrinh);
  /** Dựng lại lớp với tuỳ chọn khác (vd. { page: true } → ngưỡng instancing của trang: mọi lớp từ 6 chỗ). */
  harness.recreate = ({ page = false } = {}) => {
    harness.layer.dispose();
    harness.layer = make(page ? { minInstances: PAGE_MIN_INSTANCES } : {});
    return true;
  };
  Object.assign(harness, { stage, built, layer, glb, canh, assets, ready: true });
}

main().catch(e => { harness.error = String(e?.stack || e); console.error(e); });
