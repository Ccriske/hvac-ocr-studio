const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hasUsableText, hasDrawingContent } = require('../site/ocr-preflight.js');

const ops = {
  save: 10, restore: 11, transform: 12, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75,
  paintImageXObject: 85, paintInlineImageXObject: 86, paintInlineImageXObjectGroup: 87,
  paintImageXObjectRepeat: 88, constructPath: 91
};
const pageHasDrawing = (operators) => hasDrawingContent({
  fnArray: operators.map(([name]) => ops[name]),
  argsArray: operators.map(([, ...args]) => args)
}, ops, 100 * 100);

test('recognizes selectable text but discounts clipped fragments and short watermarks', () => {
  assert.equal(hasUsableText('Mechanical equipment schedule showing airflow, capacity, voltage, and controls for the supply and exhaust fans.'), true);
  assert.equal(hasUsableText('SHEET M-601 — BID SET'), false);
  assert.equal(hasUsableText('• .  |  _     --'.repeat(20)), false);
});

test('detects scanned pages in rotated forms and tiled scans', () => {
  assert.equal(pageHasDrawing([
    ['paintFormXObjectBegin', [0, 100, -100, 0, 100, 0]], ['paintImageXObject'], ['paintFormXObjectEnd']
  ]), true);
  assert.equal(pageHasDrawing([
    ['paintImageXObjectRepeat', 'tile', 50, 50, [0, 0, 50, 0, 0, 50, 50, 50]]
  ]), true);
});

test('detects outlined drawings and ignores blank pages, small logos, and simple borders', () => {
  assert.equal(pageHasDrawing([['constructPath', Array(400).fill(1)]]), true);
  assert.equal(pageHasDrawing([]), false);
  assert.equal(pageHasDrawing([
    ['save'], ['transform', 500, 0, 0, 500, 0, 0], ['restore'],
    ['transform', 10, 0, 0, 10, 0, 0], ['paintImageXObject'], ['constructPath', [1, 2, 3, 4]]
  ]), false);
});
