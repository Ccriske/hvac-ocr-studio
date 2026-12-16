(function (root) {
  'use strict';

  const mechanicalSheet = /^(?:M[A-Z]{0,2}|H[MV]?)[\s–—-]*\d/i;
  const mechanicalTitle = /\b(?:MECHANICAL|HVAC|HYDRONIC|DUCTWORK|CHILLED WATER|TERMINAL UNITS?|AIR HANDL(?:ER|ING)|VAV)\b/i;
  const sectionNumber = /\bSECTION\s+(23\s*\d{2}\s*\d{2}(?:\.\d{2})?)\b/i;
  const controls = /\b(?:BAS|BMS|DDC|EMCS|UMCS|BACNET|BUILDING (?:AUTOMATION|CONTROLS?|MANAGEMENT) SYSTEMS?|DIRECT DIGITAL CONTROLS?|(?:HVAC|MECHANICAL|TEMPERATURE|DDC|BAS) CONTROLS?|CONTROLS? (?:CONTRACTOR|SYSTEM|PANEL|WIR(?:E|ES|ING)|CABL(?:E|ES|ING)|POWER)|CONTROLS? (?:SCOPE|VENDOR|SUBCONTRACTOR)|EMCOR)\b/i;
  const action = /\b(?:SHALL|MUST|PROVIDE|SUBMIT|FURNISH(?:ED)?|INSTALL(?:ED)?|SUPPL(?:Y|IED)|INCLUD(?:E|ED|ES)|REQUIR(?:E|ED|ES)|PERMIT(?:TED)?|ALLOW(?:ED)?|ACCEPTABLE|COORDINATE|VERIFY|CONNECT|INTEGRAT(?:E|ED|ION)|RESPONSIB(?:LE|ILITY)|REMOVE|DEMOLISH|REPLAC(?:E|ED)|REUS(?:E|ED)|BY (?:THE )?(?:OTHERS|OWNER|OEM|DIVISION|[\w -]{0,35}(?:CONTRACTOR|VENDOR)))\b/i;
  // Items whose furnish/install/wire split changes the controls price.
  const controlsItem = /\b(?:CONTROLS?|WIR(?:E|ES|ING)|CONDUITS?|CONTROL POWER|THERMOSTATS?|SENSORS?|DAMPERS?|ACTUATORS?|VALVES?|VFDS?|VARIABLE FREQUENCY DRIVES?|STARTERS?|SMOKE DETECTORS?|PNEUMATIC|NETWORK|GATEWAYS?|INTERLOCK(?:S|ED)?|METERS?)\b/i;
  // Plan notes that change the controls price. "See Section…" references and general
  // trade notes stay on the sheet; the specification bookmarks cover the spec itself.
  const topics = [
    { title: 'Scope & trade responsibilities', label: 'Responsibility',
      pattern: /\b(?:[A-Z]+(?:[\s-]+[A-Z]+){0,3}\s+CONTRACTOR(?:'S)?\s+(?:IS\s+)?RESPONSIB(?:LE|ILITY)|RESPONSIB(?:LE|ILITY)|BY\s+(?:THE\s+)?(?:OTHERS|OWNER|OEM|(?:(?:[A-Z]+[\s-]+){0,4})(?:CONTRACTOR|VENDOR))|(?:BY|UNDER)\s+DIVISION\s+\d{2}|(?:OWNER|VENDOR|FACTORY)[-\s]+(?:FURNISHED|SUPPLIED|INSTALLED)|(?:FURNISHED|SUPPLIED|INSTALLED|WIRED)\s+BY|EXCLUD(?:E|ED|ES)|NIC|NOT\s+IN\s+CONTRACT|(?:DEMOLISH|REMOVE|REUSE|REPLACE)\s+(?:ALL\s+)?EXISTING\b(?:\s+\w+){0,3})\b/i },
    { title: 'Conduit & wiring', label: 'Conduit',
      pattern: /\b(?:EMT\s+CONDUITS?|RACEWAYS?|CONDUITS?|CONTROL\s+POWER|DEDICATED\s+CIRCUITS?|(?:CONTROL|LOW[\s-]+VOLTAGE|COMMUNICATIONS?)\s+(?:WIR(?:E|ES|ING)|CABL(?:E|ES|ING))|PLENUM[\s-]+RATED)\b/i },
    { title: 'Integration & interfaces', label: 'Integration',
      pattern: /\b(?:BACNET(?:[\s/-]+(?:IP|MS\/?TP))?|MODBUS|LONWORKS|(?:FACTORY|VENDOR)[-\s]+(?:CONTROLS?|GATEWAY)|GATEWAYS?|INTERLOCK(?:S|ED|ING)?|HARD[\s-]?WIRED|INTEGRAT(?:E|ED|ION)|(?:EXISTING|FUTURE)\s+(?:\w+\s+){0,3}FRONT\s+END|UMCS|NIAGARA|NETWORK\s+(?:DROPS?|SWITCHES?))\b/i },
    { title: 'Testing & closeout', label: 'Closeout',
      pattern: /\b(?:POINT[\s-]+TO[\s-]+POINT|FUNCTIONAL\s+(?:PERFORMANCE\s+)?TEST(?:S|ING)?|ACCEPTANCE\s+TEST(?:S|ING)?|PERFORMANCE\s+VERIFICATION\s+TEST(?:S|ING)?|COMMISSIONING|TREND(?:ING| LOGS?)|GRAPHICS|(?:OPERATOR\s+)?TRAINING|WARRANT(?:Y|IES))\b/i }
  ];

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
      title = title.replace(/^MECHANICAL(?:\s*(?:&|AND)\s*PLUMBING)?(?:\s+HVAC)?(?:\s+CONTROLS?)?(?=[\s:–—-]|$)\s*/i, '');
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

  function scanBidNotes(text, mechanical, controlsSheet = false) {
    const lines = text.replace(/­/g, '').split(/\r?\n|(?<=[.!?])\s+(?=[A-Z])/)
      .map((line) => line.replace(/\s+/g, ' ').trim());
    const seen = new Set();
    const notes = [];
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i]) continue;
      const continuation = [];
      for (let j = i + 1; j < Math.min(lines.length, i + 3); j++) {
        const previous = continuation.at(-1) || lines[i];
        if (!lines[j] || /[.!?;]$/.test(previous) || /^\d{1,3}[.)]\s/.test(lines[j])) break;
        continuation.push(lines[j]);
      }
      const joined = [lines[i], ...continuation].join(' ');
      const own = joined.match(controls) || (controlsSheet ? { index: 0 } : null);
      // One topic per note: the first that applies, in estimating priority.
      for (const { title, label, pattern } of topics) {
        const match = joined.match(pattern);
        if (!match || (label !== 'Integration' && !action.test(joined))) continue;
        if (!own && !mechanical) continue;
        if (match.index >= lines[i].length && (!own || own.index >= lines[i].length)) continue;
        // A bare "conduit" in a general mechanical note is about piping and ductwork coordination.
        if (!own && label === 'Conduit' && /^(?:CONDUITS?|RACEWAYS?)$/i.test(match[0])) continue;
        if (!own && label === 'Conduit' && /\b(?:FIRE ALARM|LIGHTING|RECEPTACLES?|UTILIT(?:Y|IES)|BRANCH CIRCUITS?)\b/i.test(joined)) continue;
        if (!own && label === 'Responsibility' && (/^NIC$/i.test(match[0]) || !controlsItem.test(joined))) continue;
        if (!own && label === 'Closeout') continue;
        // A bare schedule column such as "INTERLOCK" is a heading, not a note: without an action
        // word, an integration note has to name controls or a piece of equipment.
        if (label === 'Integration' && !action.test(lines[i]) && !lines[i].match(controls) && !/\b[A-Z]{1,5}-\d/.test(lines[i])) continue;
        const sentence = (joined.split(/(?<=[.;])\s+/).find((part) => part.includes(match[0])) || joined)
          .replace(/^\d{1,3}[.)]\s*/, '').replace(/\s+SHALL(?:\s+BE)?\b/i, '').replace(/[.;:]$/, '');
        // Each scope statement is distinct; other topics need one bookmark per keyword on a sheet.
        const key = label === 'Responsibility' ? label + '|' + sentence.toUpperCase()
          : label + '|' + match[0].toUpperCase().replace(/[\s/-]+/g, ' ');
        if (seen.has(key)) break;
        seen.add(key);
        const center = Math.min(match.index, own?.index ?? match.index);
        const textStart = center > 100 ? Math.max(0, center - 60) : 0;
        const excerpt = joined.slice(textStart, Math.max(match.index + match[0].length + 90, textStart + 170)).trim();
        notes.push({ title, label, phrase: match[0], excerpt, bookmark: label === 'Responsibility' ? sentence : match[0] });
        break;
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
