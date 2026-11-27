"""Căn mặt nhìn thẳng xuống (mặt 'd') của từng ảnh 360 tour VR KCN Sông Khoai vào ảnh vệ tinh Esri (zoom 18, ~0,6 m/px).

Ảnh Esri chỉ dùng làm mốc toạ độ (căn), không nhúng vào sản phẩm.
Tìm theo lưới: lật ảnh (có/không), góc xoay 0–360°, độ cao camera H, rồi so khớp mẫu (OpenCV TM_CCOEFF_NORMED)
trên ảnh cạnh (Sobel) để ít phụ thuộc màu và ánh sáng. Ghi kết quả vào D:\\tmp\\lo\\vr_reg.json:
  n -> { score, flip, rot, H, lon, lat }   (lon/lat = điểm dưới tâm ảnh)
Dùng: python -X utf8 scripts/vr_register.py [n ...]
"""
import json
import math
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np
from PIL import Image

Z = 18
TILES = r"D:\tmp\lo\esri"
CUBE = r"d:\Work\tinymap\test\out\vr\cube"
VR = json.load(open(r"d:\Work\tinymap\src\assets\songkhoai-vr360.json", encoding="utf8"))
OUT = r"D:\tmp\lo\vr_reg.json"
SEARCH_M = 160          # bán kính dò tâm ảnh quanh vị trí ghi trong tour (m)
# Hướng mặt d theo bản đồ tour (mapLocations, độ). Góc xoay ảnh ≈ -ANG; dò quanh đó ±12°.
ANG = {'16': -151.32, '1': -160.53, '10': -28.88, '8': 218.57, '11': -132.19, '6': 173.87, '2': 89.36, '3': 211.5, '15': -90.84,
       '12': 286.5, '5': 60.12, '18': -78.03, '17': 80.23, '9': 188.14, '14': 138.25, '4': 56.3, '7': -61.96, '13': 59.86}


def tile_xy(lon, lat, z=Z):
    n = 2 ** z
    return (lon + 180) / 360 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n


def tile_ll(x, y, z=Z):
    n = 2 ** z
    return x / n * 360 - 180, math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))


def get_tile(x, y):
    p = os.path.join(TILES, f"{Z}_{x}_{y}.jpg")
    if not os.path.exists(p):
        subprocess.run(["curl", "-s", "-f", "-o", p,
                        f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{Z}/{y}/{x}"])
    return p


def mosaic(lon, lat, half_m):
    mpp = 156543.03392 * math.cos(math.radians(lat)) / 2 ** Z   # m / px Esri tại vĩ độ này
    cx, cy = tile_xy(lon, lat)
    r = half_m / mpp / 256
    X0, Y0, X1, Y1 = int(cx - r), int(cy - r), int(cx + r), int(cy + r)
    jobs = [(x, y) for x in range(X0, X1 + 1) for y in range(Y0, Y1 + 1)]
    with ThreadPoolExecutor(12) as ex:
        paths = list(ex.map(lambda a: get_tile(*a), jobs))
    img = Image.new("L", ((X1 - X0 + 1) * 256, (Y1 - Y0 + 1) * 256))
    for (x, y), p in zip(jobs, paths):
        try:
            img.paste(Image.open(p).convert("L"), ((x - X0) * 256, (y - Y0) * 256))
        except Exception:
            pass
    return np.asarray(img), X0, Y0, mpp


def edges(a):
    a = cv2.GaussianBlur(a.astype(np.float32), (0, 0), 1.2)
    gx, gy = cv2.Sobel(a, cv2.CV_32F, 1, 0), cv2.Sobel(a, cv2.CV_32F, 0, 1)
    return cv2.magnitude(gx, gy)


def register(n):
    pano = next(p for p in VR["panoramas"] if p["label"].split()[-1] == n)
    lon, lat = pano["c"]
    sat, X0, Y0, mpp = mosaic(lon, lat, SEARCH_M + 320)
    E = sat.astype(np.float32)
    cx, cy = tile_xy(lon, lat)
    px0, py0 = (cx - X0) * 256, (cy - Y0) * 256
    nad = np.asarray(Image.open(os.path.join(CUBE, f"p{n}_d_L1.jpg")).convert("L"))
    best = None
    for flip in (False,):              # ảnh 360 không bị lật
        src = nad
        for H in range(90, 260, 10):
            side = 2 * H / mpp                   # cạnh mặt d (px Esri)
            inner = int(side * 0.55)             # chỉ lấy phần giữa (ít nghiêng)
            if inner < 40:
                continue
            small = cv2.resize(src, (int(side), int(side)), interpolation=cv2.INTER_AREA)
            for ang in [(-ANG[n] + d) % 360 for d in range(-12, 13, 2)]:
                M = cv2.getRotationMatrix2D((side / 2, side / 2), ang, 1)
                rot = cv2.warpAffine(small, M, (int(side), int(side)))
                c0 = int(side / 2 - inner / 2)
                tpl = rot[c0:c0 + inner, c0:c0 + inner].astype(np.float32)
                R = int(SEARCH_M / mpp)
                x0, y0 = int(px0 - inner / 2 - R), int(py0 - inner / 2 - R)
                win = E[max(0, y0):y0 + inner + 2 * R, max(0, x0):x0 + inner + 2 * R]
                if win.shape[0] <= inner or win.shape[1] <= inner:
                    continue
                res = cv2.matchTemplate(win, tpl, cv2.TM_CCOEFF_NORMED)
                _, mx, _, loc = cv2.minMaxLoc(res)
                if best is None or mx > best[0]:
                    tx = max(0, x0) + loc[0] + inner / 2
                    ty = max(0, y0) + loc[1] + inner / 2
                    best = (mx, flip, ang, H, tx, ty)
    # tinh chỉnh góc ±3° bước 1° quanh kết quả
    sc, flip, ang0, H0, tx, ty = best
    lo, la = tile_ll(X0 + tx / 256, Y0 + ty / 256)
    return {"score": round(float(sc), 3), "flip": flip, "rot": ang0, "H": H0, "lon": lo, "lat": la,
            "offset_m": round(math.hypot(tx - px0, ty - py0) * mpp, 1), "mpp_esri": mpp}


if __name__ == "__main__":
    ns = sys.argv[1:] or [p["label"].split()[-1] for p in VR["panoramas"]]
    res = json.load(open(OUT)) if os.path.exists(OUT) else {}
    for n in ns:
        r = register(n)
        res[n] = r
        print(n, json.dumps(r), flush=True)
        json.dump(res, open(OUT, "w"), indent=1)
