const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../site/bid-review.js');
require('../site/controls-takeoff.js');
require('../site/bom.js');
const { buildBom, lineDevices } = globalThis.HvacBom;

const unit = (tag, family, pages = [4]) => ({
  tag, family, anchor: { pageNumber: 3, page: 'M-601 (PDF p. 3)' },
  sources: [{ kind: 'schedule', pageNumber: 3 }, ...pages.map((pageNumber) => ({ kind: 'schematic', pageNumber }))]
});
const pages = new Map([
  [3, { label: 'M-601', text: 'AHU-1 AIR HANDLER 4500 CFM VALVE SCHEDULE' }],
  [4, { label: 'M-701', text: [
    'AHU-1 SUPPLY FAN VFD-1 -> DUCT STATIC PRESSURE (1.5 IN.WG)',
    'AHU-1 CHW VALVE -> 45 GPM MODULATING CONTROL',
    'VAV-101 & VAV-102 -> BACNET MS/TP CONTROLLERS',
    'RTU-1 ECONOMIZER DAMPER & CO2 VENTILATION',
    'ZONE SENSOR TYPICAL'
  ].join('\n') }]
]);
const row = (bom, family, item) => bom.rows.find((r) => r[0] === family && r[1] === item);

test('marks typical devices shown on a line naming the unit', () => {
  const bom = buildBom([unit('AHU-1', 'AHU')], pages);
  assert.deepEqual(row(bom, 'AHU', 'Equipment').slice(2, 7), [1, 1, 1, 'Drawings', 'M-601']);
  assert.deepEqual(row(bom, 'AHU', 'Duct static pressure sensor').slice(5, 7), ['Drawings', 'M-701']);
  assert.deepEqual(row(bom, 'AHU', 'Control valve and actuator').slice(5, 7), ['Drawings', 'M-701']);
  assert.deepEqual(row(bom, 'AHU', 'Damper actuator').slice(2, 7), [1, 2, 2, 'Typical, verify', '']);
});

test('counts units per type and splits drawing and typical basis', () => {
  const bom = buildBom([unit('VAV-101', 'VAV'), unit('VAV-102', 'VAV'), unit('VAV-103', 'VAV', [])], pages);
  assert.deepEqual(row(bom, 'VAV', 'DDC controller').slice(2, 8),
    [3, 1, 3, 'Drawings for 2 of 3, rest typical, verify', 'M-701', 'VAV-101, VAV-102, VAV-103']);
  assert.equal(row(bom, 'VAV', 'Network integration'), undefined);
  // A sensor on the sheet that names no unit stays typical.
  assert.equal(row(bom, 'VAV', 'Space temperature sensor')[5], 'Typical, verify');
});

test('adds devices the drawings show beyond the typical list', () => {
  const bom = buildBom([unit('RTU-1', 'RTU')], pages);
  assert.deepEqual(row(bom, 'RTU', 'CO2 sensor').slice(2, 7), [1, 1, 1, 'Drawings', 'M-701']);
  assert.deepEqual(row(bom, 'RTU', 'Damper actuator').slice(2, 7), [1, 1, 1, 'Drawings', 'M-701']);
});

test('ignores schedule pages and reads device wording', () => {
  assert.deepEqual(lineDevices('EF-2 INTERLOCKED WITH AHU-1 FAN STATUS'), ['startStop', 'status']);
  const bom = buildBom([{ ...unit('AHU-1', 'AHU', []) }], pages);
  assert.equal(row(bom, 'AHU', 'Control valve and actuator')[5], 'Typical, verify');
});

test('credits devices to the equipment type that leads the line', () => {
  const sheet = new Map([[4, { label: 'M-701', text: 'EF-2 INTERLOCKED WITH AHU-1 OCCUPIED STATUS\nAHU-1 SUPPLY FAN VFD-1 -> DUCT STATIC PRESSURE' }]]);
  const bom = buildBom([unit('AHU-1', 'AHU'), unit('EF-2', 'EF'), { ...unit('VFD-1', 'VFD'), family: 'VFD' }], sheet);
  assert.equal(row(bom, 'AHU', 'Start/stop relay'), undefined);
  assert.equal(row(bom, 'EF', 'Start/stop relay')[5], 'Drawings');
  assert.equal(row(bom, 'AHU', 'Duct static pressure sensor')[5], 'Drawings');
  assert.equal(row(bom, 'VFD', 'Duct static pressure sensor'), undefined);
});

test('does not count a unit valve twice when a control valve schedule serves it', () => {
  const sheets = new Map([[3, { label: 'M-601', text: 'CV-01 HOT WATER VVRH-01 CCV, 2-WAY\nCV-02 HOT WATER VVRH-02\nCD-01 OUTSIDE AIR DOAS-01' }]]);
  const vvrh = (tag) => ({ ...unit(tag, 'VVRH', []), family: 'VVRH' });
  const bom = buildBom([vvrh('VVRH-01'), vvrh('VVRH-02'), vvrh('VVRH-03'), { ...unit('CV-01', 'CV', []), family: 'CV' }], sheets);
  assert.deepEqual(row(bom, 'VVRH', 'Control valve and actuator').slice(2, 6),
    [1, 1, 1, 'Typical, verify. 2 more counted under CV tags']);
  assert.deepEqual(row(bom, 'CV', 'Control valve and actuator').slice(4, 6), [1, 'Drawings']);
  assert.equal(row(bom, 'CV', 'Equipment'), undefined);
  const doas = buildBom([{ ...unit('DOAS-01', 'DOAS', []), family: 'DOAS' }], sheets);
  assert.equal(row(doas, 'DOAS', 'Damper actuator'), undefined);
});
