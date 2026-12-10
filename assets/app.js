// Сторінка карти укриттів: Leaflet-карта, підсумки, діаграми (SVG), перелік і картка проєкту.
// Уся логіка фільтрів і форматів — у logic.js (SL). Тексти з даних вставляються лише через textContent.
(function () {
  'use strict';
  var SL = window.SL;
  var TYPE_VAR = { 'Кап.ремонт та реконструкція ПРУ': '--t1', 'Найпростіше укриття': '--t2', 'Нове будівництво ПРУ': '--t3' };
  // Дані тягнуться з міткою версії сторінки (tools/stamp.py), щоб не змішати нову сторінку зі старим кешем.
  var BUILD = (document.querySelector('meta[name="build"]') || {}).content || '';
  function dataUrl(name) { return 'data/' + name + (BUILD ? '?v=' + BUILD : ''); }
  var SVGNS = 'http://www.w3.org/2000/svg';
  // Молоточок — знак проєкту на стадії будівництва (стала розмітка, без даних).
  var HAMMER = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g transform="rotate(45 12 12)">' +
    '<rect x="10.4" y="9.5" width="3.2" height="12.5" rx="1.6"/>' +
    '<path d="M6.5 3.2h9.4l3 2.3v3.4a1.1 1.1 0 0 1-1.1 1.1H6.5A1.6 1.6 0 0 1 4.9 8.4V4.8a1.6 1.6 0 0 1 1.6-1.6z"/></g></svg>';
  var BUILD_MIN_D = 20;   // менше молоточок не читається
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var darkMQ = window.matchMedia('(prefers-color-scheme: dark)');

  var state = {
    items: [], filtered: [], filters: SL.emptyFilters(), metric: 'count', sel: null,
    sort: { key: 'estimate', dir: -1 }, years: [], oblasts: [], hromadas: {}, nBuild: 0
  };
  var map, tiles, uaBounds, markers = [], oblastBounds = {};
  var oblastFill = null, oblastLines = null, hromadaLayer = null, cluster = null, clusterKey = null, hover = null;
  var hromadaInfo = {}, hromadasByOblast = {}, oblastName = {}, hromadaOptsFor = null;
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
    if (row.build > 0 && row.build < row.total) box.appendChild(buildRow(SL.fmtMetric(row.build, metric)));
    if (metric !== 'count') box.appendChild(h('div', { 'class': 't-row' }, [h('span', { 'class': 'k', text: 'Проєктів' }), h('b', { text: SL.fmtInt(row.count) })]));
    return box;
  }

  // Значок «на стадії будівництва»: кільце з молоточком (колір — тип укриття або нейтральний).
  function buildKey(color, extra) {
    var e = h('span', { 'class': 'pt-key b' + (extra ? ' ' + extra : ''), style: color ? '--c:' + color : null });
    e.innerHTML = HAMMER;
    return e;
  }
  // Рядок підказки «з них на стадії будівництва» зі значком, як у легенді.
  function buildRow(text) {
    return h('div', { 'class': 't-row' }, [h('span', { 'class': 'k' }, [buildKey(), 'з них на стадії будівництва']), h('b', { text: text })]);
  }

  // ---------- старт ----------
  Promise.all([
    fetch(dataUrl('shelters.json')).then(function (r) { if (!r.ok) throw new Error('shelters.json: ' + r.status); return r.json(); }),
    fetch(dataUrl('oblasts.json')).then(function (r) { if (!r.ok) throw new Error('oblasts.json: ' + r.status); return r.json(); })
  ]).then(function (res) { init(res[0], res[1]); }).catch(function (e) {
    console.error(e);
    var m = $('map-empty');
    m.textContent = 'Не вдалося завантажити дані карти. Оновіть сторінку.';
    m.hidden = false;
  });

  function init(data, geo) {
    state.hromadas = data.hromadas || {};
    state.items = data.items.map(function (it, n) {
      it.n = n;
      var hh = state.hromadas[it.hc];
      if (hh && hh.was) it.hn = hh.n; // нова назва перейменованої громади — щоб і її знаходив пошук
      return it;
    });

    var obl = {}, yrs = {};
    state.items.forEach(function (it) {
      obl[it.oblast] = 1;
      if (it.year) yrs[it.year] = 1;
      if (SL.stageOf(it) === 'build') state.nBuild += 1;
    });
    var nDone = state.items.length - state.nBuild;
    state.oblasts = Object.keys(obl).sort(function (a, b) { return a.localeCompare(b, 'uk'); });
    state.years = Object.keys(yrs).map(Number).sort();
    var nObl = state.oblasts.filter(function (o) { return o !== 'Київ'; }).length;
    $('lede').textContent = SL.fmtInt(state.items.length) + ' ' + SL.plural(state.items.length, 'проєкт', 'проєкти', 'проєктів') +
      ' у ' + nObl + ' ' + SL.plural(nObl, 'області', 'областях', 'областях') + (obl['Київ'] ? ' і Києві' : '') +
      ': нове будівництво, реконструкція й капітальний ремонт захисних споруд у школах і закладах професійної освіти. ' +
      SL.fmtInt(nDone) + ' завершено у ' + state.years[0] + '–' + state.years[state.years.length - 1] + ' роках' +
      (state.nBuild ? ', ' + SL.fmtInt(state.nBuild) + ' — на стадії будівництва' : '') + '.';

    buildControls();
    var st = SL.fromHash(location.hash);
    state.filters = st.filters;
    state.metric = st.metric;
    state.sel = st.sel !== '' && state.items[+st.sel] ? +st.sel : null;

    initMap(geo);
    render({ fit: true });
    if (state.sel !== null) focusPoint(state.items[state.sel], false);
    fetch(dataUrl('hromadas.json'))
      .then(function (r) { if (!r.ok) throw new Error('hromadas.json: ' + r.status); return r.json(); })
      .then(addHromadas)
      .catch(function () { /* без меж громад карта лишається з областями */ });

    window.addEventListener('hashchange', function () {
      var cur = SL.toHash(state.filters, { m: state.metric === 'count' ? '' : state.metric, s: state.sel === null ? '' : state.sel });
      if (location.hash === cur) return;
      var st2 = SL.fromHash(location.hash);
      state.filters = st2.filters; state.metric = st2.metric;
      state.sel = st2.sel !== '' && state.items[+st2.sel] ? +st2.sel : null;
      render({ fit: true });
    });
    window.addEventListener('resize', debounce(function () { renderCharts(); }, 150));
    var onScheme = function () { readPalette(); setTiles(); render({}); };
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

    // Стадія: «Усі проєкти» / «Завершені» / «На стадії будівництва» — радіокнопки, стрілки перемикають.
    var stageSeg = $('f-stage'), stageKeys = [''].concat(SL.STAGES);
    stageKeys.forEach(function (k) {
      var b = h('button', { type: 'button', role: 'radio', 'data-st': k, 'aria-checked': 'false', text: k ? SL.STAGE_LABEL[k] : 'Усі проєкти' });
      b.addEventListener('click', function () { setStage(k); render({}); });
      b.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        var i = stageKeys.indexOf(state.filters.stage);
        setStage(stageKeys[(i + (e.key === 'ArrowRight' ? 1 : stageKeys.length - 1)) % stageKeys.length]);
        render({});
        stageSeg.querySelector('[data-st="' + state.filters.stage + '"]').focus();
      });
      stageSeg.appendChild(b);
    });
    $('f-stage-fld').hidden = !state.nBuild;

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

    $('f-oblast').addEventListener('change', function (e) { setOblast(e.target.value); render({ fit: true }); });
    $('f-hromada').addEventListener('change', function (e) { state.filters.hromada = e.target.value; render({ fit: true }); });
    [['f-year', 'year'], ['f-funding', 'funding'], ['f-kind', 'kind'], ['f-risk', 'risk']].forEach(function (p) {
      $(p[0]).addEventListener('change', function (e) { state.filters[p[1]] = e.target.value; render({}); });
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

  // Громади з проєктами: обраної області або всі, згруповані за областями. Перейменовані — під новою
  // назвою, у дужках — як у базі.
  function hromadaLabel(c) {
    var x = state.hromadas[c];
    return hromadaName(x.n) + (x.was ? ' (' + x.was.join(', ') + ')' : '');
  }
  function fillHromadaSelect() {
    var key = state.filters.oblast || '*';
    if (hromadaOptsFor === key) return;
    hromadaOptsFor = key;
    var sel = $('f-hromada');
    while (sel.options.length > 1) sel.remove(1);
    Array.prototype.slice.call(sel.querySelectorAll('optgroup')).forEach(function (g) { g.remove(); });
    var codes = Object.keys(state.hromadas).sort(function (a, b) { return state.hromadas[a].n.localeCompare(state.hromadas[b].n, 'uk'); });
    if (state.filters.oblast) {
      fillSelect(sel, codes.filter(function (c) { return state.hromadas[c].o === state.filters.oblast; }), hromadaLabel);
    } else {
      state.oblasts.forEach(function (o) {
        var g = h('optgroup', { label: oblastTitle(o) });
        fillSelect(g, codes.filter(function (c) { return state.hromadas[c].o === o; }), hromadaLabel);
        if (g.children.length) sel.appendChild(g);
      });
    }
  }

  function syncControls() {
    var f = state.filters;
    fillHromadaSelect();
    $('f-hromada').value = f.hromada;
    $('f-oblast').value = f.oblast; $('f-year').value = f.year; $('f-funding').value = f.funding;
    $('f-year').disabled = f.stage === 'build'; // у тих, що будуються, року завершення ще немає
    Array.prototype.forEach.call(document.querySelectorAll('#f-stage button'), function (b) {
      var on = b.getAttribute('data-st') === f.stage;
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    });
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

  // «На стадії будівництва» знімає рік завершення: у цих проєктів його ще немає.
  function setStage(v) {
    state.filters.stage = v;
    if (v === 'build') state.filters.year = '';
  }

  // Область змінили — громада іншої області (або «усі області») знімається.
  function setOblast(v) {
    var hh = state.hromadas[state.filters.hromada];
    state.filters.oblast = v;
    if (hh && hh.o !== v) state.filters.hromada = '';
  }

  function anyFilter(except) {
    var f = state.filters, ex = [].concat(except || []);
    return Object.keys(f).some(function (k) { return ex.indexOf(k) < 0 && (k === 'types' ? f.types.length > 0 : !!f[k]); });
  }

  // ---------- головний цикл ----------
  function render(opts) {
    // Обрана громада тягне за собою свою область; невідома (старе посилання) чи з іншої області — знімається.
    var hf = state.filters.hromada, hh = state.hromadas[hf];
    if (hf && !hh) state.filters.hromada = '';
    else if (hh && !state.filters.oblast) state.filters.oblast = hh.o;
    else if (hh && hh.o !== state.filters.oblast) state.filters.hromada = '';
    if (state.filters.stage === 'build') state.filters.year = '';   // так могло прийти зі старого посилання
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
    var hs = state.hromadas[state.filters.hromada];
    var scope = hs ? hromadaName(hs.n) + (/^(Київ|Севастополь)$/.test(hs.o) ? '' : ', ' + oblastTitle(hs.o))
      : state.filters.oblast ? oblastTitle(state.filters.oblast) : 'Уся Україна';
    if (anyFilter(['oblast', 'hromada'])) scope += ', з урахуванням фільтрів';
    $('scope').textContent = scope;
    var p = SL.fmtMoneyParts(t.estimate);
    var hero = clear($('t-estimate'));
    hero.appendChild(document.createTextNode(p.num + ' '));
    hero.appendChild(h('span', { 'class': 'unit', text: p.unit }));
    $('t-count').textContent = SL.fmtInt(t.count);
    var nd = t.count - t.build, sub = $('t-count-sub');
    sub.hidden = !(t.build && nd);
    sub.textContent = sub.hidden ? '' : SL.fmtInt(nd) + ' завершено, ' + SL.fmtInt(t.build) + ' ' + SL.plural(t.build, 'будується', 'будуються', 'будуються');
    $('t-capacity').textContent = SL.fmtInt(t.capacity);
  }

  // ---------- карта ----------
  // Шари знизу вгору: заливка областей (лише доки вантажаться громади) → громади (canvas) →
  // лінії областей → точки й групи точок (markercluster). Натискання на область чи громаду лише
  // наближує карту: фільтр області ставиться тільки в полі «Область».
  var STREET_Z = 10;       // від цього масштабу — підложка з вулицями, межі лише лініями
  var uaFitZoom = 6;       // масштаб, за якого вміщується вся Україна (рахується від розміру карти)

  function initMap(geo) {
    readPalette();
    // Крок «+»/«−», подвійного кліку й клавіатури — цілий рівень, коліщатко — стандартне (60 px на рівень);
    // zoomSnap 0,25 лишається, щоб країна й області вписувались щільно.
    map = L.map('map', { zoomSnap: 0.25, zoomDelta: 1, minZoom: 4, maxZoom: 17, wheelPxPerZoomLevel: 60 });
    map.attributionControl.setPrefix(false);
    map.createPane('land').style.zIndex = 340;
    map.createPane('borders').style.zIndex = 360;
    map.getPane('borders').style.pointerEvents = 'none';

    geo.features.forEach(function (f) { oblastName[f.properties.code] = f.properties.name; });

    oblastFill = L.geoJSON(geo, {
      pane: 'land',
      style: function (f) { return landStyle(f.properties.name); },
      onEachFeature: function (f, layer) {
        var t = { oblast: f.properties.name };
        layer.on('mouseover mousemove', function (e) { hoverAt(t, e); });
        layer.on('mouseout', hoverOut);
        layer.on('click', function () { if (!zoomed()) zoomToArea(t); });
      }
    }).addTo(map);
    oblastLines = L.geoJSON(geo, { pane: 'borders', interactive: false, style: function (f) { return borderStyle(f.properties.name); } }).addTo(map);
    oblastLines.eachLayer(function (l) { oblastBounds[l.feature.properties.name] = l.getBounds(); });
    uaBounds = oblastLines.getBounds();
    map.setMaxBounds(uaBounds.pad(0.35));
    fitMinZoom();
    map.fitBounds(uaBounds, { padding: [12, 12] });
    map.on('resize', fitMinZoom);

    cluster = L.markerClusterGroup({
      maxClusterRadius: function (z) { return z >= 11 ? 24 : z >= 8 ? 40 : z >= 5.5 ? 46 : 72; },
      showCoverageOnHover: false, spiderfyOnMaxZoom: true, zoomToBoundsOnClick: true,
      animate: false, spiderfyDistanceMultiplier: 1.5, // без 0,3 с анімації розпаду груп після кожного наближення
      spiderLegPolylineOptions: { weight: 1.5, color: pal['--ink-2'], opacity: 0.7 },
      iconCreateFunction: clusterIcon
    }).addTo(map);
    cluster.on('clustermouseover', function (e) { var oe = e.originalEvent; if (oe) showTip(clusterTip(e.layer), oe.clientX, oe.clientY); });
    cluster.on('clustermouseout clusterclick', hideTip);

    markers = state.items.map(function (it) {
      var m = L.marker([it.lat, it.lon], { icon: pointIcon(it, false), zIndexOffset: baseZ(it), keyboard: false, riseOnHover: true });
      m.it = it;
      m.bindTooltip(function () { return pointTip(it); }, { className: 'pt-tip', direction: 'top', offset: [0, -SL.radius(it.capacity) - 2] });
      m.on('click', function () { select(it.n, false); });
      return m;
    });

    setTiles();
    map.on('zoomstart movestart', hoverOut);
    map.on('zoomend', function () { setTiles(); restyleLand(); });
    renderMapLegend();
  }

  // Межі громад вантажаться після першого показу карти: файл великий, а сторінка не мусить на нього чекати.
  function addHromadas(hg) {
    hromadaLayer = L.geoJSON(hg, {
      renderer: L.canvas({ pane: 'land', padding: 0.3 }),
      attribution: 'Межі громад: <a href="https://data.humdata.org/dataset/cod-ab-ukr">OCHA, HDX</a>',
      style: function (f) { return hromadaStyle(f.properties); },
      onEachFeature: function (f, layer) {
        var p = f.properties, ob = oblastName[p.o];
        hromadaInfo[p.c] = { name: p.n, oblast: ob, layer: layer };
        (hromadasByOblast[ob] = hromadasByOblast[ob] || []).push(layer);
        var target = function () { return hromadaMode() ? { hromada: p.c, oblast: ob } : { oblast: ob }; };
        layer.on('mouseover mousemove', function (e) { hoverAt(target(), e); });
        layer.on('mouseout', hoverOut);
        layer.on('click', function (e) { if (zoomed()) hoverAt(target(), e); else zoomToArea(target()); });
      }
    }).addTo(map);
    hoverOut();
    map.removeLayer(oblastFill);
    oblastFill = null;
    restyleLand();
    if (state.filters.hromada && hromadaInfo[state.filters.hromada]) {
      fitArea(hromadaInfo[state.filters.hromada].layer.getBounds(), 12);
    }
  }

  // На вузькому екрані вся Україна вміщується лише дрібніше за масштаб 5.
  function fitMinZoom() {
    uaFitZoom = map.getBoundsZoom(uaBounds, false, L.point(24, 24));
    map.setMinZoom(Math.min(5, Math.floor(uaFitZoom * 4) / 4));
  }
  function zoomed() { return map.getZoom() >= STREET_Z; }
  // Дрібніше — наводиться й наближується вся область, ближче — окрема громада.
  function hromadaMode() { return !!hromadaLayer && map.getZoom() >= uaFitZoom + 1; }

  // Підложка з вулицями (OpenStreetMap) — лише від масштабу міста; на рівні країни карта складається
  // з наших меж. Кольори плиток приглушує CSS (.tiles-osm), у темній темі — інвертує.
  function setTiles() {
    if (!map) return;
    var want = zoomed();
    if (tiles && !want) { map.removeLayer(tiles); tiles = null; }
    if (want && !tiles) {
      tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, className: 'tiles-osm',
        attribution: '© учасники <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      }).addTo(map);
    }
  }

  // ---------- стилі меж ----------
  // Кольори теми читаються один раз (і при зміні теми), а не тисячі разів на кожну зміну масштабу.
  var pal = {}, landKey = null;
  function readPalette() {
    ['--land', '--land-hover', '--land-dim', '--land-line', '--oblast-line', '--ink', '--ink-2'].forEach(function (k) { pal[k] = css(k); });
    landKey = null;
  }
  // Поза обраною громадою (або областю) суходіл притлумлений.
  function landFill(ob, code, hovered) {
    if (hovered) return pal['--land-hover'];
    var f = state.filters, hs = state.hromadas[f.hromada];
    var out = hs ? (code ? code !== f.hromada : ob !== hs.o) : (f.oblast && f.oblast !== ob);
    return out ? pal['--land-dim'] : pal['--land'];
  }
  function isHovered(p) { return !!hover && (hover.hromada ? hover.hromada === p.c : hover.oblast === oblastName[p.o]); }
  function landStyle(ob) {
    return { fillColor: landFill(ob, null, !!hover && hover.oblast === ob), fillOpacity: zoomed() ? 0 : 1, stroke: false };
  }
  function hromadaStyle(p) {
    var z = zoomed(), near = hromadaMode(), hov = isHovered(p);
    // На рівні вулиць заливки немає (під нею підложка), тож наведену громаду видно за легким тоном.
    var fill = z ? { fillColor: pal['--ink-2'], fillOpacity: hov ? 0.1 : 0 } : { fillColor: landFill(oblastName[p.o], p.c, hov), fillOpacity: 1 };
    if (p.c === state.filters.hromada) {
      return L.extend(fill, { color: z ? pal['--ink'] : pal['--ink-2'], weight: z ? 3 : 2, opacity: z ? 0.85 : 1 });
    }
    // На рівні вулиць межі лежать поверх сірої підложки з дорогами, тож вони темніші й товщі.
    return L.extend(fill, {
      color: z ? pal['--ink-2'] : pal['--land-line'], weight: z ? (hov ? 2.4 : 1.6) : (near ? 0.8 : 0.5), opacity: z ? 0.8 : (near ? 0.9 : 0.6)
    });
  }
  function borderStyle(ob) {
    var z = zoomed(), sel = state.filters.oblast === ob;
    if (z) return { fill: false, color: pal['--ink-2'], weight: 3, opacity: 0.6 };
    return { fill: false, color: sel ? pal['--ink-2'] : pal['--oblast-line'], weight: sel ? 2 : 1.3, opacity: 1 };
  }
  // Перефарбовує межі, лише коли їхній вигляд справді змінився: поріг масштабу, фільтр, тема, шари.
  function restyleLand() {
    var key = [zoomed(), hromadaMode(), state.filters.oblast, state.filters.hromada, !!hromadaLayer, !!oblastFill].join('|');
    if (key === landKey) return;
    landKey = key;
    if (hromadaLayer) {
      hromadaLayer.setStyle(function (f) { return hromadaStyle(f.properties); });
      var hi = hromadaInfo[state.filters.hromada];
      if (hi) hi.layer.bringToFront(); // контур обраної громади — поверх сусідніх
    }
    if (oblastFill) oblastFill.setStyle(function (f) { return landStyle(f.properties.name); });
    oblastLines.setStyle(function (f) { return borderStyle(f.properties.name); });
  }

  // ---------- наведення й натискання на області та громади ----------
  var hoverTip = null;
  function hoverAt(t, e) {
    if (!hover || hover.oblast !== t.oblast || hover.hromada !== t.hromada) {
      var old = hover;
      hover = t;
      restyleArea(old);
      restyleArea(t);
      hoverTip = areaTip(t);
    }
    var oe = e && e.originalEvent;
    if (oe && hoverTip) showTip(hoverTip, oe.clientX, oe.clientY);
  }
  function hoverOut() {
    var old = hover;
    hover = null; hoverTip = null;
    if (old) restyleArea(old);
    hideTip();
  }
  function restyleArea(t) {
    if (!t) return;
    if (hromadaLayer) {
      var ls = t.hromada ? [hromadaInfo[t.hromada].layer] : (hromadasByOblast[t.oblast] || []);
      ls.forEach(function (l) { l.setStyle(hromadaStyle(l.feature.properties)); });
    } else if (oblastFill) {
      oblastFill.eachLayer(function (l) { if (l.feature.properties.name === t.oblast) l.setStyle(landStyle(t.oblast)); });
    }
  }
  function zoomToArea(t) {
    hoverOut();
    var b = t.hromada ? hromadaInfo[t.hromada].layer.getBounds() : oblastBounds[t.oblast];
    if (b) fitArea(b, t.hromada ? 12 : 11);
  }
  // Як fitBounds, але на рівні вулиць масштаб цілий: за дробового плитки OSM розмиті й між ними видно шви.
  function fitArea(b, maxZ) {
    var z = Math.min(maxZ, map.getBoundsZoom(b, false, L.point(48, 48)));
    if (z >= STREET_Z) z = Math.floor(z);
    map.setView(b.getCenter(), z, { animate: !reduceMotion });
  }
  function hromadaName(name) { return /^(Київ|Севастополь)$/.test(name) ? 'м. ' + name : name + ' громада'; }

  function areaTip(t) {
    var all = state.items, rows = SL.applyFilters(state.items, state.filters, 'oblast'), title, sub = null;
    var inArea = t.hromada
      ? function (it) { return it.hc === t.hromada; }
      : function (it) { return it.oblast === t.oblast; };
    if (t.hromada) {
      title = hromadaName(hromadaInfo[t.hromada].name);
      if (t.oblast !== 'Київ' && t.oblast !== 'Севастополь') sub = oblastTitle(t.oblast);
    } else title = oblastTitle(t.oblast);
    rows = rows.filter(inArea);
    var box = h('div', null, [h('div', { 'class': 't-title', text: title })]);
    if (sub) box.appendChild(h('div', { 'class': 't-sub', text: sub }));
    if (!rows.length) box.appendChild(h('div', { text: all.some(inArea) ? 'Немає проєктів за фільтрами' : 'Проєктів у базі немає' }));
    else {
      var s = SL.summarize(rows);
      box.appendChild(h('div', { text: SL.fmtMetric(s.count, 'count') + ', кошторисна вартість ' + SL.fmtMoney(s.estimate) }));
    }
    if (!zoomed()) box.appendChild(h('div', { 'class': 't-hint', text: 'Натисніть, щоб наблизити' }));
    return box;
  }

  // ---------- точки й групи точок ----------
  function baseZ(it) { return -Math.round(it.capacity || 0); } // великі точки — під малими
  function pointIcon(it, on) {
    var d = Math.round(SL.radius(it.capacity) * 2) + 3;
    var b = SL.stageOf(it) === 'build'; // на стадії будівництва — кільце кольору типу зі світлою серединою й молоточком
    if (b) d = Math.max(d, BUILD_MIN_D);
    return L.divIcon({ className: 'pt' + (b ? ' b' : '') + (on ? ' on' : ''), iconSize: [d, d],
      html: '<span style="--c:var(' + TYPE_VAR[it.type] + ')">' + (b ? HAMMER : '') + '</span>' });
  }

  // Сегменти стовпчика чи кільця: у кожному типі спершу завершені, потім ті, що будуються (бліді).
  function stackSegs(byType, buildByType) {
    var out = [];
    SL.TYPES.forEach(function (t) {
      var b = (buildByType && buildByType[t]) || 0, d = (byType[t] || 0) - b;
      if (d > 0) out.push({ t: t, v: d, b: false });
      if (b > 0) out.push({ t: t, v: b, b: true });
    });
    return out;
  }
  var BUILD_ALPHA = 0.38;
  // Сегмент стовпчика: у тих, що будуються, — світла заливка з обвідкою кольору типу (як точка-кільце):
  // обвідку видно й тоді, коли рядок приглушено.
  function segAttrs(p, d) {
    var c = typeColor(p.t);
    return p.b ? { 'class': 'seg-r seg-b', fill: c, 'fill-opacity': BUILD_ALPHA, stroke: c, 'stroke-width': 1.25, d: d }
      : { 'class': 'seg-r', fill: c, d: d };
  }

  // Кільце групи: частки типів у фіксованому порядку з проміжком 2 px, у центрі — кількість проєктів.
  function donutSVG(byType, n, d, ringSel, buildByType) {
    var R = d / 2, rr = R - 5, C = 2 * Math.PI * rr, off = 0, segs = '';
    var parts = stackSegs(byType, buildByType);
    parts.forEach(function (p) {
      var len = C * p.v / n, vis = Math.max(len - (parts.length > 1 ? 2 : 0), 0.8);
      segs += '<circle cx="' + R + '" cy="' + R + '" r="' + rr + '" fill="none" stroke-width="6" style="stroke:var(' + TYPE_VAR[p.t] + ')"' +
        (p.b ? ' stroke-opacity="' + BUILD_ALPHA + '"' : '') +
        ' stroke-dasharray="' + vis.toFixed(2) + ' ' + (C - vis).toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) + '"' +
        ' transform="rotate(-90 ' + R + ' ' + R + ')"/>';
      if (p.b) {
        // блідий сегмент тих, що будуються, — із суцільним зовнішнім краєм, як у точки-кільця
        var ro = rr + 2.25, k = ro / rr;
        segs += '<circle cx="' + R + '" cy="' + R + '" r="' + ro + '" fill="none" stroke-width="1.5" style="stroke:var(' + TYPE_VAR[p.t] + ')"' +
          ' stroke-dasharray="' + (vis * k).toFixed(2) + ' ' + ((C - vis) * k).toFixed(2) + '" stroke-dashoffset="' + (-off * k).toFixed(2) + '"' +
          ' transform="rotate(-90 ' + R + ' ' + R + ')"/>';
      }
      off += len;
    });
    return '<svg width="' + d + '" height="' + d + '" viewBox="0 0 ' + d + ' ' + d + '" aria-hidden="true">' +
      '<circle class="cl-bg" cx="' + R + '" cy="' + R + '" r="' + (R - 1) + '"' + (ringSel ? ' style="stroke:var(--sel);stroke-width:2.5"' : '') + '/>' +
      segs + '<text class="cl-n" x="' + R + '" y="' + R + '">' + n + '</text></svg>';
  }
  function clusterIcon(c) {
    var ms = c.getAllChildMarkers(), by = {}, bb = {}, sel = false;
    ms.forEach(function (m) {
      by[m.it.type] = (by[m.it.type] || 0) + 1;
      if (SL.stageOf(m.it) === 'build') bb[m.it.type] = (bb[m.it.type] || 0) + 1;
      if (m.it.n === state.sel) sel = true;
    });
    var small = map.getSize().x < 520; // на телефоні карта вузька — значки менші
    var d = Math.round(small ? Math.min(38, 20 + 5.5 * Math.log2(ms.length)) : Math.min(50, 24 + 7 * Math.log2(ms.length)));
    return L.divIcon({ className: 'cl', iconSize: [d, d], html: donutSVG(by, ms.length, d, sel, bb) });
  }
  function clusterTip(c) {
    var ms = c.getAllChildMarkers(), by = {}, est = 0, nb = 0;
    ms.forEach(function (m) { by[m.it.type] = (by[m.it.type] || 0) + 1; est += m.it.estimate || 0; if (SL.stageOf(m.it) === 'build') nb += 1; });
    var box = h('div', null, [h('div', { 'class': 't-title', text: SL.fmtMetric(ms.length, 'count') + ' поруч' })]);
    SL.TYPES.forEach(function (t) {
      if (!by[t]) return;
      var k = h('span', { 'class': 'k' }, [h('i', { style: 'background:' + typeColor(t) }), SL.TYPE_LABEL[t]]);
      box.appendChild(h('div', { 'class': 't-row' }, [k, h('b', { text: SL.fmtInt(by[t]) })]));
    });
    if (nb) box.appendChild(buildRow(SL.fmtInt(nb)));
    box.appendChild(h('div', { 'class': 't-row t-total' }, [h('span', { 'class': 'k', text: 'Кошторисна вартість' }), h('b', { text: SL.fmtMoney(est) })]));
    box.appendChild(h('div', { 'class': 't-hint', text: 'Натисніть, щоб наблизити' }));
    return box;
  }

  function pointTip(it) {
    return h('div', null, [
      h('b', { text: it.school || it.project }),
      h('span', { text: SL.TYPE_LABEL[it.type] + (it.capacity ? ', ' + SL.fmtMetric(it.capacity, 'capacity') : '') }),
      SL.stageOf(it) === 'build' ? h('div', { 'class': 'stage-b', text: SL.STAGE_LABEL.build }) : null,
      h('div', { text: 'Кошторисна вартість ' + SL.fmtMoney(it.estimate) })
    ]);
  }

  function renderMap(fit) {
    restyleLand();
    // Групи перебудовуються лише тоді, коли змінився набір точок: вибір проєкту не має згортати
    // розгорнуту групу, у якій його щойно натиснули.
    var key = state.filtered.map(function (it) { return it.n; }).join(',');
    if (key !== clusterKey) {
      cluster.clearLayers();
      cluster.addLayers(state.filtered.map(function (it) { return markers[it.n]; }));
      clusterKey = key;
    }
    paintSelection();
    $('map-empty').hidden = state.filtered.length > 0;

    if (fit) {
      var f = state.filters, fk = (f.oblast || '') + '|' + (f.hromada || '');
      if (fk !== lastOblastFit || (!f.oblast && !f.hromada)) {
        var b = uaBounds, maxZ = 18;
        if (f.hromada) {
          // Межі громад можуть ще вантажитись — тоді до точок громади.
          var hi = hromadaInfo[f.hromada];
          b = hi ? hi.layer.getBounds() : L.latLngBounds(state.filtered.map(function (it) { return [it.lat, it.lon]; }));
          maxZ = 12;
        } else if (f.oblast && oblastBounds[f.oblast]) b = oblastBounds[f.oblast];
        if (b.isValid()) fitArea(b, maxZ);
        lastOblastFit = fk;
      }
    }
  }

  var shownSel = null;
  function paintSelection() {
    if (shownSel === state.sel) return;
    var changed = [];
    if (shownSel !== null) { var a = markers[shownSel]; a.setIcon(pointIcon(a.it, false)); a.setZIndexOffset(baseZ(a.it)); changed.push(a); }
    if (state.sel !== null) { var b = markers[state.sel]; b.setIcon(pointIcon(b.it, true)); b.setZIndexOffset(100000); changed.push(b); }
    shownSel = state.sel;
    changed = changed.filter(function (m) { return cluster.hasLayer(m); });
    if (changed.length) cluster.refreshClusters(changed);
  }

  function renderMapLegend() {
    var box = clear($('map-legend'));
    SL.TYPES.forEach(function (t) {
      box.appendChild(h('div', { 'class': 'row' }, [h('span', { 'class': 'dot', 'data-type': t }), SL.TYPE_LABEL[t]]));
    });
    if (state.nBuild) {
      box.appendChild(h('div', { 'class': 'stage-key' }, [
        h('span', { 'class': 'row' }, [h('span', { 'class': 'pt-key lg' }), 'Завершено']),
        h('span', { 'class': 'row' }, [buildKey(null, 'lg'), 'На стадії будівництва'])
      ]));
    }
    var sizes = h('div', { 'class': 'sizes' });
    [100, 500, 1500].forEach(function (c) {
      var d = SL.radius(c) * 2;
      sizes.appendChild(h('figure', null, [h('i', { style: 'width:' + d + 'px;height:' + d + 'px' }), h('figcaption', { text: SL.fmtInt(c) })]));
    });
    box.appendChild(sizes);
    box.appendChild(h('div', { 'class': 'cap', text: 'Розмір точки показує кількість місць' }));
    var sample = h('span', { 'class': 'cl-sample' });
    var by = {}, bb = {}; by[SL.TYPES[0]] = 2; by[SL.TYPES[1]] = 1; by[SL.TYPES[2]] = 2;
    if (state.nBuild) bb[SL.TYPES[2]] = 1;
    sample.innerHTML = donutSVG(by, 5, 30, false, bb); // стала розмітка без даних
    box.appendChild(h('div', { 'class': 'clus' }, [sample, h('span', { text: 'Кілька проєктів поруч: число — скільки їх, колір — частки типів' +
      (state.nBuild ? ', блідіше — на стадії будівництва' : '') + '. Натисніть, щоб наблизити.' })]));
    paintLegendDots();
  }
  function paintLegendDots() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-type].dot, .legend i[data-type]'), function (d) {
      d.style.background = typeColor(d.getAttribute('data-type'));
    });
  }

  // Наближує до точки й, якщо вона ще в групі, розгортає групу.
  function focusPoint(it, animate) {
    var m = markers[it.n], z = Math.max(map.getZoom(), 12);
    var reveal = function () { if (cluster.hasLayer(m) && cluster.getVisibleParent(m) !== m) cluster.zoomToShowLayer(m); };
    if (animate && !reduceMotion) { map.once('moveend', reveal); map.flyTo([it.lat, it.lon], z, { duration: 0.8 }); }
    else { map.setView([it.lat, it.lon], z, { animate: false }); setTimeout(reveal, 0); }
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
    var build = SL.stageOf(it) === 'build';
    var badges = h('div', { 'class': 'badges' }, [h('span', { 'class': 'badge' }, [h('span', { 'class': 'dot', style: 'background:' + typeColor(it.type) }), SL.TYPE_LABEL[it.type]])]);
    if (build) badges.appendChild(h('span', { 'class': 'badge' }, [buildKey(typeColor(it.type), 'lg'), SL.STAGE_LABEL.build]));
    box.appendChild(badges);
    var rows = [
      build ? null : ['Рік завершення', it.year],   // у тих, що будуються, стадію вже показує значок угорі
      ['Місць в укритті', SL.fmtInt(it.capacity)],
      ['Учнів у закладі', SL.fmtInt(it.students)],
      ['Кошторисна вартість', SL.fmtMoneyFull(it.estimate)],
      ['Фінансування', SL.fundingLabel(it.funding)],
      ['Ризик громади', it.risk || '—'],
      ['Тип закладу', SL.KIND_LABEL[it.kind] || it.kind],
      ['ID закладу (АІКОМ)', it.id]
    ];
    var dl = h('dl');
    rows.forEach(function (r) { if (!r) return; dl.appendChild(h('dt', { text: r[0] })); dl.appendChild(h('dd', { text: String(r[1]) })); });
    box.appendChild(h('p', { 'class': 'proj', text: it.project }));
    box.appendChild(dl);
    if (it.approx) box.appendChild(h('p', { 'class': 'approx', text: 'Розташування на карті наближене: точку визначено за вулицею або населеним пунктом.' }));
  }

  // ---------- діаграми ----------
  function renderCharts() {
    var leg = function (fig) {
      var l = clear(fig.querySelector('.legend'));
      SL.TYPES.forEach(function (t) { l.appendChild(h('span', null, [h('i', { 'data-type': t }), SL.TYPE_LABEL[t]])); });
      if (state.nBuild) l.appendChild(h('span', null, [h('i', { 'class': 'b' }), 'з обвідкою — на стадії будівництва']));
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
    // Роки завершення, а за ними — стовпчик «Будуються» (проєкти без року завершення).
    var keys = state.years.slice();
    if (state.nBuild) keys.push('build');
    var rows = SL.breakdown(SL.applyFilters(state.items, state.filters, 'year'),
      function (it) { return SL.stageOf(it) === 'build' ? 'build' : it.year; }, metric, keys);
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
    var f = state.filters;
    rows.forEach(function (r, i) {
      var cx = m.l + band * i + band / 2, x = cx - bw / 2, isB = r.key === 'build';
      var title = isB ? 'Будуються' : String(r.key);
      // Обраний стовпчик: рік або «Будуються»; приглушені — ті, що відсіяні роком чи стадією.
      var on = isB ? f.stage === 'build' : String(f.year) === String(r.key);
      var dim = !on && (isB ? (!!f.year || f.stage === 'done') : (!!f.year || f.stage === 'build'));
      var g = s('g', { 'class': 'row' + (on ? ' on' : '') + (dim ? ' dim' : ''), tabindex: 0, role: 'button',
        'aria-label': (isB ? 'На стадії будівництва' : r.key) + ': ' + SL.fmtMetric(r.total, metric) + '. ' +
          (on ? 'Показати всі' : isB ? 'Показати лише ті, що будуються' : 'Показати лише цей рік'), 'aria-pressed': on ? 'true' : 'false' });
      g.appendChild(s('rect', { 'class': 'band', x: m.l + band * i + 2, y: m.t - 18, width: band - 4, height: ph + 18, rx: 6 }));
      var y = m.t + ph, segs = stackSegs(r.byType, r.buildByType);
      segs.forEach(function (p, j) {
        var hh = p.v * k, last = j === segs.length - 1;
        var drawH = Math.max(0.5, hh - (j > 0 ? gap : 0));
        var yy = y - hh;
        g.appendChild(s('path', segAttrs(p, last ? roundedEnd(x, yy, bw, drawH, 4, 'top') : 'M' + x + ',' + yy + 'h' + bw + 'v' + drawH + 'h' + (-bw) + 'Z')));
        y -= hh;
      });
      g.appendChild(s('text', { 'class': 'val', x: cx, y: m.t + ph - r.total * k - 7, 'text-anchor': 'middle', text: SL.fmtShort(r.total, metric) }));
      g.appendChild(s('text', { 'class': 'lab', x: cx, y: H - 8, 'text-anchor': 'middle', text: title }));
      attachRowTip(g, isB ? 'На стадії будівництва' : title, r, metric);
      rowActivate(g, function () {
        hideTip();
        if (isB) setStage(on ? '' : 'build');
        else { f.year = on ? '' : String(r.key); if (f.year && f.stage === 'build') f.stage = ''; }
        render({});
      });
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
      var x = m.l, segs = stackSegs(r.byType, r.buildByType);
      segs.forEach(function (p, j) {
        var ww = p.v * k, last = j === segs.length - 1;
        var drawW = Math.max(0.5, ww - (j > 0 ? 2 : 0)), xx = x + (j > 0 ? 2 : 0);
        g.appendChild(s('path', segAttrs(p, last ? roundedEnd(xx, yb, drawW, bh, 4, 'right') : 'M' + xx + ',' + yb + 'h' + drawW + 'v' + bh + 'h' + (-drawW) + 'Z')));
        x += ww;
      });
      g.appendChild(s('text', { 'class': 'val', x: m.l + r.total * k + 6, y: y0 + rh / 2 + 4.5, text: SL.fmtShort(r.total, metric) }));
      attachRowTip(g, oblastTitle(r.key), r, metric);
      rowActivate(g, function () { hideTip(); setOblast(on ? '' : r.key); render({ fit: true }); });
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
    { key: 'year', label: 'Завершення', num: true },
    { key: 'capacity', label: 'Місць', num: true },
    { key: 'students', label: 'Учнів', num: true },
    { key: 'estimate', label: 'Кошторисна вартість, грн', num: true }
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
      var b = SL.stageOf(it) === 'build';
      r.appendChild(h('td', null, [b ? buildKey(typeColor(it.type), 'tbl') : h('span', { 'class': 'tdot', style: '--c:' + typeColor(it.type) }), SL.TYPE_LABEL[it.type]]));
      r.appendChild(h('td', { 'class': 'num' + (b ? ' muted' : ''), text: b ? 'будується' : String(it.year) }));
      r.appendChild(h('td', { 'class': 'num', text: SL.fmtInt(it.capacity) }));
      r.appendChild(h('td', { 'class': 'num', text: SL.fmtInt(it.students) }));
      r.appendChild(h('td', { 'class': 'num', text: SL.fmtInt(it.estimate) }));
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
