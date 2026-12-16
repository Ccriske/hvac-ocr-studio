const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../site/sheet-navigation.js');
const { readTable, fieldCandidates, resolveFields, equipmentAliases } = globalThis.HvacSheetNavigation;

function word(text, x, y, width = text.length * 5, size = 10, horizontal = true) {
  return { text, x0: x, x1: x + width, y0: y - size, y1: y, baseline: y, horizontal,
    rect: [x, y - size, x + width, y] };
}

test('pairs index columns using their display rows after border and out-of-order text', () => {
  const border = Array.from({ length: 23 }, (_, i) => word(String(i + 1), (i + 1) * 35, 15));
  const field = [
    word('SHEET', 410, 58), word('LIST', 440, 58),
    word('SHEET', 300, 80), word('NUMBER', 330, 80),
    word('SHEET', 490, 80), word('NAME', 520, 80),
    word('[EQUIPMENT', 400, 134), word('SCHEDULE', 450, 134),
    word('M-101', 300, 110), word('HVAC FLOOR PLAN', 400, 110),
    word('[M601', 300, 134), word('REVERSED CHARACTERS', 600, 134, 95, 10, false),
    word('M-999', 760, 134)
  ];
  const rows = readTable([...border, ...field], 1000, 700);
  assert.deepEqual([...rows.keys()], ['M101', 'M601']);
  assert.equal(rows.get('M601').title, 'EQUIPMENT SCHEDULE');
  assert.deepEqual(rows.get('M101').rect, [300, 100, 325, 110]);
});

test('prefers the labeled field and rejects a repeating project number', () => {
  const index = new Map([['CS110', {}], ['M100', {}]]);
  const layouts = ['CS110', 'M-100', 'M-711', 'M-712', 'M-713'].map((id) => ({
    candidates: fieldCandidates([
      word('M2', 880, 460), word('SHEET', 900, 530), word('ID', 931, 530),
      word('B1203', 900, 555, 45, 17), word(id, 886, 584, 67, 25),
    ], 1000, 650)
  }));
  assert.deepEqual(resolveFields(layouts, index).map((part) => part.number),
    ['CS110', 'M-100', 'M-711', 'M-712', 'M-713']);
});

test('requires schedule corroboration for an isolated OCR lookalike', () => {
  const aliases = equipmentAliases([
    { tags: ['AHU-01', 'AHU-1'], categories: ['schedule'] },
    { tags: ['AHU-01', 'RTU-01'], categories: ['floorplan'] },
    { tags: ['AHU-0T', 'RTU-0T', 'RTU-01'], categories: ['unclassified'] }
  ], [[], [], ['AHU-O1', 'RTU-O1']]);
  assert.deepEqual([...aliases], [['AHU-0T', 'AHU-01'], ['AHU-O1', 'AHU-01']]);
});

test('accepts wide title cells under a short left-aligned column header', () => {
  const rows = readTable([
    word('DRAWING INDEX', 45, 34), word('SHEET NO.', 45, 65), word('SHEET TITLE', 170, 65),
    word('M-101', 45, 98), word('MECHANICAL FLOOR PLAN - LEVEL 1', 170, 98, 240),
    word('M-601', 45, 130), word('MECHANICAL EQUIPMENT SCHEDULE', 170, 130, 250)
  ], 792, 528);
  assert.equal(rows.get('M601').title, 'MECHANICAL EQUIPMENT SCHEDULE');
});

test('reads index sheet numbers that carry printed table underscores', () => {
  const part = (text, x0, y0, x1) => ({ text, x0, y0, x1, y1: y0 + 10, baseline: y0 + 10, horizontal: true, rect: [x0, y0, x1, y0 + 10] });
  const rows = readTable([
    part('SHEET LIST', 100, 40, 180),
    part('SHEET NUMBER', 100, 60, 180), part('SHEET NAME', 200, 60, 280),
    part('M-301___________', 100, 80, 190), part('MECHANICAL SCHEDULES', 200, 80, 330),
    part('M-707___________', 100, 95, 190), part('MECHANICAL CONTROLS - VAV AHU SEQUENCE____', 200, 95, 400)
  ], 1000, 700);
  assert.deepEqual([...rows.values()].map(({ number, title }) => [number, title]), [
    ['M-301', 'MECHANICAL SCHEDULES'], ['M-707', 'MECHANICAL CONTROLS - VAV AHU SEQUENCE']
  ]);
});

test('skips a building number repeated under every SHEET ID label', () => {
  const page = (id) => [
    { text: 'SHEET ID', x0: 900, y0: 600, x1: 950, y1: 608, baseline: 608, horizontal: true },
    { text: 'B1203', x0: 905, y0: 612, x1: 940, y1: 620, baseline: 620, horizontal: true },
    { text: id, x0: 900, y0: 625, x1: 960, y1: 643, baseline: 643, horizontal: true }
  ];
  const ids = ['G-001', 'M-001', 'M-301', 'M-601', 'M-701'];
  const layouts = ids.map((id) => ({ candidates: fieldCandidates(page(id), 1000, 700) }));
  assert.deepEqual(resolveFields(layouts, new Map()).map((field) => field?.number), ids);
});

test('labels pages by sheet number, spec section page, or source label', () => {
  const { pageLabels } = globalThis.HvacSheetNavigation;
  const spec = { number: '23 09 93' };
  assert.deepEqual(pageLabels([
    { pageNumber: 1, sheets: ['M-001'] },
    { pageNumber: 2, sheets: ['M-101'] },
    { pageNumber: 3, sheets: ['M-101'] },
    { pageNumber: 4, sheets: [], specification: spec },
    { pageNumber: 5, sheets: [], specification: spec },
    { pageNumber: 6, sheets: [], pageLabel: 'Cover' },
    { pageNumber: 7, sheets: [], pageLabel: '7' }
  ]), ['M-001', 'M-101', 'M-101 (2)', '23 09 93-1', '23 09 93-2', 'Cover', '7']);
});

test('reads one-digit sheet numbers with a decimal, such as MP2.03', () => {
  const page = (id) => [
    { text: 'SHEET NO.', x0: 900, y0: 600, x1: 950, y1: 608, baseline: 608, horizontal: true },
    { text: id, x0: 900, y0: 625, x1: 960, y1: 643, baseline: 643, horizontal: true }
  ];
  const ids = ['MP0.00', 'MP2.01', 'MP2.03', 'M0.1'];
  const layouts = ids.map((id) => ({ candidates: fieldCandidates(page(id), 1000, 700) }));
  assert.deepEqual(resolveFields(layouts, new Map()).map((field) => field?.number), ids);
  assert.equal(fieldCandidates(page('MP2'), 1000, 700).length, 0);
});

test('matches OCR variants of a sheet number', () => {
  const { key } = globalThis.HvacSheetNavigation;
  assert.equal(key('MP201'), key('MP2.01'));
  assert.equal(key('MPO.00'), key('MP0.00'));
  assert.equal(key('M - 101'), key('M101'));
  assert.notEqual(key('MP2.01'), key('MP2.02'));
});
