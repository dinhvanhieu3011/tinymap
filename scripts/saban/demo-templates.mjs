// Tách mẫu "cả lô" (xưởng mẫu S/M/L/XL, trạm, nhà điều hành, sân bóng…) thành phần để trang demo tính mật độ đúng nghĩa.
//
// Vì sao: mỗi mẫu của chủ dự án là CẢ MỘT LÔ (tấm nền tràn ra ngoài hàng rào, sân, bãi xe, hàng cây, cổng, nhà…). Mật độ xây
// dựng của trang (densityOf) lấy KHỐI BAO của mọi chỗ đặt lớp 'cong-trinh' → đặt nguyên mẫu thì "mật độ" ≈ cả lô (> 70 %).
// Ở đây mỗi mẫu được tách thành nhiều GLB CÙNG GỐC (góc tây-nam của mẫu); đặt chồng tất cả ở cùng điểm/xoay là ráp lại y hệt:
//   - một phần 'cong-trinh' cho MỖI khối nhà (con của nút `buildings`, và các khối công trình khác cấp với `buildings`);
//   - một phần 'khac' gom mọi thứ còn lại (sân, bãi, hàng rào, cây, ao, đường ống…) — BỎ tấm nền `ground` (sa bàn đã có mặt lô).
// Tệp gốc trong thư viện không bị đụng; phần mới tải qua POST /api/mo-hinh (máy chủ tối ưu + khử trùng theo băm → chạy lại
// không nhân đôi). Tên phần: "<tên mẫu> · <tên khối> (demo)".
import { NodeIO, Logger } from '@gltf-transform/core';
import { KHRMeshQuantization, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

let ioP = null;
async function getIO() {
  ioP ??= (async () => {
    await MeshoptDecoder.ready;
    await MeshoptEncoder.ready;
    const io = new NodeIO().registerExtensions([KHRMeshQuantization, EXTMeshoptCompression])
      .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
    io.setLogger(new Logger(Logger.Verbosity.SILENT));
    return io;
  })();
  return ioP;
}

/** Tên nút không phải "nhà" (gộp vào phần sân). */
const NOT_BUILDING = /^(site|ground|paving|fence|trees?|tree_|lined_pond|pond|yard_piping|piping|pitch_surface|goals|benches|ball_stop|floodlights|utility_yard|covered_walkway)/i;

/** "100 x 150" → [100, 150] hoặc null. */
export function parseLotSize(s) {
  const m = /([\d.]+)\s*[x×]\s*([\d.]+)/i.exec(String(s ?? ''));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** Nút "cơ sở" (facility): đi xuống từ gốc cảnh qua các nút chỉ có một con. */
function facilityNode(scene) {
  let kids = scene.listChildren();
  let n = null;
  while (kids.length === 1 && !kids[0].getMesh()) { n = kids[0]; kids = n.listChildren(); }
  return n;
}

/** Danh sách khối nhà (Node) của mẫu: con của facility (mở `buildings` ra con của nó), trừ NOT_BUILDING. */
function buildingNodes(fac) {
  const out = [];
  for (const c of fac.listChildren()) {
    const name = c.getName() || '';
    if (/^(buildings?|process_units)$/i.test(name)) { for (const b of c.listChildren()) if (!NOT_BUILDING.test(b.getName() || '')) out.push(b); }
    else if (!NOT_BUILDING.test(name)) out.push(c);
  }
  return out;
}

const VI = [[/^factory_building/, 'nhà xưởng'], [/^office_building/, 'văn phòng'], [/^guard_house/, 'nhà bảo vệ'], [/^changing_house/, 'nhà thay đồ']];
const pretty = n => {
  const s = String(n || 'khối');
  const num = /_0*(\d+)$/.exec(s)?.[1];
  for (const [re, vi] of VI) if (re.test(s)) return num && num !== '1' ? `${vi} ${num}` : vi;
  return s.replace(/_0*(\d+)$/, ' $1').replace(/_/g, ' ');
};

/**
 * Khung lô của mẫu (m) theo extras: lot_size_m hoặc lot_bbox_m "R x S" → [rộng Đông, sâu Bắc]; gốc = góc tây-nam lô,
 * lô = [0, R] × [−S, 0] trong toạ độ mẫu. Không có → null.
 */
export function lotSizeOf(meta) {
  return parseLotSize(meta?.lot_size_m) || parseLotSize(meta?.lot_bbox_m);
}

/**
 * Đọc GLB mẫu → { meta (extras của nút cơ sở), parts: [{ key, ten, loai, buf }] }. parts rỗng nếu không nhận ra cấu trúc
 * (không có khối nhà nào) — khi đó dùng nguyên mẫu.
 * perBuilding: true → mỗi khối nhà một phần (xưởng mẫu: mật độ sát thực); false → mọi khối nhà gộp một phần "công trình".
 */
export async function splitTemplate(buf, { perBuilding = true } = {}) {
  const io = await getIO();
  const probe = await io.readBinary(buf);
  const scene0 = probe.getRoot().getDefaultScene() ?? probe.getRoot().listScenes()[0];
  const fac0 = scene0 && facilityNode(scene0);
  let meta = {};
  for (let n = scene0?.listChildren()[0]; n; n = n.listChildren()[0]) { if (Object.keys(n.getExtras() || {}).length) { meta = n.getExtras(); break; } if (n === fac0) break; }
  if (!fac0) return { meta, parts: [] };
  const bNames = buildingNodes(fac0).map(n => n.getName());
  if (!bNames.length) return { meta, parts: [] };

  const parts = [];
  const make = async (key, ten, loai, keepFn) => {
    const doc = await io.readBinary(buf);
    doc.setLogger(new Logger(Logger.Verbosity.SILENT));
    const sc = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
    const fac = facilityNode(sc);
    const keep = new Set(), drop = new Set();
    const all = n => { const a = [n]; for (const c of n.listChildren()) a.push(...all(c)); return a; };
    keepFn(fac, keep, drop, all);
    // bỏ: nút không thuộc 'giữ' và không phải tổ tiên của nút giữ
    const isAnc = n => n.listChildren().some(c => keep.has(c) || isAnc(c));
    for (const n of all(fac)) if (n !== fac && ((!keep.has(n) && !isAnc(n)) || drop.has(n))) n.dispose();
    await doc.transform(prune());
    parts.push({ key, ten, loai, buf: Buffer.from(await io.writeBinary(doc)) });
  };
  const groups = perBuilding ? bNames.map(n => [n, pretty(n), [n]]) : [['nha', 'công trình', bNames]];
  for (const [key, ten, names] of groups) {
    const want = new Set(names);
    await make(key, ten, 'cong-trinh', (fac, keep, drop, all) => {
      for (const n of all(fac)) if (want.has(n.getName())) for (const m of all(n)) keep.add(m);
    });
  }
  await make('san', 'sân, cổng, cây', 'khac', (fac, keep, drop, all) => {
    const bset = new Set(bNames);
    for (const n of all(fac)) {
      if (n === fac) continue;
      if (/^ground$/i.test(n.getName() || '')) { for (const m of all(n)) drop.add(m); continue; }
      let inB = false;
      for (let p = n; p && p !== fac; p = p.getParentNode()) if (bset.has(p.getName())) { inB = true; break; }
      if (!inB && n.getMesh()) keep.add(n);
    }
  });
  return { meta, parts };
}
