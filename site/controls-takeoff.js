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

  const equipmentFamilies = 'AHU|RTU|VAV|FPVAV|FCU|EF|SF|RF|CH|CT|WP|HW|CW|HRV|ERV|DOAS|MAU|CU|ACU|HP|UH|EUH|GUH|CRAC|CRAH|FSD|FD|SD|VFD|ASD|FTR|CUH|DDCP|HWP|HWB|WRH|CV|CD|B|P';
  const EQUIPMENT_TAG_RE = new RegExp('\\b(' + equipmentFamilies + ')-\\d{1,4}[A-Z]?\\b', 'gi');
  const sequence = /\b(?:SEQUENCES? OF OPERATIONS?|CONTROLS? SEQUENCES?)\b/i;
  const points = /\b(?:POINTS? LISTS?|POINTS? SCHEDULES?)\b/i;
  const schematic = /\b(?:(?:CONTROLS?|DDC|BAS|WIRING)\s+(?:DIAGRAMS?|SCHEMATICS?))\b/i;
  const typicalSources = Object.entries({ schematic, sequence, points });
  const leadingTypical = new RegExp('^TYPICAL\\s+(' + equipmentFamilies + ')\\s+', 'i');
  const trailingTypical = new RegExp('^(' + equipmentFamilies + ')\\s+.*(?:\\(TYPICAL\\)|[-–—]\\s*TYPICAL)$', 'i');
  const exactTag = new RegExp(EQUIPMENT_TAG_RE.source, 'i');
  const fieldHeading = {
    schematic: /^(?:[\W_]{0,4})(?:(?:MECHANICAL|HVAC|DDC|BAS|WIRING|VAV|AHU|DOAS|TERMINAL|UNIT|CONTROL|SCHEMATIC)[-\w /.&]{0,75})?\bCONTROLS? (?:SCHEMATICS?|DIAGRAMS?)\b|^WIRING (?:SCHEMATICS?|DIAGRAMS?)\b/i,
    sequence: /^[\W_]{0,4}(?:[A-Z]\s+)?SEQUENCES? OF OPERATIONS?\b/i,
    points: /^[\W_]{0,4}POINTS? (?:LISTS?|SCHEDULES?)\b/i
  };
  const boilerplate = /\b(?:REFER TO|SEE (?:THE |OTHER )?SHEETS?|GENERAL NOTES SHEETS?|SHOWN ON|PROVIDE A|SHALL)\b/i;
  const controlsSpec = /^SECTION\s+23\s?09\s?\d{2}(?:\.\d{2})?\b/i;
  const equipmentKinds = ['schedule', 'schematic', 'sequence', 'points'];
  const scheduledEquipment = /^(?:AHU|RTU|VAV|FPVAV|FCU|EF|SF|RF|CH|CT|WP|HRV|ERV|DOAS|MAU|CU|ACU|HP|UH|EUH|GUH|CRAC|CRAH|FTR|CUH|HWP|HWB|WRH|B|P)-/;
  const reviewTitles = {
    tag: 'Check tag variants',
    scope: 'Confirm existing and demolition scope',
    schedule: 'Check missing schedule evidence'
  };
  const CAPACITY_RE = /\b(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(?:CFM|GPM|MBH|BTUH|BTU\/H|TONS?|HP|KW|IN\.?\s*W\.?[CG]\.?|FLA|MCA|MOP)\b/gi;
  const estimateHeaders = [
    'Equipment tag', 'Type', 'Schedule data (verify)', 'Schedules', 'Control schematics', 'Sequences of operation',
    'Points lists', 'Review', 'Verified quantity', 'BidTracer system or assembly'
  ];

  function sourceHeadings(result) {
    const title = result.classificationSource === 'page_heading' || result.classificationSource === 'unclassified'
      ? '' : result.inferredTitle || '';
    const lines = result.text.split(/[\r\n]+/).map((line) => line.trim()).filter((line) => line && line.length <= 160);
    return { title, lines };
  }

  function typicalEvidence({ title, lines }) {
    const found = new Map();
    for (const heading of [title, ...lines]) {
      const family = (leadingTypical.exec(heading) || trailingTypical.exec(heading))?.[1].toUpperCase();
      if (!family || boilerplate.test(heading) || /\bINSTRUCTIONS?\b/i.test(heading)) continue;
      if (exactTag.test(heading)) continue;
      const kinds = typicalSources.filter(([, pattern]) => pattern.test(heading)).map(([kind]) => kind);
      if (kinds.length === 1) found.set(`${family}:${kinds[0]}`, { family, kind: kinds[0], heading });
    }
    return [...found.values()];
  }

  function pageEvidence(result, headings = sourceHeadings(result), typical = typicalEvidence(headings)) {
    const { title, lines } = headings;
    const matchLine = (regex, reject = () => false) => lines.find((line) => regex.test(line) && !boilerplate.test(line) && !reject(line));
    const evidence = [];
    const onThisSheet = (kind, heading, body = heading) => {
      if (heading) evidence.push({ kind, heading, anchorHeading: body || heading });
    };
    const schematicHeading = matchLine(fieldHeading.schematic);
    const sequenceHeading = matchLine(fieldHeading.sequence);
    onThisSheet('schematic', schematic.test(title) ? title : schematicHeading, schematicHeading);
    onThisSheet('sequence', sequence.test(title) ? title : sequenceHeading, sequenceHeading);
    const instructions = /\b(?:POINTS? (?:LISTS?|SCHEDULES?) INSTRUCTIONS?)\b/i;
    const pointsHeading = matchLine(fieldHeading.points, (line) => instructions.test(line));
    onThisSheet('points', points.test(title) && !instructions.test(title) ? title : pointsHeading, pointsHeading);
    if (result.categories.includes('schedule') && !points.test(title) && (!evidence.length || /\bEQUIPMENT SCHEDULES?\b/i.test(title))) {
      onThisSheet('schedule', title || 'Equipment schedules',
        matchLine(/^(?:[\W_]{0,4})(?:(?:[\w&/-]+ +){0,8})SCHEDULES?\s*[:.]?$/i));
    }
    const controlsNotes = /\b(?:MECHANICAL CONTROLS?|BAS|DDC|AUTOMATION)\b/i.test(title) && /\b(?:LEGEND|NOTES|ABBREVIATIONS)\b/i.test(title);
    onThisSheet('notes', controlsNotes ? title : matchLine(instructions));
    const section = lines.slice(0, 10).find((line) => controlsSpec.test(line));
    onThisSheet('specification', section);
    for (const { kind, heading } of typical) {
      if (!evidence.some((item) => item.kind === kind)) onThisSheet(kind, heading);
    }
    return evidence;
  }

  // Ratings printed on the same schedule row as the tag, e.g. "4500 CFM; 10 HP".
  function scheduleData(text, tag) {
    const pattern = new RegExp('(?<![\\w-])' + tag.replace(/-/, '\\s*-\\s*') + '(?![\\w])', 'i');
    const values = [];
    for (const line of text.split(/\r?\n/)) {
      if (!pattern.test(line)) continue;
      for (const [value] of line.matchAll(CAPACITY_RE)) values.push(value.replace(/\s+/g, ' ').toUpperCase());
    }
    return [...new Set(values)].join('; ');
  }

  function pageReference(result) {
    return result.sheets[0] ? `${result.sheets[0]} (PDF p. ${result.pageNumber})` : `PDF p. ${result.pageNumber}`;
  }

  function buildTakeoff(results) {
    const references = [];
    const equipment = new Map();
    const variations = new Map();
    const typicalByFamily = new Map();
    const reviewByKind = new Map();

    for (const result of results) {
      if (result.categories.includes('sheet_index')) continue;
      const headings = sourceHeadings(result);
      const typical = typicalEvidence(headings);
      const evidence = pageEvidence(result, headings, typical).filter(({ kind, heading }) =>
        result.mechanical !== false || kind === 'specification' ||
        root.HvacBidReview.hasControlsContext(heading + ' ' + headings.title));
      const page = pageReference(result);
      for (const item of evidence) references.push({ ...item, page, pageNumber: result.pageNumber });
      for (const { family, kind } of typical) {
        if (!evidence.some((item) => item.kind === kind)) continue;
        if (!typicalByFamily.has(family)) typicalByFamily.set(family, []);
        typicalByFamily.get(family).push({ kind, page, pageNumber: result.pageNumber });
      }
      const existingTags = new Set([...result.text.matchAll(new RegExp(String.raw`\(\s*E\s*\)\s*` + EQUIPMENT_TAG_RE.source, 'gi'))]
        .map((match) => match[0].replace(/^.*?\)\s*/s, '').toUpperCase()));
      const demolition = /\b(?:DEMO|DEMOLITION)\b/i.test(result.inferredTitle);
      const kinds = evidence.map((item) => item.kind);
      for (const tag of new Set(result.tags)) {
        if (!equipment.has(tag)) equipment.set(tag, []);
        equipment.get(tag).push({
          page, pageNumber: result.pageNumber, existing: existingTags.has(tag), demolition, kinds,
          inferred: result.inferredTags?.includes(tag) || false, text: result.text
        });
        const key = tag.replace(/-0+(?=\d)/, '-');
        if (!variations.has(key)) variations.set(key, new Set());
        variations.get(key).add(tag);
      }
    }

    const rows = [];
    const counts = new Map();
    const addReview = (kind, tag, refs) => {
      if (!reviewByKind.has(kind)) reviewByKind.set(kind, new Map());
      const pages = reviewByKind.get(kind);
      for (const { page, pageNumber } of refs) {
        if (!pages.has(pageNumber)) pages.set(pageNumber, { page, pageNumber, tags: new Set() });
        pages.get(pageNumber).tags.add(tag);
      }
    };
    const cite = (refs) => [...new Set(refs.map((ref) => ref.page))].join('; ');
    const firstSchedule = (refs) => refs.find((ref) => ref.kinds.includes('schedule') && !ref.inferred) || refs[0];
    for (const tag of [...equipment.keys()].sort((a,b) => a.localeCompare(b, 'en', { numeric: true }))) {
      const refs = equipment.get(tag);
      const evidence = refs.filter((ref) => ref.kinds.some((kind) => equipmentKinds.includes(kind)));
      if (!evidence.length) continue;
      // Single-letter tags are also used for callouts and OCR can mistake them for equipment.
      if (/^[BP]-/.test(tag) && evidence.length < 2 && !evidence[0].kinds.includes('schedule')) continue;
      const typical = typicalByFamily.get(tag.split('-')[0]) || [];
      const byKind = (kind) => {
        const matches = evidence.filter((ref) => ref.kinds.includes(kind));
        const exact = matches.filter((ref) => !ref.inferred);
        const inferred = matches.filter((ref) => ref.inferred);
        const possible = typical.filter((ref) => ref.kind === kind && !matches.some((item) => item.pageNumber === ref.pageNumber));
        return [
          cite(exact), ...inferred.map((ref) => `OCR match, verify: ${ref.page}`),
          ...possible.map((ref) => `Typical, verify: ${ref.page}`)
        ].filter(Boolean).join('; ');
      };
      const review = [];
      const related = [...variations.get(tag.replace(/-0+(?=\d)/, '-'))].filter((candidate) => candidate !== tag);
      if (related.length) {
        const variants = related.map((candidate) => ({ tag: candidate, source: firstSchedule(equipment.get(candidate)) }));
        review.push(`Check tag against ${variants.map((variant) => `${variant.tag} at ${variant.source.page}`).join('; ')}.`);
        addReview('tag', tag, [firstSchedule(evidence)]);
        for (const variant of variants) addReview('tag', variant.tag, [variant.source]);
      }
      const existing = refs.filter((ref) => ref.existing || ref.demolition);
      if (existing.length) {
        review.push(`Confirm existing or demolition scope at ${cite(existing)}.`);
        addReview('scope', tag, existing);
      }
      if (scheduledEquipment.test(tag) && !evidence.some((ref) => ref.kinds.includes('schedule') && !ref.inferred)) {
        const source = evidence.find((ref) => ref.kinds.includes('schedule') || ref.kinds.includes('schematic')) || evidence[0];
        review.push(`No exact schedule match. Check the tag at ${source.page}.`);
        addReview('schedule', tag, [source]);
      }
      const family = tag.split('-')[0];
      const ratings = [...new Set(evidence.filter((ref) => ref.kinds.includes('schedule') && !ref.inferred)
        .map((ref) => scheduleData(ref.text, tag)).filter(Boolean))].join(' | ');
      counts.set(family, (counts.get(family) || 0) + 1);
      rows.push([tag, family, ratings, ...equipmentKinds.map(byKind), review.join(' '), '', '']);
    }
    const summary = [...counts].map(([family, count]) => ({ family, count }))
      .sort((a, b) => b.count - a.count || a.family.localeCompare(b.family));

    const reviewGroups = Object.entries(reviewTitles).flatMap(([kind, title]) => {
      const pages = reviewByKind.get(kind);
      if (!pages) return [];
      const items = [...pages.values()].sort((a, b) => a.pageNumber - b.pageNumber)
        .map((item) => ({ ...item, tags: [...item.tags] }));
      return [{ title, items }];
    });
    return { references, rows, headers: estimateHeaders, reviewGroups, summary };
  }

  // Starting values only. Estimators replace them with their own standards in the app.
  // Accessories such as VFDs and dampers start at 0 because their points are
  // usually counted with the unit they serve.
  const DEFAULT_POINTS = {
    AHU: 24, RTU: 12, DOAS: 20, MAU: 12, HRV: 10, ERV: 10, VAV: 6, FPVAV: 8, FCU: 8,
    EF: 3, SF: 3, RF: 3, CH: 8, CT: 8, B: 6, HWB: 6, P: 4, WP: 4, HWP: 4, CU: 3, ACU: 6, HP: 6,
    UH: 2, EUH: 2, GUH: 2, CUH: 3, CRAC: 6, CRAH: 6
  };

  function pointEstimate(summary, pointsPerType = {}) {
    const lines = summary.map(({ family, count }) => {
      const each = Math.max(0, Number(pointsPerType[family] ?? DEFAULT_POINTS[family] ?? 0)) || 0;
      return { family, count, each, points: count * each };
    });
    return { lines, total: lines.reduce((sum, line) => sum + line.points, 0) };
  }

  function csvCell(value) {
    const text = String(value);
    const safe = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return `"${safe.replace(/"/g, '""')}"`;
  }

  root.HvacControlsTakeoff = { kinds, DEFAULT_POINTS, pointEstimate, EQUIPMENT_TAG_RE, CAPACITY_RE, scheduleData, pageEvidence, buildTakeoff, csvCell };
})(globalThis);
