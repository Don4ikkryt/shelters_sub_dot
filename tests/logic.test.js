// node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SL = require('../assets/logic.js');

const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'shelters.json'), 'utf8'));
const items = data.items;

const done = items.filter(it => SL.stageOf(it) === 'done');
const build = items.filter(it => SL.stageOf(it) === 'build');

test('дані: 377 завершених і 126 на стадії будівництва, у кожного координати в межах України і відомий тип', () => {
  assert.equal(items.length, 503);
  assert.equal(data.count, 503);
  assert.equal(done.length, 377);
  assert.equal(build.length, 126);
  // завершені йдуть першими: їхні номери в посиланнях (#s=) не зсунулись
  assert.ok(items.slice(0, 377).every(it => !it.stage));
  for (const it of items) {
    assert.ok(it.lat > 44 && it.lat < 52.5 && it.lon > 22 && it.lon < 40.5, it.project);
    assert.ok(SL.TYPES.includes(it.type), it.type);
    assert.ok(SL.KINDS.includes(it.kind), it.kind);
    // ID — число; у трьох ПТО на стадії будівництва в джерелі не числовий / не схожий ID — лишено як є
    assert.ok(Number.isInteger(it.id) || (it.stage === 'build' && it.kind === 'ПТО/ФПО'), it.project);
  }
  for (const it of done) assert.ok(Number.isInteger(it.year) && it.year >= 2023 && it.year <= 2026, it.project);
  for (const it of build) { assert.equal(it.stage, 'build'); assert.equal(it.year, null, it.project); }
  assert.ok(items.every(it => it.stage === undefined || it.stage === 'build'));
});

test('на стадії будівництва: Перечин, Прилуки, громади з реєстру, назви типів і фінансування як у завершених', () => {
  // Перший Краматорський ліцей (ID і область як у джерелі), а точка — у м. Перечин, де будується укриття
  const per = build.find(it => it.id === 7896);
  assert.equal(per.oblast, 'Донецька');
  assert.equal(per.hromada, 'Краматорська');
  assert.equal(per.settlement, 'Перечин');
  assert.ok(Math.abs(per.lat - 48.737) < 0.01 && Math.abs(per.lon - 22.488) < 0.01);
  assert.equal(per.approx, true);
  assert.ok(/Перший Краматорський ліцей Краматорської/.test(per.school));
  // Прилуцька гімназія №2: кошти на одне укриття виділялись двічі — на карті один проєкт
  const pr = build.filter(it => it.id === 21176);
  assert.equal(pr.length, 1);
  assert.equal(pr[0].estimate, 44079636);
  assert.ok(build.every(it => !/територіальна громада|бюджет/i.test(it.hromada)), 'громади без «територіальна громада» / «бюджет»');
  assert.ok(build.every(it => !/^\[|^«.*»$/.test(it.project)), 'назви без обгорток');
  assert.ok(build.every(it => /^(Субвенція\d\d(\/\d\d)*|Дотація)$/.test(it.funding)), 'фінансування в одному записі');
  assert.equal(build.filter(it => it.type === 'Кап.ремонт та реконструкція ПРУ').length, 27);
  assert.equal(SL.fundingLabel('Субвенція26'), 'Субвенція 2026');
});

test('службових колонок бази в даних немає', () => {
  const keys = new Set(items.flatMap(Object.keys));
  for (const k of ['Перевірити', 'Що змінено', 'Рядок у джерелі', 'Джерело координат', 'КАТОТТГ', 'check', 'changes', 'allocated', 'used',
                   'Статус реалізації', 'Ідентифікація', 'Оперативний статус (щотижневий)', 'status', 'ident', 'plan']) {
    assert.ok(!keys.has(k), k);
  }
});

test('області з даних збігаються з назвами меж областей', () => {
  const geo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'oblasts.json'), 'utf8'));
  const names = new Set(geo.features.map(f => f.properties.name));
  for (const it of items) assert.ok(names.has(it.oblast), it.oblast);
});

test('громади: у кожного проєкту код громади своєї області, перейменовані — під новою назвою', () => {
  const geo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'oblasts.json'), 'utf8'));
  const hg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'hromadas.json'), 'utf8'));
  const codeOf = Object.fromEntries(geo.features.map(f => [f.properties.name, f.properties.code]));
  const geoH = Object.fromEntries(hg.features.map(f => [f.properties.c, f.properties]));
  assert.equal(hg.features.length, 1769);
  for (const f of hg.features) assert.match(f.properties.c, /^UA\d{7}$/);
  const H = data.hromadas;
  assert.equal(Object.keys(H).length, new Set(items.map(it => it.hc)).size);
  assert.equal(Object.keys(H).length, 295);
  const nm = s => String(s).toLowerCase().replace(/[’ʼ`]/g, "'");
  for (const it of items) {
    const x = H[it.hc];
    assert.ok(x, `немає громади: ${it.school}`);
    assert.equal(x.o, it.oblast, it.school);
    assert.equal(geoH[it.hc].o, codeOf[it.oblast], it.school);
    assert.equal(geoH[it.hc].n, x.n);
    // назва з бази або збігається з межами, або записана як стара назва громади
    assert.ok(nm(it.hromada) === nm(x.n) || (x.was || []).includes(it.hromada), `${it.school}: ${it.hromada} / ${x.n}`);
  }
  assert.deepEqual(H.UA1214011, { n: 'Яворницька', o: 'Дніпропетровська', was: ['Іларіонівська'] });
  assert.equal(H.UA8000000.n, 'Київ');
});

test('fundingGroup / fundingLabel', () => {
  assert.equal(SL.fundingGroup('Субвенція23/24'), 'Субвенція');
  assert.equal(SL.fundingGroup('Дотація'), 'Дотація');
  assert.equal(SL.fundingGroup('Дотація/субвенція23'), 'Дотація');
  assert.deepEqual(SL.FUNDING, ['Субвенція', 'Дотація']);
  assert.equal(SL.fundingLabel('Субвенція23/25'), 'Субвенція 2023, 2025');
  assert.equal(SL.fundingLabel('Дотація'), 'Дотація');
  assert.equal(SL.fundingLabel('Дотація/субвенція23'), 'Дотація');
  for (const it of items) assert.ok(SL.FUNDING.includes(SL.fundingGroup(it.funding)), it.funding);
  // у даних «дотація і субвенція» вже зведена до «Дотація»
  assert.equal(done.filter(it => /дотац/i.test(it.funding)).length, 46);
  assert.equal(build.filter(it => /дотац/i.test(it.funding)).length, 25);
  assert.ok(items.every(it => !/дотац/i.test(it.funding) || it.funding === 'Дотація'));
  const f = SL.emptyFilters(); f.funding = 'Дотація';
  assert.equal(SL.applyFilters(items, f).length, 71);
  f.stage = 'done';
  assert.equal(SL.applyFilters(items, f).length, 46);
  // старе посилання на прибрану категорію не лишає фільтр, що нічого не показує
  assert.equal(SL.fromHash('#f=' + encodeURIComponent('Дотація і субвенція')).filters.funding, '');
  assert.equal(SL.fromHash('#f=' + encodeURIComponent('Дотація')).filters.funding, 'Дотація');
});

test('фільтр стадії: усі / завершені / на стадії будівництва; skip year знімає й стадію', () => {
  const f = SL.emptyFilters();
  assert.equal(f.stage, '');
  assert.equal(SL.applyFilters(items, f).length, 503);
  f.stage = 'done';
  assert.equal(SL.applyFilters(items, f).length, 377);
  f.stage = 'build';
  assert.equal(SL.applyFilters(items, f).length, 126);
  assert.equal(SL.applyFilters(items, f, 'year').length, 503);   // діаграма за роками з «Будуються» — одна вісь
  assert.equal(SL.applyFilters(items, f, 'oblast').length, 126);
  f.year = '2023';                                               // у тих, що будуються, року завершення немає
  assert.equal(SL.applyFilters(items, f).length, 0);
  assert.deepEqual(SL.STAGES, ['done', 'build']);
  assert.equal(SL.STAGE_LABEL.build, 'На стадії будівництва');
});

test('фільтри: область, типи, рік, пошук з різними апострофами, skip', () => {
  const f = SL.emptyFilters();
  assert.equal(SL.applyFilters(items, f).length, 503);
  f.oblast = 'Київ';
  assert.equal(SL.applyFilters(items, f).length, 35);
  assert.equal(SL.applyFilters(items, f, 'oblast').length, 503);
  f.oblast = ''; f.types = ['Нове будівництво ПРУ'];
  assert.equal(SL.applyFilters(items, f).length, 91 + 95);
  f.types = []; f.year = '2023';
  assert.equal(SL.applyFilters(items, f).length, 152);
  assert.equal(SL.applyFilters(items, f, 'year').length, 503);
  const q = SL.emptyFilters(); q.q = "кам'янець";
  const r = SL.applyFilters(items, q);
  assert.ok(r.length >= 2 && r.every(it => SL.norm(it.hromada + it.school + it.project).includes("кам'янець")));
  q.q = '22909';
  assert.equal(SL.applyFilters(items, q).length, 1);
  // громада: за кодом; skip 'oblast' знімає всю географію; пошук знаходить і нову назву перейменованої
  const g = SL.emptyFilters(); g.oblast = 'Київ'; g.hromada = 'UA8000000';
  assert.equal(SL.applyFilters(items, g).length, 35);
  assert.equal(SL.applyFilters(items, g, 'oblast').length, 503);
  const ber = Object.keys(data.hromadas).find(c => data.hromadas[c].n === 'Берестинська');
  const its = items.map(it => Object.assign({}, it, it.hc === ber ? { hn: 'Берестинська' } : {}));
  const s = SL.emptyFilters(); s.q = 'берестинська';
  assert.ok(SL.applyFilters(its, s).every(it => it.hc === ber));
  g.oblast = ''; g.hromada = ber;
  assert.equal(SL.applyFilters(items, g).length, items.filter(it => it.hromada === 'Красноградська').length);
});

test('кошториси в гривнях: без зайвих трьох нулів і без сум у тисячах', () => {
  // до 10.12.2026 у 7 проєктах було в 1000 разів більше (3 млрд за найпростіше укриття), у 4 — у 1000 разів менше
  for (const it of items) {
    assert.ok(it.estimate >= 3e5 && it.estimate <= 5e8, it.school + ': ' + it.estimate);
    if (it.capacity) assert.ok(it.estimate / it.capacity >= 400 && it.estimate / it.capacity <= 8e5, it.school + ': ' + it.estimate + ' / ' + it.capacity);
  }
});

test('місткість є в усіх проєктів, учні — в усіх київських (порожні заповнено з хабу)', () => {
  assert.deepEqual(items.filter(it => !it.capacity).map(it => it.school), []);
  assert.deepEqual(items.filter(it => it.oblast === 'Київ' && !it.students).map(it => it.school), []);
  const logos = items.find(it => it.id === 22904); // чотири власні укриття: 544 + 270 + 900 + 278
  assert.equal(logos.capacity, 1992);
  assert.equal(logos.students, 2104);
});

test('summarize: кількість, з них на стадії будівництва, кошторис, місця', () => {
  const s = SL.summarize(items);
  assert.equal(s.count, 503);
  assert.equal(s.build, 126);
  const d = SL.summarize(done), b = SL.summarize(build);
  assert.equal(Math.round(d.estimate), 11160615920);
  assert.equal(Math.round(b.estimate), 11351445534);
  assert.equal(Math.round(s.estimate), Math.round(d.estimate + b.estimate));
  assert.ok(d.capacity > 160000);
  const none = SL.summarize([]);
  assert.equal(none.estimate, 0);
  assert.equal(none.build, 0);
});

test('breakdown: за роками в заданому порядку, сума за типами = разом, частка тих, що будуються', () => {
  const keyFn = it => SL.stageOf(it) === 'build' ? 'build' : it.year;
  const b = SL.breakdown(items, keyFn, 'count', [2023, 2024, 2025, 2026, 'build']);
  assert.deepEqual(b.map(r => r.key), [2023, 2024, 2025, 2026, 'build']);
  assert.equal(b.reduce((a, r) => a + r.total, 0), 503);
  assert.deepEqual(b.map(r => r.build), [0, 0, 0, 0, 126]);
  for (const r of b) {
    assert.equal(SL.TYPES.reduce((a, t) => a + r.byType[t], 0), r.total);
    assert.equal(SL.TYPES.reduce((a, t) => a + r.buildByType[t], 0), r.build);
  }
  const ob = SL.breakdown(items, it => it.oblast, 'count');
  assert.equal(ob.reduce((a, r) => a + r.build, 0), 126);
  const o = SL.breakdown(items, it => it.oblast, 'estimate');
  for (let i = 1; i < o.length; i++) assert.ok(o[i - 1].total >= o[i].total);
});

test('формати', () => {
  assert.equal(SL.fmtMoney(8483893821).replace(/\s/g, ' '), '8,48 млрд грн');
  assert.equal(SL.fmtMoney(11314118).replace(/\s/g, ' '), '11,3 млн грн');
  assert.equal(SL.fmtMoney(450000).replace(/\s/g, ' '), '450 тис. грн');
  assert.equal(SL.fmtPct(0.756), '76%');
  assert.equal(SL.fmtMetric(1, 'count'), '1 проєкт');
  assert.equal(SL.fmtMetric(3, 'count'), '3 проєкти');
  assert.equal(SL.fmtMetric(12, 'count'), '12 проєктів');
  assert.equal(SL.fmtMetric(21, 'capacity'), '21 місце');
  assert.deepEqual(SL.fmtMoneyParts(8483893821), { num: '8,48', unit: 'млрд грн' });
  assert.equal(SL.fmtShort(1234567890, 'estimate'), '1,2 млрд');
  assert.equal(SL.fmtShort(350e6, 'estimate'), '350 млн');
  assert.equal(SL.fmtShort(245, 'count'), '245');
  assert.deepEqual(SL.niceTicks(152, 4), [0, 50, 100, 150, 200]);
  assert.deepEqual(SL.niceTicks(0), [0, 1]);
});

test('стан в адресі: туди й назад', () => {
  const f = SL.emptyFilters();
  f.stage = 'done'; f.oblast = 'Харківська'; f.hromada = 'UA6312001'; f.types = ['Кап.ремонт та реконструкція ПРУ', 'Нове будівництво ПРУ']; f.year = '2025'; f.q = 'ліцей №1';
  const h = SL.toHash(f, { m: 'estimate', s: '12' });
  const back = SL.fromHash(h);
  assert.deepEqual(back.filters, f);
  assert.equal(back.metric, 'estimate');
  assert.equal(SL.fromHash('#m=allocated').metric, 'count'); // старе посилання на прибраний показник
  assert.equal(back.sel, '12');
  assert.equal(SL.toHash(SL.emptyFilters()), '');
  assert.equal(SL.fromHash('#m=щось').metric, 'count');
  assert.deepEqual(SL.fromHash('#t=Найпростіше укриття|Підземна школа').filters.types, ['Найпростіше укриття']);
  assert.ok(h.includes('st=done'));
  assert.equal(SL.fromHash('#st=build').filters.stage, 'build');
  assert.equal(SL.fromHash('#st=щось').filters.stage, '');
});

test('CSV: BOM, крапка з комою, лапки навколо тексту з ; і "', () => {
  const csv = SL.toCSV([{ school: 'Ліцей "Успіх"; №3', id: 1, estimate: 1234.5, project: 'x' }]);
  assert.ok(csv.startsWith('﻿Заклад;'));
  assert.ok(!/Виділено|Використано/.test(csv.split('\r\n')[0])); // з сум — лише кошторисна вартість
  const row = csv.split('\r\n')[1];
  assert.ok(row.startsWith('"Ліцей ""Успіх""; №3";x;'));
  assert.ok(row.includes(';1234,5;'));
  assert.equal(SL.toCSV(items).trim().split('\r\n').length, 504);
  const head = SL.toCSV([]).replace('\ufeff', '').trim().split(';');
  assert.ok(head.includes('Стадія'));
  const rows = SL.toCSV([done[0], build[0]]).trim().split('\r\n');
  const col = head.indexOf('Стадія');
  assert.equal(rows[1].split(';')[col], 'Завершені');
  assert.equal(rows[2].split(';')[col], 'На стадії будівництва');
});

test('радіус точки росте з місткістю й обмежений', () => {
  assert.equal(SL.radius(null), 4);
  assert.ok(SL.radius(500) > SL.radius(100));
  assert.equal(SL.radius(1e6), 17);
});
