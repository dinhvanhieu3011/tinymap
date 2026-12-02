// Trang thử thẻ công trình (card.js) + bảng lô mở rộng (panel.js). Đóng gói bằng esbuild trong tests/e2e/card-smoke.mjs.
//   ?sheet=1 → bố cục thật của sa bàn (.sb-main: thẻ là .sb-card, tấm đáy ở < 720 px); mặc định: hai cột cạnh nhau.
// window.harness = { card, panel, patches, calls, mode, release(), extras, lots, ready, error, setSnap(v) }.
import { mountPlacementCard } from '../../../src/saban/card.js';
import { mountPanel, renderOutsideList } from '../../../src/saban/panel.js';
import { makeEllipsoidProjection } from '../../../src/saban/proj.js';
import * as vn from '../../../src/saban/vn2000.js';

const harness = {
  ready: false, error: null, patches: [], calls: { del: [], dup: [], close: 0, detail: [], pick: [] },
  mode: 'ok', hold: null, snap: null, extras: {}, assets: {}, lots: [],
};
window.harness = harness;
window.vn = vn;
window.makeEllipsoidProjection = makeEllipsoidProjection;
harness.release = (err) => { const h = harness.hold; harness.hold = null; if (h) (err ? h.rej(new Error(err)) : h.res()); };

// harness.actionMode = 'hold' -> onDuplicate/onDelete tra Promise cho harness.releaseAction(); mac dinh tra undefined
const actionPromise = () => (harness.actionMode === 'hold' ? new Promise(res => { harness.actionHold = res; }) : undefined);
harness.releaseAction = () => { const h = harness.actionHold; harness.actionHold = null; if (h) h(); };

async function main() {
  const q = new URLSearchParams(location.search);
  const canh = await (await fetch('/api/du-an/mau/canh')).json();
  harness.lots = canh.lo;
  const lotMa = new Map(canh.lo.map(l => [l.id, l.ma]));
  const root = document.getElementById('root');
  let cardEl, panelEl, lotCardEl, outsideEl;
  if (q.get('sheet')) {
    root.className = 'sb';
    root.innerHTML = '<div class="sb-top"></div><div class="sb-main"><div class="sb-stage"></div><aside class="sb-panel" id="panel"></aside><section class="sb-card" id="lot-card" hidden></section><section class="sb-card" id="pc-card" hidden></section></div>';
    panelEl = document.getElementById('panel'); lotCardEl = document.getElementById('lot-card'); cardEl = document.getElementById('pc-card');
  } else {
    root.style.cssText = 'display:flex;gap:12px;height:100vh;align-items:flex-start';
    root.innerHTML = '<aside class="sb-panel" id="panel" style="width:320px;height:100vh;flex:none"></aside><div style="width:340px;flex:none;max-height:100vh;overflow:auto"><section id="pc-card"></section><div id="outside" style="padding:8px"></div></div>';
    panelEl = document.getElementById('panel'); cardEl = document.getElementById('pc-card'); outsideEl = document.getElementById('outside');
  }
  const getAsset = id => harness.assets[id] || null;
  harness.getAsset = getAsset;
  const card = mountPlacementCard(cardEl, {
    getAsset,
    lotTitle: id => lotMa.get(id) || id,
    onPatch: (id, patch) => {
      harness.patches.push({ id, patch: JSON.parse(JSON.stringify(patch)) });
      if (harness.mode === 'hold') return new Promise((res, rej) => { harness.hold = { res, rej }; });
      if (harness.mode === 'reject') return Promise.reject(new Error('máy chủ từ chối'));
      return undefined;
    },
    onDelete: id => { harness.calls.del.push(id); return actionPromise(); },
    onDuplicate: id => { harness.calls.dup.push(id); return actionPromise(); },
    onClose: () => { harness.calls.close++; },
    onOpenDetail: ct => { harness.calls.detail.push(ct.id); },
    snapAngle: () => harness.snap,
  });
  const panel = mountPanel(panelEl, {
    lots: canh.lo, loXayDung: canh.duAn?.loXayDung || [], cardEl: lotCardEl || null,
    getAsset,
    onPick: () => {},
    onPickPlacement: id => harness.calls.pick.push(id),
    ...(q.get('legacy') ? {} : { getLotExtras: id => harness.extras[id] || { cts: [], density: null, choDat: [] } }),
  });
  Object.assign(harness, { card, panel, renderOutside: (cts) => outsideEl && renderOutsideList(outsideEl, cts, getAsset, id => harness.calls.pick.push(id)), ready: true });
}
main().catch(e => { harness.error = String(e?.stack || e); console.error(e); });
