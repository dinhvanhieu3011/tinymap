"""Căn mặt nhìn thẳng xuống (mặt 'd') của ảnh 360 vào ảnh vệ tinh Esri bằng điểm đặc trưng SIFT + RANSAC.

Ảnh Esri chỉ là mốc toạ độ (không nhúng vào sản phẩm). Kết quả: phép đồng dạng (xoay, tỉ lệ, dời) từ điểm ảnh
mặt d sang điểm ảnh Esri zoom 18 -> đổi ra lon/lat. Lưu D:\\tmp\\lo\\vr_sift.json:
  n -> { inliers, scale_m_per_px, rot_deg, M (2×3, d-px -> esri-px), X0, Y0 (ô gốc mosaic), check (ảnh kiểm) }
Dùng: python -X utf8 scripts/vr_register_sift.py [n ...]
"""
import json
import math
import os
import sys

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(__file__))
from vr_register import mosaic, tile_ll, VR, CUBE  # noqa: E402

OUT = r"D:\tmp\lo\vr_sift.json"
CHECK = r"D:\tmp\lo\v"


def register(n, half_m=420):
    pano = next(p for p in VR["panoramas"] if p["label"].split()[-1] == n)
    lon, lat = pano["c"]
    sat, X0, Y0, mpp = mosaic(lon, lat, half_m)
    nad = np.asarray(Image.open(os.path.join(CUBE, f"p{n}_d_L1.jpg")).convert("L"))
    # đưa mặt d về gần tỉ lệ Esri (giả định H ~ 130 m) để SIFT bắt cặp tốt hơn; tỉ lệ thật do RANSAC tính
    pre = (2 * 130 / mpp) / nad.shape[0]
    small = cv2.resize(nad, None, fx=pre, fy=pre, interpolation=cv2.INTER_AREA)
    sift = cv2.SIFT_create(nfeatures=6000)
    clahe = cv2.createCLAHE(2.0, (8, 8))
    k1, d1 = sift.detectAndCompute(clahe.apply(small), None)
    k2, d2 = sift.detectAndCompute(clahe.apply(sat), None)
    if d1 is None or d2 is None:
        return None
    m = cv2.BFMatcher(cv2.NORM_L2).knnMatch(d1, d2, k=2)
    good = [a for a, b in (p for p in m if len(p) == 2) if a.distance < 0.8 * b.distance]
    if len(good) < 8:
        return {"inliers": 0}
    src = np.float32([k1[g.queryIdx].pt for g in good]) / pre      # toạ độ mặt d gốc
    dst = np.float32([k2[g.trainIdx].pt for g in good])
    M, mask = cv2.estimateAffinePartial2D(src, dst, method=cv2.RANSAC, ransacReprojThreshold=6, maxIters=20000)
    if M is None:
        return {"inliers": 0}
    inl = int(mask.sum())
    sc = math.hypot(M[0, 0], M[1, 0])                 # px Esri / px mặt d
    rot = math.degrees(math.atan2(M[1, 0], M[0, 0]))
    cx, cy = M @ np.array([1024, 1024, 1])
    clon, clat = tile_ll(X0 + cx / 256, Y0 + cy / 256)
    # ảnh kiểm: mặt d biến đổi sang khung Esri, trộn 50%
    warp = cv2.warpAffine(nad, M, (sat.shape[1], sat.shape[0]))
    mix = np.dstack([sat, (sat * 0.5 + warp * 0.5).astype(np.uint8), warp])
    os.makedirs(CHECK, exist_ok=True)
    chk = os.path.join(CHECK, f"sift_{n}.jpg")
    Image.fromarray(mix).resize((900, int(900 * mix.shape[0] / mix.shape[1]))).save(chk, quality=85)
    return {"inliers": inl, "matches": len(good), "scale_m_per_px": round(sc * mpp, 4), "H_m": round(sc * mpp * 1024, 1),
            "rot_deg": round(rot, 2), "M": M.tolist(), "X0": X0, "Y0": Y0, "mpp_esri": mpp,
            "centre": [clon, clat], "offset_m": round(math.hypot((clon - lon) * 111320 * math.cos(math.radians(lat)), (clat - lat) * 110540), 1),
            "check": chk}


if __name__ == "__main__":
    ns = sys.argv[1:] or [p["label"].split()[-1] for p in VR["panoramas"]]
    res = json.load(open(OUT)) if os.path.exists(OUT) else {}
    for n in ns:
        r = register(n)
        res[n] = r
        print(n, {k: v for k, v in (r or {}).items() if k not in ("M", "check")}, flush=True)
        json.dump(res, open(OUT, "w"), indent=1)
