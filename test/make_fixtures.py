"""Tạo dữ liệu giả lập để kiểm thử (không phải dữ liệu thật):
- overpass.json: phản hồi Overpass kiểu khu phố Hà Nội
- 3545740281624133632.parquet: GeoParquet cùng cấu trúc với bản VIDA (bbox struct, geohash, confidence, bf_source, WKB)
"""
import json, math, random, struct, sys, os
import pyarrow as pa, pyarrow.parquet as pq

OUT = sys.argv[1] if len(sys.argv) > 1 else '.'
random.seed(7)
LAT0, LON0 = 21.00665, 105.8288
KX = math.cos(math.radians(LAT0)) * math.pi / 180 * 6378137
KY = math.pi / 180 * 6378137
def ll(x, y): return (LON0 + x / KX, LAT0 + y / KY)

nid = [1000]
def node(x, y):
    nid[0] += 1
    lon, lat = ll(x, y)
    return nid[0], lat, lon
elements = []
wid = [500000]
def way(pts_nodes, tags):
    wid[0] += 1
    elements.append({'type': 'way', 'id': wid[0], 'nodes': [n[0] for n in pts_nodes],
                     'geometry': [{'lat': n[1], 'lon': n[2]} for n in pts_nodes], 'tags': tags})
    return wid[0]
def poly(xy, tags):
    ns = [node(x, y) for x, y in xy]
    ns.append(ns[0])
    return way(ns, tags)

W, H = 520, 430  # nửa kích thước khu (m)
# --- lưới đường ---
xs = [-460, -330, -190, -60, 70, 200, 330, 460]
ys = [-380, -250, -120, 10, 140, 270, 390]
grid = {}
for i, x in enumerate(xs):
    for j, y in enumerate(ys):
        grid[(i, j)] = node(x + random.uniform(-8, 8), y + random.uniform(-8, 8))
roads = []
for j in range(len(ys)):
    kind = 'secondary' if j == 3 else 'residential'
    way([grid[(i, j)] for i in range(len(xs))], {'highway': kind, 'name': 'Phố %d' % j, **({'lanes': '4'} if j == 3 else {})})
for i in range(len(xs)):
    if i == 2:  # đường ven sông
        continue
    way([grid[(i, j)] for j in range(len(ys))], {'highway': 'tertiary' if i == 5 else 'residential'})
# ngõ nhỏ (service)
for i in range(len(xs) - 1):
    for j in range(len(ys) - 1):
        if random.random() < 0.6:
            x = (xs[i] + xs[i + 1]) / 2
            a, b = node(x, ys[j] + 6), node(x, ys[j + 1] - 6)
            way([grid[(i, j)], a, b], {'highway': 'service'}) if False else way([a, b], {'highway': 'footway' if random.random() < 0.3 else 'service'})
# trục chính chéo + cầu vượt
diag = [(-560, -470), (-300, -230), (-60, 10), (200, 250), (560, 560)]
dn = [node(x, y) for x, y in diag]
dn[2] = grid[(3, 3)]
way(dn[:3], {'highway': 'primary', 'name': 'Đường Trường Chinh', 'lanes': '4', 'oneway': 'no'})
way(dn[2:], {'highway': 'primary', 'name': 'Đường Trường Chinh', 'lanes': '4'})
b0, b1, b2 = node(-330, -200), node(-60, 40), node(240, 320)
br = [node(-480, -360), b0]
way(br, {'highway': 'trunk', 'name': 'Cầu vượt', 'oneway': 'yes'})
way([b0, b1, b2], {'highway': 'trunk', 'bridge': 'yes', 'layer': '1', 'oneway': 'yes', 'name': 'Cầu vượt Ngã Tư Sở'})
way([b2, node(470, 560)], {'highway': 'trunk', 'oneway': 'yes'})
# --- sông (đường + mặt nước) ---
river = [(-200 + 25 * math.sin(t / 70), t) for t in range(-520, 540, 40)]
way([node(x, y) for x, y in river], {'waterway': 'river', 'name': 'Sông Tô Lịch'})
left = [(x - 13, y) for x, y in river]
right = [(x + 13, y) for x, y in reversed(river)]
poly(left + right, {'natural': 'water', 'water': 'river'})
# đường ven sông hai bên
way([node(x - 22, y) for x, y in river], {'highway': 'residential', 'name': 'Đường ven sông'})
way([node(x + 22, y) for x, y in river], {'highway': 'residential', 'name': 'Đường ven sông'})
# metro trên cao
rail = [(-150 + 30 * math.sin(t / 120), t) for t in range(-520, 540, 30)]
rn = [node(x, y) for x, y in rail]
way(rn[:3], {'railway': 'light_rail'})
way(rn[2:-2], {'railway': 'light_rail', 'bridge': 'yes', 'layer': '2'})
way(rn[-3:], {'railway': 'light_rail'})
# --- công viên + hồ ---
park = [(240, -360), (440, -360), (440, -140), (240, -140)]
poly(park, {'leisure': 'park', 'name': 'Công viên Khương Thượng'})
lake = [(340 + 55 * math.cos(a / 10 * math.pi), -250 + 40 * math.sin(a / 10 * math.pi)) for a in range(20)]
poly(lake, {'natural': 'water'})
poly([(80, 280), (190, 280), (190, 380), (80, 380)], {'leisure': 'pitch'})
# --- nhà OSM ---
def rect(cx, cy, w, h, ang):
    c, s = math.cos(ang), math.sin(ang)
    return [(cx + dx * c - dy * s, cy + dx * s + dy * c) for dx, dy in [(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)]]
osm_rects = []
ob_rects = []
for i in range(len(xs) - 1):
    for j in range(len(ys) - 1):
        x0, x1, y0, y1 = xs[i] + 9, xs[i + 1] - 9, ys[j] + 9, ys[j + 1] - 9
        if x0 < 280 and x1 > 230 and y0 < -140 and y1 > -360:
            continue  # công viên
        in_osm = (i + j) % 3 != 0
        for row_y, face in [(y0 + 8, 1), (y1 - 8, -1)]:
            x = x0 + 2
            while x < x1 - 4:
                w = random.choice([3.8, 4.2, 4.5, 5, 6, 8])
                if abs((x + w / 2) - (-200 + 25 * math.sin(row_y / 70))) < 40 or abs(x + w / 2 - (-150 + 30 * math.sin(row_y / 120))) < 8:
                    x += w + 1
                    continue
                r = rect(x + w / 2, row_y, w, random.uniform(12, 16), 0)
                (osm_rects if in_osm else ob_rects).append(r)
                x += w + random.choice([0.3, 0.5, 1.2])
        # giữa khối: vài nhà lớn
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        if random.random() < 0.5:
            r = rect(cx + random.uniform(-20, 20), cy, random.uniform(20, 40), random.uniform(14, 24), random.uniform(-0.2, 0.2))
            (osm_rects if in_osm else ob_rects).append(r)
for r in osm_rects:
    tags = {'building': random.choice(['yes', 'house', 'residential', 'yes'])}
    if random.random() < 0.35: tags['building:levels'] = str(random.randint(2, 6))
    poly(r, tags)
# vài cao ốc + chùa
for cx, cy, lv in [(110, 60, 28), (-20, -320, 22), (400, 200, 32), (-400, 330, 18)]:
    poly(rect(cx, cy, 38, 26, 0.3), {'building': 'apartments', 'building:levels': str(lv), 'name': 'Toà nhà %d tầng' % lv})
poly(rect(-300, 80, 22, 14, 0.1), {'building': 'temple', 'amenity': 'place_of_worship', 'religion': 'buddhist', 'name': 'Chùa Phúc Khánh'})
poly(rect(-330, -60, 14, 10, 0), {'building': 'yes', 'historic': 'monument', 'name': 'Đình Khương Thượng'})
n_ = node(140, -40); elements.append({'type': 'node', 'id': n_[0], 'lat': n_[1], 'lon': n_[2], 'tags': {'amenity': 'police', 'name': 'Công an phường Khương Đình'}})
for k in range(30):
    n_ = node(random.uniform(-450, 450), random.uniform(-380, 380)); elements.append({'type': 'node', 'id': n_[0], 'lat': n_[1], 'lon': n_[2], 'tags': {'natural': 'tree'}})
# tường rào quanh chùa
poly(rect(-300, 80, 34, 26, 0.1), {'barrier': 'wall'})

with open(os.path.join(OUT, 'overpass.json'), 'w') as f:
    json.dump({'version': 0.6, 'generator': 'fixture', 'elements': elements}, f, ensure_ascii=False)

# --- Open Buildings (GeoParquet) ---
GH = '0123456789bcdefghjkmnpqrstuvwxyz'
def geohash(lat, lon, prec=8):
    la, lo = [-90, 90], [-180, 180]; out = ''; bit = 0; ch = 0; even = True
    while len(out) < prec:
        rg, v = (lo, lon) if even else (la, lat)
        mid = (rg[0] + rg[1]) / 2
        if v >= mid: ch = ch * 2 + 1; rg[0] = mid
        else: ch = ch * 2; rg[1] = mid
        even = not even; bit += 1
        if bit == 5: out += GH[ch]; bit = 0; ch = 0
    return out
def wkb(ring_ll):
    pts = ring_ll + [ring_ll[0]]
    return struct.pack('<BII', 1, 3, 1) + struct.pack('<I', len(pts)) + b''.join(struct.pack('<dd', *p) for p in pts)

rows = []
def add(ring_xy, conf, src):
    rl = [ll(x, y) for x, y in ring_xy]
    lons = [p[0] for p in rl]; lats = [p[1] for p in rl]
    cx, cy = sum(lons) / 4, sum(lats) / 4
    rows.append(dict(boundary_id=240, bf_source=src, confidence=conf, area_in_meters=100.0, s2_id=3545740281624133632,
                     country_iso='VNM', geohash=geohash(cy, cx), geometry=wkb(rl),
                     bbox=dict(xmin=min(lons), ymin=min(lats), xmax=max(lons), ymax=max(lats))))
for r in ob_rects: add(r, round(random.uniform(0.72, 0.95), 3), 'google')
for r in random.sample(osm_rects, 400): add([(x + random.uniform(-1, 1), y + random.uniform(-1, 1)) for x, y in r], 0.85, 'google')  # trùng OSM
for k in range(150): add(rect(random.uniform(-450, 450), random.uniform(-380, 380), 6, 9, 0), round(random.uniform(0.4, 0.69), 3), 'google')  # tin cậy thấp
for j in [1, 4]:
    for k in range(25): add(rect(random.uniform(-450, 450), ys[j], 5, 4, 0), 0.8, 'microsoft')  # trên lòng đường
for k in range(20):
    t = random.uniform(-500, 500); add(rect(-200 + 25 * math.sin(t / 70), t, 5, 5, 0), 0.8, 'google')  # trên sông
for k in range(40): add(rect(random.uniform(-450, 450), random.uniform(-380, 380), 7, 10, 0.4), None, 'microsoft')  # Microsoft: không có độ tin cậy
# nhà ở xa (cùng ô S2) để kiểm tra việc bỏ qua nhóm dòng
for k in range(60000):
    x = random.uniform(-40000, 40000); y = random.uniform(-40000, 40000)
    if abs(x) < 3000 and abs(y) < 3000: continue
    add(rect(x, y, 8, 10, 0), 0.8, 'google')
rows.sort(key=lambda r: r['geohash'])
schema = pa.schema([('boundary_id', pa.int32()), ('bf_source', pa.string()), ('confidence', pa.float64()), ('area_in_meters', pa.float64()),
                    ('s2_id', pa.int64()), ('country_iso', pa.string()), ('geohash', pa.string()), ('geometry', pa.binary()),
                    ('bbox', pa.struct([('xmin', pa.float64()), ('ymin', pa.float64()), ('xmax', pa.float64()), ('ymax', pa.float64())]))])
geo = {'version': '1.1.0', 'primary_column': 'geometry', 'columns': {'geometry': {'encoding': 'WKB', 'geometry_types': ['Polygon'],
       'covering': {'bbox': {'xmin': ['bbox', 'xmin'], 'ymin': ['bbox', 'ymin'], 'xmax': ['bbox', 'xmax'], 'ymax': ['bbox', 'ymax']}}}}}
schema = schema.with_metadata({'geo': json.dumps(geo)})
table = pa.Table.from_pylist(rows, schema=schema)
path = os.path.join(OUT, '3545740281624133632.parquet')
pq.write_table(table, path, row_group_size=4000, compression='zstd', write_statistics=True, write_page_index=True, data_page_size=64 * 1024)
print('elements', len(elements), 'osm buildings', len(osm_rects), 'ob rows', len(rows), 'parquet bytes', os.path.getsize(path))
