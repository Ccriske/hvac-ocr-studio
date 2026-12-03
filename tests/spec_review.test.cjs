const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../site/spec-review.js');
const { identifySpecifications, compareRequirements } = globalThis.HvacSpecReview;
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
