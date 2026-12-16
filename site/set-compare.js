/* Addendum compare: controls findings added or removed since a previous issue of the documents. */
(function (root) {
  'use strict';

  const flat = (text) => String(text || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

  // Both sets go through this same reading, so differences come from the documents, not from
  // the full export's sheet identification. pages: [{ pageNumber, text, tags?, specification? }]
  function analyzeSet(pages) {
    const { scanControlsSpecification } = root.HvacSpecReview;
    const { scanBidNotes, hasControlsContext } = root.HvacBidReview;
    const { EQUIPMENT_TAG_RE, normalizeTag } = root.HvacControlsTakeoff;
    const items = new Map();
    const add = (key, item) => {
      if (!items.has(key)) items.set(key, item);
    };
    for (const page of pages) {
      const text = page.text || '';
      const spec = page.specification;
      if (spec?.number) {
        add('section|' + spec.number, { kind: 'Spec section', label: [spec.number, spec.title].filter(Boolean).join(' '),
          phrase: spec.heading || '', pageNumber: page.pageNumber });
        for (const note of scanControlsSpecification(page)) {
          add('spec|' + spec.number + '|' + flat(note.key || note.label + ' ' + note.excerpt), {
            kind: 'Spec requirement', label: `${spec.number} · ${note.bookmark}`,
            phrase: note.phrase, excerpt: note.excerpt, pageNumber: page.pageNumber
          });
        }
        continue;
      }
      if (spec) continue;
      const tags = [...new Set([...text.matchAll(EQUIPMENT_TAG_RE)].map((match) => normalizeTag(match[0])))];
      for (const tag of tags) add('tag|' + tag, { kind: 'Equipment tag', label: tag, phrase: tag, pageNumber: page.pageNumber });
      for (const note of scanBidNotes(text, true, hasControlsContext(text))) {
        add('note|' + note.label + '|' + flat(note.label === 'Responsibility' ? note.bookmark : note.phrase), {
          kind: 'Plan note', label: `${note.title} · ${note.bookmark}`, phrase: note.phrase, excerpt: note.excerpt,
          pageNumber: page.pageNumber
        });
      }
    }
    return items;
  }

  const kindOrder = ['Spec section', 'Equipment tag', 'Plan note', 'Spec requirement'];

  function compareSets(previous, current) {
    const sort = (a, b) => kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) || a.pageNumber - b.pageNumber;
    const added = [...current].filter(([key]) => !previous.has(key)).map(([, item]) => ({ ...item, change: 'Added' })).sort(sort);
    const removed = [...previous].filter(([key]) => !current.has(key)).map(([, item]) => ({ ...item, change: 'Removed' })).sort(sort);
    return { added, removed };
  }

  const api = { analyzeSet, compareSets, kindOrder };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.HvacSetCompare = api;
})(globalThis);
