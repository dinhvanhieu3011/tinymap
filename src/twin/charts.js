// Biểu đồ SVG vẽ tay cho HUD twin. Mỗi hàm trả SVGElement có .set(...) để cập nhật thuộc tính, không dựng lại DOM.
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
};
const clamp01 = x => Math.max(0, Math.min(1, x || 0));
const svg = (w, h, cls, par) => el('svg', { viewBox: `0 0 ${w} ${h}`, class: 'twin-chart ' + cls, 'aria-hidden': 'true', ...(par && { preserveAspectRatio: par }) });

/** Vành khuyên phần trăm, chữ ở giữa. */
export function donut(pct, label = '') {
  const s = svg(64, 64, 'twin-donut'), C = 2 * Math.PI * 26;
  el('circle', { cx: 32, cy: 32, r: 26, class: 'twin-track', 'stroke-width': 8, fill: 'none' }, s);
  const arc = el('circle', { cx: 32, cy: 32, r: 26, class: 'twin-fill', 'stroke-width': 8, fill: 'none', transform: 'rotate(-90 32 32)', 'stroke-dasharray': `0 ${C}` }, s);
  const t = el('text', { x: 32, y: 36, 'text-anchor': 'middle', class: 'twin-donut__t' }, s);
  s.set = (p, lab = label) => {
    arc.setAttribute('stroke-dasharray', `${(C * clamp01(p / 100)).toFixed(1)} ${C.toFixed(1)}`);
    if (t.textContent !== lab) t.textContent = lab;
  };
  s.set(pct, label);
  return s;
}

/** Cột đứng; highlightLast tô vàng cột cuối. */
export function bars(values, { highlightLast = false } = {}) {
  const n = values.length, s = svg(n * 10, 40, 'twin-bars', 'none');
  const rs = values.map((_, i) => el('rect', { x: i * 10 + 1.5, width: 7, y: 40, height: 0, class: highlightLast && i === n - 1 ? 'twin-hi' : 'twin-bar' }, s));
  s.set = vals => {
    const max = Math.max(1e-9, ...vals);
    vals.forEach((v, i) => { const h = 38 * clamp01(v / max); rs[i].setAttribute('y', (40 - h).toFixed(1)); rs[i].setAttribute('height', h.toFixed(1)); });
  };
  s.set(values);
  return s;
}

const polar = (a, r) => [50 + r * Math.cos(a), 50 - r * Math.sin(a)];
const arcPath = (a0, a1, r) => { const [x0, y0] = polar(a0, r), [x1, y1] = polar(a1, r); return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`; };

/** Đồng hồ nửa vòng xanh/vàng/đỏ + kim. */
export function gauge(pct) {
  const s = svg(100, 56, 'twin-gauge');
  [['twin-g-ok', Math.PI, Math.PI * 2 / 3], ['twin-g-warn', Math.PI * 2 / 3, Math.PI / 3], ['twin-g-bad', Math.PI / 3, 0]]
    .forEach(([c, a0, a1]) => el('path', { d: arcPath(a0, a1, 40), class: c, 'stroke-width': 10, fill: 'none' }, s));
  const needle = el('line', { x1: 50, y1: 50, x2: 50, y2: 16, class: 'twin-needle', 'stroke-width': 3, 'stroke-linecap': 'round' }, s);
  el('circle', { cx: 50, cy: 50, r: 4, class: 'twin-needle-hub' }, s);
  s.set = p => needle.setAttribute('transform', `rotate(${(-90 + 180 * clamp01(p / 100)).toFixed(1)} 50 50)`);
  s.set(pct);
  return s;
}

/** Đường xu hướng có vùng tô. */
export function spark(values) {
  const s = svg(120, 36, 'twin-spark', 'none');
  const area = el('path', { class: 'twin-spark__a' }, s), line = el('path', { class: 'twin-spark__l', fill: 'none', 'stroke-width': 1.6, 'vector-effect': 'non-scaling-stroke' }, s);
  s.set = vals => {
    if (vals.length < 2) { line.setAttribute('d', ''); area.setAttribute('d', ''); return; }
    const max = Math.max(1e-9, ...vals), dx = 120 / (vals.length - 1);
    const pts = vals.map((v, i) => `${(i * dx).toFixed(1)} ${(34 - 32 * clamp01(v / max)).toFixed(1)}`);
    line.setAttribute('d', 'M' + pts.join('L'));
    area.setAttribute('d', `M0 36L${pts.join('L')}L${((vals.length - 1) * dx).toFixed(1)} 36Z`);
  };
  s.set(values);
  return s;
}
