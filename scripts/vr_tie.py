"""Căn mặt nhìn thẳng xuống (mặt 'd', 2048 px) của ảnh 360 tour VR KCN Sông Khoai bằng ĐIỂM MỐC chọn tay.

Điểm mốc: cùng một điểm cố định (giao lộ tim đường, góc kênh, góc bờ hồ, góc nhà có sẵn) thấy trên mặt d (px)
và biết toạ độ thật (lon/lat, lấy từ tim đường/ranh lô CSDL qua `ref` hoặc từ ảnh Esri qua `esri`).
Khớp phép đồng dạng (xoay + tỉ lệ + dời, không lật) bằng bình phương tối thiểu, in sai số từng điểm (m).
Ảnh Esri chỉ làm mốc toạ độ khi cần, không nhúng vào sản phẩm.

Lệnh:
  ref <n>                 ảnh kiểm D:\\tmp\\lo\\v\\ref_<n>.jpg: mặt d có lưới px 100 + ảnh Esri quanh điểm chụp có lưới
                          lon/lat (mỗi ~20 m) và tim đường CSDL (tím) — dùng để chọn cặp điểm.
  fit <n> x,y,lon,lat x,y,lon,lat ...   khớp (≥ 3 cặp), lưu D:\\tmp\\lo\\vr_tie.json, in sai số, vẽ ranh lô lên mặt d
                          -> D:\\tmp\\lo\\v\\tie_<n>.jpg để kiểm bằng mắt.
  px2ll <n> x y           điểm mặt d -> lon lat (sau khi fit)
  ring <n> x1,y1 x2,y2 ...   đa giác px mặt d -> danh sách [lon, lat] (6 chữ số), in JSON
"""
import json
import math
import os
import pathlib
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from shapely.geometry import shape

ROOT = pathlib.Path(__file__).resolve().parents[1]
CUBE = ROOT / "test/out/vr/cube"
VR = json.loads((ROOT / "src/assets/songkhoai-vr360.json").read_text(encoding="utf-8"))
SITES = json.loads((ROOT / "src/assets/songkhoai-sites.json").read_text(encoding="utf-8"))
TIE = pathlib.Path(r"D:\tmp\lo\vr_tie.json")
OUTDIR = pathlib.Path(r"D:\tmp\lo\v")
LAT0 = 20.98
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110540   # m / độ


def cam(n):
    return next(p["c"] for p in VR["panoramas"] if p["label"].split()[-1] == str(n))


def load():
    return json.loads(TIE.read_text()) if TIE.exists() else {}


def to_m(lon, lat, o):
    return (lon - o[0]) * KX, (lat - o[1]) * KY


def fit(n, pairs):
    """pairs: [(x, y, lon, lat)]. Đồng dạng z_m = a·z_px + b (số phức, ảnh có trục y hướng xuống -> lật y trước)."""
    o = cam(n)
    P = np.array([complex(x, -y) for x, y, _, _ in pairs])
    Q = np.array([complex(*to_m(lo, la, o)) for _, _, lo, la in pairs])
    A = np.vstack([P, np.ones_like(P)]).T
    (a, b), *_ = np.linalg.lstsq(A, Q, rcond=None)
    res = np.abs(A @ np.array([a, b]) - Q)
    T = load()
    T[str(n)] = {"a": [a.real, a.imag], "b": [b.real, b.imag], "origin": o, "pairs": pairs,
                 "rms_m": float(np.sqrt((res ** 2).mean())), "m_per_px": abs(a), "rot_deg": math.degrees(cmath_phase(a))}
    TIE.write_text(json.dumps(T, indent=1))
    return T[str(n)], res


def cmath_phase(z):
    return math.atan2(z.imag, z.real)


def px2ll(n, x, y, T=None):
    t = (T or load())[str(n)]
    a, b, o = complex(*t["a"]), complex(*t["b"]), t["origin"]
    z = a * complex(x, -y) + b
    return round(o[0] + z.real / KX, 7), round(o[1] + z.imag / KY, 7)


def ll2px(n, lon, lat, T=None):
    t = (T or load())[str(n)]
    a, b, o = complex(*t["a"]), complex(*t["b"]), t["origin"]
    z = (complex(*to_m(lon, lat, o)) - b) / a
    return z.real, -z.imag


def _font(sz):
    return ImageFont.truetype("arial.ttf", sz)


def draw_lots(n, img, scale=1.0):
    d = ImageDraw.Draw(img); f = _font(26)
    for feat in SITES["lots"]["features"]:
        g = shape(feat["geometry"]); k = feat["properties"]["kyhieu"]
        for poly in (g.geoms if g.geom_type == "MultiPolygon" else [g]):
            d.line([tuple(v * scale for v in ll2px(n, *c)) for c in poly.exterior.coords], fill=(0, 255, 255), width=3)
        x, y = ll2px(n, *g.representative_point().coords[0])
        if -50 < x < 2100 and -50 < y < 2100 and not k.startswith("CD"):
            d.text((x * scale - 40, y * scale), k, fill=(255, 255, 0), font=f, stroke_width=3, stroke_fill=(0, 0, 0))
    for rf in SITES["roads"]:
        g = shape(rf["geometry"])
        for ln in (g.geoms if g.geom_type.startswith("Multi") else [g]):
            d.line([tuple(v * scale for v in ll2px(n, *c)) for c in ln.coords], fill=(255, 0, 255), width=3)


def cmd_ref(n):
    """Ảnh hỗ trợ chọn mốc: trái = mặt d có lưới px; phải = Esri quanh điểm chụp có lưới lon/lat + tim đường."""
    sys.path.insert(0, str(ROOT / "scripts"))
    from vr_register import mosaic, tile_xy
    OUTDIR.mkdir(parents=True, exist_ok=True)
    nad = Image.open(CUBE / f"p{n}_d_L1.jpg").convert("RGB")
    d = ImageDraw.Draw(nad); f = _font(30)
    for i in range(0, 2049, 100):
        col = (255, 255, 0) if i % 500 else (255, 80, 0)
        d.line([(i, 0), (i, 2048)], fill=col, width=2); d.line([(0, i), (2048, i)], fill=col, width=2)
        if i % 200 == 0:
            d.text((i + 3, 3), str(i), fill=col, font=f, stroke_width=3, stroke_fill=(0, 0, 0))
            d.text((3, i + 3), str(i), fill=col, font=f, stroke_width=3, stroke_fill=(0, 0, 0))
    nad.save(OUTDIR / f"ref_{n}_nadir.jpg", quality=88)
    lon, lat = cam(n)
    sat, X0, Y0, mpp = mosaic(lon, lat, 330)
    im = Image.fromarray(sat).convert("RGB"); d = ImageDraw.Draw(im); f = _font(16)

    def P(lo, la):
        x, y = tile_xy(lo, la); return (x - X0) * 256, (y - Y0) * 256
    step = 0.0002  # ~21 m
    for k in range(-20, 21):
        lo = round(lon + k * step, 4); la = round(lat + k * step, 4)
        d.line([P(lo, lat - 0.004), P(lo, lat + 0.004)], fill=(255, 255, 0), width=1)
        d.line([P(lon - 0.004, la), P(lon + 0.004, la)], fill=(255, 255, 0), width=1)
        if k % 2 == 0:
            d.text(P(lo, lat + 0.0028), f"{lo:.4f}", fill=(255, 255, 0), font=f, stroke_width=2, stroke_fill=(0, 0, 0))
            d.text(P(lon - 0.0030, la), f"{la:.4f}", fill=(255, 255, 0), font=f, stroke_width=2, stroke_fill=(0, 0, 0))
    for rf in SITES["roads"]:
        g = shape(rf["geometry"])
        for ln in (g.geoms if g.geom_type.startswith("Multi") else [g]):
            d.line([P(*c) for c in ln.coords], fill=(255, 0, 255), width=2)
    x, y = P(lon, lat); d.ellipse([x - 6, y - 6, x + 6, y + 6], outline=(255, 0, 0), width=3)
    im.save(OUTDIR / f"ref_{n}_esri.jpg", quality=88)
    print(json.dumps({"nadir": str(OUTDIR / f"ref_{n}_nadir.jpg"), "esri": str(OUTDIR / f"ref_{n}_esri.jpg"),
                      "camera_lonlat": [lon, lat], "esri_m_per_px": round(mpp, 3)}))


if __name__ == "__main__":
    c = sys.argv[1] if len(sys.argv) > 1 else ""
    if c == "ref":
        cmd_ref(sys.argv[2])
    elif c == "fit":
        n = sys.argv[2]
        pairs = [tuple(map(float, s.split(","))) for s in sys.argv[3:]]
        t, res = fit(n, pairs)
        print(json.dumps({"rms_m": round(t["rms_m"], 2), "m_per_px": round(t["m_per_px"], 4), "rot_deg": round(t["rot_deg"], 1),
                          "residual_m": [round(float(r), 2) for r in res]}))
        img = Image.open(CUBE / f"p{n}_d_L1.jpg").convert("RGB"); draw_lots(n, img)
        img.resize((1200, 1200)).save(OUTDIR / f"tie_{n}.jpg", quality=85)
        print(str(OUTDIR / f"tie_{n}.jpg"))
    elif c == "px2ll":
        print(*px2ll(sys.argv[2], float(sys.argv[3]), float(sys.argv[4])))
    elif c == "ring":
        n = sys.argv[2]
        pts = [tuple(map(float, s.split(","))) for s in sys.argv[3:]]
        ring = [list(px2ll(n, x, y)) for x, y in pts]
        print(json.dumps(ring + [ring[0]]))
    else:
        sys.exit(__doc__)
