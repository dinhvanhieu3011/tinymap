// Thuộc tính đối tượng của tile tại chỗ bấm (spec 5.6) — thuần THREE, không DOM.
// Bộ dựng ghi mỗi primitive có đối tượng: thuộc tính đỉnh `_FEATURE_ID_0` (GLTFLoader: `_feature_id_0`) + EXT_mesh_features trỏ
// bảng thuộc tính (EXT_structural_metadata) — lớp `nha` (ma_lo, nguon, chieu_cao), `lo` (ma_lo, loai_dat, mat_do, tang_cao; −1 =
// thiếu), `cong_trinh` (ma_cho_dat, ma_mo_hinh, ten_mo_hinh, loai). GLTFMeshFeaturesExtension / GLTFStructuralMetadataExtension của
// 3d-tiles-renderer (qua GLTFExtensionsPlugin, metadata: true) gắn `mesh.userData.meshFeatures` / `.structuralMetadata`; đọc hàng
// bảng bằng getPropertyTableData. Mã đối tượng đọc thẳng từ thuộc tính đỉnh (không qua MeshFeatures.getFeatures: hàm đó luôn
// dựng WebGLRenderer riêng để đọc texture id, kể cả khi id là thuộc tính).

const FID = '_feature_id_0';
const MISSING = -1;

/** Mã đối tượng tại giao điểm raycast (đỉnh gần nhất của tam giác trúng, theo barycoord) | null. */
export function featureIdAt(hit) {
  const a = hit?.object?.geometry?.getAttribute(FID);
  if (!a || !hit.face) return null;
  const { a: ia, b: ib, c: ic } = hit.face;
  const w = hit.barycoord;
  const i = !w ? ia : w.x >= w.y && w.x >= w.z ? ia : w.y >= w.z ? ib : ic;
  const v = a.getX(i);
  return Number.isFinite(v) ? Math.round(v) : null;
}

/**
 * Đối tượng tại giao điểm raycast: { cls (tên lớp của bảng: 'nha' | 'lo' | 'cong_trinh'…), id, row } | null (mesh không có
 * thuộc tính / không có bảng). Cột không ghi (chuỗi rỗng hết) trả mặc định của lớp ('').
 */
export function featureOf(hit) {
  const id = featureIdAt(hit);
  if (id == null) return null;
  const o = hit.object;
  const info = o.userData?.meshFeatures?.getFeatureInfo?.()?.[0];
  const sm = o.userData?.structuralMetadata;
  if (!info || info.propertyTable == null || !sm) return null;
  const table = sm.tableAccessors?.[info.propertyTable];
  if (!table || id < 0 || id >= table.count) return null;
  return { cls: table.definition.class, id, row: sm.getPropertyTableData(info.propertyTable, id) };
}

const fmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const missing = v => v == null || v === '' || v === MISSING || (typeof v === 'number' && !Number.isFinite(v));
const show = (v, unit = '') => (missing(v) ? '—' : typeof v === 'number' ? `${fmt.format(v)}${unit}` : String(v));
const NGUON = { survey: 'khảo sát (khoanh từ ảnh)', 'uoc-tinh': 'ước tính (bộ dựng)' };
const LOAI = { 'cong-trinh': 'công trình', khac: 'khác', cay: 'cây', den: 'đèn' };

/** Thẻ thông tin { title, lines: [[nhãn, giá trị]] } của featureOf(…) | null. */
export function cardOf(f) {
  if (!f) return null;
  const r = f.row || {};
  if (f.cls === 'nha') {
    return {
      title: missing(r.ma_lo) ? 'Nhà' : `Nhà — lô ${r.ma_lo}`,
      lines: [['Nguồn', NGUON[r.nguon] ?? show(r.nguon)], ['Chiều cao', r.chieu_cao > 0 ? show(r.chieu_cao, ' m') : '—']], // bộ dựng ghi 0 khi thiếu
    };
  }
  if (f.cls === 'lo') {
    return {
      title: missing(r.ma_lo) ? 'Lô' : `Lô ${r.ma_lo}`,
      lines: [['Loại đất', show(r.loai_dat)], ['Mật độ xây dựng', show(r.mat_do, ' %')], ['Tầng cao', show(r.tang_cao)]],
    };
  }
  if (f.cls === 'cong_trinh') {
    return {
      title: missing(r.ten_mo_hinh) ? (missing(r.ma_mo_hinh) ? 'Công trình' : String(r.ma_mo_hinh)) : String(r.ten_mo_hinh),
      lines: [['Loại', LOAI[r.loai] ?? show(r.loai)], ['Mã chỗ đặt', show(r.ma_cho_dat)]],
    };
  }
  return { title: String(f.cls), lines: Object.entries(r).map(([k, v]) => [k, show(v)]) };
}

// Khoá đỉnh = giá trị LƯU của POSITION (không giải lượng tử, không làm tròn). Tile thật: Int16 chuẩn hoá, phép giải lượng tử nằm ở
// ma trận nút (thang 195–1260 m) — làm tròn getX()·100 như thể mét là lưới 2–13 m: gộp nhầm đỉnh, mất ~65 % viền lô. Cùng giá trị
// lưu ⇔ cùng vị trí (writeGlb đã weld), nên so chính xác là đủ.
function vkeyOf(p) {
  const k = p.itemSize;
  const inter = p.isInterleavedBufferAttribute;
  const a = inter ? p.data.array : p.array, st = inter ? p.data.stride : k, o = inter ? p.offset : 0;
  return i => { const b = i * st + o; let s = String(a[b]); for (let c = 1; c < k; c++) s += ',' + a[b + c]; return s; };
}
const triIndex = g => (g.index ? k => g.index.getX(k) : k => k);

/**
 * Viền đối tượng của một hình mặt phẳng có `_feature_id_0` (lớp lô): cạnh tam giác chỉ thuộc MỘT tam giác của cùng đối tượng
 * (cạnh chung giữa hai lô kề nhau thuộc viền của cả hai). → Float32Array [x0,y0,z0, x1,y1,z1, …] (hệ của hình) cho LineSegments.
 */
export function boundaryEdges(g) {
  const p = g.getAttribute('position'), f = g.getAttribute(FID);
  const at = triIndex(g);
  const vkey = vkeyOf(p);
  const n = g.index ? g.index.count : p.count;
  const seen = new Map();
  for (let t = 0; t < n; t += 3) {
    const id = f ? f.getX(at(t)) : 0;
    for (let e = 0; e < 3; e++) {
      const i = at(t + e), j = at(t + (e + 1) % 3);
      const a = vkey(i), b = vkey(j);
      const k = `${id}|${a < b ? a + '|' + b : b + '|' + a}`;
      const s = seen.get(k);
      if (s) s.n++; else seen.set(k, { n: 1, i, j });
    }
  }
  const out = [];
  for (const { n: c, i, j } of seen.values()) if (c === 1) out.push(p.getX(i), p.getY(i), p.getZ(i), p.getX(j), p.getY(j), p.getZ(j));
  return new Float32Array(out);
}

/** Tam giác của đối tượng `id` (hệ của hình) → Float32Array vị trí (không chỉ số) cho lớp phủ chọn. */
export function featureTriangles(g, id) {
  const p = g.getAttribute('position'), f = g.getAttribute(FID);
  const at = triIndex(g);
  const n = g.index ? g.index.count : p.count;
  const out = [];
  for (let t = 0; t < n; t += 3) {
    if (!f || Math.round(f.getX(at(t))) !== id) continue;
    for (let e = 0; e < 3; e++) { const i = at(t + e); out.push(p.getX(i), p.getY(i), p.getZ(i)); }
  }
  return new Float32Array(out);
}
