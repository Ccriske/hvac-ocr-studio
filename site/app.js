(function () {
  'use strict';

  if (window.pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }

  // Regex extractors
  const { EQUIPMENT_TAG_RE, normalizeTag, buildTakeoff, csvCell } = HvacControlsTakeoff;
  const { mechanicalSection, isMechanical, bookmarkLabel, shortLabel, scanBidNotes } = HvacBidReview;
  const { documentRole, identifySpecifications, precedingRequirement, scanControlsSpecification, compareRequirements } = HvacSpecReview;
  const MARKER = [1, 0.85, 0];
  const FIND_MARKER = [0.2, 0.6, 1];
  const TAG_MARKER = [0.4, 0.85, 0.4];
  const EQUIPMENT_LOOKALIKE_RE = new RegExp(EQUIPMENT_TAG_RE.source.replace(String.raw`\d{1,4}`, String.raw`O\d{1,3}`), 'gi');
  const SHEET_ID = String.raw`(?:[AGCSTELPFIHM]|M[HPCDESXFG]|H[MV]|A[DS]|E[DL]|FP|PL)(?:[ \t]*[-–—][ \t]*|[ \t])?\d{1,4}(?:[ \t]*\.[ \t]*\d{1,3})?[A-Z]?`;
  const SHEET_NO_RE = new RegExp(String.raw`(?<!\w)${SHEET_ID}(?![\w.]|[-–—]\d)`, 'gi');
  const INDEX_ROW_RE = new RegExp(String.raw`^(${SHEET_ID})(?![\w.]|[-–—]\d)(?:\s|[:|–—-]|$)\s*[:|–—-]*\s*(.*)$`, 'i');
  const INDEX_HEADING_RE = /^(?:(?:MECHANICAL|HVAC|PROJECT|CONTRACT)\s+)?(?:DRAWING\s+(?:INDEX|LIST)|SHEET\s+(?:INDEX|LIST)(?:\s+SCHEDULE)?|(?:INDEX|LIST)\s+OF\s+(?:DRAWINGS|SHEETS))\b/i;
  const INDEX_COLUMNS_RE = /^(?:SHEET|DRAWING)\b\s*(?:NO\.?|NUMBER|#|ID)\s*[:|\-]?\s*(?:(?:SHEET|DRAWING)\s*)?(?:TITLE|NAME|DESCRIPTION)\s*$/i;
  const INDEX_PAGE_TITLE_RE = /\b(?:INDEX|COVER|TITLE\s+SHEET|SHEET\s+LIST|DRAWING\s+LIST|LIST\s+OF\s+(?:DRAWINGS|SHEETS))\b/i;
  const SHEET_REFERENCE_RE = /\b(?:SEE|REFER TO|CONTINUED ON|SHOWN ON|PER\s+(?:SHEET|DRAWING))\b/i;
  const DIV23_SECTION_RE = /^SECTION\s+23\s?\d{2}\s?\d{2}\b/i;

  const state = {
    fileName: '',
    specificationsFile: '',
    sources: [],
    searchablePdfBytes: null,
    controller: null,
    workerCount: Math.max(1, Math.min(navigator.hardwareConcurrency || 4, 4)),
    results: [],
    takeoff: null,
    specifications: null,
    files: [],
    previousFiles: [],
    changes: null
  };

  const el = Object.fromEntries([
    'choosePane', 'auxiliary', 'dropZone', 'pdfInput', 'btnChoose',
    'btnPrepare', 'selectedFiles', 'typePrompt', 'typePromptHeading', 'typeChoices', 'btnConfirmTypes', 'btnCancelTypes',
    'btnLoadSample', 'progressStrip', 'progressHeading', 'progressLabel',
    'progressMeta', 'progressBar', 'btnCancel', 'activeFileName',
    'ocrPrompt', 'ocrPromptHeading', 'ocrPromptSummary', 'btnBackToChooser', 'btnRunOcr',
    'exportGroup', 'outputName', 'resultSummary', 'resultWarning', 'bidReviewHint',
    'btnDownloadPdf', 'btnNewFile', 'btnDownloadTakeoff', 'btnDownloadBom', 'btnDownloadWorkbook', 'btnCopyExclusions', 'btnDownloadJson', 'processingError', 'notice',
    'comparePanel', 'compareCount', 'previousInput', 'btnChoosePrevious', 'btnClearPrevious', 'previousFiles', 'changeSummary',
    'termPanel', 'termCount', 'termInput', 'termPreset', 'termWholeWord', 'termCase', 'termRegex', 'termSummary'
  ].map((id) => [id, document.getElementById(id)]));

  function sanitizeWinAnsi(str) {
    return (str || '').replace(/[^\x20-\x7E]/g, ' ').trim();
  }

  function extractTags(text) {
    return [...new Set([...text.matchAll(EQUIPMENT_TAG_RE)].map((match) => normalizeTag(match[0])))].sort();
  }

  const TITLE_CATEGORIES = [
    ['sequence_of_ops', /\b(?:SEQUENCES? OF OPERATIONS?|CONTROLS? SEQUENCES?)\b/i],
    ['control_diagram', /\b(?:(?:CONTROL[S]?|DDC|BAS|WIRING)\s+(?:DIAGRAMS?|SCHEMATICS?))\b/i],
    ['schedule', /\bSCHEDULES?\b/i],
    ['diagram', /\b(?:DIAGRAMS?|SCHEMATICS?|RISERS?)\b/i],
    ['controls', /\b(?:CONTROLS?|DDC|BAS|BMS|BUILDING AUTOMATION)\b/i],
    ['floorplan', /\bPLANS?\b/i],
    ['detail', /\bDETAILS?\b/i],
    ['general', /\b(?:NOTES|LEGEND|SYMBOLS|ABBREVIATIONS|COVER)\b/i]
  ];
  const sheetKey = (number) => number.toUpperCase().replace(/[-–—\s]/g, '');
  const textLines = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

  function readSheetIndex(text) {
    const lines = textLines(text.replace(/_{2,}/g, ' '));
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

  function classifyDocument(results, layouts) {
    const indexPages = new Map();
    const index = new Map();
    const conflicts = new Set();
    for (const result of results) {
      if (result.specification) continue;
      const layoutRows = layouts[result.pageNumber - 1].rows;
      const rows = layoutRows.size ? layoutRows : readSheetIndex(result.text);
      if (rows.size) indexPages.set(result.pageNumber, rows);
      for (const [key, row] of rows) {
        const previous = index.get(key);
        if (previous && previous.title.toLowerCase() !== row.title.toLowerCase()) conflicts.add(key);
        if (!previous) index.set(key, { ...row, page: result.pageNumber });
      }
    }
    for (const key of conflicts) index.delete(key);
    const fields = HvacSheetNavigation.resolveFields(layouts.map((layout, i) =>
      results[i].specification ? { ...layout, candidates: [] } : layout), index);
    const drawingCount = results.filter((page) => !page.specification).length;
    const spatialSet = fields.filter(Boolean).length >= Math.max(3, Math.ceil(drawingCount * 0.12));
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
      result.indexPage = null;
      result.indexRows = [];
      result.inferredTitle = '';
      result.classificationSource = 'unclassified';

      if (result.specification) {
        result.categories = ['spec'];
        result.inferredTitle = result.specification.title || result.specification.number || 'Specifications';
        result.classificationSource = 'section_heading';
        continue;
      }
      if (indexPages.has(result.pageNumber)) {
        // The index table's "SHEET NO." column reads like a title-block field, and its rows
        // name other sheets. Keep a listed number only when that row describes the index page.
        // A native page label, or a field value that isn't the index cell itself, is independent evidence.
        const ownRow = indexPages.get(result.pageNumber).get(sheetKey(sheet));
        const sameCell = (a, b) => a && b && a.every((value, i) => Math.abs(value - b[i]) < 0.5);
        const labeled = nativeLabel && sheetKey(nativeLabel) === sheetKey(sheet);
        const fromIndexCell = !labeled && (!field || !ownRow?.rect || sameCell(field.rect, ownRow.rect));
        if (ownRow && fromIndexCell && !INDEX_PAGE_TITLE_RE.test(ownRow.title)) sheet = nativeLabel;
        result.categories = ['sheet_index'];
        result.inferredTitle = 'Drawing Index';
        result.classificationSource = 'index_page';
        if (sheet) result.sheets = [sheet];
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
      if (!result.categories.length) result.categories = ['unclassified'];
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

  async function recognizePages(pdfDoc, pages, signal, onProgress) {
    signal.throwIfAborted();
    if (!pages.length) return;
    const workerCount = Math.min(state.workerCount, pages.length);
    let started = 0;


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
          const { data: main } = await recognize(canvas, landscape ? '11' : '3');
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
          for (const line of lines.filter((line) => line.edge).sort((a,b) => b.score - a.score)) {
            if (!edges.some((other) => overlapsOcrLine(line.bbox, other.bbox))) edges.push(line);
          }
          const selectedEdges = new Set(edges);
          const selected = lines.filter((line) => selectedEdges.has(line) || (
            !line.edge && !edges.some((other) => other.turn && overlapsOcrLine(line.bbox, other.bbox))
          ));
          info.ocr = { selected, edges, viewport, width, height };
          onProgress();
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

  function evidenceHighlights(requests, items, styles, viewport, measure) {
    const highlights = [];
    if (!requests.length) return highlights;
    let text = '';
    const runs = [];
    for (const item of items) {
      if (!item.str?.trim()) continue;
      const start = text.length;
      text += item.str + ' ';
      runs.push({ item, start, end: text.length - 1 });
    }
    const pattern = (value) => value.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
      .replace(/[‐‑–—-]/g, '\\s*[-‐‑–—]\\s*').replace(/['’]/g, "['’]").replace(/\s+/g, '\\s+');
    const ranges = (request) => {
      if (request.regex) {
        return [...text.matchAll(request.regex)].filter((hit) => hit[0]).map((hit) => [hit.index, hit.index + hit[0].length]);
      }
      const phrase = new RegExp('(?<!\\w)' + pattern(request.phrase) + '(?!\\w)', 'gi');
      const context = request.excerpt && text.match(new RegExp(pattern(request.excerpt), 'i'));
      const hits = [...(context ? context[0] : text).matchAll(phrase)];
      if (!hits.length || (hits.length !== 1 && !context && !request.allowRepeated) ||
          (request.requireContext && !context && request.phrase.length < 18)) return [];
      const start = (context?.index || 0) + hits[0].index;
      return [[start, start + hits[0][0].length]];
    };
    for (const request of requests) for (const [start, end] of ranges(request)) {
      const parts = [];
      for (const run of runs) {
        if (run.start >= end) break;
        if (run.end <= start) continue;
        const from = Math.max(start, run.start) - run.start;
        const length = Math.min(end, run.end) - run.start - from;
        const part = textGeometry(run.item, styles, viewport, measure)?.part(from, length);
        if (!part) {
          parts.length = 0;
          break;
        }
        parts.push(part);
      }
      if (!parts.length) continue;
      const [left, bottom, right, top] = viewport.viewBox;
      if (parts.some(({ rect }) => rect[0] < left - 1 || rect[1] < bottom - 1 || rect[2] > right + 1 || rect[3] > top + 1)) continue;
      highlights.push({
        request,
        quad: parts.flatMap(({ quad }) => quad),
        rect: [
          Math.min(...parts.map(({ rect }) => rect[0])), Math.min(...parts.map(({ rect }) => rect[1])),
          Math.max(...parts.map(({ rect }) => rect[2])), Math.max(...parts.map(({ rect }) => rect[3]))
        ]
      });
    }
    return highlights;
  }

  function bookmarkRegion(rect, [left, bottom, right, top]) {
    const width = right - left;
    const height = top - bottom;
    const x = (rect[0] + rect[2]) / 2;
    const y = (rect[1] + rect[3]) / 2;
    const w = Math.min(width, Math.max(width * .46, rect[2] - rect[0] + width * .08));
    const h = Math.min(height, Math.max(height * .34, rect[3] - rect[1] + height * .08));
    const x0 = Math.max(left, Math.min(right - w, x - w / 2));
    const y0 = Math.max(bottom, Math.min(top - h, y - h / 2));
    return [x0, y0, x0 + w, y0 + h];
  }

  function collectBookmarkEvidence(results, takeoff) {
    const notesByTopic = new Map();
    const byPage = new Map();
    const specSections = new Map();
    const add = (page, request) => {
      if (!byPage.has(page)) byPage.set(page, []);
      byPage.get(page).push(request);
    };
    for (const result of results) {
      const spec = result.specification;
      if (spec) {
        if (!result.bidNotes.length) continue;
        const number = spec.number;
        const key = result.sourceFile + '|' + number;
        if (!specSections.has(key)) {
          const title = number ? [number, spec.title].filter(Boolean).join(' ') : result.sourceFile.replace(/\.pdf$/i, '');
          specSections.set(key, { title, number, notes: new Map() });
        }
        const section = specSections.get(key);
        for (const raw of result.bidNotes) {
          const dedup = raw.key || raw.excerpt.toUpperCase().replace(/[.;]$/, '');
          if (section.notes.has(dedup)) continue;
          const note = { ...raw, pageNumber: result.pageNumber };
          section.notes.set(dedup, note);
          add(result.pageNumber, { phrase: note.phrase, excerpt: note.excerpt, subject: note.title, target: note, requireContext: true });
        }
        continue;
      }
      for (const raw of result.bidNotes) {
        const note = { ...raw, pageNumber: result.pageNumber };
        if (!notesByTopic.has(note.title)) notesByTopic.set(note.title, []);
        notesByTopic.get(note.title).push(note);
        add(result.pageNumber, { phrase: note.phrase, excerpt: note.excerpt, subject: note.title, target: note });
      }
    }
    // One highlight per scheduled unit, so Bluebeam's Markups list can group by Subject and count.
    for (const unit of takeoff.units) {
      add(unit.anchor.pageNumber, { phrase: unit.tag, excerpt: '', subject: unit.family + ' tag',
        comment: [unit.tag, unit.ratings].filter(Boolean).join(' · '), target: unit, allowRepeated: true, color: TAG_MARKER });
    }
    for (const source of takeoff.references) {
      add(source.pageNumber, { phrase: source.anchorHeading, subject: HvacControlsTakeoff.kinds[source.kind], target: source });
    }
    for (const { title, items } of takeoff.reviewGroups) {
      for (const item of items) {
        for (const tag of item.tags.slice(0, 3)) {
          add(item.pageNumber, { phrase: tag, subject: title, target: item, allowRepeated: true });
        }
      }
    }
    const differences = compareRequirements(results);
    for (const { title, plans, specifications } of differences) {
      for (const fact of [plans, specifications]) {
        add(fact.pageNumber, { phrase: fact.phrase, excerpt: fact.excerpt, subject: title, target: fact });
      }
    }
    return { notesByTopic, byPage, specifications: { sections: [...specSections.values()], differences } };
  }

  async function finishPdfNavigation(bytes, results, signal, termQuery, previousSet = null) {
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
        if (result.specification) {
          layouts.push({ rows: new Map(), candidates: [] });
          continue;
        }
        const page = await preview.getPage(result.pageNumber);
        const viewport = page.getViewport({ scale: 1 });
        const { items, styles } = await page.getTextContent();
        const fragments = items.map((item) => textGeometry(item, styles, viewport, measure)).filter(Boolean);
        layouts.push(pageLayout(fragments, viewport));
        page.cleanup();
      }
      classifyDocument(results, layouts);
      const lookalikes = results.map((result) => [...result.text.matchAll(EQUIPMENT_LOOKALIKE_RE)].map((match) => normalizeTag(match[0])));
      const aliases = HvacSheetNavigation.equipmentAliases(results, lookalikes);
      for (let i = 0; i < results.length; i++) {
        const result = results[i];
        const specNumber = result.specification?.number;
        result.mechanicalSection = specNumber === undefined ? mechanicalSection(result) : /^(?:23|25) /.test(specNumber) ? specNumber : '';
        result.mechanical = result.specification ? Boolean(result.mechanicalSection) : isMechanical(result, result.mechanicalSection);
        result.bidNotes = result.specification ? scanControlsSpecification(result, precedingRequirement(results[i - 1], result)) :
          result.categories.includes('sheet_index') ? [] : scanBidNotes(result.text, result.mechanical,
          result.categories.some((c) => c === 'controls' || c === 'control_diagram' || c === 'sequence_of_ops'));
        const exact = new Set(result.tags);
        const candidates = [...result.tags, ...lookalikes[i].filter((tag) => aliases.has(tag))];
        result.tags = [...new Set(candidates.map((tag) => aliases.get(tag) || tag))].sort();
        result.inferredTags = result.tags.filter((tag) => !exact.has(tag));
      }
      const takeoff = buildTakeoff(results.filter((page) => !page.specification), results.filter((page) => page.specification));
      takeoff.bom = HvacBom.buildBom(takeoff.units, new Map(results.map((result) => [result.pageNumber, {
        text: result.text, label: result.sheets[0] || result.specification?.number || 'p.' + result.pageNumber
      }])));
      const hasIndexLinks = results.some((result) => result.indexRows.some((row) => row.page &&
        row.page !== result.pageNumber && layouts[result.pageNumber - 1].rows.get(sheetKey(row.number))?.rect));
      const { byPage, notesByTopic, specifications } = collectBookmarkEvidence(results, takeoff);
      const changes = previousSet ? { ...HvacSetCompare.compareSets(previousSet.items, HvacSetCompare.analyzeSet(results)),
        documents: previousSet.documents, unreadablePages: previousSet.unreadablePages } : null;
      for (const item of changes?.added || []) {
        if (!byPage.has(item.pageNumber)) byPage.set(item.pageNumber, []);
        byPage.get(item.pageNumber).push({ phrase: item.phrase, excerpt: item.excerpt, subject: 'Added since previous set',
          target: item, allowRepeated: item.kind === 'Equipment tag' || item.kind === 'Spec section',
          requireContext: item.kind === 'Spec requirement' });
      }
      const termHits = termQuery?.terms.length ? HvacTermSearch.searchPages(results.map((result) => ({
        pageNumber: result.pageNumber, text: result.text,
        reference: result.specification?.number || result.sheets[0] || ''
      })), termQuery.terms, termQuery.options) : [];
      for (const term of termHits) {
        for (const hit of term.pages) {
          if (!byPage.has(hit.pageNumber)) byPage.set(hit.pageNumber, []);
          byPage.get(hit.pageNumber).push({
            regex: term.pattern, phrase: term.label, excerpt: hit.context.match,
            subject: 'Find: ' + term.label, target: hit, color: FIND_MARKER
          });
        }
      }
      const bookmarkViews = new Map();
      updateProgress(97, 'Linking bookmarks to highlighted evidence...');
      for (const result of results) {
        signal.throwIfAborted();
        const requests = byPage.get(result.pageNumber) || [];
        const page = pages[result.pageNumber - 1];
        const existingAnnotations = page.node.Annots();
        const existingNames = new Set();
        for (let i = (existingAnnotations?.size() || 0) - 1; i >= 0; i--) {
          const annot = existingAnnotations.lookup(i);
          const name = annot?.get?.(PDFName.of('NM'))?.decodeText?.();
          const author = annot?.get?.(PDFName.of('T'))?.decodeText?.();
          const highlight = annot?.get?.(PDFName.of('Subtype')) === PDFName.of('Highlight');
          if (highlight && author === 'HVAC OCR Studio' && name?.startsWith('HVAC OCR Studio evidence ')) {
            existingAnnotations.remove(i);
          } else if (name) {
            existingNames.add(name);
          }
        }
        indexLinks += [...existingNames].filter((name) => name.startsWith('HVAC OCR Studio index ')).length;
        const annotations = existingAnnotations || ctx.obj([]);
        if (requests.length) {
          const previewPage = await preview.getPage(result.pageNumber);
          const viewport = previewPage.getViewport({ scale: 1 });
          const { items, styles } = await previewPage.getTextContent();
          const highlights = evidenceHighlights(requests, items, styles, viewport, measure);
          const marked = new Set();
          for (const { request, rect, quad } of highlights) {
            if (!bookmarkViews.has(request.target)) bookmarkViews.set(request.target, bookmarkRegion(rect, previewPage.view));
            const markKey = quad.flat().join(',');
            if (marked.has(markKey)) continue;
            marked.add(markKey);
            const [left, bottom, right, top] = rect;
            const shapes = [];
            for (let i = 0; i < quad.length; i += 4) {
              const [a, b, c, d] = quad.slice(i, i + 4).map(([x, y]) => [x - left, y - bottom]);
              shapes.push(moveTo(...a), lineTo(...b), lineTo(...d), lineTo(...c), closePath());
            }
            const appearance = ctx.formXObject([
              setGraphicsState('Marker'), setFillingRgbColor(...(request.color || MARKER)), ...shapes, fill()
            ], {
              BBox: ctx.obj([0, 0, right - left, top - bottom]),
              Resources: ctx.obj({ ExtGState: { Marker: { Type: 'ExtGState', BM: 'Multiply', ca: 0.38 } } })
            });
            const annot = ctx.obj({
              Type: 'Annot', Subtype: 'Highlight', Rect: ctx.obj(rect), QuadPoints: ctx.obj(quad.flat()),
              C: ctx.obj(request.color || MARKER), CA: 0.38, F: 4, P: page.ref,
              AP: { N: ctx.register(appearance) },
              NM: PDFHexString.fromText(`HVAC OCR Studio evidence p${result.pageNumber} ${marked.size}`),
              T: PDFHexString.fromText('HVAC OCR Studio'), Subj: PDFHexString.fromText(request.subject),
              Contents: PDFHexString.fromText(request.comment || request.excerpt || request.phrase)
            });
            annotations.push(ctx.register(annot));
          }
          previewPage.cleanup();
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
      specifications.unlocated = specifications.sections.flatMap((section) =>
        [...section.notes.values()].filter((note) => !bookmarkViews.has(note)).map((note) => ({
          section: section.title, pageNumber: note.pageNumber, excerpt: note.excerpt
        })));
      const labels = HvacSheetNavigation.pageLabels(results);
      output.catalog.set(PDFName.of('PageLabels'), ctx.obj({
        Nums: labels.flatMap((label, i) => [i, ctx.obj({ P: PDFHexString.fromText(label) })])
      }));
      buildNativePdfBookmarks(output, results, pages, takeoff, hasIndexLinks, notesByTopic, bookmarkViews, specifications, termHits, changes);
      return { bytes: await output.save({ updateFieldAppearances: false }), indexLinks, takeoff, specifications, termHits, changes };
    } finally {
      signal.removeEventListener('abort', cancel);
      if (!signal.aborted) await task.destroy();
    }
  }

  function buildNativePdfBookmarks(pdf, results, pages, takeoff, hasIndexLinks, notesByTopic, bookmarkViews, specifications, termHits = [], changes = null) {
    const { PDFDict, PDFHexString, PDFName, PDFNumber, PDFRef } = window.PDFLib;
    const ctx = pdf.context;
    const sections = [];
    const bidReviewMarker = PDFName.of('HVACOCRStudioBidReview');
    const generatedMarker = PDFName.of('HVACOCRStudioOutline');
    const pageByNumber = new Map(results.map((result) => [result.pageNumber, result]));
    const mechanicalFirst = (a, b) => Number(pageByNumber.get(b.pageNumber).mechanical) - Number(pageByNumber.get(a.pageNumber).mechanical)
      || a.pageNumber - b.pageNumber;
    const evidenceEntry = (title, page, evidence) => {
      const view = bookmarkViews.get(evidence);
      return { title: view ? title : shortLabel(title, 33) + ' (page)', page, view };
    };
    const found = termHits.filter((term) => term.pages.length).map((term) => ({
      title: `${term.label} (${formatCount(term.pages.length, 'page')})`, collapsed: true,
      children: term.pages.map((hit) => evidenceEntry(
        [hit.reference, 'p.' + hit.pageNumber].filter(Boolean).join(' · ') + (hit.count > 1 ? ` (${hit.count})` : ''),
        hit.pageNumber, hit))
    }));
    if (found.length) sections.push({ title: 'Find Terms', collapsed: true, children: found });
    const noteGroups = HvacBidReview.topicTitles.filter((title) => notesByTopic.has(title)).map((title) => ({
      title,
      children: notesByTopic.get(title).sort(mechanicalFirst).map((note) => {
        const result = pageByNumber.get(note.pageNumber);
        const label = shortLabel([result.sheets[0] || result.mechanicalSection, note.bookmark].filter(Boolean).join(' '));
        return evidenceEntry(label, note.pageNumber, note);
      })
    }));
    const differences = specifications.differences.map(({ title, plans, specifications }) => ({
      title,
      children: [[plans, 'Plans'], [specifications, 'Specs']].map(([fact, source]) =>
        evidenceEntry([source, fact.reference].filter(Boolean).join(' · '), fact.pageNumber, fact))
    }));
    const discrepancyGroups = differences.length ? [{ title: 'Possible plan / spec discrepancies', children: differences }] : [];
    const added = HvacSetCompare.kindOrder.map((kind) => ({
      title: kind === 'Spec section' ? 'Spec sections' : kind + 's',
      children: (changes?.added || []).filter((item) => item.kind === kind).map((item) => {
        const result = pageByNumber.get(item.pageNumber);
        const where = item.kind === 'Equipment tag' || item.kind === 'Plan note' ? result.sheets[0] || '' : '';
        return evidenceEntry(shortLabel([where, item.label].filter(Boolean).join(' ')), item.pageNumber, item);
      })
    })).filter((group) => group.children.length);
    const changeGroups = added.length ? [{ title: 'Added since previous set', children: added }] : [];
    if (takeoff.reviewGroups.length || noteGroups.length || differences.length || changeGroups.length) {
      sections.push({
        title: 'Bid Review', collapsed: true,
        children: [...changeGroups, ...discrepancyGroups, ...noteGroups, ...takeoff.reviewGroups.map(({ title, items }) => ({
          title,
          children: [...items].sort(mechanicalFirst).map((item) => {
            const { pageNumber, tags } = item;
            const result = pageByNumber.get(pageNumber);
            const more = tags.length > 3 ? ` +${tags.length - 3} more` : '';
            const label = result.sheets[0] || result.mechanicalSection || '';
            return evidenceEntry([label, tags.slice(0, 3).join(', ') + more].filter(Boolean).join(' '), pageNumber, item);
          })
        }))]
      });
    }
    const sourceNames = { schedule: 'Schedule', schematic: 'Schematic', sequence: 'Sequence', points: 'Points list' };
    const where = (pageNumber) => {
      const result = pageByNumber.get(pageNumber);
      return result.sheets[0] || result.specification?.number || 'p.' + pageNumber;
    };
    const families = Map.groupBy(takeoff.units, (unit) => unit.family);
    const equipment = [...families].map(([family, units]) => ({
      title: `${family} (${units.length})`, collapsed: true,
      children: units.map((unit) => ({
        ...evidenceEntry(unit.tag, unit.anchor.pageNumber, unit), collapsed: true,
        children: [...new Map(unit.sources.map((source) => [source.kind + source.pageNumber, source])).values()].map((source) => ({
          title: `${sourceNames[source.kind]} ${where(source.pageNumber)}${source.inferred ? ' (OCR, verify)' : ''}`,
          page: source.pageNumber,
          view: source.pageNumber === unit.anchor.pageNumber ? bookmarkViews.get(unit) : undefined
        }))
      }))
    }));
    if (equipment.length) sections.unshift({ title: `Equipment (${takeoff.units.length})`, children: equipment });
    const scope = Object.entries(HvacControlsTakeoff.kinds).map(([kind, title]) => ({
      title,
      children: takeoff.references.filter((ref) => ref.kind === kind).sort(mechanicalFirst).map((ref) =>
        evidenceEntry(bookmarkLabel(pageByNumber.get(ref.pageNumber), {
          ...ref, section: pageByNumber.get(ref.pageNumber).mechanicalSection
        }), ref.pageNumber, ref))
    })).filter((group) => group.children.length);
    if (scope.length) sections.push({ title: 'Controls Takeoff', children: scope });

    const index = results.filter((result) => result.categories.includes('sheet_index'));
    const drawingSheets = results.filter((result) => result.sheets.length && !result.categories.includes('sheet_index'));
    const mechanical = drawingSheets.filter((result) => result.mechanical).map((result) => ({
      title: bookmarkLabel(result), page: result.pageNumber
    }));
    const specs = [...specifications.sections].sort((a, b) => {
      const rank = (entry) => /^(?:23 09|25 )/.test(entry.number) ? 0 : 1;
      return rank(a) - rank(b) || a.notes.values().next().value.pageNumber - b.notes.values().next().value.pageNumber;
    }).flatMap((section) => {
      const anchored = [...section.notes.values()].filter((note) => bookmarkViews.has(note));
      const grouped = Map.groupBy(anchored, (note) => note.title);
      const topics = HvacSpecReview.ruleTitles.filter((title) => grouped.has(title)).map((title) => [title, grouped.get(title)]).map(([title, notes]) => ({
        title, collapsed: true,
        children: notes.map((note) => ({
          title: note.bookmark, page: note.pageNumber, view: bookmarkViews.get(note)
        }))
      }));
      return topics.length ? [{ title: section.title, children: topics, collapsed: true }] : [];
    });
    if (mechanical.length) sections.push({ title: 'Mechanical Sheets', collapsed: true, children: mechanical });
    if (specs.length) sections.push({ title: 'Controls Specification Review', collapsed: true, children: specs });
    if (index.length === 1) {
      sections.push({ title: 'Drawing Index', page: index[0].pageNumber });
    } else if (index.length > 1) {
      sections.push({ title: 'Drawing Index', children: index.map(({sheets, pageNumber}) => ({
        title: sheets[0] || 'Index', page: pageNumber
      })) });
    }
    if (!hasIndexLinks) {
      const other = drawingSheets.filter((result) => !result.mechanical);
      if (other.length) sections.push({ title: 'Other Drawings', collapsed: true, children: other.map((result) => ({
        title: bookmarkLabel(result), page: result.pageNumber
      })) });
    }
    const outlines = PDFName.of('Outlines');
    const first = PDFName.of('First');
    const last = PDFName.of('Last');
    const next = PDFName.of('Next');
    const prev = PDFName.of('Prev');
    const count = PDFName.of('Count');
    let rootRef = pdf.catalog.get(outlines);
    let root = pdf.catalog.lookupMaybe(outlines, PDFDict);
    if (root) {
      // Refresh generated outlines when a prepared PDF is run through Studio again.
      for (let ref = root.get(first); ref instanceof PDFRef;) {
        const item = ctx.lookupMaybe(ref, PDFDict);
        if (!item) break;
        const following = item.get(next);
        if (item.has(generatedMarker) || item.has(bidReviewMarker)) {
          const previous = item.get(prev);
          const link = (dict, key, value) => value ? dict.set(key, value) : dict.delete(key);
          if (previous) link(ctx.lookup(previous, PDFDict), next, following);
          else link(root, first, following);
          if (following) link(ctx.lookup(following, PDFDict), prev, previous);
          else link(root, last, previous);
          const visible = 1 + Math.max(0, item.lookupMaybe(count, PDFNumber)?.asNumber() ?? 0);
          root.set(count, PDFNumber.of(Math.max(0, (root.lookupMaybe(count, PDFNumber)?.asNumber() ?? 0) - visible)));
        }
        ref = following;
      }
    }
    if (!sections.length) return;
    if (!(rootRef instanceof PDFRef)) {
      root ??= ctx.obj({ Type: outlines });
      rootRef = ctx.register(root);
      pdf.catalog.set(outlines, rootRef);
    }

    function appendItems(parent, parentRef, items) {
      let previous = parent.get(last);
      let visible = 0;
      const labels = new Map();
      for (const item of items) {
        const ref = ctx.nextRef();
        const label = shortLabel(item.title, 40);
        const repeat = (labels.get(label) || 0) + 1;
        labels.set(label, repeat);
        const suffix = repeat > 1 ? ` (${repeat})` : '';
        const title = shortLabel(label, 40 - suffix.length) + suffix;
        const dict = ctx.obj({ Title: PDFHexString.fromText(title), Parent: parentRef });
        let target = item;
        while (!target.page && target.children) target = target.children[0];
        const destination = target.view ? [PDFName.of('FitR'), ...target.view] : [PDFName.of('Fit')];
        dict.set(PDFName.of('Dest'), ctx.obj([pages[target.page - 1].ref, ...destination]));
        if (parent === root) dict.set(generatedMarker, generatedMarker);
        if (item.children) {
          const children = appendItems(dict, ref, item.children);
          if (item.collapsed) dict.set(count, PDFNumber.of(-children));
          else visible += children;
        }
        ctx.assign(ref, dict);
        if (previous) {
          dict.set(prev, previous);
          ctx.lookup(previous, PDFDict).set(next, ref);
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

    const preservedFirst = root.get(first);
    const preservedLast = root.get(last);
    root.delete(first);
    root.delete(last);
    appendItems(root, rootRef, sections);
    if (preservedFirst) {
      const generatedLast = root.get(last);
      ctx.lookup(generatedLast, PDFDict).set(next, preservedFirst);
      ctx.lookup(preservedFirst, PDFDict).set(prev, generatedLast);
      if (preservedLast) root.set(last, preservedLast);
    }
    pdf.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  }

  async function confirmBrowserOcr(pageCount, signal, names = []) {
    signal.throwIfAborted();
    const { promise, resolve, reject } = Promise.withResolvers();
    const goBack = () => resolve(false);
    const runOcr = () => resolve(true);
    const abort = () => reject(signal.reason);
    el.ocrPromptSummary.textContent = pageCount === 1
      ? 'One page has little or no selectable text.'
      : `${pageCount} pages have little or no selectable text.`;
    if (names.length) el.ocrPromptSummary.textContent += ' Affected PDFs: ' + names.join(', ') + '.';
    el.btnBackToChooser.addEventListener('click', goBack);
    el.btnRunOcr.addEventListener('click', runOcr);
    signal.addEventListener('abort', abort, { once: true });
    el.progressStrip.hidden = true;
    el.ocrPrompt.hidden = false;
    el.ocrPromptHeading.focus();
    try {
      return await promise;
    } finally {
      el.btnBackToChooser.removeEventListener('click', goBack);
      el.btnRunOcr.removeEventListener('click', runOcr);
      signal.removeEventListener('abort', abort);
      el.ocrPrompt.hidden = true;
    }
  }

  async function inspectSource(pdfDoc, signal, onProgress) {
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
      const nativeEdges = items.filter((it) => {
        if (!it.str.trim()) return false;
        const [x, y] = viewport.convertToViewportPoint(it.transform[4], it.transform[5]);
        return isTitleBlockPoint(x, y, viewport.width, viewport.height) || sheetCandidate(it.str.trim())?.rank === 3;
      }).map((it) => ({ text: it.str }));
      const info = { pageNum, pageW: viewport.width, pageH: viewport.height, nativeText, nativeEdges };
      if (!HvacOcrPreflight.hasUsableText(nativeText)) {
        const operators = await page.getOperatorList();
        if (HvacOcrPreflight.hasDrawingContent(operators, pdfjsLib.OPS, viewport.width * viewport.height)) {
          ocrPages.push(info);
        }
      }
      page.cleanup();
      pageMeta.push(info);
      onProgress(pageNum / total);
    }
    return { pageMeta, ocrPages, pageLabels };
  }

  function pageResult(info, pageLabel) {
    let finalText = info.nativeText;
    const { ocr } = info;
    if (ocr?.selected.length) {
      const recognized = ocr.selected.map((line) => line.text).join('\n');
      const hasNative = info.nativeText && !info.nativeText.split('\n').every((line) => recognized.includes(line));
      finalText = hasNative ? info.nativeText + '\n' + recognized : recognized;
    }
    const titleBlockLines = [...new Set([
      ...(ocr?.edges.map((line) => line.text) || []), ...info.nativeEdges.map((line) => line.text)
    ])];
    return {
      pageNumber: info.pageNum,
      sourcePage: info.pageNum,
      pageLabel,
      ocrWarning: ocr && !ocr.selected.length ? 'Browser OCR did not recognize text on this page.' : '',
      ocrApplied: Boolean(ocr?.selected.length),
      text: finalText,
      tags: extractTags(finalText),
      titleBlockLines
    };
  }

  function addOcrText(page, helvetica, ocr) {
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

  async function confirmTypes(documents, signal) {
    const questions = documents.filter((doc) => !doc.role);
    if (!questions.length) return true;
    signal.throwIfAborted();
    const { promise, resolve, reject } = Promise.withResolvers();
    const selects = questions.map((doc) => {
      const label = document.createElement('label');
      label.textContent = doc.name;
      const select = document.createElement('select');
      for (const [value, text] of [
        ['', 'Select a type'], ['plans', 'Plans'], ['specifications', 'Specifications'], ['combined', 'Combined plans and specifications']
      ]) select.add(new Option(text, value));
      label.append(select);
      el.typeChoices.append(label);
      return select;
    });
    const update = () => { el.btnConfirmTypes.disabled = selects.some((select) => !select.value); };
    const confirm = () => {
      questions.forEach((doc, i) => { doc.role = selects[i].value; });
      resolve(true);
    };
    const back = () => resolve(false);
    const abort = () => reject(signal.reason);
    update();
    el.typeChoices.addEventListener('change', update);
    el.btnConfirmTypes.addEventListener('click', confirm);
    el.btnCancelTypes.addEventListener('click', back);
    signal.addEventListener('abort', abort, { once: true });
    el.progressStrip.hidden = true;
    el.typePrompt.hidden = false;
    el.typePromptHeading.focus();
    try {
      return await promise;
    } finally {
      el.typeChoices.removeEventListener('change', update);
      el.typeChoices.replaceChildren();
      el.btnConfirmTypes.removeEventListener('click', confirm);
      el.btnCancelTypes.removeEventListener('click', back);
      signal.removeEventListener('abort', abort);
      el.typePrompt.hidden = true;
      el.progressStrip.hidden = false;
    }
  }

  // The previous set is read for text only, without OCR, and goes through the same
  // specification detection as the current set so both sides are read the same way.
  async function readPreviousSet(files, signal) {
    const pages = [];
    const documents = [];
    let unreadablePages = 0;
    for (const [i, file] of files.entries()) {
      updateProgress(90, `Reading previous set: ${file.name}…`);
      let task;
      try {
        task = openPreview(new Uint8Array(await file.arrayBuffer()));
        const pdf = await task.promise;
        const doc = await inspectSource(pdf, signal, () => {});
        const results = doc.pageMeta.map((info) => pageResult(info, ''));
        const role = documentRole(results, file.name) || 'plans';
        if (role !== 'plans') identifySpecifications(results, role === 'specifications' ? 0 : undefined);
        unreadablePages += doc.ocrPages.length;
        for (const result of results) pages.push({ ...result, pageNumber: pages.length + 1 });
        documents.push({ name: file.name, role, pages: results.length });
      } catch (error) {
        throw new Error(describeError(error, file.name), { cause: error });
      } finally {
        if (task) await task.destroy().catch(() => {});
      }
      signal.throwIfAborted();
    }
    return { items: HvacSetCompare.analyzeSet(pages), documents, unreadablePages };
  }

  async function processDocuments(files, signal, isSample, termQuery, previousFiles = []) {
    const { PDFDocument, StandardFonts } = window.PDFLib;
    const documents = [];
    const previews = [];
    const cancelPreviews = () => previews.forEach((task) => void task.destroy().catch(() => {}));
    signal.addEventListener('abort', cancelPreviews, { once: true });
    try {
      for (const file of files) {
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          signal.throwIfAborted();
          const task = openPreview(bytes);
          previews.push(task);
          const pdf = await task.promise;
          const doc = await inspectSource(pdf, signal, (fraction) => {
            updateProgress(5 + Math.round(18 * (documents.length + fraction) / files.length), 'Inspecting ' + file.name + '…');
          });
          documents.push({ ...doc, name: file.name, bytes, pdf });
        } catch (error) {
          throw new Error(describeError(error, file.name), { cause: error });
        }
      }

      const flagged = documents.filter((doc) => doc.ocrPages.length);
      const pageCount = flagged.reduce((sum, doc) => sum + doc.ocrPages.length, 0);
      if (pageCount && !isSample) {
        if (!await confirmBrowserOcr(pageCount, signal, flagged.map((doc) => doc.name))) return null;
        el.progressStrip.hidden = false;
        el.progressHeading.focus();
      }
      if (pageCount && !window.Tesseract) {
        showError('Browser OCR did not load. Run OCR in Bluebeam Revu or reload this page.');
        return null;
      }
      let completed = 0;
      for (const doc of flagged) {
        updateProgress(25 + Math.round(62 * completed / pageCount), 'Running OCR on ' + doc.name + '…');
        await recognizePages(doc.pdf, doc.ocrPages, signal, () => {
          completed++;
          updateProgress(25 + Math.round(62 * completed / pageCount), 'Checked ' + completed + ' of ' + pageCount + ' pages with OCR.');
        });
      }
      for (const doc of documents) {
        doc.results = doc.pageMeta.map((info) => pageResult(info, doc.pageLabels?.[info.pageNum - 1] || ''));
        doc.role = documentRole(doc.results, doc.name);
      }
      await Promise.allSettled(previews.splice(0).map((task) => task.destroy()));
      if (!await confirmTypes(documents, signal)) return null;
      signal.throwIfAborted();
      updateProgress(90, 'Building searchable PDF and bookmarks…');
      const ordered = [...documents].sort((a, b) => Number(a.role === 'specifications') - Number(b.role === 'specifications'));
      const results = [];
      let outPdf;
      let helvetica;
      for (const doc of ordered) {
        signal.throwIfAborted();
        let source;
        try {
          source = await PDFDocument.load(doc.bytes, { updateMetadata: false });
        } catch (error) {
          throw new Error(describeError(error, doc.name), { cause: error });
        }
        if (!outPdf) outPdf = source;
        const pages = source === outPdf ? source.getPages() : await outPdf.copyPages(source, source.getPageIndices());
        if (source !== outPdf) for (const page of pages) outPdf.addPage(page);
        if (!helvetica && doc.ocrPages.some((info) => info.ocr?.selected.length)) {
          helvetica = await outPdf.embedFont(StandardFonts.Helvetica);
        }
        if (doc.role !== 'plans') identifySpecifications(doc.results, doc.role === 'specifications' ? 0 : undefined);
        for (const result of doc.results) {
          const ocr = doc.pageMeta[result.sourcePage - 1].ocr;
          if (ocr?.selected.length) addOcrText(pages[result.sourcePage - 1], helvetica, ocr);
          result.sourceFile = doc.name;
          result.planSource = !result.specification;
          result.pageNumber = results.length + 1;
          results.push(result);
        }
      }
      const previousSet = previousFiles.length ? await readPreviousSet(previousFiles, signal) : null;
      const searchable = await outPdf.save({ updateFieldAppearances: false });
      const output = await finishPdfNavigation(searchable, results, signal, termQuery, previousSet);
      return { ...output, results, sources: ordered.map(({ name, role }) => ({ name, role })) };
    } finally {
      signal.removeEventListener('abort', cancelPreviews);
      if (!signal.aborted) await Promise.allSettled(previews.map((task) => task.destroy()));
    }
  }

  const formatCount = (n, singular, plural = singular + 's') => `${n} ${n === 1 ? singular : plural}`;

  function showResult(output) {
    state.searchablePdfBytes = output.bytes;
    state.results = output.results;
    state.takeoff = output.takeoff;
    state.specifications = output.specifications;
    state.sources = output.sources;
    state.termHits = output.termHits;
    state.fileName = output.sources[0].name;
    state.specificationsFile = output.sources.find((source) => source.role === 'specifications')?.name || '';
    el.btnDownloadTakeoff.hidden = !output.takeoff.rows.length;
    el.btnDownloadBom.hidden = !output.takeoff.bom.rows.length;
    state.exclusions = HvacExclusions.draftExclusions({ results: output.results, specifications: output.specifications });
    document.getElementById('proposalGroup').hidden = !state.exclusions.length;
    el.bidReviewHint.hidden = !output.specifications.differences.length && !output.takeoff.reviewGroups.length &&
      !output.results.some((page) => !page.specification && page.bidNotes.length);
    el.outputName.textContent = outputPdfName();
    const specPages = output.results.filter((page) => page.specification).length;
    // Counts read like the cells of a drawing title block: a short label over the value.
    el.resultSummary.replaceChildren(...[
      ['Pages', output.results.length],
      ['Spec pages', specPages],
      ['Controls sources', new Set(output.takeoff.references.map((ref) => ref.pageNumber)).size],
      ['Takeoff tags', output.takeoff.rows.length],
      ['Index links', output.indexLinks],
      ['Possible discrepancies', output.specifications.differences.length]
    ].filter(([label, value]) => value || label === 'Pages' || label === 'Takeoff tags').map(([label, value]) => {
      const cell = document.createElement('div');
      const term = document.createElement('dt');
      const count = document.createElement('dd');
      term.textContent = label;
      count.textContent = value.toLocaleString();
      cell.append(term, count);
      return cell;
    }));
    const review = output.results.flatMap((page) => page.indexRows).filter((row) => !row.page).length;
    const blank = output.results.filter((page) => !page.text.trim()).length;
    const warnings = [];
    if (review) warnings.push(`${formatCount(review, 'index entry needs', 'index entries need')} review. See the JSON report.`);
    if (blank) warnings.push(`No text detected on ${formatCount(blank, 'page')}.`);
    el.resultWarning.textContent = warnings.join(' ');
    el.resultWarning.hidden = !warnings.length;
    const missing = output.termHits.filter((term) => !term.pages.length).map((term) => term.label);
    el.termSummary.textContent = output.termHits.length ? `Found ${output.termHits.length - missing.length} of ${formatCount(output.termHits.length, 'term')}` +
      (missing.length ? `. Not found: ${missing.join(', ')}.` : '. See Find Terms in the PDF bookmarks.') : '';
    el.termSummary.hidden = !output.termHits.length;
    state.changes = output.changes;
    const changes = output.changes;
    el.changeSummary.textContent = changes ? `Since the previous set: ${changes.added.length} added and ${changes.removed.length} removed. ` +
      (changes.added.length ? 'See Bid Review → Added since previous set. ' : '') + 'The Excel workbook lists both.' +
      (changes.unreadablePages ? ` ${formatCount(changes.unreadablePages, 'page')} of the previous set had no selectable text and could not be compared.` : '') : '';
    el.changeSummary.hidden = !changes;
    el.progressStrip.hidden = true;
    el.exportGroup.hidden = false;
    el.auxiliary.hidden = false;
    el.btnDownloadPdf.focus();
  }

  function showChooser() {
    state.searchablePdfBytes = null;
    state.results = [];
    state.takeoff = null;
    state.specifications = null;
    state.sources = [];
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

  function describeError(error, name) {
    if (error.cause) return error.message;
    const source = name ? '“' + name + '”' : 'This PDF';
    if (error.name === 'PasswordException' || /encrypted|password/i.test(error.message)) {
      return source + ' is locked. Save an unlocked copy, then replace it in the file list.';
    }
    if (error.name === 'InvalidPDFException' || /no pdf header|invalid pdf/i.test(error.message)) {
      return source + ' could not be read. Save a new copy in your PDF viewer and replace it in the file list.';
    }
    return source + ' could not be processed. Try saving a new copy in your PDF viewer.';
  }

  async function runJob(files, isSample = false) {
    if (state.controller) return;
    if (!window.pdfjsLib || !window.PDFLib || !window.HvacSheetNavigation || !window.HvacOcrPreflight || !window.HvacTermSearch) {
      showError('The PDF tools did not load. Check your connection, then reload this page.');
      return;
    }

    let termQuery;
    try {
      termQuery = readTermQuery();
    } catch (error) {
      el.termPanel.open = true;
      showError(error.message);
      el.termInput.focus();
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    state.controller = controller;
    el.processingError.hidden = true;
    el.notice.textContent = '';
    el.activeFileName.textContent = files.map((file) => file.name).join(' + ');
    el.btnCancel.disabled = false;
    el.choosePane.hidden = true;
    el.auxiliary.hidden = true;
    el.exportGroup.hidden = true;
    el.progressStrip.hidden = false;
    updateProgress(0, 'Reading the PDF…');
    el.progressHeading.focus();

    try {
      const output = await processDocuments(files, signal, isSample, termQuery, isSample ? [] : state.previousFiles);
      signal.throwIfAborted();
      if (output) showResult(output);
      else showChooser();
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
    return (state.fileName || 'hvac_document').replace(/\.pdf$/i, '').replace(/_(?:searchable|bid_review)(?: \(\d+\))?$/i, '');
  }

  function outputPdfName() {
    return baseStem() + (state.sources.length > 1 ? '_bid_review.pdf' : '_searchable.pdf');
  }

  function updateFileSelection() {
    el.selectedFiles.replaceChildren();
    for (const file of state.files) {
      const item = document.createElement('li');
      const name = document.createElement('span');
      const remove = document.createElement('button');
      name.textContent = file.name;
      remove.type = 'button';
      remove.className = 'text-button';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', 'Remove ' + file.name);
      remove.addEventListener('click', () => {
        state.files = state.files.filter((entry) => entry !== file);
        el.processingError.hidden = true;
        updateFileSelection();
        el.btnChoose.focus();
      });
      item.append(name, remove);
      el.selectedFiles.append(item);
    }
    el.selectedFiles.hidden = !state.files.length;
    el.btnPrepare.disabled = !state.files.length;
  }

  function acceptFiles(files) {
    if (!files?.length || state.controller) return;
    const rejected = [];
    const duplicates = [];
    for (const file of files) {
      if (!file.size || (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf')) {
        rejected.push(file.name);
      } else if (state.files.some((entry) => entry.name === file.name &&
          entry.size === file.size && entry.lastModified === file.lastModified)) {
        duplicates.push(file.name);
      } else {
        state.files.push(file);
      }
    }
    updateFileSelection();
    el.notice.textContent = '';
    if (rejected.length) showError('Choose readable PDF files. Check: ' + rejected.join(', '));
    else {
      el.processingError.hidden = true;
      if (duplicates.length) el.notice.textContent = 'Already added: ' + duplicates.join(', ');
    }
  }

  el.btnChoose.addEventListener('click', () => el.pdfInput.click());
  el.pdfInput.addEventListener('change', () => {
    acceptFiles(el.pdfInput.files);
    el.pdfInput.value = '';
  });
  el.btnPrepare.addEventListener('click', () => {
    if (state.files.length) void runJob([...state.files]);
  });
  el.btnNewFile.addEventListener('click', () => {
    state.files = [];
    updateFileSelection();
    el.processingError.hidden = true;
    showChooser();
  });
  el.btnLoadSample.addEventListener('click', () => {
    void runJob([{ name: 'sample_hvac_package.pdf', arrayBuffer: createSamplePdf }], true);
  });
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

  const TERM_STORE = 'hvac-ocr-studio.terms';
  const termOptions = () => ({
    wholeWord: el.termWholeWord.checked, caseSensitive: el.termCase.checked, regex: el.termRegex.checked
  });
  function readTermQuery() {
    const options = termOptions();
    const terms = HvacTermSearch.parseTerms(el.termInput.value, options);
    terms.forEach((term) => HvacTermSearch.compileTerm(term.aliases, options));
    return { terms, options };
  }
  function saveTerms() {
    const count = HvacTermSearch.parseTerms(el.termInput.value).length;
    el.termCount.textContent = count ? `(${count})` : '';
    try {
      localStorage.setItem(TERM_STORE, JSON.stringify({ text: el.termInput.value, ...termOptions() }));
    } catch {}
  }
  try {
    const saved = JSON.parse(localStorage.getItem(TERM_STORE) || 'null');
    if (saved) {
      el.termInput.value = saved.text || '';
      el.termWholeWord.checked = saved.wholeWord !== false;
      el.termCase.checked = !!saved.caseSensitive;
      el.termRegex.checked = !!saved.regex;
    }
  } catch {}
  for (const name of Object.keys(HvacTermSearch.PRESETS)) el.termPreset.add(new Option(name, name));
  el.termPreset.addEventListener('change', () => {
    const lines = HvacTermSearch.PRESETS[el.termPreset.value];
    el.termPreset.value = '';
    if (!lines) return;
    el.termInput.value = [el.termInput.value.trimEnd(), ...lines].filter(Boolean).join('\n') + '\n';
    saveTerms();
  });
  for (const input of [el.termInput, el.termWholeWord, el.termCase, el.termRegex]) input.addEventListener('input', saveTerms);
  for (const input of [el.termWholeWord, el.termCase, el.termRegex]) input.addEventListener('change', saveTerms);
  saveTerms();
  if (el.termCount.textContent) el.termPanel.open = true;

  el.btnDownloadPdf.addEventListener('click', () => {
    if (state.searchablePdfBytes) {
      triggerDownload(new Blob([state.searchablePdfBytes], { type: 'application/pdf' }), outputPdfName());
    }
  });

  el.btnDownloadJson.addEventListener('click', () => {
    const payload = {
      source_file: state.fileName,
      specifications_file: state.specificationsFile,
      source_documents: state.sources,
      possible_discrepancies: state.specifications?.differences || [],
      unlocated_spec_requirements: state.specifications?.unlocated || [],
      term_search: (state.termHits || []).filter((term) => term.pages.length).map((term) => ({
        term: term.label, aliases: term.aliases, total: term.total,
        pages: term.pages.map(({ pageNumber, reference, count, context }) => ({ page: pageNumber, reference, count, context }))
      })),
      changes_since_previous_set: state.changes ? {
        previous_documents: state.changes.documents, unreadable_previous_pages: state.changes.unreadablePages,
        added: state.changes.added, removed: state.changes.removed
      } : null,
      terms_not_found: (state.termHits || []).filter((term) => !term.pages.length).map((term) => term.label),
      total_pages: state.results.length,
      links: {
        drawing_index: state.results.filter((r) => r.categories.includes('sheet_index')).map((r) => r.pageNumber),
        floorplans: state.results.filter((r) => r.categories.includes('floorplan')).map((r) => ({ page: r.pageNumber, sheets: r.sheets, title: r.inferredTitle })),
        control_diagrams: state.results.filter((r) => r.categories.includes('control_diagram')).map((r) => ({ page: r.pageNumber, sheets: r.sheets, title: r.inferredTitle })),
        sequence_of_operations: state.results.filter((r) => r.categories.includes('sequence_of_ops')).map((r) => ({ page: r.pageNumber, sheets: r.sheets, title: r.inferredTitle })),
        schedules: state.results.filter((r) => r.categories.includes('schedule')).map((r) => ({ page: r.pageNumber, sheets: r.sheets, title: r.inferredTitle }))
      },
      pages: state.results
    };
    triggerDownload(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `${baseStem()}_extracted.json`);
  });

  function updatePreviousSelection() {
    el.previousFiles.replaceChildren(...state.previousFiles.map((file) => {
      const item = document.createElement('li');
      item.textContent = file.name;
      return item;
    }));
    el.previousFiles.hidden = !state.previousFiles.length;
    el.btnClearPrevious.hidden = !state.previousFiles.length;
    el.compareCount.textContent = state.previousFiles.length ? `(${formatCount(state.previousFiles.length, 'PDF')})` : '';
  }
  el.btnChoosePrevious.addEventListener('click', () => el.previousInput.click());
  el.previousInput.addEventListener('change', () => {
    state.previousFiles = [...el.previousInput.files].filter((file) => /\.pdf$/i.test(file.name) || file.type === 'application/pdf');
    el.previousInput.value = '';
    updatePreviousSelection();
  });
  el.btnClearPrevious.addEventListener('click', () => {
    state.previousFiles = [];
    updatePreviousSelection();
    el.btnChoosePrevious.focus();
  });

  el.btnDownloadWorkbook.addEventListener('click', () => {
    if (!state.results.length) return;
    const sheets = HvacWorkbook.bidReviewSheets({
      sources: state.sources, results: state.results, takeoff: state.takeoff, specifications: state.specifications,
      termHits: state.termHits || [], exclusions: state.exclusions || [], changes: state.changes
    });
    triggerDownload(new Blob([HvacWorkbook.xlsx(sheets)], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    }), `${baseStem()}_bid_review.xlsx`);
  });

  el.btnCopyExclusions.addEventListener('click', async () => {
    const text = HvacExclusions.exclusionsText(state.exclusions || []);
    try {
      await navigator.clipboard.writeText(text);
      el.notice.textContent = `Copied ${state.exclusions.length} draft items. Edit them before they go in a proposal.`;
    } catch {
      triggerDownload(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${baseStem()}_draft_exclusions.txt`);
      el.notice.textContent = 'Clipboard unavailable, so the draft downloaded as a text file.';
    }
  });

  const downloadCsv = (headers, rows, suffix) => {
    const content = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    triggerDownload(new Blob(['\uFEFF', content], { type: 'text/csv;charset=utf-8' }), `${baseStem()}_${suffix}.csv`);
  };
  el.btnDownloadTakeoff.addEventListener('click', () => {
    if (state.takeoff) downloadCsv(state.takeoff.headers, state.takeoff.rows, 'controls_takeoff');
  });
  el.btnDownloadBom.addEventListener('click', () => {
    if (state.takeoff?.bom) downloadCsv(state.takeoff.bom.headers, state.takeoff.bom.rows, 'controls_bom');
  });

})();
