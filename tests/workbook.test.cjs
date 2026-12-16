const { test } = require('node:test');
const assert = require('node:assert/strict');
const { crc32, xlsx, bidReviewSheets } = require('../site/workbook.js');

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
  assert.match(text, /<c r="B2" s="3"><v>2<\/v><\/c>/);
  assert.match(text, /<c r="B3" s="2"\/>/);
  assert.match(text, /_xlnm.Print_Titles/);
});

test('builds summary, counts, notes and discrepancy sheets', () => {
  const takeoff = { headers: ['Equipment tag', 'Type'], rows: [['AHU-1', 'AHU'], ['VAV-1-01', 'VAV'], ['VAV-1-02', 'VAV']] };
  const sheets = bidReviewSheets({ sources: [{ name: 'set.pdf', role: 'combined' }], results, takeoff, specifications });
  assert.deepEqual(sheets.map((sheet) => sheet.name),
    ['Summary', 'Equipment counts', 'Takeoff', 'Plan notes', 'Spec requirements', 'Discrepancies']);
  assert.deepEqual(sheets[1].rows, [['AHU', 1, 'AHU-1'], ['VAV', 2, 'VAV-1-01, VAV-1-02']]);
  assert.deepEqual(sheets[3].rows[0], ['Scope & trade responsibilities', 'M-701', 'SMOKE DETECTORS BY OTHERS.', '', 4]);
  assert.deepEqual(sheets[5].rows[0].slice(0, 2), ['BAS trend interval', '15 minutes']);
  assert.deepEqual(sheets[4].rows[0], ['23 09 23 DDC', '1.3', 'Scope & responsibility',
    'Control valves shall be furnished by the BAS contractor and installed by Division 23.', '', 12]);
});

test('uses the BOM in place of equipment counts when there is one', () => {
  const bom = { headers: ['Type', 'Item'], rows: [['AHU', 'Equipment']] };
  const takeoff = { headers: ['Equipment tag', 'Type'], rows: [['AHU-1', 'AHU']], bom };
  const sheets = bidReviewSheets({ results, takeoff, specifications });
  assert.deepEqual(sheets.slice(1, 3).map((sheet) => sheet.name), ['BOM', 'Takeoff']);
  assert.deepEqual(sheets[1].rows, bom.rows);
});

test('shades bands, bolds group rows and marks input columns', () => {
  const sheet = { name: 'BOM', headers: ['Type', 'Item', 'Qty', 'Verified'], inputs: [3], band: 0,
    group: (row) => row[1] === 'Equipment',
    rows: [['AHU', 'Equipment', 1, ''], ['AHU', 'Controller', 1, ''], ['VAV', 'Controller', 2, '']] };
  const text = new TextDecoder().decode(xlsx([sheet]));
  assert.match(text, /<c r="B2" t="inlineStr" s="6">/);
  assert.match(text, /<c r="C2" s="7"><v>1<\/v>/);
  assert.match(text, /<c r="B3" t="inlineStr" s="2">/);
  assert.match(text, /<c r="B4" t="inlineStr" s="4">/);
  assert.match(text, /<c r="D3" s="12"\/>/);
  const summary = new TextDecoder().decode(xlsx([{ name: 'Summary', summary: true, title: 'BAS takeoff', rows: [['Pages', 5]] }]));
  assert.match(summary, /<c r="A1" t="inlineStr" s="8">/);
  assert.doesNotMatch(summary, /autoFilter|Print_Titles/);
});

test('lists search term lines in the list order', () => {
  require('../site/search-terms.js');
  const pages = [
    { pageNumber: 2, sheets: ['M-601'], bidNotes: [], searchHits: [{ term: 'Training', excerpt: 'PROVIDE 8 HOURS OF TRAINING' }] },
    { pageNumber: 3, sheets: [], specification: { number: '00 21 13' }, bidNotes: [], searchHits: [{ term: 'Bid bond', excerpt: 'Bid bond of 5 percent.' }] },
    { pageNumber: 1, sheets: ['M-001'], bidNotes: [], searchHits: [{ term: 'UPS', excerpt: 'UPS FOR BAS PANEL' }] }
  ];
  const sheet = bidReviewSheets({ results: pages, takeoff: { rows: [] }, specifications: { sections: [], differences: [] } })
    .find((item) => item.name === 'Search terms');
  assert.deepEqual(sheet.rows, [['UPS', 'M-001', 'UPS FOR BAS PANEL', '', 1], ['Bid bond', '00 21 13', 'Bid bond of 5 percent.', '', 3],
    ['Training', 'M-601', 'PROVIDE 8 HOURS OF TRAINING', '', 2]]);
});
