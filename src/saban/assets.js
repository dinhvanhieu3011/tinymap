// Phần thuần (không DOM, không THREE) của thư viện GLB: lọc, định dạng, đếm lớp, mô tả lỗi nhập, gợi ý hệ số.
import { boDau } from './lots.js';

export const LOAI = ['cong-trinh', 'cay', 'den', 'khac'];
export const LOAI_NHAN = { 'cong-trinh': 'Công trình', cay: 'Cây', den: 'Đèn', khac: 'Khác' };

const coll = new Intl.Collator('vi', { numeric: true }); // = localeCompare('vi', { numeric: true })

/** Lọc theo loại (null = tất cả) + tìm tên không dấu; sắp theo tên (số tự nhiên). Không đổi mảng gốc. */
export function filterAssets(assets, { loai = null, tim = '' } = {}) {
  const q = boDau(tim).trim();
  return (assets || [])
    .filter(a => (!loai || a.loai === loai) && (!q || boDau(a.ten).includes(q)))
    .sort((a, b) => coll.compare(String(a.ten ?? ''), String(b.ten ?? '')));
}

const fmt2 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });

/** 512 → '512 B', 1500 → '1,5 KB', 1_220_000 → '1,22 MB' (1 MB = 1 000 000 byte). */
export function fmtSize(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—';
  // làm tròn rồi mới xét lên đơn vị kế (999 999 B → '1 MB', không phải '1.000 KB')
  const units = [['B', 1, 0], ['KB', 1e3, 2], ['MB', 1e6, 2], ['GB', 1e9, 2]];
  for (let i = 0; i < units.length; i++) {
    const [u, div, dec] = units[i];
    const v = Math.round((bytes / div) * 10 ** dec) / 10 ** dec;
    if (v < 1000 || i === units.length - 1) return `${fmt2.format(v)} ${u}`;
  }
}

/** Số chỗ đã đặt (chỉ da-dat) theo id mô hình. */
export function placedCounts(cts) {
  const m = new Map();
  for (const c of cts || []) if (c.trangThai === 'da-dat') m.set(c.moHinh, (m.get(c.moHinh) || 0) + 1);
  return m;
}

/** Số đối tượng đã đặt theo lớp; mô hình đã bị xoá → khac; chỉ đếm da-dat. */
export function layerCounts(cts, assets) {
  const loaiOf = new Map((assets || []).map(a => [a.id, a.loai]));
  const out = { 'cong-trinh': 0, cay: 0, den: 0, khac: 0 };
  for (const c of cts || []) {
    if (c.trangThai !== 'da-dat') continue;
    const l = loaiOf.get(c.moHinh);
    out[LOAI.includes(l) ? l : 'khac']++;
  }
  return out;
}

/** Chữ tiếng Việt cho lỗi nhập/thay GLB. */
export function describeUploadError(err) {
  if (!err) return 'Lỗi không rõ.';
  const msg = typeof err.message === 'string' && err.message ? err.message : '';
  const st = err.status;
  if (/kết nối/i.test(msg) && st == null) return 'Không kết nối được máy chủ.';
  if (st === 413) return 'Tệp quá lớn, máy chủ từ chối.';
  if (st === 415) return 'Định dạng không đúng — chỉ nhận tệp .glb.';
  if (st === 422) {
    const ma = err.ma ?? err.body?.ma;
    if (ma === 'BAD_GLB') return 'Không phải tệp GLB hợp lệ.';
    if (ma === 'EXTERNAL_URI') return 'GLB tham chiếu tệp ngoài (uri) — hãy xuất GLB đóng gói đủ.';
    if (ma === 'NO_MESH') return 'GLB không có hình học (mesh) để dựng.';
    if (ma === 'TOO_LARGE') return 'Mô hình quá lớn (quá nhiều đỉnh hoặc dung lượng).';
    return msg || 'GLB không hợp lệ.';
  }
  if (st === 409 || err.name === 'ApiConflict') {
    if (err.body?.trungVoi) return 'Tệp này đã có trong thư viện (trùng với một mô hình khác).';
    return 'Dữ liệu vừa thay đổi ở nơi khác — thử lại.';
  }
  return msg || 'Lỗi không rõ.';
}

const HE_SO = [0.001, 0.01, 1];
const IN_RANGE = m => m >= 0.1 && m <= 2000;

/**
 * Gợi ý hệ số khi nghi sai đơn vị. bbox đã nhân hệ số hiện tại (mặc định 1). Thử 0,001 → 0,01 → 1, lấy hệ số
 * đầu tiên đưa chiều lớn nhất vào [0,1; 2000] m. Đã hợp lý hoặc không hệ số nào hợp → null.
 */
export function suggestHeSo(bbox, hienTai = 1) {
  if (!bbox) return null;
  const m = Math.max(bbox.x, bbox.y, bbox.z);
  if (!Number.isFinite(m) || m <= 0 || IN_RANGE(m)) return null;
  for (const h of HE_SO) if (h !== hienTai && IN_RANGE(m * (h / hienTai))) return h;
  return null;
}

/** Như layerCounts nhưng từ Map<assetId, số chỗ> (placedCounts): mô hình không còn trong thư viện → khac. */
export function layerCountsFromMap(counts, assets) {
  const loaiOf = new Map((assets || []).map(a => [a.id, a.loai]));
  const out = { 'cong-trinh': 0, cay: 0, den: 0, khac: 0 };
  for (const [id, n] of counts || []) {
    const l = loaiOf.get(id);
    out[LOAI.includes(l) ? l : 'khac'] += n;
  }
  return out;
}
