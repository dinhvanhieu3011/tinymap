"""Ghép mặt nhìn thẳng xuống (mặt 'd') của các ảnh 360 đã căn thành MỘT ảnh trực giao gần đúng, có toạ độ,
rồi khoanh ranh từng lô quy hoạch (và tuỳ chọn các công trình đã vẽ tay).

Căn từng ảnh: D:\\tmp\\lo\\vr_tie.json (scripts/vr_tie.py): z_m = a·(x − i·y) + b, gốc = toạ độ điểm chụp.
Mỗi điểm ảnh đầu ra (lưới mét, Web-Mercator gần đúng cục bộ) lấy từ ảnh có điểm đó GẦN TÂM nhất
(giữa ảnh ít nghiêng nhất), chỉ trong vùng bán kính RMAX từ tâm ảnh.

Dùng: python -X utf8 scripts/vr_mosaic.py [--res 0.25] [--traced] [--out D:/tmp/lo/vr_mosaic.jpg] [--lots]
  --res     m/điểm ảnh đầu ra (mặc định 0,25)
  --traced  vẽ thêm các công trình đã vẽ tay trong src/assets/songkhoai-lo.json (vàng)
  --lots    xuất thêm từng lô: <out>_lots/<mã lô>.jpg (ảnh ghép cắt quanh lô, có ranh và mã)
Ra cả <out>.json: { bbox lon/lat, res, ảnh dùng, sai số căn từng ảnh } để đặt ảnh lên bản đồ.
"""
import argparse
import json
import math
import pathlib

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from shapely.geometry import shape

ROOT = pathlib.Path(__file__).resolve().parents[1]
CUBE = ROOT / "test/out/vr/cube"
TIE = pathlib.Path(r"D:\tmp\lo\vr_tie.json")
SITES = json.loads((ROOT / "src/assets/songkhoai-sites.json").read_text(encoding="utf-8"))
LO = json.loads((ROOT / "src/assets/songkhoai-lo.json").read_text(encoding="utf-8"))
LAT0 = 20.98
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110540
RMAX = 0.47        # chỉ lấy điểm trong bán kính 0,47 cạnh mặt (≈ 960 px từ tâm), bỏ mép nghiêng nhất
N = 2048


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--res", type=float, default=0.25)
    ap.add_argument("--out", default=r"D:\tmp\lo\vr_mosaic.jpg")
    ap.add_argument("--traced", action="store_true")
    ap.add_argument("--lots", action="store_true")
    ap.add_argument("--web", action="store_true",
                    help="ảnh sạch (không viền/chữ), nền trong suốt, WebP -> src/assets/songkhoai-vr360-anh.webp + .json")
    a = ap.parse_args()
    T = json.loads(TIE.read_text())
    imgs, fits = {}, {}
    for n, t in T.items():
        p = CUBE / f"p{n}_d_L1.jpg"
        if not p.exists():
            continue
        imgs[n] = np.asarray(Image.open(p).convert("RGB"))
        fits[n] = (complex(*t["a"]), complex(*t["b"]), t["origin"], t["rms_m"])
    # khung chung: hợp các vùng phủ, toạ độ mét quanh LON0/LAT0 chung
    lon0 = sum(f[2][0] for f in fits.values()) / len(fits)
    lat0 = sum(f[2][1] for f in fits.values()) / len(fits)
    ext = []
    for n, (A, B, o, _) in fits.items():
        for x, y in ((0, 0), (N, 0), (N, N), (0, N)):
            z = A * complex(x, -y) + B
            ext.append(((o[0] - lon0) * KX + z.real, (o[1] - lat0) * KY + z.imag))
    X0, Y0 = min(p[0] for p in ext), min(p[1] for p in ext)
    X1, Y1 = max(p[0] for p in ext), max(p[1] for p in ext)
    W, H = int((X1 - X0) / a.res), int((Y1 - Y0) / a.res)
    print(f"ảnh ghép {W}×{H} px, {X1 - X0:.0f}×{Y1 - Y0:.0f} m, {a.res} m/px, {len(fits)} ảnh")
    out = np.zeros((H, W, 3), np.uint8)
    best = np.full((H, W), np.inf, np.float32)
    gx, gy = np.meshgrid(np.arange(W), np.arange(H))
    mx = X0 + (gx + 0.5) * a.res          # mét Đông (khung chung)
    my = Y1 - (gy + 0.5) * a.res          # mét Bắc
    for n, (A, B, o, _) in fits.items():
        # mét khung chung -> mét quanh điểm chụp -> px mặt d
        zx = mx - (o[0] - lon0) * KX
        zy = my - (o[1] - lat0) * KY
        w = ((zx + 1j * zy) - B) / A
        px, py = w.real, -w.imag
        d = np.hypot(px - N / 2, py - N / 2) / N
        ok = (d < RMAX) & (px >= 0) & (px < N - 1) & (py >= 0) & (py < N - 1) & (d < best)
        ix, iy = px[ok].astype(int), py[ok].astype(int)
        out[ok] = imgs[n][iy, ix]
        best[ok] = d[ok]
    if a.web:  # lớp ảnh cho bản đồ 2D: ngoài vùng ảnh trong suốt, không vẽ gì thêm
        alpha = np.where(best < RMAX, 255, 0).astype(np.uint8)
        web = Image.fromarray(np.dstack([out, alpha]), "RGBA")
        dst = ROOT / "src/assets/songkhoai-vr360-anh.webp"
        web.save(dst, "WEBP", quality=72, method=6)
        meta = {"bbox_lonlat": [lon0 + X0 / KX, lat0 + Y0 / KY, lon0 + X1 / KX, lat0 + Y1 / KY], "res_m": a.res,
                "size": [W, H], "source": "Mặt nhìn xuống 9 ảnh 360 tour VR (10/2025), căn bằng điểm mốc",
                "photos": {n: round(f[3], 2) for n, f in fits.items()}}
        dst.with_suffix(".json").write_text(json.dumps(meta, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        print(f"ghi {dst} ({dst.stat().st_size // 1024} KB)")
        return
    img = Image.fromarray(out)
    dr = ImageDraw.Draw(img)

    def P(lon, lat):
        return (((lon - lon0) * KX - X0) / a.res, (Y1 - (lat - lat0) * KY) / a.res)

    font = ImageFont.truetype("arial.ttf", max(14, int(5 / a.res)))
    lots = {}
    for f in SITES["lots"]["features"]:
        k = f["properties"]["kyhieu"]; g = shape(f["geometry"]); lots[k] = g
        built = LO["lots"].get(k, {}).get("state") == "built"
        col = (0, 255, 120) if built else (0, 220, 255)
        for poly in (g.geoms if g.geom_type == "MultiPolygon" else [g]):
            dr.line([P(*c) for c in poly.exterior.coords], fill=col, width=max(2, int(0.6 / a.res)))
        if not k.startswith("CD"):
            x, y = P(*g.representative_point().coords[0])
            if 0 <= x < W and 0 <= y < H:
                dr.text((x - 3 * font.size, y - font.size / 2), k, fill=(255, 255, 0), font=font, stroke_width=3, stroke_fill=(0, 0, 0))
    if a.traced:
        for k, row in LO["lots"].items():
            for t in row.get("traced") or []:
                if "ring" in t and t.get("type") in ("building", "tank_rect", "parking_roof"):
                    dr.line([P(*c) for c in t["ring"]], fill=(255, 210, 0), width=2)
                elif t.get("type") == "tank_round" and "c" in t:
                    x, y = P(*t["c"]); r = t["r"] / a.res
                    dr.ellipse([x - r, y - r, x + r, y + r], outline=(255, 210, 0), width=2)
    img.save(a.out, quality=88)
    meta = {"bbox_lonlat": [lon0 + X0 / KX, lat0 + Y0 / KY, lon0 + X1 / KX, lat0 + Y1 / KY], "res_m": a.res, "size": [W, H],
            "photos": {n: {"rms_m": round(f[3], 2)} for n, f in fits.items()}}
    pathlib.Path(a.out).with_suffix(".json").write_text(json.dumps(meta, ensure_ascii=False, indent=1))
    print("ghi", a.out)
    if a.lots:
        d = pathlib.Path(a.out).with_name(pathlib.Path(a.out).stem + "_lots"); d.mkdir(exist_ok=True)
        cov = best < RMAX
        n_ok = 0
        for k, g in lots.items():
            if k.startswith("CD"):
                continue
            x0, y1 = P(g.bounds[0], g.bounds[1]); x1, y0 = P(g.bounds[2], g.bounds[3])
            pad = 20 / a.res
            box = [int(max(0, x0 - pad)), int(max(0, y0 - pad)), int(min(W, x1 + pad)), int(min(H, y1 + pad))]
            if box[2] - box[0] < 10 or box[3] - box[1] < 10:
                continue
            if cov[box[1]:box[3], box[0]:box[2]].mean() < 0.3:     # lô ít được ảnh phủ thì bỏ
                continue
            img.crop(box).save(d / f"{k}.jpg", quality=88); n_ok += 1
        print(f"xuất {n_ok} lô vào {d}")


if __name__ == "__main__":
    main()
