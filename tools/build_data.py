"""Готує data/shelters.json для карти з очищених баз укриттів (xlsx, аркуш «База»).

    python3 tools/build_data.py "<база завершених>.xlsx" [--build "<база на стадії будівництва>.xlsx"] [дата ДД.ММ.РРРР]

Проєкти другої бази дістають `stage: "build"` і порожній рік завершення (рік у тій базі — плановий, на карту
він не йде); завершені — без поля `stage`. Завершені йдуть першими, тож їхні номери в адресі (`#s=`) не зсуваються.
Службові колонки бази будівництва («Статус реалізації», «Ідентифікація», «Оперативний статус») на сайт не потрапляють.
Рядок із заповненою колонкою «Дубль рядка» (те саме укриття, що вказаний рядок, — напр. кошти виділялись двічі) пропускається.

Службові колонки бази («Рядок у джерелі», «Що змінено», «Перевірити», «Джерело координат»,
КАТОТТГ) на сайт не потрапляють. Суми «Виділені кошти» й «Використано коштів» теж (рішення від
09.12.2026): з грошей на сайті лише кошторисна вартість. З «Джерела координат» береться лише ознака, що точка наближена.

Кожен проєкт отримує код громади `hc` з меж data/hromadas.json (їх готує tools/build_geo.py): громада з
бази, якщо така назва є серед меж цієї області, інакше — та, де лежить точка (так перейменовані громади
дістають нову назву, а стара йде в `was`). Словник використаних громад — `hromadas` у тому самому файлі.
"""
import json
import math
import sys
from datetime import date
from pathlib import Path

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parent.parent

COLS = {
    'Рівень': 'risk',
    'Назва проєкту': 'project',
    'Область': 'oblastFull',
    'Громада': 'hromada',
    'АІКОМ (ID закладу)': 'id',
    'Кількість учнів': 'students',
    'Ємність': 'capacity',
    'Кошторисна вартість': 'estimate',
    'Субвенція/дотація': 'funding',
    'Заклад': 'kind',
    'Фактичне завершення': 'year',
    'Тип укриття': 'type',
    'Заклад за реєстром': 'school',
    'Населений пункт': 'settlement',
    'Широта': 'lat',
    'Довгота': 'lon',
}
# Перейменування типів укриття (рішення від 09.12.2026): так назви лишаються новими,
# навіть якщо дані зібрати з бази, де ще стоять старі.
TYPE_RENAME = {'ПРУ': 'Кап.ремонт та реконструкція ПРУ', 'Підземна школа': 'Нове будівництво ПРУ',
               'Капітальний ремонт/реконструкція ПРУ': 'Кап.ремонт та реконструкція ПРУ'}
PRECISE = ('файл координат шкіл', 'OpenStreetMap, будинок', 'OpenStreetMap, будівля закладу')


def oblast_short(name):
    """«Вінницька область» → «Вінницька», «м. Київ» → «Київ» — так, як у межах областей."""
    if name.strip() in ('м. Київ', 'м.Київ'):
        return 'Київ'
    return name.replace(' область', '').strip()


def norm_name(s):
    """«Кам’янська громада» / «м. Київ» → «кам'янська» / «київ» — для звірки назв громад."""
    s = str(s or '').lower().replace('’', "'").replace('ʼ', "'").replace('`', "'")
    s = s.replace('м. ', '').replace(' громада', '')
    return ' '.join(s.split())


def hromada_index():
    hg = json.loads((ROOT / 'data' / 'hromadas.json').read_text(encoding='utf-8'))
    og = json.loads((ROOT / 'data' / 'oblasts.json').read_text(encoding='utf-8'))
    ob_name = {f['properties']['code']: f['properties']['name'] for f in og['features']}
    idx = []
    for f in hg['features']:
        g, p = f['geometry'], f['properties']
        polys = [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']
        xs = [c[0] for q in polys for c in q[0]]
        ys = [c[1] for q in polys for c in q[0]]
        idx.append({'code': p['c'], 'name': p['n'], 'oblast': ob_name[p['o']], 'polys': polys,
                    'b': (min(xs), min(ys), max(xs), max(ys))})
    return idx


def in_ring(x, y, ring):
    inside, j = False, len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def ring_dist(px, py, ring, kx):
    best = math.inf
    for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]):
        ax, bx = ax * kx, bx * kx
        dx, dy = bx - ax, by - ay
        L = dx * dx + dy * dy
        t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L)) if L else 0.0
        best = min(best, math.hypot(ax + t * dx - px, ay + t * dy - py))
    return best


NEAR = 0.005  # градуси широти, ≈ 550 м


def locate(lon, lat, idx):
    """Громада, що містить точку. Сусідні громади в межах не мають спільних вершин, і між ними бувають
    щілини в кілька метрів: точка в щілині дістається найближчій громаді, якщо та ближче за NEAR."""
    for h in idx:
        b = h['b']
        if b[0] <= lon <= b[2] and b[1] <= lat <= b[3]:
            for poly in h['polys']:
                if in_ring(lon, lat, poly[0]) and not any(in_ring(lon, lat, r) for r in poly[1:]):
                    return h
    kx, best, best_d = math.cos(math.radians(lat)), None, NEAR
    for h in idx:
        b = h['b']
        if b[0] - NEAR <= lon <= b[2] + NEAR and b[1] - NEAR <= lat <= b[3] + NEAR:
            for poly in h['polys']:
                d = ring_dist(lon * kx, lat, poly[0], kx)
                if d < best_d:
                    best, best_d = h, d
    return best


def assign_hromadas(items):
    idx = hromada_index()
    by_name, dup = {}, set()
    for h in idx:
        k = (h['oblast'], norm_name(h['name']))
        if k in by_name:
            dup.add(k)
        by_name[k] = h
    for k in dup:
        del by_name[k]
    used = {}
    for it in items:
        h = by_name.get((it['oblast'], norm_name(it['hromada'])))
        if h is None:
            h = locate(it['lon'], it['lat'], idx)
            if h is None or h['oblast'] != it['oblast']:
                sys.exit(f'громаду не визначено: {it["school"] or it["project"][:80]} ({it["oblast"]}, {it["hromada"]})')
        it['hc'] = h['code']
        u = used.setdefault(h['code'], {'n': h['name'], 'o': h['oblast'], 'was': set()})
        if norm_name(it['hromada']) != norm_name(h['name']):
            u['was'].add(it['hromada'])
    out = {}
    for code, u in sorted(used.items()):
        out[code] = {'n': u['n'], 'o': u['o']}
        if u['was']:
            out[code]['was'] = sorted(u['was'])
            print(f'  громада {u["o"]}: {", ".join(sorted(u["was"]))} → {u["n"]}')
    return out


def main():
    args = sys.argv[1:]
    build = None
    if '--build' in args:
        k = args.index('--build')
        build = Path(args[k + 1])
        del args[k:k + 2]
    if not args:
        sys.exit(__doc__)
    src = Path(args[0])
    updated = args[1] if len(args) > 1 else date.today().strftime('%d.%m.%Y')
    items = read_base(src)
    if build:
        for it in read_base(build):
            it['year'] = None
            it['stage'] = 'build'
            items.append(it)

    hromadas = assign_hromadas(items)
    out = {'updated': updated, 'count': len(items), 'items': items, 'hromadas': hromadas}
    dst = ROOT / 'data' / 'shelters.json'
    dst.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    n_build = sum(1 for it in items if it.get('stage') == 'build')
    print(f'{dst}: {len(items)} проєктів (з них на стадії будівництва {n_build}), {dst.stat().st_size // 1024} КБ')


def read_base(src):
    ws = load_workbook(src, read_only=True, data_only=True)['База']
    rows = ws.iter_rows(values_only=True)
    head = list(next(rows))
    idx = {h: i for i, h in enumerate(head)}
    missing = [c for c in list(COLS) + ['Джерело координат'] if c not in idx]
    if missing:
        sys.exit(f'у базі немає колонок: {missing}')

    items = []
    for r in rows:
        if all(v in (None, '') for v in r):
            continue
        if 'Дубль рядка' in idx and r[idx['Дубль рядка']] not in (None, ''):
            continue
        it = {}
        for col, key in COLS.items():
            v = r[idx[col]]
            if isinstance(v, str):
                v = v.strip()
            if isinstance(v, float) and key in ('id', 'students', 'capacity', 'year'):
                v = int(v)
            if isinstance(v, float) and key == 'estimate':
                v = round(v, 2)
            if isinstance(v, float) and key in ('lat', 'lon'):
                v = round(v, 6)
            it[key] = v if v != '' else None
        it['type'] = TYPE_RENAME.get(it['type'], it['type'])
        # «Дотація/субвенція23» іде в «Дотація»: окремої категорії «дотація і субвенція» на сайті немає.
        if 'дотац' in str(it['funding'] or '').lower():
            it['funding'] = 'Дотація'
        it['oblast'] = oblast_short(it['oblastFull'])
        if it['settlement'] in ('м.Київ', 'м. Київ'):
            it['settlement'] = 'Київ'
        if not str(r[idx['Джерело координат']] or '').startswith(PRECISE):
            it['approx'] = True
        if it['lat'] is None or it['lon'] is None:
            sys.exit(f'немає координат: {it["project"][:80]}')
        items.append(it)
    return items


if __name__ == '__main__':
    main()
