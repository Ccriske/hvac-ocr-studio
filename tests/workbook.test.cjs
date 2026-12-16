const { test } = require('node:test');
const assert = require('node:assert/strict');
const { crc32, xlsx, bidReviewSheets } = require('../site/workbook.js');
const { draftExclusions, exclusionsText } = require('../site/exclusions.js');

const specifications = {
  sections: [{ title: '23 09 23 DDC', number: '23 09 23', notes: new Map([
    ['a', { title: 'Scope & responsibility', label: 'Responsibility', bookmark: '1.3 · Control valves furnished by BAS contractor and installed by Division 23',
      excerpt: 'Control valves shall be furnished by the BAS contractor and installed by Division 23.', pageNumber: 12 }],
    ['b', { title: 'Testing, training & warranty', label: 'Closeout', key: 'Closeout|WARRANTY|2YEARS', phrase: 'Warranty shall be 2 years.',
      bookmark: '1.8 · WARRANTY · 2 years', excerpt: 'Warranty shall be 2 years.', pageNumber: 13 }],
    ['c', { title: 'Manufacturers', label: 'Manufacturers', bookmark: '2.1 · Acceptable manufacturers', excerpt: 'Acceptable manufacturers: Johnson Controls, Siemens.', pageNumber: 14 }]
  ]) }],
  differences: [{ title: 'BAS trend interval',
    plans: { value: 900, reference: 'M-701', pageNumber: 4, excerpt: 'BAS trend every 15 minutes' },
    specifications: { value: 300, reference: '23 09 23', pageNumber: 12, excerpt: 'BAS trend every 5 minutes' } }]
};
const results = [
  { pageNumber: 4, sheets: ['M-701'], bidNotes: [
    { title: 'Scope & trade responsibilities', label: 'Responsibility', phrase: 'BY OTHERS', bookmark: 'SMOKE DETECTORS BY OTHERS', excerpt: 'SMOKE DETECTORS BY OTHERS.' },
    { title: 'Integration & interfaces', label: 'Integration', phrase: 'BACNET', bookmark: 'BACNET', excerpt: 'BACNET MS/TP' }] },
  { pageNumber: 12, sheets: [], specification: { number: '23 09 23' }, bidNotes: [] }
];

test('computes the standard CRC-32 and writes a valid zip directory', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
  const bytes = xlsx([{ name: 'Takeoff', headers: ['Tag', 'Qty'], rows: [['=cmd', 2], ['A & <B>', '']] }]);
  const view = new DataView(bytes.buffer);
  const end = bytes.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50);
  assert.equal(view.getUint16(end + 10, true), 6);
  const text = new TextDecoder().decode(bytes);
  assert.match(text, /<t xml:space="preserve">=cmd<\/t>/);
  assert.match(text, /A &amp; &lt;B&gt;/);
  assert.match(text, /<c r="B2" s="2"><v>2<\/v><\/c>/);
});

test('builds summary, counts, notes, discrepancy and term sheets', () => {
  const takeoff = { headers: ['Equipment tag', 'Type'], rows: [['AHU-1', 'AHU'], ['VAV-1-01', 'VAV'], ['VAV-1-02', 'VAV']] };
  const termHits = [
    { label: 'warranty', pages: [{ pageNumber: 13, reference: '23 09 23', count: 2, context: { before: 'The ', match: 'warranty', after: ' shall' } }] },
    { label: 'LEED', pages: [] }
  ];
  const sheets = bidReviewSheets({ sources: [{ name: 'set.pdf', role: 'combined' }], results, takeoff, specifications, termHits });
  assert.deepEqual(sheets.map((sheet) => sheet.name),
    ['Summary', 'Takeoff', 'Equipment counts', 'Plan notes', 'Spec requirements', 'Discrepancies', 'Find terms']);
  assert.deepEqual(sheets[2].rows, [['AHU', 1, 'AHU-1'], ['VAV', 2, 'VAV-1-01, VAV-1-02']]);
  assert.deepEqual(sheets[3].rows[0], ['Scope & trade responsibilities', 'M-701', 'SMOKE DETECTORS BY OTHERS', 'SMOKE DETECTORS BY OTHERS.', 4]);
  assert.deepEqual(sheets[5].rows[0].slice(0, 2), ['BAS trend interval', '15 minutes']);
  assert.deepEqual(sheets[6].rows, [['warranty', '23 09 23', 13, 2, 'The warranty shall'], ['LEED', 'Not found', '', 0, '']]);
});

test('drafts cited exclusions, clarifications and inclusions', () => {
  const items = draftExclusions({ results, specifications });
  assert.deepEqual(items.map((item) => [item.kind, item.source]), [
    ['Exclusion', 'M-701'],
    ['Clarification', 'Section 23 09 23'],
    ['Clarification', 'Section 23 09 23'],
    ['Clarification', 'M-701 / 23 09 23'],
    ['Inclusion', 'Section 23 09 23']
  ]);
  assert.match(items[0].text, /^Excludes work noted as by others.*"SMOKE DETECTORS BY OTHERS"\.$/);
  assert.match(items[1].text, /^Furnish, install, and wiring responsibilities are per Section 23 09 23/);
  assert.equal(items[4].text, 'Includes 2 years of warranty per Section 23 09 23.');
  assert.match(items[3].text, /show 15 minutes and specifications \(23 09 23\) show 5 minutes/);
  const text = exclusionsText(items);
  assert.match(text, /^Exclusions\n1\. Excludes/);
  assert.match(text, /\n\nInclusions\n1\. Includes 2 years/);
});
