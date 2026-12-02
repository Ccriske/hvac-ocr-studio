const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../site/controls-takeoff.js');
const { EQUIPMENT_TAG_RE, pageEvidence, buildTakeoff, csvCell } = globalThis.HvacControlsTakeoff;

const drawing = (number, sheet, title, text, tags = [], categories = [], source = 'sheet_index') => ({
  pageNumber: number, sheets: [sheet], inferredTitle: title, text, tags, categories, classificationSource: source
});

test('recognizes multiple explicit controls headings on a sheet and ignores prose references', () => {
  const mixed = drawing(8, 'M-700', 'CONTROLS DETAILS', [
    'P   SEQUENCE OF OPERATION - TERMINAL UNIT',
    'POINTS LIST SCHEDULE FOR UNIT CONTROLLER',
    'CONTROL SCHEMATIC',
    'PROVIDE A POINTS SCHEDULE IN TABULAR FORM'
  ].join('\n'));
  assert.deepEqual(pageEvidence(mixed).map((entry) => entry.kind), ['schematic', 'sequence', 'points']);
  assert.deepEqual(pageEvidence(drawing(6, 'M-500', 'DETAILS', 'POINTS LIST SCHEDULE: REFER TO GENERAL NOTES SHEETS')), []);
  assert.deepEqual(pageEvidence(drawing(7, 'M-601', 'MECHANICAL SCHEDULES', '', [], ['schedule'])).map((entry) => entry.kind), ['schedule']);
  assert.deepEqual(pageEvidence(drawing(7, 'M-702', 'CONTROLS', 'POINTS SCHEDULE INSTRUCTIONS:')).map((entry) => entry.kind), ['notes']);
});

test('keeps exact tags separate and gives the estimator evidence and blank review fields', () => {
  const report = buildTakeoff([
    drawing(4, 'M-001', 'DRAWING INDEX', '', ['AHU-01'], ['sheet_index']),
    drawing(7, 'M-601', 'MECHANICAL SCHEDULES', '', ['AHU-01', 'FPVAV-02'], ['schedule']),
    drawing(9, 'MD101', 'MECHANICAL DEMOLITION PLAN', '(E) AHU-1', ['AHU-1']),
    drawing(10, 'M-701', 'MECHANICAL CONTROLS - VAV POINTS LIST', 'POINTS LIST', ['AHU-01','AHU-01'])
  ]);
  const tags = report.rows.filter((row) => row[0] === 'Equipment tag');
  assert.equal(tags.length, 3);
  const ahu = tags.find((row) => row[1] === 'AHU-01');
  const existing = tags.find((row) => row[1] === 'AHU-1');
  assert.equal(ahu[2], 'M-601 (PDF p. 7)');
  assert.equal(ahu[5], 'M-701 (PDF p. 10)');
  assert.match(ahu[9], /AHU-1/);
  assert.match(existing[9], /Existing notation.*demolition sheet/);
  assert.deepEqual(ahu.slice(10), ['', '', '']);
  assert.ok(report.rows.every((row) => row.length === report.headers.length));
});

test('extracts controls families and escapes spreadsheet formulas', () => {
  assert.deepEqual('HWP-01 DDCP-01 FPVAV-02 CV-01 CD-02 WRH-02'.match(EQUIPMENT_TAG_RE),
    ['HWP-01','DDCP-01','FPVAV-02','CV-01','CD-02','WRH-02']);
  assert.equal(csvCell(' =A1'), '"\' =A1"');
});
