(function (root) {
  'use strict';

  const kinds = {
    schematic: 'Control schematics',
    sequence: 'Sequences of operation',
    points: 'Points lists',
    schedule: 'Equipment schedules',
    notes: 'Controls notes and legends',
    specification: 'Controls specifications'
  };

  const EQUIPMENT_TAG_RE = /\b(AHU|RTU|VAV|FPVAV|FCU|EF|SF|RF|CH|CT|WP|HW|CW|HRV|ERV|DOAS|MAU|CU|ACU|HP|UH|EUH|GUH|CRAC|CRAH|FSD|FD|SD|VFD|ASD|FTR|CUH|DDCP|HWP|HWB|WRH|CV|CD|B|P)-\d{1,4}[A-Z]?\b/gi;
  const sequence = /\b(?:SEQUENCES? OF OPERATIONS?|CONTROLS? SEQUENCES?)\b/i;
  const points = /\b(?:POINTS? LISTS?|POINTS? SCHEDULES?)\b/i;
  const schematic = /\b(?:(?:CONTROLS?|DDC|BAS|WIRING)\s+(?:DIAGRAMS?|SCHEMATICS?))\b/i;
  const fieldHeading = {
    schematic: /^(?:[\W_]{0,4})(?:(?:MECHANICAL|HVAC|DDC|BAS|WIRING|VAV|AHU|DOAS|TERMINAL|UNIT|CONTROL|SCHEMATIC)[-\w /.&]{0,75})?\bCONTROLS? (?:SCHEMATICS?|DIAGRAMS?)\b|^WIRING (?:SCHEMATICS?|DIAGRAMS?)\b/i,
    sequence: /^[\W_]{0,4}(?:[A-Z]\s+)?SEQUENCES? OF OPERATIONS?\b/i,
    points: /^[\W_]{0,4}POINTS? (?:LISTS?|SCHEDULES?)\b/i
  };
  const boilerplate = /\b(?:REFER TO|SEE (?:THE |OTHER )?SHEETS?|GENERAL NOTES SHEETS?|SHOWN ON|PROVIDE A|SHALL)\b/i;
  const controlsSpec = /^SECTION\s+23\s?09\s?\d{2}(?:\.\d{2})?\b/i;
  const estimateHeaders = [
    'Record type', 'Equipment tag or scope', 'Schedules', 'Control schematics',
    'Sequences of operation', 'Points lists', 'Controls notes and legends',
    'Controls specifications', 'Other drawing references', 'Review',
    'Verified quantity', 'BidTracer system or assembly', 'Estimator notes'
  ];

  function pageEvidence(result) {
    const title = result.classificationSource === 'page_heading' || result.classificationSource === 'unclassified'
      ? '' : result.inferredTitle || '';
    const lines = result.text.split(/[\r\n]+/).map((line) => line.trim()).filter((line) => line && line.length <= 160);
    const matchLine = (regex, reject = () => false) => lines.find((line) => regex.test(line) && !boilerplate.test(line) && !reject(line));
    const evidence = [];
    const onThisSheet = (kind, heading) => {
      if (heading) evidence.push({ kind, heading });
    };
    onThisSheet('schematic', schematic.test(title) ? title : matchLine(fieldHeading.schematic));
    onThisSheet('sequence', sequence.test(title) ? title : matchLine(fieldHeading.sequence));
    const instructions = /\b(?:POINTS? (?:LISTS?|SCHEDULES?) INSTRUCTIONS?)\b/i;
    onThisSheet('points', points.test(title) && !instructions.test(title) ? title : matchLine(fieldHeading.points, (line) => instructions.test(line)));
    if (result.categories.includes('schedule') && !points.test(title) && !evidence.length) {
      onThisSheet('schedule', title || 'Equipment schedules');
    }
    const controlsNotes = /\b(?:MECHANICAL CONTROLS?|BAS|DDC|AUTOMATION)\b/i.test(title) && /\b(?:LEGEND|NOTES|ABBREVIATIONS)\b/i.test(title);
    onThisSheet('notes', controlsNotes ? title : matchLine(instructions));
    const section = lines.slice(0, 10).find((line) => controlsSpec.test(line));
    onThisSheet('specification', section);
    return evidence;
  }

  function pageReference(result) {
    return result.sheets[0] ? `${result.sheets[0]} (PDF p. ${result.pageNumber})` : `PDF p. ${result.pageNumber}`;
  }

  function buildTakeoff(results) {
    const references = [];
    const equipment = new Map();
    const variations = new Map();

    for (const result of results) {
      if (result.categories.includes('sheet_index')) continue;
      const evidence = pageEvidence(result);
      const page = pageReference(result);
      for (const item of evidence) references.push({ ...item, page, pageNumber: result.pageNumber });
      const existingTags = new Set([...result.text.matchAll(new RegExp(String.raw`\(\s*E\s*\)\s*` + EQUIPMENT_TAG_RE.source, 'gi'))]
        .map((match) => match[0].replace(/^.*?\)\s*/s, '').toUpperCase()));
      const demolition = /\b(?:DEMO|DEMOLITION)\b/i.test(result.inferredTitle);
      for (const tag of new Set(result.tags)) {
        if (!equipment.has(tag)) equipment.set(tag, []);
        equipment.get(tag).push({ page, existing: existingTags.has(tag), demolition, kinds: evidence.map((item) => item.kind) });
        const key = tag.replace(/-0+(?=\d)/, '-');
        if (!variations.has(key)) variations.set(key, new Set());
        variations.get(key).add(tag);
      }
    }

    const rows = [];
    for (const ref of references) {
      const columns = Array(7).fill('');
      columns[['schedule','schematic','sequence','points','notes','specification'].indexOf(ref.kind)] = ref.page;
      rows.push(['Scope reference', ref.heading, ...columns, 'Verify applicable scope and shared or typical systems', '', '', '']);
    }
    for (const tag of [...equipment.keys()].sort((a,b) => a.localeCompare(b, 'en', { numeric: true }))) {
      const refs = equipment.get(tag);
      const byKind = (kind) => refs.filter((ref) => ref.kinds.includes(kind)).map((ref) => ref.page).join('; ');
      const review = ['Page mentions only. Confirm ownership and quantity.'];
      const related = [...variations.get(tag.replace(/-0+(?=\d)/, '-'))].filter((candidate) => candidate !== tag);
      if (related.length) review.push(`Check tag spelling against ${related.join(', ')}.`);
      if (!byKind('schedule')) review.push('No detected schedule mention.');
      if (refs.some((ref) => ref.existing)) review.push('Existing notation found.');
      if (refs.some((ref) => ref.demolition)) review.push('Appears on a demolition sheet.');
      if (refs.some((ref) => ref.kinds.length > 1)) review.push('Check whether shared or typical details apply.');
      rows.push([
        'Equipment tag', tag, ...['schedule','schematic','sequence','points','notes','specification'].map(byKind),
        refs.filter((ref) => !ref.kinds.length).map((ref) => ref.page).join('; '), review.join(' '), '', '', ''
      ]);
    }

    return { references, rows, headers: estimateHeaders };
  }

  function csvCell(value) {
    const text = String(value);
    const safe = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return `"${safe.replace(/"/g, '""')}"`;
  }

  root.HvacControlsTakeoff = { kinds, EQUIPMENT_TAG_RE, pageEvidence, buildTakeoff, csvCell };
})(globalThis);
