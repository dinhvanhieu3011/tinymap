// Trang thử lớp công trình (placement.js) khi saban.html chưa nối nó (Task 10 nối). Đóng gói bằng esbuild trong
// tests/e2e/placement-smoke.mjs và phục vụ ở /placement-harness.html của máy chủ thử.
//   ?du-an=<id> (mặc định mau). Bày ra window.harness = { stage, built, layer, glb, canh, assets, events, ready }.
import { Stage } from '../../../src/scene/stage.js';
import { buildSaban } from '../../../src/saban/scene.js';
import { createGlbCache } from '../../../src/saban/glb.js';
import { createPlacementLayer } from '../../../src/saban/placement.js';

const harness = { ready: false, events: [], error: null };
window.harness = harness;

async function main() {
  const id = new URLSearchParams(location.search).get('du-an') || 'mau';
  const res = await fetch(`/api/du-an/${encodeURIComponent(id)}/canh`);
  if (!res.ok) throw new Error(`Không tải được cảnh ${id}: HTTP ${res.status}`);
  const canh = await res.json();
  const stage = new Stage(document.getElementById('stage'), { onFrame: () => harness.built?.updateLabels() });
  const built = buildSaban(stage, canh);
  stage.setTime({ utcMs: Date.UTC(2026, 5, 1, 5, 0), lat: canh.duAn.goc.lat, lon: canh.duAn.goc.lon, hour: 12 });
  const assets = new Map(canh.thuVien.map(a => [a.id, a]));
  const glb = createGlbCache();
  const layer = createPlacementLayer({
    stage, proj: built.proj, glb, getAsset: aid => assets.get(aid),
    onChange: ev => harness.events.push(ev),
  });
  layer.setPlacements(canh.congTrinh);
  Object.assign(harness, { stage, built, layer, glb, canh, assets, ready: true });
}

main().catch(e => { harness.error = String(e?.stack || e); console.error(e); });
