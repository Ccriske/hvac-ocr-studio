const { test } = require('node:test');
const assert = require('node:assert/strict');
const { scan, terms } = require('../site/search-terms.js');

const found = (text, options) => scan(text, options).map((hit) => `${hit.term}: ${hit.phrase}`);

test('finds each estimator search term on a controls page', () => {
  const text = [
    'PROVIDE UPS FOR ALL BAS PANELS.',
    'PANELS SHALL HAVE LOCKING HINGED DOORS IN NEMA 1 ENCLOSURE.',
    'ALL BAS WIRING IN EMT CONDUIT. RIGID GALVANIZED STEEL CONDUIT OUTDOORS.',
    'DUCT MOUNTED CO2 SENSOR.',
    'PRESSURE INDEPENDENT CONTROL VALVE (PICV).',
    'EXPLOSION-PROOF ACTUATOR IN CLASS I, DIV 2 AREA.',
    'PROVIDE ONE OPERATOR WORKSTATION AND ONE LAPTOP.',
    'POE SWITCH BY DIVISION 27.',
    'OUTDOOR RATED SENSOR ENCLOSURE.',
    'VALVE SHALL FAIL OPEN ON POWER FAILURE.',
    'BID BOND REQUIRED.',
    'OCCUPANCY SENSOR SHALL INDEX UNIT TO UNOCCUPIED MODE.',
    'PROVIDE 16 HOURS OF TRAINING.'
  ].join('\n');
  const hits = scan(text, { controlsPage: true });
  assert.deepEqual([...new Set(hits.map((hit) => hit.term))].sort(), [...terms].sort());
  assert.ok(hits.every((hit) => text.includes(hit.excerpt) && hit.excerpt.includes(hit.phrase)));
});

test('ignores look-alike words', () => {
  const text = [
    'BLOCK WALL, CLOCK, INTERLOCK WITH AHU-1.',
    'LOCKED ROTOR AMPS 42. PITTSBURGH LOCK SEAM. LOCKING QUADRANT ON BALANCING DAMPER.',
    'PIPING HOOK-UPS PER DETAIL. Back ups and set ups.',
    'NEMA 5-20R RECEPTACLE. NEMA PREMIUM EFFICIENCY MOTOR.',
    'RIGID INSULATION BOARD. RIGID DUCT.',
    'FAILURE TO COMPLY WILL VOID THE WARRANTY.',
    'OCCUPANCY TYPE B. OCCUPANT LOAD 49.',
    'SCOPE LETTER C02 ON SHEET A-201.'
  ].join('\n');
  assert.deepEqual(found(text, { controlsPage: true }), []);
});

test('reports trade-wide words only where controls work is in play', () => {
  const text = 'ALL CONDUIT EMT.\nOCCUPANCY SENSORS BY LIGHTING CONTRACTOR.\nPROVIDE UPS FOR SERVER RACK.\nBID BOND OF 5%.';
  assert.deepEqual(found(text), ['UPS: UPS', 'Bid bond: BID BOND']);
  const bas = 'CONDUIT FOR BAS WIRING BY DIVISION 26.';
  assert.deepEqual(found(bas, { controlsLine: (line) => /\bBAS\b/.test(line) }), ['Conduit: CONDUIT']);
});

test('matches the subscript CO₂ spelling and numbers repeated callouts', () => {
  assert.deepEqual(found('DUCT MOUNTED CO₂ SENSOR.'), ['CO2: CO₂']);
  assert.deepEqual(found('CO₂, RH AND TEMP'), ['CO2: CO₂']);
  const hits = scan('CO2 SENSOR\nAHU-1\nCO2 SENSOR');
  assert.deepEqual(hits.map((hit) => hit.occurrence), [0, 1]);
});

test('finds terms that wrap onto the next line', () => {
  assert.deepEqual(found('A BID\nBOND IS REQUIRED.'), ['Bid bond: BID BOND']);
  assert.deepEqual(found('PRESSURE\nINDEPENDENT VALVES'), ['Pressure independent valve: PRESSURE INDEPENDENT']);
  assert.deepEqual(found('EXPLOSION-\nPROOF ACTUATOR'), ['Explosion-proof: EXPLOSION- PROOF']);
  assert.equal(scan('A BID\nBOND IS REQUIRED.')[0].excerpt, 'A BID BOND IS REQUIRED.');
  assert.deepEqual(found('CO2\nSENSOR'), ['CO2: CO2']);
});

test('caps repeated hits for one term on a page', () => {
  const text = Array.from({ length: 12 }, (_, i) => `${i + 1}. CONTROLLER FAILURE ALARM ${i}.`).join('\n');
  assert.equal(scan(text, { controlsPage: true }).length, 6);
});
