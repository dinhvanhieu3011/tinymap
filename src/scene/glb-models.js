// Nạp và đặt các mô hình GLB công trình của sa bàn Sông Khoai.
import { prepareGlb, placeGlb } from './glb-prepare.js';
import { fitGlb } from './glb-fit.js';

/**
 * Tải song song, mỗi tên một lần. Trả Map<tên, prep> chỉ gồm file tải được (lỗi: gọi onWarn, bỏ qua).
 * opts.loader: { loadAsync(url) } (mặc định GLTFLoader, nạp lười để test Node không cần DOM); opts.base: thư mục chứa file.
 */
export async function loadGlbModels(names, { base = 'models/songkhoai/', loader, onWarn = w => console.warn(w) } = {}) {
  const uniq = [...new Set(names)];
  if (!uniq.length) return new Map();
  let ld = loader;
  if (!ld) { const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js'); ld = new GLTFLoader(); }
  const out = new Map();
  await Promise.all(uniq.map(async name => {
    try { out.set(name, prepareGlb((await ld.loadAsync(`${base}${name}.glb`)).scene)); }
    catch (e) { onWarn(`Không tải được mô hình ${name}.glb (${e.message}): lô dùng bản vẽ tay`); }
  }));
  return out;
}

/**
 * Mỗi lô có glb (và file đã tải) đặt một bản vào mảnh lớn nhất của lô.
 * Trả [{ lot, group, placement }]; group đã mang userData.lot, chưa thêm vào cảnh.
 */
export function placeLotGlbs(lots, models) {
  const best = new Map();
  for (const l of lots) if (l.glb && models.has(l.glb.file) && (!best.has(l.key) || l.areaM2 > best.get(l.key).areaM2)) best.set(l.key, l);
  const out = [];
  for (const lot of best.values()) {
    const prep = models.get(lot.glb.file);
    const placement = fitGlb({ w: prep.w, d: prep.d }, lot.ring, { at: lot.glb.at, yaw: lot.glb.yaw });
    const group = placeGlb(prep, placement, lot.key);
    group.userData.lot = lot.key;
    out.push({ lot, group, placement });
  }
  return out;
}
