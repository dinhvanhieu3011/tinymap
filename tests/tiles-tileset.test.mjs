// Quadtree và tileset.json cho 3D Tiles — logic thuần, không THREE, không I/O.
import test from 'node:test';
import assert from 'node:assert/strict';
import { partition, toTileset, nodeBytes } from '../server/tiles/tileset.mjs';
import { MAX_LEAF_BYTES } from '../server/tiles/gltf-out.mjs';

// LCG có hạt giống cố định (Numerical Recipes), trả [0,1).
function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const BOUNDS = { min: [0, 0], max: [4000, 3000] };

function randomEntries(n, seed, bytes) {
  const r = lcg(seed);
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({ id: `e${i}`, x: r() * 4000, y: r() * 3000, bytes: bytes(r()), payload: { i } });
  }
  return out;
}

function leaves(node, acc = []) {
  if (node.children.length === 0) acc.push(node);
  else node.children.forEach((c) => leaves(c, acc));
  return acc;
}

function walk(node, fn) {
  fn(node);
  node.children.forEach((c) => walk(c, fn));
}

const halfDiag = (box) => Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1]) / 2;
const errorOf = (node) => halfDiag(node.box) / 16;

const OPTS = { leafSize: 300, maxLeafBytes: 400_000, maxDepth: 6 };

test('partition([]) trả null', () => {
  assert.equal(partition([], BOUNDS, OPTS), null);
});

test('1000 entry: mỗi entry nằm đúng một lá, không nút rỗng', () => {
  const entries = randomEntries(1000, 12345, (r) => 1000 + Math.floor(r * 9000));
  const root = partition(entries, BOUNDS, OPTS);
  const seen = new Map();
  for (const l of leaves(root)) for (const e of l.entries) seen.set(e.id, (seen.get(e.id) ?? 0) + 1);
  assert.equal(seen.size, 1000);
  for (const [id, c] of seen) assert.equal(c, 1, id);
  walk(root, (n) => {
    assert.ok(nodeBytes(n) > 0, 'nút rỗng');
    assert.ok(n.children.length === 0 || n.entries.length === 0, 'nút trong không giữ entry');
    for (const e of n.entries) {
      assert.ok(e.x >= n.box.min[0] && e.x <= n.box.max[0]);
      assert.ok(e.y >= n.box.min[1] && e.y <= n.box.max[1]);
    }
  });
  assert.ok(leaves(root).length > 1);
});

test('lá: Σbytes ≤ maxLeafBytes trừ khi tới maxDepth hoặc cạnh ≤ leafSize', () => {
  const entries = randomEntries(1000, 777, (r) => 20_000 + Math.floor(r * 80_000));
  const o = { leafSize: 100, maxLeafBytes: 1_000_000, maxDepth: 5 };
  const root = partition(entries, BOUNDS, o);
  let tách = 0;
  for (const l of leaves(root)) {
    const side = Math.max(l.box.max[0] - l.box.min[0], l.box.max[1] - l.box.min[1]);
    if (nodeBytes(l) > o.maxLeafBytes) assert.ok(l.depth === o.maxDepth || side <= o.leafSize);
    else tách++;
  }
  assert.ok(tách > 0);
  assert.equal(nodeBytes(root), entries.reduce((s, e) => s + e.bytes, 0));
});

test('dừng ở maxDepth dù vượt maxLeafBytes', () => {
  const entries = randomEntries(200, 9, () => MAX_LEAF_BYTES);
  const root = partition(entries, BOUNDS, { leafSize: 1, maxLeafBytes: MAX_LEAF_BYTES, maxDepth: 2 });
  const max = Math.max(...leaves(root).map((l) => l.depth));
  assert.equal(max, 2);
  assert.ok(leaves(root).some((l) => nodeBytes(l) > MAX_LEAF_BYTES));
});

test('tổng nhỏ → gốc là lá duy nhất; cạnh ≤ leafSize → không tách', () => {
  const entries = randomEntries(10, 3, () => 100);
  const a = partition(entries, BOUNDS, { leafSize: 1, maxLeafBytes: MAX_LEAF_BYTES, maxDepth: 8 });
  assert.equal(a.children.length, 0);
  assert.equal(a.entries.length, 10);
  assert.equal(a.depth, 0);
  const b = partition(entries, BOUNDS, { leafSize: 4000, maxLeafBytes: 1, maxDepth: 8 });
  assert.equal(b.children.length, 0);
});

test('entry nằm đúng cạnh max và đúng đường chia vẫn vào đúng một lá', () => {
  const entries = [
    { id: 'max', x: 4000, y: 3000, bytes: 10, payload: null },
    { id: 'mid', x: 2000, y: 1500, bytes: 10, payload: null },
    { id: 'min', x: 0, y: 0, bytes: 10, payload: null },
  ];
  const root = partition(entries, BOUNDS, { leafSize: 10, maxLeafBytes: 5, maxDepth: 3 });
  const ids = leaves(root).flatMap((l) => l.entries.map((e) => e.id)).sort();
  assert.deepEqual(ids, ['max', 'mid', 'min']);
});

test('entry ngoài bounds → ném lỗi', () => {
  assert.throws(
    () => partition([{ id: 'x', x: 5000, y: 1, bytes: 1, payload: null }], BOUNDS, OPTS),
    /ngoài/,
  );
});

test('toTileset: asset, geometricError giảm nghiêm ngặt, hộp con nằm trong hộp cha', () => {
  const entries = randomEntries(1000, 42, (r) => 2000 + Math.floor(r * 8000));
  const root = partition(entries, BOUNDS, OPTS);
  const ts = toTileset(root, {
    zMin: -2, zMax: 40, refine: 'REPLACE',
    contentUri: (n) => `t_${n.depth}.glb`, errorOf,
  });
  assert.equal(ts.asset.version, '1.1');
  assert.ok(ts.geometricError >= ts.root.geometricError);
  assert.equal(ts.root.transform, undefined);
  assert.equal(ts.root.refine, 'REPLACE');
  let nút = 0;
  const check = (t) => {
    nút++;
    assert.equal(t.boundingVolume.box.length, 12);
    assert.equal(t.content.uri.endsWith('.glb'), true);
    for (const c of t.children ?? []) {
      assert.ok(c.geometricError < t.geometricError, 'error phải giảm');
      const [pcx, pcy, pcz, phx, , , , phy, , , , phz] = t.boundingVolume.box;
      const [ccx, ccy, ccz, chx, , , , chy, , , , chz] = c.boundingVolume.box;
      const eps = 1e-9;
      assert.ok(ccx - chx >= pcx - phx - eps && ccx + chx <= pcx + phx + eps);
      assert.ok(ccy - chy >= pcy - phy - eps && ccy + chy <= pcy + phy + eps);
      assert.ok(ccz - chz >= pcz - phz - eps && ccz + chz <= pcz + phz + eps);
      check(c);
    }
  };
  check(ts.root);
  assert.ok(nút > 1);
  let đếm = 0;
  walk(root, () => đếm++);
  assert.equal(nút, đếm);
});

test('toTileset: hộp ENU z-up (hệ của tile) cho gốc, giá trị cụ thể', () => {
  const root = partition(
    [{ id: 'a', x: 10, y: 20, bytes: 1, payload: null }],
    { min: [0, 0], max: [100, 40] }, OPTS,
  );
  const ts = toTileset(root, {
    zMin: -2, zMax: 8, refine: 'ADD', contentUri: () => 'a.glb', errorOf: () => 7,
  });
  // tâm (Đông 50, Bắc 20, Lên 3); nửa trục Đông 50, Bắc 20, Lên 5
  assert.deepEqual(ts.root.boundingVolume.box, [50, 20, 3, 50, 0, 0, 0, 20, 0, 0, 0, 5]);
  assert.equal(ts.root.geometricError, 7);
  assert.equal(ts.geometricError, 7);
  assert.equal(ts.root.refine, 'ADD');
  assert.equal(ts.root.children, undefined);
});

test('toTileset: transform chỉ ở gốc; content bỏ khi contentUri trả null; children chỉ khi có', () => {
  const entries = randomEntries(300, 5, () => 5000);
  const root = partition(entries, BOUNDS, { leafSize: 300, maxLeafBytes: 100_000, maxDepth: 4 });
  const tf = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 200, 300, 1];
  const ts = toTileset(root, {
    zMin: 0, zMax: 10, refine: 'ADD', transform: tf,
    contentUri: (n) => (n.children.length ? null : 'leaf.glb'), errorOf,
  });
  assert.deepEqual(ts.root.transform, tf);
  assert.equal(ts.root.content, undefined);
  assert.ok(ts.root.children.length > 0);
  const kiểm = (t) => {
    if (t !== ts.root) assert.equal(t.transform, undefined);
    if (t.children) {
      assert.ok(t.children.length > 0);
      assert.equal(t.content, undefined);
      t.children.forEach(kiểm);
    } else {
      assert.equal(t.content.uri, 'leaf.glb');
    }
  };
  kiểm(ts.root);
});

test('toTileset ném lỗi khi error con ≥ error cha', () => {
  const entries = randomEntries(300, 5, () => 5000);
  const root = partition(entries, BOUNDS, { leafSize: 300, maxLeafBytes: 100_000, maxDepth: 4 });
  assert.throws(
    () => toTileset(root, { zMin: 0, zMax: 1, refine: 'ADD', contentUri: () => 'x.glb', errorOf: () => 5 }),
    /geometricError/,
  );
  assert.throws(
    () => toTileset(root, { zMin: 0, zMax: 1, refine: 'ADD', contentUri: () => 'x.glb', errorOf: (n) => n.depth }),
    /geometricError/,
  );
});
