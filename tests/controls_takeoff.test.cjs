const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../site/controls-takeoff.js');
const { EQUIPMENT_TAG_RE, pageEvidence, buildTakeoff, csvCell, scheduleData, pointEstimate } = globalThis.HvacControlsTakeoff;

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

test('uses the body heading as the evidence target when the bookmark title comes from the index', () => {
  const sheet = drawing(8, 'M-712', 'MECHANICAL CONTROLS - VAV POINTS LIST', [
    'POINTS LIST SCHEDULE FOR UNIT CONTROLLER',
    'MECHANICAL CONTROLS - VAV POINTS LIST'
  ].join('\n'));
  assert.deepEqual(pageEvidence(sheet), [{
    kind: 'points',
    heading: 'MECHANICAL CONTROLS - VAV POINTS LIST',
    anchorHeading: 'POINTS LIST SCHEDULE FOR UNIT CONTROLLER'
  }]);
});

test('keeps supported tags and their estimating evidence, while flags may cite other pages', () => {
  const report = buildTakeoff([
    drawing(4, 'M-001', 'DRAWING INDEX', '', ['AHU-01'], ['sheet_index']),
    drawing(7, 'M-601', 'MECHANICAL SCHEDULES', '', ['AHU-01', 'FPVAV-02'], ['schedule']),
    drawing(9, 'MD101', 'MECHANICAL DEMOLITION PLAN', '(E) AHU-01', ['AHU-01','AHU-1']),
    drawing(10, 'M-701', 'MECHANICAL CONTROLS - VAV POINTS LIST', 'POINTS LIST', ['AHU-01','AHU-01','B-60']),
    drawing(11, 'M-702', 'CONTROLS SEQUENCE', 'SEQUENCE OF OPERATION', ['DOAS-01'])
  ]);
  assert.deepEqual(report.rows.map((row) => row[0]).sort(), ['AHU-01', 'DOAS-01', 'FPVAV-02']);
  const ahu = report.rows.find((row) => row[0] === 'AHU-01');
  assert.equal(ahu[3], 'M-601 (PDF p. 7)');
  assert.equal(ahu[6], 'M-701 (PDF p. 10)');
  assert.match(ahu[7], /AHU-1.*MD101/);
  assert.deepEqual(ahu.slice(8), ['', '']);
  assert.ok(report.rows.every((row) => row.length === report.headers.length));
  assert.deepEqual(report.reviewGroups, [
    { title: 'Check tag variants', items: [
      { page: 'M-601 (PDF p. 7)', pageNumber: 7, tags: ['AHU-01'] },
      { page: 'MD101 (PDF p. 9)', pageNumber: 9, tags: ['AHU-1'] }
    ] },
    { title: 'Confirm existing and demolition scope', items: [
      { page: 'MD101 (PDF p. 9)', pageNumber: 9, tags: ['AHU-01'] }
    ] },
    { title: 'Check missing schedule evidence', items: [
      { page: 'M-702 (PDF p. 11)', pageNumber: 11, tags: ['DOAS-01'] }
    ] }
  ]);
});

test('labels possible typical and OCR matches, with no new rows for implied tags', () => {
  const report = buildTakeoff([
    drawing(1, 'M-601', 'MECHANICAL EQUIPMENT SCHEDULE', '', ['VAV-01', 'AHU-01'], ['schedule']),
    drawing(2, 'M-701', 'CONTROLS DETAILS', 'TYPICAL VAV CONTROL DIAGRAM', []),
    drawing(3, 'M-702', 'CONTROLS DETAILS', 'VAV POINTS LIST (TYPICAL)', ['VAV-01']),
    drawing(4, 'M-703', 'CONTROLS DETAILS', 'TYPICAL VAV-99 CONTROL DIAGRAM', []),
    drawing(5, 'M-704', 'CONTROLS DETAILS', 'TYPICAL RTU SEQUENCE OF OPERATION', []),
    drawing(6, 'M-705', 'CONTROLS DETAILS', 'TYPICAL VAV POINTS LIST REFER TO OTHER SHEETS', []),
    { ...drawing(7, 'M-706', 'CONTROL DIAGRAMS', '', ['VAV-01']), inferredTags: ['VAV-01'] }
  ]);
  assert.deepEqual(report.rows.map((row) => row[0]), ['AHU-01', 'VAV-01']);
  assert.equal(report.rows[0][4], '');
  assert.equal(report.rows[1][4], 'OCR match, verify: M-706 (PDF p. 7); Typical, verify: M-701 (PDF p. 2)');
  assert.equal(report.rows[1][6], 'M-702 (PDF p. 3)');
  assert.equal(report.reviewGroups.length, 0);
});

test('merges the same review issue by sheet and skips schedule checks for controls accessories', () => {
  const report = buildTakeoff([
    drawing(1, 'M-701', 'CONTROL DIAGRAM', '', ['AHU-01', 'VAV-01', 'VFD-01']),
    { ...drawing(2, 'M-601', 'EQUIPMENT SCHEDULE', '', ['AHU-01'], ['schedule']), inferredTags: ['AHU-01'] }
  ]);
  assert.match(report.rows[0][7], /No exact schedule match.*M-701/);
  assert.equal(report.rows.find((row) => row[0] === 'VFD-01')[7], '');
  assert.deepEqual(report.reviewGroups[0].items, [
    { page: 'M-701 (PDF p. 1)', pageNumber: 1, tags: ['AHU-01', 'VAV-01'] }
  ]);
});

test('extracts controls families and escapes spreadsheet formulas', () => {
  assert.deepEqual('HWP-01 DDCP-01 FPVAV-02 CV-01 CD-02 WRH-02'.match(EQUIPMENT_TAG_RE),
    ['HWP-01','DDCP-01','FPVAV-02','CV-01','CD-02','WRH-02']);
  assert.equal(csvCell(' =A1'), '"\' =A1"');
});

test('reads ratings from the schedule row and summarizes equipment by type', () => {
  const schedule = drawing(2, 'M-601', 'MECHANICAL EQUIPMENT SCHEDULE', [
    'AHU-1    AIR HANDLER  4500 CFM  2.5 IN.WG  45 GPM  10 HP',
    'AHU-10   AIR HANDLER  9000 CFM  20 HP',
    'VAV-101  VAV TERMINAL  650 CFM',
    'VAV-102  VAV TERMINAL  850 CFM'
  ].join('\n'), ['AHU-1', 'AHU-10', 'VAV-101', 'VAV-102'], ['schedule']);
  assert.equal(scheduleData(schedule.text, 'AHU-1'), '4500 CFM; 2.5 IN.WG; 45 GPM; 10 HP');
  const report = buildTakeoff([schedule]);
  const ahu = report.rows.find((row) => row[0] === 'AHU-1');
  assert.deepEqual(ahu.slice(0, 3), ['AHU-1', 'AHU', '4500 CFM; 2.5 IN.WG; 45 GPM; 10 HP']);
  assert.deepEqual(report.summary, [{ family: 'AHU', count: 2 }, { family: 'VAV', count: 2 }]);
});

test('estimates points from counts, defaults, and estimator overrides', () => {
  const summary = [{ family: 'VAV', count: 10 }, { family: 'AHU', count: 2 }, { family: 'VFD', count: 2 }];
  assert.deepEqual(pointEstimate(summary), { total: 108, lines: [
    { family: 'VAV', count: 10, each: 6, points: 60 },
    { family: 'AHU', count: 2, each: 24, points: 48 },
    { family: 'VFD', count: 2, each: 0, points: 0 }
  ] });
  assert.equal(pointEstimate(summary, { VAV: 7, VFD: 'x', AHU: -3 }).total, 70);
});
