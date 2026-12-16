const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../site/bid-review.js');
require('../site/spec-review.js');
require('../site/controls-takeoff.js');
const { analyzeSet, compareSets } = require('../site/set-compare.js');
const { identifySpecifications } = globalThis.HvacSpecReview;

const set = (drawings, spec) => {
  const specPages = [{ pageNumber: 0, text: spec }];
  identifySpecifications(specPages, 0);
  return [...drawings.map((text, i) => ({ pageNumber: i + 1, text })),
    ...specPages.map((page, i) => ({ ...page, pageNumber: drawings.length + i + 1 }))];
};

test('lists controls findings added and removed between two issues', () => {
  const before = set(
    ['M-601 SCHEDULE\nAHU-1 4500 CFM\nVAV-1-01 300 CFM\nVAV-1-02 300 CFM', 'M-701 DDC CONTROL DIAGRAM\nSMOKE DETECTORS FURNISHED BY OTHERS.'],
    'SECTION 23 09 23\nDIRECT DIGITAL CONTROL SYSTEM FOR HVAC\nPART 1 GENERAL\n1.1 WARRANTY\nA. The BAS warranty shall be 1 year.\n');
  const after = set(
    ['M-601 SCHEDULE\nAHU-1 4500 CFM\nVAV-1-01 300 CFM\nVAV-1-03 300 CFM', 'M-701 DDC CONTROL DIAGRAM\nSMOKE DETECTORS FURNISHED BY OTHERS.\nALL BAS WIRING SHALL BE IN EMT CONDUIT.'],
    'SECTION 23 09 23\nDIRECT DIGITAL CONTROL SYSTEM FOR HVAC\nPART 1 GENERAL\n1.1 WARRANTY\nA. The BAS warranty shall be 2 years.\n');
  const { added, removed } = compareSets(analyzeSet(before), analyzeSet(after));
  assert.deepEqual(added.map((item) => [item.kind, item.label.replace(/ · .*· /, ' … ')]), [
    ['Equipment tag', 'VAV-1-03'],
    ['Plan note', 'Conduit & wiring · EMT CONDUIT'],
    ['Spec requirement', '23 09 23 … 2 years']
  ]);
  assert.deepEqual(removed.map((item) => [item.kind, item.label.replace(/ · .*· /, ' … ')]), [
    ['Equipment tag', 'VAV-1-02'],
    ['Spec requirement', '23 09 23 … 1 year']
  ]);
  assert.equal(added[0].pageNumber, 1);
});

test('reports no changes for the same documents', () => {
  const pages = set(['M-701 DDC CONTROL DIAGRAM\nVAV-101 BACNET MS/TP'], 'SECTION 25 50 00\nINTEGRATED AUTOMATION\n1.1 SUMMARY\nA. BAS wiring shall be in conduit.\n');
  assert.deepEqual(compareSets(analyzeSet(pages), analyzeSet(pages)), { added: [], removed: [] });
});
