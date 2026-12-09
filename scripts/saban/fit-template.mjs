// Khớp mẫu GLB "cả lô" của chủ dự án vào một lô thật → GLB MỚI cho lô đó (@gltf-transform/core). Phần thuần: fit-template-lib.mjs.
//
//   - Lõi (cây con `buildings` / `process_units` và các khối công trình cùng cấp như `switchyard_110kv`, `treatment_train_*`) CHÉP
//     NGUYÊN (hình học, tên nút, extras, vật liệu) — trừ khối thừa (ra ngoài lô hoặc đè khối khác) bị bỏ.
//   - `site` dựng lại theo lô: `ground` = lô co 0,5 m; `paving` = sân quanh lõi trong lô (+ đường vào từ cổng); `fence` chạy dọc
//     ranh lô, chừa cổng ở mặt tiền (vị trí cổng của mẫu); cây mẫu ngoài lô / đè nhà / đè sân bỏ, thêm cây dọc rào (cùng kiểu cây,
//     cùng khoảng cách của mẫu). Vật trang trí khác trong `site` (cột cờ, cột đèn, bãi sỏi…) giữ nếu nằm trong lô.
//   - opts.duongNoiBo (bề rộng m): `site/internal_road` — đường vòng quanh lõi bên trong rào (src/saban/duong-noi-bo.js), sân trừ
//     phần đường, cây mới trên dải cỏ 3 m giữa rào và đường.
//   - Hướng (mặt tiền ra tim đường gần nhất) và tỉ lệ đều (chỉ khi lõi không lọt) nướng vào ma trận nút gốc. Gốc GLB ra = tâm lô
//     (điểm đặt), nên chỗ đặt dùng xoay 0, tiLe 1.
//
// CLI (thử một lô từ ảnh chụp /canh):
//   node scripts/saban/fit-template.mjs --mau models/factory_template_M.glb --canh canh.json --lo CN-M-05 --ra out.glb
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { NodeIO, Logger, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { fitPlacement, buildSite, originOf, FIT_DEFAULTS } from './fit-template-lib.mjs';

let ioP = null;
export function getIO() {
  ioP ??= (async () => {
    await MeshoptDecoder.ready; await MeshoptEncoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
    io.setLogger(new Logger(Logger.Verbosity.SILENT));
    return io;
  })();
  return ioP;
}

// ───────── nhận dạng cấu trúc mẫu ─────────
const CORE_GROUP = /^(buildings?|process_units)$/i;
const SITE = /^site$/i;
const GROUND = /^(ground|ground_and_embankment)$/i;
const PAVING = /^(paving_and_parking|roads_and_yards|roads_and_drives|roads_and_paving|roads|lot_paving)$/i;
const FENCE = /^(fence_and_gate|fence|perimeter_fence|gates)$/i;
const TREES = /^trees$/i;
const WATER = /^(lake_water)$/i;

const mul = (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
function inv(m) {
  const e = new THREE.Matrix4().fromArray(m).invert();
  return e.toArray();
}
const apply = (m, [x, y, z]) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];

/** Nút "cơ sở": đi xuống từ gốc cảnh qua các nút chỉ có một con và không mesh. → { top, fac }. */
function facilityOf(scene) {
  const tops = scene.listChildren();
  if (tops.length !== 1) return { top: null, fac: null };
  let fac = tops[0];
  while (fac.listChildren().length === 1 && !fac.listChildren()[0].getMesh() && !CORE_GROUP.test(fac.listChildren()[0].getName()) && !SITE.test(fac.listChildren()[0].getName())) fac = fac.listChildren()[0];
  return { top: tops[0], fac };
}
const parseSize = s => { const m = /([\d.]+)\s*[x×]\s*([\d.]+)/i.exec(String(s ?? '')); return m ? [Number(m[1]), Number(m[2])] : null; };
/** Hình chữ nhật mặt bằng mẫu [x0, y0, x1, y1] (y = Bắc = −z) của một nút theo hộp bao thế giới. */
const planRect = n => { const b = getBounds(n); return [b.min[0], -b.max[2], b.max[0], -b.min[2]]; };

/** Đỉnh (thế giới) của mọi mesh trong cây nút. */
function worldVerts(node, fn) {
  node.traverse(n => {
    const mesh = n.getMesh(); if (!mesh) return;
    const M = n.getWorldMatrix();
    for (const p of mesh.listPrimitives()) { const a = p.getAttribute('POSITION'); const v = []; for (let i = 0; i < a.getCount(); i++) fn(apply(M, a.getElement(i, v))); }
  });
}

/**
 * Đọc cấu trúc mẫu từ Document. → { top, fac, meta, W, D, items, trees, gate, nodes: Map name → Node, site, fenceNodes, ... }.
 */
export function analyzeTemplate(doc) {
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const { top, fac } = facilityOf(scene);
  if (!top) throw new Error('mẫu không có đúng một nút gốc');
  const meta = top.getExtras() || {};
  const items = [], trees = [], nodes = new Map(), replace = [], fenceNodes = [];
  let site = null;
  // mẫu trên mặt nước (trạm bơm trên hồ: có lake_water): chỉ bỏ nền + mặt hồ của mẫu (hồ thật do sa bàn vẽ); sân/rào của mẫu
  // là vật sân bình thường (giữ nếu trong lô), không dựng nền/rào/cây mới quanh hồ
  const water = !!fac.listChildren().find(c => SITE.test(c.getName() || ''))?.listChildren().some(s => WATER.test(s.getName() || ''));
  const add = (n, kind) => { const name = n.getName(); items.push({ name, kind, rect: planRect(n) }); nodes.set(name, n); };
  for (const c of fac.listChildren()) {
    const nm = c.getName() || '';
    if (CORE_GROUP.test(nm)) { for (const b of c.listChildren()) add(b, 'nha'); continue; }
    if (SITE.test(nm)) {
      site = c;
      for (const s of c.listChildren()) {
        const sn = s.getName() || '';
        if (GROUND.test(sn) || WATER.test(sn) || (PAVING.test(sn) && !water)) replace.push(s);
        else if (FENCE.test(sn) && !water) { replace.push(s); fenceNodes.push(s); }
        else if (TREES.test(sn)) { replace.push(s); for (const t of s.listChildren()) { const w = t.getWorldMatrix(); trees.push({ name: t.getName(), x: w[12], y: -w[14], node: t }); } }
        else add(s, 'san');
      }
      continue;
    }
    add(c, 'loi');
  }
  // khung lô mẫu
  const sz = parseSize(meta.lot_size_m) || parseSize(meta.lot_bbox_m);
  let W, D;
  if (sz) [W, D] = sz;
  else { const b = getBounds(fac); W = b.max[0]; D = -b.min[2]; }
  // cổng: khe lớn nhất của hàng rào ở mặt tiền (py < 2 m); không có rào → giữa mặt tiền
  let gate = [W / 2, 0];
  if (fenceNodes.length) {
    const xs = [];
    for (const f of fenceNodes) worldVerts(f, ([x, , z]) => { if (-z < 2 && x > 0.5 && x < W - 0.5) xs.push(x); });
    xs.sort((a, b) => a - b);
    let g = null;
    for (let i = 1; i < xs.length; i++) if (!g || xs[i] - xs[i - 1] > g[1] - g[0]) g = [xs[i - 1], xs[i]];
    if (g && g[1] - g[0] > 4) gate = [(g[0] + g[1]) / 2, 0];
  }
  return { top, fac, meta, W, D, items, trees, gate, nodes, site, replace, fenceNodes, hasFence: fenceNodes.length > 0, water };
}

// ───────── dựng hình học phẳng / hàng rào ─────────
function prim(doc, buffer, mat, pos, nor, uv, idx, name) {
  const p = doc.createPrimitive()
    .setAttribute('POSITION', doc.createAccessor(name + '-pos').setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buffer))
    .setAttribute('NORMAL', doc.createAccessor(name + '-nor').setType('VEC3').setArray(new Float32Array(nor)).setBuffer(buffer))
    .setIndices(doc.createAccessor(name + '-idx').setType('SCALAR').setArray(new Uint32Array(idx)).setBuffer(buffer));
  if (uv) p.setAttribute('TEXCOORD_0', doc.createAccessor(name + '-uv').setType('VEC2').setArray(new Float32Array(uv)).setBuffer(buffer));
  if (mat) p.setMaterial(mat);
  return p;
}
/** Đa giác (vành ngoài + lỗ, cục bộ x Đông y Bắc) → mảng tam giác phẳng ở cao y, toạ độ glTF đã nhân ma trận M (thế giới ra → nút). */
function flatGeom(polys, y, M, uvScale) {
  const pos = [], nor = [], uv = [], idx = [];
  const nUp = apply([M[0], M[1], M[2], 0, M[4], M[5], M[6], 0, M[8], M[9], M[10], 0, 0, 0, 0, 1], [0, 1, 0]);
  const L = Math.hypot(...nUp) || 1;
  for (const rings of polys) {
    const v2 = rings.map(r => r.map(p => new THREE.Vector2(p[0], p[1])));
    let tris;
    try { tris = THREE.ShapeUtils.triangulateShape(v2[0], v2.slice(1)); } catch { continue; }
    const all = rings.flat(), base = pos.length / 3;
    for (const [x, yy] of all) { pos.push(...apply(M, [x, y, -yy])); nor.push(nUp[0] / L, nUp[1] / L, nUp[2] / L); uv.push(x / uvScale, yy / uvScale); }
    for (const t of tris) {
      let [a, b, c] = t;
      const A = all[a], B = all[b], C = all[c];
      if ((B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]) < 0) [b, c] = [c, b];
      idx.push(base + a, base + b, base + c);
    }
  }
  return { pos, nor, uv, idx };
}
/** Hàng rào theo polyline (cục bộ): tấm lưới 0,4–2,6 m + gờ chân 0,4 m + trụ mỗi 3 m. → { mesh: geom, concrete: geom }. */
function fenceGeom(pts, M) {
  const panel = { pos: [], nor: [], uv: [], idx: [] }, conc = { pos: [], nor: [], uv: [], idx: [] };
  const N = d => { const n = apply([M[0], M[1], M[2], 0, M[4], M[5], M[6], 0, M[8], M[9], M[10], 0, 0, 0, 0, 1], d); const l = Math.hypot(...n) || 1; return n.map(v => v / l); };
  const quad = (g, P, n, uvs) => { const b = g.pos.length / 3; for (const p of P) g.pos.push(...apply(M, p)); for (let k = 0; k < 4; k++) g.nor.push(...n); if (uvs) g.uv.push(...uvs); else g.uv.push(0, 0, 1, 0, 1, 1, 0, 1); g.idx.push(b, b + 1, b + 2, b, b + 2, b + 3); };
  const box = (cx, cy, hx, hy, h, t) => {
    // trụ vuông (hướng theo đoạn t)
    const n = [-t[1], t[0]];
    const c = (a, b) => [cx + t[0] * a + n[0] * b, cy + t[1] * a + n[1] * b];
    const P = [c(-hx, -hy), c(hx, -hy), c(hx, hy), c(-hx, hy)];
    for (let i = 0; i < 4; i++) {
      const a = P[i], b = P[(i + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
      quad(conc, [[a[0], 0, -a[1]], [b[0], 0, -b[1]], [b[0], h, -b[1]], [a[0], h, -a[1]]], N([dy / l, 0, dx / l]));
    }
    quad(conc, P.map(p => [p[0], h, -p[1]]), N([0, 1, 0]));
  };
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.05) continue;
    const t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n = N([t[1], 0, t[0]]);
    quad(panel, [[a[0], 0.4, -a[1]], [b[0], 0.4, -b[1]], [b[0], 2.6, -b[1]], [a[0], 2.6, -a[1]]], n, [acc / 2.5, 1, (acc + L) / 2.5, 1, (acc + L) / 2.5, 0, acc / 2.5, 0]);
    quad(conc, [[a[0], 0, -a[1]], [b[0], 0, -b[1]], [b[0], 0.4, -b[1]], [a[0], 0.4, -a[1]]], n);
    quad(conc, [[b[0], 0, -b[1]], [a[0], 0, -a[1]], [a[0], 0.4, -a[1]], [b[0], 0.4, -b[1]]], n.map(v => -v));
    for (let s = (3 - (acc % 3)) % 3; s <= L; s += 3) box(a[0] + t[0] * s, a[1] + t[1] * s, 0.1, 0.1, 2.8, t);
    acc += L;
  }
  return { panel, conc };
}

const findMat = (doc, names) => { for (const n of names) { const m = doc.getRoot().listMaterials().find(x => x.getName() === n); if (m) return m; } return null; };
const ensureMat = (doc, names, rgba) => findMat(doc, names) ?? doc.createMaterial(names[0]).setBaseColorFactor(rgba).setRoughnessFactor(1).setMetallicFactor(0);
const srgbToLinear = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** '#rrggbb' (sRGB) → baseColorFactor glTF (tuyến tính). */
export const hexToFactor = hex => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => srgbToLinear(v / 255)).concat(1); };
/** Vật liệu nền/sân do bước khớp lô sinh ra (tên riêng — không đụng vật liệu của mẫu). */
export const SITE_MAT = { co: { name: 'khop_lo_co', hex: '#6f9a4f' }, san: { name: 'khop_lo_san_be_tong', hex: '#9a9a96' }, duong: { name: 'khop_lo_duong_noi_bo', hex: '#606264' } };
const siteMat = (doc, { name, hex }) => findMat(doc, [name]) ?? doc.createMaterial(name).setBaseColorFactor(hexToFactor(hex)).setRoughnessFactor(1).setMetallicFactor(0);

/**
 * Khớp mẫu (GLB) vào lô.
 * @param buf   GLB mẫu (byte)
 * @param lot   { ma, rings: [vành ngoài, ...lỗ] } — mét cục bộ (x Đông, y Bắc)
 * @param roads [{ pts, width }] — tim đường cục bộ (gần lô)
 * @param opts  { mauGoc (tên mẫu), noFence, noPaving, noTrees, noGround, ...FIT_DEFAULTS }
 * → { ok, buf, origin [x, y] (cục bộ — điểm đặt), fit (xoay, s, bo…), site (newTrees…), extras, keptCore: name[] } | { ok: false, lyDo }.
 */
export async function fitTemplateGlb(buf, lot, roads, opts = {}) {
  const io = await getIO();
  const doc = await io.readBinary(buf);
  doc.setLogger(new Logger(Logger.Verbosity.SILENT));
  const info = analyzeTemplate(doc);
  // đường nội bộ: lõi lùi thêm cho vòng (3 m cỏ + rộng + 3 m hở) nếu lô đủ chỗ
  const ringW = [];
  for (let w = opts.duongNoiBo; w >= 4; w--) ringW.push(3 + w + 3 + 0.5);
  const fit = fitPlacement(info, lot, roads, opts.duongNoiBo > 0 ? { ...opts, ringSetback: ringW } : opts);
  if (!fit.ok) return { ok: false, lyDo: fit.lyDo, candidates: fit.candidates };
  // cây mới dọc rào chỉ khi mẫu có rào (sân bóng, trạm bơm trên hồ: không)
  const site = buildSite(info, lot, fit, { ...opts, noPaving: opts.noPaving || !info.replace.some(n => PAVING.test(n.getName())), noTrees: opts.noTrees || !info.hasFence });
  if (info.water) opts = { ...opts, noGround: true };
  const origin = originOf(lot.rings[0]);
  const { xf } = fit;
  // ma trận đặt: thế giới mẫu → GLB ra (gốc = điểm đặt)
  const c = Math.cos(xf.xoay * Math.PI / 180), sn = Math.sin(xf.xoay * Math.PI / 180), s = xf.s;
  // opts.dich [dE, dN] (m): dời lõi mẫu sau khi khớp (khớp ảnh vệ tinh); nền/sân dựng lại theo lô nên không bị dời
  const [dE, dN] = opts.dich || [0, 0];
  const ox = xf.ox - origin[0] + dE, oy = xf.oy - origin[1] + dN;
  const P = [s * c, 0, s * sn, 0, 0, s, 0, 0, -s * sn, 0, s * c, 0, ox, 0, -oy, 1];
  // bỏ khối thừa
  const bo = { nha: [...fit.bo.nha], tuong: [...fit.bo.tuong, ...info.fenceNodes.map(n => n.getName())], khac: [...fit.bo.khac], cay: site.dropTrees };
  for (const name of [...fit.bo.nha, ...fit.bo.tuong, ...fit.bo.khac]) info.nodes.get(name)?.dispose();
  // cây: giữ một mẫu hình cây để trồng cây mới
  const treeMesh = info.trees[0]?.node.getMesh() ?? null;
  const treeScale = info.trees[0]?.node.getScale() ?? [1, 1, 1];
  const keepT = new Set(site.keepTrees);
  const keptTrees = info.trees.filter(t => keepT.has(t.name));
  // giữ nút cây được giữ (tách khỏi nhóm cũ trước khi bỏ nhóm)
  const detached = keptTrees.map(t => { const m = t.node.getWorldMatrix(); t.node.getParentNode()?.removeChild(t.node); return { node: t.node, world: m }; });
  for (const n of info.replace) n.dispose();
  // áp ma trận đặt lên nút gốc
  info.top.setMatrix(mul(P, info.top.getMatrix()));
  let siteNode = info.site;
  if (!siteNode || siteNode.isDisposed?.()) { siteNode = doc.createNode('site'); info.fac.addChild(siteNode); }
  const Minv = inv(siteNode.getWorldMatrix()); // (thế giới GLB ra) → nút site
  // toạ độ GLB ra của điểm cục bộ (x, y): (x − origin.x, h, −(y − origin.y))
  const rel = rings => rings.map(r => r.map(([x, y]) => [x - origin[0], y - origin[1]]));
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const mk = (name, parts) => {
    const mesh = doc.createMesh(name);
    for (const [g, mat, nm] of parts) if (g.idx.length) mesh.addPrimitive(prim(doc, buffer, mat, g.pos, g.nor, g.uv, g.idx, nm));
    if (!mesh.listPrimitives().length) { mesh.dispose(); return null; }
    const n = doc.createNode(name).setMesh(mesh);
    siteNode.addChild(n);
    return n;
  };
  // nền + sân dựng lại là của TA (không phải lõi của chủ dự án): vật liệu riêng, màu trung tính đậm vừa — cỏ #6f9a4f, bê tông xám
  // #9a9a96 (không vân) — để mái trắng của mẫu tách khỏi sân và ảnh vệ tinh xung quanh (vật liệu 'grass'/'concrete_road' của mẫu
  // gần trắng: mái và sân lẫn vào nhau)
  if (!opts.noGround) {
    const grass = siteMat(doc, SITE_MAT.co);
    mk('ground', [[flatGeom([rel([site.ground])], 0.05, Minv, 10), grass, 'ground']]).setExtras({ nguon: 'khop-lo-tu-dong', ghiChu: 'nền = lô co 0,5 m' });
  }
  if (site.paving.length) {
    const conc = siteMat(doc, SITE_MAT.san);
    const polys = site.paving.map(poly => rel(poly.map(r => r.slice(0, -1))));
    mk('paving', [[flatGeom(polys, 0.1, Minv, 6), conc, 'paving']])?.setExtras({ nguon: 'khop-lo-tu-dong', ghiChu: 'sân quanh lõi trong lô + đường vào từ cổng' });
  }
  // đường nội bộ (vòng quanh lõi trong rào + đường vào từ cổng): nhựa #606264, cao 0,13 m (trên sân 0,1, nền 0,05 — không chồng sân
  // vì sân đã trừ phần đường)
  if (site.road?.road?.length) {
    const asphalt = siteMat(doc, SITE_MAT.duong);
    const polys = site.road.road.map(poly => rel(poly.map(r => r.slice(0, -1))));
    mk('internal_road', [[flatGeom(polys, 0.13, Minv, 8), asphalt, 'internal_road']])?.setExtras({
      nguon: 'khop-lo-tu-dong', rong_m: site.road.rong_m, kieu: site.road.kieu, ghiChu: 'đường nội bộ: vòng quanh nhà trong rào (dải cỏ 3 m), đường vào từ cổng',
      ...(site.road.lyDo ? { lyDo: site.road.lyDo } : {}),
    });
  }
  if (info.hasFence && !opts.noFence) {
    const g = fenceGeom(rel([site.fence.pts])[0], Minv);
    const fm = ensureMat(doc, ['fence_mesh'], [0.6, 0.62, 0.6, 1]), cm = ensureMat(doc, ['concrete'], [0.75, 0.74, 0.7, 1]);
    mk('fence', [[g.panel, fm, 'fence-mesh'], [g.conc, cm, 'fence-concrete']])?.setExtras({ nguon: 'khop-lo-tu-dong', ghiChu: 'hàng rào dọc ranh lô, cổng ở mặt tiền' });
  }
  if (detached.length || (treeMesh && site.newTrees.length)) {
    const tn = doc.createNode('trees');
    siteNode.addChild(tn);
    const Mt = inv(tn.getWorldMatrix());
    for (const d of detached) { d.node.setMatrix(mul(Mt, mul(P, d.world))); tn.addChild(d.node); }
    site.newTrees.forEach(([x, y], i) => {
      const p = apply(Mt, [x - origin[0], 0, -(y - origin[1])]);
      tn.addChild(doc.createNode(`tree_rao_${String(i + 1).padStart(3, '0')}`).setMesh(treeMesh).setTranslation(p).setScale(treeScale.map(v => v / s)).setExtras({ nguon: 'khop-lo-tu-dong' }));
    });
  }
  const extras = {
    lo: lot.ma, mau_goc: opts.mauGoc || info.meta.lot_id || '', xoay: xf.xoay, tiLe: Math.round(s * 1000) / 1000,
    bo: { nha: bo.nha, tuong: bo.tuong, khac: bo.khac, cay: bo.cay }, cay_moi: site.newTrees.length, nguon: 'khop-lo-tu-dong',
    ...(site.road ? { duong_noi_bo: { kieu: site.road.kieu, rong_m: site.road.rong_m, giam: !!site.road.giam, ...(site.road.lyDo ? { lyDo: site.road.lyDo } : {}) } } : {}),
  };
  info.top.setExtras({ ...info.meta, khop_lo: extras });
  await doc.transform(prune({ keepLeaves: true, keepExtras: true }));
  const out = Buffer.from(await io.writeBinary(doc));
  const keptCore = info.items.filter(i => fit.keep.has(i.name) && (i.kind === 'nha' || i.kind === 'loi')).map(i => i.name);
  // đáy lõi (cục bộ) cho mật độ trên trang
  const coreRings = info.items.filter(i => keptCore.includes(i.name)).map(i => { const [x0, y0, x1, y1] = i.rect; return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(p => { const q = xf.fwd(p); return [q[0] + (opts.dich?.[0] || 0), q[1] + (opts.dich?.[1] || 0)]; }); });
  return { ok: true, buf: out, origin, fit: { xoay: xf.xoay, s, roadDist: fit.roadDist, edge: fit.edge?.i, main: fit.main, candidates: fit.candidates }, site, extras, keptCore, coreRings, bo };
}

// ───────── CLI ─────────
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = k => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : null; };
  const { makeEllipsoidProjection } = await import('../../src/saban/proj.js');
  const { lotToLocal } = await import('../../src/saban/lots.js');
  const { roadLines } = await import('./auto-fill-lib.mjs');
  const canh = JSON.parse(await fs.readFile(arg('--canh'), 'utf8'));
  const proj = makeEllipsoidProjection(canh.duAn.goc.lat, canh.duAn.goc.lon);
  const lot = canh.lo.find(l => l.ma === arg('--lo'));
  if (!lot) { console.error('không có lô', arg('--lo')); process.exit(1); }
  const ll = lotToLocal(lot, proj);
  const r = await fitTemplateGlb(await fs.readFile(arg('--mau')), { ma: lot.ma, rings: ll.rings[0] }, roadLines(canh.nen, proj, { rongMacDinh: 12, heSoLoGioi: 1, rongMin: 6, rongMax: 120 }), { mauGoc: arg('--mau') });
  if (!r.ok) { console.error('không khớp được:', r.lyDo); process.exit(1); }
  await fs.writeFile(arg('--ra') || 'out.glb', r.buf);
  console.log(JSON.stringify({ ...r.extras, origin: r.origin, cayMoi: r.site.newTrees.length, ungVien: r.fit.candidates }, null, 1));
}
export { FIT_DEFAULTS };
