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
  const topArticle = /^[123]\.\d{1,3}(?:\s+(.*)|$)/i;
  const articleCode = /^([123]\.\d{1,3}(?:\.\d+)*)(?:\s|$)/;
  const backgroundTitle = /^(?:DEFINITIONS|ABBREVIATIONS|ACRONYMS|REFERENCES|RELATED DOCUMENTS)\b/i;

  function referenceLines(lines, blocked = false) {
    const retained = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      const article = line.match(topArticle);
      if (article) {
        const next = lines.slice(i + 1, i + 4).find((candidate) => candidate.trim())?.trim() || '';
        blocked = backgroundTitle.test(article[1] || next);
      } else if (/^PART\s+[123]\b/i.test(line) || (sectionAt(line) && !sectionFooter.test(line))) {
        blocked = false;
      }
      if (!blocked) retained.push(lines[i]);
    }
    return { retained, blocked };
  }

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
      const startsInReferences = Boolean(current?.references);
      const continuedArticle = current?.article || '';
      if (current) {
        current.references = referenceLines(lines, startsInReferences).blocked;
        for (const line of lines) {
          if (partHeading.test(line)) current.article = '';
          else if (articleCode.test(line)) current.article = line.match(articleCode)[1];
        }
      }
      page.specification = {
        number: current?.number || '', title: current?.title || '', heading: header?.[0] || '',
        part: current?.part || parts.at(-1) || '', partHeadings: parts, startsInReferences, continuedArticle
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

  const controlsSubject = /\b(?:BAS|BMS|DDC|EMCS|UMCS|HVAC CONTROLS?|TEMPERATURE CONTROLS?|DIRECT DIGITAL CONTROLS?|BUILDING (?:AUTOMATION|MANAGEMENT|CONTROL) SYSTEMS?|(?:CONTROLS?|AUTOMATION) (?:CONTRACTOR|SUBCONTRACTOR|VENDOR))\b/i;
  const hvacEquipment = /\b(?:HVAC|AHUS?|RTUS?|VAVS?|DOAS|HEAT PUMPS?|CHILLERS?|BOILERS?|AIR HANDL(?:ERS?|ING)|ROOFTOP UNITS?)\b/i;
  const specifiedValue = /^(?:(?:WARRANTY|TRAINING|TREND INTERVAL|LOGGING INTERVAL)\s*:\s*\d+|(?:BAS )?(?:NETWORK )?PROTOCOL\s*:\s*(?:BACNET|MODBUS|LONWORKS))\b/i;
  const unrelatedTrade = /\b(?:LIGHTING CONTROLS?|ACCESS CONTROLS?|SECURITY SYSTEMS?|FIRE ALARM|SPRINKLERS?|WELDING|INSULAT(?:E|ION)|PAINT(?:ING)?|DUCT LEAKAGE|PRESSURE TEST(?:ING)? OF PIPING)\b/i;
  const obligation = /\b(?:SHALL|MUST|IMPLEMENT|REQUIRE[DS]?|ONLY|PERMIT(?:TED)?|PROHIBIT(?:ED)?|PROVIDE|FURNISH|INSTALL|SUPPLY|WIRE|TERMINATE|CONNECT|INTEGRATE|INTERLOCK|HARD[\s-]?WIRE|COORDINATE|SUBMIT|DELIVER|PERFORM|DEMONSTRATE|TEST|CALIBRATE|VERIFY|DOCUMENT|TRAIN|TREND|RETAIN|PROGRAM|CONFIGURE|MAINTAIN|REPLACE|REMOVE|REUSE|INCLUDE|RESPONSIBLE|BY (?:THE )?(?:OWNER|OTHERS|[A-Z][A-Z -]{0,32}(?:CONTRACTOR|VENDOR)))\b/i;
  const referenceOnly = /^(?:(?:SEE|REFER TO|COMPLY WITH|IN ACCORDANCE WITH)\s+(?:DIVISION|DIV\.?|SECTION)\b|RELATED (?:DOCUMENTS|SECTIONS)\b)/i;
  const article = /^(?:\d\.\d{1,2}(?:\.\d+)*\s+|PART\s+[123]\b)/i;
  const listItem = /^(?:[A-Z]|\d{1,3})[.)]\s+/i;
  // Only requirements that change the controls price: who carries the scope, whose
  // product, how it is wired, what it ties into, and the closeout deliverables.
  // Product descriptions, sequences, setpoints and routine submittals stay in the PDF.
  const rules = [
    { title: 'Scope & responsibility', label: 'Responsibility',
      pattern: /\b(?:FURNISH(?:ED)?(?:\s+AND\s+INSTALL(?:ED)?)?\s+BY|INSTALL(?:ED)?\s+BY|(?:BY|UNDER)\s+(?:THE\s+)?(?:OWNER|OTHERS|DIV(?:ISION)?\.?\s+\d+|(?:[A-Z]+[-\s]+){0,4}(?:CONTRACTOR|VENDOR))|(?:FACTORY|OWNER|VENDOR)[-\s]+(?:FURNISHED|WIRED|INSTALLED|MOUNTED)|RESPONSIB(?:LE|ILITY)|NOT IN CONTRACT|EXCLU(?:DE[DS]?|SIONS?)|DEMOLISH(?:ED)?|REMOVED?\s+AND\s+REPLACED?|REUSED?)\b/i },
    { title: 'Manufacturers', label: 'Manufacturers', standalone: true,
      pattern: /\b(?:(?:ACCEPTABLE|APPROVED)\s+(?:CONTROLS?\s+)?(?:MANUFACTURERS?|VENDORS?|CONTRACTORS?)|SOLE[\s-]+SOURCE|BASIS[\s-]+OF[\s-]+DESIGN|NO\s+SUBSTITUTIONS|MATCH\s+(?:THE\s+)?EXISTING)\b/i },
    { title: 'Wiring, conduit & power', label: 'Wiring',
      pattern: /\b(?:EMT|RACEWAYS?|CONDUITS?|PLENUM[\s-]+RATED|CONTROL POWER|DEDICATED CIRCUITS?)\b/i },
    { title: 'Integration & network', label: 'Integration',
      pattern: /\b(?:BACNET(?:[\s/-]+(?:IP|MS\/?TP))?|MODBUS(?:\s+(?:TCP|RTU))?|LONWORKS|GATEWAYS?|INTERLOCK(?:S|ED|ING)?|HARD[\s-]?WIRED|INTEGRAT(?:E[DS]?|ION)|NETWORK\s+(?:DROPS?|SWITCHES?)|EXISTING FRONT END|UMCS|NIAGARA|CYBERSECURITY|(?:CONNECT|TIE)\b[^.;]{0,38}\b(?:TO|INTO)\s+(?:THE\s+)?(?:BAS|BMS|DDC))\b/i },
    { title: 'Testing, training & warranty', label: 'Closeout',
      pattern: /\b(?:POINT[\s-]+TO[\s-]+POINT|FUNCTIONAL (?:PERFORMANCE )?TEST(?:S|ING)?|ACCEPTANCE TEST(?:S|ING)?|SEASONAL TEST(?:S|ING)?|PERFORMANCE VERIFICATION TEST(?:S|ING)?|START[\s-]?UP TEST(?:S|ING)?|COMMISSIONING|(?:OPERATOR\s+)?TRAINING|WARRANT(?:Y|IES)|WARRANT|(?:SERVICE|SUPPORT) AGREEMENTS?|SOFTWARE LICEN[CS](?:ES?|ING)|(?:CUSTOM|DYNAMIC)\s+GRAPHICS|(?:TREND|LOGGING)\s+INTERVALS?|TREND LOGS?)\b/i }
  ];
  const skippedArticle = /^\d\.\d{1,2}\s+(?:[A-Z]+\s+)?(?:SUBMITTALS?|DEFINITIONS|REFERENCES|QUALITY ASSURANCE|DELIVERY|STORAGE|PROJECT CONDITIONS)\b/i;

  // Keep estimate requirements independent. A control term in one paragraph
  // must not cause a neighboring trade's requirement to inherit BAS scope.
  function specificationClauses(text) {
    const blocks = [];
    let block = '';
    for (const raw of text.replace(/\u00ad/g, '').split(/\r?\n/)) {
      const line = raw.trim().replace(/\s+/g, ' ');
      if (!line || sectionAt(line) || sectionFooter.test(line) || /^END OF SECTION\b/i.test(line)) {
        if (block) blocks.push(block);
        block = '';
        continue;
      }
      if (block && (article.test(line) || listItem.test(line) || /[.!?;:]$/.test(block))) {
        blocks.push(block);
        block = '';
      }
      if (article.test(line)) {
        blocks.push(line);
        continue;
      }
      block += (block ? ' ' : '') + line;
    }
    if (block) blocks.push(block);
    return blocks.flatMap((item) => {
      const prefix = item.match(listItem)?.[0] || '';
      return item.slice(prefix.length).split(/(?<=[.!?;])\s+(?=[A-Z])/i)
        .map((wording, index) => ({ wording, item: Boolean(prefix) && index === 0 }));
    });
  }

  function scanControlsSpecification(page, previousContext = '') {
    const { number, title } = page.specification;
    const core = /^(?:23 09(?: |$)|25 )/.test(number) && (!title || controlsSubject.test(title) ||
      /\b(?:CONTROLS?|CONTROL SYSTEMS?|AUTOMATION|SEQUENCE OF OPERATIONS|INSTRUMENTATION)\b/i.test(title));
    const notes = [];
    const seen = new Set();
    let leadIn = '';
    let articleContext = '';
    let articleRule;
    let skipped = false;
    let articleNumber = page.specification.continuedArticle || '';
    const { retained } = referenceLines(page.text.split(/\r?\n/), page.specification.startsInReferences);
    const clauses = specificationClauses(retained.join('\n'));
    for (const [index, { wording, item }] of clauses.entries()) {
      if (article.test(wording)) {
        leadIn = '';
        articleContext = controlsSubject.test(wording) ? wording : '';
        articleRule = rules.find(({ pattern }) => pattern.test(wording));
        articleNumber = wording.match(articleCode)?.[1] || '';
        if (/^\d\.\d/.test(wording)) skipped = skippedArticle.test(wording);
        else if (/^PART\b/i.test(wording)) skipped = false;
        continue;
      }
      if (skipped) continue;
      if (wording.endsWith(':')) {
        leadIn = controlsSubject.test(wording) || (core && obligation.test(wording)) ? wording : '';
        continue;
      }
      const prior = index === 0 && !item ? previousContext : '';
      const localControls = controlsSubject.test(wording) ||
        (!unrelatedTrade.test(wording) && hvacEquipment.test(title + ' ' + wording) &&
          /\b(?:BACNET|MODBUS|PROVIDE (?:A |AN )?CONTROLS? INTERFACE)\b/i.test(wording)) ||
        (hvacEquipment.test(wording) && /\b(?:INTERLOCK|HARD[\s-]?WIRE)\b/i.test(wording));
      const inherited = (item && leadIn) || prior || articleContext;
      if (!item) leadIn = '';
      const measured = articleRule?.label === 'Closeout' && /\b\d+(?:\.\d+)?\s*[- ]?\s*(?:YEARS?|MONTHS?|WEEKS?|DAYS?|HOURS?|SESSIONS?)\b/i.test(wording);
      if ((!core && !localControls && !controlsSubject.test(inherited)) ||
          (!localControls && unrelatedTrade.test(wording)) || referenceOnly.test(wording)) continue;
      const match = rules.find(({ pattern }) => pattern.test(wording)) || (measured ? articleRule : null);
      if (!match || (!match.standalone && !obligation.test(inherited + ' ' + wording) && !specifiedValue.test(wording) && !measured)) continue;
      const keyword = wording.match(match.pattern)?.[0] || match.label;
      const amount = wording.match(/\b\d+(?:\.\d+)?\s*[- ]?\s*(?:YEARS?|MONTHS?|WEEKS?|DAYS?|HOURS?|MINUTES?|SECONDS?|SESSIONS?)\b/i)?.[0];
      // One bookmark per wiring, integration or closeout requirement in a section:
      // repeated BACnet or conduit statements add nothing to the estimate.
      // Each scope or manufacturer statement is distinct, so those keep every sentence.
      const key = match.label === 'Responsibility' || match.label === 'Manufacturers'
        ? match.label + '|' + wording.toUpperCase().replace(/[.;]$/, '')
        : [match.label, keyword.toUpperCase().replace(/[\s/-]+/g, ' '), amount?.toUpperCase().replace(/\s+/g, '')].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const detail = amount && !keyword.includes(amount) ? keyword + ' · ' + amount : keyword;
      // Scope and manufacturer bookmarks name the item, since the keyword alone repeats.
      const subject = wording.replace(/^(?:THE\s+)/i, '').replace(/\s+SHALL(?:\s+BE)?\b/i, '').replace(/[.;:]$/, '');
      const bookmark = [articleNumber, match.label === 'Responsibility' || match.label === 'Manufacturers' ? subject : detail]
        .filter(Boolean).join(' · ');
      const phrase = wording.length <= 150 ? wording : wording.match(match.pattern)?.[0] || wording.slice(0, 120).replace(/\s+\S*$/, '');
      notes.push({ title: match.title, label: match.label, key, bookmark, phrase, excerpt: wording, ...(prior ? { previousContext: prior } : {}) });
    }
    return notes;
  }

  const bas = '(?:BAS|DDC|BUILDING AUTOMATION(?: SYSTEM)?|DIRECT DIGITAL CONTROL(?: SYSTEM)?)';
  const wiringSubject = '(?:WIR(?:E|ES|ING)|CABL(?:E|ES|ING))';
  const wiring = new RegExp('\\b' + bas + '\\s+(?:CONTROL\\s+)?' + wiringSubject + '\\b', 'i');
  const controlWiring = new RegExp('\\bCONTROL\\s+' + wiringSubject + '\\b', 'i');
  const network = new RegExp('\\b' + bas + '\\s+(?:COMMUNICATIONS?\\s+)?(?:NETWORK|PROTOCOL)\\b', 'i');
  const trends = new RegExp('\\b' + bas + '\\s+TREND(?:ING|\\s+LOGS?)?\\b', 'i');
  const conditional = /\b(?:EXCEPT|UNLESS|IF|WHERE|WITHIN|OUTDOORS?|ABOVE|BELOW|MECHANICAL ROOMS?|PLENUMS?|BACKBONE|FIELD BUS|FIELDBUS|SUBNETWORK|SEGMENT|EACH POINT|SELECTED POINTS)\b/i;
  const directive = /\b(?:SHALL|MUST|MAY|REQUIRED|PERMITTED|INSTALL|PROVIDE|USE)\b/i;
  const controlsTopic = new RegExp('\\b' + bas + '\\b|\\b(?:TEMPERATURE\\s+)?CONTROLS?\\s+(?:SYSTEM|CONTRACTOR|SUBCONTRACTOR|WORK)\\b', 'i');
  const numberWords = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, EIGHT: 8, TEN: 10, TWELVE: 12, SIXTEEN: 16,
    TWENTY: 20, 'TWENTY-FOUR': 24, THIRTY: 30, 'THIRTY-TWO': 32, FORTY: 40, EIGHTY: 80 };
  // The lookbehind keeps 1.5 or forty-eight from matching as 5 or eight.
  const amount = '(?<![\\w.,-])(\\d+|' + Object.keys(numberWords).join('|') + ')(?:\\s*\\((\\d+)\\))?\\s*[- ]?\\s*';
  const count = (word, digits) => Number(digits || numberWords[word.toUpperCase()] || word);
  // Exclusions for open-ended or split values that cannot be compared one to one.
  const openEnded = /\b(?:AT LEAST|AT MOST|MINIMUM|MAXIMUM|NOT LESS|UP TO|OR|EACH|PER|ADDITIONAL|EXTENDED)\b/i;
  const manufacturers = [
    ['Johnson Controls', /\b(?:JOHNSON CONTROLS(?: INC\.?)?|JCI|METASYS)\b/i],
    ['Siemens', /\bSIEMENS\b/i],
    ['Honeywell', /\bHONEYWELL\b/i],
    ['Trane', /\bTRANE\b/i],
    ['Schneider Electric', /\b(?:SCHNEIDER(?: ELECTRIC)?|ANDOVER)\b/i],
    ['Automated Logic', /\b(?:AUTOMATED LOGIC|ALC)\b/i],
    ['Distech', /\bDISTECH\b/i],
    ['Alerton', /\bALERTON\b/i],
    ['Delta Controls', /\bDELTA CONTROLS\b/i],
    ['KMC', /\bKMC\b/i],
    ['Reliable Controls', /\bRELIABLE CONTROLS\b/i]
  ];
  const manufacturerList = /\b(?:ACCEPTABLE|APPROVED|QUALIFIED)\s+(?:BAS\s+|DDC\s+|CONTROLS?\s+(?:SYSTEM\s+)?)?MANUFACTURERS?\b|\bMANUFACTURERS?\s+(?:SHALL\s+BE|ARE|IS|LIMITED TO)\b/i;
  const controlPower = /\b(?:CONTROL\s+POWER|120\s*V(?:AC)?\s+(?:POWER|CIRCUITS?)\s+(?:FOR|TO)\s+(?:ALL\s+)?(?:BAS|DDC|CONTROLS?)\b|POWER\s+(?:FOR|TO)\s+(?:ALL\s+)?(?:BAS|DDC|CONTROLS?)\s+(?:PANELS?|CONTROLLERS?|DEVICES?))/i;
  const powerParty = /\b(?:BY|UNDER|FURNISHED|PROVIDED|RESPONSIBILITY\s+OF)\s+(?:THE\s+)?(DIVISION\s*(2[3-6])|DIV\.?\s*(2[3-6])|(ELECTRICAL|MECHANICAL|TEMPERATURE\s+CONTROLS?|CONTROLS?|BAS)\s+(?:SUB)?CONTRACTOR)\b/gi;

  const openManufacturers = /\b(?:APPROVED EQUAL|OR EQUAL|EQUIVALENT|BASIS OF DESIGN|SUBSTITUTIONS?)\b/i;
  const listHeading = new RegExp(manufacturerList.source + '|\\bMANUFACTURERS?\\s*:', 'i');
  const listMarker = /^(?:\d+|[A-Z])[.)]$/;
  const namedManufacturers = (clause) =>
    manufacturers.map(([name, pattern]) => [name, clause.match(pattern)]).filter(([, match]) => match);

  function manufacturerFact(clause, controlsContext) {
    if (!manufacturerList.test(clause) || (!controlsContext && !controlsTopic.test(clause)) ||
        openManufacturers.test(clause)) return null;
    const found = namedManufacturers(clause);
    if (!found.length) return null;
    const value = found.map(([name]) => name).sort().join(', ');
    return { kind: 'manufacturer', value, phrase: found[0][1][0], excerpt: clause };
  }

  // Collects "Acceptable manufacturers:" followed by numbered or lettered items.
  // An unrecognized maker or "approved equal" item drops the list, since the set would be incomplete.
  function manufacturerLists(clauses, controlsContext) {
    const facts = [];
    let list = null;
    let afterMarker = false;
    const flush = () => {
      if (list?.names.size) {
        facts.push({ kind: 'manufacturer', value: [...list.names].sort().join(', '), phrase: list.phrase, excerpt: list.excerpt.join(' ') });
      }
      list = null;
    };
    for (const clause of clauses) {
      if (listMarker.test(clause)) { afterMarker = true; continue; }
      const item = afterMarker;
      afterMarker = false;
      if (list && item) {
        const found = namedManufacturers(clause);
        if (openManufacturers.test(clause)) list = null;
        else if (found.length) {
          found.forEach(([name]) => list.names.add(name));
          list.excerpt.push(clause);
          continue;
        } else if (clause.length < 60 && !directive.test(clause)) list = null;
      }
      flush();
      if (/:\W*$/.test(clause) && listHeading.test(clause) && !namedManufacturers(clause).length &&
          !openManufacturers.test(clause) && (controlsContext || controlsTopic.test(clause))) {
        list = { names: new Set(), phrase: clause.match(listHeading)[0], excerpt: [clause] };
      }
    }
    flush();
    return facts;
  }

  function requirements(text, controlsContext) {
    const clauses = text.replace(/\r?\n\s*(?=(?:\d+\.\d+(?:\s|$)|[A-Z][.)]\s|\d+[.)]\s|PART\s+[123]\b))/g, '; ')
      .replace(/\s+/g, ' ').split(/(?<=[.!?;])\s+/);
    const facts = manufacturerLists(clauses, controlsContext);
    for (const clause of clauses) {
      // Acceptable-manufacturer lists are often written without a directive verb.
      const listed = clause.length <= 420 && !conditional.test(clause) && manufacturerFact(clause, controlsContext);
      if (listed) facts.push(listed);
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
      const controlsClause = controlsContext || controlsTopic.test(clause);
      if (controlsClause && /\bWARRANT(?:Y|IES|ED|S)?\b/i.test(clause) && !openEnded.test(clause)) {
        const periods = [...clause.matchAll(new RegExp('\\b' + amount + '(YEARS?|MONTHS?)\\b', 'gi'))];
        if (periods.length === 1) {
          const [phrase, word, digits, unit] = periods[0];
          const months = count(word, digits) * (unit.toUpperCase().startsWith('YEAR') ? 12 : 1);
          if (months > 0) facts.push({ kind: 'warranty', value: months, phrase, excerpt: clause });
        }
      }
      if (controlsClause && /\bTRAINING\b/i.test(clause) && !openEnded.test(clause) && !/\bSESSIONS?\b/i.test(clause)) {
        const hours = [...clause.matchAll(new RegExp('\\b' + amount + '(?:HOURS?|HRS?\\.?)(?=\\W|$)', 'gi'))];
        if (hours.length === 1) {
          const [phrase, word, digits] = hours[0];
          const value = count(word, digits);
          if (value > 0) facts.push({ kind: 'training', value, phrase, excerpt: clause });
        }
      }
      if (controlPower.test(clause)) {
        const parties = [...clause.matchAll(powerParty)];
        const sides = new Set(parties.map(([, , division, div, trade]) => {
          const number = division || div;
          return number ? (number === '26' ? 'Electrical' : 'Mechanical / controls')
            : /^ELECTRICAL/i.test(trade) ? 'Electrical' : 'Mechanical / controls';
        }));
        if (sides.size === 1 && !/\b(?:NOT|OR|EITHER)\b/i.test(clause)) {
          const [value] = sides;
          facts.push({ kind: 'power', value: 'By ' + value.toLowerCase(), phrase: parties[0][0], excerpt: clause });
        }
      }
    }
    return facts;
  }

  const labels = {
    wiring: 'BAS wiring in conduit', protocol: 'BAS network protocol', trend: 'BAS trend interval',
    manufacturer: 'BAS manufacturers', power: 'Control power responsibility',
    warranty: 'Controls warranty period', training: 'Controls training hours'
  };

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

  root.HvacSpecReview = { ruleTitles: rules.map(({ title }) => title), documentRole, identifySpecifications, precedingRequirement, scanControlsSpecification, compareRequirements };
})(globalThis);
