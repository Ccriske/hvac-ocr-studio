const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../site/term-search.js');
const { PRESETS, parseTerms, compileTerm, searchPages } = globalThis.HvacTermSearch;

test('parses one term per line with aliases, comments and duplicates', () => {
  assert.deepEqual(parseTerms('# Division 01\nliquidated damages | LD\n\nwarranty\nWarranty\n | \n'), [
    { label: 'liquidated damages', aliases: ['liquidated damages', 'LD'] },
    { label: 'warranty', aliases: ['warranty'] }
  ]);
});

test('matches aliases across line breaks and dash variants, with whole-word and case options', () => {
  const pattern = compileTerm(['air handling unit', 'AHU', 'mock-up']);
  assert.deepEqual('AIR\nHANDLING  UNIT, ahus, MOCK–UP'.match(pattern), ['AIR\nHANDLING  UNIT', 'ahu', 'MOCK–UP']);
  assert.deepEqual('AHU AHUs CHAHU'.match(compileTerm(['AHU'], { wholeWord: true })), ['AHU']);
  assert.deepEqual('BAS bas'.match(compileTerm(['BAS'], { caseSensitive: true })), ['BAS']);
  assert.deepEqual('AHU-1 AHU-12'.match(compileTerm(['AHU-\\d{2}'], { regex: true })), ['AHU-12']);
  assert.throws(() => compileTerm(['(unclosed'], { regex: true }), /Check the pattern/);
});

test('reports pages, counts, references and context for each term and leaves missing terms empty', () => {
  const pages = [
    { pageNumber: 3, reference: '01 29 00', text: 'Liquidated damages of $1,500 per day apply. Liquidated damages accrue.' },
    { pageNumber: 9, reference: 'M-701', text: 'No damages here.' }
  ];
  const [found, missing] = searchPages(pages, parseTerms('liquidated damages | LD\nBuy American | BABA'), { wholeWord: true });
  assert.equal(found.total, 2);
  assert.deepEqual(found.pages.map(({ pageNumber, reference, count }) => [pageNumber, reference, count]), [[3, '01 29 00', 2]]);
  assert.equal(found.pages[0].context.match, 'Liquidated damages');
  assert.match(found.pages[0].context.after, /^ of \$1,500 per day/);
  assert.deepEqual(missing.pages, []);
});

test('ships the spec finder presets', () => {
  assert.deepEqual(Object.keys(PRESETS), ['Division 01 bid risk', 'Mechanical / HVAC', 'Electrical']);
  assert.ok(PRESETS['Division 01 bid risk'].includes('liquidated damages | LD'));
});
