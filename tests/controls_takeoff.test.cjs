const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../site/controls-takeoff.js');
const { EQUIPMENT_TAG_RE, pageEvidence, buildTakeoff, scheduleData } = globalThis.HvacControlsTakeoff;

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

test('extracts controls families', () => {
  assert.deepEqual('HWP-01 DDCP-01 FPVAV-02 CV-01 CD-02 WRH-02'.match(EQUIPMENT_TAG_RE),
    ['HWP-01','DDCP-01','FPVAV-02','CV-01','CD-02','WRH-02']);
});

test('reads ratings from the schedule row', () => {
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
});

test('keeps compound tags separate and reads unhyphenated tags for long families', () => {
  const { normalizeTag } = globalThis.HvacControlsTakeoff;
  const tags = (text) => [...new Set([...text.matchAll(EQUIPMENT_TAG_RE)].map((match) => normalizeTag(match[0])))];
  assert.deepEqual(tags('VAV-1-01 VAV-1-02 VAV 2-14 VAV-2.03 AHU1 AHU 1 RTU-1A EF-1.1'),
    ['VAV-1-01', 'VAV-1-02', 'VAV-2-14', 'VAV-2.03', 'AHU-1', 'RTU-1A', 'EF-1.1']);
  assert.deepEqual(tags('VAV 650 CFM, RTU 15 TONS, VFD 10HP, VAV 1/2" tube, VAV 6x10, P 1, B 1, CH 2'), []);
  assert.equal(scheduleData('VAV-1-01 300 CFM\nVAV-1 900 CFM', 'VAV-1'), '900 CFM');
  assert.equal(scheduleData('AHU 1 5,000 CFM', 'AHU-1'), '5,000 CFM');
  assert.equal(scheduleData('CD-01 OUTSIDE AIR DOAS-01 1960 CFM\nDOAS-01 DOAS UNIT 3180 CFM', 'DOAS-01'), '3180 CFM');
});

test('reads ratings from a schedule row that wraps onto the next line', () => {
  const text = 'AHU-1 AIR HANDLER\n4500 CFM 2.5 IN.WG 45GPM 10 HP\nRTU-1 ROOFTOP UNIT\n6000 CFM 15TONS';
  assert.equal(scheduleData(text, 'AHU-1'), '4500 CFM; 2.5 IN.WG; 45GPM; 10 HP');
  assert.equal(scheduleData(text, 'RTU-1'), '6000 CFM; 15TONS');
  assert.equal(scheduleData('EF-2 EXHAUST FAN\nVAV-1 650 CFM', 'EF-2'), '');
});

test('adds controls spec sections and sequence citations from specification pages', () => {
  const spec = (pageNumber, number, title, text, tags) => ({ pageNumber, text, tags, sourceFile: 'specs.pdf',
    specification: { number, title, heading: pageNumber === 20 || pageNumber === 30 || pageNumber === 40 ? 'SECTION ' + number : '' } });
  const report = buildTakeoff([
    drawing(7, 'M-601', 'MECHANICAL SCHEDULES', 'AHU-1 4500 CFM', ['AHU-1'], ['schedule'])
  ], [
    spec(20, '23 09 93', 'SEQUENCE OF OPERATIONS FOR HVAC CONTROLS', 'AHU-1 START', ['AHU-1', 'EF-9']),
    spec(21, '23 09 93', 'SEQUENCE OF OPERATIONS FOR HVAC CONTROLS', 'AHU-1 STOP', ['AHU-1']),
    spec(30, '25 50 00', 'INTEGRATED AUTOMATION', 'AHU-1', ['AHU-1']),
    spec(40, '23 05 00', 'COMMON WORK RESULTS', 'AHU-1', ['AHU-1'])
  ]);
  assert.deepEqual(report.references.filter((ref) => ref.kind === 'specification').map((ref) => ref.pageNumber), [20, 30]);
  assert.deepEqual(report.rows.map((row) => row[0]), ['AHU-1']);
  assert.equal(report.rows[0][5], '23 09 93 (PDF p. 20); 23 09 93 (PDF p. 21)');
});

test('rejects decimal ratings without falling back to the integer part', () => {
  const { normalizeTag } = globalThis.HvacControlsTakeoff;
  const tags = (text) => [...text.matchAll(EQUIPMENT_TAG_RE)].map((match) => normalizeTag(match[0]));
  assert.deepEqual(tags('VFD 7.5 HP, VAV 2.5 TONS, AHU 1.5 IN, VAV-2.03'), ['VAV-2.03']);
});

test('marks a corrected OCR tag in a sequence specification as inferred', () => {
  const report = buildTakeoff([drawing(7, 'M-601', 'MECHANICAL SCHEDULES', 'AHU-10', ['AHU-10'], ['schedule'])], [{
    pageNumber: 20, text: 'AHU-1O START', tags: ['AHU-10'], inferredTags: ['AHU-10'], sourceFile: 'specs.pdf',
    specification: { number: '23 09 93', title: 'SEQUENCE OF OPERATIONS FOR HVAC CONTROLS', heading: 'SECTION 23 09 93' }
  }]);
  assert.equal(report.rows[0][5], 'OCR match, verify: 23 09 93 (PDF p. 20)');
});
