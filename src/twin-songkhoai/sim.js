// Giả lập số liệu KCN: xác định theo hạt giống (cùng seed + cùng thời điểm => cùng số). Không dùng Math.random.
import { rng, hashSeed, ringCentroid, lonLatRingAreaM2 } from '../geo.js';
import { categorize, detectField } from '../landuse.js';
import { sunPosition } from '../scene/sun.js';
import { rush } from '../scene/traffic.js'; // import trong Node chạy được (three không có tác dụng phụ khi nạp)

// ---------------- hằng số xuất ----------------
export const GRID_EF = 0.66;       // tCO2/MWh, hệ số phát thải lưới điện — cần xác nhận với người dùng (ponytail: cố định, chưa theo năm)
export const TOE_PER_MWH = 0.1543; // toe/MWh (tấn dầu quy đổi) — cần xác nhận với người dùng
export const MANDATORY_T = 3000;   // tCO2e/năm: ngưỡng phải kiểm kê khí nhà kính
export const MANDATORY_TOE = 1000; // toe/năm: ngưỡng cơ sở sử dụng năng lượng trọng điểm
// QCVN 40:2011/BTNMT cột B (nước thải công nghiệp)
export const QCVN40 = { pH: [5.5, 9], COD: 150, BOD5: 50, TSS: 100 };

export const STATUSES = ['vacant', 'reserved', 'negotiating', 'signed', 'building', 'operating'];
const OCCUPIED = ['signed', 'building', 'operating'];
const MIN = 60000, HOUR = 3600000, DAY = 86400000, VN_OFFSET = 7 * HOUR;
const STEP = 10 * MIN; // bước tích phân luỹ kế trong ngày

// Hồ sơ ngành: mw = MW/ha đỉnh, workers = lao động/ha, water = m3/ngày/ha, flat = tải đêm/tải ngày, s1 = tCO2/MWh phát thải trực tiếp
const PROFILES = {
  'dien-tu':   { label: 'Điện tử – linh kiện', mw: 0.30, workers: 70, water: 18, flat: 0.60, s1: 0.06 },
  'co-khi':    { label: 'Cơ khí chế tạo',      mw: 0.18, workers: 45, water: 10, flat: 0.40, s1: 0.20 },
  'det-may':   { label: 'Dệt may – da giày',   mw: 0.12, workers: 90, water: 22, flat: 0.35, s1: 0.12 },
  'thuc-pham': { label: 'Chế biến thực phẩm',  mw: 0.15, workers: 55, water: 30, flat: 0.55, s1: 0.25 },
  'hoa-chat':  { label: 'Vật liệu – hoá chất', mw: 0.25, workers: 30, water: 26, flat: 0.75, s1: 0.45 },
  'kho-van':   { label: 'Kho vận – logistics', mw: 0.05, workers: 20, water: 4,  flat: 0.30, s1: 0.04 },
};

// ~20 công ty GIẢ (không phải doanh nghiệp có thật): [tên, hồ sơ ngành, quốc gia]
const COMPANIES = [
  ['Công ty TNHH Điện tử Minh Phát Việt Nam', 'dien-tu', 'Nhật Bản'],
  ['Công ty TNHH Linh kiện Hoa Sen Việt Nam', 'dien-tu', 'Hàn Quốc'],
  ['Công ty TNHH Bán dẫn Đông Á Việt Nam', 'dien-tu', 'Đài Loan'],
  ['Công ty TNHH Điện lạnh Sao Việt Việt Nam', 'dien-tu', 'Thái Lan'],
  ['Công ty TNHH Cơ khí Thái Bình Dương Việt Nam', 'co-khi', 'Nhật Bản'],
  ['Công ty TNHH Chế tạo Kim Long Việt Nam', 'co-khi', 'Hàn Quốc'],
  ['Công ty TNHH Phụ tùng Sao Mai Việt Nam', 'co-khi', 'Đức'],
  ['Công ty TNHH Khuôn mẫu Tân Phong Việt Nam', 'co-khi', 'Singapore'],
  ['Công ty TNHH Thiết bị Công nghiệp Việt Đức Việt Nam', 'co-khi', 'Đức'],
  ['Công ty TNHH Dệt may Hồng Ngọc Việt Nam', 'det-may', 'Hàn Quốc'],
  ['Công ty TNHH Sợi Phương Nam Việt Nam', 'det-may', 'Trung Quốc'],
  ['Công ty TNHH Giày da Bạch Dương Việt Nam', 'det-may', 'Đài Loan'],
  ['Công ty TNHH Thực phẩm Lúa Vàng Việt Nam', 'thuc-pham', 'Thái Lan'],
  ['Công ty TNHH Đồ uống Suối Xanh Việt Nam', 'thuc-pham', 'Nhật Bản'],
  ['Công ty TNHH Bao bì Hải Âu Việt Nam', 'thuc-pham', 'Malaysia'],
  ['Công ty TNHH Vật liệu Nam Cường Việt Nam', 'hoa-chat', 'Hàn Quốc'],
  ['Công ty TNHH Sơn Cầu Vồng Việt Nam', 'hoa-chat', 'Singapore'],
  ['Công ty TNHH Nhựa Kỹ thuật An Khang Việt Nam', 'hoa-chat', 'Đài Loan'],
  ['Công ty TNHH Logistics Đại Dương Việt Nam', 'kho-van', 'Singapore'],
  ['Công ty TNHH Kho vận Bắc Việt Việt Nam', 'kho-van', 'Nhật Bản'],
];
const DV_INDUSTRY = 'Dịch vụ – tiện ích KCN';

/** Diện bắt buộc: phát thải ≥ MANDATORY_T tCO2e/năm hoặc năng lượng ≥ MANDATORY_TOE toe/năm. */
export const isMandatory = (co2tYear, mwhYear) => co2tYear >= MANDATORY_T || mwhYear * TOE_PER_MWH >= MANDATORY_TOE;

// ---------------- nhiễu mượt xác định ----------------
const cache = new Map();
function bucketVal(seed, key, b) {
  const id = `${seed}:${key}:${b}`;
  let v = cache.get(id);
  if (v === undefined) { const r = rng(hashSeed(id)); r(); v = r(); cache.set(id, v); }
  return v;
}
/** Nhiễu 0..1 liên tục theo thời gian: nội suy mượt giữa hai bucket `stepMin` phút. */
function noise(seed, key, tMs, stepMin) {
  const x = tMs / (stepMin * MIN), b = Math.floor(x), f = x - b, s = f * f * (3 - 2 * f);
  const a = bucketVal(seed, key, b);
  return a + (bucketVal(seed, key, b + 1) - a) * s;
}
const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// ---------------- thời gian giờ VN ----------------
const localHour = utc => (((utc + VN_OFFSET) % DAY) + DAY) % DAY / HOUR;
const dayStartUtc = utc => Math.floor((utc + VN_OFFSET) / DAY) * DAY - VN_OFFSET;
const dayIndex = utc => Math.floor((utc + VN_OFFSET) / DAY);

/** Số ngày tới 31/3 kế tiếp (đúng 31/3 => 0), theo ngày VN. */
function daysToDeadline(utc) {
  const d = new Date(utc + VN_OFFSET), y = d.getUTCFullYear();
  const today = Date.UTC(y, d.getUTCMonth(), d.getUTCDate());
  const dl = Date.UTC(today <= Date.UTC(y, 2, 31) ? y : y + 1, 2, 31);
  return Math.round((dl - today) / DAY);
}

// Trung bình ngày của rush(h): ước điện năng/ngày của lô để xét ngưỡng bắt buộc (không phụ thuộc giờ xem)
const MEAN_RUSH = Array.from({ length: 144 }, (_, i) => rush(i / 6)).reduce((a, b) => a + b, 0) / 144;

// ---------------- dựng lô ----------------
const shuffle = (arr, r) => { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };
const ringsAreaHa = rings => rings.reduce((s, ring, i) => s + (i ? -1 : 1) * lonLatRingAreaM2(ring), 0) / 1e4;
const isLeasable = key => /^(CN|DV)/.test(key);

/** Gom đối tượng theo mã lô: diện tích, loại đất, tâm (lon/lat). Đối tượng không có mã (đường...) bị bỏ. */
function collectLots(features, keyField, field) {
  const m = new Map();
  for (const f of features) {
    const key = String(f.properties?.[keyField] ?? '').trim();
    if (!key || key === 'null') continue;
    const e = m.get(key) || { key, cat: f.cat || categorize(f.properties, field), areaHa: 0, cx: 0, cy: 0 };
    const a = ringsAreaHa(f.rings), c = ringCentroid(f.rings[0]);
    e.cx += c[0] * a; e.cy += c[1] * a; e.areaHa += a;
    m.set(key, e);
  }
  return [...m.values()].sort((a, b) => a.key.localeCompare(b.key)).map(e => ({ ...e, cx: e.cx / e.areaHa, cy: e.cy / e.areaHa }));
}

/** Chọn tập lô CN đã thuê sao cho ≈65–72% diện tích CN (xáo trộn theo seed, lấy lần đầu lọt khoảng). */
function pickOccupied(cn, seed) {
  const r = rng(hashSeed(seed + ':lease')), total = cn.reduce((s, l) => s + l.areaHa, 0);
  let best = new Set(), bestD = Infinity;
  for (let k = 0; k < 60; k++) {
    const set = new Set();
    let sum = 0;
    for (const l of shuffle(cn.slice(), r)) if ((sum + l.areaHa) / total <= 0.72) { set.add(l.key); sum += l.areaHa; }
    const d = Math.max(0, 0.65 - sum / total);
    if (d < bestD) { best = set; bestD = d; }
    if (!d) break;
  }
  return best; // ponytail: quy hoạch ít lô có thể không đạt 65%; khi đó lấy tập gần nhất
}

function defaultStatus(occupied, r) {
  const x = r();
  if (occupied) return x < 0.15 ? 'signed' : x < 0.4 ? 'building' : 'operating';
  return x < 0.55 ? 'vacant' : x < 0.75 ? 'reserved' : 'negotiating';
}

/** Lô mặc định theo seed. Trường bắt đầu bằng `_` là nội bộ (công suất, lao động...), bị bỏ khi xuất. */
function baseLot(l, occupiedCN, seed) {
  const r = rng(hashSeed(`${seed}:${l.key}:base`));
  const leasable = isLeasable(l.key), dv = l.key.startsWith('DV');
  const occupied = dv ? r() < 0.6 : occupiedCN.has(l.key);
  const status = leasable ? defaultStatus(occupied, r) : null;
  const [company, pname, country] = COMPANIES[Math.floor(r() * COMPANIES.length)];
  const profile = dv ? 'kho-van' : pname, p = PROFILES[profile];
  return {
    key: l.key, cat: l.cat, areaHa: l.areaHa, leasable, status,
    company, industry: dv ? DV_INDUSTRY : p.label, country,
    capitalMUSD: Math.round(l.areaHa * (1.2 + 1.8 * r()) * 10) / 10,
    rentUSD: Math.round(95 + 70 * r()),                   // USD/m2 cho cả thời hạn thuê
    leaseEnd: `${2055 + Math.floor(r() * 18)}-12-31`,
    buildPct: 0, profile,
    _capMW: l.areaHa * p.mw * (0.85 + 0.3 * r()),         // công suất điện đỉnh
    _maxWorkers: Math.round(l.areaHa * p.workers * (0.8 + 0.4 * r())),
    _buildWorkers: 30 + Math.floor(r() * 91),             // lao động xây dựng 30–120
    _buildPct: 10 + Math.floor(r() * 81),
    cx: l.cx, cy: l.cy,
  };
}

const OVERRIDE_FIELDS = ['status', 'company', 'industry', 'country', 'capitalMUSD', 'rentUSD', 'leaseEnd', 'buildPct'];

/** Áp chỉnh tay (thắng mặc định). Lô chưa thuê: xoá thông tin thuê trừ trường được chỉnh tay. */
function applyOverride(b, ov = {}) {
  const lot = { ...b };
  for (const k of OVERRIDE_FIELDS) if (ov[k] !== undefined && (k !== 'status' || STATUSES.includes(ov.status))) lot[k] = ov[k];
  if (!b.leasable) { Object.assign(lot, { status: null, company: null, industry: null, country: null }); return lot; }
  if (ov.buildPct === undefined) lot.buildPct = lot.status === 'operating' ? 100 : lot.status === 'building' ? lot._buildPct : 0;
  const clear = ks => { for (const k of ks) if (ov[k] === undefined) lot[k] = null; };
  if (!OCCUPIED.includes(lot.status)) clear(['company']);
  if (lot.status === 'vacant' || lot.status === 'reserved') clear(['country', 'industry', 'capitalMUSD', 'rentUSD', 'leaseEnd']);
  return lot;
}

// ---------------- hạ tầng ----------------
/** Mã camera từ `sites.cameras`. Sông Khoai chưa có dữ liệu camera: trả rỗng, không tạo camera giả. */
function cameraIds(sites) {
  const list = sites?.cameras;
  if (Array.isArray(list)) return list.map((c, i) => String(c.id ?? c.name ?? `C-${String(i + 1).padStart(2, '0')}`));
  return [];
}

function nearestTba(lot, tbas) {
  let best = -1, bd = Infinity;
  tbas.forEach((t, i) => { const d = (t.c[0] - lot.cx) ** 2 + (t.c[1] - lot.cy) ** 2; if (d < bd) { bd = d; best = i; } });
  return best; // ponytail: khoảng cách thẳng trên toạ độ độ, chưa theo lưới cáp thật
}

// ---------------- Sim ----------------
export function makeSim({ features, keyField = 'kyhieu', overrides = {}, infra, sites, seed = 'twin', lat = 20.81, lon = 105.865, field }) {
  const fld = field ?? detectField(features) ?? keyField;
  const raw = collectLots(features, keyField, fld);
  // Sông Khoai: có danh sách lô đã có nhà theo ảnh hiện trạng (sites.occupied) ⇒ trạng thái theo ảnh, không xáo theo seed
  const real = Array.isArray(sites?.occupied) ? new Set(sites.occupied) : null;
  const occupiedCN = real ?? pickOccupied(raw.filter(l => l.key.startsWith('CN')), seed);
  const bases = raw.map(l => baseLot(l, occupiedCN, seed));
  if (real) {
    for (const b of bases) if (b.leasable) b.status = real.has(b.key) ? 'operating' : 'vacant';
  } else {
    // kịch bản demo (xác định): lô chưa thuê theo mã lô ⇒ trống, đàm phán, đàm phán, giữ chỗ; thiếu lô thì lô DV đang xây đầu tiên ⇒ giữ chỗ
    const free = bases.filter(b => b.leasable && !OCCUPIED.includes(b.status)), want = ['vacant', 'negotiating', 'negotiating', 'reserved'];
    free.slice(0, 4).forEach((b, i) => { b.status = want[i]; });
    if (free.length < 4) { const dv = bases.find(b => b.leasable && b.key.startsWith('DV') && b.status === 'building'); if (dv) dv.status = 'reserved'; }
  }
  const ov = Object.create(null);
  for (const [k, v] of Object.entries(overrides || {})) if (k !== '__proto__') ov[k] = { ...v };
  const tbas = (infra?.points || []).filter(p => p.t === 'tba').map((p, i) => ({ id: 'TBA-' + String(i + 1).padStart(2, '0'), name: p.p, c: p.c }));
  const tbaOf = bases.map(b => (tbas.length ? nearestTba(b, tbas) : -1));
  // Công suất trạm = 1.25 × tổng công suất đỉnh các lô nối vào (ponytail: bỏ qua KVA ghi trong tên trạm)
  const tbaCap = tbas.map((_, i) => Math.max(1, 1.25 * bases.reduce((s, b, j) => s + (b.leasable && tbaOf[j] === i ? b._capMW : 0), 0)));
  const tbaFloor = tbas.map(tb => 0.15 + 0.05 * rng(hashSeed(`${seed}:floor:${tb.id}`))());
  const cams = cameraIds(sites);

  let cache_ = null; // [{ l (công khai), b (nội bộ) }], xoá khi có override
  const cur = () => cache_ || (cache_ = bases.map(b => {
    const l = applyOverride(b, ov[b.key]);
    for (const k of Object.keys(l)) if (k[0] === '_' || k === 'cx' || k === 'cy') delete l[k];
    return { l, b };
  }));
  const maxWorkers = c => c.reduce((a, x) => a + (x.l.status === 'operating' ? x.b._maxWorkers : 0), 0);

  /** Điện, lao động, nước, phát thải trực tiếp của một lô tại thời điểm t (giờ VN h). */
  function lotAt({ l, b }, t, h) {
    if (l.status === 'building') return { powerMW: 0.05 * b._capMW, workers: b._buildWorkers, waterM3h: 0, s1: 0 };
    if (l.status !== 'operating') return { powerMW: 0, workers: 0, waterM3h: 0, s1: 0 };
    const p = PROFILES[l.profile], dayShape = ss(5.5, 7.5, h) * (1 - ss(16.5, 18.5, h));
    const load = (p.flat + (1 - p.flat) * rush(h)) * (0.92 + 0.16 * noise(seed, l.key + ':p', t, 10));
    const powerMW = b._capMW * load;
    return { powerMW, workers: Math.round(b._maxWorkers * (0.25 + 0.75 * dayShape)), waterM3h: l.areaHa * p.water / 24 * (0.4 + 0.9 * load), s1: powerMW * p.s1 };
  }

  const dayCloud = t => 0.55 + 0.45 * rng(hashSeed(`${seed}:cloud:${dayIndex(t)}`))(); // hệ số mây theo ngày, 0.55..1

  /** Tải/phát tức thời toàn KCN (nền cho tích phân luỹ kế). */
  function instant(c, t) {
    const h = localHour(t), alt = sunPosition(t, lat, lon).altitude;
    let lotMW = 0, s1 = 0, workers = 0, water = 0;
    const perTba = tbas.map(() => 0);
    const per = c.map((x, i) => {
      const m = lotAt(x, t, h);
      lotMW += m.powerMW; s1 += m.s1; workers += m.workers; water += m.waterM3h;
      if (tbaOf[i] >= 0) perTba[tbaOf[i]] += m.powerMW;
      return m;
    });
    const commonMW = 0.2 + (alt < 0.05 ? 0.15 : 0.03); // chiếu sáng, bơm, xử lý nước thải, văn phòng
    const cloud = dayCloud(t) * (0.9 + 0.1 * noise(seed, 'cloud', t, 20));
    const installed = c.reduce((s, x) => s + (x.l.status === 'operating' ? 0.45 * x.b._capMW : 0), 0);
    const solarMW = installed * Math.max(0, Math.sin(alt)) * cloud;
    return { h, per, totalMW: lotMW + commonMW, commonMW, solarMW, s1, workers, water, perTba, lotMW };
  }

  /** Luỹ kế từ 00:00 VN tới t (bước 10 phút, hình thang): MWh, MWh mặt trời, tCO2 phạm vi 1. */
  function cumulative(c, t) {
    let x = dayStartUtc(t), a = instant(c, x), mwh = 0, solar = 0, s1 = 0;
    while (x < t) {
      const nx = Math.min(x + STEP, t), b = instant(c, nx), dh = (nx - x) / HOUR;
      mwh += (a.totalMW + b.totalMW) / 2 * dh; solar += (a.solarMW + b.solarMW) / 2 * dh; s1 += (a.s1 + b.s1) / 2 * dh;
      a = b; x = nx;
    }
    return { mwh, solar, s1 };
  }

  /** Nước thải: COD quanh 110–145, mỗi ngày 1–2 khoảng ~40 phút vượt 150 (vị trí theo seed + ngày). */
  function wwtp(t, flowM3h) {
    const mins = (t - dayStartUtc(t)) / MIN, r = rng(hashSeed(`${seed}:cod:${dayIndex(t)}`));
    let cod = 110 + 35 * noise(seed, 'cod', t, 30);
    const starts = [60 + Math.floor(r() * 600), ...(r() < 0.5 ? [780 + Math.floor(r() * 480)] : [])];
    for (const s of starts) {
      const peak = 165 + 15 * r(), x = mins - s;
      const env = x < 0 ? 0 : x < 10 ? x / 10 : x < 40 ? 1 : x < 50 ? (50 - x) / 10 : 0; // lên 10', giữ 30', xuống 10'
      cod += (peak - cod) * env;
    }
    return {
      flowM3h, COD: cod,
      pH: 7.1 + 1.8 * (noise(seed, 'ph', t, 40) - 0.5),
      BOD5: cod * 0.3 * (0.9 + 0.2 * noise(seed, 'bod', t, 30)),
      TSS: 45 + 30 * noise(seed, 'tss', t, 30),
    };
  }

  /** Camera mất kết nối (khe 30 phút, ~1% mỗi khe ⇒ vài lần/ngày toàn khu) và cảnh báo khói (mỗi ngày 40% có 1 lần ~20 phút ở một lô đang chạy).
   *  Sông Khoai: không có đầu báo (sites.smoke rỗng) thì không sinh cảnh báo khói. */
  const detectors = (sites?.smoke || []).length > 0;
  function security(c, t) {
    const r = rng(hashSeed(`${seed}:smoke:${dayIndex(t)}`)), mins = (t - dayStartUtc(t)) / MIN;
    const op = c.filter(x => x.l.status === 'operating').map(x => x.l.key);
    const has = r() < 0.4, start = 360 + Math.floor(r() * 900), pick = Math.floor(r() * 1000); // giữ thứ tự rút số
    const smoke = detectors && has && op.length && mins >= start && mins < start + 20 ? [op[pick % op.length]] : [];
    const slot = Math.floor(t / (30 * MIN));
    return { smoke, offline: cams.filter(id => bucketVal(seed, 'cam:' + id, slot) < 0.01) };
  }

  /** Một lô vận hành có thuộc diện bắt buộc kiểm kê/năng lượng không, và CO2 ước tính/ngày của nó. */
  function lotCarbon({ l, b }) {
    if (l.status !== 'operating') return { co2tDay: 0, mandatory: false };
    const p = PROFILES[l.profile], mwhDay = b._capMW * (p.flat + (1 - p.flat) * MEAN_RUSH) * 24;
    const co2tDay = mwhDay * (GRID_EF + p.s1);
    return { co2tDay, mandatory: isMandatory(co2tDay * 365, mwhDay * 365) };
  }

  function snapshot(t) {
    const c = cur(), s = instant(c, t), cum = cumulative(c, t), h = s.h;
    const cnt = st => c.filter(x => st.includes(x.l.status)).length;
    const leasable = c.filter(x => x.l.leasable).map(x => x.l);
    const area = leasable.reduce((a, l) => a + l.areaHa, 0);
    const taken = leasable.filter(l => OCCUPIED.includes(l.status));
    const lotsOut = Object.create(null), mandatory = []; // mã lô từ file: '__proto__' là mã thường
    c.forEach(({ l }, i) => {
      const k = lotCarbon(c[i]);
      if (k.mandatory) mandatory.push(l.key);
      lotsOut[l.key] = { powerMW: s.per[i].powerMW, workers: s.per[i].workers, co2tDay: k.co2tDay, status: l.status };
    });
    const scope2 = cum.mwh * GRID_EF, scope3 = 0.35 * (cum.s1 + scope2); // ponytail: phạm vi 3 ước = 35% phạm vi 1+2
    const full = Math.max(1, maxWorkers(c)), active = clamp(s.workers / full, 0, 1);
    const veh = Math.round(rush(h) * (60 + 1.1 * full / 4) * (0.92 + 0.16 * noise(seed, 'veh', t, 10)));
    const supply = s.water * 1.15 + s.workers * 0.004;
    const pm25 = 14 + 10 * rush(h) + 14 * noise(seed, 'pm', t, 60) + 0.02 * s.lotMW;
    const sec = security(c, t);
    return {
      t, hour: h,
      lease: {
        occupancyPct: area ? 100 * taken.reduce((a, l) => a + l.areaHa, 0) / area : 0,
        vacant: cnt(['vacant', 'reserved']), negotiating: cnt(['negotiating']), signed: cnt(OCCUPIED),
        revenueMUSD: taken.reduce((a, l) => a + l.areaHa * 1e4 * (l.rentUSD || 0) / 1e6, 0),
      },
      power: {
        totalMW: s.totalMW, solarMW: s.solarMW,
        // tải nền 15–20% công suất (chiếu sáng, bơm, văn phòng ngoài lô): f + (1 − f) × tải lô ⇒ không vượt 100% nếu lô chưa vượt
        tba: tbas.map((tb, i) => ({ id: tb.id, name: tb.name, loadPct: 100 * (tbaFloor[i] + (1 - tbaFloor[i]) * (s.perTba[i] + s.commonMW / tbas.length) / tbaCap[i]) })),
      },
      water: { supplyM3h: supply, pressureBar: 3.6 - 0.6 * active + 0.2 * (noise(seed, 'bar', t, 20) - 0.5), wwtp: wwtp(t, supply * 0.8) },
      env: { aqi: Math.round(pm25 * 2.8), pm25, noiseDb: 48 + 14 * active + 3 * noise(seed, 'db', t, 20) },
      ghg: { todayT: cum.s1 + scope2 + scope3, scope1: cum.s1, scope2, scope3, solarAvoidedT: cum.solar * GRID_EF, mandatory, daysToDeadline: daysToDeadline(t) },
      traffic: {
        vehPerH: veh, containersPerH: Math.round(veh * 0.1),
        gateWaitMin: 1.5 + 11 * rush(h) ** 3 * (0.8 + 0.4 * noise(seed, 'gate', t, 10)),
        parkingFreePct: clamp(100 - 80 * active, 5, 100),
      },
      security: { camerasOnline: cams.length - sec.offline.length, camerasTotal: cams.length, offline: sec.offline, smoke: sec.smoke },
      people: { onShift: s.workers },
      lots: lotsOut,
      hasGates: (sites?.gates || []).length > 0, // Sông Khoai: chưa có dữ liệu cổng ⇒ không cảnh báo chờ cổng
    };
  }

  return {
    get lots() { return cur().map(x => ({ ...x.l })); },
    snapshot,
    setOverride(key, patch) { ov[key] = { ...ov[key], ...patch }; cache_ = null; },
  };
}
