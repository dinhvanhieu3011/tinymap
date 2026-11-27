"""Chiếu mặt nhìn thẳng xuống (mặt 'd') của ảnh 360 tour VR KCN Sông Khoai về toạ độ thật.

Căn từng ảnh (đã làm, lưu ở FITS): hướng lấy từ bản đồ tour (mapLocations), độ cao camera và độ lệch
tìm bằng so khớp với ảnh bản đồ tour đã căn vào ranh giới (scripts/build_songkhoai_hientrang.py).
Mặt 'd' 2048×2048 px phủ 2H × 2H m (H = độ cao camera), nhìn thẳng xuống: giữa ảnh gần như trực giao,
mép ảnh nghiêng (nhà cao bị đổ ra ngoài). Vẽ mái theo chân tường/mép mái gần tâm ảnh hơn.

Dùng:
  python -X utf8 scripts/vr_nadir.py lot <mã lô> [out.jpg]     cắt ảnh lô từ ảnh 360 phủ tốt nhất, kẻ lưới 10 m, ranh lô
  python -X utf8 scripts/vr_nadir.py px2ll <n> <px> <py>        điểm ảnh (mặt d, 2048 px) của Ảnh n -> lon lat
  python -X utf8 scripts/vr_nadir.py cover <mã lô>              các ảnh 360 phủ lô (tỉ lệ phủ, khoảng cách tới tâm ảnh)
Trong code: import vr_nadir as V; V.lot_view(...), V.px_to_ll(n, x, y), V.ll_to_px(n, lon, lat), V.local_to_ll(...)
"""
import cmath
import json
import math
import pathlib
import pickle
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from shapely.geometry import Point, shape

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import build_songkhoai_hientrang as B  # noqa: E402

FIT_PKL = pathlib.Path(r"D:\tmp\lo\fit.pkl")      # căn ảnh bản đồ tour vào ranh giới
FITS = pathlib.Path(r"D:\tmp\lo\fits.json")       # căn từng mặt d: n -> [điểm khớp, H, rot, tâm x, tâm y] (px ảnh bản đồ)
CUBE = ROOT / "test/out/vr/cube"                  # p<n>_d_L1.jpg 2048 px
SITES = json.loads((ROOT / "src/assets/songkhoai-sites.json").read_text(encoding="utf-8"))
LOTS = {f["properties"]["kyhieu"]: shape(f["geometry"]) for f in SITES["lots"]["features"]}

_t = pickle.load(open(FIT_PKL, "rb"))
FIT = B.Fit(_t[:5], _t[5], _t[6])
MPX = 6378137 * math.cos(math.radians(20.98)) / FIT.s  # m / px ảnh bản đồ
REG = {k: v for k, v in json.loads(FITS.read_text()).items()}
N = 2048
KX = 111320 * math.cos(math.radians(20.98)); KY = 110540  # m / độ (đủ chính xác trong khu 7 km)


def _A(n):
    score, H, rot, ncx, ncy = REG[str(n)]
    k = 2 * H / MPX                      # cạnh mặt d tính bằng px ảnh bản đồ
    return (N / k) * cmath.exp(1j * math.radians(rot)), ncx, ncy, H


def ll_to_px(n, lon, lat):
    """lon/lat -> toạ độ điểm ảnh trên mặt d 2048 px của Ảnh n."""
    A, ncx, ncy, _ = _A(n)
    q = FIT.to_px(np.array([B.merc(lon, lat)]))[0]
    z = complex(q[0] - ncx, q[1] - ncy) * A
    return z.real + N / 2, z.imag + N / 2


def px_to_ll(n, x, y):
    """Điểm ảnh mặt d (2048 px) của Ảnh n -> (lon, lat)."""
    A, ncx, ncy, _ = _A(n)
    z = complex(x - N / 2, y - N / 2) / A
    return FIT.to_lonlat(z.real + ncx, z.imag + ncy)


def gsd(n):
    """m / px trên mặt d của Ảnh n (tại tâm ảnh)."""
    return 2 * _A(n)[3] / N


def cover(key):
    """Các ảnh phủ lô: [(n, tỉ lệ đỉnh lô nằm trong vùng giữa 80% ảnh, khoảng cách px tâm lô -> tâm ảnh)], tốt nhất trước."""
    g = LOTS[key]
    pts = list(g.exterior.coords) if g.geom_type == "Polygon" else [c for p in g.geoms for c in p.exterior.coords]
    c = g.representative_point().coords[0]
    out = []
    for n in REG:
        xy = [ll_to_px(n, *p) for p in pts]
        inside = sum(1 for x, y in xy if 0.1 * N < x < 0.9 * N and 0.1 * N < y < 0.9 * N) / len(xy)
        cx, cy = ll_to_px(n, *c)
        if inside > 0 or (0 < cx < N and 0 < cy < N):
            out.append((n, round(inside, 2), round(math.hypot(cx - N / 2, cy - N / 2))))
    return sorted(out, key=lambda t: (-t[1], t[2]))


def lot_view(key, n=None, out=None, pad_m=15, scale=2):
    """Cắt vùng lô trên mặt d (ảnh n, mặc định ảnh phủ tốt nhất), kẻ ranh lô (xanh), lưới 10 m có nhãn toạ độ mét
    theo hệ cục bộ của lô (gốc = góc Tây Nam hộp bao lô, x Đông, y Bắc). Trả (đường dẫn, n, gốc lon/lat, m/px)."""
    cv = cover(key)
    if n is None:
        if not cv:
            raise SystemExit(f"{key}: không ảnh 360 nào phủ")
        n = cv[0][0]
    g = LOTS[key]
    lon0, lat0, lon1, lat1 = g.bounds
    lon0 -= pad_m / KX; lat0 -= pad_m / KY; lon1 += pad_m / KX; lat1 += pad_m / KY
    corners = [ll_to_px(n, lo, la) for lo, la in ((lon0, lat0), (lon1, lat0), (lon1, lat1), (lon0, lat1))]
    xs = [p[0] for p in corners]; ys = [p[1] for p in corners]
    bx0, by0, bx1, by1 = int(max(0, min(xs))), int(max(0, min(ys))), int(min(N, max(xs))), int(min(N, max(ys)))
    img = Image.open(CUBE / f"p{n}_d_L1.jpg").convert("RGB").crop((bx0, by0, bx1, by1))
    img = img.resize((img.width * scale, img.height * scale), Image.BICUBIC)
    d = ImageDraw.Draw(img)
    font = ImageFont.truetype("arial.ttf", 14 * scale // 2 + 6)
    P = lambda lo, la: tuple((v - o) * scale for v, o in zip(ll_to_px(n, lo, la), (bx0, by0)))
    # lưới 10 m theo hệ cục bộ của lô (gốc = lon0, lat0 trước khi đệm)
    gx0, gy0 = g.bounds[0], g.bounds[1]
    wm = (lon1 - lon0) * KX; hm = (lat1 - lat0) * KY
    for m in range(-int(pad_m) // 10 * 10, int(wm) + 10, 10):
        lo = gx0 + m / KX
        d.line([P(lo, lat0), P(lo, lat1)], fill=(255, 255, 255) if m % 50 else (255, 200, 0), width=1)
        if m % 50 == 0:
            d.text(P(lo, lat0), f"x{m}", fill=(255, 200, 0), font=font, stroke_width=2, stroke_fill=(0, 0, 0))
    for m in range(-int(pad_m) // 10 * 10, int(hm) + 10, 10):
        la = gy0 + m / KY
        d.line([P(lon0, la), P(lon1, la)], fill=(255, 255, 255) if m % 50 else (255, 200, 0), width=1)
        if m % 50 == 0:
            d.text(P(lon0, la), f"y{m}", fill=(255, 200, 0), font=font, stroke_width=2, stroke_fill=(0, 0, 0))
    for poly in (g.geoms if g.geom_type == "MultiPolygon" else [g]):
        d.line([P(*c) for c in poly.exterior.coords], fill=(0, 255, 255), width=3)
    out = out or str(pathlib.Path(r"D:\tmp\lo\v") / f"{key}_p{n}.jpg")
    pathlib.Path(out).parent.mkdir(parents=True, exist_ok=True)
    img.save(out, quality=88)
    return out, n, (gx0, gy0), gsd(n) / scale


def local_to_ll(origin, x, y):
    """Toạ độ mét cục bộ của lot_view (gốc = góc Tây Nam hộp bao lô) -> lon, lat."""
    return origin[0] + x / KX, origin[1] + y / KY


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "lot":
        r = lot_view(sys.argv[2], out=sys.argv[3] if len(sys.argv) > 3 else None)
        print(json.dumps({"file": r[0], "panorama": r[1], "origin_lonlat": r[2], "m_per_px": round(r[3], 3)}))
    elif cmd == "px2ll":
        print(px_to_ll(sys.argv[2], float(sys.argv[3]), float(sys.argv[4])))
    elif cmd == "cover":
        print(cover(sys.argv[2]))
    else:
        sys.exit(__doc__)
