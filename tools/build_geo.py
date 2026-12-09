"""Готує межі для карти: data/hromadas.json (громади) і data/oblasts.json (області).

    python3 tools/build_geo.py "<шлях до меж громад>.geojson"

Джерело — межі громад OCHA COD-AB (HDX, adm3) з полями adm3_pcode, adm3_name1, adm1_pcode.
Межі областей не беруться з іншого файлу, а складаються з тих самих громад: так лінії областей
лягають точно по краях громад. Сусідні громади в джерелі не мають спільних вершин (його спрощували
по одному полігону), тому перед об'єднанням полігони трохи розширюються, щоб закрити щілини між ними,
і після нього звужуються назад.
"""
import json
import sys
from collections import defaultdict
from pathlib import Path

from shapely.geometry import MultiPolygon, Polygon, mapping, shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parent.parent

OBLASTS = {
    'UA01': 'Автономна Республіка Крим', 'UA05': 'Вінницька', 'UA07': 'Волинська', 'UA12': 'Дніпропетровська',
    'UA14': 'Донецька', 'UA18': 'Житомирська', 'UA21': 'Закарпатська', 'UA23': 'Запорізька',
    'UA26': 'Івано-Франківська', 'UA32': 'Київська', 'UA35': 'Кіровоградська', 'UA44': 'Луганська',
    'UA46': 'Львівська', 'UA48': 'Миколаївська', 'UA51': 'Одеська', 'UA53': 'Полтавська', 'UA56': 'Рівненська',
    'UA59': 'Сумська', 'UA61': 'Тернопільська', 'UA63': 'Харківська', 'UA65': 'Херсонська',
    'UA68': 'Хмельницька', 'UA71': 'Черкаська', 'UA73': 'Чернівецька', 'UA74': 'Чернігівська',
    'UA80': 'Київ', 'UA85': 'Севастополь',
}
GAP = 0.0004      # ≈ 30–45 м: ширше за щілини між сусідніми громадами джерела
SIMPLIFY = 0.0003  # прибирає зубці, що лишає розширення/звуження


def rounded(geom, nd=4):
    """Округлює координати, прибирає однакові сусідні точки й вироджені кільця (менше 4 точок):
    у джерелі такі трапляються, а shapely їх не приймає."""
    def ring(r):
        pts = [[round(x, nd), round(y, nd)] for x, y, *_ in r]
        pts = [pts[0]] + [q for i, q in enumerate(pts[1:], 1) if q != pts[i - 1]]
        return pts if len(pts) >= 4 else None

    def poly(rs):
        rs = [ring(r) for r in rs]
        return [rs[0]] + [r for r in rs[1:] if r] if rs and rs[0] else None

    if geom['type'] == 'Polygon':
        return {'type': 'Polygon', 'coordinates': poly(geom['coordinates'])}
    polys = [q for q in (poly(p) for p in geom['coordinates']) if q]
    if len(polys) == 1:
        return {'type': 'Polygon', 'coordinates': polys[0]}
    return {'type': 'MultiPolygon', 'coordinates': polys}


def drop_slivers(geom, min_area=0.002):
    """Прибирає дірки й острівці менші за ~15 км² — сліди щілин між громадами. Київ (дірка в
    Київській області, ≈ 0,11 кв. град.) і справжні острови більші за поріг."""
    polys = list(geom.geoms) if geom.geom_type == 'MultiPolygon' else [geom]
    keep = [Polygon(p.exterior, [r for r in p.interiors if Polygon(r).area >= min_area])
            for p in polys if p.area >= min_area or len(polys) == 1]
    return keep[0] if len(keep) == 1 else MultiPolygon(keep)


def main(src):
    g = json.loads(Path(src).read_text(encoding='utf-8'))
    hromadas, by_oblast = [], defaultdict(list)
    for f in g['features']:
        p = f['properties']
        ob = p['adm1_pcode']
        if ob not in OBLASTS:
            raise SystemExit(f'невідомий код області {ob} у {p}')
        geom = rounded(f['geometry'])
        hromadas.append({'type': 'Feature', 'properties': {'c': p['adm3_pcode'], 'n': p['adm3_name1'], 'o': ob},
                         'geometry': geom})
        by_oblast[ob].append(shape(geom).buffer(0))

    oblasts = []
    for code, name in OBLASTS.items():
        parts = by_oblast.get(code)
        if not parts:
            raise SystemExit(f'немає громад для {code} {name}')
        u = unary_union([s.buffer(GAP, join_style=2) for s in parts]).buffer(-GAP, join_style=2)
        u = drop_slivers(u.simplify(SIMPLIFY, preserve_topology=True))
        oblasts.append({'type': 'Feature', 'properties': {'name': name, 'code': code},
                        'geometry': rounded(mapping(u))})

    dump = lambda obj: json.dumps(obj, ensure_ascii=False, separators=(',', ':'))
    (ROOT / 'data' / 'hromadas.json').write_text(dump({'type': 'FeatureCollection', 'features': hromadas}), encoding='utf-8')
    (ROOT / 'data' / 'oblasts.json').write_text(dump({'type': 'FeatureCollection', 'features': oblasts}), encoding='utf-8')
    print(f'громад: {len(hromadas)}, областей: {len(oblasts)}')


if __name__ == '__main__':
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    main(sys.argv[1])
