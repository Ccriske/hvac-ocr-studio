(function () {
  'use strict';

  if (window.pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }

  // Regex extractors
  const { EQUIPMENT_TAG_RE, buildTakeoff, csvCell } = HvacControlsTakeoff;
  const EQUIPMENT_LOOKALIKE_RE = new RegExp(EQUIPMENT_TAG_RE.source.replace(String.raw`\d{1,4}`, String.raw`O\d{1,3}`), 'gi');
  const CAPACITY_RE = /\b(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(?:CFM|GPM|MBH|BTUH|BTU\/H|TONS?|HP|ESP|WC|IN\.?\s*W\.?G\.?|FLA|MCA|MOP)\b/gi;
  const CSI_DIV23_RE = /\b(?:SECTION\s+)?(23\s?\d{2}\s?\d{2}(?:\.\d{2})?)\b/gi;
  const SHEET_ID = String.raw`(?:[AGCSTELPFIHM]|M[HPCDE]|H[MV]|A[DS]|E[DL]|FP|PL)(?:[ \t]*[-–—][ \t]*|[ \t])?\d{1,4}(?:[ \t]*\.[ \t]*\d{1,3})?[A-Z]?`;
  const SHEET_NO_RE = new RegExp(String.raw`(?<!\w)${SHEET_ID}(?![\w.]|[-–—]\d)`, 'gi');
  const INDEX_ROW_RE = new RegExp(String.raw`^(${SHEET_ID})(?![\w.]|[-–—]\d)(?:\s|[:|–—-]|$)\s*[:|–—-]*\s*(.*)$`, 'i');
  const INDEX_HEADING_RE = /^(?:(?:MECHANICAL|HVAC|PROJECT|CONTRACT)\s+)?(?:DRAWING\s+(?:INDEX|LIST)|SHEET\s+(?:INDEX|LIST)(?:\s+SCHEDULE)?|(?:INDEX|LIST)\s+OF\s+(?:DRAWINGS|SHEETS))\b/i;
  const INDEX_COLUMNS_RE = /^(?:SHEET|DRAWING)\b\s*(?:NO\.?|NUMBER|#|ID)\s*[:|\-]?\s*(?:(?:SHEET|DRAWING)\s*)?(?:TITLE|NAME|DESCRIPTION)\s*$/i;
  const SHEET_REFERENCE_RE = /\b(?:SEE|REFER TO|CONTINUED ON|SHOWN ON|PER\s+(?:SHEET|DRAWING))\b/i;
  const DIV23_SECTION_RE = /^SECTION\s+23\s?\d{2}\s?\d{2}\b/i;

  const CAT_LABELS = {
    floorplan: 'Floor Plan',
    control_diagram: 'Control Diagram',
    sequence_of_ops: 'Sequence of Ops',
    diagram: 'Diagram',
    schedule: 'Schedule',
    spec: 'Spec',
    sheet_index: 'Drawing Index',
    detail: 'Detail',
    general: 'General Notes & Legends',
    unclassified: 'Unclassified'
  };

  const state = {
    fileName: '',
    searchablePdfBytes: null,
    controller: null,
    workerCount: Math.max(1, Math.min(navigator.hardwareConcurrency || 4, 4)),
    results: [],
    takeoff: null
  };

  const el = Object.fromEntries([
    'choosePane', 'auxiliary', 'dropZone', 'pdfInput', 'btnChoose', 'existingTextOnly',
    'btnLoadSample', 'progressStrip', 'progressHeading', 'progressLabel',
    'progressMeta', 'progressBar', 'btnCancel', 'activeFileName',
    'exportGroup', 'outputName', 'resultSummary', 'resultWarning',
    'btnDownloadPdf', 'btnNewFile', 'btnDownloadTakeoff', 'btnDownloadCsv', 'btnDownloadJson',
    'btnDownloadTxt', 'processingError', 'notice'
  ].map((id) => [id, document.getElementById(id)]));

  function sanitizeWinAnsi(str) {
    return (str || '').replace(/[^\x20-\x7E]/g, ' ').trim();
  }

  function extractEntities(text) {
    const uniq = (re, grp = 0) => {
      const s = new Set();
      let m;
      const r = new RegExp(re.source, re.flags);
      while ((m = r.exec(text)) !== null) {
        const v = (m[grp] || m[0]).replace(/\s+/g, ' ').trim().toUpperCase();
        if (v) s.add(v);
      }
      return Array.from(s).sort();
    };
    return {
      tags: uniq(EQUIPMENT_TAG_RE, 0),
      capacities: uniq(CAPACITY_RE, 0),
      csi: uniq(CSI_DIV23_RE, 1)
    };
  }

  function classifyFontTier(pt) {
    if (pt >= 18) return 'title';
    if (pt >= 12) return 'heading';
    if (pt >= 7) return 'callout';
    return 'fine';
  }

  function analyzeStructure(lines, canvasH, pageH) {
    const scaleY = pageH / Math.max(1, canvasH);
    const fontLines = [];
    const scheduleLines = [];

    for (const ln of (lines || [])) {
      const txt = (ln.text || '').trim();
      if (!txt || !ln.bbox) continue;
      const hPt = Math.max(4, (ln.bbox.y1 - ln.bbox.y0) * scaleY);
      const tier = classifyFontTier(hPt);

      fontLines.push({ text: txt, fontPt: Number(hPt.toFixed(1)), tier });
      if (/\b(SCHEDULE|CFM|GPM|TONS?|MBH|ESP|HP|AHU-\d|RTU-\d|VAV-\d|EF-\d)\b/i.test(txt)) {
        scheduleLines.push(txt);
      }
    }

    return { fontLines, scheduleLines };
  }

  const TITLE_CATEGORIES = [
    ['sequence_of_ops', /\b(?:SEQUENCES? OF OPERATIONS?|CONTROLS? SEQUENCES?)\b/i],
    ['control_diagram', /\b(?:(?:CONTROL[S]?|DDC|BAS|WIRING)\s+(?:DIAGRAMS?|SCHEMATICS?))\b/i],
    ['schedule', /\bSCHEDULES?\b/i],
    ['diagram', /\b(?:DIAGRAMS?|SCHEMATICS?|RISERS?)\b/i],
    ['floorplan', /\bPLANS?\b/i],
    ['detail', /\bDETAILS?\b/i],
    ['general', /\b(?:NOTES|LEGEND|SYMBOLS|ABBREVIATIONS|COVER)\b/i]
  ];
  const sheetKey = (number) => number.toUpperCase().replace(/[-–—\s]/g, '');
  const textLines = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

  function readSheetIndex(text) {
    const lines = textLines(text);
    const rows = new Map();
    if (!lines.slice(0, 18).some((line) => INDEX_HEADING_RE.test(line) || INDEX_COLUMNS_RE.test(line))) return rows;
    for (let i = 0; i < lines.length; i++) {
      const row = lines[i].match(INDEX_ROW_RE);
      if (!row) continue;
      let [, number, title] = row;
      const following = lines[i + 1] || '';
      if (!title && following && !INDEX_ROW_RE.test(following) && !INDEX_COLUMNS_RE.test(following)) title = following;
      const key = sheetKey(number);
      if (title.length >= 3 && title.length <= 135 && /[A-Z]{2}/i.test(title) && !SHEET_REFERENCE_RE.test(title) && !rows.has(key)) {
        rows.set(key, { number: number.toUpperCase(), title });
      }
    }
    return rows.size >= 2 ? rows : new Map();
  }

  function categoriesForTitle(title, number) {
    if (number && !/^[MH]/i.test(number)) return [];
    if (!number && !/\b(?:MECHANICAL|HVAC|DUCT\w*|PIPING|HYDRONIC|CONTROL\w*|DDC|BAS|AHU|RTU|VAV|EQUIPMENT|SEQUENCE)\b/i.test(title)) return [];
    const categories = TITLE_CATEGORIES.filter(([, pattern]) => pattern.test(title)).map(([category]) => category);
    return categories.includes('control_diagram') ? categories.filter((c) => c !== 'diagram') : categories;
  }

  const TITLE_BLOCK_MARGIN = 0.24;
  const SHEET_LABEL_RE = /^(?:SHEET|DRAWING)\b\s*(?:NO\.?|NUMBER|#|ID)?\s*[:#]?\s*/i;

  function isTitleBlockPoint(x, y, width, height) {
    return x >= 0 && x <= width && y >= 0 && y <= height
      && Math.min(x / width, 1 - x / width, y / height, 1 - y / height) <= TITLE_BLOCK_MARGIN;
  }

  function sheetCandidate(line, index) {
    if (line.length > 135 || SHEET_REFERENCE_RE.test(line)) return null;
    const label = line.match(SHEET_LABEL_RE);
    const clean = label ? line.slice(label[0].length) : line;
    const numbers = [...clean.matchAll(SHEET_NO_RE)];
    if (numbers.length !== 1) return null;
    const match = numbers[0];
    const number = match[0].toUpperCase().replace(/\s*([-–—.])\s*/g, '$1');
    const rest = (clean.slice(0, match.index) + ' ' + clean.slice(match.index + match[0].length)).replace(/^[\s:|–—-]+|[\s:|–—-]+$/g, '');
    if (label && !clean.slice(0, match.index).replace(/[\s:|–—-]/g, '')) return { number, rank: 3 };
    if (!rest) return { number, rank: 2 };
    const indexed = index?.get(sheetKey(number));
    if ((indexed && rest.toLowerCase().includes(indexed.title.toLowerCase())) || categoriesForTitle(rest, number).length) {
      return { number, rank: 1 };
    }
    return null;
  }

  function identifySheet(lines, titleBlock, label, index) {
    if (new RegExp(`^${SHEET_ID}$`, 'i').test(label)) return label.toUpperCase();
    const edges = [...lines.slice(0, 7), ...lines.slice(-7)];
    for (const evidence of [titleBlock, edges]) {
      const candidates = new Map();
      let bestRank = 0;
      for (const line of evidence) {
        const candidate = sheetCandidate(line, index);
        if (!candidate || candidate.rank < bestRank) continue;
        if (candidate.rank > bestRank) {
          candidates.clear();
          bestRank = candidate.rank;
        }
        candidates.set(sheetKey(candidate.number), candidate.number);
      }
      if (candidates.size === 1) return candidates.values().next().value;
      if (candidates.size) {
        const indexed = [...candidates].filter(([key]) => index?.has(key));
        return indexed.length === 1 ? indexed[0][1] : '';
      }
    }
    return '';
  }

  function classifyDocument(results, layouts, positions) {
    const indexPages = new Set();
    const index = new Map();
    const conflicts = new Set();
    for (const result of results) {
      const layoutRows = layouts[result.pageNumber - 1].rows;
      const rows = layoutRows.size ? layoutRows : readSheetIndex(result.text);
      if (rows.size) indexPages.add(result.pageNumber);
      for (const [key, row] of rows) {
        const previous = index.get(key);
        if (previous && previous.title.toLowerCase() !== row.title.toLowerCase()) conflicts.add(key);
        if (!previous) index.set(key, { ...row, page: result.pageNumber });
      }
    }
    for (const key of conflicts) index.delete(key);
    const fields = HvacSheetNavigation.resolveFields(layouts, index);
    const spatialSet = fields.filter(Boolean).length >= Math.max(3, Math.ceil(results.length * 0.12));
    const numbersByTitle = new Map();
    const titleKey = (title) => title.toUpperCase().replace(/\s+/g, ' ');
    for (const { number, title } of index.values()) {
      if (title.split(/\s+/).length < 3) continue;
      const key = titleKey(title);
      if (!numbersByTitle.has(key)) numbersByTitle.set(key, []);
      numbersByTitle.get(key).push(number);
    }

    for (const result of results) {
      const layout = layouts[result.pageNumber - 1];
      const field = fields[result.pageNumber - 1];
      const lines = textLines(result.text);
      const nativeLabel = new RegExp(`^${SHEET_ID}$`, 'i').test(result.pageLabel) ? result.pageLabel : '';
      let sheet = field?.number || nativeLabel || (!spatialSet ? identifySheet(lines, result.titleBlockLines, '', index) : '');
      result.sheets = [];
      result.categories = [];
      result.isAnyDiagram = false;
      result.indexPage = null;
      result.indexRows = [];
      result.inferredTitle = '';
      result.classificationSource = 'unclassified';

      if (indexPages.has(result.pageNumber)) {
        result.categories = ['sheet_index'];
        result.inferredTitle = 'Drawing Index';
        result.classificationSource = 'index_page';
        if (sheet) result.sheets = [sheet];
        if (field) positions.set(result.pageNumber, field);
        continue;
      }

      const headings = (field ? layout.titleNear(field) : spatialSet ? [] : [...result.titleBlockLines, ...lines.slice(0, 5)])
        .filter((line) => line.length <= 135 && !SHEET_REFERENCE_RE.test(line));
      const section = lines.slice(0, 6).find((line) => DIV23_SECTION_RE.test(line));
      if (!sheet && !section && !spatialSet) {
        const titleMatches = new Set(headings.map((line) => numbersByTitle.get(titleKey(line))).filter((numbers) => numbers?.length === 1).flat());
        if (titleMatches.size === 1) sheet = titleMatches.values().next().value;
      }
      const indexed = index.get(sheetKey(sheet));
      if (indexed) {
        if (!field) sheet = indexed.number;
        result.inferredTitle = indexed.title;
        result.categories = categoriesForTitle(indexed.title, sheet);
        result.classificationSource = 'sheet_index';
        result.indexPage = indexed.page;
      } else if (section && !sheet) {
        const sequence = TITLE_CATEGORIES[0][1];
        result.inferredTitle = lines.slice(0, 6).find((line) => sequence.test(line)) || section;
        result.categories = [sequence.test(result.inferredTitle) || /23\s?09\s?93/.test(section) ? 'sequence_of_ops' : 'spec'];
        result.classificationSource = 'section_heading';
      } else {
        for (const line of headings) {
          const categories = categoriesForTitle(line, sheet);
          if (!categories.length) continue;
          result.inferredTitle = line;
          result.categories = categories;
          result.classificationSource = field ? 'title_block' : 'page_heading';
          break;
        }
      }
      if (!result.inferredTitle) {
        result.inferredTitle = field ? 'Drawing sheet' : spatialSet ? 'Unidentified sheet' : (lines[0]?.slice(0, 135) || 'Untitled Sheet');
      }
      if (sheet) result.sheets = [sheet];
      if (field) positions.set(result.pageNumber, field);
      if (!result.categories.length) result.categories = ['unclassified'];
      result.isAnyDiagram = result.categories.some((c) => c === 'diagram' || c === 'control_diagram');
    }

    const matches = new Map();
    for (const result of results) {
      if (!result.sheets.length) continue;
      const id = sheetKey(result.sheets[0]);
      if (!matches.has(id)) matches.set(id, []);
      matches.get(id).push(result.pageNumber);
    }
    for (const result of results) {
      if (!indexPages.has(result.pageNumber)) continue;
      const rows = layouts[result.pageNumber - 1].rows;
      const items = rows.size ? rows : readSheetIndex(result.text);
      result.indexRows = [...items.values()].map(({number, title}) => {
        const pages = matches.get(sheetKey(number)) || [];
        return { number, title, page: pages.length === 1 ? pages[0] : null, duplicate: pages.length > 1 };
      });
    }
    return spatialSet;
  }

  function openPreview(bytes) {
    return pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false });
  }

  function unrotatePoint(x, y, width, height, turn) {
    switch (turn) {
      case 90: return [y, height - x];
      case 180: return [width - x, height - y];
      case 270: return [width - y, x];
      default: return [x, y];
    }
  }

  function makePerimeter(canvas) {
    const { width, height } = canvas;
    const mx = Math.round(width * TITLE_BLOCK_MARGIN);
    const my = Math.round(height * TITLE_BLOCK_MARGIN);
    const frame = document.createElement('canvas');
    frame.width = width;
    frame.height = height;
    const ctx = frame.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, width, height);
    for (const [x, y, w, h] of [[0, 0, width, my], [0, height - my, width, my],
      [0, my, mx, height - 2 * my], [width - mx, my, mx, height - 2 * my]]) {
      ctx.drawImage(canvas, x, y, w, h, x, y, w, h);
    }
    return frame;
  }

  function rotatedCanvas(source, turn) {
    const quarter = turn % 180;
    const rotated = document.createElement('canvas');
    rotated.width = quarter ? source.height : source.width;
    rotated.height = quarter ? source.width : source.height;
    const ctx = rotated.getContext('2d');
    ctx.translate(rotated.width / 2, rotated.height / 2);
    ctx.rotate(turn * Math.PI / 180);
    ctx.drawImage(source, -source.width / 2, -source.height / 2);
    return rotated;
  }

  function collectOcrLines(data, width, height, turn) {
    const lines = [];
    for (const { text, bbox, confidence, words } of data.lines) {
      const clean = text.trim();
      if (!clean || !bbox) continue;
      const rank = sheetCandidate(clean)?.rank || 0;
      if (turn && (confidence < (rank ? 48 : 65) || !/[a-z0-9]{2}/i.test(clean))) continue;
      const a = unrotatePoint(bbox.x0, bbox.y0, width, height, turn);
      const b = unrotatePoint(bbox.x1, bbox.y1, width, height, turn);
      const box = { x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) };
      const edge = isTitleBlockPoint((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2, width, height);
      lines.push({
        text: clean, bbox: box, edge, turn, score: confidence + 24 * rank + (turn ? 0 : 5),
        words: words.map(({ text, bbox }) => ({ text, bbox }))
      });
    }
    return lines;
  }

  function overlapsOcrLine(a, b) {
    const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
    if (w <= 0 || h <= 0) return false;
    return w * h >= 0.55 * Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0));
  }

  async function recognizePages(pdfDoc, pages, signal) {
    signal.throwIfAborted();
    if (!pages.length) return;
    const workerCount = Math.min(state.workerCount, pages.length);
    let started = 0;
    let completed = 0;
    updateProgress(25, `Starting OCR with ${workerCount} worker(s)...`);

    const controller = new AbortController();
    const workSignal = AbortSignal.any([signal, controller.signal]);
    const { promise: aborted, reject: rejectAbort } = Promise.withResolvers();
    workSignal.addEventListener('abort', () => rejectAbort(workSignal.reason), { once: true });

    const runWorker = async () => {
      let worker;
      const { promise: failed, reject: rejectWorker } = Promise.withResolvers();
      try {
        const ready = Tesseract.createWorker('eng', 1, { errorHandler: rejectWorker }).then((created) => {
          if (workSignal.aborted) {
            void created.terminate();
            return;
          }
          worker = created;
        });
        await Promise.race([ready, failed, aborted]);
        while (started < pages.length) {
          workSignal.throwIfAborted();
          const info = pages[started++];
          const page = await pdfDoc.getPage(info.pageNum);
          const scale = Math.min(190 / 72, 3600 / Math.max(info.pageW, info.pageH));
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          const ctx = canvas.getContext('2d');
          const render = page.render({ canvasContext: ctx, viewport });
          const cancelRender = () => render.cancel();
          workSignal.addEventListener('abort', cancelRender, { once: true });
          try {
            await render.promise;
          } finally {
            workSignal.removeEventListener('abort', cancelRender);
          }
          workSignal.throwIfAborted();

          const landscape = info.pageW > info.pageH;
          const recognize = (image, psm) => Promise.race([
            worker.recognize(image, { tessedit_pageseg_mode: psm }, { hocr: false, tsv: false }),
            failed,
            aborted
          ]);
          const { width, height } = canvas;
          const frame = makePerimeter(canvas);
          const { data: main } = await recognize(info.titleBlockOnly ? frame : canvas, landscape || info.titleBlockOnly ? '11' : '3');
          const lines = collectOcrLines(main, width, height, 0);
          const primaryTitle = identifySheet([], lines.filter((line) => line.edge).map((line) => line.text), '');
          const searchInterior = !primaryTitle && !readSheetIndex(main.text).size
            && !lines.slice(0, 6).some((line) => DIV23_SECTION_RE.test(line.text));
          for (const turn of [90, 180, 270]) {
            workSignal.throwIfAborted();
            const rotated = rotatedCanvas(searchInterior ? canvas : frame, turn);
            const { data } = await recognize(rotated, '11');
            rotated.width = rotated.height = 0;
            for (const line of collectOcrLines(data, width, height, turn)) {
              if (line.edge || (searchInterior && sheetCandidate(line.text)?.rank === 3)) {
                line.edge = true;
                lines.push(line);
              }
            }
          }
          const edges = [];
          const native = new Set(info.nativeEdges.map((line) => line.text.trim().toUpperCase().replace(/\s+/g, ' ')));
          for (const line of lines.filter((line) => line.edge).sort((a,b) => b.score - a.score)) {
            if (info.titleBlockOnly && native.has(line.text.toUpperCase().replace(/\s+/g, ' '))) continue;
            if (!edges.some((other) => overlapsOcrLine(line.bbox, other.bbox))) edges.push(line);
          }
          const selectedEdges = new Set(edges);
          const selected = lines.filter((line) => selectedEdges.has(line) || (
            !info.titleBlockOnly && !line.edge && !edges.some((other) => other.turn && overlapsOcrLine(line.bbox, other.bbox))
          ));
          info.ocr = { selected, edges, viewport, width, height };
          completed += 1;
          updateProgress(25 + Math.round(62 * completed / pages.length), `OCR finished ${completed} of ${pages.length} page(s)...`);
        }
      } finally {
        if (worker) await worker.terminate();
      }
    };

    const tasks = Array.from({ length: workerCount }, runWorker);
    try {
      await Promise.all(tasks);
    } finally {
      controller.abort();
      await Promise.allSettled(tasks);
    }
  }

  function addInvisibleWords(page, font, words, toPdfPoint) {
    const { beginText, endText, pushGraphicsState, popGraphicsState, setFontAndSize,
      setTextRenderingMode, TextRenderingMode, setTextMatrix, showText } = window.PDFLib;
    const fontKey = page.node.newFontDictionary(font.name, font.ref);
    const operators = [pushGraphicsState(), beginText(), setFontAndSize(fontKey, 1),
      setTextRenderingMode(TextRenderingMode.Invisible)];
    for (const word of words) {
      const text = sanitizeWinAnsi(word.text);
      const box = word.bbox;
      if (!text || !box || box.x1 <= box.x0 || box.y1 <= box.y0) continue;
      const [x, y] = toPdfPoint(box.x0, box.y1);
      const [endX, endY] = toPdfPoint(box.x1, box.y1);
      const [topX, topY] = toPdfPoint(box.x0, box.y0);
      const width = font.widthOfTextAtSize(text, 1);
      const height = font.heightAtSize(1, { descender: false });
      operators.push(
        setTextMatrix((endX - x) / width, (endY - y) / width, (topX - x) / height, (topY - y) / height, x, y),
        showText(font.encodeText(text))
      );
      if (operators.length >= 512) page.pushOperators(...operators.splice(0));
    }
    page.pushOperators(...operators, endText(), popGraphicsState());
  }

  function textGeometry(item, styles, viewport, measure) {
    if (!item.str?.trim() || !item.width || item.dir !== 'ltr') return null;
    const [a, b, c, d, x, y] = item.transform;
    const length = Math.hypot(a, b);
    if (!length || !Math.hypot(c, d)) return null;
    const style = styles[item.fontName];
    const top = Number.isFinite(style?.ascent) ? style.ascent : 0.85;
    const bottom = Number.isFinite(style?.descent) ? Math.min(0, style.descent) : -0.15;
    const text = item.str.trim().replace(/\s+/g, ' ');
    const point = (advance, rise) => [x + a * advance / length + c * rise, y + b * advance / length + d * rise];
    const [vx, vy] = viewport.convertToViewportPoint(x, y);
    const [endX, endY] = viewport.convertToViewportPoint(...point(item.width, 0));
    const horizontal = endX > vx && Math.abs(endY - vy) <= (endX - vx) * 0.25;
    function box(start, end) {
      const quad = [point(start, top), point(end, top), point(start, bottom), point(end, bottom)];
      const displayed = quad.map(([px, py]) => viewport.convertToViewportPoint(px, py));
      const bounds = (coords) => {
        const xs = coords.map(([qx]) => qx), ys = coords.map(([, qy]) => qy);
        return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      };
      const [x0,y0,x1,y1] = bounds(displayed);
      return { quad, rect: bounds(quad), x0, y0, x1, y1 };
    }
    function part(start, count) {
      if (!start && count === item.str.length) return box(0, item.width);
      measure.font = `16px ${style?.fontFamily || 'sans-serif'}`;
      const textWidth = measure.measureText(item.str).width;
      if (!textWidth) return null;
      const offset = (index) => item.width * measure.measureText(item.str.slice(0, index)).width / textWidth;
      return box(offset(start), offset(start + count));
    }
    return { text, horizontal, baseline: vy, ...box(0, item.width), part };
  }

  function pageLayout(fragments, viewport) {
    const rows = HvacSheetNavigation.readTable(fragments, viewport.width, viewport.height);
    const candidates = HvacSheetNavigation.fieldCandidates(fragments, viewport.width, viewport.height);
    // Keep nearby title lines only, with the ID field in display coordinates.
    const vicinity = fragments.filter((part) => candidates.some((id) =>
      part.y1 < id.label.y0 && id.label.y0 - part.y1 < viewport.height * 0.22 &&
      part.x0 >= id.x0 - viewport.width * 0.025 && part.x1 <= id.x1 + viewport.width * 0.025
    )).map(({text}) => text);
    return { rows, candidates, titleNear: () => vicinity.filter((text) => !/^(?:\d+|SHEET|ID)$/i.test(text)) };
  }

  async function finishPdfNavigation(bytes, results, signal) {
    updateProgress(94, 'Matching the drawing index and sheet IDs...');
    const { PDFDocument, PDFHexString, PDFName, moveTo, lineTo, closePath, fill, setFillingRgbColor,
      setGraphicsState } = window.PDFLib;
    const output = await PDFDocument.load(bytes, { updateMetadata: false });
    const pages = output.getPages();
    const task = openPreview(bytes);
    const cancel = () => void task.destroy().catch(() => {});
    signal.addEventListener('abort', cancel, { once: true });
    const measure = document.createElement('canvas').getContext('2d');
    const ctx = output.context;
    let indexLinks = 0;
    try {
      const preview = await task.promise;
      const layouts = [];
      for (const result of results) {
        signal.throwIfAborted();
        const page = await preview.getPage(result.pageNumber);
        const viewport = page.getViewport({ scale: 1 });
        const { items, styles } = await page.getTextContent();
        const fragments = items.map((item) => textGeometry(item, styles, viewport, measure)).filter(Boolean);
        layouts.push(pageLayout(fragments, viewport));
        page.cleanup();
      }
      const positions = new Map();
      const spatialSet = classifyDocument(results, layouts, positions);
      const lookalikes = results.map((result) => [...result.text.matchAll(EQUIPMENT_LOOKALIKE_RE)].map((match) => match[0].toUpperCase()));
      const aliases = HvacSheetNavigation.equipmentAliases(results, lookalikes);
      for (let i = 0; i < results.length; i++) {
        const result = results[i];
        const candidates = [...result.tags, ...lookalikes[i].filter((tag) => aliases.has(tag))];
        result.tags = [...new Set(candidates.map((tag) => aliases.get(tag) || tag))].sort();
      }
      const takeoff = buildTakeoff(results);
      buildNativePdfBookmarks(output, results, pages, takeoff);
      updateProgress(97, 'Adding drawing index links and highlighted references...');
      for (const result of results) {
        signal.throwIfAborted();
        const refs = new Map();
        const sheet = result.sheets[0];
        const field = positions.get(result.pageNumber);
        if (sheet && field) refs.set(sheet, { ...field, priority: 100 });
        const tags = new Set(result.tags);
        const addSheetByText = sheet && !field && !spatialSet;
        if (tags.size || addSheetByText) {
          const previewPage = await preview.getPage(result.pageNumber);
          const viewport = previewPage.getViewport({ scale: 1 });
          const { items, styles } = await previewPage.getTextContent();
          for (const item of items) {
            if (!item.str) continue;
            const hits = [...item.str.matchAll(EQUIPMENT_TAG_RE), ...item.str.matchAll(EQUIPMENT_LOOKALIKE_RE)]
              .map((match) => ({ match, key: aliases.get(match[0].toUpperCase()) || match[0].toUpperCase() }))
              .filter((hit) => tags.has(hit.key));
            if (addSheetByText) {
              const match = [...item.str.matchAll(SHEET_NO_RE)].find((m) => sheetKey(m[0]) === sheetKey(sheet));
              if (match) hits.push({ match, key: sheet });
            }
            if (!hits.length) continue;
            const geometry = textGeometry(item, styles, viewport, measure);
            if (!geometry) continue;
            const edge = isTitleBlockPoint(geometry.x0, geometry.y0, viewport.width, viewport.height);
            for (const { match, key } of hits) {
              const exact = match[0].toUpperCase() === key;
              const rank = key === sheet ? sheetCandidate(item.str.trim())?.rank || 0 : 0;
              const priority = rank * 2 + (key === sheet && edge ? 1 : 0) + (exact ? 2 : 1);
              if ((refs.get(key)?.priority || 0) >= priority) continue;
              const part = geometry.part(match.index, match[0].length);
              if (!part) continue;
              const [left, low, right, high] = previewPage.view;
              const [x0,y0,x1,y1] = part.rect;
              if (x0 < left - 1 || y0 < low - 1 || x1 > right + 1 || y1 > high + 1) continue;
              refs.set(key, { ...part, priority });
            }
          }
          previewPage.cleanup();
        }
        const page = pages[result.pageNumber - 1];
        const existingAnnotations = page.node.Annots();
        const existingNames = new Set();
        for (let i = 0; i < (existingAnnotations?.size() || 0); i++) {
          const annot = existingAnnotations.lookup(i);
          const name = annot?.get?.(PDFName.of('NM'))?.decodeText?.();
          if (name) existingNames.add(name);
        }
        indexLinks += [...existingNames].filter((name) => name.startsWith('HVAC OCR Studio index ')).length;
        const annotations = existingAnnotations || ctx.obj([]);
        for (const [key, { quad, rect }] of refs) {
          const annotationName = `HVAC OCR Studio p${result.pageNumber} ${key}`;
          if (existingNames.has(annotationName)) continue;
          const [left, bottom, right, top] = rect;
          const relative = quad.map(([x, y]) => [x - left, y - bottom]);
          const appearance = ctx.formXObject([
            setGraphicsState('Marker'), setFillingRgbColor(1, 0.85, 0),
            moveTo(...relative[0]), lineTo(...relative[1]), lineTo(...relative[3]),
            lineTo(...relative[2]), closePath(), fill()
          ], {
            BBox: ctx.obj([0, 0, right - left, top - bottom]),
            Resources: ctx.obj({ ExtGState: { Marker: { Type: 'ExtGState', BM: 'Multiply', ca: 0.38 } } })
          });
          const annot = ctx.obj({
            Type: 'Annot', Subtype: 'Highlight', Rect: ctx.obj(rect), QuadPoints: ctx.obj(quad.flat()),
            C: ctx.obj([1, 0.85, 0]), CA: 0.38, F: 4, P: page.ref,
            AP: { N: ctx.register(appearance) }, NM: PDFHexString.fromText(annotationName),
            T: PDFHexString.fromText('HVAC OCR Studio'), Subj: PDFHexString.fromText('Bookmark reference'),
            Contents: PDFHexString.fromText(key)
          });
          annotations.push(ctx.register(annot));
        }
        const index = layouts[result.pageNumber - 1].rows;
        for (const row of result.indexRows) {
          const rect = index.get(sheetKey(row.number))?.rect;
          const name = `HVAC OCR Studio index p${result.pageNumber} ${row.number}`;
          if (!rect || !row.page || row.page === result.pageNumber || existingNames.has(name)) continue;
          const dest = ctx.obj([pages[row.page - 1].ref, PDFName.of('Fit')]);
          annotations.push(ctx.register(ctx.obj({
            Type: 'Annot', Subtype: 'Link', Rect: ctx.obj(rect), Border: ctx.obj([0,0,0]), Dest: dest,
            NM: PDFHexString.fromText(name)
          })));
          indexLinks++;
        }
        if (!existingAnnotations && annotations.size()) page.node.set(PDFName.of('Annots'), annotations);
      }
      signal.throwIfAborted();
      return { bytes: await output.save({ updateFieldAppearances: false }), indexLinks, takeoff };
    } finally {
      signal.removeEventListener('abort', cancel);
      if (!signal.aborted) await task.destroy();
    }
  }

  function buildNativePdfBookmarks(pdf, results, pages, takeoff) {
    const { PDFDict, PDFHexString, PDFName, PDFNumber, PDFRef } = window.PDFLib;
    const ctx = pdf.context;
    const sections = [
      ['Drawing Index', (r) => r.categories.includes('sheet_index')],
      ['Drawing Sheets', (r) => r.sheets.length && !r.categories.includes('sheet_index')],
      ['Floor Plans', (r) => r.categories.includes('floorplan')],
      ['Schedules', (r) => r.categories.includes('schedule')],
      ['Control Diagrams', (r) => r.categories.includes('control_diagram')],
      ['Sequence of Operations', (r) => r.categories.includes('sequence_of_ops')],
      ['All Diagrams & Schematics', (r) => r.isAnyDiagram],
      ['Specifications (Div 23)', (r) => r.categories.includes('spec')],
      ['Details', (r) => r.categories.includes('detail')],
      ['General Notes & Legends', (r) => r.categories.includes('general')]
    ].map(([title, matches]) => ({
      title,
      children: results.filter(matches).map((r) => ({
        title: `${r.sheets[0] ? '[' + r.sheets[0] + '] ' : ''}${r.inferredTitle} (p.${r.pageNumber})`,
        page: r.pageNumber
      }))
    })).filter((section) => section.children.length);

    const scope = Object.entries(HvacControlsTakeoff.kinds).map(([kind, title]) => ({
      title,
      children: takeoff.references.filter((ref) => ref.kind === kind).map((ref) => ({
        title: `${ref.page} · ${ref.heading}`, page: ref.pageNumber
      }))
    })).filter((group) => group.children.length);
    if (scope.length) sections.splice(0, 0, { title: 'Controls Takeoff', children: scope });

    const tags = new Map();
    for (const r of results) {
      for (const tag of r.tags) {
        if (!tags.has(tag)) tags.set(tag, []);
        tags.get(tag).push({ title: `${r.sheets[0] || CAT_LABELS[r.categories[0]] || 'Sheet'} (p.${r.pageNumber})`, page: r.pageNumber });
      }
    }
    if (tags.size) sections.push({
      title: 'Equipment Cross-Reference',
      children: [...tags.keys()].sort().map((tag) => ({ title: tag, children: tags.get(tag) }))
    });
    if (!sections.length) return;

    const outlines = PDFName.of('Outlines');
    let rootRef = pdf.catalog.get(outlines);
    let root = pdf.catalog.lookupMaybe(outlines, PDFDict);
    if (!(rootRef instanceof PDFRef)) {
      root ??= ctx.obj({ Type: outlines });
      rootRef = ctx.register(root);
      pdf.catalog.set(outlines, rootRef);
    }

    function appendItems(parent, parentRef, items) {
      const first = PDFName.of('First');
      const last = PDFName.of('Last');
      const count = PDFName.of('Count');
      let previous = parent.get(last);
      let visible = 0;
      for (const item of items) {
        const ref = ctx.nextRef();
        const dict = ctx.obj({ Title: PDFHexString.fromText(item.title), Parent: parentRef });
        let target = item;
        while (target.children) target = target.children[0];
        dict.set(PDFName.of('Dest'), ctx.obj([pages[target.page - 1].ref, PDFName.of('Fit')]));
        if (item.children) visible += appendItems(dict, ref, item.children);
        ctx.assign(ref, dict);
        if (previous) {
          dict.set(PDFName.of('Prev'), previous);
          ctx.lookup(previous, PDFDict).set(PDFName.of('Next'), ref);
        } else {
          parent.set(first, ref);
        }
        previous = ref;
        visible += 1;
      }
      parent.set(last, previous);
      parent.set(count, PDFNumber.of((parent.lookupMaybe(count, PDFNumber)?.asNumber() ?? 0) + visible));
      return visible;
    }

    appendItems(root, rootRef, sections);
    pdf.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  }

  async function processPdfBuffer(arrayBuffer, signal, existingTextOnly) {
    const pdfBytes = new Uint8Array(arrayBuffer);
    const previewTask = openPreview(pdfBytes);
    const cancelPreview = () => void previewTask.destroy().catch(() => {});
    signal.addEventListener('abort', cancelPreview, { once: true });
    const results = [];

    try {
      const pdfDoc = await previewTask.promise;
      const total = pdfDoc.numPages;
      const pageLabels = await pdfDoc.getPageLabels();
      const pageMeta = [];
      const ocrPages = [];
      for (let pageNum = 1; pageNum <= total; pageNum++) {
        signal.throwIfAborted();
        const page = await pdfDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale: 1 });
        const { items } = await page.getTextContent();
        const nativeText = items.map((it) => it.str + (it.hasEOL ? '\n' : ' ')).join('').trim();
        const nativeLines = items.filter((it) => it.str.trim()).map((it) => {
          const [x, y] = viewport.convertToViewportPoint(it.transform[4], it.transform[5]);
          return { text: it.str, bbox: { x0: x, y0: y - it.height, y1: y } };
        });
        const nativeEdges = nativeLines.filter(({ bbox, text }) =>
          isTitleBlockPoint(bbox.x0, bbox.y1, viewport.width, viewport.height) || sheetCandidate(text.trim())?.rank === 3
        );
        const info = { pageNum, pageW: viewport.width, pageH: viewport.height, nativeText, nativeLines, nativeEdges, titleBlockOnly: false };
        if (!existingTextOnly) {
          if (nativeText.length < 80) {
            ocrPages.push(info);
          } else if (!identifySheet([], nativeEdges.map((line) => line.text), pageLabels?.[pageNum - 1] || '')
              && !readSheetIndex(nativeText).size) {
            const operators = await page.getOperatorList();
            const { paintImageXObject, paintInlineImageXObject, paintInlineImageXObjectGroup, paintImageXObjectRepeat } = pdfjsLib.OPS;
            if (operators.fnArray.some((op) => [paintImageXObject, paintInlineImageXObject, paintInlineImageXObjectGroup, paintImageXObjectRepeat].includes(op))) {
              info.titleBlockOnly = true;
              ocrPages.push(info);
            }
          }
        }
        page.cleanup();
        pageMeta.push(info);
        updateProgress(5 + Math.round(pageNum / total * 18), `Inspected page ${pageNum} of ${total}...`);
      }

      await recognizePages(pdfDoc, ocrPages, signal);
      signal.throwIfAborted();

      updateProgress(90, 'Building searchable PDF and bookmarks...');
      const { PDFDocument, StandardFonts } = window.PDFLib;
      const outPdf = await PDFDocument.load(pdfBytes, { updateMetadata: false });
      const pages = outPdf.getPages();
      const helvetica = await outPdf.embedFont(StandardFonts.Helvetica);
      for (const info of pageMeta) {
        let finalText = info.nativeText;
        let lines = info.nativeLines;
        const { ocr } = info;
        if (ocr?.selected.length) {
          const page = pages[info.pageNum - 1];
          const recognized = ocr.selected.map((line) => line.text).join('\n');
          const hasNative = info.nativeText && !info.nativeText.split('\n').every((line) => recognized.includes(line));
          finalText = hasNative ? info.nativeText + '\n' + recognized : recognized;
          lines = ocr.selected;
          const byTurn = new Map();
          for (const { turn, words } of ocr.selected) {
            if (!byTurn.has(turn)) byTurn.set(turn, []);
            byTurn.get(turn).push(...words);
          }
          for (const [turn, words] of byTurn) {
            addInvisibleWords(page, helvetica, words, (x, y) => {
              const [px, py] = unrotatePoint(x, y, ocr.width, ocr.height, turn);
              return ocr.viewport.convertToPdfPoint(px, py);
            });
          }
        }
        const entities = extractEntities(finalText);
        const textHeight = ocr?.selected.length ? ocr.viewport.height : info.pageH;
        const struct = analyzeStructure(lines, textHeight, info.pageH);
        struct.titleBlockLines = [...new Set([
          ...(ocr?.edges.map((line) => line.text) || []), ...info.nativeEdges.map((line) => line.text)
        ])];
        results.push({
          pageNumber: info.pageNum,
          pageLabel: pageLabels?.[info.pageNum - 1] || '',
          ocrWarning: existingTextOnly && !finalText ? 'No existing text. Run OCR in Revu or HVAC OCR Studio.' : '',
          ocrApplied: Boolean(ocr?.selected.length),
          text: finalText,
          ...entities,
          ...struct
        });
      }
      const searchable = await outPdf.save({ updateFieldAppearances: false });
      const output = await finishPdfNavigation(searchable, results, signal);
      return { ...output, results };
    } finally {
      signal.removeEventListener('abort', cancelPreview);
      if (!signal.aborted) await previewTask.destroy();
    }
  }

  const formatCount = (n, singular, plural = singular + 's') => `${n} ${n === 1 ? singular : plural}`;

  function showResult(output) {
    state.searchablePdfBytes = output.bytes;
    state.results = output.results;
    state.takeoff = output.takeoff;
    el.outputName.textContent = `${baseStem()}_searchable.pdf`;
    const identified = output.results.filter((page) => page.sheets.length).length;
    el.resultSummary.textContent = [
      formatCount(output.results.length, 'page processed', 'pages processed'),
      formatCount(identified, 'sheet identified', 'sheets identified'),
      formatCount(output.indexLinks, 'index link')
    ].join(' · ');
    const review = output.results.flatMap((page) => page.indexRows).filter((row) => !row.page).length;
    const blank = output.results.filter((page) => !page.text.trim()).length;
    const warnings = [];
    if (review) warnings.push(`${formatCount(review, 'index entry needs', 'index entries need')} review. See the JSON report.`);
    if (blank) warnings.push(`No text detected on ${formatCount(blank, 'page')}.`);
    el.resultWarning.textContent = warnings.join(' ');
    el.resultWarning.hidden = !warnings.length;
    el.progressStrip.hidden = true;
    el.exportGroup.hidden = false;
    el.auxiliary.hidden = false;
    el.btnDownloadPdf.focus();
  }

  function showChooser() {
    state.searchablePdfBytes = null;
    state.results = [];
    state.takeoff = null;
    el.exportGroup.hidden = true;
    el.progressStrip.hidden = true;
    el.choosePane.hidden = false;
    el.auxiliary.hidden = false;
    el.btnChoose.focus();
  }

  function showError(message) {
    el.notice.textContent = '';
    el.processingError.textContent = message;
    el.processingError.hidden = false;
  }

  function describeError(error) {
    if (error.name === 'PasswordException' || /encrypted|password/i.test(error.message)) {
      return 'This PDF is locked. Save an unlocked copy in your PDF viewer, then choose it here.';
    }
    if (error.name === 'InvalidPDFException' || /no pdf header|invalid pdf/i.test(error.message)) {
      return 'This PDF could not be read. Open it in your PDF viewer and save a new copy, then try again.';
    }
    return 'The PDF could not be processed. Try it again, or save a new copy from your PDF viewer and retry.';
  }

  async function runJob(fileName, readBuffer, existingTextOnly = el.existingTextOnly.checked) {
    if (state.controller) return;
    if (!window.pdfjsLib || !window.PDFLib || !window.HvacSheetNavigation || (!existingTextOnly && !window.Tesseract)) {
      showError('The PDF tools did not load. Check your connection, then reload this page.');
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    state.controller = controller;
    state.fileName = fileName;
    el.processingError.hidden = true;
    el.notice.textContent = '';
    el.activeFileName.textContent = fileName;
    el.btnCancel.disabled = false;
    el.choosePane.hidden = true;
    el.auxiliary.hidden = true;
    el.exportGroup.hidden = true;
    el.progressStrip.hidden = false;
    updateProgress(0, 'Reading the PDF…');
    el.progressHeading.focus();

    try {
      const buffer = await readBuffer();
      signal.throwIfAborted();
      const output = await processPdfBuffer(buffer, signal, existingTextOnly);
      signal.throwIfAborted();
      showResult(output);
    } catch (error) {
      showChooser();
      if (signal.aborted) {
        el.notice.textContent = 'Processing canceled.';
      } else {
        console.error(error);
        showError(describeError(error));
      }
    } finally {
      state.controller = null;
    }
  }

  function updateProgress(pct, label) {
    const value = Math.round(Math.max(0, Math.min(100, pct)));
    el.progressBar.value = value;
    el.progressMeta.textContent = `${value}%`;
    el.progressLabel.textContent = label;
  }

  // Built-in sample with a drawing index, scanned sheets and specifications.
  async function createSamplePdf() {
    const { PDFDocument } = window.PDFLib;
    const pdfDoc = await PDFDocument.create();
    const indexPage = pdfDoc.addPage([792, 528]);
    indexPage.drawText('MECHANICAL DRAWING INDEX', { x: 45, y: 475, size: 22 });
    [
      ['SHEET NO.', 'SHEET TITLE'],
      ['M-101', 'MECHANICAL FLOOR PLAN - LEVEL 1'],
      ['M-601', 'MECHANICAL EQUIPMENT SCHEDULE'],
      ['M-701', 'DDC CONTROL DIAGRAM']
    ].forEach(([number, title], index) => {
      const y = 443 - 32 * index;
      indexPage.drawText(number, { x: 45, y, size: 14 });
      indexPage.drawText(title, { x: 170, y, size: 14 });
    });

    async function addRasterPage(wPx, hPx, drawFn, wPt, hPt) {
      const c = document.createElement('canvas');
      c.width = wPx;
      c.height = hPx;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, wPx, hPx);
      drawFn(ctx, wPx, hPx);
      const png = await new Promise((res) => c.toBlob((b) => b.arrayBuffer().then((buf) => res(new Uint8Array(buf))), 'image/png'));
      const img = await pdfDoc.embedPng(png);
      const pg = pdfDoc.addPage([wPt, hPt]);
      pg.drawImage(img, { x: 0, y: 0, width: wPt, height: hPt });
    }

    function drawVertTitleBlock(ctx, w, h, sheetNo, sheetTitle) {
      const tbX = Math.round(w * 0.82);
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 4;
      ctx.strokeRect(30, 30, w - 60, h - 60);
      ctx.beginPath();
      ctx.moveTo(tbX, 30);
      ctx.lineTo(tbX, h - 30);
      ctx.stroke();
      ctx.save();
      ctx.translate(tbX + 55, h - 70);
      ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = '#111827';
      ctx.font = 'bold 34px sans-serif';
      ctx.fillText(`SHEET ${sheetNo}  |  ${sheetTitle}`, 0, 0);
      ctx.font = '25px sans-serif';
      ctx.fillText('PROJECT: NORTH TOWER HVAC   SCALE: 1/8" = 1\'-0"   DATE: 2026-11-23', 0, 56);
      ctx.restore();
    }

    await addRasterPage(1800, 1200, (ctx, w, h) => {
      drawVertTitleBlock(ctx, w, h, 'M-101', 'FLOOR PLAN');
      ctx.fillStyle = '#111827';
      ctx.font = 'bold 46px sans-serif';
      ctx.fillText('MECHANICAL FLOOR PLAN - LEVEL 1', 70, 115);
      ctx.font = '28px sans-serif';
      ctx.fillText('AHU-1   4500 CFM   MAIN MECHANICAL ROOM', 70, 260);
      ctx.fillText('VAV-101   650 CFM   12x10 DUCT   CONFERENCE', 70, 340);
      ctx.fillText('VAV-102   850 CFM   14x10 DUCT   OPEN OFFICE', 70, 420);
      ctx.fillText('EF-2   1200 CFM   ROOF EXHAUST FAN', 70, 500);
      ctx.fillText('RTU-1   15 TONS   6000 CFM   ROOFTOP', 70, 580);
    }, 792, 528);

    await addRasterPage(1800, 1200, (ctx, w, h) => {
      drawVertTitleBlock(ctx, w, h, 'M-601', 'SCHEDULES');
      ctx.fillStyle = '#111827';
      ctx.font = 'bold 46px sans-serif';
      ctx.fillText('MECHANICAL EQUIPMENT SCHEDULE', 70, 115);
      ctx.font = '26px sans-serif';
      ctx.fillText('AHU-1    AIR HANDLER      4500 CFM    2.5 IN.WG   45 GPM    10 HP', 70, 260);
      ctx.fillText('RTU-1    ROOFTOP UNIT     6000 CFM    1.8 IN.WG   15 TONS   15 HP', 70, 340);
      ctx.fillText('VAV-101  VAV TERMINAL      650 CFM    0.5 IN.WG   24 MBH', 70, 420);
      ctx.fillText('VAV-102  VAV TERMINAL      850 CFM    0.5 IN.WG   32 MBH', 70, 500);
      ctx.fillText('EF-2     EXHAUST FAN      1200 CFM    0.75 IN.WG  1 HP', 70, 580);
    }, 792, 528);

    await addRasterPage(1800, 1200, (ctx, w, h) => {
      drawVertTitleBlock(ctx, w, h, 'M-701', 'CONTROL DIAGRAM');
      ctx.fillStyle = '#111827';
      ctx.font = 'bold 46px sans-serif';
      ctx.fillText('AHU-1 & VAV DDC CONTROL DIAGRAM', 70, 115);
      ctx.font = '26px sans-serif';
      ctx.fillText('AHU-1 SUPPLY FAN VFD-1 -> DUCT STATIC PRESSURE (1.5 IN.WG)', 70, 260);
      ctx.fillText('AHU-1 CHW VALVE -> 45 GPM MODULATING CONTROL (55F)', 70, 340);
      ctx.fillText('VAV-101 & VAV-102 -> BACNET MS/TP CONTROLLERS', 70, 420);
      ctx.fillText('EF-2 INTERLOCKED WITH AHU-1 OCCUPIED STATUS', 70, 500);
      ctx.fillText('RTU-1 ECONOMIZER DAMPER & CO2 VENTILATION', 70, 580);
    }, 792, 528);

    await addRasterPage(1275, 1650, (ctx) => {
      ctx.fillStyle = '#111827';
      ctx.font = 'bold 38px sans-serif';
      ctx.fillText('SECTION 23 09 93', 90, 125);
      ctx.fillText('SEQUENCE OF OPERATIONS FOR HVAC CONTROLS', 90, 178);
      ctx.font = '25px sans-serif';
      ctx.fillText('1.01 RELATED: SECTION 23 05 00 AND SECTION 23 74 13.', 90, 290);
      ctx.fillText('2.01 AHU-1: START SUPPLY FAN VIA VFD-1 AT 4500 CFM.', 90, 380);
      ctx.fillText('2.02 CHW VALVE (45 GPM) MAINTAINS 55F DISCHARGE AIR.', 90, 440);
      ctx.fillText('2.03 START EF-2 WHEN AHU-1 IS PROVEN RUNNING.', 90, 500);
      ctx.fillText('3.01 MODULATE VAV-101 (650 CFM) AND VAV-102 (850 CFM).', 90, 590);
      ctx.fillText('3.02 RTU-1 (15 TONS, 6000 CFM) STAGES COOLING ON CALL.', 90, 650);
    }, 612, 792);

    const bytes = await pdfDoc.save();
    return bytes.buffer;
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function baseStem() {
    return (state.fileName || 'hvac_document').replace(/\.pdf$/i, '').replace(/_searchable(?: \(\d+\))?$/i, '');
  }

  function acceptFiles(files) {
    if (!files?.length || state.controller) return;
    if (files.length !== 1) {
      showError('Choose one PDF at a time.');
      return;
    }
    const file = files[0];
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      showError('Choose a PDF file.');
      return;
    }
    if (!file.size) {
      showError('This PDF is empty. Choose another copy.');
      return;
    }
    void runJob(file.name, () => file.arrayBuffer());
  }

  el.btnChoose.addEventListener('click', () => el.pdfInput.click());
  el.pdfInput.addEventListener('change', () => {
    acceptFiles(el.pdfInput.files);
    el.pdfInput.value = '';
  });
  el.btnNewFile.addEventListener('click', () => el.pdfInput.click());
  el.btnLoadSample.addEventListener('click', () => void runJob('sample_hvac_package.pdf', createSamplePdf, false));
  el.btnCancel.addEventListener('click', () => {
    el.btnCancel.disabled = true;
    state.controller?.abort(new Error('Processing canceled.'));
  });

  window.addEventListener('dragover', (event) => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  });
  window.addEventListener('drop', (event) => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  });
  el.dropZone.addEventListener('dragover', (event) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.dataTransfer.dropEffect = 'copy';
    el.dropZone.classList.add('drop-active');
  });
  el.dropZone.addEventListener('dragleave', (event) => {
    if (!(event.relatedTarget instanceof Node) || !el.dropZone.contains(event.relatedTarget)) el.dropZone.classList.remove('drop-active');
  });
  el.dropZone.addEventListener('drop', (event) => {
    el.dropZone.classList.remove('drop-active');
    acceptFiles(event.dataTransfer?.files);
  });

  el.btnDownloadPdf.addEventListener('click', () => {
    if (state.searchablePdfBytes) {
      triggerDownload(new Blob([state.searchablePdfBytes], { type: 'application/pdf' }), `${baseStem()}_searchable.pdf`);
    }
  });

  el.btnDownloadTxt.addEventListener('click', () => {
    const txt = state.results.map((r) => `=== PAGE ${r.pageNumber} ===\n${r.text}\n`).join('\n');
    triggerDownload(new Blob([txt], { type: 'text/plain;charset=utf-8' }), `${baseStem()}_text.txt`);
  });

  el.btnDownloadJson.addEventListener('click', () => {
    const payload = {
      source_file: state.fileName,
      total_pages: state.results.length,
      links: {
        drawing_index: state.results.filter((r) => r.categories.includes('sheet_index')).map((r) => r.pageNumber),
        floorplans: state.results.filter((r) => r.categories.includes('floorplan')).map((r) => ({ page: r.pageNumber, sheets: r.sheets, title: r.inferredTitle })),
        control_diagrams: state.results.filter((r) => r.categories.includes('control_diagram')).map((r) => ({ page: r.pageNumber, sheets: r.sheets, title: r.inferredTitle })),
        sequence_of_operations: state.results.filter((r) => r.categories.includes('sequence_of_ops')).map((r) => ({ page: r.pageNumber, sheets: r.sheets, title: r.inferredTitle })),
        all_diagrams: state.results.filter((r) => r.isAnyDiagram).map((r) => ({ page: r.pageNumber, sheets: r.sheets, title: r.inferredTitle })),
        schedules: state.results.filter((r) => r.categories.includes('schedule')).map((r) => ({ page: r.pageNumber, sheets: r.sheets, title: r.inferredTitle }))
      },
      pages: state.results
    };
    triggerDownload(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `${baseStem()}_extracted.json`);
  });

  el.btnDownloadTakeoff.addEventListener('click', () => {
    if (!state.takeoff) return;
    const content = [state.takeoff.headers, ...state.takeoff.rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    triggerDownload(new Blob(['\uFEFF', content], { type: 'text/csv;charset=utf-8' }), `${baseStem()}_controls_takeoff.csv`);
  });

  el.btnDownloadCsv.addEventListener('click', () => {
    const header = ['page_number', 'categories', 'inferred_title', 'sheet_numbers', 'equipment_tags', 'capacities', 'csi_sections', 'title_block'];
    const rows = state.results.map((r) =>
      [r.pageNumber, r.categories.join('; '), r.inferredTitle, r.sheets.join('; '), r.tags.join('; '), r.capacities.join('; '), r.csi.join('; '), r.titleBlockLines.join(' | ')]
        .map(csvCell)
        .join(',')
    );
    triggerDownload(new Blob([[header.join(','), ...rows].join('\r\n')], { type: 'text/csv;charset=utf-8' }), `${baseStem()}_extracted.csv`);
  });
})();
