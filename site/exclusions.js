/* Draft exclusions and clarifications for a controls proposal, from Bid Review and spec findings. */
(function (root) {
  'use strict';

  const byOthers = /\b(?:(?:FURNISHED|SUPPLIED|INSTALLED|WIRED|PROVIDED)\s+(?:AND\s+\w+\s+)?BY\s+(?:THE\s+)?(?:OWNER|OTHERS)|BY\s+(?:THE\s+)?(?:OWNER|OTHERS)|(?:OWNER|VENDOR)[-\s]+(?:FURNISHED|SUPPLIED|INSTALLED)|NOT\s+IN\s+CONTRACT|NIC|EXCLUD(?:E|ED|ES)|EXCLUSIONS?)\b/i;
  const split = /\b(?:(?:FURNISH(?:ED)?|SUPPLIED|INSTALL(?:ED)?|WIRED|MOUNTED)\s+(?:AND\s+\w+\s+)?BY|(?:BY|UNDER)\s+(?:THE\s+)?DIV(?:ISION)?\.?\s*\d+|(?:FACTORY)[-\s]+(?:FURNISHED|WIRED|INSTALLED|MOUNTED)|(?:[A-Z]+[-\s]+){0,3}(?:CONTRACTOR|VENDOR)(?:'S)?\s+(?:IS\s+|SHALL\s+BE\s+)?RESPONSIB)/i;
  const existing = /\b(?:DEMOLISH(?:ED)?|REMOVE(?:D)?|REUSE(?:D)?|REPLACE(?:D)?|EXISTING)\b/i;
  const duration = /\b\d+(?:\.\d+)?\s*[- ]?\s*(?:YEARS?|MONTHS?|WEEKS?|DAYS?|HOURS?|SESSIONS?)\b/i;
  const tidy = (text) => String(text || '').replace(/\s+/g, ' ').replace(/^[\s·:;,-]+|[\s.;:,]+$/g, '');
  const describe = (value) => typeof value === 'number' ? (value % 60 ? `${value} seconds` : `${value / 60} minutes`) : String(value);

  function draftItem(note, source, pageNumber) {
    const statement = tidy(note.label === 'Responsibility' || note.label === 'Manufacturers' ? note.excerpt || note.bookmark : note.excerpt);
    const quote = `"${statement}"`;
    if (note.label === 'Responsibility') {
      if (byOthers.test(statement)) {
        return { kind: 'Exclusion', text: `Excludes work noted as by others, by the owner, or not in contract at ${source}: ${quote}.` };
      }
      if (split.test(statement)) {
        return { kind: 'Clarification', text: `Furnish, install, and wiring responsibilities are per ${source}: ${quote}.` };
      }
      if (existing.test(statement)) {
        return { kind: 'Clarification', text: `Existing-system work is limited to what ${source} describes: ${quote}.` };
      }
      return { kind: 'Clarification', text: `Scope responsibility is per ${source}: ${quote}.` };
    }
    if (note.label === 'Manufacturers') {
      return { kind: 'Clarification', text: `Bid is based on the manufacturer requirements in ${source}: ${quote}.` };
    }
    if (note.label === 'Closeout') {
      const amount = statement.match(duration)?.[0];
      if (!amount) return null;
      const subject = note.key ? note.key.split('|')[1] : note.phrase;
      return { kind: 'Inclusion', text: `Includes ${amount.toLowerCase()} of ${tidy(subject).toLowerCase()} per ${source}.` };
    }
    return null;
  }

  // Each item cites its source. Wording is a starting point for the proposal, not a final scope letter.
  function draftExclusions({ results = [], specifications } = {}) {
    const items = [];
    const seen = new Set();
    const add = (draft, source, pageNumber, excerpt) => {
      if (!draft) return;
      const key = draft.text.toUpperCase();
      if (seen.has(key)) return;
      seen.add(key);
      items.push({ ...draft, source, pageNumber, excerpt: tidy(excerpt) });
    };
    for (const page of results) {
      if (page.specification) continue;
      const source = page.sheets?.[0] || `PDF p. ${page.pageNumber}`;
      for (const note of page.bidNotes || []) add(draftItem(note, source, page.pageNumber), source, page.pageNumber, note.excerpt);
    }
    for (const section of specifications?.sections || []) {
      const source = section.number ? `Section ${section.number}` : section.title;
      for (const note of section.notes.values()) add(draftItem(note, source, note.pageNumber), source, note.pageNumber, note.excerpt);
    }
    for (const { title, plans, specifications: spec } of specifications?.differences || []) {
      add({ kind: 'Clarification', text: `${title}: plans (${plans.reference}) show ${describe(plans.value)} and specifications (${spec.reference}) show ${describe(spec.value)}. Bid is based on ____; confirm which document governs.` },
        `${plans.reference} / ${spec.reference}`, plans.pageNumber, `${plans.excerpt} | ${spec.excerpt}`);
    }
    // A note read with its wrapped neighbor line can repeat a shorter statement from the same source.
    const kept = items.filter((item) => !items.some((other) => other !== item && other.source === item.source &&
      other.kind === item.kind && other.excerpt.length < item.excerpt.length && item.excerpt.includes(other.excerpt)));
    const order = { Exclusion: 0, Clarification: 1, Inclusion: 2 };
    return kept.sort((a, b) => order[a.kind] - order[b.kind]);
  }

  function exclusionsText(items) {
    const groups = [['Exclusion', 'Exclusions'], ['Clarification', 'Clarifications'], ['Inclusion', 'Inclusions']];
    return groups.map(([kind, heading]) => {
      const list = items.filter((item) => item.kind === kind);
      return list.length ? `${heading}\n${list.map((item, i) => `${i + 1}. ${item.text}`).join('\n')}` : '';
    }).filter(Boolean).join('\n\n');
  }

  const api = { draftExclusions, exclusionsText, describe };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.HvacExclusions = api;
})(globalThis);
