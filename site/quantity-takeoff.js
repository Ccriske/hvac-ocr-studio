(function (root) {
  'use strict';

  const { EQUIPMENT_TAG_RE } = root.HvacControlsTakeoff;
  const deviceFamilies = 'TS|TE|TT|TSTAT|PS|PT|PE|PDT|DPT|DPS|FS|FT|FZ|RHT|CO2|AFMS|CT|CS|DS|DA|VA|CTRL|JACE';
  const tagPattern = new RegExp(EQUIPMENT_TAG_RE.source
    .replace(')-', '|' + deviceFamilies + ')\\s*[-–—]\\s*') + '(?![-–—][A-Z0-9])', 'gi');
  const ignored = /\b(?:SEE|REFER|SHALL|SHOWN|TYP(?:ICAL)?|EXISTING|DEMO(?:LISH|LITION)?|REMOVE|REUSE|STATUS|COMMAND|INTERLOCK|SPACES?|ZONE|SCHEDULE|POINTS? LIST|SEQUENCE OF OPERATION|NIC|NOT IN CONTRACT|FURNISHED BY|BY OTHERS|BY OWNER|BY VENDOR|FUTURE|SPARE|THROUGH|THRU)\b|(?:^|\s)\(\s*E\s*\)|^\s*(?:TO|FROM|BY)\s/i;
  const diagramHeading = /\b(?:CONTROL(?:S)?|BAS|DDC)\s+(?:DIAGRAM|SCHEMATIC)\b/i;
  const abbreviatedTag = /^\s*(?:,|&|\bAND\b)\s*([-–—]\s*\d{1,4}[A-Z]?)\b(?![-–—][A-Z0-9])/i;
  const headers = ['Schematic sheet', 'PDF page', 'Equipment / device type', 'Highlighted tag count', 'Highlighted tags', 'Review', 'Verified quantity'];

  const naturalOrder = (a, b) => a.localeCompare(b, 'en', { numeric: true });

  function calloutTags(text) {
    if (!text || ignored.test(text) || text.trim().split(/\s+/).length > 11) return [];
    const heading = diagramHeading.test(text);
    const exact = [...text.matchAll(tagPattern)].map((match) => ({
      tag: match[0].toUpperCase().replace(/\s+/g, '').replace(/[–—]/g, '-'),
      family: match[1].toUpperCase(), index: match.index, length: match[0].length, heading
    })).filter(({ index }) => !/[-–—]\s*$/.test(text.slice(0, index)) &&
      !/\b(?:TO|FROM|BY)\s*$/i.test(text.slice(0, index)))
      .filter(({ family }) => !/^[BP]$/.test(family) || /\b(?:PUMP|BOILER)\b/i.test(text));
    const tags = [];
    for (const tag of exact) {
      tags.push(tag);
      let offset = tag.index + tag.length;
      let suffix;
      while ((suffix = text.slice(offset).match(abbreviatedTag))) {
        const printed = suffix[1];
        tags.push({
          ...tag, tag: tag.family + '-' + printed.slice(1).replace(/\s+/g, '').toUpperCase(),
          index: offset + suffix[0].lastIndexOf(printed), length: printed.length
        });
        offset += suffix[0].length;
      }
    }
    return tags;
  }

  // When a sheet mixes layouts, count only in a schematic column separated
  // from its points list, sequence, or schedule by located headings.
  function schematicColumn(schematic, otherHeadings, pageWidth) {
    if (schematic === undefined || otherHeadings.some((heading) => heading === undefined)) return null;
    let left = 0;
    let right = pageWidth;
    for (const other of otherHeadings) {
      const distance = other - schematic;
      if (Math.abs(distance) < pageWidth * .16) return null;
      const boundary = schematic + distance / 2;
      if (distance < 0) left = Math.max(left, boundary + pageWidth * .02);
      else right = Math.min(right, boundary - pageWidth * .02);
    }
    return { left, right };
  }

  function groupTags(candidates) {
    const unique = new Map();
    for (const candidate of candidates) {
      const previous = unique.get(candidate.tag);
      if (!previous || (previous.heading && !candidate.heading)) unique.set(candidate.tag, candidate);
    }
    const groups = new Map();
    for (const candidate of [...unique.values()].sort((a, b) => naturalOrder(a.tag, b.tag))) {
      if (!groups.has(candidate.family)) groups.set(candidate.family, []);
      groups.get(candidate.family).push(candidate);
    }
    return [...groups].map(([family, marks]) => ({ family, marks }));
  }

  function quantityRows(sheets) {
    const occurrences = new Map();
    const variants = new Map();
    const standard = (tag) => tag.replace(/-0+(?=\d)/, '-');
    for (const sheet of sheets) {
      for (const group of sheet.groups) {
        for (const tag of group.tags) {
          occurrences.set(tag, (occurrences.get(tag) || 0) + 1);
          const key = standard(tag);
          if (!variants.has(key)) variants.set(key, new Set());
          variants.get(key).add(tag);
        }
      }
    }
    const rows = sheets.flatMap((sheet) => {
      if (!sheet.groups.length) return [[sheet.sheet, sheet.pageNumber, '', '', '',
        sheet.limited ? 'Schematic region could not be separated. Verify manually.' : 'No reliable tagged callouts. Verify manually.', '']];
      return sheet.groups.map(({ family, tags }) => {
        const repeated = tags.filter((tag) => occurrences.get(tag) > 1);
        const alternate = [...new Set(tags.filter((tag) => variants.get(standard(tag)).size > 1)
          .flatMap((tag) => [...variants.get(standard(tag))]))].sort(naturalOrder);
        const review = [
          sheet.limited ? 'Mixed sheet. Verify schematic scope and omitted callouts.' : '',
          sheet.typical ? 'Typical detail. Verify applicability and multiplier.' : '',
          repeated.length ? 'Also on other schematic sheets: ' + repeated.join(', ') + '.' : '',
          alternate.length ? 'Verify possible tag variants: ' + alternate.join(', ') + '.' : ''
        ].filter(Boolean).join(' ');
        return [sheet.sheet, sheet.pageNumber, family, tags.length, tags.join(', '), review, ''];
      });
    });
    return { headers, rows, sheets };
  }

  root.HvacQuantityTakeoff = { calloutTags, schematicColumn, groupTags, quantityRows };
})(globalThis);
