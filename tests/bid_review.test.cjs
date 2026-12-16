const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../site/bid-review.js');
require('../site/controls-takeoff.js');
const { mechanicalSection, isMechanical, bookmarkLabel, scanBidNotes } = globalThis.HvacBidReview;

const page = (sheet, title, text = '') => ({
  pageNumber: 1, sheets: sheet ? [sheet] : [], inferredTitle: title, text, categories: [], tags: []
});

test('makes short sheet bookmarks using the subject of the controls detail', () => {
  const vav = page('M-712', 'MECHANICAL CONTROLS - VAV TERMINAL UNIT PFP CONTROL DIAGRAM');
  assert.equal(bookmarkLabel(vav, { kind: 'schematic', heading: 'CONTROL DIAGRAM' }), 'M-712 VAV TERMINAL UNIT PFP');
  assert.equal(bookmarkLabel(vav, { kind: 'points', heading: 'POINTS LIST FOR VAV TERMINAL UNIT' }), 'M-712 VAV TERMINAL UNIT');
  assert.ok(bookmarkLabel(page('M-713', 'Air handling unit for a very long mechanical schedule title')).length <= 51);
});

test('prioritizes mechanical drawings and Division 23 headings or continuation footers', () => {
  assert.equal(isMechanical(page('MS-101', 'HVAC FLOOR PLAN')), true);
  assert.equal(isMechanical(page('E-101', 'MECHANICAL EQUIPMENT POWER')), false);
  const spec = page('', 'SECTION 23 09 23', 'SECTION 23 09 23\nDIRECT DIGITAL CONTROL FOR HVAC\nPART 1 GENERAL');
  assert.equal(bookmarkLabel(spec, { section: mechanicalSection(spec) }), '23 09 23 DIRECT DIGITAL CONTROL FOR HVAC');
  assert.equal(mechanicalSection(page('', '', '2.2 Control materials\n230923 - Page 2')), '23 09 23');
  assert.equal(mechanicalSection(page('', '', 'SECTION 26 05 33\nRACEWAYS')), '');
});

test('finds wrapped conduit, responsibility and integration notes across drawings', () => {
  const notes = scanBidNotes([
    'PROVIDE CONDUIT FOR ALL',
    'CONTROL WIRE AND CABLE.',
    '24V CONTROL POWER BY MECHANICAL CONTROLS CONTRACTOR.',
    'PROVIDE BACNET/IP GATEWAY TO BAS.',
    'Provide conduit for all lighting and receptacles.'
  ].join('\n'), false);
  assert.ok(notes.some((note) => note.title === 'Conduit & wiring' && /CONTROL WIRE/.test(note.excerpt)));
  assert.ok(notes.some((note) => note.title === 'Scope & trade responsibilities' && /CONTRACTOR/i.test(note.phrase)));
  assert.ok(notes.some((note) => note.title === 'Integration & interfaces' && /BACNET\/IP/i.test(note.phrase)));
  assert.ok(notes.every((note) => !/receptacles/i.test(note.excerpt)));
  assert.deepEqual(scanBidNotes('CONDUIT\nEMT\nHVAC DETAILS', true), []);
  assert.deepEqual(scanBidNotes('CONCEAL ALL CONDUITS IN WALLS.', false), []);
});

test('excludes general electrical evidence while retaining explicit BAS drawings', () => {
  const electrical = {
    ...page('E-601', 'WIRING DIAGRAM', 'WIRING DIAGRAM A'), mechanical: false,
    classificationSource: 'sheet_index', tags: ['AHU-01']
  };
  const bas = { ...electrical, pageNumber: 2, inferredTitle: 'BAS WIRING DIAGRAM' };
  const report = HvacControlsTakeoff.buildTakeoff([electrical, bas]);
  assert.deepEqual(report.references.map((ref) => ref.pageNumber), [2]);
});

test('skips spec references and general trade notes but keeps controls scope from plan notes', () => {
  const notes = scanBidNotes([
    '1. SEE SPECIFICATION SECTION 23 05 00 FOR GENERAL REQUIREMENTS.',
    '2. REFER TO SECTION 23 09 23 FOR CONTROLS.',
    '3. CONTRACTOR IS RESPONSIBLE FOR FIELD VERIFYING ALL DIMENSIONS.',
    '4. TEST AND BALANCE BY OWNER.',
    '5. WARRANTY ALL WORK FOR ONE YEAR.',
    '6. ALL CONDUIT AND WIRING BY DIVISION 26 UNLESS NOTED OTHERWISE.',
    '7. DUCT SMOKE DETECTOR FURNISHED BY DIVISION 28.',
    '8. EXHAUST FAN INTERLOCKED WITH AHU-1.',
    '9. PROVIDE BACNET MS/TP INTERFACE.',
    '10. PROVIDE BACNET MS/TP INTERFACE.'
  ].join('\n'), true);
  assert.deepEqual(notes.map(({ label, bookmark }) => [label, bookmark]), [
    ['Responsibility', 'ALL CONDUIT AND WIRING BY DIVISION 26 UNLESS NOTED OTHERWISE'],
    ['Responsibility', 'DUCT SMOKE DETECTOR FURNISHED BY DIVISION 28'],
    ['Integration', 'INTERLOCKED'],
    ['Integration', 'BACNET MS/TP']
  ]);
});

test('treats a controls sheet as controls context for closeout notes', () => {
  const text = 'PROVIDE GRAPHICS FOR ALL SYSTEMS.\nSUBMIT TREND LOGS FOR 2 WEEKS.';
  assert.deepEqual(scanBidNotes(text, true), []);
  assert.deepEqual(scanBidNotes(text, true, true).map(({ phrase }) => phrase), ['GRAPHICS', 'TREND LOGS']);
});

test('skips a bare schedule column heading as an integration note', () => {
  assert.deepEqual(scanBidNotes('TAG\nSYSTEM\nINTERLOCK\nCD-01 OUTSIDE AIR DOAS-01', true), []);
  assert.equal(scanBidNotes('EF-2 INTERLOCKED WITH AHU-1 OCCUPIED STATUS', true)[0].label, 'Integration');
});

test('skips a general coordination note that only mentions conduit', () => {
  assert.deepEqual(scanBidNotes('DUCTWORK, PIPING AND CONDUIT, AS SHOWN ON DRAWINGS, IS CONCEPTUAL AND SHALL BE FIELD VERIFIED.', true), []);
  assert.equal(scanBidNotes('ALL BAS WIRING SHALL BE IN EMT CONDUIT.', true)[0].label, 'Conduit');
});

test('drops the shared discipline words from sheet bookmark titles', () => {
  const page = { sheets: ['MP2.01'], inferredTitle: 'MECHANICAL & PLUMBING PLANS - DEMOLITION & NEW WORK - BASEMENT', text: '' };
  assert.equal(bookmarkLabel(page), 'MP2.01 PLANS - DEMOLITION & NEW WORK - BASEMENT');
});
