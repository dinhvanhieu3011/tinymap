// Dòng sự kiện: sinh cảnh báo từ snapshot của sim (vượt ngưỡng = chuyển từ không vượt sang vượt).
import { QCVN40 } from './sim.js';

const TBA_AMBER = 85, GATE_AMBER = 10; // % tải, phút chờ

const f1 = x => (Math.round(x * 10) / 10).toString();
const cond = (key, kind, level, text, at) => ({ key, kind, level, text, at });

/** Chỉ tiêu nước thải đang vượt QCVN 40. */
function wwtpConds(w) {
  const out = [];
  for (const k of ['COD', 'BOD5', 'TSS']) {
    if (w[k] > QCVN40[k]) out.push(cond('wwtp:' + k, 'wwtp', 'red', `${k} ${Math.round(w[k])} mg/L vượt QCVN 40 (${QCVN40[k]})`, { site: 'xlnt' }));
  }
  const [lo, hi] = QCVN40.pH;
  if (w.pH < lo || w.pH > hi) out.push(cond('wwtp:pH', 'wwtp', 'red', `pH ${f1(w.pH)} ngoài khoảng QCVN 40 (${lo}–${hi})`, { site: 'xlnt' }));
  return out;
}

/** Mọi điều kiện cảnh báo đang đúng tại một snapshot. */
function conds(s) {
  const out = wwtpConds(s.water.wwtp);
  for (const t of s.power.tba) if (t.loadPct >= TBA_AMBER) out.push(cond('tba:' + t.id, 'tba', 'amber', `${t.id} tải ${Math.round(t.loadPct)}%`, { site: t.id }));
  for (const id of s.security.offline) out.push(cond('camera:' + id, 'camera', 'amber', `Camera ${id} mất tín hiệu`, { site: id }));
  for (const k of s.security.smoke) out.push(cond('smoke:' + k, 'smoke', 'red', `Báo khói tại lô ${k}`, { lot: k }));
  if (s.hasGates && s.traffic.gateWaitMin >= GATE_AMBER) out.push(cond('gate', 'gate', 'amber', `Cổng chờ ${Math.round(s.traffic.gateWaitMin)} phút`, { site: 'gate' }));
  for (const [k, l] of Object.entries(s.lots)) if (l.status === 'signed') out.push(cond('lot-signed:' + k, 'lot-signed', 'green', `Lô ${k} ký hợp đồng`, { lot: k }));
  for (const k of s.ghg.mandatory) out.push(cond('mandatory:' + k, 'mandatory', 'amber', `Lô ${k} thuộc diện kiểm kê KNK`, { lot: k }));
  return out;
}

/** Sự kiện mới giữa hai snapshot. prev=null: mọi thứ đang vượt tính là vừa vượt (trừ "ký hợp đồng", vì không có thay đổi nào được thấy). */
export function diffEvents(prev, cur) {
  const old = new Set(prev ? conds(prev).map(c => c.key) : []);
  const minute = Math.floor(cur.t / 60000), byId = new Map();
  for (const c of conds(cur)) {
    if (old.has(c.key) || (!prev && c.kind === 'lot-signed')) continue;
    const id = `${c.kind}:${c.at.lot ?? c.at.site}:${minute}`, e = byId.get(id);
    if (e) e.text += '; ' + c.text; // nhiều chỉ tiêu nước thải cùng phút => một sự kiện
    else byId.set(id, { id, t: cur.t, level: c.level, kind: c.kind, text: c.text, at: c.at, state: 'new' });
  }
  return [...byId.values()];
}

/**
 * eventsBetween có nhớ: kết quả diff từng bước được giữ lại, kéo thanh tua chỉ tính các phút chưa gặp.
 * Trả về đúng như eventsBetween(sim, t0, t1, stepMs). Đối tượng sự kiện dùng chung giữa các lần gọi — sao chép trước khi sửa.
 */
export function eventCache(sim, stepMs = 60000) {
  const diffs = new Map();
  return (t0, t1) => {
    let prev = sim.snapshot(t0);
    const out = diffEvents(null, prev).map(e => ({ ...e, seed: true })); // seed: đang vượt từ trước t0 (id mang phút t0, không ổn định)
    for (let t = t0 + stepMs; t <= t1; t += stepMs) {
      let d = diffs.get(t);
      if (!d) {
        if (diffs.size > 5000) diffs.clear(); // ponytail: xoá cả khi quá ~3 ngày phút; đủ cho tua 24 h
        const cur = sim.snapshot(t);
        diffs.set(t, d = diffEvents(prev ?? sim.snapshot(t - stepMs), cur));
        prev = cur;
      } else prev = null;
      out.push(...d);
    }
    return out;
  };
}

/**
 * Trực tiếp bắt sự kiện theo giây (id mang phút m), dựng lại theo lưới phút bắt ở mốc m+1 ⇒ cùng một sự kiện có thể lệch 1 phút trong id.
 */
const shiftId = (id, d) => id.replace(/-?\d+$/, m => String(+m + d));
const prevMinuteId = id => shiftId(id, -1);

/** Khoá chỗ của sự kiện (bỏ phút): 'kind:lô|điểm'. */
export const placeKey = e => `${e.kind}:${e.at.lot ?? e.at.site}`;
/** Ghi trạng thái người dùng đặt: theo id, và theo chỗ cho sự kiện seed của cửa sổ tua. */
export function setState(states, e, st) { states.set(e.id, st); states.set('@' + placeKey(e), st); }

/**
 * Sao chép sự kiện, gắn trạng thái đã đặt (tra id, id lệch ±1 phút; seed thì tra theo chỗ), để sống qua tua lại.
 * ponytail: seed tra theo chỗ nên trạng thái của lần vượt cũ ở cùng chỗ có thể dính sang; cần chính xác thì dò ngược lúc bắt đầu vượt.
 */
export const applyStates = (list, states) => list.map(e => ({ ...e, state: states.get(e.id) ?? states.get(shiftId(e.id, -1)) ?? states.get(shiftId(e.id, 1)) ?? (e.seed && states.get('@' + placeKey(e))) ?? e.state }));

/**
 * Gộp danh sách trực tiếp cũ (old, giữ nguyên) với bản dựng lại (fresh): chỉ lấy chuyển trạng thái thật sau `since`
 * (lúc rời trực tiếp — seed của cửa sổ dựng lại có t = đầu cửa sổ nên bị loại), bỏ trùng id hoặc id phút trước.
 */
export function mergeLive(old, fresh, since = -Infinity) {
  const have = new Set(old.map(e => e.id));
  return [...old, ...fresh.filter(f => f.t > since && !have.has(f.id) && !have.has(prevMinuteId(f.id)))].sort((a, b) => a.t - b.t);
}

/** Chạy diffEvents trên [t0, t1] (cho tua lại và mở màn). */
export function eventsBetween(sim, t0, t1, stepMs = 60000) {
  const out = [];
  let prev = null;
  for (let t = t0; t <= t1; t += stepMs) {
    const cur = sim.snapshot(t);
    out.push(...diffEvents(prev, cur));
    prev = cur;
  }
  return out;
}
