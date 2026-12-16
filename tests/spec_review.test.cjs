const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../site/spec-review.js');
const { documentRole, identifySpecifications, precedingRequirement, scanControlsSpecification, compareRequirements } = globalThis.HvacSpecReview;
const page = (pageNumber, text, sheets = [], category = '') => ({
  pageNumber, text, sheets, categories: category ? [category] : []
});

test('tracks sections, continuations, and original plan pages in mixed sets', () => {
  const pages = [
    page(1, 'M-701 CONTROL DIAGRAM', ['M-701']),
    page(2, 'TABLE OF CONTENTS\nSECTION 23 09 23\nSECTION 26 05 33'),
    page(3, 'SECTION 230923.13 - DIRECT DIGITAL CONTROL\nPART 1 GENERAL'),
    page(4, 'Control execution requirements\n23 09 23.13 - Page 2'),
    page(5, 'SECTION 26 05 33\nRACEWAYS AND BOXES')
  ];
  identifySpecifications(pages, 1);
  assert.equal(pages[0].specification, undefined);
  assert.equal(pages[1].specification.number, '');
  assert.equal(pages[2].specification.title, 'DIRECT DIGITAL CONTROL');
  assert.equal(pages[3].specification.number, '23 09 23.13');
  assert.equal(pages[3].specification.title, 'DIRECT DIGITAL CONTROL');
  assert.equal(pages[4].specification.number, '26 05 33');
});

test('finds explicit discrepancies and returns a citation for each document', () => {
  const plan = page(1, [
    'All BAS control wiring shall be installed in EMT conduit.',
    'The BAS network shall use BACnet/IP.',
    'The BAS trend logs shall record every 5 minutes.'
  ].join('\n'), ['M-701']);
  const spec = page(2, [
    'SECTION 23 09 23',
    'All control wiring may be installed without conduit.',
    'The BAS network shall use BACnet MS/TP.',
    'The BAS trend logs shall record every 10 minutes.'
  ].join('\n'));
  identifySpecifications([plan, spec]);
  const differences = compareRequirements([plan, spec]);
  assert.deepEqual(differences.map((diff) => diff.title), [
    'BAS wiring in conduit', 'BAS network protocol', 'BAS trend interval'
  ]);
  assert.equal(differences[0].plans.reference, 'M-701');
  assert.equal(differences[0].specifications.reference, '23 09 23');
  assert.equal(differences[0].specifications.phrase, 'without conduit');
  assert.equal(differences[2].specifications.value, 600);
});

test('omits equivalent units, alternatives, conditional notes, and competing values', () => {
  const plan = page(1, [
    'The BAS network shall use BACnet/IP.',
    'The BAS network may use BACnet MS/TP.',
    'All BAS wiring shall be installed in EMT conduit.',
    'The BAS trend logs must record every 300 seconds.'
  ].join('\n'), ['M-701']);
  const spec = page(2, [
    'SECTION 23 09 23',
    'The BAS network shall use Modbus TCP.',
    'All control wiring may be installed without conduit above accessible ceilings.',
    'BAS wiring shall be run in conduit or cable tray.',
    'The BAS trend logs shall record every 5 minutes.'
  ].join('\n'));
  identifySpecifications([plan, spec]);
  assert.deepEqual(compareRequirements([plan, spec]), []);
});

test('recognizes a wrapped conduit directive on an identified controls sheet', () => {
  const plan = {
    ...page(1, 'PROVIDE CONDUIT FOR ALL CONTROL WIRE AND CABLE IN\nACCORDANCE WITH DIVISION 26.', ['M-702']),
    inferredTitle: 'Mechanical Controls Architecture'
  };
  const spec = {
    ...page(2, 'SECTION 23 09 23\nAll control wiring may be installed without conduit.'),
    sourcePage: 1
  };
  identifySpecifications([plan, spec], 1);
  const [difference] = compareRequirements([plan, spec]);
  assert.equal(difference.plans.phrase, 'PROVIDE CONDUIT FOR');
  assert.equal(difference.specifications.sourcePage, 1);
});

test('detects plans, specifications and combined documents from the page contents', () => {
  const plans = page(1, 'MECHANICAL FLOOR PLAN\nSHEET M-101');
  const specs = page(2, '23 09 23 - DIRECT DIGITAL CONTROL\nPART 1 - GENERAL\nSubmit product data.');
  assert.equal(documentRole([plans], 'beta.pdf'), 'plans');
  assert.equal(documentRole([specs], 'alpha.pdf'), 'specifications');
  assert.equal(documentRole([specs, plans], 'package.pdf'), 'combined');
  assert.equal(documentRole([page(1, 'Unlabeled notes')], 'untitled.pdf'), '');
});

test('keeps an unmarked continuation until the next drawing or section boundary', () => {
  const pages = [
    page(1, 'SECTION 23 09 23\nDIRECT DIGITAL CONTROLS\nPART 2 - PRODUCTS'),
    page(2, 'Continued from the previous page. Provide factory wiring.'),
    page(3, 'SHEET M-102\nMECHANICAL FLOOR PLAN')
  ];
  identifySpecifications(pages);
  assert.equal(pages[1].specification.part, 'PART 2 - PRODUCTS');
  assert.equal(pages[2].specification, undefined);
});

test('finds distinct spec requirements and keeps context from a continued clause', () => {
  const pages = [
    { ...page(1, 'SECTION 23 09 23\nSubmit shop drawings.\nSubmit product data.\nThe BAS contractor shall furnish\n23 09 23 - Page 1'), sourceFile: 'spec.pdf' },
    { ...page(2, 'control valves installed by the piping contractor.\nPART 3 EXECUTION\nPerform commissioning tests.'), sourceFile: 'spec.pdf' }
  ];
  identifySpecifications(pages, 0);
  const first = scanControlsSpecification(pages[0]);
  assert.deepEqual(first, [], 'routine submittals are not estimate bookmarks');
  const prior = precedingRequirement(...pages);
  const next = scanControlsSpecification(pages[1], prior);
  assert.ok(next.some(({ phrase, previousContext }) => phrase.includes('valves') && previousContext.includes('shall furnish')));
  assert.ok(next.some(({ phrase }) => phrase.includes('commissioning')));
  assert.equal(precedingRequirement(pages[0], { ...pages[1], sourceFile: 'another.pdf' }), '');
});

test('limits adjacent trades to clauses with a controls scope or interface', () => {
  const spec = { specification: { number: '26 05 33', title: 'RACEWAYS AND BOXES' }, text: [
    '1.01 RELATED SECTIONS',
    'A. Refer to Division 23.',
    'B. Provide EMT conduit for lighting and branch circuits.',
    'C. Install BAS control wiring in EMT conduit in mechanical rooms.',
    'D. Provide BACnet for the lighting control network.',
    'E. Provide insulation on refrigerant piping.',
    'F. Install fire alarm shutdown relays and connect them to the BAS.'
  ].join('\n') };
  assert.deepEqual(scanControlsSpecification(spec).map(({ excerpt, label }) => [excerpt, label]), [
    ['Install BAS control wiring in EMT conduit in mechanical rooms.', 'Wiring'],
    ['Install fire alarm shutdown relays and connect them to the BAS.', 'Integration']
  ]);
});

test('keeps scope and closeout requirements in core controls sections, not routine programming or submittals', () => {
  const spec = { specification: { number: '23 09 23', title: 'DIRECT DIGITAL CONTROL' }, text: [
    'PART 1 GENERAL', 'SECTION 23 09 23', '1.01 REFERENCES', 'A. Comply with Section 01 33 00.', '1.02 SCOPE',
    'B. Provide all work necessary for a complete installation.',
    'C. Provide 120 V power to the BAS panels; wiring by the electrical contractor.',
    'D. The controls contractor shall provide all flow meters furnished by others.',
    'E. Program alarm delays and occupied setpoints.',
    'F. Warranty: 2 years.',
    'G. Provide two days of operator training.',
    'H. Submit BAS shop drawings.',
    'I. The BAS shall trend supply temperatures every five minutes.',
    'J. Submit BAS shop drawings.'
  ].join('\n') };
  assert.deepEqual(scanControlsSpecification(spec).map(({ label }) => label), [
    'Responsibility', 'Responsibility', 'Closeout', 'Closeout'
  ]);
});

test('includes factory equipment integration and keeps list scope local', () => {
  const equipment = { specification: { number: '23 74 13', title: 'PACKAGED ROOFTOP UNITS' }, text: [
    'A. Provide BACnet/IP communication cards.',
    'B. Provide a stainless steel drain pan.',
    '1.04 BAS SUBMITTALS',
    'A. Submit wiring diagrams and product data.',
    '1.05 MECHANICAL SUBMITTALS',
    'A. Submit product data for duct insulation.'
  ].join('\n') };
  assert.deepEqual(scanControlsSpecification(equipment).map(({ label }) => label), ['Integration']);
});

test('keeps a measurable warranty clause without borrowing the heading for later articles', () => {
  const spec = { specification: { number: '23 09 23', title: 'DIRECT DIGITAL CONTROL' }, text: [
    '1.07 WARRANTY', 'A. Two years from acceptance, including 24 months of support.',
    '1.08 OTHER REQUIREMENTS', 'A. Provide 2 copies of the contract.',
    '1.09 EXECUTION', 'A. Interlock the AHU with the fire alarm shutdown relay.'
  ].join('\n') };
  assert.deepEqual(scanControlsSpecification(spec).map(({ label }) => label), ['Closeout', 'Integration']);
});

test('suppresses reference and definition continuations and labels actionable clauses briefly', () => {
  const pages = [
    page(1, 'SECTION 23 09 23\nDIRECT DIGITAL CONTROL\n1.4\nDEFINITIONS\nA BAS gateway must expose these objects.\nSECTION 23 09 23 Page 1'),
    page(2, '1.4.2 BACnet\nA BACnet device requires an identifier.\nSECTION 23 09 23 Page 2'),
    page(3, '3.9 TRAINING\nProvide 32 hours of operator training.\nSECTION 23 09 23 Page 3')
  ];
  identifySpecifications(pages, 0);
  assert.deepEqual(pages.map((p) => scanControlsSpecification(p).map((note) => note.bookmark)), [
    [], [], ['3.9 · operator training · 32 hours']
  ]);
});

test('bookmarks each estimate driver once per section and skips product, sequence and submittal text', () => {
  const spec = { specification: { number: '23 09 23', title: 'DIRECT DIGITAL CONTROL' }, text: [
    '1.4 ACTION SUBMITTALS', 'A. Software: Submit operator interface graphics and BACnet PICS for review.',
    '2.1 MANUFACTURERS', 'A. Acceptable manufacturers: Siemens, Distech.',
    '2.3 CONTROLLERS', 'A. Controllers shall be BACnet BTL listed.', 'B. Controllers shall communicate via BACnet.',
    'C. Temperature sensors shall be thermistor type.',
    '2.7 WIRING', 'A. Control wiring shall be in EMT conduit.', 'B. Network cable shall be in EMT conduit.',
    '3.2 PROGRAMMING', 'A. Provide alarms for all critical points.', 'B. The BAS shall modulate the valve to maintain setpoint.',
    'C. Existing pneumatic controls shall be removed and replaced.'
  ].join('\n') };
  assert.deepEqual(scanControlsSpecification(spec).map(({ label, bookmark }) => [label, bookmark]), [
    ['Manufacturers', '2.1 · Acceptable manufacturers: Siemens, Distech'],
    ['Integration', '2.3 · BACnet'],
    ['Wiring', '2.7 · EMT'],
    ['Responsibility', '3.2 · Existing pneumatic controls removed and replaced']
  ]);
});

test('recognizes UFGS controls requirements for UMCS, cybersecurity and performance verification', () => {
  const spec = { specification: { number: '23 09 23.13', title: 'BACNET DIRECT DIGITAL CONTROL FOR HVAC' }, text: [
    '1.2 SUMMARY',
    'a. The DDC system shall be integrated into the existing Base UMCS front end.',
    'b. Comply with Section 25 05 11 CYBERSECURITY FOR FACILITY-RELATED CONTROL SYSTEMS.',
    'c. Implement cybersecurity controls on all controllers.',
    '3.4 TESTING',
    'a. Perform the Performance Verification Test (PVT) for each system.'
  ].join('\n') };
  assert.deepEqual(scanControlsSpecification(spec).map(({ label, bookmark }) => [label, bookmark]), [
    ['Integration', '1.2 · integrated'],
    ['Integration', '1.2 · cybersecurity'],
    ['Closeout', '3.4 · Performance Verification Test']
  ]);
});

test('compares manufacturers, control power, warranty, and training between plans and specs', () => {
  const plan = {
    ...page(1, [
      'Acceptable BAS manufacturers are Johnson Controls and Siemens.',
      'Control power for all BAS panels shall be provided by Division 26.',
      'The BAS contractor shall warrant the controls system for one (1) year.',
      'Provide 16 hours of BAS operator training.'
    ].join('\n'), ['M-701']),
    inferredTitle: 'Mechanical Controls'
  };
  const spec = page(2, [
    'SECTION 23 09 23',
    'Acceptable manufacturers: Siemens, Honeywell, and Automated Logic.',
    'Control power shall be furnished by the controls contractor.',
    'The warranty period shall be two years from substantial completion.',
    'Provide forty (40) hours of training for owner personnel.'
  ].join('\n'));
  identifySpecifications([plan, spec]);
  const differences = compareRequirements([plan, spec]);
  assert.deepEqual(differences.map((diff) => diff.title), [
    'BAS manufacturers', 'Control power responsibility', 'Controls warranty period', 'Controls training hours'
  ]);
  const [makers, power, warranty, training] = differences;
  assert.equal(makers.plans.value, 'Johnson Controls, Siemens');
  assert.equal(makers.specifications.value, 'Automated Logic, Honeywell, Siemens');
  assert.equal(power.plans.value, 'By electrical');
  assert.equal(power.specifications.value, 'By mechanical / controls');
  assert.equal(power.specifications.phrase, 'by the controls contractor');
  assert.equal(warranty.plans.value, 12);
  assert.equal(warranty.specifications.value, 24);
  assert.equal(training.plans.phrase, '16 hours');
  assert.equal(training.specifications.value, 40);
});

test('skips open-ended, equivalent, or split manufacturer, power, warranty, and training statements', () => {
  const plan = {
    ...page(1, [
      'Acceptable BAS manufacturers are Johnson Controls and Siemens.',
      'Control power shall be provided by Division 26.',
      'The BAS shall be warranted for 12 months.',
      'Provide 16 hours of BAS training.'
    ].join('\n'), ['M-701']),
    inferredTitle: 'Mechanical Controls'
  };
  const spec = page(2, [
    'SECTION 23 09 23',
    'Acceptable manufacturers are Siemens, Johnson Controls, or approved equal.',
    'Control power shall be provided by Division 26 and extended by the controls contractor.',
    'The warranty period shall be one year.',
    'Provide a minimum of 24 hours of training.',
    'Provide two 8 hour training sessions.'
  ].join('\n'));
  identifySpecifications([plan, spec]);
  assert.deepEqual(compareRequirements([plan, spec]), []);
});

test('ignores manufacturer lists and warranties outside controls context', () => {
  const plan = page(1, 'Acceptable fan manufacturers are Greenheck and Trane.\nPump warranty shall be 5 years.', ['M-401']);
  const spec = page(2, 'SECTION 23 09 23\nAcceptable manufacturers are Siemens.\nThe warranty period shall be one year.');
  identifySpecifications([plan, spec]);
  assert.deepEqual(compareRequirements([plan, spec]), []);
});

test('reads numbered manufacturer lists and drops lists with unknown makers or approved equals', () => {
  const plan = { ...page(1, 'Acceptable BAS manufacturers are Johnson Controls and Siemens.', ['M-701']), inferredTitle: 'Mechanical Controls' };
  const listed = (items) => page(2, ['SECTION 23 09 23', 'A. Manufacturers: Subject to compliance with requirements, provide products by one of the following:', ...items,
    'B. Control panels shall be NEMA 1.'].join('\n'));
  const compare = (spec) => { identifySpecifications([plan, spec]); return compareRequirements([plan, spec]); };
  const [difference] = compare(listed(['1. Honeywell', '2. Automated Logic.']));
  assert.equal(difference.title, 'BAS manufacturers');
  assert.equal(difference.specifications.value, 'Automated Logic, Honeywell');
  assert.deepEqual(compare(listed(['1. Honeywell', '2. Acme Controls'])), []);
  assert.deepEqual(compare(listed(['1. Honeywell', '2. Approved equal'])), []);
  assert.deepEqual(compare(listed(['1. Siemens', '2. Johnson Controls'])), []);
});

test('rejects partial amounts, look-alike BAS words, and alternative or negated power assignments', () => {
  const run = (planText, specText) => {
    const plan = page(1, planText, ['M-401']);
    const spec = page(2, 'SECTION 23 09 23\n' + specText);
    identifySpecifications([plan, spec]);
    return compareRequirements([plan, spec]);
  };
  assert.deepEqual(run('The base warranty for the pump shall be five years.', 'The BAS warranty shall be one year.'), []);
  assert.deepEqual(run('The BAS warranty shall be 1.5 years.', 'The BAS warranty shall be 18 months.'), []);
  assert.deepEqual(run('Provide forty-eight hours of BAS training.', 'Provide 8 hours of training.'), []);
  assert.deepEqual(run('Control power shall be provided by Division 26 or the controls contractor.',
    'Control power shall be provided by the controls contractor.'), []);
  assert.deepEqual(run('Control power shall not be provided by Division 26.',
    'Control power shall be provided by the controls contractor.'), []);
});
