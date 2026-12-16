(function (root) {
  'use strict';

  // The words estimators search for in every plan and spec set. Each term is matched tightly
  // (whole words, with the usual spellings) so "lock" never finds block or clock. Words that
  // turn up in every trade's notes are only reported where controls work is in play: mechanical
  // sheets, Division 23 and 25 sections, controls pages, or a line that names the BAS.
  const terms = [
    { term: 'UPS', anywhere: true,
      pattern: /(?<!\b(?:PICK|BACK|SET|START|MAKE|MOCK|PUSH|CHECK|FOLLOW|CLEAN|ROLL|TOUCH|HOOK|LINE|MARK|WARM)[\s-]?)\bUPS\b|\bUNINTERRUPT(?:IBLE|ED)\s+POWER(?:\s+SUPPL(?:Y|IES))?\b/i,
      // "ups" in running text is the English word; the power supply is always written UPS.
      skip: (found) => /^ups$/i.test(found) && found !== 'UPS' },
    { term: 'Lock',
      pattern: /(?<!\b(?:PITTSBURGH|SNAP|BUTTON|AIR|VAPOR|TWIST|SEAM|SLIP)[\s-]?)\bLOCK(?:S|ED|ING|ABLE)?\b(?![\s-]*(?:NUTS?|WASHERS?|SEAMS?|QUADRANTS?|ROTOR|OUT\b|-?FORMED))/i },
    { term: 'Enclosure', pattern: /\bENCLOSURES?\b/i },
    { term: 'NEMA', pattern: /\bNEMA\b(?![\s-]*(?:\d{1,2}-\d{1,2}[RP]\b|PREMIUM|DESIGN\b|MG\s*-?\s*1|STANDARDS?\b))/i },
    { term: 'Conduit', pattern: /\b(?:CONDUITS?|RACEWAYS?)\b/i },
    { term: 'Rigid / EMT',
      pattern: /\bEMT\b|\b(?:RMC|IMC|GRC)\b|\bRIGID\s+(?:(?:GALVANIZED|STEEL|METAL|METALLIC|ALUMINUM|PVC|NONMETALLIC)\s+){0,2}(?:CONDUITS?|RACEWAYS?)\b|\bELECTRICAL\s+METALLIC\s+TUBING\b/i },
    { term: 'CO2', anywhere: true, pattern: /\b(?:CO2|CARBON\s+DIOXIDE)\b|\bCO₂(?![\w₀-₉])/i },
    { term: 'Pressure independent valve', anywhere: true,
      pattern: /\bPRESSURE[\s-]+INDEPENDENT\b|\bPI(?:B)?CVS?\b/i },
    { term: 'Explosion-proof', anywhere: true,
      pattern: /\bEXPLOSION[\s-]*PROOF\b|\bHAZARDOUS\s+(?:\(CLASSIFIED\)\s+)?(?:LOCATIONS?|AREAS?)\b|\bCLASS\s+I\s*,?\s+DIV(?:ISION|\.)?\s*[12]\b|\bINTRINSICALLY\s+SAFE\b/i },
    { term: 'Workstation', pattern: /\bWORK\s*STATIONS?\b|\bOPERATOR\s+(?:INTERFACE\s+)?TERMINALS?\b/i },
    { term: 'Laptop', anywhere: true, pattern: /\bLAPTOPS?\b|\bPORTABLE\s+(?:OPERATOR\s+)?(?:TERMINALS?|COMPUTERS?|WORKSTATIONS?)\b/i },
    { term: 'PoE', anywhere: true, pattern: /\bPOE\b|\bPOWER\s+OVER\s+ETHERNET\b/i },
    { term: 'Outdoor rated',
      pattern: /\bOUTDOOR[\s-]+(?:RATED|TYPE|ENCLOSURES?)\b|\bRATED\s+FOR\s+(?:OUTDOOR|EXTERIOR)\b|\bWEATHER[\s-]?(?:PROOF|TIGHT|RESISTANT)\b/i },
    { term: 'Failure',
      pattern: /\bFAIL(?:URES?|S|ED)?\b(?!\s+TO\b)|\bFAIL[\s-]+(?:SAFE|OPEN|CLOSED?|LAST|IN\s+PLACE)\b/i },
    { term: 'Bid bond', anywhere: true, pattern: /\bBID\s+(?:BONDS?|SECURITY|GUARANTEE)\b/i },
    { term: 'Occupancy',
      pattern: /\b(?:OCCUPANCY|UNOCCUPIED|OCCUPIED)\b(?!\s+(?:TYPES?|CLASSIFICATIONS?|GROUPS?|LOADS?|CATEGOR(?:Y|IES)|SEPARATIONS?|CLASS(?:ES)?|PERMITS?|CERTIFICATES?)\b)/i },
    { term: 'Training', pattern: /\bTRAINING\b/i }
  ];
  const MAX_PER_PAGE = 6;

  function lines(text) {
    return text.replace(/­/g, '').split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  }

  // controlsPage: the whole page is controls-relevant (mechanical sheet, Division 23/25, controls detail).
  // controlsLine: optional test for a single line naming the BAS, so an electrical note about BAS conduit still counts.
  function scan(text, { controlsPage = false, controlsLine = () => false } = {}) {
    const hits = [];
    const perTerm = new Map();
    const all = lines(text);
    const occurrences = new Map();
    // The same callout can appear more than once on a sheet; occurrence says which copy this is.
    const occurrenceOf = (excerpt) => {
      const seen = occurrences.get(excerpt) || 0;
      occurrences.set(excerpt, seen + 1);
      return seen;
    };
    for (const [i, line] of all.entries()) {
      const occurrence = occurrenceOf(line);
      // A term such as "BID BOND" or "EXPLOSION-PROOF" can wrap onto the next printed line.
      const wrapped = all[i + 1] ? line + ' ' + all[i + 1] : '';
      for (const { term, pattern, anywhere, skip } of terms) {
        let excerpt = line;
        let match = line.match(pattern);
        if (!match && wrapped) {
          const across = wrapped.match(pattern);
          if (across && across.index < line.length && across.index + across[0].length > line.length + 1) {
            match = across;
            excerpt = wrapped;
          }
        }
        if (!match || skip?.(match[0])) continue;
        if (!anywhere && !controlsPage && !controlsLine(excerpt)) continue;
        const count = perTerm.get(term) || 0;
        if (count >= MAX_PER_PAGE) continue;
        perTerm.set(term, count + 1);
        hits.push({ term, phrase: match[0], excerpt, occurrence: excerpt === line ? occurrence : occurrenceOf(excerpt) });
      }
    }
    return hits;
  }

  const api = { terms: terms.map(({ term }) => term), scan };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.HvacSearchTerms = api;
})(globalThis);
