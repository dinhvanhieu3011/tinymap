// Hạ tầng kỹ thuật từ lớp quy hoạch: đường ống / cáp ngầm (chỉ hiện khi bật chế độ ngầm) và công trình nổi (trạm biến áp, họng cứu hoả, cột điện...).
// Độ sâu chôn ống là giá trị điển hình theo loại (dữ liệu không ghi cao độ đáy ống).
import * as THREE from 'three';

export const UTIL = {
  capnuoc: { label: 'Cấp nước', color: '#2f7fe0', depth: 1.0, r: 0.3 },
  mua: { label: 'Thoát nước mưa', color: '#3fb6a8', depth: 2.0, r: 0.5 },
  thai: { label: 'Thoát nước thải', color: '#8a5a3c', depth: 2.6, r: 0.35 },
  dien: { label: 'Cáp ngầm trung thế', color: '#e0392b', depth: 0.8, r: 0.18 },
  chieusang: { label: 'Cáp ngầm chiếu sáng', color: '#f2b705', depth: 0.6, r: 0.12 },
  thongtin: { label: 'Cáp thông tin', color: '#8e5bd6', depth: 0.7, r: 0.12 },
};

const lineParts = c => (typeof c[0][0] === 'number' ? [c] : c);

/** data: JSON xuất từ CSDL (lines, points, ngam); proj: phép chiếu cục bộ. Trả { group, ground, under, pick } */
export function buildUtilities(data, proj) {
  const xy = c => proj.toXY(c[0], c[1]);
  const group = new THREE.Group(); group.name = 'Hạ tầng kỹ thuật';
  const under = new THREE.Group(); under.name = 'Ngầm'; under.visible = false;
  group.add(under);
  const pick = [];

  // ---- ống / cáp ngầm: mỗi tuyến một ống (để bấm chọn xem thông tin) ----
  const mats = {};
  for (const l of data.lines || []) {
    const U = UTIL[l.t];
    if (!U) continue;
    const m = mats[l.t] ||= new THREE.MeshStandardMaterial({ color: U.color, roughness: 0.5, emissive: U.color, emissiveIntensity: 0.55 });
    // ponytail: bán kính phóng to ×2 so với đường kính thật (mm) để nhìn rõ từ xa; tooltip ghi đường kính thật
    const r = 2 * (l.d ? Math.max(U.r * 0.6, l.d / 2000) : U.r);
    const y = -U.depth - r;
    for (const cs of lineParts(l.c)) {
      const pts = cs.map(c => { const [x, z] = xy(c); return new THREE.Vector3(x, y, -z); });
      if (pts.length < 2) continue;
      const path = new THREE.CurvePath();
      for (let i = 1; i < pts.length; i++) path.add(new THREE.LineCurve3(pts[i - 1], pts[i]));
      const mesh = new THREE.Mesh(new THREE.TubeGeometry(path, Math.max(2, (pts.length - 1) * 2), r, 8, false), m);
      mesh.userData = { util: true, info: { title: l.p || U.label, lines: [`${U.label} · sâu ~${U.depth} m (điển hình)`, l.d ? `Đường kính D${l.d}` : ''] } };
      under.add(mesh); pick.push(mesh);
    }
  }

  // công trình ngầm (vùng): khối mờ từ -1 đến -6 m
  for (const a of data.ngam || []) {
    const polys = typeof a.c[0][0][0] === 'number' ? [a.c] : a.c;
    for (const rings of polys) {
      const shape = new THREE.Shape(rings[0].map(c => new THREE.Vector2(...xy(c))));
      const g = new THREE.ExtrudeGeometry(shape, { depth: 5, bevelEnabled: false });
      g.rotateX(-Math.PI / 2); g.translate(0, -6, 0);
      const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#7d8a99', transparent: true, opacity: 0.45, depthWrite: false }));
      mesh.userData = { util: true, info: { title: a.p, lines: ['Khu vực công trình ngầm'] } };
      under.add(mesh); pick.push(mesh);
    }
  }

  // ---- điểm: ga thăm (ngầm), các công trình nổi (luôn hiện) ----
  const P = {};
  for (const p of data.points || []) (P[p.t] ||= []).push(p);
  const inst = (list, geo, color, parent, info) => {
    if (!list?.length) return;
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.7 }), list.length);
    const m = new THREE.Matrix4();
    list.forEach((p, i) => { const [x, z] = xy(p.c); m.makeTranslation(x, 0, -z); mesh.setMatrixAt(i, m); });
    mesh.castShadow = true; mesh.userData = { util: true, info, list };
    parent.add(mesh); pick.push(mesh);
    return mesh;
  };
  const box = (w, h, d, y0 = 0) => new THREE.BoxGeometry(w, h, d).translate(0, y0 + h / 2, 0);
  const cyl = (r, h, y0 = 0) => new THREE.CylinderGeometry(r, r, h, 10).translate(0, y0 + h / 2, 0);
  inst(P.ga, cyl(0.6, 2.8, -2.8), '#6b6f75', under, { title: 'Ga thăm / ga kỹ thuật', lines: ['Hố ga trên tuyến cống, cáp'] });
  inst(P.ga, cyl(0.45, 0.06, 0.04), '#2b2d31', group, { title: 'Nắp ga', lines: [] });
  inst(P.cuuhoa, cyl(0.16, 0.9), '#d62d2d', group, { title: 'Họng cứu hoả', lines: ['Mạng cấp nước PCCC'] });
  inst(P.tba, box(3.2, 2.6, 2.4), '#cfd6dc', group, { title: 'Trạm biến áp', lines: [], each: true }); // dòng chi tiết = phanloai + công suất
  inst(P.rmu, box(1.4, 1.6, 0.9), '#9aa7b2', group, { title: 'Tủ RMU trung thế', lines: [] });
  inst(P.tucap, box(0.8, 1.3, 0.5), '#b9a888', group, { title: 'Tủ cáp thông tin', lines: [] });
  inst(P.anten, cyl(0.35, 30), '#c9ccd0', group, { title: 'Cột anten thông tin', lines: [] });
  inst(P.trambom, box(6, 3.5, 5), '#9fb7c4', group, { title: 'Trạm bơm nước thải', lines: [] });
  inst(P.xlnt, box(18, 4.5, 12), '#a7c4b5', group, { title: 'Trạm xử lý nước thải', lines: [] });
  inst(P.bechua, cyl(5, 6), '#c4ccd2', group, { title: 'Bể chứa nước', lines: [] });
  inst(P.ctr, box(4, 2.5, 3), '#7d9a6a', group, { title: 'Điểm tập kết chất thải rắn', lines: [] });
  inst(P.cuaxa, box(1.6, 0.8, 1.2, -0.6), '#8d8c88', group, { title: 'Cửa xả nước mưa', lines: [] });

  // ---- đường dây trên không: cột + dây ----
  const poles = [], wires = [];
  for (const l of (data.lines || []).filter(l => l.t === 'dienkhong')) {
    const hv = /110/.test(l.p), H = hv ? 26 : 12;
    for (const cs of lineParts(l.c)) {
      const pts = cs.map(xy);
      let acc = 0;
      const top = [];
      for (let i = 0; i < pts.length; i++) {
        if (i) acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        if (i === 0 || i === pts.length - 1 || acc > (hv ? 120 : 45)) { poles.push({ x: pts[i][0], y: pts[i][1], H, hv }); top.push(new THREE.Vector3(pts[i][0], H - 0.6, -pts[i][1])); acc = 0; }
      }
      for (let i = 1; i < top.length; i++) wires.push(top[i - 1], top[i]);
    }
  }
  if (poles.length) {
    const geo = cyl(0.25, 1), mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: '#9a9ea3' }), poles.length);
    const m = new THREE.Matrix4();
    poles.forEach((p, i) => { m.makeScale(p.hv ? 2.2 : 1, p.H, p.hv ? 2.2 : 1); m.setPosition(p.x, 0, -p.y); mesh.setMatrixAt(i, m); });
    mesh.castShadow = true; mesh.userData = { util: true, info: { title: 'Cột điện', lines: ['Đường dây trên không hiện trạng'] } };
    group.add(mesh); pick.push(mesh);
    group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(wires), new THREE.LineBasicMaterial({ color: '#2b2b2b' })));
  }

  // ---- nét bó vỉa / dải phân cách: mốc định hướng khi xem ngầm (mặt đất ẩn) ----
  const curb = [];
  for (const l of (data.lines || []).filter(l => l.t === 'bovia')) for (const cs of lineParts(l.c)) {
    const pts = cs.map(xy);
    for (let i = 1; i < pts.length; i++) curb.push(new THREE.Vector3(pts[i - 1][0], 0.05, -pts[i - 1][1]), new THREE.Vector3(pts[i][0], 0.05, -pts[i][1]));
  }
  if (curb.length) under.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(curb), new THREE.LineBasicMaterial({ color: '#5d6672' })));

  // ---- kè bờ: tường thấp dọc mép nước ----
  const kp = [];
  for (const l of (data.lines || []).filter(l => l.t === 'ke')) for (const cs of lineParts(l.c)) {
    const pts = cs.map(xy);
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      kp.push(a[0], -0.8, -a[1], b[0], -0.8, -b[1], b[0], 0.45, -b[1], a[0], -0.8, -a[1], b[0], 0.45, -b[1], a[0], 0.45, -a[1]);
    }
  }
  if (kp.length) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(kp, 3)); g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#a9a69e', roughness: 0.9, side: THREE.DoubleSide }));
    mesh.name = 'Kè'; group.add(mesh);
  }
  return { group, under, pick };
}
