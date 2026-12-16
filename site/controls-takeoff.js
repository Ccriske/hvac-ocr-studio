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

  const equipmentFamilies = 'AHU|RTU|VAV|VAVRH|VVRH|VVR|CAV|FPB|FPVAV|FCU|EF|SF|RF|CH|CT|WP|HW|CW|HRV|ERV|DOAS|MAU|CU|ACU|HP|UH|EUH|GUH|CRAC|CRAH|FSD|FD|SD|VFD|ASD|FTR|CUH|DDCP|HWP|HWB|WRH|CV|CD|B|P';
  // Families that are safe to read without a hyphen ("AHU 1", "VAV2-14"). Short ones such as
  // B, P, CH or SF also appear in notes, pipe labels and areas, so they need the hyphen.
  const spacedFamilies = 'AHU|RTU|VAV|VAVRH|VVRH|FPVAV|FCU|HRV|ERV|DOAS|MAU|ACU|EUH|GUH|CRAC|CRAH|VFD|FTR|CUH|DDCP|HWP|HWB|WRH';
  // Compound numbers (VAV-1-01, VAV-2.03) name separate units, so the suffix is part of the tag.
  const tagNumber = '\\d{1,4}[A-Z]?(?:[-.]\\d{1,3}[A-Z]?)?';
  const notQuantity = '(?!\\s*(?:(?:CFM|GPM|MBH|BTUH|TONS?|HP|KW|VOLTS?|V|PH|HZ|IN|LBS?|SF|FT)\\b|[%"\'°]|[X/]\\s*\\d))';
  // "(?![-.]\d)" stops backtracking: rejecting "VFD 7.5 HP" must not leave "VFD 7".
  const EQUIPMENT_TAG_RE = new RegExp('\\b(?:(' + equipmentFamilies + ')-' + tagNumber + '(?![-.]\\d)' +
    '|(' + spacedFamilies + ')[ \\t]?' + tagNumber + '(?![-.]\\d)' + notQuantity + ')\\b', 'gi');
  // "AHU 1", "ahu1" and "AHU-1" are one tag.
  const normalizeTag = (text) => text.toUpperCase().replace(/^([A-Z]+)[ \t]*-?[ \t]*(?=O?\d)/, '$1-');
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
  const scheduledEquipment = /^(?:AHU|RTU|VAV|VAVRH|VVRH|VVR|CAV|FPB|FPVAV|FCU|EF|SF|RF|CH|CT|WP|HRV|ERV|DOAS|MAU|CU|ACU|HP|UH|EUH|GUH|CRAC|CRAH|FTR|CUH|HWP|HWB|WRH|B|P)-/;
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
  // When the row wraps (tag and description on one line, ratings on the next),
  // read up to two following lines until the next tag starts a new row.
  function scheduleData(text, tag) {
    const pattern = new RegExp('(?<![\\w-])' + tag.replace('.', '\\.').replace(/-/, '[ \\t]*-?[ \\t]*') + '(?![\\w]|[-.]\\d)', 'i');
    const anyTag = new RegExp(EQUIPMENT_TAG_RE.source, 'i');
    const lines = text.split(/\r?\n/);
    const values = [];
    const ratings = (line) => [...line.matchAll(CAPACITY_RE)].map(([value]) => value.replace(/\s+/g, ' ').toUpperCase());
    for (let i = 0; i < lines.length; i++) {
      if (!pattern.test(lines[i])) continue;
      const own = ratings(lines[i]);
      values.push(...own);
      if (own.length) continue;
      for (const next of lines.slice(i + 1, i + 3)) {
        if (!next.trim() || anyTag.test(next)) break;
        values.push(...ratings(next));
      }
    }
    return [...new Set(values)].join('; ');
  }

  function pageReference(result) {
    return result.sheets[0] ? `${result.sheets[0]} (PDF p. ${result.pageNumber})` : `PDF p. ${result.pageNumber}`;
  }

  // Specification pages add two things: one Controls specifications source per Division 23 09
  // or Division 25 section, and sequence-of-operation citations for tags already on the drawings.
  const controlsSection = /^(?:23 09|25 )/;
  const sequenceSection = (spec) => /^23 09 93\b/.test(spec.number) || sequence.test(spec.title || '');

  function buildTakeoff(results, specPages = []) {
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
        .map((match) => normalizeTag(match[0].replace(/^.*?\)\s*/s, ''))));
      const demolition = /\b(?:DEMO|DEMOLITION)\b/i.test(result.inferredTitle);
      const kinds = evidence.map((item) => item.kind);
      for (const tag of new Set(result.tags)) {
        if (!equipment.has(tag)) equipment.set(tag, []);
        equipment.get(tag).push({
          page, pageNumber: result.pageNumber, existing: existingTags.has(tag), demolition, kinds,
          inferred: result.inferredTags?.includes(tag) || false, text: result.text
        });
        const key = tag.replace(/([-.])0+(?=\d)/g, '$1');
        if (!variations.has(key)) variations.set(key, new Set());
        variations.get(key).add(tag);
      }
    }

    const sections = new Set();
    for (const page of specPages) {
      const spec = page.specification;
      if (!spec?.number || !controlsSection.test(spec.number)) continue;
      const reference = `${spec.number} (PDF p. ${page.pageNumber})`;
      const key = (page.sourceFile || '') + '|' + spec.number;
      if (!sections.has(key)) {
        sections.add(key);
        const heading = [spec.heading || 'SECTION ' + spec.number, spec.title].filter(Boolean).join(' ');
        references.push({ kind: 'specification', heading, anchorHeading: spec.heading || spec.number,
          page: reference, pageNumber: page.pageNumber });
      }
      if (!sequenceSection(spec)) continue;
      for (const tag of new Set(page.tags || [])) {
        if (!equipment.has(tag)) continue;
        equipment.get(tag).push({ page: reference, pageNumber: page.pageNumber, existing: false, demolition: false,
          kinds: ['sequence'], inferred: page.inferredTags?.includes(tag) || false, text: page.text });
      }
    }

    const rows = [];
    const units = [];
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
      const related = [...variations.get(tag.replace(/([-.])0+(?=\d)/g, '$1'))].filter((candidate) => candidate !== tag);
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
      rows.push([tag, family, ratings, ...equipmentKinds.map(byKind), review.join(' '), '', '']);
      const anchor = evidence.find((ref) => ref.kinds.includes('schedule') && !ref.inferred) || evidence.find((ref) => !ref.inferred) || evidence[0];
      units.push({
        tag, family, ratings, anchor: { pageNumber: anchor.pageNumber, page: anchor.page },
        sources: equipmentKinds.flatMap((kind) => evidence.filter((ref) => ref.kinds.includes(kind))
          .map((ref) => ({ kind, pageNumber: ref.pageNumber, inferred: ref.inferred })))
      });
    }

    const reviewGroups = Object.entries(reviewTitles).flatMap(([kind, title]) => {
      const pages = reviewByKind.get(kind);
      if (!pages) return [];
      const items = [...pages.values()].sort((a, b) => a.pageNumber - b.pageNumber)
        .map((item) => ({ ...item, tags: [...item.tags] }));
      return [{ title, items }];
    });
    return { references, rows, units, headers: estimateHeaders, reviewGroups };
  }

  function csvCell(value) {
    const text = String(value);
    const safe = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return `"${safe.replace(/"/g, '""')}"`;
  }

  root.HvacControlsTakeoff = { kinds, EQUIPMENT_TAG_RE, normalizeTag, CAPACITY_RE, scheduleData, pageEvidence, buildTakeoff, csvCell };
})(globalThis);
