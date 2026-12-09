"""Готує data/shelters.json для карти з очищеної бази укриттів (xlsx, аркуш «База»).

    python3 tools/build_data.py "<шлях до бази>.xlsx" [дата оновлення ДД.ММ.РРРР]

Службові колонки бази («Рядок у джерелі», «Що змінено», «Перевірити», «Джерело координат»,
КАТОТТГ) на сайт не потрапляють. З «Джерела координат» береться лише ознака, що точка наближена.
"""
import json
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
    'Виділені кошти': 'allocated',
    'Використано коштів субвенції/дотації': 'used',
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
TYPE_RENAME = {'ПРУ': 'Кап.ремонт та реконструкція ПРУ', 'Підземна школа': 'Нове будівництво ПРУ'}
PRECISE = ('файл координат шкіл', 'OpenStreetMap, будинок', 'OpenStreetMap, будівля закладу')


def oblast_short(name):
    """«Вінницька область» → «Вінницька», «м. Київ» → «Київ» — так, як у межах областей."""
    if name.strip() in ('м. Київ', 'м.Київ'):
        return 'Київ'
    return name.replace(' область', '').strip()


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    src = Path(sys.argv[1])
    updated = sys.argv[2] if len(sys.argv) > 2 else date.today().strftime('%d.%m.%Y')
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
        it = {}
        for col, key in COLS.items():
            v = r[idx[col]]
            if isinstance(v, str):
                v = v.strip()
            if isinstance(v, float) and key in ('id', 'students', 'capacity', 'year'):
                v = int(v)
            if isinstance(v, float) and key in ('estimate', 'allocated', 'used'):
                v = round(v, 2)
            if isinstance(v, float) and key in ('lat', 'lon'):
                v = round(v, 6)
            it[key] = v if v != '' else None
        it['type'] = TYPE_RENAME.get(it['type'], it['type'])
        it['oblast'] = oblast_short(it['oblastFull'])
        if it['settlement'] in ('м.Київ', 'м. Київ'):
            it['settlement'] = 'Київ'
        if not str(r[idx['Джерело координат']] or '').startswith(PRECISE):
            it['approx'] = True
        if it['lat'] is None or it['lon'] is None:
            sys.exit(f'немає координат: {it["project"][:80]}')
        items.append(it)

    out = {'updated': updated, 'count': len(items), 'items': items}
    dst = ROOT / 'data' / 'shelters.json'
    dst.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'{dst}: {len(items)} проєктів, {dst.stat().st_size // 1024} КБ')


if __name__ == '__main__':
    main()
