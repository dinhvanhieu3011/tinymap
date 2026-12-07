// Năm lớp 3D Tiles từ dữ liệu engine của sa bàn (spec 5.2, 5.3): duong-nuoc, nha, cay-den, mat-phang, lo.
// Phân lớp + quy tắc cắt: layer-sources.mjs; cây tile + GLB + tileset.json: layer-tiles.mjs; cắt theo areaRing: clip.mjs.
// `root.transform` (ENU→ECEF) KHÔNG đặt ở đây — publish.mjs (task 8) đặt lên gốc từng lớp.
import path from 'node:path';
import { engineSources, NHA_FEATURES, LO_FEATURES } from './layer-sources.mjs';
import { writeLayer } from './layer-tiles.mjs';

export { clipToRing } from './clip.mjs';

/** Thứ tự dựng (cũng là thứ tự khoá trong `layers`). */
export const ENGINE_LAYERS = ['duong-nuoc', 'nha', 'cay-den', 'mat-phang', 'lo'];
const FEATURES = { nha: NHA_FEATURES, lo: LO_FEATURES };

/**
 * Dựng các lớp engine của một gói canh vào `outDir/<lop>/` (tileset.json + *.glb).
 * → { layers: { <lop>: { dir, bytes, files, box: { min:[3], max:[3] }, tiles } }, network, areaRing, proj, stats }.
 * stats = { clipFailed, triFailed, droppedLots } (tổng cả các lớp, xem engineSources): hình bị bỏ vì cắt / tam giác hoá hỏng, lô
 * không có mặt. Không ném lỗi khi ≠ 0 — một tam giác hỏng không chặn công bố; số đếm là tín hiệu cho nhật ký dựng.
 * Lớp không có đối tượng: không có khoá, không có thư mục. `box` ở hệ cảnh (x Đông, y lên, z = −Bắc).
 * `network`: đồ thị đường cho xe chạy (composeStatic), JSON được. Cùng đầu vào → cùng tệp ra (engine có seed).
 */
export async function buildEngineLayers(canh, { outDir, density } = {}) {
  if (!outDir) throw new TypeError('buildEngineLayers: thiếu outDir');
  const { sources, areaRing, proj, network, stats } = engineSources(canh, { density });
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of areaRing) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const bounds = { min: [x0, y0], max: [x1, y1] };
  const layers = {};
  for (const lop of ENGINE_LAYERS) {
    if (!sources[lop]) continue;
    const info = await writeLayer(sources[lop], { bounds, dir: path.join(outDir, lop), features: FEATURES[lop] ?? null });
    if (info) layers[lop] = info;
  }
  return { layers, network, areaRing, proj, stats };
}
