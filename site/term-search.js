/* Term search: finds user terms (with | aliases) across every page for Bluebeam bookmarks. */
(function (root) {
  'use strict';

  const PRESETS = {
    'Division 01 bid risk': [
      'liquidated damages | LD',
      'prevailing wage | Davis-Bacon',
      'Buy American | BABA | domestic',
      'LEED | sustainability',
      'retainage | retention',
      'warranty | guarantee',
      'submittal | shop drawing',
      'mock-up | mockup',
      'allowance',
      'alternate | bid alternate',
      'bonding | performance bond | payment bond',
      'as-built | record drawing'
    ],
    'Mechanical / HVAC': [
      'air handling unit | AHU | RTU | rooftop unit',
      'chiller | cooling tower',
      'boiler | heat exchanger',
      'VAV | variable air volume',
      'ductwork | sheet metal',
      'TAB | testing, adjusting, and balancing',
      'BAS | building automation | DDC | controls',
      'seismic restraint | vibration isolation',
      'insulation',
      'commissioning | Cx'
    ],
    Electrical: [
      'switchgear | switchboard',
      'panelboard | distribution panel',
      'generator | ATS | automatic transfer switch',
      'UPS | uninterruptible power',
      'conduit | EMT | RMC | MC cable',
      'lighting control | dimming | Lutron',
      'fire alarm | FACP',
      'grounding | bonding',
      'arc flash | coordination study',
      'EV charger | electric vehicle'
    ]
  };

  // One term per line. "|" groups aliases under the first; "#" starts a comment.
  function parseTerms(text, { caseSensitive = false } = {}) {
    const terms = [];
    const seen = new Set();
    for (const line of String(text || '').split(/\r?\n/)) {
      const cleaned = line.trim();
      if (!cleaned || cleaned.startsWith('#')) continue;
      const aliases = cleaned.split('|').map((part) => part.trim()).filter(Boolean);
      if (!aliases.length) continue;
      const key = aliases.map((alias) => caseSensitive ? alias : alias.toLowerCase()).join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      terms.push({ label: aliases[0], aliases });
    }
    return terms;
  }

  function compileTerm(aliases, { caseSensitive = false, wholeWord = false, regex = false } = {}) {
    const parts = aliases.map((alias) => {
      let pattern = regex ? alias : alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/[-‐‑–—]/g, '[-‐‑–—]').replace(/\s+/g, '\\s+');
      if (wholeWord) pattern = `(?<![\\p{L}\\p{N}_])(?:${pattern})(?![\\p{L}\\p{N}_])`;
      return `(?:${pattern})`;
    });
    try {
      return new RegExp(parts.join('|'), 'gu' + (caseSensitive ? '' : 'i'));
    } catch (error) {
      throw new Error(`Check the pattern for “${aliases.join(' | ')}”: ${error.message}`);
    }
  }

  function snippet(text, start, end, radius = 80) {
    const from = Math.max(0, start - radius);
    const to = Math.min(text.length, end + radius);
    const flat = (value) => value.replace(/\s+/g, ' ');
    return {
      before: (from > 0 ? '…' : '') + flat(text.slice(from, start)).trimStart(),
      match: flat(text.slice(start, end)),
      after: flat(text.slice(end, to)).trimEnd() + (to < text.length ? '…' : '')
    };
  }

  // pages: [{ pageNumber, text, reference }] → per term, the pages it appears on.
  function searchPages(pages, terms, options = {}) {
    return terms.map(({ label, aliases }) => {
      const pattern = compileTerm(aliases, options);
      const hits = [];
      for (const page of pages) {
        const matches = [...(page.text || '').matchAll(pattern)].filter((match) => match[0]);
        if (!matches.length) continue;
        const first = matches[0];
        hits.push({
          pageNumber: page.pageNumber, reference: page.reference || '', count: matches.length,
          context: snippet(page.text, first.index, first.index + first[0].length)
        });
      }
      return { label, aliases, pattern, pages: hits, total: hits.reduce((sum, hit) => sum + hit.count, 0) };
    });
  }

  root.HvacTermSearch = { PRESETS, parseTerms, compileTerm, searchPages };
})(globalThis);
