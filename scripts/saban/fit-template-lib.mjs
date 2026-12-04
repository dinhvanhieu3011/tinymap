// Khớp mẫu GLB "cả lô" của chủ dự án vào một lô thật — phần THUẦN (không gltf-transform, không mạng). Test: tests/fit-template.test.mjs.
//
// Ý chủ dự án: LÕI mẫu (nhà xưởng, văn phòng, nhà bảo vệ, hành lang, bãi kỹ thuật… — cây con `buildings` và các khối công trình
// cùng cấp) đã xuất ĐÚNG, giữ nguyên kích thước thật. Chỉ sửa theo lô: KÍCH THƯỚC (chỉ khi lõi + lùi 6 m không lọt lô mới thu nhỏ
// ĐỀU cả mẫu, sàn 0,6), HƯỚNG (mặt tiền — phía Nam mẫu, +z glTF — quay ra tim đường gần nhất), bỏ NỀN/CÂY/NHÀ/TƯỜNG thừa: nền và
// sân dựng lại theo hình lô, hàng rào chạy dọc ranh lô (chừa cổng ở mặt tiền), cây ngoài lô / đè nhà / đè sân bỏ, thêm cây dọc rào.
//
// Hệ toạ độ:
//   - "mặt bằng mẫu" (px Đông, py Bắc) = (x, −z) của glTF mẫu; gốc = góc tây-nam lô mẫu, lô mẫu = [0, W] × [0, D], mặt tiền py = 0.
//   - "cục bộ" (x Đông, y Bắc, m) = toạ độ trang sa bàn (makeEllipsoidProjection quanh duAn.goc).
//   - phép đặt: cục bộ = O + R(xoay) · (s · mặt bằng mẫu); xoay = độ theo chiều kim đồng hồ từ Bắc (như footprintRing trong lots.js):
//     x' = px·cosθ + py·sinθ, y' = −px·sinθ + py·cosθ.
import polygonClipping from 'polygon-clipping';
import { distToSegment, pointInPolygon, ringArea, cleanRing } from '../../src/geo.js';
import { orientedRectOf } from './auto-fill-lib.mjs';
import { planInternalRoad, vergeTrees, yardTrees, inMp } from '../../src/saban/duong-noi-bo.js';

const D2R = Math.PI / 180;
export const FIT_DEFAULTS = {
  setback: 6,          // lùi tối thiểu lõi → ranh lô (m)
  minScale: 0.6,       // sàn thu nhỏ đều
  mainShare: 0.1,      // khối "chính" của lõi: đáy ≥ 10 % khối lớn nhất (phải lọt lô); khối nhỏ hơn ra ngoài lô thì bỏ
  keepInside: 0.95,    // khối phụ / vật sân giữ khi ≥ 95 % đáy trong lô
  groundInset: 0.5,    // nền = lô co 0,5 m
  fenceInset: 0.3,     // tim hàng rào cách ranh 0,3 m
  gateWidth: 14,       // cổng (m)
  pavingPad: 6,        // sân bê tông quanh mỗi khối lõi (m)
  pavingInset: 3,      // sân cách rào ≥ 3 m (dải cỏ + hàng cây)
  driveWidth: 10,      // đường vào từ cổng
  treeInset: 3,        // hàng cây mới cách rào 3 m
  roadRadius: 200,     // chỉ xét tim đường trong bán kính này quanh lô
  step: 2,             // bước dò vị trí (m)
};

const r2 = v => Math.round(v * 100) / 100 + 0;
const norm360 = d => { let v = ((d % 360) + 360) % 360; v = Math.round(v * 1e6) / 1e6; return v >= 360 ? 0 : v + 0; };
const closed = r => [...r.map(p => [p[0], p[1]]), [r[0][0], r[0][1]]];
const open = r => (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r.slice());
const ccw = r => (ringArea(r) < 0 ? r.slice().reverse() : r);

/** Phép đặt mẫu → cục bộ và ngược lại. */
export function makeXf({ xoay = 0, s = 1, ox = 0, oy = 0 }) {
  const c = Math.cos(xoay * D2R), sn = Math.sin(xoay * D2R);
  return {
    xoay, s, ox, oy,
    fwd: ([px, py]) => [ox + s * (px * c + py * sn), oy + s * (-px * sn + py * c)],
    inv: ([x, y]) => { const dx = (x - ox) / s, dy = (y - oy) / s; return [dx * c - dy * sn, dx * sn + dy * c]; },
    /** hướng (vectơ đơn vị) của trục mẫu sau phép xoay */
    dir: ([px, py]) => [px * c + py * sn, -px * sn + py * c],
  };
}

/** Hình chữ nhật mặt bằng mẫu [x0, y0, x1, y1] → 4 điểm cục bộ (CCW). */
export const rectWorld = (xf, [x0, y0, x1, y1], pad = 0) => [[x0 - pad, y0 - pad], [x1 + pad, y0 - pad], [x1 + pad, y1 + pad], [x0 - pad, y1 + pad]].map(p => xf.fwd(p));

/** Bốn cạnh của hình chữ nhật bao nhỏ nhất (CCW): { a, b, mid, n (pháp tuyến ra ngoài), t, len, xoay (mặt tiền mẫu nhìn theo n) }. */
export function lotEdges(ring) {
  const r = orientedRectOf(ring);
  if (!r) return null;
  const C = r.corners, out = [];
  for (let i = 0; i < 4; i++) {
    const a = C[i], b = C[(i + 1) % 4], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n = [t[1], -t[0]]; // CCW: phải = ra ngoài
    // mặt tiền mẫu (hướng Nam (0,−1)) sau xoay θ = (−sinθ, −cosθ) = n
    out.push({ i, a, b, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], n, t, len: L, xoay: norm360(Math.atan2(-n[0], -n[1]) / D2R) });
  }
  return { edges: out, rect: r, long: Math.max(r.lenU, r.lenV), short: Math.min(r.lenU, r.lenV) };
}

/** Khoảng cách TRUNG BÌNH (5 điểm dọc đoạn [a, b]) tới MÉP đường gần nhất (tim − nửa bề rộng) — góc lô chạm đường bên không thắng cạnh thật sự nằm dọc đường. roads: [{ pts, width }]. */
export function edgeRoadDistance(a, b, roads, radius = 200) {
  let sum = 0;
  for (let k = 0; k <= 4; k++) {
    let best = radius;
    const p = [a[0] + ((b[0] - a[0]) * k) / 4, a[1] + ((b[1] - a[1]) * k) / 4];
    for (const r of roads) for (let i = 1; i < r.pts.length; i++) {
      const q0 = r.pts[i - 1], q1 = r.pts[i];
      if (Math.min(q0[0], q1[0]) > p[0] + radius || Math.max(q0[0], q1[0]) < p[0] - radius || Math.min(q0[1], q1[1]) > p[1] + radius || Math.max(q0[1], q1[1]) < p[1] - radius) continue;
      const d = distToSegment(p[0], p[1], q0[0], q0[1], q1[0], q1[1]) - (r.width || 0) / 2;
      if (d < best) best = d;
    }
    sum += best;
  }
  return sum / 5;
}

/** Hình chữ nhật (4 điểm) nằm trọn trong đa giác lô (vòng ngoài + lỗ)? Đỉnh trong lô và không đỉnh lô nào lọt vào hình. */
export function rectInside(rect, lotRings) {
  if (!rect.every(([x, y]) => pointInPolygon(x, y, lotRings))) return false;
  for (const ring of lotRings) for (const [x, y] of ring) if (pointInPolygon(x, y, [rect])) return false;
  return true;
}

const mpArea = mp => mp.reduce((s, poly) => s + poly.reduce((t, r, i) => t + (i ? -1 : 1) * Math.abs(ringArea(open(r))), 0), 0);
/** Tỉ lệ diện tích vành nằm trong lô. */
export function shareInside(ring, lotRings) {
  const a = Math.abs(ringArea(ring));
  if (!(a > 0)) return 0;
  try { return mpArea(polygonClipping.intersection([closed(ring)], lotRings.map(closed))) / a; } catch {
    let hit = 0; const n = 12, [p, q, , s] = ring;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const u = (i + 0.5) / n, v = (j + 0.5) / n; if (pointInPolygon(p[0] + (q[0] - p[0]) * u + (s[0] - p[0]) * v, p[1] + (q[1] - p[1]) * u + (s[1] - p[1]) * v, lotRings)) hit++; }
    return hit / (n * n);
  }
}
const overlapArea = (a, b) => { try { return mpArea(polygonClipping.intersection([closed(a)], [closed(b)])); } catch { return 0; } };

/**
 * Co vành CCW vào trong d mét (dời cạnh song song, giao các cạnh kề — đủ cho lô quy hoạch gần lồi). Cạnh ngắn < 0,05 m bỏ trước.
 */
export function insetRing(ring, d) {
  const r = ccw(cleanRing(open(ring)).filter((p, i, a) => Math.hypot(p[0] - a[(i + 1) % a.length][0], p[1] - a[(i + 1) % a.length][1]) > 0.05));
  const n = r.length, lines = [];
  for (let i = 0; i < n; i++) {
    const a = r[i], b = r[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L; // trái = vào trong
    lines.push({ p: [a[0] + nx * d, a[1] + ny * d], t: [(b[0] - a[0]) / L, (b[1] - a[1]) / L] });
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const A = lines[(i + n - 1) % n], B = lines[i];
    const den = A.t[0] * B.t[1] - A.t[1] * B.t[0];
    if (Math.abs(den) < 1e-9) { out.push(B.p); continue; }
    const u = ((B.p[0] - A.p[0]) * B.t[1] - (B.p[1] - A.p[1]) * B.t[0]) / den;
    const q = [A.p[0] + A.t[0] * u, A.p[1] + A.t[1] * u];
    // góc rất nhọn: kẹp điểm giao không đi quá xa
    out.push(Math.hypot(q[0] - r[i][0], q[1] - r[i][1]) > d * 6 ? [r[i][0] + (B.p[0] - r[i][0]) + (A.p[0] - r[i][0]), r[i][1] + (B.p[1] - r[i][1]) + (A.p[1] - r[i][1])] : q);
  }
  return out;
}

/**
 * Đặt mẫu vào lô.
 * info: { W, D, items: [{ name, kind: 'nha' | 'loi' | 'san', role?, rect: [x0, y0, x1, y1] (mặt bằng mẫu) }],
 *         trees: [{ name, x, y }], gate: [x, y] (mặt bằng mẫu), treeSpacing }
 *   kind 'nha'  = khối nhà trong `buildings`/`process_units` (bỏ được nếu thừa);
 *   kind 'loi'  = khối lõi khác cùng cấp (trạm phân phối, dây chuyền xử lý…) — coi như nhà;
 *   kind 'san'  = vật trong `site` không phải nền/sân/rào/cây (cột cờ, cột đèn, bảng hiệu…) — giữ nếu trong lô.
 * lot: { rings: [vành ngoài CCW, ...lỗ] } (cục bộ); roads: [{ pts, width }].
 * → { ok: true, xoay, s, xf, edge, roadDist, keep: Set<name>, bo: { nha, tuong:[], khac, cay }, main: name[], candidates }
 *   | { ok: false, lyDo, candidates }.
 */
export function fitPlacement(info, lot, roads = [], opts = {}) {
  // đường nội bộ (opts.ringSetback = dải cỏ + rộng vòng + khoảng hở): thử trước lõi lùi đủ chỗ cho vòng quanh nhà — tỉ lệ 1, cùng
  // cạnh mặt tiền với cách khớp thường; không được → cách khớp thường (lùi 6 m, vòng lùi xuống chữ U)
  // ringSetback: số hoặc mảng (giảm dần — vòng đủ rộng rồi hẹp dần); lấy mức lùi lớn nhất khớp được
  if (opts.ringSetback != null) {
    const { ringSetback, ...rest } = opts;
    const base = fitPlacement(info, lot, roads, rest);
    if (!base.ok) return base;
    for (const sb of [].concat(ringSetback).filter(v => v > (rest.setback ?? FIT_DEFAULTS.setback))) {
      const ring = fitPlacement(info, lot, roads, { ...rest, setback: sb, noScale: true });
      if (ring.ok && ring.s === 1 && base.s === 1 && ring.edge?.i === base.edge?.i && ring.bo.nha.length <= base.bo.nha.length) return { ...ring, ringFit: sb };
    }
    return { ...base, ringFit: false };
  }
  const o = { ...FIT_DEFAULTS, ...opts };
  const lotRings = lot.rings.map(r => open(r));
  const outer = ccw(lotRings[0]);
  const E = lotEdges(outer);
  if (!E) return { ok: false, lyDo: 'lô suy biến', candidates: [] };
  const items = info.items.filter(it => it.kind === 'nha' || it.kind === 'loi');
  const area = it => (it.rect[2] - it.rect[0]) * (it.rect[3] - it.rect[1]);
  const maxA = Math.max(0, ...items.map(area));
  if (!items.length) return { ok: false, lyDo: 'mẫu không có khối lõi', candidates: [] };
  const tplLongLateral = info.W >= info.D; // trục dài của mẫu: ngang (theo mặt tiền) hay sâu
  // lõi đầy đủ (mọi khối) trước, ở tỉ lệ 1; không lọt → chỉ khối chính (≥ mainShare khối lớn nhất), khối phụ ra ngoài lô thì bỏ;
  // vẫn không lọt ở tỉ lệ 1 → thu nhỏ đều (chỉ với khối chính)
  const full = items, mainOnly = items.filter(it => area(it) >= o.mainShare * maxA - 1e-9);
  // theo từng cạnh: lõi đầy đủ ở tỉ lệ 1, không được thì lõi chính ở tỉ lệ 1 (khối phụ thừa bỏ sau); chọn cạnh: không thu nhỏ →
  // gần đường nhất → ít bỏ khối → trục dài theo cạnh dài lô
  const A1 = tryCore(full, false), A2 = mainOnly.length < full.length ? tryCore(mainOnly, false) : A1;
  let res = { candidates: A1.candidates.map((c, k) => (c.xf ? { ...c, main: full, tier: 0 } : A2.candidates[k].xf ? { ...A2.candidates[k], main: mainOnly, tier: 1 } : { ...c, main: full, tier: 2 })) };
  res.fit = res.candidates.filter(c => c.xf);
  if (!res.fit.length && !o.noScale) { const A3 = tryCore(mainOnly, true); res = { candidates: A3.candidates.map(c => ({ ...c, main: mainOnly, tier: 2 })) }; res.fit = res.candidates.filter(c => c.xf); }
  return finish(res);

  function tryCore(main, allowScale) {
  // khung lõi (mặt bằng mẫu)
  const core = [Math.min(...main.map(i => i.rect[0])), Math.min(...main.map(i => i.rect[1])), Math.max(...main.map(i => i.rect[2])), Math.max(...main.map(i => i.rect[3]))];
  const coreW = core[2] - core[0], coreD = core[3] - core[1];

  /** Với xoay θ (mặt tiền nhìn ra cạnh `edge`), tỉ lệ s: tìm gốc đặt sao cho mọi khối chính (nới lùi) lọt lô. */
  const place = (edge, s) => {
    const xf0 = makeXf({ xoay: edge.xoay, s });
    const lat = xf0.dir([1, 0]), dep = xf0.dir([0, 1]); // trục ngang mẫu, trục sâu (vào lô)
    // vị trí gốc: tâm ngang khung lõi ↔ giữa cạnh mặt tiền; vạch mặt tiền mẫu (py = 0) trùng cạnh lô
    const cMid = (core[0] + core[2]) / 2;
    const base = [edge.mid[0] - lat[0] * cMid * s, edge.mid[1] - lat[1] * cMid * s];
    const ok = (da, db) => {
      const ox = base[0] + lat[0] * da + dep[0] * db, oy = base[1] + lat[1] * da + dep[1] * db;
      const xf = makeXf({ xoay: edge.xoay, s, ox, oy });
      for (const it of main) if (!rectInside(rectWorld(xf, it.rect, o.setback / s), lotRings)) return null;
      return xf;
    };
    const A = edge.len, B = Math.max(edge.len, E.long);
    const cand = [];
    for (let db = 0; db <= B; db += o.step) for (let da = -A / 2; da <= A / 2 + 1e-9; da += o.step) cand.push([da, db, Math.abs(da) + db * 0.5]);
    cand.sort((p, q) => p[2] - q[2] || p[1] - q[1] || p[0] - q[0]);
    for (const [da, db] of cand) { const xf = ok(da, db); if (xf) return xf; }
    return null;
  };
  // khung lõi + lùi phải ≤ kích thước khung lô thì mới dò (bỏ nhanh)
  const roughFits = (edge, s) => {
    const along = edge.len, across = edge.i % 2 === E.edges[0].i % 2 ? (E.edges[1].len) : (E.edges[0].len);
    return coreW * s + 2 * o.setback <= along + 1e-6 && coreD * s + 2 * o.setback <= across + 1e-6;
  };
  const candidates = [];
  for (const edge of E.edges) {
    const roadDist = edgeRoadDistance(edge.a, edge.b, roads, o.roadRadius);
    let xf = roughFits(edge, 1) ? place(edge, 1) : null, s = 1;
    if (!xf && allowScale) {
      let lo = o.minScale, hi = 1, best = null;
      if (roughFits(edge, lo)) best = place(edge, lo);
      if (best) {
        for (let k = 0; k < 7; k++) { const m = (lo + hi) / 2; const x = roughFits(edge, m) ? place(edge, m) : null; if (x) { lo = m; best = x; } else hi = m; }
        s = Math.floor(lo * 100) / 100;
        xf = place(edge, s) || best; s = xf.s;
      }
    }
    // trục dài mẫu dọc cạnh dài lô?
    const edgeIsLong = edge.len >= E.long - 1e-6;
    const aligned = tplLongLateral ? edgeIsLong : !edgeIsLong;
    candidates.push({ edge: edge.i, xoay: edge.xoay, s: xf ? xf.s : 0, roadDist: r2(roadDist), aligned, xf });
  }
  return { main, candidates, fit: candidates.filter(c => c.xf) };
  }

  function finish({ candidates, fit }) {
  if (!fit.length) return { ok: false, lyDo: `lõi mẫu (+ lùi ${o.setback} m) không lọt lô kể cả thu nhỏ còn ${Math.round(o.minScale * 100)} %`, candidates: candidates.map(({ xf, main: _m, ...c }) => c) };
  // ưu tiên: không phải thu nhỏ (tỉ lệ lớn nhất, làm tròn 0,01) → mặt tiền gần đường nhất → trục dài theo cạnh dài lô
  fit.sort((p, q) => (Math.round(q.s * 100) - Math.round(p.s * 100)) || (Math.round(p.roadDist / 5) - Math.round(q.roadDist / 5)) || (p.tier - q.tier) || (q.aligned - p.aligned) || (p.roadDist - q.roadDist) || (p.edge - q.edge));
  const pick = fit[0], main = pick.main;
  const xf = pick.xf;
  // giữ / bỏ khối phụ và vật sân
  const keep = new Set(main.map(i => i.name));
  const kept = main.map(i => rectWorld(xf, i.rect));
  const bo = { nha: [], tuong: [], khac: [], cay: 0 };
  const rest = info.items.filter(it => !keep.has(it.name)).sort((p, q) => area(q) - area(p) || (p.name < q.name ? -1 : 1));
  for (const it of rest) {
    const w = rectWorld(xf, it.rect);
    const inside = shareInside(w, lotRings) >= o.keepInside;
    const isB = it.kind === 'nha' || it.kind === 'loi';
    const clash = isB && kept.some(k => { const a = overlapArea(w, k); return a > 0.25 * Math.min(Math.abs(ringArea(w)), Math.abs(ringArea(k))); });
    if (inside && !clash) { keep.add(it.name); if (isB) kept.push(w); continue; }
    (isB ? bo.nha : /fence|wall|gate|tuong|rao/i.test(it.name) ? bo.tuong : bo.khac).push(it.name);
  }
  return { ok: true, xoay: xf.xoay, s: xf.s, xf, edge: E.edges[pick.edge], roadDist: pick.roadDist, keep, bo, main: main.map(i => i.name), candidates: candidates.map(({ xf: _x, main: _m, ...c }) => c) };
  }
}

/** Điểm gần nhất trên vành (CCW) tới p: { i (cạnh), t (tham số), q, s (độ dài cộng dồn) }. */
function nearestOnRing(ring, p) {
  let best = null, acc = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1, L = Math.sqrt(L2);
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
    const q = [a[0] + dx * t, a[1] + dy * t], d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (!best || d < best.d) best = { i, t, q, d, s: acc + t * L };
    acc += L;
  }
  return { ...best, total: acc };
}
/** Điểm ở độ dài cung s trên vành kín. */
function atArc(ring, s) {
  let acc = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (s <= acc + L || i === ring.length - 1) { const t = L ? Math.max(0, Math.min(1, (s - acc) / L)) : 0; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
    acc += L;
  }
  return ring[0];
}

/**
 * Hàng rào dọc ranh lô (co `inset` m), chừa cổng rộng `width` có tâm là hình chiếu của `gate` (cục bộ) lên vành rào.
 * → polyline mở (cục bộ) đi một vòng từ mép cổng bên này sang mép cổng bên kia; gate0/gate1 = hai mép cổng.
 */
export function fenceLine(lotOuter, gate, { inset = FIT_DEFAULTS.fenceInset, width = FIT_DEFAULTS.gateWidth } = {}) {
  const ring = insetRing(lotOuter, inset);
  const g = nearestOnRing(ring, gate);
  const total = g.total, s0 = g.s + width / 2, s1 = g.s - width / 2 + total; // đi từ mép sau cổng một vòng tới mép trước cổng
  const pts = [atArc(ring, s0 % total)];
  // các đỉnh nằm giữa
  let acc = 0;
  const verts = ring.map((p, i) => { const s = acc; acc += Math.hypot(ring[(i + 1) % ring.length][0] - p[0], ring[(i + 1) % ring.length][1] - p[1]); return { p, s }; });
  const between = verts.map(v => ({ p: v.p, s: v.s < s0 ? v.s + total : v.s })).filter(v => v.s > s0 && v.s < s1).sort((a, b) => a.s - b.s);
  for (const v of between) pts.push(v.p);
  pts.push(atArc(ring, s1 % total));
  return { pts, gate0: pts[pts.length - 1], gate1: pts[0], center: g.q, ring };
}

/** Khoảng cách cây trung vị (láng giềng gần nhất) của mẫu; thiếu → 9 m. */
export function treeSpacingOf(trees) {
  if (trees.length < 2) return 9;
  const d = trees.map((t, i) => Math.min(...trees.filter((_, j) => j !== i).map(u => Math.hypot(u.x - t.x, u.y - t.y)))).sort((a, b) => a - b);
  return Math.max(4, Math.min(20, d[Math.floor(d.length / 2)]));
}

/**
 * Dựng phần sân theo lô (cục bộ): nền (lô co 0,5 m), sân bê tông (quanh khối lõi giữ lại ∩ lô co 3 m, + đường vào từ cổng),
 * hàng rào (có cổng), cây giữ lại (trong lô, không đè nhà/sân) + cây mới dọc rào theo khoảng cách cây của mẫu.
 * fit = fitPlacement(...). → { ground: ring, paving: MultiPolygon (polygon-clipping), fence: { pts, gate0, gate1 }, keepTrees: name[],
 *   newTrees: [[x, y]…], dropTrees: n, gate: [x, y], road: kế hoạch đường nội bộ | null }.
 * opts.duongNoiBo = bề rộng vòng (m, > 0 → bật; src/saban/duong-noi-bo.js): đường vòng quanh lõi bên trong rào (mép ngoài = lô co 3 m),
 *   đường vào từ cổng; sân bê tông trừ phần đường; cây mới trên dải cỏ 3 m (một hàng, 8–12 m) + cây sân chỗ trống; cây mẫu trên đường bỏ.
 */
export function buildSite(info, lot, fit, opts = {}) {
  const o = { ...FIT_DEFAULTS, ...opts };
  const lotRings = lot.rings.map(r => open(r));
  const outer = ccw(lotRings[0]);
  const xf = fit.xf;
  const ground = insetRing(outer, o.groundInset);
  // cổng: vị trí cổng của mẫu chiếu lên ranh lô
  const gateW = xf.fwd(info.gate || [info.W / 2, 0]);
  const fence = fenceLine(outer, gateW, { inset: o.fenceInset, width: o.gateWidth });
  // khối lõi giữ lại (cục bộ)
  const kept = info.items.filter(it => fit.keep.has(it.name) && (it.kind === 'nha' || it.kind === 'loi'));
  const keptRects = kept.map(it => rectWorld(xf, it.rect));
  // sân bê tông
  let paving = [];
  if (!o.noPaving) {
    const pads = kept.map(it => [closed(rectWorld(xf, it.rect, o.pavingPad / xf.s))]);
    const inner = insetRing(outer, o.pavingInset);
    // đường vào: từ cổng theo trục sâu mẫu tới khung lõi
    const dep = xf.dir([0, 1]), lat = xf.dir([1, 0]);
    const c = fence.center, hw = o.driveWidth / 2;
    let reach = 0;
    for (const r of keptRects) for (const p of r) reach = Math.max(reach, Math.min(80, (p[0] - c[0]) * dep[0] + (p[1] - c[1]) * dep[1]));
    reach = Math.max(12, Math.min(reach, 60));
    const drive = [[c[0] - lat[0] * hw - dep[0], c[1] - lat[1] * hw - dep[1]], [c[0] + lat[0] * hw - dep[0], c[1] + lat[1] * hw - dep[1]], [c[0] + lat[0] * hw + dep[0] * reach, c[1] + lat[1] * hw + dep[1] * reach], [c[0] - lat[0] * hw + dep[0] * reach, c[1] - lat[1] * hw + dep[1] * reach]];
    try {
      const u = polygonClipping.union(...pads, [closed(ccw(drive))]);
      paving = polygonClipping.intersection(u, [closed(inner)]);
    } catch { paving = []; }
  }
  // đường nội bộ: vật cản = khối lõi (cách 3 m) + vật sân giữ lại (cách 1 m); cổng = tâm khe rào, hướng vào = trục sâu mẫu
  let road = null;
  if (o.duongNoiBo > 0) {
    const obstacles = keptRects.map(ring => ({ ring }));
    for (const it of info.items) if (it.kind === 'san' && fit.keep.has(it.name)) obstacles.push({ ring: rectWorld(xf, it.rect), clear: 1 });
    road = planInternalRoad({ lot: { rings: lotRings }, obstacles, width: o.duongNoiBo, gate: { p: fence.center, n: xf.dir([0, 1]) } });
    if (road.road.length && paving.length) { try { paving = polygonClipping.difference(paving, road.road); } catch { /* giữ sân */ } }
    paving = paving.filter(poly => Math.abs(ringArea(open(poly[0]))) >= 4);
  }
  const onRoad = (x, y) => !!road && inMp(x, y, road.road);
  const onPaving = (x, y) => paving.some(poly => pointInPolygon(x, y, poly.map(open))) || onRoad(x, y);
  const nearB = (x, y, m) => keptRects.some(r => pointInPolygon(x, y, [r]) || r.some((p, i) => distToSegment(x, y, p[0], p[1], r[(i + 1) % 4][0], r[(i + 1) % 4][1]) < m));
  const innerTree = insetRing(outer, 1.5);
  const keepTrees = [], placed = [];
  let dropTrees = 0;
  for (const t of info.trees) {
    const [x, y] = xf.fwd([t.x, t.y]);
    if (pointInPolygon(x, y, [innerTree]) && !nearB(x, y, 1.5) && !onPaving(x, y) && !lotRings.slice(1).some(h => pointInPolygon(x, y, [h]))) { keepTrees.push(t.name); placed.push([x, y]); } else dropTrees++;
  }
  // cây mới dọc rào
  const sp = info.treeSpacing || treeSpacingOf(info.trees);
  const newTrees = [];
  if (road) {
    // một hàng trên dải cỏ (8–12 m) + cây sân chỗ trống (ngoài đường/sân/nhà)
    const vsp = Math.max(8, Math.min(12, sp));
    const cand = vergeTrees({ rings: lotRings }, road, { spacing: vsp }).concat(yardTrees(road, { spacing: 22, pad: 3, avoid: paving, max: 24 }));
    for (const [x, y] of cand) {
      if (nearB(x, y, 2) || onPaving(x, y) || lotRings.slice(1).some(h => pointInPolygon(x, y, [h]))) continue;
      if (placed.some(p => Math.hypot(p[0] - x, p[1] - y) < vsp * 0.6)) continue;
      placed.push([x, y]); newTrees.push([r2(x), r2(y)]);
    }
  } else if (!o.noTrees) {
    const row = insetRing(outer, o.treeInset);
    let acc = 0;
    for (let i = 0; i < row.length; i++) {
      const a = row[i], b = row[(i + 1) % row.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let s = sp / 2; s < L - 2; s += sp) {
        const x = a[0] + ((b[0] - a[0]) * s) / L, y = a[1] + ((b[1] - a[1]) * s) / L;
        if (Math.hypot(x - fence.center[0], y - fence.center[1]) < o.gateWidth / 2 + 4) continue;
        if (!pointInPolygon(x, y, lotRings) || nearB(x, y, 2) || onPaving(x, y)) continue;
        if (placed.some(p => Math.hypot(p[0] - x, p[1] - y) < sp * 0.6)) continue;
        placed.push([x, y]); newTrees.push([r2(x), r2(y)]);
      }
      acc += L;
    }
  }
  return { ground, paving, fence, keepTrees, newTrees, dropTrees, gate: fence.center, spacing: sp, road };
}

/** Tâm khối (diện tích) của vành → điểm đặt (làm tròn cm). */
export function originOf(ring) {
  let a = 0, cx = 0, cy = 0;
  const r = open(ring);
  for (let i = 0, n = r.length, j = n - 1; i < n; j = i++) { const f = r[j][0] * r[i][1] - r[i][0] * r[j][1]; a += f; cx += (r[j][0] + r[i][0]) * f; cy += (r[j][1] + r[i][1]) * f; }
  return Math.abs(a) < 1e-9 ? [r2(r[0][0]), r2(r[0][1])] : [r2(cx / (3 * a)), r2(cy / (3 * a))];
}

/** Hạng mẫu xưởng theo mã lô CN-S/M/L/XL → danh sách thử (hạng đó rồi các hạng nhỏ hơn). */
export function factoryClassesFor(ma) {
  const m = /^CN-(S|M|L|XL)-/.exec(String(ma || ''));
  const order = ['XL', 'L', 'M', 'S'];
  if (!m) return [];
  return order.slice(order.indexOf(m[1]));
}

/** Hạng theo diện tích (m²) khi mã lô không ghi hạng: S ≤ 2 ha, M ≤ 4 ha, L ≤ 8 ha, XL lớn hơn (theo extras lot_class_range). */
export function factoryClassesForArea(m2) {
  const order = ['XL', 'L', 'M', 'S'];
  const c = m2 > 80000 ? 'XL' : m2 > 40000 ? 'L' : m2 > 20000 ? 'M' : 'S';
  return order.slice(order.indexOf(c));
}

/** Chuỗi đáy "dx,dy;…" (mét quanh gốc đặt) cho thuocTinh; nhiều vành nối bằng "|". */
export function ringsToAttr(rings, origin) {
  return rings.map(r => r.map(([x, y]) => `${r2(x - origin[0])},${r2(y - origin[1])}`).join(';')).join('|');
}

// ───────── kế hoạch "mẫu khớp lô" cho cả dự án (auto-fill.mjs) ─────────
/** Mẫu xưởng theo hạng (tên tệp gốc models/ → tên trong thư viện bắt đầu bằng). */
export const FACTORY_TEMPLATES = { S: 'Xưởng mẫu S', M: 'Xưởng mẫu M', L: 'Xưởng mẫu L', XL: 'Xưởng mẫu XL' };
/** Lô đặc biệt → mẫu (tên thư viện). HC-02: trạm bơm nước thô trên hồ (thử, không vừa thì bỏ). */
export const SPECIAL_TEMPLATES = {
  'CC-01': 'Nhà điều hành Amata', 'HT-08': 'Trạm biến áp 110 kV số 1', 'HT-06': 'Trạm biến áp 110 kV số 2',
  'HT-04': 'Trạm xử lý nước thải số 1', 'HT-01': 'Trạm xử lý nước thải số 2', 'HT-02': 'Trạm cấp nước sạch', 'HC-02': 'Trạm bơm nước thô',
};
export const PITCH_TEMPLATE = 'Sân bóng đá 7 người';

/** Mẫu trong thư viện theo tên: đúng tên, hoặc "tên (…)" (vd. "Xưởng mẫu S (100×150 m)"); bỏ mẫu "(demo)"/phần tách. */
export function assetByName(lib, name) {
  if (!name) return null;
  const ok = a => a && !/\(demo\)\s*$/.test(a.ten || '') && !String(a.ten).includes(' · ') && !String(a.ten).includes(' — ');
  return lib.find(a => ok(a) && a.ten === name) || lib.find(a => ok(a) && String(a.ten).startsWith(name + ' (')) || null;
}

/**
 * Việc khớp lô: [{ ma, lotId, kind: 'xuong' | 'dac-biet' | 'san-bong', tries: [tên mẫu…] }].
 * - lô CN không có công trình khảo sát → mẫu xưởng theo hạng (rồi các hạng nhỏ hơn);
 * - lô đặc biệt (SPECIAL_TEMPLATES) có trong dự án;
 * - sân bóng: thử các lô cây xanh công cộng lớn nhất trước (runner dừng ở lô đầu tiên khớp được) — kind 'san-bong', tries 1 mẫu.
 * surveyedLots: Set<mã lô> có công trình khảo sát. occupied: Set<mã lô> có chỗ đặt TAY loại công trình (không đụng).
 */
export function planFitJobs(lots, { surveyedLots = new Set(), occupied = new Set(), lotArea = () => 0, pitchClass = 'DAT_HTXH_CayxanhCC_HT', industrialClass = 'DAT_SX_Congnghiep_HT' } = {}) {
  const jobs = [], skipped = [];
  for (const l of lots) {
    const ma = String(l.ma ?? '');
    if (SPECIAL_TEMPLATES[ma]) {
      if (occupied.has(ma)) skipped.push({ ma, lyDo: 'lô đã có công trình đặt tay' });
      else jobs.push({ ma, lotId: l.id, kind: 'dac-biet', tries: [SPECIAL_TEMPLATES[ma]] });
      continue;
    }
    let cls = factoryClassesFor(ma);
    if (!cls.length && (l.chiTieu?.phanLop === industrialClass || /^CN-/.test(ma))) cls = factoryClassesForArea(lotArea(l));
    if (!cls.length) continue;
    if (surveyedLots.has(ma)) continue; // dựng từ dữ liệu khảo sát (bộ dựng cảnh)
    if (occupied.has(ma)) { skipped.push({ ma, lyDo: 'lô đã có công trình đặt tay' }); continue; }
    jobs.push({ ma, lotId: l.id, kind: 'xuong', tries: cls.map(c => FACTORY_TEMPLATES[c]) });
  }
  const pitch = lots.filter(l => l.chiTieu?.phanLop === pitchClass && !occupied.has(String(l.ma)))
    .sort((a, b) => lotArea(b) - lotArea(a) || String(a.ma).localeCompare(String(b.ma)));
  const K = { 'dac-biet': 0, xuong: 1 };
  jobs.sort((a, b) => (K[a.kind] - K[b.kind]) || (a.ma < b.ma ? -1 : a.ma > b.ma ? 1 : 0));
  for (const l of pitch) jobs.push({ ma: String(l.ma), lotId: l.id, kind: 'san-bong', tries: [PITCH_TEMPLATE] }); // lô lớn nhất trước
  return { jobs, skipped };
}

/** Tên mẫu khớp lô trong thư viện: "<tên mẫu gốc> — <mã lô>". */
export const fittedName = (ten, ma) => `${String(ten).replace(/\s*\(.*\)\s*$/, '')} — ${ma}`;
/** Mẫu do script tạo (để dọn): "(demo)" cũ hoặc "… — <mã lô>" (mẫu khớp lô). */
export const isGeneratedName = ten => /\(demo\)\s*$/.test(ten || '') || / — [A-Z]{1,4}(-[A-Z]{1,3})?-\d+$/.test(ten || '');
