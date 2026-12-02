import test from 'node:test';
import assert from 'node:assert/strict';
import { lonLatToVn2000, vn2000ToLonLat, VN2000_GIA_DINH } from '../src/saban/vn2000.js';
import { makeEllipsoidProjection } from '../src/saban/proj.js';

const A = 6378137, F = 1 / 298.257223563, E2 = F * (2 - F);
const D2R = Math.PI / 180;
// Cung kinh tuyến độc lập: tích phân số M(φ) = a(1−e²)/(1−e² sin²φ)^1.5 bằng Simpson (không dùng chuỗi Krüger)
function meridianArc(latDeg) {
  const n = 2000, b = latDeg * D2R, hh = b / n;
  const M = p => A * (1 - E2) / Math.pow(1 - E2 * Math.sin(p) ** 2, 1.5);
  let s = M(0) + M(b);
  for (let i = 1; i < n; i++) s += M(i * hh) * (i % 2 ? 4 : 2);
  return s * hh / 3;
}
let seed = 12345;
const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;

test('hằng số giả định', () => {
  assert.equal(VN2000_GIA_DINH.lon0, 107.75);
  assert.equal(VN2000_GIA_DINH.k0, 0.9999);
  assert.equal(VN2000_GIA_DINH.falseE, 500000);
  assert.equal(VN2000_GIA_DINH.falseN, 0);
  assert.match(VN2000_GIA_DINH.ten, /giả định/);
});

test('vòng hai chiều 50 điểm trong ranh Sông Khoai < 1 mm', () => {
  const pr = makeEllipsoidProjection(20.98, 106.82);
  for (let i = 0; i < 50; i++) {
    const lon = 106.796 + rnd() * 0.06, lat = 20.968 + rnd() * 0.025;
    const { x, y } = lonLatToVn2000(lon, lat);
    const b = vn2000ToLonLat(x, y);
    const dx = (b.lon - lon) * pr.kx, dy = (b.lat - lat) * pr.ky;
    assert.ok(Math.hypot(dx, dy) < 1e-3, `điểm ${i}: lệch ${Math.hypot(dx, dy)} m`);
  }
});

test('trên kinh tuyến trục: Đông = falseE, Bắc = k0·cung kinh tuyến', () => {
  for (const lat of [0, 10, 20.98, 35]) {
    const p = lonLatToVn2000(107.75, lat);
    assert.ok(Math.abs(p.x - 500000) < 1e-6, `E ${p.x}`);
    assert.ok(Math.abs(p.y - 0.9999 * meridianArc(lat)) < 1e-3, `lat ${lat}: N ${p.y} vs ${0.9999 * meridianArc(lat)}`);
  }
});

test('xích đạo: Bắc = 0; 1° kinh ≈ 0,9999·111319,49 m', () => {
  const p0 = lonLatToVn2000(107.75, 0);
  assert.ok(Math.abs(p0.y) < 1e-6);
  // 0,1° kinh: sai khác so với cung thẳng ~ λ²/6 ≈ 5e-7 tương đối (0,006 m) → dung sai 0,02 m
  const p1 = lonLatToVn2000(107.85, 0);
  assert.ok(Math.abs(p1.y) < 1e-6, `Bắc ${p1.y}`);
  assert.ok(Math.abs(p1.x - 500000 - 0.9999 * 11131.949) < 0.02, `ΔE ${p1.x - 500000}`);
  // 1° kinh: cộng số hạng bậc 3 của TM tại xích đạo, E = k0·a·atanh(sin λ) / (khử độ dẹt bỏ qua ở xích đạo)
  const p2 = lonLatToVn2000(108.75, 0);
  assert.ok(Math.abs(p2.x - 500000 - 0.9999 * 111319.49) < 6.5, `ΔE(1°) ${p2.x - 500000}`);
});

test('hướng: Đông tăng về đông, Bắc tăng về bắc; ngoài trục khớp phép chiếu cục bộ', () => {
  const a = lonLatToVn2000(106.82, 20.98), b = lonLatToVn2000(106.821, 20.98), c = lonLatToVn2000(106.82, 20.981);
  assert.ok(b.x > a.x && c.y > a.y);
  const pr = makeEllipsoidProjection(20.98, 106.82);
  // khác biệt so với phép chiếu cục bộ ≤ ~ độ co giãn k (≈ 0,9999 + dư) → trong 1,5e-4 tương đối
  assert.ok(Math.abs((b.x - a.x) / pr.kx * 1000 - 1) < 3e-4 * 1000 / 1000 + 3e-4);
  assert.ok(Math.abs((c.y - a.y) / (0.001 * pr.ky) - 1) < 3e-4);
});

test('Đông ở xa trục nhỏ hơn falseE khi lon < lon0', () => {
  assert.ok(lonLatToVn2000(106.8, 20.98).x < 500000);
  assert.ok(lonLatToVn2000(108.7, 20.98).x > 500000);
});

test('tham số tuỳ chọn: lon0 khác, falseN', () => {
  const p = lonLatToVn2000(105, 21, { lon0: 105, k0: 1, falseE: 0, falseN: 1000 });
  assert.ok(Math.abs(p.x) < 1e-6);
  assert.ok(Math.abs(p.y - 1000 - meridianArc(21)) < 1e-3);
  const b = vn2000ToLonLat(p.x, p.y, { lon0: 105, k0: 1, falseE: 0, falseN: 1000 });
  assert.ok(Math.abs(b.lon - 105) < 1e-10 && Math.abs(b.lat - 21) < 1e-10);
});

test('đối chiếu giá trị ngoài (pyproj/PROJ tmerc, ellps=WGS84, tính bên ngoài, ghi cứng)', () => {
  // +proj=tmerc +lon_0=107.75 +k=0.9999 +x_0=500000 +y_0=0 +ellps=WGS84
  const a = lonLatToVn2000(106.82, 20.98);
  assert.ok(Math.abs(a.x - 403301.14353717206) < 1e-3 && Math.abs(a.y - 2320911.44870059) < 1e-3, JSON.stringify(a));
  // +proj=tmerc +lon_0=105 +k=0.9996 +x_0=500000 (UTM 48N theo quy ước) tại (106.8, 21)
  const u = lonLatToVn2000(106.8, 21, { lon0: 105, k0: 0.9996, falseE: 500000, falseN: 0 });
  assert.ok(Math.abs(u.x - 687094.891933114) < 1e-3 && Math.abs(u.y - 2323201.079446926) < 1e-3, JSON.stringify(u));
});
