// Trang thử thư viện GLB (library.js) đứng riêng. Đóng gói bằng esbuild trong tests/e2e/library-smoke.mjs.
//   ?w=<px> đặt bề rộng bảng. Bày ra window.harness = { lib, glb, used, layers, changed, conflicts, ready, error }.
import { createGlbCache } from '../../../src/saban/glb.js';
import { mountLibrary } from '../../../src/saban/library.js';
import { listModels } from '../../../src/saban/api.js';

const harness = { ready: false, error: null, used: [], layers: [], changed: [], conflicts: [] };
window.harness = harness;

async function main() {
  const w = Number(new URLSearchParams(location.search).get('w')) || 320;
  const host = document.getElementById('lib');
  host.style.width = `${w}px`;
  const d = await listModels();
  const glb = createGlbCache();
  const lib = mountLibrary(host, {
    assets: d.mh, placedCounts: new Map(), glb,
    onUse: a => harness.used.push(a ? a.id : null),
    onChanged: list => harness.changed.push(list.length),
    onConflict: e => harness.conflicts.push(e.revHienTai),
    onLayers: s => harness.layers.push(s),
  });
  Object.assign(harness, { lib, glb, ready: true });
}
main().catch(e => { harness.error = String(e?.stack || e); console.error(e); });
