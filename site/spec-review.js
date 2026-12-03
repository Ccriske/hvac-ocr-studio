(function (root) {
  'use strict';

  const number = '(\\d{2}\\s*\\d{2}\\s*\\d{2}(?:\\.\\d{2,4})?)';
  const sectionHeader = new RegExp('^SECTION\\s+' + number + '(?=\\s|[-–—:]|$)', 'i');
  const sectionFooter = new RegExp('^(?:SECTION\\s+)?' + number + '\\s*(?:[-–—]\\s*)?PAGE\\s+\\d+', 'i');
  const sectionKey = (value) => value.replace(/\s/g, '').replace(/^(\d{2})(\d{2})(\d{2})/, '$1 $2 $3');

  function identifySpecifications(pages, planPageCount) {
    let current;
    for (const page of pages) {
      const separate = planPageCount !== undefined && page.pageNumber > planPageCount;
      const lines = page.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const top = lines.slice(0, 10);
      const toc = top.some((line) => /^(?:TABLE OF CONTENTS|PROJECT MANUAL CONTENTS|SPECIFICATION INDEX)\b/i.test(line)) ||
        new Set(top.map((line) => line.match(sectionHeader)?.[1]).filter(Boolean)).size > 1;
      const footer = lines.slice(-6).find((line) => sectionFooter.test(line))?.match(sectionFooter);
      const headerIndex = toc ? -1 : top.findIndex((line) => sectionHeader.test(line) && !sectionFooter.test(line));
      const header = top[headerIndex]?.match(sectionHeader);
      if (toc || (!separate && !header && !footer && !top.some((line) => /^(?:PART\s+[123]\b|\d\.\d{1,2}\s+[A-Z]|END OF SECTION\b)/i.test(line)))) current = undefined;
      if (header || (footer && current?.number !== sectionKey(footer[1]))) {
        const match = header || footer;
        const inline = header ? top[headerIndex].slice(header[0].length).replace(/^[\s:–—-]+/, '') : '';
        const next = header ? top[headerIndex + 1] || '' : '';
        const title = inline || (/^[\p{L}][\p{L}\d &/,()'-]{4,85}$/u.test(next) && !/^(?:PART|SECTION|PAGE)\b/i.test(next) ? next : '');
        current = { number: sectionKey(match[1]), title };
      }
      if (!separate && !current) continue;
      page.specification = { number: current?.number || '', title: current?.title || '', heading: header?.[0] || '' };
    }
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

  root.HvacSpecReview = { identifySpecifications, compareRequirements };
})(globalThis);
