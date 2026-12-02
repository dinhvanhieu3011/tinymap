// Nạp GLB phía trình duyệt: đệm theo băm tệp, bản sao dùng chung hình học/vật liệu, ảnh xem trước (spec 5.6, 5.7).
// Byte trên đĩa là glTF CHƯA nhân heSo; heSo áp lúc instantiate (nên kích thước thế giới = Asset.bbox).
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { fitCamera, FOV_DEG } from './glb-util.js';

function defaultLoader() {
  const l = new GLTFLoader();
  l.setMeshoptDecoder(MeshoptDecoder);
  return l;
}

function prepare(scene) {
  scene.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    // alphaMode BLEND với hệ số alpha = 1 (vd. "splash" của trạm XLNT, alpha nằm trong kết cấu): vẽ kiểu cắt alpha (alphaTest
    // 0,5) thay vì trộn — đặc, ghi độ sâu, không lỗi thứ tự vẽ trên sa bàn (nền Sơ đồ không có vật liệu trong suốt). alpha < 1
    // (kính bán trong…) thì giữ nguyên.
    for (const m of [].concat(o.material ?? [])) {
      if (m?.transparent && m.opacity >= 1) {
        m.transparent = false; m.depthWrite = true;
        if (m.map || m.alphaMap) m.alphaTest = Math.max(m.alphaTest || 0, 0.5);
        m.needsUpdate = true;
      }
    }
  });
}

/** Giải phóng hình học/vật liệu/kết cấu của một cây đối tượng (mỗi tài nguyên một lần). */
function disposeTree(root) {
  const seen = new Set();
  const free = r => { if (r && !seen.has(r)) { seen.add(r); r.dispose?.(); } };
  root.traverse(o => {
    free(o.geometry);
    for (const m of [].concat(o.material ?? [])) {
      if (!m) continue;
      for (const v of Object.values(m)) if (v?.isTexture) free(v);
      free(m);
    }
  });
}

/**
 * Bộ đệm GLB. `load(asset)` → { scene, bbox } (bbox THREE.Box3 của cảnh gốc, CHƯA nhân heSo);
 * `instantiate(asset)` → bản sao đã nhân heSo; `dispose()`.
 */
export function createGlbCache({ url = file => '/files/mo-hinh/' + file, loader } = {}) {
  const cache = new Map(); // asset.file → Promise<{ scene, bbox }>
  let ld = loader ?? null;

  function load(asset) {
    const key = asset.file;
    let p = cache.get(key);
    if (!p) {
      ld ??= defaultLoader();
      p = ld.loadAsync(url(key)).then(gltf => {
        const scene = gltf.scene;
        prepare(scene);
        return { scene, bbox: new THREE.Box3().setFromObject(scene) };
      }).catch(() => {
        cache.delete(key); // lần sau thử lại
        throw new Error(`Không tải được mô hình ${asset.ten ?? asset.id ?? key}`);
      });
      cache.set(key, p);
    }
    return p;
  }

  async function instantiate(asset) {
    const { scene } = await load(asset);
    const root = scene.clone(true);
    root.scale.setScalar(asset.heSo ?? 1);
    return root;
  }

  async function dispose() {
    const all = [...cache.values()];
    cache.clear();
    for (const p of all) {
      try { disposeTree((await p).scene); } catch { /* tải lỗi: không có gì để giải phóng */ }
    }
  }

  return { load, instantiate, dispose };
}

const newRenderer = () => new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });

/**
 * Ảnh PNG xem trước (nền trong suốt, camera ba phần tư) của một Object3D → Blob. Đối tượng phải là BẢN SAO tự do
 * (glb.instantiate): đối tượng còn cha (đang ở trên cảnh) → Error, vì hàm gắn nó vào cảnh riêng rồi gỡ ra.
 * Tone mapping ACES, exposure 1,05 như Stage (src/scene/stage.js) để ảnh khớp màu trên sa bàn.
 */
export async function renderPreview(object3D, { size = 256, createRenderer = newRenderer } = {}) {
  if (object3D?.parent) throw new Error('renderPreview cần bản sao chưa gắn vào cảnh (đối tượng đang có cha).');
  const renderer = createRenderer();
  try {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(1);
    renderer.setSize(size, size, false);
    renderer.setClearColor(0x000000, 0);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(1, 2, 1.5);
    scene.add(sun);
    scene.add(object3D);

    object3D.updateWorldMatrix(true, true);
    const b = new THREE.Box3().setFromObject(object3D);
    const fit = fitCamera({ min: b.min.toArray(), max: b.max.toArray() });
    const cam = new THREE.PerspectiveCamera(FOV_DEG, 1, fit.near, fit.far);
    cam.position.fromArray(fit.position);
    cam.lookAt(...fit.target);
    cam.updateMatrixWorld();

    renderer.render(scene, cam);
    const blob = await new Promise(res => renderer.domElement.toBlob(res, 'image/png'));
    if (!blob) throw new Error('Không tạo được ảnh xem trước.');
    return blob;
  } finally {
    object3D.parent?.remove(object3D);
    renderer.dispose();
    renderer.forceContextLoss?.();
  }
}
