"""Hiện trạng KCN Sông Khoai từ ảnh bản đồ của tour VR360 (khaosat.datvangvietnam.net/amata, 10/2025).

Ảnh bản đồ là ảnh vệ tinh có vẽ ranh giới đỏ. Script:
  1. căn ảnh vào ranh giới trong DB (src/assets/songkhoai-sites.json) bằng tối ưu biến đổi đồng dạng,
  2. phân loại điểm ảnh trong ranh giới: mái nhà / cây / đất trống (nước lấy từ lớp mặt nước DB, không lấy từ ảnh),
  3. vector hoá: khối mái >= MIN_ROOF_M2 thành nhà (hình chữ nhật xoay bao khối), cụm cây thành vùng cây,
  4. mỗi lô: màu nền = màu trung bình của ảnh trong lô (trừ mái nhà), lô "có nhà" nếu mái phủ đủ lớn,
  5. nhà dân: Open Buildings (tuỳ chọn) trong ranh giới, bỏ nhà trên nước, đường, xưởng, nền đã san,
  6. ghi src/assets/songkhoai-hientrang.json: { source, mPerPx, fitPx, buildings[], houses[], trees[], lotGround{}, occupied[] }.

Ảnh đầu vào tải tay về (không nhúng vào repo):
  curl -o <dir>/map.png https://khaosat.datvangvietnam.net/amata/media/map_F1B35F8C_EBBF_188B_41E8_5E35158585EE_en_0.png
Nhà Open Buildings (tuỳ chọn): JSON [{c: confidence, r: rings lon/lat}], xuất bằng src/sources/openbuildings.js
Chạy (từ gốc repo): python -X utf8 scripts/build_songkhoai_hientrang.py <dir>/map.png [ảnh-kiểm.png] [ob.json]
Cần: pip install numpy scipy pillow shapely
"""
import json
import math
import pathlib
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage, optimize
from shapely.geometry import MultiPoint, Polygon, shape
from shapely.ops import unary_union

ROOT = pathlib.Path(__file__).resolve().parents[1]
SITES = ROOT / "src/assets/songkhoai-sites.json"
OUT = ROOT / "src/assets/songkhoai-hientrang.json"
SOURCE = "Ảnh bản đồ tour VR360 khaosat.datvangvietnam.net/amata (tải lên 24/10/2025)"
MIN_ROOF_M2 = 1500     # dưới mức này ở 4,5 m/px không phân biệt được mái với bãi bê tông, đường
MIN_TREE_M2 = 2500     # cụm cây nhỏ hơn bỏ qua (nhiễu ruộng xanh)
MAX_ASPECT = 4.5       # nhà xưởng dài nhất ~3,5 lần bề rộng; vệt dài hơn là mép đường, bãi bê tông
OCC_MIN_M2 = 3000      # lô có ít nhất chừng này m² mái (hoặc 20% diện tích lô) thì coi là đã có nhà
OB_MIN_CONF = 0.7      # nhà Open Buildings tin cậy thấp hơn thì bỏ (không có độ tin cậy thì giữ)
ROAD_BUF_DEG = 6 / 111000  # nhà có tâm cách tim đường dưới ~6 m là nhà đã bị giải toả làm đường


def merc(lon, lat):
    return math.radians(lon), math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


def unmerc(x, y):
    return math.degrees(x), math.degrees(2 * math.atan(math.exp(y)) - math.pi / 2)


class Fit:
    """Biến đổi đồng dạng: Mercator (radian) <-> pixel ảnh."""

    def __init__(self, t, x0, y0):
        self.s, self.sy, self.tx, self.ty, self.rot = t
        self.x0, self.y0 = x0, y0

    def to_px(self, P):
        c, sn = math.cos(self.rot), math.sin(self.rot)
        x = (P[:, 0] - self.x0) * self.s
        y = (P[:, 1] - self.y0) * self.sy
        return np.stack([c * x - sn * y + self.tx, -(sn * x + c * y) + self.ty], 1)

    def to_lonlat(self, px, py):
        c, sn = math.cos(self.rot), math.sin(self.rot)
        u, v = px - self.tx, -(py - self.ty)
        x, y = c * u + sn * v, -sn * u + c * v
        return unmerc(x / self.s + self.x0, y / self.sy + self.y0)


def fit_boundary(red, boundary):
    rings = [np.array([merc(*p) for p in poly[0]]) for poly in boundary["coordinates"]]
    allp = np.vstack(rings)
    x0, y0 = allp.min(0)
    x1 = allp[:, 0].max()
    ys, xs = np.nonzero(red)
    H, W = red.shape
    dist = ndimage.distance_transform_edt(~red)
    samples = np.vstack([r[i] * (1 - k) + r[i + 1] * k for r in rings for i in range(len(r) - 1)
                         for k in np.linspace(0, 1, 12, endpoint=False)])

    def cost(t):
        q = Fit(t, x0, y0).to_px(samples)
        x, y = np.clip(q[:, 0], 0, W - 1), np.clip(q[:, 1], 0, H - 1)
        outside = ((q[:, 0] < 0) | (q[:, 0] > W - 1) | (q[:, 1] < 0) | (q[:, 1] > H - 1)).mean()
        return ndimage.map_coordinates(dist, [y, x], order=1).mean() + 50 * outside

    s0 = (xs.max() - xs.min()) / (x1 - x0)
    res = optimize.minimize(cost, [s0, s0, xs.min(), ys.max(), 0.0], method="Nelder-Mead",
                            options={"maxiter": 4000, "xatol": 1e-3, "fatol": 1e-3})
    return Fit(res.x, x0, y0), res.fun, rings


def classify(rgb, inside):
    a = rgb.astype(float)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    red = (r > 170) & (g < 90) & (b < 90)
    label_text = (r > 235) & (g > 235) & (b > 235)  # chữ "SÔNG KHOAI", ghim của tour
    hsv = np.asarray(Image.fromarray(rgb).convert("HSV")).astype(float)
    h, s, v = hsv[..., 0] * 360 / 255, hsv[..., 1] / 255, hsv[..., 2] / 255
    usable = inside & ~ndimage.binary_dilation(red | label_text, iterations=2)
    roof = usable & (v > 0.62) & (s < 0.16)
    tree = usable & (h > 60) & (h < 160) & (s > 0.22) & (v < 0.55) & ~roof
    return roof, tree, red


def blobs(mask, m2_per_px, min_m2, opening):
    m = ndimage.binary_opening(mask, iterations=opening) if opening else mask
    m = ndimage.binary_closing(m, iterations=1)
    lab, n = ndimage.label(m)
    out = []
    for i, sl in enumerate(ndimage.find_objects(lab), start=1):
        sub = lab[sl] == i
        area = sub.sum() * m2_per_px
        if area < min_m2:
            continue
        yy, xx = np.nonzero(sub)
        out.append((xx + sl[1].start + 0.5, yy + sl[0].start + 0.5, area))
    return out


def house_filter(obs, sites, factories, fit, rgb):
    """Nhà dân Open Buildings còn tồn tại theo ảnh tour: trong ranh giới, không trên nước / đường / xưởng / nền đã san."""
    bnd = shape(sites["boundary"]).buffer(0)
    water = unary_union([shape(f["geometry"]).buffer(0) for f in sites["water"]])
    roads = unary_union([shape(f["geometry"]).buffer(ROAD_BUF_DEG) for f in sites["roads"]])
    fac = unary_union(factories) if factories else None
    hsv = np.asarray(Image.fromarray(rgb).convert("HSV")).astype(float)
    H, W = rgb.shape[:2]
    out = []
    for b in obs:
        if b.get("c") is not None and b["c"] < OB_MIN_CONF:
            continue
        p = Polygon(b["r"][0]).buffer(0)
        if p.is_empty or not bnd.contains(p.centroid) or water.intersects(p.centroid.buffer(1e-6)) or roads.contains(p.centroid):
            continue
        if fac is not None and fac.intersects(p):
            continue
        q = fit.to_px(np.array([merc(*c) for c in b["r"][0]]))
        x0, y0 = np.floor(q.min(0)).astype(int) - 1
        x1, y1 = np.ceil(q.max(0)).astype(int) + 2
        win = hsv[max(0, y0):min(H, y1), max(0, x0):min(W, x1)]
        if win.size:
            hue, val = win[..., 0] * 360 / 255, win[..., 2] / 255
            if ((hue > 20) & (hue < 50) & (val > 0.55)).mean() > 0.5:  # đất san nền vàng nâu: nhà đã bị giải toả
                continue
        ring = [[round(x, 6), round(y, 6)] for x, y in b["r"][0]]
        out.append({"ring": ring})
    return out


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    img = Image.open(sys.argv[1]).convert("RGB")
    rgb = np.asarray(img)
    H, W = rgb.shape[:2]
    sites = json.loads(SITES.read_text(encoding="utf-8"))

    red_all = (rgb[..., 0] > 170) & (rgb[..., 1] < 90) & (rgb[..., 2] < 90)
    fit, err, rings = fit_boundary(red_all, sites["boundary"])
    m_per_px = 6378137 * math.cos(math.radians(20.98)) / fit.s
    if err > 1.5:
        sys.exit(f"Căn ảnh không khớp ranh giới (sai số {err:.2f} px). Ảnh khác bản đồ của tour?")

    mask = Image.new("L", (W, H), 0)
    md = ImageDraw.Draw(mask)
    for r in rings:
        md.polygon([tuple(p) for p in fit.to_px(r)], fill=255)
    inside = np.asarray(mask) > 0
    roof, tree, _ = classify(rgb, inside)
    m2 = m_per_px ** 2

    buildings = []
    for xs, ys, area in blobs(roof, m2, MIN_ROOF_M2, opening=1):
        rect = MultiPoint(list(zip(xs, ys))).minimum_rotated_rectangle
        fill = area / max(rect.area * m2, 1)
        c = list(rect.exterior.coords)
        e1, e2 = math.dist(c[0], c[1]), math.dist(c[1], c[2])
        if fill < 0.55 or max(e1, e2) / max(min(e1, e2), 1e-6) > MAX_ASPECT:  # vệt bãi, mép đường bê tông
            continue
        ring = [list(map(lambda v: round(v, 6), fit.to_lonlat(x, y))) for x, y in rect.exterior.coords]
        buildings.append({"ring": ring, "areaM2": round(rect.area * m2), "fill": round(fill, 2)})

    trees = []
    for xs, ys, area in blobs(tree, m2, MIN_TREE_M2, opening=1):
        poly = MultiPoint(list(zip(xs, ys))).convex_hull
        if poly.geom_type != "Polygon":
            continue
        poly = poly.simplify(1.5)
        ring = [list(map(lambda v: round(v, 6), fit.to_lonlat(x, y))) for x, y in poly.exterior.coords]
        trees.append({"ring": ring, "areaM2": round(area)})

    # vùng cây không đè lên nhà
    bpolys = unary_union([Polygon(b["ring"]) for b in buildings]) if buildings else None
    if bpolys is not None:
        trees = [t for t in trees if not Polygon(t["ring"]).intersects(bpolys)]

    # từng lô: màu nền theo ảnh, có nhà hay chưa
    roof_px = roof
    lot_ground, occupied = {}, []
    bshapes = [Polygon(b["ring"]) for b in buildings]
    for f in sites["lots"]["features"]:
        key = f["properties"]["kyhieu"]
        lm = Image.new("L", (W, H), 0)
        ld = ImageDraw.Draw(lm)
        for poly in f["geometry"]["coordinates"]:
            ld.polygon([tuple(p) for p in fit.to_px(np.array([merc(*q) for q in poly[0]]))], fill=255)
        sel = (np.asarray(lm) > 0) & inside & ~roof_px & ~ndimage.binary_dilation(red_all, iterations=2)
        if sel.sum() >= 4:
            col = np.clip(rgb[sel].mean(0) * 1.15, 0, 255).astype(int)  # sáng hơn chút: ảnh vệ tinh tối hơn nền 3D
            lot_ground[key] = "#%02x%02x%02x" % tuple(col)
        lot = shape(f["geometry"]).buffer(0)
        roof_in = sum(lot.intersection(bp).area for bp in bshapes if lot.intersects(bp))
        if roof_in > 0:
            frac = roof_in / lot.area
            roof_m2 = frac * (f["properties"].get("dientich") or 0)
            if frac >= 0.2 or roof_m2 >= OCC_MIN_M2:
                occupied.append(key)

    houses = []
    if len(sys.argv) > 3:
        houses = house_filter(json.loads(pathlib.Path(sys.argv[3]).read_text(encoding="utf-8")),
                              sites, bshapes, fit, rgb)

    doc = {"source": SOURCE, "mPerPx": round(m_per_px, 2), "fitPx": round(float(err), 3),
           "minRoofM2": MIN_ROOF_M2, "buildings": buildings, "houses": houses, "trees": trees,
           "lotGround": lot_ground, "occupied": sorted(occupied)}
    OUT.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"căn ảnh: sai số {err:.3f} px, {m_per_px:.2f} m/px")
    print(f"nhà: {len(buildings)} (tổng {sum(b['areaM2'] for b in buildings) / 1e4:.1f} ha)")
    print(f"vùng cây: {len(trees)} (tổng {sum(t['areaM2'] for t in trees) / 1e4:.1f} ha)")
    print(f"lô có màu nền: {len(lot_ground)}; lô đã có nhà: {len(occupied)} {occupied}")
    print(f"nhà dân (Open Buildings): {len(houses)}")
    print(f"ghi {OUT} ({OUT.stat().st_size // 1024} KB)")

    if len(sys.argv) > 2:  # ảnh kiểm: nhà (vàng), cây (xanh) vẽ lại lên ảnh gốc
        ck = img.copy()
        d = ImageDraw.Draw(ck)
        back = lambda ring: [tuple(p) for p in fit.to_px(np.array([merc(*q) for q in ring]))]
        for t in trees:
            d.polygon(back(t["ring"]), outline=(80, 255, 80))
        for b in buildings:
            d.polygon(back(b["ring"]), outline=(255, 230, 0))
        ck.save(sys.argv[2])


if __name__ == "__main__":
    main()
