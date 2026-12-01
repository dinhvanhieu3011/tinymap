// Gọi API máy chủ sa bàn (spec mục 5.5). Lỗi HTTP → Error(body.loi).

async function getJson(url) {
  let res;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' } });
  } catch {
    throw new Error('Không kết nối được máy chủ.');
  }
  let body = null;
  try { body = await res.json(); } catch { /* thân không phải JSON */ }
  if (!res.ok) throw new Error(body?.loi || 'Lỗi tải dữ liệu');
  if (body == null) throw new Error('Lỗi tải dữ liệu');
  return body;
}

/** Danh sách dự án: [{ id, ten }]. */
export function listProjects() {
  return getJson('/api/du-an');
}

/** Gói cảnh một dự án: { duAn, nen, lo, congTrinh, thuVien }. */
export function getCanh(id) {
  return getJson(`/api/du-an/${encodeURIComponent(id)}/canh`);
}
