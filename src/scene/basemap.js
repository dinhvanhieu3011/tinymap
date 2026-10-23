// Bản đồ nền quanh khu trong cảnh 3D: phủ ô ảnh bản đồ (Web Mercator) lên mặt đất, mờ dần ở rìa, tối theo ban đêm.
// Google dùng Map Tiles API chính thức (phiên + khoá, hiện "Google Maps" và dòng bản quyền, không lưu ảnh).
import * as THREE from 'three';
import { patch } from './materials.js';

export const PROVIDERS = {
  esri: {
    label: 'Vệ tinh (Esri)', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Ảnh vệ tinh: Esri, Maxar, Earthstar Geographics', maxZoom: 18,
  },
  light: {
    label: 'Bản đồ sáng (CARTO)', url: 'https://a.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png',
    attribution: '© OpenStreetMap · © CARTO', maxZoom: 19,
  },
  dark: {
    label: 'Bản đồ tối (CARTO)', url: 'https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png',
    attribution: '© OpenStreetMap · © CARTO', maxZoom: 19,
  },
  'google-satellite': { label: 'Google vệ tinh', google: 'satellite', maxZoom: 20 },
  'google-roadmap': { label: 'Google bản đồ', google: 'roadmap', maxZoom: 20 },
  custom: { label: 'Đường dẫn tuỳ chỉnh (XYZ)', custom: true, maxZoom: 20 },
  none: { label: 'Không có nền' },
};

// ---------- Google Map Tiles API ----------
const GKEY = 'tinymap.googleKey';
export function googleKey() { try { return (localStorage.getItem(GKEY) || '').trim(); } catch { return ''; } }
export function setGoogleKey(k) { try { localStorage.setItem(GKEY, (k || '').trim()); } catch { /* bỏ qua */ } }
// ---------- nguồn ô ảnh tuỳ chỉnh (người dùng tự dán đường dẫn {x} {y} {z}) ----------
const CKEY = 'tinymap.customTiles';
export function customTiles() { try { return (localStorage.getItem(CKEY) || '').trim(); } catch { return ''; } }
export function setCustomTiles(u) { try { localStorage.setItem(CKEY, (u || '').trim()); } catch { /* bỏ qua */ } }
export function validTemplate(u) { return /^https?:\/\//i.test(u) && /\{x\}/.test(u) && /\{y\}/.test(u) && /\{z\}/.test(u); }
function customAttribution(u) {
  let host = '';
  try { host = new URL(u.replace(/[{}]/g, '')).hostname; } catch { /* bỏ qua */ }
  return /google\./i.test(host) ? 'Ảnh nền: © Google' : `Ảnh nền: ${host || 'nguồn tuỳ chỉnh'}`;
}

const sessions = {};
export async function googleSession(mapType) {
  const key = googleKey();
  if (!key) throw new Error('chưa có khoá Google Maps (Map Tiles API)');
  const cached = sessions[mapType];
  if (cached && cached.key === key && cached.expiry * 1000 > Date.now() + 3600e3) return cached;
  const res = await fetch(`https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(key)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mapType, language: 'vi-VN', region: 'VN', scale: 'scaleFactor2x', highDpi: true }),
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { msg = (await res.json()).error?.message || msg; } catch { /* bỏ qua */ }
    throw new Error('Google Map Tiles: ' + msg);
  }
  const j = await res.json();
  return (sessions[mapType] = { key, session: j.session, expiry: +j.expiry || 0 });
}
export async function googleTileUrl(mapType) {
  const s = await googleSession(mapType);
  return `https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${encodeURIComponent(s.session)}&key=${encodeURIComponent(s.key)}`;
}
export async function googleCopyright(mapType, zoom, n, s, e, w) {
  const ss = await googleSession(mapType);
  const res = await fetch(`https://tile.googleapis.com/tile/v1/viewport?session=${encodeURIComponent(ss.session)}&key=${encodeURIComponent(ss.key)}&zoom=${zoom}&north=${n}&south=${s}&east=${e}&west=${w}`);
  if (!res.ok) return '';
  return (await res.json()).copyright || '';
}

/** Cấu hình nguồn ảnh (dùng chung cho bản đồ 2D và nền 3D). */
export async function resolveProvider(id) {
  const p = PROVIDERS[id] || PROVIDERS.esri;
  if (p.custom) {
    const u = customTiles();
    if (!validTemplate(u)) throw new Error('Chưa có đường dẫn ô ảnh hợp lệ (cần có {x}, {y}, {z})');
    return { id, ...p, url: u, attribution: customAttribution(u) };
  }
  if (!p.google) return { id, ...p };
  return { id, ...p, url: await googleTileUrl(p.google), attribution: 'Google Maps' };
}

// ---------- ô Web Mercator ----------
const lon2x = (lon, z) => ((lon + 180) / 360) * 2 ** z;
const lat2y = (lat, z) => { const r = (lat * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z; };
const x2lon = (x, z) => (x / 2 ** z) * 360 - 180;
const y2lat = (y, z) => { const n = Math.PI - (2 * Math.PI * y) / 2 ** z; return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); };

export class Basemap {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = '_basemap';
    scene.add(this.group);
    this.loader = new THREE.TextureLoader();
    this.loader.setCrossOrigin('anonymous');
    this.fade = { value: new THREE.Vector3(0, 0, 1e9) }; // tâm x, z, bán kính bắt đầu mờ
    this.token = 0;
  }

  clear() {
    this.token++;
    for (const m of [...this.group.children]) {
      this.group.remove(m);
      m.geometry.dispose();
      if (m.material.map) m.material.map.dispose();
      m.material.dispose();
    }
  }

  _material() {
    const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, transparent: true, color: 0xf2f2f2 });
    const fade = this.fade;
    return patch(m, 'basemap', {
      fragDecl: 'uniform vec3 uFade;\n',
      fragEnd: `
        {
          float d = length(vec2(vWPos.x, vWPos.z) - uFade.xy);
          gl_FragColor.a *= 1.0 - smoothstep(uFade.z, uFade.z * 1.45, d);
        }
      `,
    }, sh => { sh.uniforms.uFade = fade; });
  }

  /**
   * provider: kết quả resolveProvider; proj: phép chiếu cục bộ; bb: hộp khu [x0,y0,x1,y1] (m); R: bán kính khu.
   */
  async show(provider, proj, bb, R) {
    this.clear();
    this.failed = 0;
    if (!provider || !provider.url) return null;
    const token = this.token;
    const margin = Math.max(1500, R * 1.1);
    const ext = [bb[0] - margin, bb[1] - margin, bb[2] + margin, bb[3] + margin];
    const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
    this.fade.value.set(cx, -cy, Math.max(bb[2] - bb[0], bb[3] - bb[1]) / 2 + margin * 0.35);
    const [w, s] = proj.toLL(ext[0], ext[1]);
    const [e, n] = proj.toLL(ext[2], ext[3]);
    // chọn mức zoom để không quá ~160 ô
    let z = provider.maxZoom || 18;
    let tx0, tx1, ty0, ty1;
    for (; z > 3; z--) {
      tx0 = Math.floor(lon2x(w, z)); tx1 = Math.floor(lon2x(e, z));
      ty0 = Math.floor(lat2y(n, z)); ty1 = Math.floor(lat2y(s, z));
      if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) <= 160) break;
    }
    const tiles = [];
    for (let x = tx0; x <= tx1; x++) for (let y = ty0; y <= ty1; y++) {
      const lonW = x2lon(x, z), lonE = x2lon(x + 1, z), latN = y2lat(y, z), latS = y2lat(y + 1, z);
      const [x0, y0] = proj.toXY(lonW, latS), [x1, y1] = proj.toXY(lonE, latN);
      tiles.push({ x, y, x0, y0, x1, y1, d: Math.hypot((x0 + x1) / 2 - cx, (y0 + y1) / 2 - cy) });
    }
    tiles.sort((a, b) => a.d - b.d); // ô gần khu tải trước
    const Y = -0.4;
    let i = 0;
    const next = () => {
      if (token !== this.token || i >= tiles.length) return;
      const t = tiles[i++];
      const url = provider.url.replaceAll('{z}', z).replaceAll('{x}', t.x).replaceAll('{y}', t.y).replaceAll('{s}', 'abc'[(t.x + t.y) % 3]);
      this.loader.load(url, tex => {
        if (token !== this.token) { tex.dispose(); return; }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        const g = new THREE.PlaneGeometry(t.x1 - t.x0, t.y1 - t.y0);
        g.rotateX(-Math.PI / 2);
        g.translate((t.x0 + t.x1) / 2, Y, -(t.y0 + t.y1) / 2);
        const mat = this._material(); mat.map = tex;
        const mesh = new THREE.Mesh(g, mat);
        mesh.receiveShadow = true;
        mesh.renderOrder = -1;
        this.group.add(mesh);
        next();
      }, undefined, () => {
        // ảnh không tải được hoặc máy chủ không cho dùng trong WebGL (thiếu CORS)
        this.failed = (this.failed || 0) + 1;
        if (this.failed === 4 && this.onError) this.onError(provider);
        next();
      });
    };
    for (let k = 0; k < 6; k++) next(); // 6 yêu cầu song song
    return { z, n, s, e, w };
  }
}
