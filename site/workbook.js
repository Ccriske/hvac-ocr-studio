/* Bid review workbook: an .xlsx built in the browser with no library. */
(function (root) {
  'use strict';

  // ---- Minimal ZIP (stored, no compression) ----
  const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function zip(files) {
    const encoder = new TextEncoder();
    const chunks = [];
    const central = [];
    let offset = 0;
    for (const { name, data } of files) {
      const nameBytes = encoder.encode(name);
      const content = typeof data === 'string' ? encoder.encode(data) : data;
      const crc = crc32(content);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, content.length, true);
      local.setUint32(22, content.length, true);
      local.setUint16(26, nameBytes.length, true);
      chunks.push(new Uint8Array(local.buffer), nameBytes, content);
      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      entry.setUint16(6, 20, true);
      entry.setUint16(8, 0x0800, true);
      entry.setUint32(16, crc, true);
      entry.setUint32(20, content.length, true);
      entry.setUint32(24, content.length, true);
      entry.setUint16(28, nameBytes.length, true);
      entry.setUint32(42, offset, true);
      central.push(new Uint8Array(entry.buffer), nameBytes);
      offset += 30 + nameBytes.length + content.length;
    }
    const size = central.reduce((sum, part) => sum + part.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, size, true);
    end.setUint32(16, offset, true);
    const parts = [...chunks, ...central, new Uint8Array(end.buffer)];
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  }

  // ---- SpreadsheetML ----
  const escapeXml = (value) => String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function columnName(index) {
    let name = '';
    for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
    return name;
  }

  // Text is written as inline strings, so a cell that starts with "=" stays text, never a formula.
  function cellXml(value, ref, style) {
    const s = style ? ` s="${style}"` : '';
    if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"${s}><v>${value}</v></c>`;
    if (value === '' || value === null || value === undefined) return '';
    return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${escapeXml(String(value).slice(0, 32000))}</t></is></c>`;
  }

  function sheetXml({ headers, rows, widths = [] }) {
    const all = [headers, ...rows];
    const columns = Math.max(1, ...all.map((row) => row.length));
    const width = (i) => widths[i] || Math.min(60, Math.max(10, ...all.slice(0, 200).map((row) => String(row[i] ?? '').length + 2)));
    const cols = Array.from({ length: columns }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${width(i)}" customWidth="1"/>`).join('');
    const body = all.map((row, r) => `<row r="${r + 1}">${row.map((value, c) =>
      cellXml(value, columnName(c) + (r + 1), r === 0 ? 1 : 2)).join('')}</row>`).join('');
    const range = `A1:${columnName(columns - 1)}${all.length}`;
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
      `<cols>${cols}</cols><sheetData>${body}</sheetData>` +
      (rows.length ? `<autoFilter ref="${range}"/>` : '') + '</worksheet>';
  }

  function xlsx(sheets) {
    const safeName = (name, i) => (name.replace(/[\[\]:*?/\\]/g, ' ').slice(0, 31).trim() || `Sheet${i + 1}`);
    const names = sheets.map((sheet, i) => safeName(sheet.name, i));
    const files = [
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
        '</Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>' },
      { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
        names.map((name, i) => `<sheet name="${escapeXml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
        '</sheets>' +
        (sheets.some((sheet) => sheet.rows.length) ? '<definedNames>' + sheets.map((sheet, i) => sheet.rows.length
          ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${escapeXml(names[i].replace(/'/g, "''"))}'!$A$1:$${columnName(Math.max(1, sheet.headers.length) - 1)}$${sheet.rows.length + 1}</definedName>` : '').join('') + '</definedNames>' : '') +
        '</workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
        `<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        '</Relationships>' },
      { name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
        '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFDCEFF0"/><bgColor indexed="64"/></patternFill></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs>' +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
        '</styleSheet>' },
      ...sheets.map((sheet, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(sheet) }))
    ];
    return zip(files);
  }

  // ---- Bid review content ----
  const describe = (value) => typeof value === 'number' ? (value % 60 ? `${value} seconds` : `${value / 60} minutes`) : String(value);
  const sheetRef = (page) => page?.specification?.number || page?.sheets?.[0] || '';

  function bidReviewSheets({ sources = [], results = [], takeoff, specifications, termHits = [], exclusions = [], changes = null, generated = new Date() }) {
    const pageByNumber = new Map(results.map((page) => [page.pageNumber, page]));
    const sheets = [];
    const takeoffRows = takeoff?.rows || [];

    const countsByType = new Map();
    for (const row of takeoffRows) {
      if (!countsByType.has(row[1])) countsByType.set(row[1], []);
      countsByType.get(row[1]).push(row[0]);
    }
    const counts = [...countsByType].sort(([a], [b]) => a.localeCompare(b)).map(([type, tags]) => [type, tags.length, tags.join(', ')]);

    const planNotes = results.filter((page) => !page.specification).flatMap((page) =>
      (page.bidNotes || []).map((note) => [note.title, sheetRef(page), note.bookmark, note.excerpt, page.pageNumber]));
    const specNotes = (specifications?.sections || []).flatMap((section) => [...section.notes.values()].map((note) =>
      [section.title, note.title, note.bookmark, note.excerpt, note.pageNumber]));
    const discrepancies = (specifications?.differences || []).map(({ title, plans, specifications: spec }) => [
      title, describe(plans.value), plans.reference, plans.pageNumber, plans.excerpt,
      describe(spec.value), spec.reference, spec.pageNumber, spec.excerpt
    ]);
    const terms = termHits.flatMap((term) => term.pages.length
      ? term.pages.map((hit) => [term.label, hit.reference || sheetRef(pageByNumber.get(hit.pageNumber)), hit.pageNumber, hit.count,
        [hit.context.before, hit.context.match, hit.context.after].join('')])
      : [[term.label, 'Not found', '', 0, '']]);

    sheets.push({
      name: 'Summary', headers: ['Item', 'Value'], widths: [34, 90],
      rows: [
        ['Documents', sources.map((source) => `${source.name}${source.role ? ` (${source.role})` : ''}`).join('; ')],
        ['Generated', generated.toISOString().slice(0, 10)],
        ['PDF pages', results.length],
        ['Equipment tags in takeoff', takeoffRows.length],
        ['Plan notes (Bid Review)', planNotes.length],
        ['Spec requirements', specNotes.length],
        ['Possible plan / spec discrepancies', discrepancies.length],
        ['Find terms found', termHits.filter((term) => term.pages.length).length + ' of ' + termHits.length],
        ['Draft exclusions and clarifications', exclusions.length],
        ...(changes ? [['Changes since previous set', `${changes.added.length} added, ${changes.removed.length} removed`]] : []),
        ['Note', 'Review worksheet generated by HVAC OCR Studio. PDF page numbers refer to the downloaded PDF. ' +
          'Confirm every item on the source sheet or specification before bidding.']
      ]
    });
    if (takeoffRows.length) {
      sheets.push({ name: 'Takeoff', headers: takeoff.headers, rows: takeoffRows });
      if (takeoff.bom?.rows.length) {
        sheets.push({ name: 'BOM', headers: takeoff.bom.headers, rows: takeoff.bom.rows, widths: [10, 36, 8, 9, 8, 34, 24, 60] });
      } else {
        sheets.push({ name: 'Equipment counts', headers: ['Type', 'Tags found', 'Tags'], rows: counts, widths: [12, 12, 90] });
      }
    }
    if (exclusions.length) {
      sheets.push({ name: 'Exclusions draft', headers: ['Kind', 'Draft wording', 'Source', 'PDF page', 'Source text'],
        rows: exclusions.map((item) => [item.kind, item.text, item.source, item.pageNumber, item.excerpt]), widths: [14, 70, 18, 10, 70] });
    }
    sheets.push({ name: 'Plan notes', headers: ['Topic', 'Sheet', 'Note', 'Excerpt', 'PDF page'], rows: planNotes, widths: [26, 12, 40, 80, 10] });
    sheets.push({ name: 'Spec requirements', headers: ['Section', 'Topic', 'Requirement', 'Excerpt', 'PDF page'], rows: specNotes, widths: [34, 26, 40, 80, 10] });
    if (discrepancies.length) {
      sheets.push({ name: 'Discrepancies', rows: discrepancies, widths: [24, 18, 12, 10, 60, 18, 12, 10, 60],
        headers: ['Topic', 'Plans', 'Plans source', 'Plans PDF page', 'Plans excerpt', 'Specs', 'Specs source', 'Specs PDF page', 'Specs excerpt'] });
    }
    if (changes) {
      sheets.push({ name: 'Changes', widths: [10, 18, 60, 10, 80],
        headers: ['Change', 'Kind', 'Item', 'PDF page', 'Excerpt'],
        rows: [...changes.added, ...changes.removed].map((item) => [item.change, item.kind, item.label,
          item.change === 'Added' ? item.pageNumber : `Previous p. ${item.pageNumber}`, item.excerpt || '']) });
    }
    if (termHits.length) {
      sheets.push({ name: 'Find terms', headers: ['Term', 'Sheet or section', 'PDF page', 'Hits', 'First match'], rows: terms, widths: [28, 16, 10, 8, 90] });
    }
    return sheets;
  }

  const api = { crc32, zip, xlsx, bidReviewSheets };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.HvacWorkbook = api;
})(globalThis);
