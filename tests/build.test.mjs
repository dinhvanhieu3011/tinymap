import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bundlePage, escapeInlineScript, inlinePage, PAGES } from '../build.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BUILD = fileURLToPath(new URL('../build.mjs', import.meta.url));

test('bundlePage saban trả HTML hoàn chỉnh có script nhúng', async () => {
  const html = await bundlePage('saban');
  assert.ok(html.includes('<script>'));
  assert.ok(!html.includes('<!--SCRIPT-->'));
});

test('bundlePage index trả HTML hoàn chỉnh', async () => {
  const html = await bundlePage('index');
  assert.ok(html.includes('<script>'));
  assert.ok(!html.includes('<!--SCRIPT-->') && !html.includes('<!--STYLES-->'));
});

test('bundlePage tên lạ bị từ chối', async () => {
  await assert.rejects(bundlePage('khong-co'));
});

test('mỗi trang chỉ có đúng một </script (thẻ đóng thật)', async () => {
  for (const name of Object.keys(PAGES)) {
    const html = await bundlePage(name);
    assert.equal((html.match(/<\/script/gi) || []).length, 1, name);
  }
});

test('inlinePage (đường dẫn thật của bundlePage) thoát </script trong JS', () => {
  const html = inlinePage('<head><!--STYLES--></head><body><!--SCRIPT--></body>', 'b{}', 'var s = "a</script>b";');
  assert.equal((html.match(/<\/script/gi) || []).length, 1);
  assert.ok(html.includes('a<\\/script>b'));
  assert.ok(html.includes('<style>') && !html.includes('<!--'));
});

test('escapeInlineScript thoát </script (mọi kiểu hoa/thường)', () => {
  const out = escapeInlineScript('a</script>b</SCRIPT >c');
  assert.equal(out, 'a<\\/script>b<\\/script >c');
  assert.ok(!/<\/script/i.test(out));
});

test('node build.mjs ghi đủ 3 trang', () => {
  execFileSync('node', [BUILD], { cwd: ROOT, stdio: 'pipe' });
  for (const n of ['index', 'saban', 'chitiet']) assert.ok(existsSync(`${ROOT}dist/${n}.html`), n);
});
