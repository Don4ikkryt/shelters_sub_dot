// node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SL = require('../assets/logic.js');

const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'shelters.json'), 'utf8'));
const items = data.items;

test('дані: 377 проєктів, у кожного координати в межах України і відомий тип', () => {
  assert.equal(items.length, 377);
  assert.equal(data.count, 377);
  for (const it of items) {
    assert.ok(it.lat > 44 && it.lat < 52.5 && it.lon > 22 && it.lon < 40.5, it.project);
    assert.ok(SL.TYPES.includes(it.type), it.type);
    assert.ok(SL.KINDS.includes(it.kind), it.kind);
    assert.ok(Number.isInteger(it.id), it.project);
  }
});

test('службових колонок бази в даних немає', () => {
  const keys = new Set(items.flatMap(Object.keys));
  for (const k of ['Перевірити', 'Що змінено', 'Рядок у джерелі', 'Джерело координат', 'КАТОТТГ', 'check', 'changes', 'allocated', 'used']) {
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
  assert.equal(Object.keys(H).length, 223);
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
  assert.equal(items.filter(it => /дотац/i.test(it.funding)).length, 46);
  assert.ok(items.every(it => !/дотац/i.test(it.funding) || it.funding === 'Дотація'));
  const f = SL.emptyFilters(); f.funding = 'Дотація';
  assert.equal(SL.applyFilters(items, f).length, 46);
  // старе посилання на прибрану категорію не лишає фільтр, що нічого не показує
  assert.equal(SL.fromHash('#f=' + encodeURIComponent('Дотація і субвенція')).filters.funding, '');
  assert.equal(SL.fromHash('#f=' + encodeURIComponent('Дотація')).filters.funding, 'Дотація');
});

test('фільтри: область, типи, рік, пошук з різними апострофами, skip', () => {
  const f = SL.emptyFilters();
  assert.equal(SL.applyFilters(items, f).length, 377);
  f.oblast = 'Київ';
  assert.equal(SL.applyFilters(items, f).length, 35);
  assert.equal(SL.applyFilters(items, f, 'oblast').length, 377);
  f.oblast = ''; f.types = ['Нове будівництво ПРУ'];
  assert.equal(SL.applyFilters(items, f).length, 91);
  f.types = []; f.year = '2023';
  assert.equal(SL.applyFilters(items, f).length, 152);
  assert.equal(SL.applyFilters(items, f, 'year').length, 377);
  const q = SL.emptyFilters(); q.q = "кам'янець";
  const r = SL.applyFilters(items, q);
  assert.ok(r.length >= 2 && r.every(it => SL.norm(it.hromada + it.school + it.project).includes("кам'янець")));
  q.q = '22909';
  assert.equal(SL.applyFilters(items, q).length, 1);
  // громада: за кодом; skip 'oblast' знімає всю географію; пошук знаходить і нову назву перейменованої
  const g = SL.emptyFilters(); g.oblast = 'Київ'; g.hromada = 'UA8000000';
  assert.equal(SL.applyFilters(items, g).length, 35);
  assert.equal(SL.applyFilters(items, g, 'oblast').length, 377);
  const ber = Object.keys(data.hromadas).find(c => data.hromadas[c].n === 'Берестинська');
  const its = items.map(it => Object.assign({}, it, it.hc === ber ? { hn: 'Берестинська' } : {}));
  const s = SL.emptyFilters(); s.q = 'берестинська';
  assert.ok(SL.applyFilters(its, s).every(it => it.hc === ber));
  g.oblast = ''; g.hromada = ber;
  assert.equal(SL.applyFilters(items, g).length, items.filter(it => it.hromada === 'Красноградська').length);
});

test('summarize рахує суми й частку використаного', () => {
  const s = SL.summarize(items);
  assert.equal(s.count, 377);
  assert.ok(s.estimate > 2.3e10 && s.estimate < 2.34e10);
  assert.ok(s.capacity > 160000);
  const none = SL.summarize([]);
  assert.equal(none.estimate, 0);
});

test('breakdown: за роками в заданому порядку, сума за типами = разом', () => {
  const b = SL.breakdown(items, it => it.year, 'count', [2023, 2024, 2025, 2026]);
  assert.deepEqual(b.map(r => r.key), [2023, 2024, 2025, 2026]);
  assert.equal(b.reduce((a, r) => a + r.total, 0), 377);
  for (const r of b) assert.equal(SL.TYPES.reduce((a, t) => a + r.byType[t], 0), r.total);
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
  f.oblast = 'Харківська'; f.hromada = 'UA6312001'; f.types = ['Кап.ремонт та реконструкція ПРУ', 'Нове будівництво ПРУ']; f.year = '2025'; f.q = 'ліцей №1';
  const h = SL.toHash(f, { m: 'estimate', s: '12' });
  const back = SL.fromHash(h);
  assert.deepEqual(back.filters, f);
  assert.equal(back.metric, 'estimate');
  assert.equal(SL.fromHash('#m=allocated').metric, 'count'); // старе посилання на прибраний показник
  assert.equal(back.sel, '12');
  assert.equal(SL.toHash(SL.emptyFilters()), '');
  assert.equal(SL.fromHash('#m=щось').metric, 'count');
  assert.deepEqual(SL.fromHash('#t=Найпростіше укриття|Підземна школа').filters.types, ['Найпростіше укриття']);
});

test('CSV: BOM, крапка з комою, лапки навколо тексту з ; і "', () => {
  const csv = SL.toCSV([{ school: 'Ліцей "Успіх"; №3', id: 1, estimate: 1234.5, project: 'x' }]);
  assert.ok(csv.startsWith('﻿Заклад;'));
  assert.ok(!/Виділено|Використано/.test(csv.split('\r\n')[0])); // з сум — лише кошторисна вартість
  const row = csv.split('\r\n')[1];
  assert.ok(row.startsWith('"Ліцей ""Успіх""; №3";x;'));
  assert.ok(row.includes(';1234,5;'));
  assert.equal(SL.toCSV(items).trim().split('\r\n').length, 378);
});

test('радіус точки росте з місткістю й обмежений', () => {
  assert.equal(SL.radius(null), 4);
  assert.ok(SL.radius(500) > SL.radius(100));
  assert.equal(SL.radius(1e6), 17);
});
