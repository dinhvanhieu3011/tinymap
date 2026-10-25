// "Tự chạy": máy quay đi qua các điểm chính, mở thẻ lô / cảnh báo, lặp tới khi huỷ (spec §6). Tất định, không ngẫu nhiên.

const byMax = (xs, f) => xs.reduce((a, b) => (f(b) > f(a) ? b : a), xs[0]);

/** Các điểm dừng cho một vòng: [{ module, target: { site | lot | event }, ms }]; thiếu dữ liệu ⇒ bỏ bước. */
export function tourSteps(snap, sim, events = []) {
  const steps = [{ module: 'overview', target: { site: null }, ms: 8000 }];
  const vacant = (sim?.lots || []).filter(l => l.leasable && l.status === 'vacant');
  if (vacant.length) steps.push({ module: 'lease', target: { lot: byMax(vacant, l => l.areaHa).key }, ms: 6000 });
  const tba = snap?.power?.tba || [];
  if (tba.length) steps.push({ module: 'energy', target: { site: byMax(tba, t => t.loadPct).id }, ms: 6000 });
  const red = (events || []).filter(e => e.level === 'red' && e.state !== 'done');
  if (red.length) steps.push({ module: 'security', target: { event: byMax(red, e => e.t) }, ms: 6000 });
  const mand = (snap?.ghg?.mandatory || []).filter(k => snap.lots?.[k]);
  if (mand.length) steps.push({ module: 'ghg', target: { lot: byMax(mand, k => snap.lots[k].co2tDay) }, ms: 6000 });
  return steps;
}

/** Chờ ms hoặc tới khi huỷ (không ném). */
const wait = (ms, signal) => new Promise(r => {
  const done = () => { clearTimeout(id); signal.removeEventListener('abort', done); r(); };
  const id = setTimeout(done, ms);
  signal.addEventListener('abort', done);
});

/**
 * twin: { sim, events, snap, setTime, setModule, setLevel?, selectLot, closeLot, flyLevel, flySite, focusEvent(e, { ack }), hideEvent?, formOpen?, world }.
 * ms: ghi đè thời gian mỗi điểm dừng (kiểm thử). Chuyến bay không được chờ ⇒ chuyến bay treo/bị huỷ không kẹt tour.
 */
export async function runTour(twin, { signal, ms } = {}) {
  const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  twin.setTime(null); // đang tua lại ⇒ về trực tiếp trước
  while (!signal.aborted) {
    for (const s of tourSteps(twin.snap, twin.sim, twin.events)) {
      if (signal.aborted) return;
      if (twin.formOpen?.()) return; // form sửa đang mở: dừng, không bỏ chỉnh chưa lưu
      const dur = ms ?? s.ms, { lot, site, event } = s.target;
      twin.setModule(s.module);
      twin.setLevel?.(lot || site || event ? 'lot' : 'site'); // điểm cận cảnh hiện là cấp "Lô"
      if (!lot) twin.closeLot();
      if (lot) { twin.selectLot(lot); twin.flyLevel('lot'); }
      else if (event) twin.focusEvent(event, { ack: false }); // tour không đánh dấu đã tiếp nhận
      else if (site) twin.flySite(site);
      else {
        twin.flyLevel('site');
        if (!still) { // xoay chậm ~45° quanh khu
          const id = setInterval(() => twin.world.rotate(45 * 100 / dur), 100);
          await wait(dur, signal);
          clearInterval(id);
          continue;
        }
      }
      await wait(dur, signal);
      if (event) twin.hideEvent?.();
    }
  }
}
