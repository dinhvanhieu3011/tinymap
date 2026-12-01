import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { bundlePage } from '../build.mjs';

test('bundlePage saban trả HTML hoàn chỉnh có script nhúng', async () => {
  const html = await bundlePage('saban');
  assert.ok(html.includes('<script>'));
  assert.ok(!html.includes('<!--SCRIPT-->'));
});

test('bundlePage tên lạ bị từ chối', async () => {
  await assert.rejects(bundlePage('khong-co'));
});

test('node build.mjs ghi đủ 3 trang', () => {
  execFileSync('node', ['build.mjs'], { stdio: 'pipe' });
  for (const n of ['index', 'saban', 'chitiet']) assert.ok(existsSync(`dist/${n}.html`), n);
});
