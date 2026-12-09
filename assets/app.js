// Сторінка карти укриттів: Leaflet-карта, підсумки, діаграми (SVG), перелік і картка проєкту.
// Уся логіка фільтрів і форматів — у logic.js (SL). Тексти з даних вставляються лише через textContent.
(function () {
  'use strict';
  var SL = window.SL;
  var TYPE_VAR = { 'Кап.ремонт та реконструкція ПРУ': '--t1', 'Найпростіше укриття': '--t2', 'Нове будівництво ПРУ': '--t3' };
  var SVGNS = 'http://www.w3.org/2000/svg';
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var darkMQ = window.matchMedia('(prefers-color-scheme: dark)');

  var state = {
    items: [], filtered: [], filters: SL.emptyFilters(), metric: 'count', sel: null,
    sort: { key: 'allocated', dir: -1 }, years: [], oblasts: []
  };
  var map, oblastLayer, pointsLayer, tiles, uaBounds, markers = [], oblastBounds = {};
  var lastOblastFit = null;

  // ---------- дрібні помічники ----------
  function $(id) { return document.getElementById(id); }
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function typeColor(t) { return css(TYPE_VAR[t]) || '#888'; }
  function h(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'style') e.setAttribute('style', attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false) e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function s(tag, attrs, kids) {
    var e = document.createElementNS(SVGNS, tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  }
  function clear(e) { while (e.firstChild) e.removeChild(e.firstChild); return e; }
  function oblastTitle(o) {
    if (o === 'Київ') return 'м. Київ';
    if (o === 'Севастополь') return 'м. Севастополь';
    if (o === 'Автономна Республіка Крим') return o;
    return o + ' область';
  }
  function whereLine(it) {
    var parts = [];
    if (it.settlement && it.settlement !== 'Київ') parts.push(it.settlement);
    if (it.hromada && it.hromada !== 'Київ') parts.push(it.hromada + ' громада');
    parts.push(oblastTitle(it.oblast));
    return parts.join(', ');
  }
  function debounce(fn, ms) { var t; return function () { var a = arguments; clearTimeout(t); t = setTimeout(function () { fn.apply(null, a); }, ms); }; }

  // ---------- підказка (одна на сторінку) ----------
  var tip = $('tip');
  function showTip(node, x, y) {
    clear(tip).appendChild(node);
    tip.hidden = false;
    var w = tip.offsetWidth, hgt = tip.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
    var left = x + 16, top = y + 16;
    if (left + w > vw - 8) left = x - w - 16;
    if (top + hgt > vh - 8) top = y - hgt - 16;
    tip.style.left = Math.max(8, left) + 'px';
    tip.style.top = Math.max(8, top) + 'px';
  }
  function hideTip() { tip.hidden = true; }

  // Вміст підказки рядка діаграми: значення попереду, тип — другорядно, кожен тип і разом.
  function breakdownTip(title, row, metric) {
    var box = h('div', null, [h('div', { 'class': 't-title', text: title })]);
    SL.TYPES.forEach(function (t) {
      var k = h('span', { 'class': 'k' }, [h('i', { style: 'background:' + typeColor(t) }), SL.TYPE_LABEL[t]]);
      box.appendChild(h('div', { 'class': 't-row' }, [k, h('b', { text: SL.fmtMetric(row.byType[t], metric) })]));
    });
    box.appendChild(h('div', { 'class': 't-row t-total' }, [h('span', { 'class': 'k', text: 'Разом' }), h('b', { text: SL.fmtMetric(row.total, metric) })]));
    if (metric !== 'count') box.appendChild(h('div', { 'class': 't-row' }, [h('span', { 'class': 'k', text: 'Проєктів' }), h('b', { text: SL.fmtInt(row.count) })]));
    return box;
  }

  // ---------- старт ----------
  Promise.all([
    fetch('data/shelters.json').then(function (r) { if (!r.ok) throw new Error('shelters.json: ' + r.status); return r.json(); }),
    fetch('data/oblasts.json').then(function (r) { if (!r.ok) throw new Error('oblasts.json: ' + r.status); return r.json(); })
  ]).then(function (res) { init(res[0], res[1]); }).catch(function (e) {
    console.error(e);
    var m = $('map-empty');
    m.textContent = 'Не вдалося завантажити дані карти. Оновіть сторінку.';
    m.hidden = false;
  });

  function init(data, geo) {
    state.items = data.items.map(function (it, n) { it.n = n; return it; });
    $('updated').textContent = data.updated;

    var obl = {}, yrs = {};
    state.items.forEach(function (it) { obl[it.oblast] = 1; yrs[it.year] = 1; });
    state.oblasts = Object.keys(obl).sort(function (a, b) { return a.localeCompare(b, 'uk'); });
    state.years = Object.keys(yrs).map(Number).sort();
    var nObl = state.oblasts.filter(function (o) { return o !== 'Київ'; }).length;
    $('lede').textContent = SL.fmtInt(state.items.length) + ' ' + SL.plural(state.items.length, 'проєкт', 'проєкти', 'проєктів') +
      ' у ' + nObl + ' ' + SL.plural(nObl, 'області', 'областях', 'областях') + (obl['Київ'] ? ' і Києві' : '') +
      ': нове будівництво, реконструкція й капітальний ремонт захисних споруд у школах і закладах професійної освіти, завершені у ' +
      state.years[0] + '–' + state.years[state.years.length - 1] + ' роках.';

    buildControls();
    var st = SL.fromHash(location.hash);
    state.filters = st.filters;
    state.metric = st.metric;
    state.sel = st.sel !== '' && state.items[+st.sel] ? +st.sel : null;

    initMap(geo);
    render({ fit: true });
    if (state.sel !== null) focusPoint(state.items[state.sel], false);

    window.addEventListener('hashchange', function () {
      var cur = SL.toHash(state.filters, { m: state.metric === 'count' ? '' : state.metric, s: state.sel === null ? '' : state.sel });
      if (location.hash === cur) return;
      var st2 = SL.fromHash(location.hash);
      state.filters = st2.filters; state.metric = st2.metric;
      state.sel = st2.sel !== '' && state.items[+st2.sel] ? +st2.sel : null;
      render({ fit: true });
    });
    window.addEventListener('resize', debounce(function () { renderCharts(); }, 150));
    var onScheme = function () { setTiles(); render({}); };
    if (darkMQ.addEventListener) darkMQ.addEventListener('change', onScheme); else darkMQ.addListener(onScheme);
  }

  // ---------- фільтри ----------
  function fillSelect(sel, values, label) {
    values.forEach(function (v) { sel.appendChild(h('option', { value: v, text: label ? label(v) : v })); });
  }

  function buildControls() {
    fillSelect($('f-oblast'), state.oblasts, oblastTitle);
    fillSelect($('f-year'), state.years.map(String));
    fillSelect($('f-funding'), SL.FUNDING);
    fillSelect($('f-kind'), SL.KINDS, function (k) { return SL.KIND_LABEL[k]; });
    fillSelect($('f-risk'), SL.RISKS);

    var chips = $('type-chips');
    SL.TYPES.forEach(function (t) {
      var b = h('button', { type: 'button', 'class': 'chip', 'data-type': t, 'aria-pressed': 'true' },
        [h('span', { 'class': 'dot' }), SL.TYPE_LABEL[t]]);
      b.addEventListener('click', function () {
        var on = state.filters.types.length ? state.filters.types.slice() : SL.TYPES.slice();
        var i = on.indexOf(t);
        if (i >= 0) on.splice(i, 1); else on.push(t);
        if (!on.length || on.length === SL.TYPES.length) on = [];
        state.filters.types = SL.TYPES.filter(function (x) { return on.indexOf(x) >= 0; });
        render({});
      });
      chips.appendChild(b);
    });

    [['f-oblast', 'oblast'], ['f-year', 'year'], ['f-funding', 'funding'], ['f-kind', 'kind'], ['f-risk', 'risk']].forEach(function (p) {
      $(p[0]).addEventListener('change', function (e) { state.filters[p[1]] = e.target.value; render({ fit: p[1] === 'oblast' }); });
    });
    $('f-q').addEventListener('input', debounce(function (e) { state.filters.q = e.target.value.trim(); render({}); }, 180));
    $('reset').addEventListener('click', function () {
      state.filters = SL.emptyFilters(); state.sel = null; render({ fit: true });
    });

    var seg = $('metric');
    Object.keys(SL.METRICS).forEach(function (m) {
      var b = h('button', { type: 'button', role: 'radio', 'data-m': m, 'aria-checked': 'false', text: SL.METRICS[m].label });
      b.addEventListener('click', function () { state.metric = m; render({}); });
      b.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        var keys = Object.keys(SL.METRICS), i = keys.indexOf(state.metric);
        state.metric = keys[(i + (e.key === 'ArrowRight' ? 1 : keys.length - 1)) % keys.length];
        render({});
        seg.querySelector('[data-m="' + state.metric + '"]').focus();
      });
      seg.appendChild(b);
    });

    $('csv').addEventListener('click', function () {
      var blob = new Blob([SL.toCSV(sortedRows(state.filtered))], { type: 'text/csv;charset=utf-8' });
      var a = h('a', { href: URL.createObjectURL(blob), download: 'ukryttia-zaklady-osvity.csv' });
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
    });
  }

  function syncControls() {
    var f = state.filters;
    $('f-oblast').value = f.oblast; $('f-year').value = f.year; $('f-funding').value = f.funding;
    $('f-kind').value = f.kind; $('f-risk').value = f.risk;
    if (document.activeElement !== $('f-q')) $('f-q').value = f.q;
    Array.prototype.forEach.call(document.querySelectorAll('.chip'), function (b) {
      var t = b.getAttribute('data-type');
      b.setAttribute('aria-pressed', !f.types.length || f.types.indexOf(t) >= 0 ? 'true' : 'false');
      b.querySelector('.dot').style.background = typeColor(t);
    });
    Array.prototype.forEach.call(document.querySelectorAll('#metric button'), function (b) {
      var on = b.getAttribute('data-m') === state.metric;
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    });
    $('reset').disabled = !anyFilter();
  }

  function anyFilter(except) {
    var f = state.filters;
    return Object.keys(f).some(function (k) { return k !== except && (k === 'types' ? f.types.length > 0 : !!f[k]); });
  }

  // ---------- головний цикл ----------
  function render(opts) {
    state.filtered = SL.applyFilters(state.items, state.filters);
    if (state.sel !== null && !state.filtered.some(function (it) { return it.n === state.sel; })) state.sel = null;
    syncControls();
    renderTotals();
    renderMap(opts && opts.fit);
    renderCharts();
    renderTable();
    renderDetail();
    var hash = SL.toHash(state.filters, { m: state.metric === 'count' ? '' : state.metric, s: state.sel === null ? '' : state.sel });
    if (location.hash !== hash) history.replaceState(null, '', hash || location.pathname + location.search);
  }

  // ---------- підсумки ----------
  function renderTotals() {
    var t = SL.summarize(state.filtered);
    var scope = state.filters.oblast ? oblastTitle(state.filters.oblast) : 'Уся Україна';
    if (anyFilter('oblast')) scope += ', з урахуванням фільтрів';
    $('scope').textContent = scope;
    var p = SL.fmtMoneyParts(t.allocated);
    var hero = clear($('t-allocated'));
    hero.appendChild(document.createTextNode(p.num + ' '));
    hero.appendChild(h('span', { 'class': 'unit', text: p.unit }));
    $('t-used').textContent = t.allocated > 0
      ? 'Використано ' + SL.fmtMoney(t.used) + ', або ' + SL.fmtPct(t.usedPct) + ' виділеного.'
      : '';
    $('t-count').textContent = SL.fmtInt(t.count);
    $('t-schools').textContent = SL.fmtInt(t.schools);
    $('t-capacity').textContent = SL.fmtInt(t.capacity);
    var ep = SL.fmtMoneyParts(t.estimate), est = clear($('t-estimate'));
    est.appendChild(document.createTextNode(ep.num + ' '));
    est.appendChild(h('span', { 'class': 'unit', text: ep.unit }));
  }

  // ---------- карта ----------
  function initMap(geo) {
    map = L.map('map', { zoomSnap: 0.25, zoomDelta: 0.5, minZoom: 4, maxZoom: 17, wheelPxPerZoomLevel: 90 });
    map.attributionControl.setPrefix(false);
    map.createPane('oblasts').style.zIndex = 350;
    map.createPane('points').style.zIndex = 450;

    oblastLayer = L.geoJSON(geo, {
      pane: 'oblasts',
      style: function (f) { return oblastStyle(f.properties.name, false); },
      onEachFeature: function (f, layer) {
        var name = f.properties.name;
        oblastBounds[name] = layer.getBounds();
        layer.bindTooltip(function () { return oblastTip(name); }, { sticky: true, className: 'pt-tip', direction: 'top', offset: [0, -8] });
        layer.on('mouseover', function () { if (map.getZoom() < 9) layer.setStyle({ fillColor: css('--land-hover') }); });
        layer.on('mouseout', function () { layer.setStyle(oblastStyle(name, false)); });
        layer.on('click', function () {
          if (map.getZoom() >= 9 || state.oblasts.indexOf(name) < 0) return;
          state.filters.oblast = state.filters.oblast === name ? '' : name;
          render({ fit: true });
        });
      }
    }).addTo(map);
    uaBounds = oblastLayer.getBounds();
    map.setMaxBounds(uaBounds.pad(0.35));
    fitMinZoom();
    map.fitBounds(uaBounds, { padding: [12, 12] });
    map.on('resize', fitMinZoom);

    pointsLayer = L.layerGroup().addTo(map);
    markers = state.items.map(function (it) {
      var m = L.circleMarker([it.lat, it.lon], { pane: 'points', radius: SL.radius(it.capacity), weight: 1.5, fillOpacity: 0.92, opacity: 1 });
      m.bindTooltip(function () { return pointTip(it); }, { className: 'pt-tip', direction: 'top', offset: [0, -SL.radius(it.capacity) - 2] });
      m.on('click', function () { select(it.n, false); });
      return m;
    });

    setTiles();
    map.on('zoomend', function () { setTiles(); oblastLayer.setStyle(function (f) { return oblastStyle(f.properties.name, false); }); });
    renderMapLegend();
  }

  // На вузькому екрані вся Україна вміщується лише дрібніше за масштаб 5.
  function fitMinZoom() {
    map.setMinZoom(Math.min(5, Math.floor(map.getBoundsZoom(uaBounds, false, L.point(24, 24)) * 4) / 4));
  }

  // Підложка з вулицями (OpenStreetMap) — лише від масштабу міста; на рівні країни карта складається
  // з наших меж областей. Кольори плиток приглушує CSS (.tiles-osm), у темній темі — інвертує.
  function setTiles() {
    if (!map) return;
    var want = map.getZoom() >= 10;
    if (tiles && !want) { map.removeLayer(tiles); tiles = null; }
    if (want && !tiles) {
      tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, className: 'tiles-osm',
        attribution: '© учасники <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      }).addTo(map);
    }
  }

  function oblastStyle(name, hover) {
    var zoomed = map && map.getZoom() >= 10;
    var sel = state.filters.oblast;
    var fill = sel && sel !== name ? css('--land-dim') : css('--land');
    return {
      fillColor: hover ? css('--land-hover') : fill,
      fillOpacity: zoomed ? 0 : 1,
      color: zoomed ? css('--ink-2') : css('--land-line'),
      weight: zoomed ? 1.2 : (sel === name ? 2 : 1),
      opacity: zoomed ? 0.5 : 1
    };
  }

  function oblastTip(name) {
    var rows = SL.applyFilters(state.items, state.filters, 'oblast').filter(function (it) { return it.oblast === name; });
    var t = SL.summarize(rows);
    var box = h('div', null, [h('b', { text: oblastTitle(name) })]);
    if (!rows.length) box.appendChild(h('span', { text: state.oblasts.indexOf(name) < 0 ? 'Проєктів у базі немає' : 'Немає проєктів за фільтрами' }));
    else {
      box.appendChild(h('span', { text: SL.fmtMetric(t.count, 'count') + ', ' + SL.fmtMoney(t.allocated) + ' виділено' }));
      if (map.getZoom() < 9) box.appendChild(h('div', { style: 'margin-top:4px;color:var(--ink-2)', text: state.filters.oblast === name ? 'Натисніть, щоб повернутися до всієї країни' : 'Натисніть, щоб показати лише цю область' }));
    }
    return box;
  }

  function pointTip(it) {
    return h('div', null, [
      h('b', { text: it.school || it.project }),
      h('span', { text: SL.TYPE_LABEL[it.type] + (it.capacity ? ', ' + SL.fmtMetric(it.capacity, 'capacity') : '') }),
      h('div', { text: 'Виділено ' + SL.fmtMoney(it.allocated) })
    ]);
  }

  function renderMap(fit) {
    oblastLayer.setStyle(function (f) { return oblastStyle(f.properties.name, false); });
    pointsLayer.clearLayers();
    var ring = css('--ring'), selColor = css('--sel');
    // Великі точки — знизу, малі — зверху, обрана — над усіма.
    var list = state.filtered.slice().sort(function (a, b) { return (b.capacity || 0) - (a.capacity || 0); });
    list.forEach(function (it) {
      var m = markers[it.n], on = it.n === state.sel;
      m.setStyle({ fillColor: typeColor(it.type), color: on ? selColor : ring, weight: on ? 3 : 1.5 });
      pointsLayer.addLayer(m);
    });
    if (state.sel !== null) markers[state.sel].bringToFront();
    $('map-empty').hidden = state.filtered.length > 0;

    if (fit) {
      var key = state.filters.oblast || '';
      if (key !== lastOblastFit || !state.filters.oblast) {
        var b = state.filters.oblast && oblastBounds[state.filters.oblast] ? oblastBounds[state.filters.oblast] : uaBounds;
        map.fitBounds(b, { padding: [24, 24], animate: !reduceMotion });
        lastOblastFit = key;
      }
    }
  }

  function renderMapLegend() {
    var box = clear($('map-legend'));
    SL.TYPES.forEach(function (t) {
      box.appendChild(h('div', { 'class': 'row' }, [h('span', { 'class': 'dot', 'data-type': t }), SL.TYPE_LABEL[t]]));
    });
    var sizes = h('div', { 'class': 'sizes' });
    [100, 500, 1500].forEach(function (c) {
      var d = SL.radius(c) * 2;
      sizes.appendChild(h('figure', null, [h('i', { style: 'width:' + d + 'px;height:' + d + 'px' }), h('figcaption', { text: SL.fmtInt(c) })]));
    });
    box.appendChild(sizes);
    box.appendChild(h('div', { 'class': 'cap', text: 'Розмір точки показує кількість місць' }));
    paintLegendDots();
  }
  function paintLegendDots() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-type].dot, .legend i[data-type]'), function (d) {
      d.style.background = typeColor(d.getAttribute('data-type'));
    });
  }

  function focusPoint(it, animate) {
    var z = Math.max(map.getZoom(), 12);
    if (animate && !reduceMotion) map.flyTo([it.lat, it.lon], z, { duration: 0.8 });
    else map.setView([it.lat, it.lon], z);
  }

  // ---------- вибір проєкту ----------
  function select(n, fly) {
    state.sel = state.sel === n && !fly ? null : n;
    render({});
    if (state.sel !== null) {
      if (fly) focusPoint(state.items[n], true);
      scrollRowIntoView();
    }
  }

  function renderDetail() {
    var box = clear($('detail'));
    if (state.sel === null) {
      box.appendChild(h('p', { 'class': 'hint', text: 'Натисніть на точку на карті або на рядок у переліку, щоб побачити подробиці проєкту.' }));
      return;
    }
    var it = state.items[state.sel];
    var close = h('button', { type: 'button', 'class': 'close', text: 'Закрити' });
    close.addEventListener('click', function () { state.sel = null; render({}); });
    box.appendChild(close);
    box.appendChild(h('h3', { text: it.school || 'Заклад' }));
    box.appendChild(h('p', { 'class': 'where', text: whereLine(it) }));
    box.appendChild(h('div', { 'class': 'badge' }, [h('span', { 'class': 'dot', style: 'background:' + typeColor(it.type) }), SL.TYPE_LABEL[it.type]]));
    var rows = [
      ['Рік завершення', it.year],
      ['Місць в укритті', SL.fmtInt(it.capacity)],
      ['Учнів у закладі', SL.fmtInt(it.students)],
      ['Кошторисна вартість', SL.fmtMoneyFull(it.estimate)],
      ['Виділено', SL.fmtMoneyFull(it.allocated)],
      ['Використано', SL.fmtMoneyFull(it.used) + (it.allocated > 0 && it.used !== null ? ' (' + SL.fmtPct(it.used / it.allocated) + ')' : '')],
      ['Фінансування', SL.fundingLabel(it.funding)],
      ['Ризик громади', it.risk || '—'],
      ['Тип закладу', SL.KIND_LABEL[it.kind] || it.kind],
      ['ID закладу (АІКОМ)', it.id]
    ];
    var dl = h('dl');
    rows.forEach(function (r) { dl.appendChild(h('dt', { text: r[0] })); dl.appendChild(h('dd', { text: String(r[1]) })); });
    box.appendChild(h('p', { 'class': 'proj', text: it.project }));
    box.appendChild(dl);
    if (it.approx) box.appendChild(h('p', { 'class': 'approx', text: 'Розташування на карті наближене: точку визначено за вулицею або населеним пунктом.' }));
  }

  // ---------- діаграми ----------
  function renderCharts() {
    var leg = function (fig) {
      var l = clear(fig.querySelector('.legend'));
      SL.TYPES.forEach(function (t) { l.appendChild(h('span', null, [h('i', { 'data-type': t }), SL.TYPE_LABEL[t]])); });
    };
    leg($('chart-year')); leg($('chart-oblast'));
    yearChart(); oblastChart();
    paintLegendDots();
  }

  function roundedEnd(x, y, w, hgt, r, dir) {
    // Прямокутник із заокругленим кінцем даних (dir 'top' або 'right') і прямим кутом біля базової лінії.
    r = Math.max(0, Math.min(r, dir === 'top' ? Math.min(w / 2, hgt) : Math.min(hgt / 2, w)));
    if (dir === 'top') {
      return 'M' + x + ',' + (y + hgt) + 'V' + (y + r) + 'Q' + x + ',' + y + ' ' + (x + r) + ',' + y +
        'H' + (x + w - r) + 'Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) + 'V' + (y + hgt) + 'Z';
    }
    return 'M' + x + ',' + y + 'H' + (x + w - r) + 'Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) +
      'V' + (y + hgt - r) + 'Q' + (x + w) + ',' + (y + hgt) + ' ' + (x + w - r) + ',' + (y + hgt) + 'H' + x + 'Z';
  }

  function attachRowTip(g, title, row, metric) {
    var show = function (e) { showTip(breakdownTip(title, row, metric), e.clientX, e.clientY); };
    g.addEventListener('pointermove', show);
    g.addEventListener('pointerleave', hideTip);
    g.addEventListener('focus', function () { var r = g.getBoundingClientRect(); showTip(breakdownTip(title, row, metric), r.right, r.top); });
    g.addEventListener('blur', hideTip);
  }

  function rowActivate(g, fn) {
    g.addEventListener('click', fn);
    g.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
  }

  function yearChart() {
    var plot = clear($('chart-year').querySelector('.plot'));
    var metric = state.metric;
    var rows = SL.breakdown(SL.applyFilters(state.items, state.filters, 'year'), function (it) { return it.year; }, metric, state.years);
    var W = Math.max(280, plot.clientWidth), H = 280, m = { l: 52, r: 8, t: 24, b: 30 };
    var pw = W - m.l - m.r, ph = H - m.t - m.b;
    var max = Math.max.apply(null, rows.map(function (r) { return r.total; }).concat([0]));
    var ticks = SL.niceTicks(max, 4), top = ticks[ticks.length - 1], k = ph / top;
    var svg = s('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, role: 'img', 'aria-label': 'Розподіл за роком завершення: ' + SL.METRICS[metric].label });
    ticks.forEach(function (v) {
      var y = m.t + ph - v * k;
      if (v > 0) svg.appendChild(s('line', { 'class': 'grid', x1: m.l, x2: W - m.r, y1: y, y2: y }));
      svg.appendChild(s('text', { x: m.l - 8, y: y + 4, 'text-anchor': 'end', text: SL.fmtTick(v, metric) }));
    });
    var band = pw / rows.length, bw = Math.min(24, band * 0.6), gap = 2;
    rows.forEach(function (r, i) {
      var cx = m.l + band * i + band / 2, x = cx - bw / 2;
      var on = String(state.filters.year) === String(r.key);
      var g = s('g', { 'class': 'row' + (on ? ' on' : '') + (state.filters.year && !on ? ' dim' : ''), tabindex: 0, role: 'button',
        'aria-label': r.key + ': ' + SL.fmtMetric(r.total, metric) + '. ' + (on ? 'Показати всі роки' : 'Показати лише цей рік'), 'aria-pressed': on ? 'true' : 'false' });
      g.appendChild(s('rect', { 'class': 'band', x: m.l + band * i + 2, y: m.t - 18, width: band - 4, height: ph + 18, rx: 6 }));
      var y = m.t + ph, segs = SL.TYPES.filter(function (t) { return r.byType[t] > 0; });
      segs.forEach(function (t, j) {
        var hh = r.byType[t] * k, last = j === segs.length - 1;
        var drawH = Math.max(0.5, hh - (j > 0 ? gap : 0));
        var yy = y - hh;
        g.appendChild(s('path', { 'class': 'seg-r', fill: typeColor(t), d: last ? roundedEnd(x, yy, bw, drawH, 4, 'top') : 'M' + x + ',' + yy + 'h' + bw + 'v' + drawH + 'h' + (-bw) + 'Z' }));
        y -= hh;
      });
      g.appendChild(s('text', { 'class': 'val', x: cx, y: m.t + ph - r.total * k - 7, 'text-anchor': 'middle', text: SL.fmtShort(r.total, metric) }));
      g.appendChild(s('text', { 'class': 'lab', x: cx, y: H - 8, 'text-anchor': 'middle', text: String(r.key) }));
      attachRowTip(g, String(r.key), r, metric);
      rowActivate(g, function () { hideTip(); state.filters.year = on ? '' : String(r.key); render({}); });
      svg.appendChild(g);
    });
    svg.appendChild(s('line', { 'class': 'base', x1: m.l, x2: W - m.r, y1: m.t + ph, y2: m.t + ph }));
    plot.appendChild(svg);
  }

  function oblastChart() {
    var plot = clear($('chart-oblast').querySelector('.plot'));
    var metric = state.metric;
    var rows = SL.breakdown(SL.applyFilters(state.items, state.filters, 'oblast'), function (it) { return it.oblast; }, metric, state.oblasts);
    rows.sort(function (a, b) { return b.total - a.total || a.key.localeCompare(b.key, 'uk'); });
    var W = Math.max(300, plot.clientWidth), rh = 26, bh = 14;
    var labW = W < 480 ? 118 : 150;
    var m = { l: labW, r: 64, t: 6, b: 26 };
    var H = m.t + rows.length * rh + m.b, pw = W - m.l - m.r;
    var max = Math.max.apply(null, rows.map(function (r) { return r.total; }).concat([0]));
    var ticks = SL.niceTicks(max, W < 480 ? 3 : 5), top = ticks[ticks.length - 1], k = pw / top;
    var svg = s('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, role: 'img', 'aria-label': 'Розподіл за областями: ' + SL.METRICS[metric].label });
    ticks.forEach(function (v) {
      var x = m.l + v * k;
      if (v > 0) svg.appendChild(s('line', { 'class': 'grid', x1: x, x2: x, y1: m.t, y2: H - m.b }));
      svg.appendChild(s('text', { x: x, y: H - 8, 'text-anchor': 'middle', text: SL.fmtTick(v, metric) }));
    });
    rows.forEach(function (r, i) {
      var y0 = m.t + i * rh, yb = y0 + (rh - bh) / 2;
      var on = state.filters.oblast === r.key;
      var g = s('g', { 'class': 'row' + (on ? ' on' : '') + (state.filters.oblast && !on ? ' dim' : ''), tabindex: 0, role: 'button',
        'aria-label': oblastTitle(r.key) + ': ' + SL.fmtMetric(r.total, metric) + '. ' + (on ? 'Показати всю країну' : 'Показати лише цю область'), 'aria-pressed': on ? 'true' : 'false' });
      g.appendChild(s('rect', { 'class': 'band', x: 0, y: y0 + 1, width: W, height: rh - 2, rx: 6 }));
      g.appendChild(s('text', { 'class': 'lab', x: m.l - 10, y: y0 + rh / 2 + 4.5, 'text-anchor': 'end', text: r.key === 'Київ' ? 'м. Київ' : r.key }));
      var x = m.l, segs = SL.TYPES.filter(function (t) { return r.byType[t] > 0; });
      segs.forEach(function (t, j) {
        var ww = r.byType[t] * k, last = j === segs.length - 1;
        var drawW = Math.max(0.5, ww - (j > 0 ? 2 : 0)), xx = x + (j > 0 ? 2 : 0);
        g.appendChild(s('path', { 'class': 'seg-r', fill: typeColor(t), d: last ? roundedEnd(xx, yb, drawW, bh, 4, 'right') : 'M' + xx + ',' + yb + 'h' + drawW + 'v' + bh + 'h' + (-drawW) + 'Z' }));
        x += ww;
      });
      g.appendChild(s('text', { 'class': 'val', x: m.l + r.total * k + 6, y: y0 + rh / 2 + 4.5, text: SL.fmtShort(r.total, metric) }));
      attachRowTip(g, oblastTitle(r.key), r, metric);
      rowActivate(g, function () { hideTip(); state.filters.oblast = on ? '' : r.key; render({ fit: true }); });
      svg.appendChild(g);
    });
    svg.appendChild(s('line', { 'class': 'base', x1: m.l, x2: m.l, y1: m.t, y2: H - m.b }));
    plot.appendChild(svg);
  }

  // ---------- перелік ----------
  var COLS = [
    { key: 'school', label: 'Заклад' },
    { key: 'oblast', label: 'Область' },
    { key: 'type', label: 'Тип укриття' },
    { key: 'year', label: 'Рік', num: true },
    { key: 'capacity', label: 'Місць', num: true },
    { key: 'students', label: 'Учнів', num: true },
    { key: 'allocated', label: 'Виділено, грн', num: true },
    { key: 'used', label: 'Використано, грн', num: true }
  ];

  function sortedRows(list) {
    var k = state.sort.key, d = state.sort.dir;
    return list.slice().sort(function (a, b) {
      var x = a[k], y = b[k];
      var xn = x === null || x === undefined, yn = y === null || y === undefined;
      if (xn || yn) return xn && yn ? 0 : (xn ? 1 : -1);   // порожні — завжди в кінці
      if (typeof x === 'string') return d * x.localeCompare(y, 'uk');
      return d * (x - y);
    });
  }

  function renderTable() {
    var thead = clear($('table').tHead), tbody = clear($('table').tBodies[0]);
    var tr = h('tr');
    COLS.forEach(function (c) {
      var active = state.sort.key === c.key;
      var th = h('th', { scope: 'col', 'class': c.num ? 'num' : null, 'aria-sort': active ? (state.sort.dir > 0 ? 'ascending' : 'descending') : null });
      var b = h('button', { type: 'button', text: c.label });
      b.addEventListener('click', function () {
        if (state.sort.key === c.key) state.sort.dir = -state.sort.dir;
        else { state.sort.key = c.key; state.sort.dir = c.num ? -1 : 1; }
        renderTable();
      });
      th.appendChild(b); tr.appendChild(th);
    });
    thead.appendChild(tr);

    var rows = sortedRows(state.filtered);
    $('list-count').textContent = rows.length === state.items.length
      ? 'Усі ' + SL.fmtInt(rows.length) + ' ' + SL.plural(rows.length, 'проєкт', 'проєкти', 'проєктів')
      : 'Показано ' + SL.fmtInt(rows.length) + ' з ' + SL.fmtInt(state.items.length);
    $('csv').disabled = !rows.length;
    if (!rows.length) {
      tbody.appendChild(h('tr', { 'class': 'empty-row' }, [h('td', { colspan: COLS.length, text: 'Жоден проєкт не відповідає фільтрам. Змініть або скиньте фільтри.' })]));
      return;
    }
    var frag = document.createDocumentFragment();
    rows.forEach(function (it) {
      var r = h('tr', { tabindex: 0, 'data-n': it.n, 'aria-selected': it.n === state.sel ? 'true' : 'false' });
      r.appendChild(h('td', { 'class': 'school' }, [it.school || '—', h('span', { 'class': 'sub', text: whereLine(it).replace(/, [^,]+ область$|, м\. Київ$/, '') })]));
      r.appendChild(h('td', { text: it.oblast === 'Київ' ? 'м. Київ' : it.oblast }));
      r.appendChild(h('td', null, [h('span', { 'class': 'tdot', style: 'background:' + typeColor(it.type) }), SL.TYPE_LABEL[it.type]]));
      r.appendChild(h('td', { 'class': 'num', text: String(it.year) }));
      r.appendChild(h('td', { 'class': 'num', text: SL.fmtInt(it.capacity) }));
      r.appendChild(h('td', { 'class': 'num', text: SL.fmtInt(it.students) }));
      r.appendChild(h('td', { 'class': 'num', text: SL.fmtInt(it.allocated) }));
      r.appendChild(h('td', { 'class': 'num', text: SL.fmtInt(it.used) }));
      frag.appendChild(r);
    });
    tbody.appendChild(frag);
  }

  // Делегування: один обробник на весь перелік.
  $('table').tBodies[0].addEventListener('click', function (e) {
    var r = e.target.closest('tr[data-n]');
    if (r) select(+r.getAttribute('data-n'), true);
  });
  $('table').tBodies[0].addEventListener('keydown', function (e) {
    var r = e.target.closest('tr[data-n]');
    if (!r) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(+r.getAttribute('data-n'), true); restoreRowFocus(); }
    if (e.key === 'ArrowDown' && r.nextElementSibling) { e.preventDefault(); r.nextElementSibling.focus(); }
    if (e.key === 'ArrowUp' && r.previousElementSibling) { e.preventDefault(); r.previousElementSibling.focus(); }
  });
  function restoreRowFocus() {
    var r = document.querySelector('#table tr[data-n="' + state.sel + '"]');
    if (r) r.focus({ preventScroll: true });
  }

  // Прокрутити лише контейнер переліку, не всю сторінку.
  function scrollRowIntoView() {
    var wrap = document.querySelector('.table-wrap');
    var r = wrap.querySelector('tr[data-n="' + state.sel + '"]');
    if (!r) return;
    var head = wrap.querySelector('thead').offsetHeight;
    var top = r.offsetTop - head, bottom = r.offsetTop + r.offsetHeight;
    if (top < wrap.scrollTop) wrap.scrollTop = top - 8;
    else if (bottom > wrap.scrollTop + wrap.clientHeight) wrap.scrollTop = bottom - wrap.clientHeight + 8;
  }
})();
