(function (root) {
  'use strict';

  const number = '(\\d{2}[ \\t-]*\\d{2}[ \\t-]*\\d{2}(?:\\.\\d{2,4})?)';
  const sectionHeader = new RegExp('^SECTION\\s+' + number + '(?=\\s|[-–—:]|$)', 'i');
  const titledSection = new RegExp('^' + number + '\\s*[-–—:]\\s*(?=[A-Z])', 'i');
  const sectionFooter = new RegExp('^(?:SECTION\\s+)?' + number + '\\s*(?:[-–—]\\s*)?(?:PAGE\\s+)?\\d{1,4}(?:\\s+OF\\s+\\d{1,4})?$', 'i');
  const sectionKey = (value) => value.replace(/[\s-]/g, '').replace(/^(\d{2})(\d{2})(\d{2})/, '$1 $2 $3');
  const contents = /^(?:TABLE OF CONTENTS|PROJECT MANUAL CONTENTS|SPECIFICATION INDEX)\b/i;
  const partHeading = /^(?:PART\s+([123])\s*(?:[-–—:.]\s*)?(GENERAL|PRODUCTS|EXECUTION)\b)/i;
  const sheetId = /^(?:[AGCSTELPFIHM]|M[A-Z]{1,2}|H[MV]|A[DS]|E[DLPS]|FP|PL)[ -]?\d{1,4}(?:\.\d+)?[A-Z]?$/i;
  const cleanLines = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const sectionAt = (line) => line.match(sectionHeader) || line.match(titledSection);

  function drawingEvidence(page, lines) {
    const edges = [...(page.titleBlockLines || []), ...lines.slice(0, 10), ...lines.slice(-16)];
    return sheetId.test(page.pageLabel || '') || edges.some((line) =>
      /^(?:SHEET|DRAWING)\s+(?:ID|NO\.?|NUMBER)\b/i.test(line) ||
      (/^(?:SHEET|DRAWING)\s+/i.test(line) && sheetId.test(line.replace(/^(?:SHEET|DRAWING)\s+/i, ''))) ||
      /^(?:(?:MECHANICAL|HVAC|PROJECT)\s+)?(?:DRAWING|SHEET)\s+(?:INDEX|LIST)\b/i.test(line) ||
      /^(?:[A-Z]{1,3}[ -]?\d{2,4}\s+)?(?:MECHANICAL|HVAC)\s+(?:FLOOR PLAN|SCHEDULE|CONTROL (?:DIAGRAM|SCHEMATIC))\b/i.test(line) ||
      sheetId.test(line));
  }

  function documentRole(pages, filename) {
    let spec = false;
    let plans = false;
    const probes = pages.map((page) => ({ ...page }));
    identifySpecifications(probes);
    for (const page of probes) {
      const lines = cleanLines(page.text);
      if (page.specification || lines.slice(0, 10).some((line) => /^(?:PROJECT MANUAL|TECHNICAL SPECIFICATIONS)\b/i.test(line))) spec = true;
      if (!page.specification && drawingEvidence(page, lines)) plans = true;
    }
    if (spec && plans) return 'combined';
    if (spec) return 'specifications';
    if (plans) return 'plans';
    const name = filename.replace(/\.pdf$/i, '').replace(/[_-]/g, ' ');
    spec = /\b(?:specs?|specifications?|project manual|product data|cut sheets?)\b/i.test(name);
    plans = /\b(?:plans?|drawings?|sheet set)\b/i.test(name);
    if (spec !== plans) return spec ? 'specifications' : 'plans';
    return '';
  }

  function identifySpecifications(pages, planPageCount) {
    let current;
    for (const page of pages) {
      const separate = planPageCount !== undefined && page.pageNumber > planPageCount;
      const lines = cleanLines(page.text);
      const top = lines.slice(0, 10);
      const toc = top.some((line) => contents.test(line)) ||
        new Set(top.map((line) => sectionAt(line)?.[1]).filter(Boolean)).size > 1;
      const footer = lines.slice(-6).find((line) => sectionFooter.test(line))?.match(sectionFooter);
      const headerIndex = toc ? -1 : top.findIndex((line) => sectionAt(line) && !sectionFooter.test(line));
      const header = headerIndex >= 0 ? sectionAt(top[headerIndex]) : null;
      const parts = lines.filter((line) => partHeading.test(line));
      if (toc || (!separate && !header && !footer && drawingEvidence(page, lines))) current = undefined;
      if (header || (footer && current?.number !== sectionKey(footer[1]))) {
        const match = header || footer;
        const inline = header ? top[headerIndex].slice(header[0].length).replace(/^[\s:–—-]+/, '') : '';
        const next = header ? top[headerIndex + 1] || '' : '';
        const title = inline || (/^[\p{L}][\p{L}\d &/,()'-]{4,85}$/u.test(next) && !/^(?:PART|SECTION|PAGE)\b/i.test(next) ? next : '');
        current = { number: sectionKey(match[1]), title, part: '' };
      }
      if (!separate && !current) continue;
      if (current && parts.length) current.part = parts.at(-1);
      page.specification = {
        number: current?.number || '', title: current?.title || '', heading: header?.[0] || '',
        part: current?.part || parts.at(-1) || '', partHeadings: parts
      };
      if (lines.some((line) => /^END OF SECTION\b/i.test(line))) current = undefined;
    }
  }

  function precedingRequirement(previous, current) {
    const spec = current.specification;
    if (!spec?.number || previous?.sourceFile !== current.sourceFile ||
        previous?.specification?.number !== spec.number || spec.heading) return '';
    const next = cleanLines(current.text).find((line) => !sectionFooter.test(line));
    if (!next || /^(?:\d[\d.]*[.)]?\s|[A-Z][.)]\s|PART\b|SECTION\b)/i.test(next)) return '';
    const lastLines = cleanLines(previous.text).filter((line) => !sectionFooter.test(line) && !/^PAGE\s+\d+$/i.test(line)).slice(-3);
    const tail = lastLines.join(' ').split(/(?<=[.!?;])\s+/).at(-1) || '';
    return /[.!?;]$/.test(tail) ? '' : tail.slice(-240);
  }

  const bas = '(?:BAS|DDC|BUILDING AUTOMATION(?: SYSTEM)?|DIRECT DIGITAL CONTROL(?: SYSTEM)?)';
  const wiringSubject = '(?:WIR(?:E|ES|ING)|CABL(?:E|ES|ING))';
  const wiring = new RegExp('\\b' + bas + '\\s+(?:CONTROL\\s+)?' + wiringSubject + '\\b', 'i');
  const controlWiring = new RegExp('\\bCONTROL\\s+' + wiringSubject + '\\b', 'i');
  const network = new RegExp('\\b' + bas + '\\s+(?:COMMUNICATIONS?\\s+)?(?:NETWORK|PROTOCOL)\\b', 'i');
  const trends = new RegExp('\\b' + bas + '\\s+TREND(?:ING|\\s+LOGS?)?\\b', 'i');
  const conditional = /\b(?:EXCEPT|UNLESS|IF|WHERE|WITHIN|OUTDOORS?|ABOVE|BELOW|MECHANICAL ROOMS?|PLENUMS?|BACKBONE|FIELD BUS|FIELDBUS|SUBNETWORK|SEGMENT|EACH POINT|SELECTED POINTS)\b/i;
  const directive = /\b(?:SHALL|MUST|MAY|REQUIRED|PERMITTED|INSTALL|PROVIDE|USE)\b/i;

  function requirements(text, controlsContext) {
    const clauses = text.replace(/\r?\n\s*(?=(?:\d+\.\d+(?:\s|$)|[A-Z][.)]\s|\d+[.)]\s|PART\s+[123]\b))/g, '; ')
      .replace(/\s+/g, ' ').split(/(?<=[.!?;])\s+/);
    const facts = [];
    for (const clause of clauses) {
      if (clause.length > 420 || !directive.test(clause) || conditional.test(clause) ||
          /\b(?:OR EQUIVALENT|AS AN ALTERNATE|EITHER|AS INDICATED|AS SHOWN|AS REQUIRED|WHERE PERMITTED)\b/i.test(clause)) continue;
      if ((wiring.test(clause) || (controlsContext && controlWiring.test(clause))) &&
          !/\bOR\b/i.test(clause)) {
        const open = clause.match(/\b(?:WITHOUT\s+(?:A\s+)?(?:CONDUIT|RACEWAY)|(?:CONDUIT|RACEWAY)\s+(?:IS\s+)?(?:NOT REQUIRED|OPTIONAL)|OPEN WIRING\s+(?:IS\s+)?PERMITTED)\b/i);
        const enclosed = clause.match(/\b(?:(?:SHALL|MUST)\s+(?:BE\s+)?(?:(?:RUN|INSTALLED|ROUTED)\s+)?IN\s+(?:\w+\s+){0,2}CONDUIT|(?:EMT\s+)?CONDUIT\s+(?:IS\s+)?REQUIRED|PROVIDE\s+(?:\w+\s+){0,2}CONDUIT\s+FOR|(?:INSTALL|RUN|ROUTE)\b[^.;]{1,55}\bIN\s+(?:\w+\s+){0,2}CONDUIT)\b/i);
        if (open || enclosed) facts.push({ kind: 'wiring', value: open ? 'Open wiring permitted' : 'Conduit required', phrase: (open || enclosed)[0], excerpt: clause });
      }
      if (network.test(clause) && !/\b(?:GATEWAY|INTEGRATION|INTERFACE|OR|AND\/OR|NOT|WITHOUT)\b/i.test(clause)) {
        const protocols = [...clause.matchAll(/\b(?:BACNET[\s/-]+(?:IP|MS\/?TP)|MODBUS\s+(?:TCP|RTU))\b/gi)];
        if (protocols.length === 1) {
          const value = protocols[0][0].toUpperCase().replace(/^BACNET[\s/-]+/, 'BACnet/').replace(/MSTP$/, 'MS/TP');
          facts.push({ kind: 'protocol', value, phrase: protocols[0][0], excerpt: clause });
        }
      }
      if (trends.test(clause) && !/\b(?:AT LEAST|AT MOST|MINIMUM|MAXIMUM|OR|ADJUSTABLE|CONFIGURABLE|NOT|WITHOUT)\b/i.test(clause)) {
        const intervals = [...clause.matchAll(/\b(?:EVERY|AT)\s+(\d+)\s*[- ]?\s*(SECONDS?|MINUTES?|HOURS?)(?:\s+INTERVALS?)?\b/gi)];
        if (intervals.length === 1) {
          const [phrase, count, unit] = intervals[0];
          const seconds = Number(count) * (unit.toUpperCase().startsWith('HOUR') ? 3600 : unit.toUpperCase().startsWith('MINUTE') ? 60 : 1);
          if (seconds > 0) facts.push({ kind: 'trend', value: seconds, phrase, excerpt: clause });
        }
      }
    }
    return facts;
  }

  const labels = { wiring: 'BAS wiring in conduit', protocol: 'BAS network protocol', trend: 'BAS trend interval' };

  function compareRequirements(pages) {
    const sources = { plans: new Map(), specifications: new Map() };
    for (const page of pages) {
      if (page.categories.includes('sheet_index') || (!page.specification && !page.sheets.length && !page.planSource)) continue;
      const source = page.specification ? sources.specifications : sources.plans;
      const controlsContext = page.specification ? /^(?:23 09|25)\b/.test(page.specification.number)
        : /\b(?:MECHANICAL CONTROLS|HVAC CONTROLS|BAS|DDC|CONTROL SCHEMATICS?)\b/i.test(page.inferredTitle || '');
      for (const fact of requirements(page.text, controlsContext)) {
        if (!source.has(fact.kind)) source.set(fact.kind, new Map());
        const values = source.get(fact.kind);
        if (!values.has(fact.value)) {
          values.set(fact.value, {
            ...fact, pageNumber: page.pageNumber, sourcePage: page.sourcePage || page.pageNumber,
            sourceFile: page.sourceFile,
            reference: page.specification?.number || page.sheets[0] || 'p. ' + (page.sourcePage || page.pageNumber)
          });
        }
      }
    }
    const differences = [];
    for (const [kind, title] of Object.entries(labels)) {
      const plan = sources.plans.get(kind);
      const spec = sources.specifications.get(kind);
      if (plan?.size !== 1 || spec?.size !== 1) continue;
      const [plans] = plan.values();
      const [specifications] = spec.values();
      if (plans.value !== specifications.value) differences.push({ title, plans, specifications });
    }
    return differences;
  }

  root.HvacSpecReview = { documentRole, identifySpecifications, precedingRequirement, compareRequirements };
})(globalThis);
