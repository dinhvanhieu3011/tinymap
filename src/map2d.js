// Bản đồ 2D (Leaflet) với công cụ vẽ vùng: chữ nhật, đa giác, xoá.
import L from 'leaflet';
import { lonLatRingAreaM2 } from './geo.js';

const ACCENT = '#ff7a45';

export class Map2D {
  constructor(el, { onChange } = {}) {
    this.onChange = onChange || (() => {});
    this.map = L.map(el, { zoomControl: false, attributionControl: true, preferCanvas: true, zoomSnap: 0.25 }).setView([21.0045, 105.8265], 16);
    this.defaultBase = () => L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      subdomains: 'abcd', maxZoom: 20,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · © <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>',
    });
    this.base = this.defaultBase().addTo(this.map);
    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(this.map);
    this.mode = null;
    this.shape = null;      // L.Polygon đã vẽ
    this.ring = null;       // [[lon, lat], ...]
    this.draft = null;
    this.placeMarker = null;
    this._bind();
  }

  /** Đổi nền bản đồ 2D theo nguồn ảnh đã chọn (null = nền tối mặc định). */
  setBase(provider) {
    if (this.base) this.map.removeLayer(this.base);
    this.base = provider && provider.url
      ? L.tileLayer(provider.url, { maxZoom: 21, maxNativeZoom: provider.maxZoom || 19, attribution: provider.attribution || '', subdomains: 'abc' })
      : this.defaultBase();
    this.base.addTo(this.map);
    this.base.bringToBack();
  }

  _style() { return { color: ACCENT, weight: 2, fillColor: ACCENT, fillOpacity: 0.22 }; }

  setMode(mode) {
    this._cancelDraft();
    this.mode = this.mode === mode ? null : mode;
    const c = this.map.getContainer();
    c.classList.toggle('drawing', !!this.mode);
    if (this.mode) this.map.dragging.disable(); else this.map.dragging.enable();
    if (this.mode === 'polygon') this.map.doubleClickZoom.disable(); else this.map.doubleClickZoom.enable();
    this.onChange({ type: 'mode', mode: this.mode });
  }

  clear() {
    this._cancelDraft();
    if (this.shape) { this.map.removeLayer(this.shape); this.shape = null; }
    this.ring = null;
    this.onChange({ type: 'shape', ring: null, areaM2: 0 });
  }

  /** Đặt vùng từ vành [lon, lat]. */
  setRing(ring, fit = true) {
    this.clear();
    this.ring = ring;
    this.shape = L.polygon(ring.map(p => [p[1], p[0]]), this._style()).addTo(this.map);
    if (fit) this.map.fitBounds(this.shape.getBounds(), { padding: [30, 30] });
    this.onChange({ type: 'shape', ring, areaM2: lonLatRingAreaM2(ring) });
  }

  showPlace(lat, lon, name, bbox) {
    if (this.placeMarker) this.map.removeLayer(this.placeMarker);
    this.placeMarker = L.marker([lat, lon], {
      icon: L.divIcon({ className: 'place-pin', html: `<span class="place-pin__dot"></span><span class="place-pin__name"></span>`, iconSize: [0, 0] }),
      interactive: false,
    }).addTo(this.map);
    this.placeMarker.getElement().querySelector('.place-pin__name').textContent = name;
    if (bbox) {
      const [s, n, w, e] = bbox;
      const span = Math.max(n - s, e - w);
      if (span > 0.02) this.map.setView([lat, lon], 16);
      else this.map.fitBounds([[s, w], [n, e]], { maxZoom: 17, padding: [40, 40] });
    } else this.map.setView([lat, lon], 16);
  }

  _cancelDraft() {
    if (this.draft) { this.draft.layers.forEach(l => this.map.removeLayer(l)); this.draft = null; }
  }

  _bind() {
    const m = this.map;
    m.on('mousedown', e => {
      if (this.mode !== 'rect') return;
      this._cancelDraft();
      const start = e.latlng;
      const rect = L.rectangle([start, start], this._style()).addTo(m);
      this.draft = { start, rect, layers: [rect] };
    });
    m.on('mousemove', e => {
      if (!this.draft) return;
      if (this.mode === 'rect' && this.draft.rect) {
        this.draft.rect.setBounds([this.draft.start, e.latlng]);
        const b = this.draft.rect.getBounds();
        this.onChange({ type: 'draft', areaM2: lonLatRingAreaM2(boundsRing(b)) });
      } else if (this.mode === 'polygon' && this.draft.pts) {
        this.draft.preview.setLatLngs([...this.draft.pts, e.latlng]);
        if (this.draft.pts.length >= 2) this.onChange({ type: 'draft', areaM2: lonLatRingAreaM2([...this.draft.pts, e.latlng].map(p => [p.lng, p.lat])) });
      }
    });
    m.on('mouseup', () => {
      if (this.mode !== 'rect' || !this.draft || !this.draft.rect) return;
      const b = this.draft.rect.getBounds();
      this._cancelDraft();
      const ring = boundsRing(b);
      if (lonLatRingAreaM2(ring) < 2000) { this.onChange({ type: 'tooSmall' }); return; }
      this.setMode(null);
      this.setRing(ring, false);
    });
    m.on('click', e => {
      if (this.mode !== 'polygon') return;
      if (!this.draft) {
        const preview = L.polygon([e.latlng], { ...this._style(), dashArray: '4 4' }).addTo(m);
        const first = L.circleMarker(e.latlng, { radius: 6, color: ACCENT, fillColor: '#fff', fillOpacity: 1, weight: 2 }).addTo(m);
        first.on('click', ev => { L.DomEvent.stop(ev); this._finishPolygon(); });
        this.draft = { pts: [e.latlng], preview, layers: [preview, first] };
      } else {
        this.draft.pts.push(e.latlng);
        this.draft.layers.push(L.circleMarker(e.latlng, { radius: 3, color: ACCENT, weight: 2 }).addTo(m));
      }
    });
    m.on('dblclick', () => { if (this.mode === 'polygon') this._finishPolygon(); });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && this.mode) { this._cancelDraft(); this.setMode(null); }
      if (e.key === 'Enter' && this.mode === 'polygon') this._finishPolygon();
    });
  }

  _finishPolygon() {
    if (!this.draft || !this.draft.pts || this.draft.pts.length < 3) return;
    const ring = this.draft.pts.map(p => [p.lng, p.lat]);
    // dblclick sinh thêm 1 click trùng điểm -> bỏ điểm trùng cuối
    while (ring.length > 3) {
      const a = ring[ring.length - 1], b = ring[ring.length - 2];
      if (Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7) ring.pop(); else break;
    }
    this._cancelDraft();
    this.setMode(null);
    if (lonLatRingAreaM2(ring) < 2000) { this.onChange({ type: 'tooSmall' }); return; }
    this.setRing(ring, false);
  }

  invalidate() { this.map.invalidateSize(); }
}

function boundsRing(b) {
  const s = b.getSouth(), n = b.getNorth(), w = b.getWest(), e = b.getEast();
  return [[w, s], [e, s], [e, n], [w, n]];
}
