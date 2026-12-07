// frame.js: đặt tile 3D Tiles (ECEF) về hệ cục bộ của cảnh Stage (x Đông, y lên, z = −Bắc) quanh duAn.goc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { enuToEcef, geodeticToEcef } from '../server/tiles/georef.mjs';
import { makeEllipsoidProjection } from '../src/saban/proj.js';
import { enuToEcefMatrix, sceneFromEcef, sceneFromGoc, heightOf, UP_ROTATION } from '../src/xem/frame.js';

// Gốc Sông Khoai + geoidN thật (meta.json): h = −25,19 m
const GOC = { lon: 106.82580465999999, lat: 20.9803584185 };
const H = -25.19;

const applyCols = (m, [e, n, u]) => [0, 1, 2].map(r => m[r] * e + m[4 + r] * n + m[8 + r] * u + m[12 + r]);
const close = (got, want, eps, msg) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= eps, `${msg}: [${got}] ≠ [${want}] (eps ${eps})`));

test('enuToEcefMatrix trùng enuToEcef của bộ dựng (georef.mjs) từng phần tử', () => {
  for (const [lon, lat, h] of [[GOC.lon, GOC.lat, H], [0, 0, 0], [106.81, 20.975, 3.5], [-70.5, -33.4, 512]]) {
    const ref = enuToEcef(lon, lat, h);
    const m = enuToEcefMatrix(lon, lat, h).elements;
    for (let i = 0; i < 16; i++) assert.ok(Math.abs(m[i] - ref[i]) <= (i >= 12 && i < 15 ? 1e-6 : 1e-12), `phần tử ${i}: ${m[i]} ≠ ${ref[i]}`);
  }
});

test('sceneFromEcef: điểm ENU (E, N, U) → ECEF (georef) → cảnh (E, U, −N), sai < 1 mm', () => {
  const T = enuToEcef(GOC.lon, GOC.lat, H);
  const M = sceneFromEcef(T);
  for (const [e, n, u] of [[0, 0, 0], [1000, -500, 20], [-3100, 1400, 0], [2856.45, 1078.08, 25], [10, 10, -14]]) {
    const ecef = applyCols(T, [e, n, u]);
    const p = new THREE.Vector3(...ecef).applyMatrix4(M);
    close(p.toArray(), [e, u, -n], 1e-3, `ENU ${e},${n},${u}`);
  }
});

test('chuỗi của bộ nạp: điểm glTF (cảnh) → xoay y-up→z-up → transform gốc → nhóm = chính nó (< 1 mm)', () => {
  // TilesRenderer (0.5.4, TilesRenderer.js parseTile): scene.matrix = transform · upRotation; upRotation = quay X +90° với gltfUpAxis 'y'
  const T = new THREE.Matrix4().fromArray(enuToEcef(GOC.lon, GOC.lat, H));
  const G = sceneFromEcef(T);
  const chain = new THREE.Matrix4().multiplyMatrices(G, new THREE.Matrix4().multiplyMatrices(T, UP_ROTATION));
  for (const pt of [[0, 0, 0], [-2454.5, 25, 424.8], [3166, -1.03, -1419], [100, 7.7, -50]]) {
    close(new THREE.Vector3(...pt).applyMatrix4(chain).toArray(), pt, 1e-3, `cảnh ${pt}`);
  }
  // nhóm là phép quay + tịnh tiến (không co giãn): tách được vào position/quaternion/scale của TilesGroup
  const s = new THREE.Vector3();
  G.decompose(new THREE.Vector3(), new THREE.Quaternion(), s);
  close(s.toArray(), [1, 1, 1], 1e-9, 'tỉ lệ');
});

test('UP_ROTATION là quay X +90°: (x, y, z) glTF → (x, −z, y) = (Đông, Bắc, Lên)', () => {
  close(new THREE.Vector3(1, 2, 3).applyMatrix4(UP_ROTATION).toArray(), [1, -3, 2], 1e-12, 'xoay');
});

test('mặt đất: điểm trắc địa (lon, lat, h = geoidN + sanNen) cách gốc 1 km → cảnh y ≈ 0 (nghịch đảo cả độ cao), xz khớp phép chiếu', () => {
  const M = sceneFromGoc(GOC, H);
  const pj = makeEllipsoidProjection(GOC.lat, GOC.lon);
  for (const [e, n] of [[1000, -500], [-800, 600], [0, 0]]) {
    const [lon, lat] = pj.toLL(e, n);
    const p = new THREE.Vector3(...geodeticToEcef(lon, lat, H)).applyMatrix4(M);
    const d = Math.hypot(e, n);
    assert.ok(Math.hypot(p.x - e, -p.z - n) < 0.05, `ngang ${e},${n}: ${p.x},${-p.z}`);
    // mặt ellipsoid cong xuống khỏi mặt tiếp tuyến ≈ d²/2R; không có độ lệch −25 m
    assert.ok(Math.abs(p.y + (d * d) / (2 * 6.37e6)) < 0.01, `cao ${e},${n}: y = ${p.y}`);
  }
});

test('heightOf: geoidN + sanNen, thiếu → 0', () => {
  assert.equal(heightOf({ geoidN: -25.19, sanNen: 0 }), -25.19);
  assert.equal(heightOf({ geoidN: -2.1, sanNen: 3.5 }), 1.4);
  assert.equal(heightOf(undefined), 0);
  assert.equal(heightOf({}), 0);
});
