// Чиста логіка карти укриттів: фільтри, зведення, формати, стан в адресі, CSV.
// Без DOM: однаково працює в браузері (window.SL) і в node (тести).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SL = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Порядок типів фіксований: від нього залежать кольори (палітра перевірена саме в цьому порядку).
  var TYPES = ['Кап.ремонт та реконструкція ПРУ', 'Найпростіше укриття', 'Нове будівництво ПРУ'];
  var TYPE_LABEL = {};
  TYPES.forEach(function (t) { TYPE_LABEL[t] = t; });
  var RISKS = ['Задовільний', 'Помірний', 'Високий', 'Дуже високий', 'Непереборний'];
  var FUNDING = ['Субвенція', 'Дотація', 'Дотація і субвенція'];
  var KINDS = ['ЗЗСО', 'ПТО/ФПО'];
  var KIND_LABEL = { 'ЗЗСО': 'Загальна середня освіта', 'ПТО/ФПО': 'Професійна (фахова) освіта' };
  var METRICS = {
    count: { label: 'Кількість проєктів', value: function () { return 1; } },
    allocated: { label: 'Виділено коштів', value: function (it) { return it.allocated || 0; } },
    capacity: { label: 'Місць в укриттях', value: function (it) { return it.capacity || 0; } }
  };

  function fundingGroup(raw) {
    var s = String(raw || '').toLowerCase();
    var d = s.indexOf('дотац') >= 0, sub = s.indexOf('субвенц') >= 0;
    if (d && sub) return 'Дотація і субвенція';
    if (d) return 'Дотація';
    return 'Субвенція';
  }

  // «Субвенція23/24» → «Субвенція 2023, 2024»; «Дотація/субвенція23» → «Дотація і субвенція 2023».
  function fundingLabel(raw) {
    var years = (String(raw || '').match(/\d{2}/g) || []).map(function (y) { return '20' + y; });
    var g = fundingGroup(raw);
    return years.length ? g + ' ' + years.join(', ') : g;
  }

  function norm(s) {
    return String(s === null || s === undefined ? '' : s)
      .toLowerCase().replace(/[’'ʼ`]/g, "'").replace(/\s+/g, ' ').trim();
  }

  function emptyFilters() {
    return { oblast: '', types: [], year: '', funding: '', kind: '', risk: '', q: '' };
  }

  function matches(it, f, skip) {
    if (f.oblast && skip !== 'oblast' && it.oblast !== f.oblast) return false;
    if (f.types && f.types.length && skip !== 'types' && f.types.indexOf(it.type) < 0) return false;
    if (f.year && skip !== 'year' && String(it.year) !== String(f.year)) return false;
    if (f.funding && fundingGroup(it.funding) !== f.funding) return false;
    if (f.kind && it.kind !== f.kind) return false;
    if (f.risk && it.risk !== f.risk) return false;
    if (f.q) {
      var hay = norm([it.school, it.project, it.hromada, it.settlement, it.oblast, it.id].join(' '));
      var words = norm(f.q).split(' ');
      for (var i = 0; i < words.length; i++) if (words[i] && hay.indexOf(words[i]) < 0) return false;
    }
    return true;
  }

  // skip — назва фільтра, який не застосовувати (щоб, наприклад, діаграма областей показувала всі області).
  function applyFilters(items, f, skip) {
    return items.filter(function (it) { return matches(it, f, skip); });
  }

  function summarize(items) {
    var s = { count: items.length, schools: 0, capacity: 0, students: 0, estimate: 0, allocated: 0, used: 0, usedPct: null };
    var ids = {};
    items.forEach(function (it) {
      ids[it.id] = 1;
      s.capacity += it.capacity || 0;
      s.students += it.students || 0;
      s.estimate += it.estimate || 0;
      s.allocated += it.allocated || 0;
      s.used += it.used || 0;
    });
    s.schools = Object.keys(ids).length;
    s.usedPct = s.allocated > 0 ? s.used / s.allocated : null;
    return s;
  }

  // Матриця «ключ × тип»: [{key, total, byType: {тип: значення}, count}] у порядку keys
  // (або за спаданням total, якщо keys не задано).
  function breakdown(items, keyFn, metric, keys) {
    var m = METRICS[metric] || METRICS.count;
    var map = {};
    items.forEach(function (it) {
      var k = keyFn(it);
      if (!map[k]) {
        map[k] = { key: k, total: 0, count: 0, byType: {} };
        TYPES.forEach(function (t) { map[k].byType[t] = 0; });
      }
      var v = m.value(it);
      map[k].total += v;
      map[k].count += 1;
      if (map[k].byType[it.type] !== undefined) map[k].byType[it.type] += v;
    });
    if (keys) {
      return keys.map(function (k) {
        if (map[k]) return map[k];
        var e = { key: k, total: 0, count: 0, byType: {} };
        TYPES.forEach(function (t) { e.byType[t] = 0; });
        return e;
      });
    }
    return Object.keys(map).map(function (k) { return map[k]; })
      .sort(function (a, b) { return b.total - a.total || String(a.key).localeCompare(String(b.key), 'uk'); });
  }

  // ---------- формати (українська локаль: пробіл між розрядами, кома в дробах) ----------
  var nf0 = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 0 });
  var nf1 = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  var nf2 = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function fmtInt(v) { return v === null || v === undefined ? '—' : nf0.format(v); }

  function fmtMoney(v) {
    if (v === null || v === undefined) return '—';
    var a = Math.abs(v);
    if (a >= 1e9) return nf2.format(v / 1e9) + ' млрд грн';
    if (a >= 1e6) return nf1.format(v / 1e6) + ' млн грн';
    if (a >= 1e3) return nf0.format(v / 1e3) + ' тис. грн';
    return nf0.format(v) + ' грн';
  }

  // Для великої цифри: число окремо від одиниці («8,48» + «млрд грн»).
  function fmtMoneyParts(v) {
    var s = fmtMoney(v), m = /^(-?[\d\s\u00a0\u202f,]+)\s(.+)$/.exec(s);
    return m ? { num: m[1].trim(), unit: m[2] } : { num: s, unit: '' };
  }

  // Короткий підпис значення на діаграмі: «1,2 млрд», «350 млн», «12 тис.», «245».
  function fmtShort(v, metric) {
    if (metric === 'allocated') {
      if (v >= 1e9) return trimZero(nf1.format(v / 1e9)) + ' млрд';
      if (v >= 1e6) return nf0.format(v / 1e6) + ' млн';
      if (v >= 1e3) return nf0.format(v / 1e3) + ' тис.';
      return nf0.format(v);
    }
    if (v >= 1e5) return nf0.format(v / 1e3) + ' тис.';
    return nf0.format(v);
  }

  function fmtMoneyFull(v) { return v === null || v === undefined ? '—' : nf0.format(Math.round(v)) + ' грн'; }

  // Короткі підписи осі: 0, 500 млн, 1 млрд; для лічильників — 1 000 / 10 тис.
  function fmtTick(v, metric) {
    if (metric === 'allocated') {
      if (v === 0) return '0';
      if (v >= 1e9) return trimZero(nf1.format(v / 1e9)) + ' млрд';
      if (v >= 1e6) return nf0.format(v / 1e6) + ' млн';
      return nf0.format(v / 1e3) + ' тис.';
    }
    if (v >= 10000) return nf0.format(v / 1000) + ' тис.';
    return nf0.format(v);
  }

  function trimZero(s) { return s.replace(/,0$/, ''); }

  function fmtMetric(v, metric) {
    if (metric === 'allocated') return fmtMoney(v);
    if (metric === 'capacity') return fmtInt(v) + ' ' + plural(v, 'місце', 'місця', 'місць');
    return fmtInt(v) + ' ' + plural(v, 'проєкт', 'проєкти', 'проєктів');
  }

  function fmtPct(p) { return p === null || p === undefined ? '—' : nf0.format(Math.round(p * 100)) + '%'; }

  function plural(n, one, few, many) {
    n = Math.abs(Math.round(n)) % 100;
    var n1 = n % 10;
    if (n > 10 && n < 20) return many;
    if (n1 > 1 && n1 < 5) return few;
    if (n1 === 1) return one;
    return many;
  }

  // «Рівні» поділки осі від нуля: 1, 2, 2.5, 5 × 10^k, щоб вийшло ~ticks поділок.
  function niceTicks(max, ticks) {
    ticks = ticks || 4;
    if (!(max > 0)) return [0, 1];
    var raw = max / ticks, pow = Math.pow(10, Math.floor(Math.log10(raw))), steps = [1, 2, 2.5, 5, 10];
    var step = pow * 10;
    for (var i = 0; i < steps.length; i++) if (steps[i] * pow >= raw) { step = steps[i] * pow; break; }
    var out = [];
    for (var v = 0; v < max + step * 0.999; v += step) out.push(Math.round(v * 1e6) / 1e6);
    if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
    return out;
  }

  // ---------- стан в адресі ----------
  var HASH_KEYS = { oblast: 'ob', year: 'y', funding: 'f', kind: 'k', risk: 'r', q: 'q' };

  function toHash(f, extra) {
    var p = new URLSearchParams();
    Object.keys(HASH_KEYS).forEach(function (k) { if (f[k]) p.set(HASH_KEYS[k], f[k]); });
    if (f.types && f.types.length) p.set('t', f.types.join('|'));
    if (extra) Object.keys(extra).forEach(function (k) { if (extra[k] !== '' && extra[k] !== null && extra[k] !== undefined) p.set(k, extra[k]); });
    var s = p.toString();
    return s ? '#' + s : '';
  }

  function fromHash(hash) {
    var p = new URLSearchParams(String(hash || '').replace(/^#/, ''));
    var f = emptyFilters();
    Object.keys(HASH_KEYS).forEach(function (k) { f[k] = p.get(HASH_KEYS[k]) || ''; });
    var t = p.get('t');
    f.types = t ? t.split('|').filter(function (x) { return TYPES.indexOf(x) >= 0; }) : [];
    return { filters: f, metric: METRICS[p.get('m')] ? p.get('m') : 'count', sel: p.get('s') || '' };
  }

  // ---------- CSV (крапка з комою й кома в дробах — так його без питань відкриває Excel з українською локаллю) ----------
  var CSV_COLS = [
    ['Заклад', 'school'], ['Назва проєкту', 'project'], ['Область', 'oblastFull'], ['Громада', 'hromada'],
    ['Населений пункт', 'settlement'], ['ID закладу (АІКОМ)', 'id'], ['Тип закладу', 'kind'],
    ['Тип укриття', 'type'], ['Рік завершення', 'year'], ['Місць в укритті', 'capacity'],
    ['Кількість учнів', 'students'], ['Кошторисна вартість, грн', 'estimate'], ['Виділено, грн', 'allocated'],
    ['Використано, грн', 'used'], ['Фінансування', 'funding'], ['Рівень ризику громади', 'risk'],
    ['Широта', 'lat'], ['Довгота', 'lon']
  ];

  function csvCell(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return String(v).replace('.', ',');
    var s = String(v);
    return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCSV(items) {
    var lines = [CSV_COLS.map(function (c) { return c[0]; }).join(';')];
    items.forEach(function (it) {
      lines.push(CSV_COLS.map(function (c) { return csvCell(it[c[1]]); }).join(';'));
    });
    return '﻿' + lines.join('\r\n') + '\r\n';
  }

  function radius(capacity) {
    if (!(capacity > 0)) return 4;
    return Math.max(4, Math.min(17, 2.5 + Math.sqrt(capacity) / 2.6));
  }

  // ---------- громади ----------
  // Яка громада (полігон з меж громад) містить точку. Межі — GeoJSON, координати [довгота, широта].
  // Повертає масив кодів громад у порядку точок; null — точка поза всіма громадами.
  function inRing(x, y, ring) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function inPolygon(x, y, rings) {
    if (!inRing(x, y, rings[0])) return false;
    for (var k = 1; k < rings.length; k++) if (inRing(x, y, rings[k])) return false;
    return true;
  }
  function locate(points, features) {
    var idx = features.map(function (f) {
      var g = f.geometry, polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
      var b = [Infinity, Infinity, -Infinity, -Infinity];
      polys.forEach(function (p) {
        p[0].forEach(function (c) {
          if (c[0] < b[0]) b[0] = c[0]; if (c[1] < b[1]) b[1] = c[1];
          if (c[0] > b[2]) b[2] = c[0]; if (c[1] > b[3]) b[3] = c[1];
        });
      });
      return { code: f.properties.c, polys: polys, b: b };
    });
    return points.map(function (pt) {
      var x = pt.lon, y = pt.lat, i, k, e;
      for (i = 0; i < idx.length; i++) {
        e = idx[i];
        if (x < e.b[0] || x > e.b[2] || y < e.b[1] || y > e.b[3]) continue;
        for (k = 0; k < e.polys.length; k++) if (inPolygon(x, y, e.polys[k])) return e.code;
      }
      // Сусідні громади в джерелі не мають спільних вершин, і між ними бувають щілини в кілька метрів:
      // точка в такій щілині дістається найближчій громаді, якщо та ближче за NEAR.
      var best = null, bestD = NEAR, kx = Math.cos(y * Math.PI / 180);
      for (i = 0; i < idx.length; i++) {
        e = idx[i];
        if (x < e.b[0] - NEAR || x > e.b[2] + NEAR || y < e.b[1] - NEAR || y > e.b[3] + NEAR) continue;
        for (k = 0; k < e.polys.length; k++) {
          var d = ringDist(x * kx, y, e.polys[k][0], kx);
          if (d < bestD) { bestD = d; best = e.code; }
        }
      }
      return best;
    });
  }
  var NEAR = 0.005; // градуси широти, ≈ 550 м
  function ringDist(px, py, ring, kx) {
    var m = Infinity;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var ax = ring[j][0] * kx, ay = ring[j][1], bx = ring[i][0] * kx, by = ring[i][1];
      var dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
      var t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
      var ex = ax + t * dx - px, ey = ay + t * dy - py, d = Math.sqrt(ex * ex + ey * ey);
      if (d < m) m = d;
    }
    return m;
  }

  return {
    TYPES: TYPES, TYPE_LABEL: TYPE_LABEL, RISKS: RISKS, FUNDING: FUNDING, KINDS: KINDS, KIND_LABEL: KIND_LABEL,
    METRICS: METRICS, fundingGroup: fundingGroup, fundingLabel: fundingLabel, norm: norm,
    emptyFilters: emptyFilters, applyFilters: applyFilters, summarize: summarize, breakdown: breakdown,
    fmtInt: fmtInt, fmtMoney: fmtMoney, fmtMoneyParts: fmtMoneyParts, fmtShort: fmtShort, fmtMoneyFull: fmtMoneyFull, fmtTick: fmtTick, fmtMetric: fmtMetric,
    fmtPct: fmtPct, plural: plural, niceTicks: niceTicks, toHash: toHash, fromHash: fromHash, toCSV: toCSV,
    radius: radius, locate: locate
  };
});
