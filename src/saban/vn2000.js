// VN2000 (GIẢ ĐỊNH) — Transverse Mercator trên ellipsoid WGS84, chuỗi Krüger bậc 6 (n-series). Thuần, không phụ thuộc.
// KHÔNG phải VN2000 thật: VN2000 thật có phép dời datum (7 tham số) từ WGS84; ở đây bỏ qua → chỉ dùng để nhập/xem số.
// Quy ước: hàm trả { x: Đông (easting), y: Bắc (northing) } (khác thói quen trắc địa VN: X = Bắc, Y = Đông — giao diện ghi rõ).
// Miền đúng: |lon − lon0| < 6° (chuỗi hội tụ tốt tới ~ 30°, nhưng chưa kiểm cực/kinh tuyến đối). Sông Khoai cách trục ~ 0,9°.
const A_ = 6378137;
const F_ = 1 / 298.257223563;
const N_ = F_ / (2 - F_);
const D2R = Math.PI / 180;

/** Tham số giả định: kinh tuyến trục 107°45′ (107,75°), múi 3°, k0 = 0,9999, false easting 500 000 m. */
export const VN2000_GIA_DINH = Object.freeze({
  lon0: 107.75, k0: 0.9999, falseE: 500000, falseN: 0, ten: 'VN2000 (giả định): KTT 107°45′, múi 3°',
});

const n = N_, n2 = n * n, n3 = n2 * n, n4 = n3 * n, n5 = n4 * n, n6 = n5 * n;
const RAD = (A_ / (1 + n)) * (1 + n2 / 4 + n4 / 64 + n6 / 256); // bán kính cầu cầu-chỉnh
const ALPHA = [
  n / 2 - (2 * n2) / 3 + (5 * n3) / 16 + (41 * n4) / 180 - (127 * n5) / 288 + (7891 * n6) / 37800,
  (13 * n2) / 48 - (3 * n3) / 5 + (557 * n4) / 1440 + (281 * n5) / 630 - (1983433 * n6) / 1935360,
  (61 * n3) / 240 - (103 * n4) / 140 + (15061 * n5) / 26880 + (167603 * n6) / 181440,
  (49561 * n4) / 161280 - (179 * n5) / 168 + (6601661 * n6) / 7257600,
  (34729 * n5) / 80640 - (3418889 * n6) / 1995840,
  (212378941 * n6) / 319334400,
];
const BETA = [
  n / 2 - (2 * n2) / 3 + (37 * n3) / 96 - n4 / 360 - (81 * n5) / 512 + (96199 * n6) / 604800,
  n2 / 48 + n3 / 15 - (437 * n4) / 1440 + (46 * n5) / 105 - (1118711 * n6) / 3870720,
  (17 * n3) / 480 - (37 * n4) / 840 - (209 * n5) / 4480 + (5569 * n6) / 90720,
  (4397 * n4) / 161280 - (11 * n5) / 504 - (830251 * n6) / 7257600,
  (4583 * n5) / 161280 - (108847 * n6) / 3991680,
  (20648693 * n6) / 638668800,
];
const DELTA = [
  2 * n - (2 * n2) / 3 - 2 * n3 + (116 * n4) / 45 + (26 * n5) / 45 - (2854 * n6) / 675,
  (7 * n2) / 3 - (8 * n3) / 5 - (227 * n4) / 45 + (2704 * n5) / 315 + (2323 * n6) / 945,
  (56 * n3) / 15 - (136 * n4) / 35 - (1262 * n5) / 105 + (73814 * n6) / 2835,
  (4279 * n4) / 630 - (332 * n5) / 35 - (399572 * n6) / 14175,
  (4174 * n5) / 315 - (144838 * n6) / 6237,
  (601676 * n6) / 22275,
];

/** (lon, lat) độ → { x: Đông, y: Bắc } mét. */
export function lonLatToVn2000(lon, lat, { lon0, k0, falseE, falseN } = VN2000_GIA_DINH) {
  const phi = lat * D2R, lam = (lon - lon0) * D2R;
  const q = (2 * Math.sqrt(n)) / (1 + n);
  const s = Math.sin(phi);
  const t = Math.sinh(Math.atanh(s) - q * Math.atanh(q * s));
  const xi0 = Math.atan2(t, Math.cos(lam));
  const eta0 = Math.asinh(Math.sin(lam) / Math.hypot(t, Math.cos(lam)));
  let xi = xi0, eta = eta0;
  for (let j = 1; j <= 6; j++) {
    xi += ALPHA[j - 1] * Math.sin(2 * j * xi0) * Math.cosh(2 * j * eta0);
    eta += ALPHA[j - 1] * Math.cos(2 * j * xi0) * Math.sinh(2 * j * eta0);
  }
  return { x: falseE + k0 * RAD * eta, y: falseN + k0 * RAD * xi };
}

/** { x: Đông, y: Bắc } mét → { lon, lat } độ (ngược lonLatToVn2000). */
export function vn2000ToLonLat(x, y, { lon0, k0, falseE, falseN } = VN2000_GIA_DINH) {
  const xi = (y - falseN) / (k0 * RAD), eta = (x - falseE) / (k0 * RAD);
  let xi0 = xi, eta0 = eta;
  for (let j = 1; j <= 6; j++) {
    xi0 -= BETA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    eta0 -= BETA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const chi = Math.asin(Math.sin(xi0) / Math.cosh(eta0));
  let phi = chi;
  for (let j = 1; j <= 6; j++) phi += DELTA[j - 1] * Math.sin(2 * j * chi);
  const lam = Math.atan2(Math.sinh(eta0), Math.cos(xi0));
  return { lon: lon0 + lam / D2R, lat: phi / D2R };
}
