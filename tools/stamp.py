"""Ставить мітку версії в index.html, щоб браузер не змішував нову сторінку зі старими скриптами й даними.

GitHub Pages віддає файли з max-age=600, і браузер може взяти свіжий index.html, а app.js, logic.js чи
shelters.json — зі свого кешу. Тоді сторінка ламається напівдорозі: поля з нової розмітки порожні, цифри старі.
Мітка — перші 10 знаків sha256 від assets/*.js, assets/*.css і data/*.json. Вона йде в `?v=` до стилів і
скриптів і в <meta name="build">, звідки app.js бере її для запитів даних. Запускати після кожної зміни цих
файлів, перед комітом: `python3 tools/stamp.py`. tests/stamp.test.js падає, якщо мітку забули оновити.
"""
import hashlib
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent


def files():
    return sorted([*ROOT.glob('assets/*.js'), *ROOT.glob('assets/*.css'), *ROOT.glob('data/*.json')])


def stamp():
    h = hashlib.sha256()
    for p in files():
        h.update(p.relative_to(ROOT).as_posix().encode() + b'\0' + p.read_bytes() + b'\0')
    return h.hexdigest()[:10]


def main():
    v = stamp()
    idx = ROOT / 'index.html'
    s = idx.read_text(encoding='utf-8')
    s, n1 = re.subn(r'(href|src)="(assets/[\w.-]+\.(?:css|js))(?:\?v=\w+)?"', rf'\1="\2?v={v}"', s)
    s, n2 = re.subn(r'<meta name="build" content="\w*">', f'<meta name="build" content="{v}">', s)
    if n2 == 0:
        s, n2 = re.subn(r'(<meta charset="[^"]+">)', rf'\1\n  <meta name="build" content="{v}">', s, count=1)
    if n1 != 3 or n2 != 1:
        raise SystemExit(f'index.html: очікувалось 3 посилання на assets і одна мітка, знайдено {n1} і {n2}')
    idx.write_text(s, encoding='utf-8')
    print(f'мітка {v}')


if __name__ == '__main__':
    main()
