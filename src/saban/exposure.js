// Phơi sáng của trang sa bàn (chỉ trang này — Stage dùng chung với trang OSM giữ nguyên ACES 1,05).
//
// Vì sao: với ACES + mặt trời 2,6 + bán cầu 1,05 + môi trường, mặt phẳng ngang nhận ~1,1 × albedo rồi ACES đẩy sáng thêm: mái
// trắng (#e8eaec) và nền sáng cùng cháy về 255 — mái không tách khỏi nền. Ở đây: ĐO độ rọi thật của một mặt ngang (cùng đèn,
// cùng môi trường, không bóng đổ) bằng một lần vẽ vào render target nhỏ (tuyến tính, không tone map), rồi đặt tone map TUYẾN TÍNH
// với exposure = albedo / bức xạ đo được → mặt ngang trong nắng hiện ĐÚNG albedo của nó:
//   - ảnh vệ tinh (mặt ngang, cùng vật liệu) hiện đúng màu ảnh gốc, không bạc;
//   - mái bằng lấy màu từ ảnh (mau_mai) hiện đúng màu chỗ đó trên ảnh;
//   - trắng (≈ 0,8 tuyến tính) còn dư khoảng tới 1, không cháy; mái dốc quay khỏi nắng tối hơn → thấy khối.
// Gọi lại sau mỗi lần đổi giờ (setTime đổi cường độ đèn).
import * as THREE from 'three';

const ALBEDO = 0.25; // tuyến tính, để còn dư khoảng trong 8 bit

/** Bức xạ (tuyến tính) của mặt ngang albedo 1 dưới đèn hiện tại của stage — đo bằng một lần vẽ 8×8 nhìn thẳng xuống. */
export function measureFlatRadiance(stage) {
  const r = stage.renderer;
  const sc = new THREE.Scene();
  sc.environment = stage.scene.environment;
  sc.environmentIntensity = stage.scene.environmentIntensity;
  const hemi = stage.hemi.clone();
  const sun = new THREE.DirectionalLight(stage.sun.color.clone(), stage.sun.intensity);
  sun.position.copy(stage.sun.position).sub(stage.sun.target.position).normalize();
  sc.add(hemi, sun, sun.target);
  const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(ALBEDO, ALBEDO, ALBEDO, THREE.LinearSRGBColorSpace), roughness: 1, metalness: 0 });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(10, 10).rotateX(-Math.PI / 2), mat);
  sc.add(plane);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  cam.position.set(0, 10, 0); cam.lookAt(0, 0, 0);
  const rt = new THREE.WebGLRenderTarget(8, 8, { type: THREE.UnsignedByteType });
  const prevRT = r.getRenderTarget();
  r.setRenderTarget(rt);
  r.setClearColor(0x000000, 1);
  r.clear();
  r.render(sc, cam);
  const px = new Uint8Array(4);
  r.readRenderTargetPixels(rt, 4, 4, 1, 1, px);
  r.setRenderTarget(prevRT);
  r.setClearColor(0x000000, 0);
  rt.dispose(); plane.geometry.dispose(); mat.dispose();
  // render target 8 bit không sRGB: giá trị đọc là tuyến tính; lấy trung bình 3 kênh (đèn hơi ấm)
  const lin = (px[0] + px[1] + px[2]) / 3 / 255;
  return lin / ALBEDO;
}

/** Đặt tone map tuyến tính + exposure để mặt ngang trong nắng = albedo. → { k (bức xạ đo được), exposure }. */
export function calibrateExposure(stage) {
  const k = measureFlatRadiance(stage);
  const exposure = k > 0.05 ? 1 / k : 1;
  stage.renderer.toneMapping = THREE.LinearToneMapping;
  stage.renderer.toneMappingExposure = exposure;
  return { k: Math.round(k * 1000) / 1000, exposure: Math.round(exposure * 1000) / 1000 };
}
