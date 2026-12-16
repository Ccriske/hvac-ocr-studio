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

  // Cell styles, by index into cellXfs in styles.xml.
  const STYLE = {
    header: 1, text: 2, number: 3, bandText: 4, bandNumber: 5, groupText: 6, groupNumber: 7,
    title: 8, label: 9, value: 10, note: 11, input: 12
  };

  // A summary sheet is label / value pairs under a title. A table sheet has a header row,
  // filters, a frozen header and, optionally, shaded bands or bold group rows.
  function sheetXml(sheet) {
    const { headers = [], rows, widths = [], summary = false, title = '', band, group, inputs = [] } = sheet;
    const all = summary ? [[title], [], ...rows] : [headers, ...rows];
    const columns = Math.max(1, ...all.map((row) => row.length));
    const width = (i) => widths[i] || Math.min(60, Math.max(10, ...all.slice(0, 200).map((row) => String(row[i] ?? '').length + 2)));
    const cols = Array.from({ length: columns }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${width(i)}" customWidth="1"/>`).join('');
    let shaded = false;
    const styleFor = (row, r, c) => {
      if (summary) return r === 0 ? STYLE.title : row.length === 1 ? STYLE.note : c === 0 ? STYLE.label : STYLE.value;
      if (r === 0) return STYLE.header;
      const number = typeof row[c] === 'number';
      if (group?.(row, r - 1)) return number ? STYLE.groupNumber : STYLE.groupText;
      if (inputs.includes(c)) return STYLE.input;
      if (shaded) return number ? STYLE.bandNumber : STYLE.bandText;
      return number ? STYLE.number : STYLE.text;
    };
    const body = all.map((row, r) => {
      if (!summary && r > 1 && band !== undefined && row[band] !== all[r - 1][band]) shaded = !shaded;
      // Blank cells keep their style so borders and input shading run across the whole row.
      const cells = Array.from({ length: summary ? row.length : columns }, (_, c) => {
        const ref = columnName(c) + (r + 1);
        const style = styleFor(row, r, c);
        const value = row[c];
        return value === '' || value === null || value === undefined ? `<c r="${ref}" s="${style}"/>` : cellXml(value, ref, style);
      }).join('');
      return `<row r="${r + 1}">${cells}</row>`;
    }).join('');
    const range = `A1:${columnName(columns - 1)}${all.length}`;
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
      (summary ? '<sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>'
        : '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>') +
      `<cols>${cols}</cols><sheetData>${body}</sheetData>` +
      // A summary note is one cell; merging it across the columns keeps it on one wide line.
      (summary && columns > 1 ? (() => {
        const merges = all.map((row, r) => row.length === 1 ? `<mergeCell ref="A${r + 1}:${columnName(columns - 1)}${r + 1}"/>` : '').filter(Boolean);
        return merges.length ? `<mergeCells count="${merges.length}">${merges.join('')}</mergeCells>` : '';
      })() : '') +
      (!summary && rows.length ? `<autoFilter ref="${range}"/>` : '') +
      '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>' +
      '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>' +
      '<headerFooter><oddFooter>&amp;L&amp;A&amp;RPage &amp;P of &amp;N</oddFooter></headerFooter>' +
      '</worksheet>';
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
        (() => {
          const quoted = (i) => `'${escapeXml(names[i].replace(/'/g, "''"))}'`;
          const defined = sheets.flatMap((sheet, i) => sheet.summary ? [] : [
            ...(sheet.rows.length ? [`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${quoted(i)}!$A$1:$${columnName(Math.max(1, sheet.headers.length) - 1)}$${sheet.rows.length + 1}</definedName>`] : []),
            `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${quoted(i)}!$1:$1</definedName>`
          ]);
          return defined.length ? '<definedNames>' + defined.join('') + '</definedNames>' : '';
        })() +
        '</workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
        `<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        '</Relationships>' },
      { name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<fonts count="5">' +
          '<font><sz val="10"/><color rgb="FF1F2A2E"/><name val="Calibri"/></font>' +
          '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>' +
          '<font><b/><sz val="10"/><color rgb="FF1F2A2E"/><name val="Calibri"/></font>' +
          '<font><b/><sz val="16"/><color rgb="FF00525F"/><name val="Calibri"/></font>' +
          '<font><i/><sz val="10"/><color rgb="FF5B6B70"/><name val="Calibri"/></font>' +
        '</fonts>' +
        '<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
          '<fill><patternFill patternType="solid"><fgColor rgb="FF007385"/><bgColor indexed="64"/></patternFill></fill>' +
          '<fill><patternFill patternType="solid"><fgColor rgb="FFF1F6F7"/><bgColor indexed="64"/></patternFill></fill>' +
          '<fill><patternFill patternType="solid"><fgColor rgb="FFDCEFF0"/><bgColor indexed="64"/></patternFill></fill>' +
          '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF6CC"/><bgColor indexed="64"/></patternFill></fill>' +
        '</fills>' +
        '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' +
          '<border><left style="thin"><color rgb="FFD3DCDE"/></left><right style="thin"><color rgb="FFD3DCDE"/></right>' +
          '<top style="thin"><color rgb="FFD3DCDE"/></top><bottom style="thin"><color rgb="FFD3DCDE"/></bottom><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="13"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
          // 1 header, 2 text, 3 number, 4 band text, 5 band number, 6 group text, 7 group number
          '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
          '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
          '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>' +
          '<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
          '<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>' +
          '<xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
          '<xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>' +
          // 8 title, 9 label, 10 value, 11 note, 12 input (a blank column the estimator fills in)
          '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
          '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top"/></xf>' +
          '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>' +
          '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
          '<xf numFmtId="0" fontId="0" fillId="5" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
        '</cellXfs>' +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
        '</styleSheet>' },
      ...sheets.map((sheet, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(sheet) }))
    ];
    return zip(files);
  }

  // ---- Bid review content ----
  const describe = (value) => typeof value === 'number' ? (value % 60 ? `${value} seconds` : `${value / 60} minutes`) : String(value);
  const sheetRef = (page) => page?.specification?.number || page?.sheets?.[0] || '';

  function bidReviewSheets({ sources = [], results = [], takeoff, specifications, changes = null, generated = new Date() }) {
    const sheets = [];
    const takeoffRows = takeoff?.rows || [];

    const countsByType = new Map();
    for (const row of takeoffRows) {
      if (!countsByType.has(row[1])) countsByType.set(row[1], []);
      countsByType.get(row[1]).push(row[0]);
    }
    const counts = [...countsByType].sort(([a], [b]) => a.localeCompare(b)).map(([type, tags]) => [type, tags.length, tags.join(', ')]);

    const planNotes = results.filter((page) => !page.specification).flatMap((page) =>
      (page.bidNotes || []).map((note) => [note.title, sheetRef(page), note.excerpt, '', page.pageNumber]));
    const specNotes = (specifications?.sections || []).flatMap((section) => [...section.notes.values()].map((note) =>
      [section.title, /^\d+\.\d/.test(note.bookmark) ? note.bookmark.split(' · ')[0] : '', note.title, note.excerpt, '', note.pageNumber]));
    const termOrder = root.HvacSearchTerms?.terms || [];
    const searchRows = results.flatMap((page) => (page.searchHits || []).map((hit) =>
      [hit.term, sheetRef(page), hit.excerpt, '', page.pageNumber]))
      .sort((a, b) => termOrder.indexOf(a[0]) - termOrder.indexOf(b[0]) || a[4] - b[4]);
    const discrepancies = (specifications?.differences || []).map(({ title, plans, specifications: spec }) => [
      title, describe(plans.value), plans.reference, plans.pageNumber, plans.excerpt,
      describe(spec.value), spec.reference, spec.pageNumber, spec.excerpt
    ]);

    const bomRows = takeoff?.bom?.rows || [];
    const typicalLines = bomRows.filter((row) => /typical/i.test(row[5])).length;
    const documents = sources.map((source) => `${source.name}${source.role ? ` (${source.role})` : ''}`).join('; ');
    const guide = [
      ...(bomRows.length ? [['BOM', 'Equipment count per type, then the controls devices for it. Lines marked Typical, verify are not shown on the drawings.']] : []),
      ...(takeoffRows.length ? [['Takeoff', 'One row per equipment tag with the sheets it appears on. Fill in the yellow columns for BidTracer.']] : []),
      ...(planNotes.length ? [['Plan notes', 'Notes on the drawings that change the controls price, with a yellow column for your own notes.']] : []),
      ...(specNotes.length ? [['Spec requirements', 'Requirements in the controls specification that change the price.']] : []),
      ...(searchRows.length ? [['Search terms', 'Every line with a term from the estimating search list, such as UPS, NEMA or bid bond.']] : []),
      ...(discrepancies.length ? [['Discrepancies', 'Where the plans and specs state different requirements.']] : []),
      ...(changes ? [['Changes', 'Items added or removed since the earlier set.']] : [])
    ];

    sheets.push({
      name: 'Summary', summary: true, title: 'BAS takeoff', widths: [24, 100],
      rows: [
        ['Documents', documents],
        ['Generated', generated.toISOString().slice(0, 10)],
        ['PDF pages', results.length],
        ['Equipment tags', takeoffRows.length],
        ['Equipment types', countsByType.size],
        ...(bomRows.length ? [['BOM lines', `${bomRows.length} (${typicalLines} typical, to verify)`]] : []),
        ['Plan notes', planNotes.length],
        ['Spec requirements', specNotes.length],
        ['Search term lines', searchRows.length],
        ['Plan / spec discrepancies', discrepancies.length],
        ...(changes ? [['Changes since earlier set', `${changes.added.length} added, ${changes.removed.length} removed`]] : []),
        [],
        ...guide,
        [],
        ['PDF page numbers refer to the downloaded PDF. Confirm every line on its source sheet before pricing.']
      ]
    });
    if (bomRows.length) {
      sheets.push({ name: 'BOM', headers: takeoff.bom.headers, rows: bomRows, widths: [9, 34, 7, 8, 7, 34, 16, 60],
        group: (row, i) => i === 0 || row[0] !== bomRows[i - 1][0] });
    } else if (takeoffRows.length) {
      sheets.push({ name: 'Equipment counts', headers: ['Type', 'Tags found', 'Tags'], rows: counts, widths: [12, 12, 90] });
    }
    if (takeoffRows.length) {
      sheets.push({ name: 'Takeoff', headers: takeoff.headers, rows: takeoffRows, band: 1, inputs: [8, 9],
        widths: [13, 8, 30, 20, 20, 20, 18, 40, 11, 26] });
    }
    if (planNotes.length) {
      sheets.push({ name: 'Plan notes', headers: ['Topic', 'Sheet', 'Excerpt', 'User note', 'PDF page'], rows: planNotes, band: 0, inputs: [3],
        widths: [24, 10, 80, 34, 10] });
    }
    if (specNotes.length) {
      sheets.push({ name: 'Spec requirements', headers: ['Section', 'Article', 'Topic', 'Excerpt', 'User note', 'PDF page'], rows: specNotes, band: 0,
        inputs: [4], widths: [28, 9, 22, 80, 34, 10] });
    }
    if (searchRows.length) {
      sheets.push({ name: 'Search terms', headers: ['Term', 'Sheet', 'Line', 'User note', 'PDF page'], rows: searchRows, band: 0,
        inputs: [3], widths: [24, 12, 80, 34, 10] });
    }
    if (discrepancies.length) {
      sheets.push({ name: 'Discrepancies', rows: discrepancies, band: 0, widths: [24, 16, 12, 10, 56, 16, 12, 10, 56],
        headers: ['Topic', 'Plans', 'Plans source', 'Plans PDF page', 'Plans excerpt', 'Specs', 'Specs source', 'Specs PDF page', 'Specs excerpt'] });
    }
    if (changes) {
      sheets.push({ name: 'Changes', band: 0, widths: [10, 16, 50, 14, 70],
        headers: ['Change', 'Kind', 'Item', 'PDF page', 'Excerpt'],
        rows: [...changes.added, ...changes.removed].map((item) => [item.change, item.kind, item.label,
          item.change === 'Added' ? item.pageNumber : `Previous p. ${item.pageNumber}`, item.excerpt || '']) });
    }
    return sheets;
  }

  const api = { crc32, zip, xlsx, bidReviewSheets };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.HvacWorkbook = api;
})(globalThis);
