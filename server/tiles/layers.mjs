// Năm lớp 3D Tiles từ dữ liệu engine của sa bàn (spec 5.2, 5.3): duong-nuoc, nha, cay-den, mat-phang, lo.
// Phân lớp + quy tắc cắt: layer-sources.mjs; cây tile + GLB + tileset.json: layer-tiles.mjs; cắt theo areaRing: clip.mjs.
// `root.transform` (ENU→ECEF) KHÔNG đặt ở đây — publish.mjs (task 8) đặt lên gốc từng lớp.
import path from 'node:path';
import { engineSources, NHA_FEATURES, LO_FEATURES, FLAT } from './layer-sources.mjs';
import { writeLayer } from './layer-tiles.mjs';

export { clipToRing } from './clip.mjs';

/** Thứ tự dựng (cũng là thứ tự khoá trong `layers`). */
export const ENGINE_LAYERS = ['duong-nuoc', 'nha', 'cay-den', 'mat-phang', 'lo'];
const FEATURES = { nha: NHA_FEATURES, lo: LO_FEATURES };

/**
 * Hình phẳng ghi POSITION float32 (không lượng tử, writeGlb `exactPosition`): các lớp phẳng chồng nhau cách nhau vài mm (mảng xanh
 * 0,012 / 0,015, đường nội bộ 0,03, đường 0,05 + hạng × 0,0035) — lượng tử 16 bit theo hộp mesh cỡ ô (bước 5–100 mm) làm các mức
 * này trùng / đảo nhau (lỗi D4 của task 14); mặt nền (y 0, hông tới −14 m) lệch tới ±5 cm, lên trên mảng xanh. Vật 3D (nhà, cây,
 * cầu, rào…) vẫn lượng tử. 'Lô' không cần: mọi đỉnh cùng y = LO_Y nên tâm hộp lượng tử trùng mức đó, y ra đúng.
 */
export const EXACT_POSITION = new Set(FLAT);
const exactPosition = o => EXACT_POSITION.has(o.name);

/**
 * Dựng các lớp engine của một gói canh vào `outDir/<lop>/` (tileset.json + *.glb).
 * → { layers: { <lop>: { dir, bytes, files, box: { min:[3], max:[3] }, tiles } }, network, areaRing, proj, stats }.
 * stats = { clipFailed, triFailed, droppedLots } (tổng cả các lớp, xem engineSources): hình bị bỏ vì cắt / tam giác hoá hỏng, lô
 * không có mặt. Không ném lỗi khi ≠ 0 — một tam giác hỏng không chặn công bố; số đếm là tín hiệu cho nhật ký dựng.
 * Lớp không có đối tượng: không có khoá, không có thư mục. `box` ở hệ cảnh (x Đông, y lên, z = −Bắc).
 * `network`: đồ thị đường cho xe chạy (composeStatic), JSON được. Cùng đầu vào → cùng tệp ra (engine có seed).
 */
export async function buildEngineLayers(canh, { outDir, density, engineBuildings = false } = {}) {
  if (!outDir) throw new TypeError('buildEngineLayers: thiếu outDir');
  // sản phẩm: công trình chỉ có ở lô gán GLB (như trang sửa) — lô ruộng / đất trống để trống, không nhà ước tính, pin mặt trời, xe đỗ
  const { sources, areaRing, proj, network, stats } = engineSources(canh, { density, engineBuildings });
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of areaRing) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const bounds = { min: [x0, y0], max: [x1, y1] };
  const layers = {};
  for (const lop of ENGINE_LAYERS) {
    if (!sources[lop]) continue;
    const info = await writeLayer(sources[lop], { bounds, dir: path.join(outDir, lop), features: FEATURES[lop] ?? null, exactPosition });
    if (info) layers[lop] = info;
  }
  return { layers, network, areaRing, proj, stats };
}
