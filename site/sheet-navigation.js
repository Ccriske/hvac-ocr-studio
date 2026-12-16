/* Display-space sheet identification shared by the browser and desktop export. */
(function (root) {
  'use strict';

  // "M-101", "M601", "MP2.03", "M0.01": one digit before the point is common, but needs the point.
  const sheetNumber = /^[A-Z]{1,3}(?:\s*[-–—]\s*|\s*)(?:\d{2,4}(?:\s*\.\s*\d{1,3})?|\d\s*\.\s*\d{1,3})[A-Z]?$/i;
  const sheetField = /^(?:SHEET|DRAWING)\s+(?:ID|NO\.?|NUMBER|#)\s*:?$/i;
  const indexHeading = /^(?:(?:PROJECT|MECHANICAL|HVAC|CONTRACT)\s+)?(?:SHEET\s+(?:LIST|INDEX)|DRAWING\s+(?:LIST|INDEX)|(?:LIST|INDEX)\s+OF\s+(?:SHEETS|DRAWINGS))(?:\s*\(?(?:CONT\.?|CONTINUED)\)?)?$/i;
  const nameColumn = /^(?:(?:SHEET|DRAWING)\s+)?(?:NAME|TITLE|DESCRIPTION)$/i;
  const centerX = (box) => (box.x0 + box.x1) / 2;
  const centerY = (box) => (box.y0 + box.y1) / 2;
  const height = (box) => box.y1 - box.y0;
  const clean = (text) => text.trim().replace(/\s+/g, ' ');
  // Printed table rules can arrive as underscore runs, e.g. "M-301_______".
  const cellText = (text) => clean(text.replace(/_{2,}/g, ' ')).replace(/^[|\[\]]+\s*|\s*[|\[\]]+$/g, '');
  // Match keys ignore separators and the decimal point, and read an O after the letters as a
  // zero, because OCR often drops the point or misreads the digit ("MP201", "MPO.00").
  const key = (text) => text.toUpperCase().replace(/[-–—\s.]/g, '').replace(/^([A-Z]+?)O(?=\d)/, '$10');
  const normalize = (text) => clean(text).toUpperCase().replace(/\s*([-–—.])\s*/g, '$1');

  function headingRuns(fragments) {
    const ordered = fragments.filter((part) => part.horizontal).sort((a, b) => a.x0 - b.x0);
    const runs = [...ordered];
    for (const first of ordered) {
      if (!/^(?:SHEET|DRAWING|INDEX|LIST|MECHANICAL|HVAC|PROJECT|CONTRACT)$/i.test(first.text)) continue;
      let run = first;
      for (let word = 0; word < 3; word++) {
        const next = ordered.find((part) => part.x0 >= run.x1 - 1 && part.x0 <= run.x1 + Math.max(4, height(run) * 0.65) &&
          Math.abs(part.baseline - first.baseline) <= Math.max(3, height(first) * 0.27) && part !== run && part !== first);
        if (!next) break;
        run = { ...run, text: run.text + ' ' + next.text, x1: next.x1,
          y0: Math.min(run.y0, next.y0), y1: Math.max(run.y1, next.y1) };
        runs.push(run);
      }
    }
    return runs;
  }

  function readTable(fragments, width, heightPt) {
    const text = fragments.filter((part) => part.horizontal);
    const runs = headingRuns(text);
    const headings = runs.filter((part) => indexHeading.test(part.text));
    const headers = runs.filter((part) => sheetField.test(part.text));
    const names = runs.filter((part) => nameColumn.test(part.text));
    const tables = [];
    for (const number of headers) {
      const title = names.find((part) => part.x0 >= number.x1 - 2 &&
        part.x0 - number.x1 < width * 0.35 && Math.abs(centerY(part) - centerY(number)) <= Math.max(5, height(number) * 0.65));
      if (!title) continue;
      const heading = headings.some((part) => part.y1 <= number.y1 + 5 && number.y0 - part.y0 < heightPt * 0.14 &&
        part.x1 >= number.x0 - width * 0.12 && part.x0 <= title.x1 + width * 0.12);
      tables.push({ number, title, heading });
    }

    const rows = new Map();
    for (const { number, title, heading } of tables) {
      const left = number.x0 - Math.max(height(number), width * 0.025);
      const right = Math.min(width, title.x1 + width * 0.17,
        ...tables.filter((table) => table.number.x0 > title.x1 && Math.abs(centerY(table.number) - centerY(number)) < height(number) * 2)
          .map((table) => table.number.x0 - height(number)));
      const ids = text.filter((part) => sheetNumber.test(cellText(part.text)) && part.y0 >= number.y1 - 2 &&
        part.x0 >= left && part.x0 <= number.x1 && part.x1 < title.x1);
      const tableRows = [];
      for (const id of ids) {
        const parts = text.filter((part) => part.x0 >= id.x1 - 1 && part.x0 <= right && part !== id &&
          Math.abs(part.baseline - id.baseline) <= Math.max(3, height(id) * 0.34))
          .sort((a, b) => a.x0 - b.x0);
        const description = clean(parts.map((part) => cellText(part.text)).join(' '));
        if (!/[A-Z]{2}/i.test(description) || description.length > 170) continue;
        tableRows.push({ number: normalize(cellText(id.text)), title: description, rect: id.rect });
      }
      if (tableRows.length < (heading ? 2 : 4)) continue;
      for (const row of tableRows) {
        const id = key(row.number);
        if (!rows.has(id)) rows.set(id, row);
      }
    }
    return rows;
  }

  function fieldCandidates(fragments, width, heightPt) {
    const labels = headingRuns(fragments).filter((part) => sheetField.test(part.text));
    const values = fragments.filter((part) => part.horizontal && sheetNumber.test(part.text));
    const candidates = [];
    for (const label of labels) {
      for (const value of values) {
        const gap = value.y0 - label.y1;
        const below = gap >= -height(label) * 0.22 &&
          gap <= Math.min(heightPt * 0.085, height(label) * 6) &&
          Math.abs(centerX(value) - centerX(label)) <= Math.max(label.x1 - label.x0, height(label) * 2);
        const nextTo = value.x0 >= label.x1 - 2 && value.x0 - label.x1 < Math.min(width * 0.1, height(label) * 8) &&
          Math.abs(centerY(value) - centerY(label)) < Math.max(height(label), height(value)) * 0.6;
        if (!below && !nextTo) continue;
        const distance = below ? Math.max(0, gap) : value.x0 - label.x1;
        candidates.push({
          ...value,
          number: normalize(value.text),
          fontRatio: height(value) / Math.max(1, height(label)),
          distanceRatio: distance / Math.max(1, height(label)),
          label
        });
      }
    }
    return candidates;
  }

  function resolveFields(layouts, indexed) {
    const frequency = new Map();
    for (const { candidates } of layouts) {
      for (const id of new Set(candidates.map((candidate) => key(candidate.number)))) {
        frequency.set(id, (frequency.get(id) || 0) + 1);
      }
    }
    return layouts.map(({ candidates }) => {
      const ranked = new Map();
      for (const candidate of candidates) {
        const id = key(candidate.number);
        // A value repeated in most title blocks is usually a project or building number.
        const repeated = (frequency.get(id) || 0) >= Math.max(4, layouts.length * 0.22);
        if (repeated && !indexed.has(id)) continue;
        const score = (indexed.has(id) ? 7 : 0) + Math.min(5, candidate.fontRatio) * 2 - candidate.distanceRatio * 0.25;
        if (!ranked.has(id) || score > ranked.get(id).score) ranked.set(id, { ...candidate, score });
      }
      const [best, second] = [...ranked.values()].sort((a, b) => b.score - a.score);
      return best && (!second || best.score - second.score >= 0.85) ? best : null;
    });
  }

  function equipmentAliases(results, lookalikes = []) {
    const frequency = new Map();
    for (let i = 0; i < results.length; i++) {
      for (const tag of new Set([...results[i].tags, ...(lookalikes[i] || [])])) {
        frequency.set(tag, (frequency.get(tag) || 0) + 1);
      }
    }
    const aliases = new Map();
    const scheduleTags = new Set(results.filter((result) => result.categories.includes('schedule')).flatMap((result) => result.tags));
    for (const [tag, count] of frequency) {
      if (count !== 1) continue;
      const match = tag.match(/^([A-Z]+-)(\d+)([TILO])$/);
      const corrected = match
        ? match[1] + match[2] + { T: '1', I: '1', L: '1', O: '0' }[match[3]]
        : tag.replace(/^([A-Z]+-)O(?=\d)/, (_, prefix) => prefix + '0');
      if (corrected !== tag && (frequency.get(corrected) || 0) >= 2 && scheduleTags.has(corrected) && !scheduleTags.has(tag)) aliases.set(tag, corrected);
    }
    return aliases;
  }

  // Bluebeam shows page labels in thumbnails, page navigation and the Markups list, so a sheet
  // reads "M-701" there instead of "4". Spec pages count within their section: "23 09 93-2".
  function pageLabels(results) {
    const seen = new Map();
    const specPages = new Map();
    return results.map((result) => {
      const spec = result.specification?.number;
      let label = result.sheets?.[0] || '';
      if (!label && spec) {
        const nth = (specPages.get(spec) || 0) + 1;
        specPages.set(spec, nth);
        label = `${spec}-${nth}`;
      }
      if (!label && result.pageLabel && !/^\d+$/.test(result.pageLabel.trim())) label = clean(result.pageLabel);
      label ||= String(result.pageNumber);
      const repeat = (seen.get(label) || 0) + 1;
      seen.set(label, repeat);
      return repeat > 1 ? `${label} (${repeat})` : label;
    });
  }

  root.HvacSheetNavigation = { readTable, fieldCandidates, resolveFields, equipmentAliases, pageLabels, key };
})(typeof globalThis === 'object' ? globalThis : window);
