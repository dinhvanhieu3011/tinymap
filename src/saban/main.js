// Trang sa bàn KCN: tải gói cảnh của một dự án, dựng nền + lô lên Stage, bảng lô bên trái, bấm lô để xem chỉ tiêu.
//   saban.html?du-an=<id>   (thiếu → dự án đầu tiên của /api/du-an)
import './saban.css';
import { Stage } from '../scene/stage.js';
import { getCanh, listProjects } from './api.js';
import { buildSaban } from './scene.js';
import { mountPanel } from './panel.js';
import { lotAt } from './lots.js';

const $ = id => document.getElementById(id);
const app = $('app'), host = $('stage'), panelEl = $('panel');
const statusEl = $('status'), statusMsg = $('status-msg'), retryBtn = $('btn-retry');
const tenEl = $('ten-du-an');
const narrow = window.matchMedia('(max-width: 720px)');

let built = null;   // kết quả buildSaban
const saban = { stage: null, canh: null, select, ready: false, get built() { return built; } };
window.saban = saban;

let panel = null;
let loading = false;

function showStatus(msg, { error = false } = {}) {
  statusMsg.textContent = msg;
  statusEl.classList.toggle('is-error', error);
  statusEl.setAttribute('role', error ? 'alert' : 'status');
  retryBtn.hidden = !error;
  statusEl.hidden = false;
}
function hideStatus() { statusEl.hidden = true; }

function setPanelOpen(open) {
  app.classList.toggle('panel-closed', !open);
  $('btn-panel').setAttribute('aria-expanded', String(open));
}

/** Chọn lô (hoặc bỏ chọn với null): sáng lô trên cảnh, mở thẻ, đánh dấu trong danh sách. */
function select(lotId, { fly = false } = {}) {
  if (!built) return;
  const id = lotId && built.lotMeshes.has(lotId) ? lotId : null;
  built.highlight(id);
  panel?.select(id);
  if (id && fly) {
    const ll = built.localLots.find(l => l.id === id);
    saban.stage.flyTo({ x: ll.center[0], y: ll.center[1], dist: Math.max(220, ll.size * 2.4), pitch: 38 });
  }
  return id;
}

function noonToday(lat, lon) {
  const d = new Date();
  // 05:00 UTC ≈ 12:00 giờ Việt Nam (UTC+7)
  return { utcMs: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 5, 0), lat, lon, hour: 12 };
}

function bindPicking(stage) {
  const cv = stage.renderer.domElement;
  let down = null;
  // chỉ nút trái/chạm chính chọn lô; chuột phải (kéo dời) và giữa (xoay) không chọn
  cv.addEventListener('pointerdown', e => { down = e.isPrimary && e.button === 0 ? [e.clientX, e.clientY] : null; });
  cv.addEventListener('pointerup', e => {
    if (!down || !built || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) { down = null; return; }
    down = null;
    const g = stage.groundAt(e.clientX, e.clientY);
    select(g ? lotAt(g.x, g.y, built.localLots) : null);
  });
}

async function resolveProjectId() {
  const q = new URLSearchParams(location.search).get('du-an');
  if (q) return q;
  const list = await listProjects();
  if (!Array.isArray(list) || !list.length) return null;
  return list[0].id;
}

async function load() {
  if (loading) return;
  loading = true;
  saban.ready = false;
  showStatus('Đang tải sa bàn…');
  try {
    if (!saban.stage) {
      saban.stage = new Stage(host, { onFrame: () => built?.updateLabels() });
      bindPicking(saban.stage);
    }
    const id = await resolveProjectId();
    if (!id) {
      tenEl.textContent = 'Chưa có dự án';
      showStatus('Chưa có dự án nào. Nhập lớp quy hoạch bằng scripts/saban/import.mjs rồi tải lại trang.', { error: true });
      return;
    }
    const canh = await getCanh(id);
    if (built) { built.dispose(); built = null; }
    saban.canh = canh;
    const ten = canh.duAn?.ten || id;
    tenEl.textContent = ten;
    document.title = `${ten} — Sa bàn`;

    built = buildSaban(saban.stage, canh);
    saban.stage.setTime(noonToday(canh.duAn.goc.lat, canh.duAn.goc.lon));
    panel = mountPanel(panelEl, {
      lots: canh.lo,
      loXayDung: canh.duAn.loXayDung || [],
      cardEl: $('lot-card'),
      onPick: lotId => {
        select(lotId, { fly: !!lotId });
        // màn hẹp: thu bảng để thấy lô; thẻ chi tiết nằm ngoài bảng nên vẫn hiện
        if (lotId && narrow.matches) setPanelOpen(false);
      },
    });
    hideStatus();
    saban.ready = true;
  } catch (e) {
    console.warn('[saban]', e);
    tenEl.textContent = 'Lỗi';
    showStatus(e?.message || 'Lỗi tải dữ liệu', { error: true });
  } finally {
    loading = false;
  }
}

retryBtn.addEventListener('click', () => load());
$('btn-home').addEventListener('click', () => built?.home());
$('btn-panel').addEventListener('click', () => setPanelOpen(app.classList.contains('panel-closed')));
setPanelOpen(!narrow.matches);
narrow.addEventListener('change', ev => setPanelOpen(!ev.matches));
window.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !e.target.closest?.('input')) select(null);
});

load();
