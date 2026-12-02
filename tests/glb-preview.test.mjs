// renderPreview (src/saban/glb.js): kiểm phần không cần WebGL — từ chối đối tượng đang gắn cảnh, cài tone mapping như Stage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { renderPreview } from '../src/saban/glb.js';

function fakeRenderer() {
  const r = {
    toneMapping: THREE.NoToneMapping, toneMappingExposure: 1, outputColorSpace: null, rendered: 0, disposed: 0,
    setPixelRatio() {}, setSize() {}, setClearColor() {},
    render(scene) { r.rendered++; r.sceneSeen = scene; },
    dispose() { r.disposed++; }, forceContextLoss() {},
    domElement: { toBlob: cb => cb(new Blob(['png'], { type: 'image/png' })) },
  };
  return r;
}

test('renderPreview: đối tượng còn cha (đang ở trên cảnh) → Error rõ ràng, không đụng cha', async () => {
  const parent = new THREE.Group();
  const obj = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  parent.add(obj);
  let made = 0;
  await assert.rejects(renderPreview(obj, { createRenderer: () => { made++; return fakeRenderer(); } }), /bản sao|cha/i);
  assert.equal(obj.parent, parent, 'không gỡ khỏi cha');
  assert.equal(made, 0, 'không tạo renderer');
});

test('renderPreview: ACES + exposure 1,05 như Stage; gỡ đối tượng và giải phóng renderer sau khi chụp', async () => {
  const r = fakeRenderer();
  const obj = new THREE.Mesh(new THREE.BoxGeometry(2, 3, 4));
  const blob = await renderPreview(obj, { createRenderer: () => r });
  assert.ok(blob instanceof Blob);
  assert.equal(r.toneMapping, THREE.ACESFilmicToneMapping);
  assert.equal(r.toneMappingExposure, 1.05);
  assert.equal(r.rendered, 1);
  assert.equal(r.disposed, 1);
  assert.equal(obj.parent, null);
});
