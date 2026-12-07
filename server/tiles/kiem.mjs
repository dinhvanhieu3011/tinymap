// Kiểm tile bằng 3d-tiles-validator (spec 5.2 bước 8). Chạy trong TIẾN TRÌNH RIÊNG: `node server/tiles/kiem.mjs <thư mục>` → in
// một dòng JSON { errors: string[], warnings: string[] } ra stdout.
// Vì sao tách tiến trình: validator kéo sharp 0.32 (libvips riêng) trong khi @gltf-transform/functions 4.x kéo sharp 0.35; nạp cả
// hai trong một tiến trình thì hoặc libvips in hàng loạt "GLib-GObject-CRITICAL" ra stderr (0.35 trước), hoặc sharp 0.35 không nạp
// được (ERR_DLOPEN_FAILED, 0.32 trước). Tiến trình riêng chỉ nạp validator.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/** Mọi `tileset.json` dưới `dir` (đường dẫn tương đối, '/' , sắp xếp). */
async function findTilesets(dir) {
  const all = await fs.readdir(dir, { recursive: true });
  return all.map(f => f.split(path.sep).join('/')).filter(f => f === 'tileset.json' || f.endsWith('/tileset.json')).sort();
}

/** Lá của cây vấn đề (vấn đề có `causes` chỉ là vỏ "Content x caused …"). */
function leaves(issue, out = []) {
  if (issue.causes?.length) for (const c of issue.causes) leaves(c, out);
  else out.push(issue);
  return out;
}

/**
 * Kiểm mọi tileset.json dưới `dir`. Tileset chỉ tham chiếu tileset ngoài (tat-ca) chỉ kiểm phần JSON (không kiểm lại GLB của lớp
 * con — mỗi lớp được kiểm riêng). → { errors, warnings }: chuỗi "<tệp>: <đường dẫn> <loại>: <thông điệp>", chỉ mức ERROR / WARNING
 * (INFO bỏ), không trùng.
 */
export async function validateDir(dir) {
  const { Validators, ValidationOptions } = createRequire(import.meta.url)('3d-tiles-validator');
  const errors = new Set(), warnings = new Set();
  for (const rel of await findTilesets(dir)) {
    const file = path.join(dir, rel);
    const ts = JSON.parse(await fs.readFile(file, 'utf8'));
    const uris = [];
    const walk = t => { if (t?.content?.uri) uris.push(t.content.uri); (t?.children ?? []).forEach(walk); };
    walk(ts.root);
    const onlyTilesets = uris.length > 0 && uris.every(u => u.endsWith('.json'));
    const opts = onlyTilesets ? ValidationOptions.fromJson({ includeContentTypes: ['CONTENT_TYPE_TILESET'] }) : undefined;
    const result = await Validators.validateTilesetFile(file, opts);
    for (const top of result.issues) {
      for (const i of leaves(top)) {
        const s = `${rel}: ${i.path} ${i.type}: ${i.message}`;
        if (i.severity === 'ERROR') errors.add(s);
        else if (i.severity === 'WARNING') warnings.add(s);
      }
      // vỏ mức ERROR mà không lá nào là ERROR: vẫn tính (không để lọt lỗi)
      if (top.severity === 'ERROR' && !leaves(top).some(i => i.severity === 'ERROR')) errors.add(`${rel}: ${top.path} ${top.type}: ${top.message}`);
    }
  }
  return { errors: [...errors], warnings: [...warnings] };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) { process.stderr.write('dùng: node server/tiles/kiem.mjs <thư mục>\n'); process.exit(2); }
  validateDir(dir).then(
    r => process.stdout.write(JSON.stringify(r) + '\n'),
    e => { process.stderr.write(String(e?.stack ?? e) + '\n'); process.exitCode = 1; },
  );
}
