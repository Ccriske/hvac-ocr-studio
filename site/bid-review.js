(function (root) {
  'use strict';

  const mechanicalSheet = /^(?:M[A-Z]{0,2}|H[MV]?)[\s–—-]*\d/i;
  const mechanicalTitle = /\b(?:MECHANICAL|HVAC|HYDRONIC|DUCTWORK|CHILLED WATER|TERMINAL UNITS?|AIR HANDL(?:ER|ING)|VAV)\b/i;
  const sectionNumber = /\bSECTION\s+(23\s*\d{2}\s*\d{2}(?:\.\d{2})?)\b/i;
  const controls = /\b(?:BAS|BMS|DDC|EMCS|UMCS|BACNET|BUILDING (?:AUTOMATION|CONTROLS?|MANAGEMENT) SYSTEMS?|DIRECT DIGITAL CONTROLS?|(?:HVAC|MECHANICAL|TEMPERATURE|DDC|BAS) CONTROLS?|CONTROLS? (?:CONTRACTOR|SYSTEM|PANEL|WIR(?:E|ES|ING)|CABL(?:E|ES|ING)|POWER)|CONTROLS? (?:SCOPE|VENDOR|SUBCONTRACTOR)|EMCOR)\b/i;
  const action = /\b(?:SHALL|MUST|PROVIDE|FURNISH(?:ED)?|INSTALL(?:ED)?|SUPPL(?:Y|IED)|INCLUD(?:E|ED|ES)|REQUIR(?:E|ED|ES)|PERMIT(?:TED)?|ALLOW(?:ED)?|ACCEPTABLE|COORDINATE|VERIFY|CONNECT|INTEGRAT(?:E|ED|ION)|RESPONSIB(?:LE|ILITY)|REMOVE|DEMOLISH|REPLAC(?:E|ED)|REUS(?:E|ED)|BY (?:THE )?(?:OTHERS|OWNER|OEM|DIVISION|[\w -]{0,35}(?:CONTRACTOR|VENDOR)))\b/i;
  const specReference = /\b(?:DIV(?:ISION)?\.?\s*[-:]?\s*(?:23|25|26|27|28)|(?:SPEC(?:IFICATION)?\s+)?SECTION\s+(?:23|25|26|27|28)\s*\d{2}\s*\d{2}(?:\.\d{2,4})?)\b/i;
  const specAction = /\b(?:SEE|REFER TO|PER|IN ACCORDANCE WITH|AS SPECIFIED|COMPLY WITH|BY|UNDER|COORDINATE WITH)\b/i;
  const topics = [
    { title: 'Scope & trade responsibilities', label: 'Responsibility',
      pattern: /\b(?:[A-Z]+(?:[\s-]+[A-Z]+){0,3}\s+CONTRACTOR(?:'S)?\s+(?:IS\s+)?RESPONSIB(?:LE|ILITY)|RESPONSIB(?:LE|ILITY)|BY\s+(?:THE\s+)?(?:OTHERS|OWNER|OEM|(?:(?:[A-Z]+[\s-]+){0,4})(?:CONTRACTOR|VENDOR))|(?:BY|UNDER)\s+DIVISION\s+\d{2}|(?:OWNER|VENDOR|FACTORY)[-\s]+(?:FURNISHED|SUPPLIED|INSTALLED)|(?:FURNISHED|SUPPLIED|INSTALLED)\s+BY|EXCLUD(?:E|ED|ES)|NIC|NOT\s+IN\s+CONTRACT|(?:DEMOLISH|REMOVE|REUSE|REPLACE)\s+(?:ALL\s+)?EXISTING\s+(?:(?:BUILDING|HVAC)\s+)?(?:CONTROLS|BAS|DDC|BMS))\b/i },
    { title: 'Specification references', label: 'Specification', pattern: specReference },
    { title: 'Conduit & wiring', label: 'Conduit',
      pattern: /\b(?:EMT\s+CONDUITS?|RACEWAYS?|CONDUITS?|CONTROL\s+POWER|(?:CONTROL|LOW[\s-]+VOLTAGE|POWER|COMMUNICATIONS?)\s+(?:WIR(?:E|ES|ING)|CABL(?:E|ES|ING))|PLENUM[\s-]+RATED|JUNCTION\s+BOX(?:ES)?)\b/i },
    { title: 'Integration & interfaces', label: 'Integration',
      pattern: /\b(?:BACNET(?:[\s/-]+(?:IP|MS\/?TP))?|MODBUS|LONWORKS|(?:FACTORY|VENDOR)[-\s]+(?:CONTROLS?|GATEWAY)|GATEWAYS?|INTERLOCK(?:S|ED|ING)?|HARD[\s-]?WIRED|INTERFACE(?:S)?|INTEGRAT(?:E|ED|ION)|(?:CONNECT|CONNECTION)\s+TO\s+(?:A\s+)?(?:FUTURE|EXISTING)\s+SYSTEM|NETWORK\s+(?:DROPS?|SWITCHES?))\b/i },
    { title: 'Testing & closeout', label: 'Closeout',
      pattern: /\b(?:POINT[\s-]+TO[\s-]+POINT|FUNCTIONAL\s+(?:PERFORMANCE\s+)?TEST(?:S|ING)?|ACCEPTANCE\s+TEST(?:S|ING)?|COMMISSION(?:ING)?|TREND(?:ING|S| LOGS?)|GRAPHICS|OPERATOR\s+TRAINING|TRAINING|SUBMITTALS?|AS[\s-]+BUILTS?|WARRANT(?:Y|IES))\b/i }
  ];
  const specificationTopics = [
    { title: 'Submittals & documentation', label: 'Documents',
      pattern: /\b(?:SUBMITTALS?|SHOP DRAWINGS?|PRODUCT DATA|POINTS?\s+(?:LISTS?|SCHEDULES?)|RECORD DRAWINGS?|OPERATION AND MAINTENANCE|WIRING DIAGRAMS?|APPROVED EQUALS?)\b/i },
    { title: 'Products & installation', label: 'Products',
      pattern: /\b(?:CONTROLLERS?|SENSORS?|TRANSMITTERS?|ACTUATORS?|CONTROL VALVES?|DAMPER ACTUATORS?|CONTROL PANELS?|ENCLOSURES?|TRANSFORMERS?|MOUNTING|CALIBRAT(?:E|ION)|LICEN[CS]ES?)\b/i },
    { title: 'Sequences & operation', label: 'Operation',
      pattern: /\b(?:SEQUENCES? OF OPERATIONS?|SETPOINTS?|OVERRIDES?|ALARM(?:S|ING)?|OCCUPANCY SCHEDULES?|FAIL[\s-]+SAFE|FAIL\s+(?:OPEN|CLOSED)|DATA RETENTION|SAMPLING INTERVALS?)\b/i }
  ];
  const specDirective = /\b(?:SUBMIT|DEMONSTRATE|DOCUMENT|TRAIN|PERFORM|TEST|FIELD VERIFY|CALIBRATE|ADJUST|RECORD|LABEL|MOUNT|MAINTAIN|RETENTION)\b/i;

  function mechanicalSection(page) {
    if (page.sheets.length || page.categories.includes('sheet_index')) return '';
    const heading = page.text.slice(0, 700).match(sectionNumber);
    const footer = page.text.match(/\b(?:SECTION\s+)?(23\s*\d{2}\s*\d{2}(?:\.\d{2})?)\s*[-–—]?\s*PAGE\s+\d+/i);
    return (heading || footer)?.[1].replace(/^(23)\s*(\d{2})\s*(\d{2})/, '$1 $2 $3') || '';
  }

  function isMechanical(page, section) {
    const sheet = page.sheets[0];
    return sheet ? mechanicalSheet.test(sheet) : !!section || sectionNumber.test(page.text.slice(0, 700)) ||
      mechanicalTitle.test(page.inferredTitle);
  }

  function shortLabel(text, max = 51) {
    const clean = text.replace(/\s+/g, ' ').replace(/^[\s:·|–—-]+|[\s:·|–—-]+$/g, '');
    if (clean.length <= max) return clean;
    const cut = clean.slice(0, max - 1);
    const word = cut.lastIndexOf(' ');
    return (word > max / 2 ? cut.slice(0, word) : cut).replace(/[\s,;:–—-]+$/, '') + '…';
  }

  const byKind = {
    schematic: /\b(?:(?:CONTROLS?|DDC|BAS|WIRING)\s+)?(?:SCHEMATICS?|DIAGRAMS?)\b/gi,
    sequence: /\b(?:SEQUENCES? OF OPERATIONS?|CONTROLS? SEQUENCES?)\b/gi,
    points: /\bPOINTS? (?:LISTS?(?:\s+SCHEDULES?)?|SCHEDULES?)(?:\s+FOR(?:\s+(?:BAS|UNIT CONTROLLER))?)?\b/gi,
    schedule: /\bSCHEDULES?\b/gi,
    notes: /\b(?:CONTROLS?\s+)?(?:NOTES|LEGENDS?|ABBREVIATIONS)\b/gi
  };

  function bookmarkLabel(page, { kind, heading = '', section = '' } = {}) {
    const sheet = page.sheets[0] || '';
    const shortenTitle = (text) => {
      let title = text.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
      if (sheet && title.toUpperCase().startsWith(sheet.toUpperCase() + ' ')) title = title.slice(sheet.length);
      title = title.replace(/^MECHANICAL(?:\s+HVAC)?(?:\s+CONTROLS?)?(?=[\s:–—-]|$)\s*/i, '');
      title = title.replace(/^HVAC(?=[\s:–—-]|$)\s*/i, '');
      if (kind === 'sequence') title = title.replace(/^[A-Z]\s+(?=SEQUENCE OF OPERATION\b)/i, '');
      if (byKind[kind]) title = title.replace(byKind[kind], ' ');
      title = title.replace(/\bNOT TO SCALE\b/gi, '').replace(/\bVAVAHU\b/gi, 'VAV AHU')
        .replace(/\bPARALLEL FAN[- ]POWERED VAV TERMINAL UNIT\b/gi, 'VAV TERMINAL UNIT PFP')
        .replace(/\bWITH HOT WATER REHEAT\b/gi, 'HW RH').replace(/ [a-z]$/, '');
      if (kind && /^[\s:·|–—-]*[A-Z]\d{1,3}[\s:·|–—-]*$/i.test(title)) return '';
      return title.replace(/^[\s:·|–—-]+|[\s:·|–—-]+$/g, '').replace(/\s+/g, ' ');
    };
    if (section && !sheet) {
      const lines = page.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const header = lines.findIndex((line) => /^SECTION\s+23\s*\d{2}\s*\d{2}/i.test(line));
      const nextLine = header >= 0 && header < 8 ? lines[header + 1] || '' : '';
      const title = shortenTitle(page.inferredTitle);
      const description = title && !/^(?:SECTION\s|UNTITLED|UNIDENTIFIED)/i.test(title) ? title
        : /^[A-Z][A-Z0-9 /&-]{4,79}$/.test(nextLine) && !/^(?:PART|SECTION|PAGE)\b/.test(nextLine) ? nextLine : '';
      return shortLabel([section, description].filter(Boolean).join(' '));
    }
    let title = shortenTitle(heading) || shortenTitle(page.inferredTitle);
    if (/^(?:EQUIPMENT|CONTROLS?|DDC|BAS|DRAWING SHEET|UNIDENTIFIED SHEET|UNTITLED SHEET)$/i.test(title)) title = '';
    return shortLabel([sheet, title].filter(Boolean).join(' ')) || 'Source sheet';
  }

  function scanBidNotes(text, mechanical, detailed = false, previousContext = '') {
    const lines = text.replace(/\u00ad/g, '').split(/\r?\n|(?<=[.!?])\s+(?=[A-Z])/)
      .map((line) => line.replace(/\s+/g, ' ').trim());
    const seen = new Set();
    const notes = [];
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i]) continue;
      const continuation = [];
      for (let j = i + 1; j < Math.min(lines.length, i + (detailed ? 7 : 3)); j++) {
        const previous = continuation.at(-1) || lines[i];
        if (!lines[j] || /[.!?;]$/.test(previous) || /^(?:\d{1,3}[.)]\s|[A-Z][.)]\s|\d\.\d{2}\b|PART\s+[123]\b|END OF SECTION\b)/.test(lines[j])) break;
        continuation.push(lines[j]);
      }
      const joined = [lines[i], ...continuation].join(' ');
      const prior = i === 0 ? previousContext : '';
      const context = prior ? prior + ' ' + joined : joined;
      for (const { title, label, pattern } of (detailed ? [...topics, ...specificationTopics] : topics)) {
        const match = joined.match(pattern);
        if (!match) continue;
        const spec = label === 'Specification';
        const own = joined.match(controls);
        const mechanicalSpec = spec && /^(?:23|25)$/.test(match[0].match(/\d{2}/)?.[0]);
        const obligation = action.test(context) || (detailed && specDirective.test(context));
        if (spec ? !specAction.test(context) && !(mechanicalSpec && own && obligation) : !obligation) continue;
        if (!own && !mechanical && !mechanicalSpec && !controls.test(prior)) continue;
        if (spec && !own && !mechanicalSpec && /\b(?:LIGHTING|RECEPTACLES?|FIRE ALARM)\b/i.test(joined)) continue;
        if (!prior && match.index >= lines[i].length && (!own || own.index >= lines[i].length)) continue;
        if (!own && label === 'Conduit' && /\b(?:FIRE ALARM|LIGHTING|RECEPTACLES?|UTILIT(?:Y|IES))\b/i.test(joined)) continue;
        if (!own && label === 'Responsibility' && /^NIC$/i.test(match[0])) continue;
        let offset = match.index;
        let line = i;
        while (offset > lines[line].length && line < i + continuation.length) {
          offset -= lines[line].length + 1;
          line++;
        }
        const key = title + '|' + line + '|' + offset;
        const center = Math.min(match.index, own?.index ?? match.index);
        const textStart = center > 100 ? Math.max(0, center - 60) : 0;
        const excerpt = joined.slice(textStart, Math.max(match.index + match[0].length + 90, textStart + 170)).trim();
        const dedup = title + '|' + excerpt.toUpperCase();
        if (seen.has(dedup) || seen.has(key)) continue;
        seen.add(dedup);
        seen.add(key);
        notes.push({ title, label, phrase: match[0], excerpt, ...(prior ? { previousContext: prior } : {}) });
      }
    }
    return notes;
  }

  root.HvacBidReview = {
    mechanicalSection, isMechanical, shortLabel, bookmarkLabel, scanBidNotes,
    topicTitles: topics.map(({ title }) => title),
    hasControlsContext: (text) => controls.test(text)
  };
})(globalThis);
