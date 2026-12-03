const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../site/controls-takeoff.js');
require('../site/quantity-takeoff.js');
const { calloutTags, schematicColumn, groupTags, quantityRows } = globalThis.HvacQuantityTakeoff;

test('recognizes complete equipment and device callouts and ignores reference text', () => {
  assert.deepEqual(calloutTags('AHU-01 and TS – 2').map(({ tag, family }) => [tag, family]),
    [['AHU-01', 'AHU'], ['TS-2', 'TS']]);
  for (const text of ['SEE AHU-01', 'AHU-01 STATUS', 'FROM AHU-01', 'AHU-01-RH', '(E) AHU-01',
    'TS-01 FURNISHED BY VENDOR', 'P-4', 'TS-06 POINTS LIST', 'TYPICAL FOR VAV-01', 'TT-01 FUTURE']) {
    assert.deepEqual(calloutTags(text), [], text);
  }
  assert.equal(calloutTags('P-4 PUMP')[0].tag, 'P-4');
});

test('prefers an actual callout over a repeated tag in the diagram heading', () => {
  const heading = calloutTags('AHU-01 CONTROL SCHEMATIC')[0];
  const callout = calloutTags('AHU-01')[0];
  const result = groupTags([heading, callout, callout, ...calloutTags('AHU-02 / TS-1')]);
  assert.deepEqual(result.map(({ family, marks }) => [family, marks.map(({ tag }) => tag)]),
    [['AHU', ['AHU-01', 'AHU-02']], ['TS', ['TS-1']]]);
  assert.equal(result[0].marks[0], callout);
});

test('counts explicitly listed suffixes and locates the printed characters for each highlight', () => {
  const text = 'VAV AHU-01 &-02, -03 CONTROL SCHEMATIC';
  const tags = calloutTags(text);
  assert.deepEqual(tags.map(({ tag, index, length }) => [tag, text.slice(index, index + length)]),
    [['AHU-01', 'AHU-01'], ['AHU-02', '-02'], ['AHU-03', '-03']]);
  assert.deepEqual(calloutTags('AHU-01 THROUGH AHU-08'), []);
});

test('requires separable heading columns for mixed schematic sheets', () => {
  assert.deepEqual(schematicColumn(100, [700], 1000), { left: 0, right: 380 });
  assert.deepEqual(schematicColumn(700, [100], 1000), { left: 420, right: 1000 });
  assert.equal(schematicColumn(100, [150], 1000), null);
  assert.equal(schematicColumn(100, [undefined], 1000), null);
});

test('keeps per-sheet counts, flags repeats and variants, and leaves verified quantity blank', () => {
  const result = quantityRows([
    { sheet: 'M-701', pageNumber: 2, groups: [{ family: 'AHU', tags: ['AHU-01', 'AHU-02'] }] },
    { sheet: 'M-702', pageNumber: 3, typical: true, groups: [{ family: 'AHU', tags: ['AHU-01', 'AHU-2'] }] },
    { sheet: 'M-703', pageNumber: 4, limited: true, groups: [] }
  ]);
  assert.deepEqual(result.rows.map((row) => row[3]), [2, 2, '']);
  assert.match(result.rows[0][5], /Also on other.*AHU-01/);
  assert.match(result.rows[0][5], /possible tag variants/);
  assert.match(result.rows[1][5], /Typical detail/);
  assert.match(result.rows[2][5], /Verify manually/);
  assert.ok(result.rows.every((row) => row.at(-1) === ''));
});
