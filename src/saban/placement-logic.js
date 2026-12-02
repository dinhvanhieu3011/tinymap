// Phần thuần (không THREE, không DOM) của lớp công trình trên cảnh (placement.js). Test ở tests/placement-logic.test.mjs.

export const LOAI = ['cong-trinh', 'cay', 'den', 'khac'];
const INSTANCED_LOAI = new Set(['cay', 'den']);
/** Trường mà đổi thì phải dựng/đặt lại đối tượng trên cảnh (ten/lo/thuocTinh không ảnh hưởng hình). */
const VISUAL_KEYS = ['lon', 'lat', 'z', 'xoay', 'tiLe', 'moHinh', 'trangThai'];
const CLICK_PX = 4;

const shown = ct => ct && ct.trangThai !== 'cho-dat';

/** assetsById: Map | object | hàm id → Asset. */
function assetLookup(assetsById) {
  if (typeof assetsById === 'function') return assetsById;
  if (assetsById instanceof Map) return id => assetsById.get(id);
  return id => assetsById?.[id];
}

/** Lớp của asset: một trong LOAI, lạ/thiếu → 'khac'. */
export function loaiOf(asset) {
  return LOAI.includes(asset?.loai) ? asset.loai : 'khac';
}

/** Ngưỡng instancing của trang sa bàn (placement.js): mọi lớp, từ 6 chỗ đặt cùng mẫu. */
export const PAGE_MIN_INSTANCES = { 'cong-trinh': 6, cay: 6, den: 6, khac: 6 };

/**
 * Chia chỗ đặt (đã lọc 'cho-dat') thành nhóm vẽ InstancedMesh theo mô hình và nhóm đơn.
 * minInstances: số (mặc định 20 — chỉ lớp cay/den được instancing, như đợt 2) HOẶC object theo lớp
 * { 'cong-trinh': 6, cay: 6, … } — lớp có trong object được instancing khi mẫu có ≥ ngưỡng đó; lớp vắng mặt → không instancing.
 * `pinned` (chỗ đang chọn) luôn tách ra đơn nhưng vẫn tính vào ngưỡng
 * (để chọn/bỏ chọn không làm cả nhóm nhảy qua lại giữa hai cách vẽ).
 * → { instanced: Map<assetId, ctId[]>, single: ctId[] }
 */
export function groupForInstancing(cts, assetsById, { minInstances = 20, pinned = null } = {}) {
  const get = assetLookup(assetsById);
  const perLayer = minInstances && typeof minInstances === 'object';
  const thresholdOf = a => {
    if (!a) return Infinity;
    if (perLayer) { const t = minInstances[loaiOf(a)]; return Number.isFinite(t) && t >= 1 ? t : Infinity; }
    return INSTANCED_LOAI.has(a.loai) ? minInstances : Infinity;
  };
  const byAsset = new Map();
  const single = [];
  for (const ct of cts) {
    if (!shown(ct)) continue;
    const a = get(ct.moHinh);
    if (thresholdOf(a) < Infinity) {
      if (!byAsset.has(ct.moHinh)) byAsset.set(ct.moHinh, []);
      byAsset.get(ct.moHinh).push(ct.id);
    } else single.push(ct.id);
  }
  const instanced = new Map();
  for (const [assetId, ids] of byAsset) {
    if (ids.length >= thresholdOf(get(assetId))) {
      const rest = ids.filter(id => id !== pinned);
      if (rest.length < ids.length) single.push(pinned);
      instanced.set(assetId, rest);
    } else single.push(...ids);
  }
  return { instanced, single };
}

/** Khác nhau về hình (VISUAL_KEYS). */
export function visualChanged(a, b) {
  return VISUAL_KEYS.some(k => a[k] !== b[k]);
}

/**
 * So danh sách mới với Map id → ct đang hiển thị. Chỗ 'cho-dat' coi như không có (đang hiện mà thành cho-dat → remove).
 * → { add: ct[], update: ct[], remove: id[] }; update chỉ khi một trường VISUAL_KEYS đổi.
 */
export function diffPlacements(prevMap, nextList) {
  const add = [], update = [], seen = new Set();
  for (const ct of nextList) {
    if (!shown(ct) || ct.id == null || seen.has(ct.id)) continue;
    seen.add(ct.id);
    const old = prevMap.get(ct.id);
    if (!old) add.push(ct);
    else if (visualChanged(old, ct)) update.push(ct);
  }
  const remove = [...prevMap.keys()].filter(id => !seen.has(id));
  return { add, update, remove };
}

/** Thân tạo mới cho bản sao: dời dx mét về Đông; không id/lo/ngayTao/ngaySua/trangThai (máy chủ tự gán). */
export function nextDuplicate(ct, { dx = 10 } = {}, proj) {
  const [x, y] = proj.toXY(ct.lon, ct.lat);
  const [lon, lat] = proj.toLL(x + dx, y);
  const body = { moHinh: ct.moHinh, lon, lat, z: ct.z ?? 0, xoay: ct.xoay ?? 0, tiLe: ct.tiLe ?? 1 };
  if (ct.ten != null) body.ten = ct.ten;
  if (ct.thuocTinh && typeof ct.thuocTinh === 'object') body.thuocTinh = JSON.parse(JSON.stringify(ct.thuocTinh));
  return body;
}

const TYPING_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/** Phần tử đang gõ chữ? target: { tag | tagName, isContentEditable }. */
export function isTypingTarget(target) {
  if (!target) return false;
  const tag = String(target.tag ?? target.tagName ?? '').toUpperCase();
  return TYPING_TAGS.has(tag) || target.isContentEditable === true;
}

/** Đích nằm trong vùng tự xử lý phím (thư viện, thẻ công trình, bảng lô có thuộc tính data-no-shortcuts)? */
export function inNoShortcutZone(target) {
  try { return typeof target?.closest === 'function' && !!target.closest('[data-no-shortcuts]'); } catch { return false; }
}

/**
 * Phím → hành động của lớp công trình, hoặc null. state: { selected, placing }.
 * G dời, R xoay, Delete/Backspace xoá, Esc thoát đặt/bỏ chọn, Ctrl/Cmd+D nhân bản. Bỏ qua khi đang gõ chữ hoặc khi
 * đích nằm trong [data-no-shortcuts] (Delete trên nút của thư viện/thẻ không được xoá công trình đang chọn).
 */
export function keyAction(ev, { selected = null, placing = false } = {}) {
  if (!ev || isTypingTarget(ev.target) || inNoShortcutZone(ev.target)) return null;
  const k = String(ev.key ?? '');
  const mod = ev.ctrlKey || ev.metaKey;
  if (k === 'Escape') return placing || selected ? 'escape' : null;
  if (!selected) return null;
  if (mod) return !ev.altKey && !ev.shiftKey && k.toLowerCase() === 'd' ? 'duplicate' : null;
  if (ev.altKey) return null;
  if (k === 'Delete' || k === 'Backspace') return ev.repeat ? null : 'delete';
  if (k.toLowerCase() === 'g') return 'translate';
  if (k.toLowerCase() === 'r') return 'rotate';
  return null;
}

/**
 * Chữ ký hình của một Asset trên cảnh: file + heSo + bbox (đã nhân heSo). Thay file cùng byte với heSo khác giữ nguyên `file`
 * nhưng đổi heSo/bbox → chữ ký khác → lớp dựng lại (tỉ lệ + nâng mới). Thiếu asset → ''.
 */
export function assetSignature(asset) {
  if (!asset) return '';
  const b = asset.bbox;
  const bb = b && typeof b === 'object'
    ? `${b.x},${b.y},${b.z},${Array.isArray(b.min) ? b.min.join() : ''},${Array.isArray(b.max) ? b.max.join() : ''}`
    : '';
  return `${asset.file ?? ''}|${asset.heSo ?? 1}|${bb}`;
}

/** bbox có min/max số hữu hạn? */
export function validBbox(bbox) {
  return !!bbox && Array.isArray(bbox.min) && Array.isArray(bbox.max) && bbox.min.length === 3 && bbox.max.length === 3
    && [...bbox.min, ...bbox.max].every(Number.isFinite);
}

/**
 * Hộp tạm (đang tải / lỗi) trong toạ độ của mẫu (cùng chỗ mô hình sẽ hiện): kích thước = max − min, tâm = tâm bbox, × tiLe.
 * Đặt hộp này dưới gốc đã nâng groundOffset thì đáy hộp chạm đất như mô hình.
 * bbox thiếu/hỏng → hộp 1 m phía Đông-Bắc gốc. Cạnh tối thiểu 0,1 m để mẫu phẳng vẫn thấy được.
 */
export function placeholderBox(bbox, tiLe = 1) {
  const ok = validBbox(bbox);
  const min = ok ? bbox.min : [0, 0, -1], max = ok ? bbox.max : [1, 1, 0];
  const size = [0, 1, 2].map(i => Math.max(0.1, max[i] - min[i]) * tiLe);
  const center = [0, 1, 2].map(i => ((min[i] + max[i]) / 2) * tiLe + 0);
  return { size, center };
}

/** Góc quay quanh trục đứng (rad, theo quy ước rotation.y của three) từ quaternion { x, y, z, w }. */
export function yawOf(q) {
  return Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y));
}

/** Nhấp (không phải kéo): nút trái/chạm chính, lệch ≤ 4 px. down: { x, y, button, isPrimary }, up: { x, y }. */
export function isClick(down, up) {
  if (!down || !up || down.button !== 0 || down.isPrimary === false) return false;
  return Math.hypot(up.x - down.x, up.y - down.y) <= CLICK_PX;
}

// Bước làm tròn của từng trường; "không đổi" = lệch ≤ nửa bước (tay nắm sinh nhiễu số dấu phẩy động).
const EPS = { lon: 1e-9, lat: 1e-9, z: 1e-6, xoay: 1e-6, tiLe: 1e-9 };
const angleDiff = (a, b) => { const d = Math.abs((((a - b) % 360) + 540) % 360 - 180); return d; };
const sameJson = (a, b) => { try { return JSON.stringify(a ?? null) === JSON.stringify(b ?? null); } catch { return false; } };
const sameSet = (a, b) => {
  const x = Array.isArray(a) ? a : [], y = Array.isArray(b) ? b : [];
  return x.length === y.length && x.every(v => y.includes(v));
};

/**
 * patch có đổi thật so với prevCt không (để bỏ lệnh ghi thừa)? Số so theo ngưỡng EPS (xoay theo vòng tròn: 359,9999999 ≈ 0);
 * z/xoay/tiLe thiếu coi là 0/0/1; lo so như tập; ten/trangThai/moHinh so bằng; thuocTinh so JSON.
 */
export function isMeaningfulChange(prevCt, patch) {
  if (!patch || typeof patch !== 'object') return false;
  const p = prevCt || {};
  const dflt = { z: 0, xoay: 0, tiLe: 1 };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (k in EPS) {
      const a = p[k] ?? dflt[k];
      if (!Number.isFinite(v) || !Number.isFinite(a)) { if (v !== a) return true; continue; }
      const d = k === 'xoay' ? angleDiff(v, a) : Math.abs(v - a);
      if (d > EPS[k] * 0.5) return true; // nửa bước làm tròn: thay đổi cố ý 1e-6 (xoay/z) vẫn là đổi thật
    } else if (k === 'lo') {
      if (!sameSet(p.lo, v)) return true;
    } else if (k === 'thuocTinh') {
      if (!sameJson(p.thuocTinh, v)) return true;
    } else if (p[k] !== v) return true;
  }
  return false;
}

/**
 * Có gửi lệnh ghi không? changed = isMeaningfulChange(bản đã xác nhận, patch); inFlight = số lệnh ghi đang bay cho chỗ đặt
 * đó. Đang có lệnh bay thì bản đã xác nhận đã cũ (kéo P0→P1→P0 trước khi P1 trả về): vẫn ghi để máy chủ kết thúc ở thao tác cuối.
 */
export function shouldWrite({ changed, inFlight = 0 } = {}) {
  return !!changed || inFlight > 0;
}
