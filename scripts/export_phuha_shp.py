"""Xuat phuha.json (GeoJSON-like, nhieu lop) thanh cac bo Shapefile rieng.

Dung: python export_phuha_shp.py <input.json> <output_dir>
Yeu cau: pip install pyshp
"""
import json
import os
import sys

import shapefile

WGS84_PRJ = (
    'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",'
    'SPHEROID["WGS_1984",6378137.0,298.257223563]],'
    'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]'
)

LAYERS = ["landuse", "boundary", "roads", "rails", "lamps"]

FAMILY = {
    "Polygon": shapefile.POLYGON,
    "MultiPolygon": shapefile.POLYGON,
    "LineString": shapefile.POLYLINE,
    "MultiLineString": shapefile.POLYLINE,
    "Point": shapefile.POINT,
}


def signed_area(ring):
    """Shoelace. > 0 la CCW, < 0 la CW (theo he toa do x=lon, y=lat)."""
    s = 0.0
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        s += x1 * y2 - x2 * y1
    return s / 2.0


def polygon_rings(polygon):
    """Ring ngoai CW, ring trong CCW (quy uoc Shapefile)."""
    out = []
    for i, ring in enumerate(polygon):
        ring = [tuple(p[:2]) for p in ring]
        area = signed_area(ring)
        if (i == 0 and area > 0) or (i > 0 and area < 0):
            ring.reverse()
        out.append(ring)
    return out


def geometry_parts(geom):
    t = geom["type"]
    c = geom["coordinates"]
    if t == "Polygon":
        return polygon_rings(c)
    if t == "MultiPolygon":
        rings = []
        for poly in c:
            rings.extend(polygon_rings(poly))
        return rings
    if t == "LineString":
        return [[tuple(p[:2]) for p in c]]
    if t == "MultiLineString":
        return [[tuple(p[:2]) for p in line] for line in c]
    if t == "Point":
        return tuple(c[:2])
    raise ValueError(f"Geometry chua ho tro: {t}")


def infer_fields(props_list):
    """Tra ve [(name, type, size, decimal)] va ten field theo thu tu xuat hien."""
    names = []
    for props in props_list:
        for k in props:
            if k not in names:
                names.append(k)

    fields = []
    for name in names:
        values = [p.get(name) for p in props_list if p.get(name) is not None]
        if not values:
            fields.append((name, "C", 1, 0))
            continue
        numeric = all(
            isinstance(v, (int, float)) and not isinstance(v, bool) for v in values
        )
        if numeric:
            if all(isinstance(v, int) for v in values):
                fields.append((name, "N", 15, 0))
            else:
                fields.append((name, "N", 18, 6))
        else:
            size = max(len(str(v).encode("utf-8")) for v in values)
            if size > 254:
                print(f"  CANH BAO: field {name} dai {size} byte, cat xuong 254")
                size = 254
            fields.append((name, "C", max(size, 1), 0))
    return fields


def load_features(data, key):
    obj = data.get(key)
    if obj is None:
        return []
    if isinstance(obj, dict) and obj.get("type") not in (None, "Feature", "FeatureCollection"):
        # Geometry tron (vd "boundary") -> boc thanh 1 Feature
        return [{
            "type": "Feature",
            "geometry": obj,
            "properties": {"name": data.get("name")},
        }]
    if isinstance(obj, dict) and obj.get("type") == "FeatureCollection":
        return obj.get("features", [])
    if isinstance(obj, list):
        return obj
    raise ValueError(f"Khong nhan dang duoc cau truc lop: {key}")


def export_layer(data, key, out_dir):
    features = load_features(data, key)
    valid = []
    skipped = 0
    for f in features:
        geom = f.get("geometry")
        if not geom or geom.get("type") not in FAMILY:
            skipped += 1
            continue
        valid.append(f)

    if not valid:
        print(f"[{key}] khong co feature hop le, bo qua")
        return

    families = {FAMILY[f["geometry"]["type"]] for f in valid}
    if len(families) > 1:
        raise ValueError(f"[{key}] tron nhieu loai hinh hoc: {families}")
    shape_type = families.pop()

    props_list = [dict(f.get("properties") or {}) for f in valid]
    fields = infer_fields(props_list)
    add_id = not fields
    if add_id:
        fields = [("id", "N", 10, 0)]

    base = os.path.join(out_dir, key)
    w = shapefile.Writer(base, shapeType=shape_type, encoding="utf-8")
    for name, ftype, size, dec in fields:
        w.field(name, ftype, size=size, decimal=dec)

    for idx, (f, props) in enumerate(zip(valid, props_list), start=1):
        parts = geometry_parts(f["geometry"])
        geom_type = f["geometry"]["type"]
        if shape_type == shapefile.POINT:
            w.point(*parts)
        elif shape_type == shapefile.POLYGON:
            w.poly(parts)  # parts = list ring; 1 shape nhieu part
        else:
            w.line(parts)  # parts = list polyline
        if add_id:
            w.record(idx)
        else:
            row = []
            for name, ftype, _, _ in fields:
                v = props.get(name)
                if v is None:
                    row.append(None if ftype == "N" else "")
                elif ftype == "N":
                    row.append(v)
                else:
                    row.append(str(v))
            w.record(*row)
    w.close()

    with open(base + ".prj", "w", encoding="utf-8") as fp:
        fp.write(WGS84_PRJ)
    with open(base + ".cpg", "w", encoding="ascii") as fp:
        fp.write("UTF-8")

    print(f"[{key}] {len(valid)} feature, bo qua {skipped}, loai {geom_type}, "
          f"field: {[f[0] for f in fields]}")


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(1)
    src, out_dir = sys.argv[1], sys.argv[2]
    os.makedirs(out_dir, exist_ok=True)
    with open(src, "r", encoding="utf-8") as fp:
        data = json.load(fp)
    print(f"Ten du an: {data.get('name')}")
    for key in LAYERS:
        if key in data:
            export_layer(data, key, out_dir)
        else:
            print(f"[{key}] khong co trong file, bo qua")
    print(f"Xong. Output: {out_dir}")


if __name__ == "__main__":
    main()
