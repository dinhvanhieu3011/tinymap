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

/**
 * Chia chỗ đặt (đã lọc 'cho-dat') thành nhóm vẽ InstancedMesh theo mô hình và nhóm đơn.
 * Chỉ asset lớp cay/den có ≥ minInstances chỗ đặt; `pinned` (chỗ đang chọn) luôn tách ra đơn nhưng vẫn tính vào ngưỡng
 * (để chọn/bỏ chọn không làm cả nhóm nhảy qua lại giữa hai cách vẽ).
 * → { instanced: Map<assetId, ctId[]>, single: ctId[] }
 */
export function groupForInstancing(cts, assetsById, { minInstances = 20, pinned = null } = {}) {
  const get = assetLookup(assetsById);
  const byAsset = new Map();
  const single = [];
  for (const ct of cts) {
    if (!shown(ct)) continue;
    const a = get(ct.moHinh);
    if (a && INSTANCED_LOAI.has(a.loai)) {
      if (!byAsset.has(ct.moHinh)) byAsset.set(ct.moHinh, []);
      byAsset.get(ct.moHinh).push(ct.id);
    } else single.push(ct.id);
  }
  const instanced = new Map();
  for (const [assetId, ids] of byAsset) {
    if (ids.length >= minInstances) {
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

/**
 * Phím → hành động của lớp công trình, hoặc null. state: { selected, placing }.
 * G dời, R xoay, Delete/Backspace xoá, Esc thoát đặt/bỏ chọn, Ctrl/Cmd+D nhân bản. Bỏ qua khi đang gõ chữ.
 */
export function keyAction(ev, { selected = null, placing = false } = {}) {
  if (!ev || isTypingTarget(ev.target)) return null;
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
