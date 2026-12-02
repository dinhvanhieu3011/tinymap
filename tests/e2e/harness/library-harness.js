// Trang thử thư viện GLB (library.js) đứng riêng. Đóng gói bằng esbuild trong tests/e2e/library-smoke.mjs.
//   ?w=<px> đặt bề rộng bảng. Bày ra window.harness = { lib, glb, used, layers, changed, conflicts, ready, error, fakeLib, fk }.
// fakeLib(id, opts) gắn MỘT thư viện thứ hai (#id, nằm ngang hàng) với api/glb/render giả để dựng các tình huống khó
// (xung đột rev, gửi chậm, treo giữa chừng…) mà máy chủ thật khó tạo ổn định.
import { createGlbCache } from '../../../src/saban/glb.js';
import { mountLibrary } from '../../../src/saban/library.js';
import { listModels, ApiConflict } from '../../../src/saban/api.js';

const harness = { ready: false, error: null, used: [], layers: [], changed: [], conflicts: [], fk: {} };
window.harness = harness;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** opts: { assets, png (tên ảnh PNG có thật trên máy chủ), mode: { preview: 'ok'|'conflict'|'slow', patch: 'ok'|'hold', replace: 'ok'|'trung', upload: 'ok' } } */
function fakeLib(id, { assets = [], png, mode = {} } = {}) {
  const host = document.createElement('div');
  host.id = id;
  host.className = 'fake-lib';
  host.style.cssText = 'position:fixed;left:340px;top:0;width:320px;height:700px;background:#16191e;overflow:auto';
  document.body.append(host);
  const f = { host, mode: { preview: 'ok', patch: 'ok', replace: 'ok', upload: 'ok', ...mode }, calls: { uploadPreview: 0, render: 0, patchModel: 0, uploadModel: 0, replaceModelFile: 0 }, conflicts: [], layers: [], used: [], hold: null };
  const byId = new Map(assets.map(a => [a.id, { ...a }]));
  let rev = 1;
  const api = {
    async uploadPreview(aid) {
      f.calls.uploadPreview++;
      if (f.mode.preview === 'conflict') throw new ApiConflict('rev cũ', { revHienTai: 9 });
      if (f.mode.preview === 'slow') await sleep(400);
      const a = { ...byId.get(aid), anh: png };
      byId.set(aid, a);
      return { mh: a, rev: ++rev };
    },
    async patchModel(aid, patch) {
      f.calls.patchModel++;
      if (f.mode.patch === 'hold') await new Promise(res => { f.hold = res; });
      const a = { ...byId.get(aid), ...patch };
      byId.set(aid, a);
      return { mh: a, rev: ++rev };
    },
    async uploadModel(file, { ten } = {}) {
      f.calls.uploadModel++;
      const n = byId.size;
      const a = { id: `up-${n}`, ten, loai: 'khac', file: `up-${n}.glb`, anh: png, heSo: 1, bbox: { x: 3000, y: 10, z: 10, min: [0, 0, 0], max: [3000, 10, 10] }, dungLuong: { goc: 10, toiUu: 5 } };
      byId.set(a.id, a);
      return { mh: a, canhBao: n === 0 ? ['nghi-sai-don-vi'] : [], rev: ++rev };
    },
    async replaceModelFile() {
      f.calls.replaceModelFile++;
      if (f.mode.replace === 'trung') throw new ApiConflict('trùng', { loi: 'trùng', trungVoi: 'mh-x' });
      throw new Error('không dùng');
    },
    async deleteModel() { return null; },
  };
  f.lib = mountLibrary(host, {
    assets: assets.map(a => ({ ...a })), placedCounts: new Map(),
    glb: { instantiate: async () => ({}) },
    render: async () => { f.calls.render++; return new Blob(['x'], { type: 'image/png' }); },
    api,
    onUse: a => f.used.push(a ? a.id : null),
    onConflict: e => f.conflicts.push(e.revHienTai),
    onLayers: s => f.layers.push(s),
  });
  harness.fk[id] = f;
  return f;
}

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
  Object.assign(harness, { lib, glb, fakeLib, ready: true });
}
main().catch(e => { harness.error = String(e?.stack || e); console.error(e); });
