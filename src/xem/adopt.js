// Gắn lại hiệu ứng của trang sửa lên mesh tile (spec 5.6): theo TÊN vật liệu glTF (bộ dựng giữ tên của materials.js), thay vật liệu
// PBR chuẩn bằng bản vá shader DÙNG CHUNG (một vật liệu mỗi tên cho mọi tile → không biên dịch lại chương trình mỗi tile):
// cửa sổ nhà + đèn đêm (aInfo), vạch đường (aRoad), sóng nước (uTime), bóng đèn đêm (aLamp), xe. Thuần THREE, không DOM.
//
// GLTFLoader (three r186) đặt tên thuộc tính tùy biến glTF bằng chữ thường: `_AINFO` → `_ainfo`, `_AROAD` → `_aroad`; shader của
// materials.js đọc `aInfo`/`aRoad` nên đổi tên ở đây. EXT_mesh_gpu_instancing: GLTFLoader chỉ biến `_COLOR_0` thành instanceColor,
// còn bộ dựng ghi màu bản sao là `_COLOR` → thành thuộc tính bản sao thường của hình; chuyển nó thành instanceColor (như setColorAt
// của trang sửa). Cột đèn: thuộc tính aLamp (1 = bóng đèn) không xuất ra GLB — suy lại từ màu đỉnh (bóng #e8e2d0, cột #5d636b).
import * as THREE from 'three';
import { U, buildingMaterial, roadMaterial, waterMaterial, flatMaterial, lampMaterial, vehicleMaterial } from '../scene/materials.js';

/** Tên vật liệu (bộ dựng tile) được thay bằng bản vá shader. */
export const ADOPTED = Object.freeze(['nha', 'duong', 'cau', 'nuoc', 'mang-xanh', 'den', 'xe', 'duong-noi-bo']);
/** Mặt phẳng: nhận bóng, không đổ bóng (như composeStatic: đường, nước, nền, mảng xanh). */
const FLAT = new Set(['duong', 'nuoc', 'mang-xanh', 'nen', 'lo', 'duong-noi-bo']);
const RENAME = { _ainfo: 'aInfo', _aroad: 'aRoad' };
// bóng đèn #e8e2d0 ≈ 0,81 (đỏ, tuyến tính); cột/cần #5d636b ≈ 0,11
const LAMP_BULB_R = 0.45;

/** Một vật liệu cho mỗi tên trong ADOPTED (gọi một lần cho cả trang). */
export function makeMats() {
  const cau = roadMaterial();
  cau.name = 'cau';
  cau.side = THREE.DoubleSide; // như composeStatic: hông/mặt dưới cầu
  // đường nội bộ lô (lớp mat-phang, y 0,03, nền Sơ đồ): trang sửa dùng MeshStandard thường có polygonOffset −2/−2
  // (src/saban/duong-noi-bo-mesh.js:46) để thắng mảng xanh (−1, y 0,012–0,024). glTF không mang polygonOffset → thiếu nó đường bị
  // mảng xanh vẽ đè (D3, task 14). Màu lấy từ vật liệu glTF lần đầu gặp (bộ dựng ghi đúng NOI_BO_COLOR); không import
  // duong-noi-bo-mesh.js để khỏi kéo landuse.js/shpjs vào gói trang xem.
  const noiBo = new THREE.MeshStandardMaterial({ color: '#606264', roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  noiBo.name = 'duong-noi-bo';
  noiBo.userData.colorFromTile = true;
  return {
    nha: buildingMaterial(), duong: roadMaterial(), cau, nuoc: waterMaterial(),
    'mang-xanh': flatMaterial('green'), den: lampMaterial(), xe: vehicleMaterial(), 'duong-noi-bo': noiBo,
  };
}

/**
 * Mặt nạ cắt khu (uMask của đường/nước/mảng xanh) mở hoàn toàn: tile đã được cắt hình học theo areaRing lúc dựng, trang xem không
 * có areaRing. Không đặt thì sampler trống → mọi điểm bị discard.
 */
export function openMask() {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.needsUpdate = true;
  U.uMask.value = t;
  U.uMaskRect.value.set(-1e7, -1e7, 2e7, 2e7);
  return t;
}

function lampAttribute(geometry) {
  const c = geometry.getAttribute('color');
  const a = new Float32Array(geometry.getAttribute('position').count);
  if (c) for (let i = 0; i < a.length; i++) a[i] = c.getX(i) > LAMP_BULB_R ? 1 : 0;
  return new THREE.BufferAttribute(a, 1);
}

/**
 * Một mesh tile (Mesh hoặc InstancedMesh của GLTFLoader). `mats`: { <tên vật liệu>: Material } dùng chung (makeMats(), có thể thêm
 * tên khác). Tên có trong `mats` → thay vật liệu; tên khác → giữ vật liệu glTF (alphaMode BLEND với alpha 1 vẽ như đặc, như glb.js
 * của trang sửa). Đổi `_ainfo/_aroad` → `aInfo/aRoad`, `_COLOR` bản sao → instanceColor, thêm aLamp cho đèn; bật bóng đổ.
 */
export function adoptMesh(mesh, mats) {
  const g = mesh.geometry;
  for (const [from, to] of Object.entries(RENAME)) {
    const a = g.getAttribute(from);
    if (a) { g.setAttribute(to, a); g.deleteAttribute(from); }
  }
  if (mesh.isInstancedMesh && !mesh.instanceColor) {
    const c = g.getAttribute('_COLOR');
    if (c?.isInstancedBufferAttribute) {
      mesh.instanceColor = new THREE.InstancedBufferAttribute(c.array, c.itemSize, c.normalized);
      g.deleteAttribute('_COLOR');
    }
  }
  const name = Array.isArray(mesh.material) ? null : mesh.material?.name ?? '';
  const shared = name != null && Object.hasOwn(mats, name) ? mats[name] : null;
  if (shared) {
    if (shared.userData.colorFromTile && mesh.material !== shared) {
      // màu/màu đỉnh theo tile đầu tiên (mọi tile cùng một màu của bộ dựng); vật liệu glTF của tile để thư viện tự huỷ khi dỡ
      shared.color.copy(mesh.material.color);
      if (shared.vertexColors !== !!mesh.material.vertexColors) { shared.vertexColors = !!mesh.material.vertexColors; shared.needsUpdate = true; }
      shared.userData.colorFromTile = false;
    }
    if (name === 'den' && !g.getAttribute('aLamp')) g.setAttribute('aLamp', lampAttribute(g));
    mesh.material = shared;
  } else {
    for (const m of [].concat(mesh.material ?? [])) {
      if (m?.transparent && m.opacity >= 1) {
        m.transparent = false; m.depthWrite = true;
        if (m.map || m.alphaMap) m.alphaTest = Math.max(m.alphaTest || 0, 0.5);
        m.needsUpdate = true;
      }
    }
  }
  mesh.castShadow = !FLAT.has(name);
  mesh.receiveShadow = true;
}

/** adoptMesh cho mọi mesh dưới `root`. → số mesh đã đổi sang vật liệu dùng chung. */
export function adoptScene(root, mats) {
  let n = 0;
  root.traverse(o => {
    if (!o.isMesh) return;
    adoptMesh(o, mats);
    if (Object.values(mats).includes(o.material)) n++;
  });
  return n;
}
