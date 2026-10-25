// Danh mục mẫu nhà/cây cho chỉnh tay từng lô. Mặc định suy từ cách planLandUse đang dựng (industrial/public/utility).
// floorH: cao tầng trệt (m); tầng trên mỗi tầng 3.2 m. setback: lùi ranh lô (m). cover: mật độ xây dựng.
export const HOUSE_TEMPLATES = {
  'xuong-mai-ton': { name: 'Xưởng mái tôn', levels: [1, 1], floorH: 11, wall: '#a9afb6', roof: '#3f86d6', roofShape: 'gabled', setback: 9, cover: 0.55, kind: 'factory' },
  kho: { name: 'Kho', levels: [1, 1], floorH: 9, wall: '#c9c3b5', roof: '#8e9aa6', roofShape: 'gabled', setback: 9, cover: 0.6, kind: 'warehouse' },
  'dieu-hanh': { name: 'Nhà điều hành', levels: [2, 5], floorH: 4.2, wall: '#eef0ee', roof: '#d9dad6', roofShape: null, setback: 8, cover: 0.35, kind: 'office' },
  'dich-vu': { name: 'Dịch vụ', levels: [3, 6], floorH: 4.2, wall: '#eef0f2', roof: '#cfd2d4', roofShape: null, setback: 8, cover: 0.4, kind: 'service' },
  'tram-ky-thuat': { name: 'Trạm kỹ thuật', levels: [1, 1], floorH: 4.5, wall: '#d9dcdf', roof: '#9aa3ab', roofShape: null, setback: 8, cover: 0.3, kind: 'utility' },
};

// shape: 0 tán tròn, 1 hai tầng, 2 cao thon (theo buildTrees)
export const TREE_TEMPLATES = {
  tron: { name: 'Tán tròn', shape: 0, color: '#5fae48', scale: 1 },
  doi: { name: 'Tán đôi', shape: 1, color: '#4f9a3f', scale: 1 },
  cao: { name: 'Cao thon', shape: 2, color: '#3f8a3a', scale: 1.1 },
  phuong: { name: 'Phượng vĩ', shape: 0, color: '#d9442e', scale: 1.15 },
  'bang-lang': { name: 'Bằng lăng', shape: 0, color: '#9b6cc9', scale: 1 },
  'sao-den': { name: 'Sao đen', shape: 2, color: '#3a7d3a', scale: 1.4 },
  keo: { name: 'Keo', shape: 1, color: '#6cba52', scale: 1.1 },
  cau: { name: 'Cau', shape: 2, color: '#7fc257', scale: 0.8 },
};
for (const T of [HOUSE_TEMPLATES, TREE_TEMPLATES]) for (const [id, t] of Object.entries(T)) t.id = id;

// mẫu nhà mà planLandUse đang dựng sẵn cho từng loại đất
const BUILT_IN = { industrial: 'xuong-mai-ton', public: 'dich-vu', utility: 'tram-ky-thuat' };

export const defaultCatalog = () => ({
  byCat: Object.fromEntries(Object.entries(BUILT_IN).map(([cat, house]) => [cat, { house }])),
  images: {},
});

/** Mẫu áp cho một lô. house = null nghĩa là giữ cách dựng sẵn (trùng mặc định hoặc không có chỉnh). */
export function resolveLot(cat, override, catalog) {
  const byCat = catalog?.byCat?.[cat];
  const hid = override?.house ?? byCat?.house, tid = override?.tree ?? byCat?.tree;
  const lv = override?.levels;
  const get = (T, id) => (Object.hasOwn(T, id ?? '') ? T[id] : null); // tránh khoá kiểu 'constructor'
  return {
    house: hid !== BUILT_IN[cat] ? get(HOUSE_TEMPLATES, hid) : null,
    tree: get(TREE_TEMPLATES, tid),
    levels: Number.isInteger(lv) && lv >= 1 && lv <= 60 ? lv : null,
  };
}
