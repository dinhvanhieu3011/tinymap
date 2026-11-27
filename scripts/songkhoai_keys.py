"""Sinh mã lô cho feature KCN Sông Khoai thiếu kyhieu. Hàm thuần, không đụng DB.

Tiền tố theo phanloai. 'CX' đã dùng cho cây xanh công cộng trong dữ liệu thật,
nên cây xanh chuyên dụng dùng 'CD'. Mã sinh có hậu tố '-S' để phân biệt mã thật.
"""

PREFIX_BY_CATEGORY = {
    "Đất cây xanh chuyên dụng": "CD",
    "Đất cây xanh sử dụng công cộng": "CX",
    "Đất sản xuất công nghiệp, kho bãi": "CN",
    "Đất hạ tầng kỹ thuật": "HT",
    "Đất dịch vụ": "DV",
}
WATER = {"Sông, kênh", "Hồ nước"}


def _key(f):
    return (f.get("kyhieu") or "").strip()


def assign_keys(features):
    """features: list dict có objectid, phanloai, kyhieu.
    Trả list cùng thứ tự, mỗi phần tử thêm kyhieu (đã có hoặc sinh) và cờ generated."""
    seen_ids = set()
    real = set()
    for f in features:
        oid, cat = f["objectid"], f["phanloai"]
        if cat in WATER:
            raise ValueError(f"Mặt nước không phải lô: objectid={oid}")
        if oid in seen_ids:
            raise ValueError(f"objectid trùng: {oid}")
        seen_ids.add(oid)
        if _key(f):
            real.add(_key(f))
        elif cat not in PREFIX_BY_CATEGORY:
            raise ValueError(f"Không có tiền tố cho phân loại '{cat}' (objectid={oid})")

    missing = sorted((f for f in features if not _key(f)), key=lambda f: f["objectid"])
    totals = {}
    for f in missing:
        p = PREFIX_BY_CATEGORY[f["phanloai"]]
        totals[p] = totals.get(p, 0) + 1
    counters, gen = {}, {}
    for f in missing:
        prefix = PREFIX_BY_CATEGORY[f["phanloai"]]
        counters[prefix] = counters.get(prefix, 0) + 1
        width = max(2, len(str(totals[prefix])))  # đủ chữ số để mã sắp đúng thứ tự (CD-S001..CD-S103)
        key = f"{prefix}-S{counters[prefix]:0{width}d}"
        if key in real:
            raise ValueError(f"Mã sinh trùng mã thật: {key}")
        gen[f["objectid"]] = key

    return [{**f, "kyhieu": _key(f), "generated": False} if _key(f)
            else {**f, "kyhieu": gen[f["objectid"]], "generated": True}
            for f in features]
