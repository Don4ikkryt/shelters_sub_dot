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
  for (const k of ['Перевірити', 'Що змінено', 'Рядок у джерелі', 'Джерело координат', 'КАТОТТГ', 'check', 'changes']) {
    assert.ok(!keys.has(k), k);
  }
});

test('області з даних збігаються з назвами меж областей', () => {
  const geo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'oblasts.json'), 'utf8'));
  const names = new Set(geo.features.map(f => f.properties.name));
  for (const it of items) assert.ok(names.has(it.oblast), it.oblast);
});

test('громади: кожна точка лежить у громаді своєї області', () => {
  const geo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'oblasts.json'), 'utf8'));
  const hg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'hromadas.json'), 'utf8'));
  const codeOf = Object.fromEntries(geo.features.map(f => [f.properties.name, f.properties.code]));
  const obOf = Object.fromEntries(hg.features.map(f => [f.properties.c, f.properties.o]));
  assert.equal(hg.features.length, 1769);
  for (const f of hg.features) {
    assert.match(f.properties.c, /^UA\d{7}$/);
    assert.ok(f.properties.n, f.properties.c);
    assert.ok(Object.values(codeOf).includes(f.properties.o), f.properties.o);
  }
  const codes = SL.locate(items, hg.features);
  items.forEach((it, i) => {
    assert.ok(codes[i], `поза громадами: ${it.school}`);
    assert.equal(obOf[codes[i]], codeOf[it.oblast], `${it.school}: громада ${codes[i]} не в області ${it.oblast}`);
  });
  // Точка в щілині між громадами джерела дістається найближчій; море — нікому.
  assert.deepEqual(SL.locate([{ lat: 50.306464, lon: 28.603922 }, { lat: 46.0, lon: 36.5 }, { lat: 50.45, lon: 30.52 }], hg.features),
    ['UA1804019', null, 'UA8000000']);
});

test('fundingGroup / fundingLabel', () => {
  assert.equal(SL.fundingGroup('Субвенція23/24'), 'Субвенція');
  assert.equal(SL.fundingGroup('Дотація'), 'Дотація');
  assert.equal(SL.fundingGroup('Дотація/субвенція23'), 'Дотація і субвенція');
  assert.equal(SL.fundingLabel('Субвенція23/25'), 'Субвенція 2023, 2025');
  assert.equal(SL.fundingLabel('Дотація'), 'Дотація');
  for (const it of items) assert.ok(SL.FUNDING.includes(SL.fundingGroup(it.funding)), it.funding);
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
});

test('summarize рахує суми й частку використаного', () => {
  const s = SL.summarize(items);
  assert.equal(s.count, 377);
  assert.ok(s.schools < 377 && s.schools > 350);
  assert.ok(s.allocated > 8e9 && s.allocated < 9e9);
  assert.ok(s.usedPct > 0.5 && s.usedPct < 1);
  const none = SL.summarize([]);
  assert.equal(none.usedPct, null);
});

test('breakdown: за роками в заданому порядку, сума за типами = разом', () => {
  const b = SL.breakdown(items, it => it.year, 'count', [2023, 2024, 2025, 2026]);
  assert.deepEqual(b.map(r => r.key), [2023, 2024, 2025, 2026]);
  assert.equal(b.reduce((a, r) => a + r.total, 0), 377);
  for (const r of b) assert.equal(SL.TYPES.reduce((a, t) => a + r.byType[t], 0), r.total);
  const o = SL.breakdown(items, it => it.oblast, 'allocated');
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
  assert.equal(SL.fmtShort(1234567890, 'allocated'), '1,2 млрд');
  assert.equal(SL.fmtShort(350e6, 'allocated'), '350 млн');
  assert.equal(SL.fmtShort(245, 'count'), '245');
  assert.deepEqual(SL.niceTicks(152, 4), [0, 50, 100, 150, 200]);
  assert.deepEqual(SL.niceTicks(0), [0, 1]);
});

test('стан в адресі: туди й назад', () => {
  const f = SL.emptyFilters();
  f.oblast = 'Харківська'; f.types = ['Кап.ремонт та реконструкція ПРУ', 'Нове будівництво ПРУ']; f.year = '2025'; f.q = 'ліцей №1';
  const h = SL.toHash(f, { m: 'allocated', s: '12' });
  const back = SL.fromHash(h);
  assert.deepEqual(back.filters, f);
  assert.equal(back.metric, 'allocated');
  assert.equal(back.sel, '12');
  assert.equal(SL.toHash(SL.emptyFilters()), '');
  assert.equal(SL.fromHash('#m=щось').metric, 'count');
  assert.deepEqual(SL.fromHash('#t=Найпростіше укриття|Підземна школа').filters.types, ['Найпростіше укриття']);
});

test('CSV: BOM, крапка з комою, лапки навколо тексту з ; і "', () => {
  const csv = SL.toCSV([{ school: 'Ліцей "Успіх"; №3', id: 1, allocated: 1234.5, project: 'x' }]);
  assert.ok(csv.startsWith('﻿Заклад;'));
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
