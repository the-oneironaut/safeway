"""Cuts one OpenStreetMap file into what each city needs, for build-data.mjs.
Usage: python scripts/extract.py india-latest.osm.pbf <output folder>     (needs: pip install osmium)
"""
import json, os, sys
from multiprocessing import Pool
import osmium
from osmium.filter import IdFilter, KeyFilter

pbf, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
cities = json.load(open(os.path.join(root, 'shared/cities.json')))
EDGE = 0.02  # roads a little outside the city keep routes near its edge sensible
KEEP = ('highway', 'amenity', 'shop', 'tourism', 'railway', 'public_transport', 'place', 'building', 'office', 'leisure', 'landuse', 'healthcare', 'historic', 'aeroway', 'man_made', 'station', 'natural', 'barrier')
# Keys that make something with a name worth finding, and those that matter even without one
ROAD = {'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'pedestrian', 'footway', 'path', 'steps', 'cycleway', 'road'}
ROAD |= {r + '_link' for r in ('motorway', 'trunk', 'primary', 'secondary', 'tertiary')}


def where(lat, lon, pad=0.0):
    return [c['id'] for c in cities if c['bbox'][0] - pad <= lat <= c['bbox'][2] + pad and c['bbox'][1] - pad <= lon <= c['bbox'][3] + pad]


def blocked(t):
    """Something in the road that a car can't get past"""
    return t.get('barrier') in ('bollard', 'block', 'jersey_barrier', 'debris', 'log', 'cycle_barrier', 'chain') and not {t.get('motor_vehicle'), t.get('motorcar'), t.get('access')} & {'yes', 'permissive', 'destination'}


def wanted(t):
    return blocked(t) or 'name' in t or 'name:en' in t or 'amenity' in t or 'shop' in t or t.get('tourism') == 'hotel' or t.get('railway') == 'station' or t.get('man_made') == 'surveillance' or t.get('highway') == 'traffic_signals'


def middle(o):
    pts = [(n.lat, n.lon) for n in o.nodes if n.location.valid()]
    return pts and ((min(p[0] for p in pts) + max(p[0] for p in pts)) / 2, (min(p[1] for p in pts) + max(p[1] for p in pts)) / 2)


def relations(_):
    """Forbidden turns, and big places drawn from several outlines (which come earlier in the file, so need a second look)"""
    shapes, bans = {}, []
    for r in osmium.FileProcessor(pbf, osmium.osm.RELATION).with_filter(KeyFilter('type')):
        t = dict(r.tags)
        if t.get('type') == 'restriction' and t.get('restriction'):
            m = [(x.type, x.ref, x.role) for x in r.members]
            f, v, to = ([x for x in m if x[2] == role] for role in ('from', 'via', 'to'))
            if f and to and len(v) == 1 and v[0][0] == 'n' and 'motorcar' not in t.get('except', ''):
                bans.append((f[0][1], v[0][1], [x[1] for x in to], t['restriction']))
        elif t.get('type') in ('multipolygon', 'site') and wanted(t) and any(k in t for k in KEEP):
            outer = [x.ref for x in r.members if x.type == 'w' and x.role != 'inner']
            if outer:
                shapes.setdefault(outer[0], []).append((r.id, t))
    els = []
    for w in osmium.FileProcessor(pbf, osmium.osm.NODE | osmium.osm.WAY).with_locations('sparse_mem_array').with_filter(IdFilter(shapes.keys())):
        if w.is_way() and (at := middle(w)):
            for c in where(*at):
                els += [(c, {'type': 'relation', 'id': i, 'lat': at[0], 'lon': at[1], 'tags': t}) for i, t in shapes[w.id]]
    return els, [], bans


def nodes(_):
    els = []
    for o in osmium.FileProcessor(pbf, osmium.osm.NODE).with_filter(KeyFilter(*KEEP)):
        t = dict(o.tags)
        if wanted(t):
            els += [(c, {'type': 'node', 'id': o.id, 'lat': o.lat, 'lon': o.lon, 'tags': t}) for c in where(o.lat, o.lon)]
    return els, [], []


def ways(road):
    els, roads = [], []
    keys = ('highway',) if road else ('name', 'name:en', 'amenity', 'shop', 'tourism', 'railway', 'man_made')
    for o in osmium.FileProcessor(pbf, osmium.osm.NODE | osmium.osm.WAY).with_locations('sparse_mem_array').with_filter(osmium.filter.EntityFilter(osmium.osm.WAY)).with_filter(KeyFilter(*keys)):
        first, last = o.nodes[0], o.nodes[-1]
        if not first.location.valid() or not last.location.valid():
            continue
        near = set(where(first.lat, first.lon, EDGE)) | set(where(last.lat, last.lon, EDGE))
        if not near:
            continue
        t = dict(o.tags)
        if road:
            if t.get('highway') in ROAD and t.get('area') != 'yes':
                pts = [(n.ref, round(n.lat, 6), round(n.lon, 6)) for n in o.nodes if n.location.valid()]
                roads += [(c, {'id': o.id, 't': t, 'n': [p[0] for p in pts], 'g': [p[1:] for p in pts]}) for c in near]
        elif 'highway' not in t and any(k in t for k in KEEP) and wanted(t):
            at = middle(o)
            els += [(c, {'type': 'way', 'id': o.id, 'lat': at[0], 'lon': at[1], 'tags': t}) for c in where(*at)]
    return els, roads, []


def run(job):
    result = job[0](job[1])
    print(job[0].__name__, job[1], 'done', flush=True)
    return result


if __name__ == '__main__':
    data = {c['id']: {'els': [], 'ways': [], 'bans': []} for c in cities}
    with Pool(4) as pool:
        parts = pool.map(run, [(ways, True), (ways, False), (relations, 0), (nodes, 0)], 1)
    mine = {}
    for els, roads, _ in parts:
        for c, e in els:
            data[c]['els'].append(e)
        for c, w in roads:
            data[c]['ways'].append(w)
            mine.setdefault(w['id'], []).append(c)
    for _, _, bans in parts:
        for b in bans:
            for c in mine.get(b[0], []):
                data[c]['bans'].append(b)
    for c, d in data.items():
        with open(os.path.join(out, c + '.json'), 'w') as f:
            json.dump(d, f, ensure_ascii=False)
        print(c, len(d['els']), 'places', len(d['ways']), 'roads', len(d['bans']), 'restrictions', flush=True)
