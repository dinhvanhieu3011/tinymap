// Lớp quy hoạch KCN Sông Khoai: lớp WMS của GeoServer (workspace kcnsongkhoai), bật/tắt theo nhóm.
// Cấu hình: src/assets/songkhoai-twin.json (sinh bởi scripts/build_songkhoai_config.py).
import L from 'leaflet';

/**
 * Gắn bảng lớp vào `host` (phần tử của bản đồ 2D) và trả về { open(), close(), isOpen() }.
 * Lớp WMS chỉ nằm trên bản đồ khi bảng đang mở; đóng bảng thì gỡ hết khỏi bản đồ, giữ trạng thái tick.
 */
export function mountSongKhoai(map, cfg, host) {
  const byId = new Map(cfg.layers.map(l => [l.id, l]));
  const wmsLayers = new Map();                       // id -> L.TileLayer.WMS, tạo lười
  const on = new Set(cfg.layers.filter(l => l.defaultOn && l.wms).map(l => l.id));
  let opened = false;
  let fitted = false;

  const panel = document.createElement('div');
  panel.className = 'sk-panel card';
  panel.hidden = true;
  host.appendChild(panel);

  const head = document.createElement('div');
  head.className = 'sk-head';
  const title = document.createElement('b');
  title.textContent = 'Lớp quy hoạch · Sông Khoai';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'lu-x';
  closeBtn.setAttribute('aria-label', 'Đóng bảng lớp');
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => close());
  head.append(title, closeBtn);

  const tools = document.createElement('div');
  tools.className = 'sk-tools';
  const allOff = document.createElement('button');
  allOff.type = 'button';
  allOff.className = 'sk-btn';
  allOff.textContent = 'Tắt tất cả';
  allOff.addEventListener('click', () => setAll(false));
  const allOn = document.createElement('button');
  allOn.type = 'button';
  allOn.className = 'sk-btn';
  allOn.textContent = 'Bật tất cả';
  allOn.addEventListener('click', () => setAll(true));
  tools.append(allOn, allOff);

  const list = document.createElement('div');
  list.className = 'sk-list';

  const inputs = new Map();   // id -> checkbox
  const groupEls = [];        // { det, count, ids }
  for (const g of cfg.groups) {
    const det = document.createElement('details');
    det.className = 'sk-group';
    const sum = document.createElement('summary');
    sum.textContent = g.label + ' ';
    const count = document.createElement('span');
    count.className = 'sk-count';
    sum.appendChild(count);
    det.appendChild(sum);
    for (const id of g.layers) {
      const l = byId.get(id);
      if (!l || !l.wms) continue;
      const row = document.createElement('label');
      row.className = 'sk-layer';
      if (l.missing) row.title = 'Bảng này không có trong DB kcnsongkhoai; lấy từ GeoServer';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = on.has(id);
      cb.addEventListener('change', () => setLayer(id, cb.checked));
      const name = document.createElement('span');
      name.textContent = l.name;
      row.append(cb, name);
      det.appendChild(row);
      inputs.set(id, cb);
    }
    list.appendChild(det);
    groupEls.push({ det, count, ids: g.layers.filter(id => inputs.has(id)) });
  }
  // ---- Ảnh hiện trạng: mặt nhìn xuống các ảnh 360 tour VR đã ghép (src/assets/songkhoai-vr360-anh.*),
  // đặt đúng toạ độ, cùng ranh lô quy hoạch (viền xanh lá = đã xây) để đối chiếu hiện trạng với quy hoạch.
  const photo = cfg.photo, now = document.createElement('div');
  let photoLayer = null, lotLayer = null, photoOn = !!photo;
  if (photo) {
    now.className = 'sk-now';
    const row = document.createElement('label');
    row.className = 'sk-layer sk-now__row';
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = photoOn;
    const name = document.createElement('span');
    name.textContent = 'Ảnh hiện trạng VR360 (10/2025) + ranh lô';
    row.append(cb, name);
    const op = document.createElement('input');
    op.type = 'range'; op.min = '20'; op.max = '100'; op.value = '90'; op.className = 'sk-now__op';
    op.setAttribute('aria-label', 'Độ đậm ảnh hiện trạng');
    const hint = document.createElement('small');
    hint.textContent = `Ghép ${Object.keys(photo.meta.photos).length} ảnh 360, ${photo.meta.res_m} m/điểm ảnh; chỉ phủ quanh các điểm chụp.`;
    now.append(row, op, hint);
    cb.addEventListener('change', () => { photoOn = cb.checked; showPhoto(); });
    op.addEventListener('input', () => photoLayer?.setOpacity(op.value / 100));
  }
  function showPhoto() {
    if (!photo) return;
    if (!photoLayer) {
      const [x0, y0, x1, y1] = photo.meta.bbox_lonlat;
      photoLayer = L.imageOverlay(photo.url, [[y0, x0], [y1, x1]], { opacity: 0.9, zIndex: 150 });
      lotLayer = L.geoJSON(photo.lots, {
        style: f => ({ color: f.properties.built ? '#22c55e' : '#38bdf8', weight: f.properties.built ? 2.5 : 1.2, fill: false }),
        // mã lô đi qua textContent của Leaflet tooltip (chuỗi thuần, không HTML)
        onEachFeature: (f, l) => l.bindTooltip(document.createTextNode(f.properties.key), { sticky: true }),
      });
    }
    const want = opened && photoOn;
    for (const lay of [photoLayer, lotLayer]) (want ? lay.addTo(map) : map.removeLayer(lay));
  }

  panel.append(head, now, tools, list);

  function wmsFor(id) {
    let lay = wmsLayers.get(id);
    if (!lay) {
      const l = byId.get(id);
      lay = L.tileLayer.wms(l.wms.url, {
        layers: l.wms.layer,
        format: l.wms.format || 'image/png',
        transparent: true,
        version: '1.1.1',
        zIndex: 200 + (l.zIndex || 0),
        attribution: '',
      });
      wmsLayers.set(id, lay);
    }
    return lay;
  }

  function refresh() {
    for (const { count, ids } of groupEls) {
      count.textContent = `${ids.filter(id => on.has(id)).length}/${ids.length}`;
    }
  }

  function setLayer(id, v) {
    if (v) on.add(id); else on.delete(id);
    inputs.get(id).checked = v;
    if (opened) (v ? wmsFor(id).addTo(map) : map.removeLayer(wmsFor(id)));
    refresh();
  }

  function setAll(v) {
    for (const id of inputs.keys()) setLayer(id, v);
  }

  function open() {
    opened = true;
    panel.hidden = false;
    for (const id of on) wmsFor(id).addTo(map);
    showPhoto();
    if (!fitted) {
      const [x0, y0, x1, y1] = cfg.plan.extent;
      map.fitBounds(L.latLngBounds([[y0, x0], [y1, x1]]), { padding: [20, 20] });
      fitted = true;
    }
    refresh();
  }

  function close() {
    opened = false;
    panel.hidden = true;
    for (const lay of wmsLayers.values()) map.removeLayer(lay);
    showPhoto();
  }

  refresh();
  return { open, close, isOpen: () => opened };
}
