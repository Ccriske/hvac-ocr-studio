#!/usr/bin/env python3
"""
HVAC OCR Studio — Fast Lossless Vector-Preserving OCR & PDF Bookmarking Engine
==============================================================================
- Uses ThreadPoolExecutor + OMP_THREAD_LIMIT=1 so parallel C++ tesseract.exe
  subprocesses run at full multi-core speed on Windows with ZERO PyInstaller
  multiprocessing deadlocks.
- Overlays invisible (Tr 3) font-matched OCR text directly onto untouched
  original vector PDF pages (zero raster blur).
- Reads title blocks on all four edges at upright, sideways, and upside-down orientations.
- Embeds native hierarchical PDF Bookmarks (/Outlines) for Bluebeam / Acrobat.
"""

from __future__ import annotations

import concurrent.futures
import io
import os
import re
import sys
import threading
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Callable, List, Optional, Tuple

from PIL import Image, ImageEnhance, ImageFilter, ImageOps
import pypdf
import pypdfium2 as pdfium
import pytesseract
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen import canvas as rl_canvas

# Prevent OpenMP thread thrashing when running multiple tesseract.exe processes in parallel
os.environ.setdefault("OMP_THREAD_LIMIT", "1")

# Suppress flashing black CLI windows on Windows when pytesseract spawns tesseract.exe
if sys.platform == "win32":
    import subprocess as _sp
    _orig_sub_args = pytesseract.pytesseract.subprocess_args
    def _silent_sub_args(*args, **kwargs):
        res = _orig_sub_args(*args, **kwargs)
        res["creationflags"] = res.get("creationflags", 0) | getattr(_sp, "CREATE_NO_WINDOW", 0x08000000)
        return res
    pytesseract.pytesseract.subprocess_args = _silent_sub_args

EQUIPMENT_TAG_RE = re.compile(
    r"\b("
    r"AHU|RTU|VAV|FCU|EF|SF|RF|CH|CT|WP|HW|CW|HRV|ERV|DOAS|MAU|CU|ACU|"
    r"HP|UH|EUH|GUH|CRAC|CRAH|FSD|FD|SD|VFD|FTR|CUH|B|P"
    r")-\d{1,4}[A-Z]?\b", re.IGNORECASE
)
AIRFLOW_CAPACITY_RE = re.compile(
    r"\b(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*"
    r"(?:CFM|GPM|MBH|BTUH|BTU/H|TONS?|HP|ESP|WC|IN\.?\s*W\.?G\.?|FLA|MCA|MOP)\b",
    re.IGNORECASE,
)
CSI_DIV23_RE = re.compile(r"\b(?:SECTION\s+)?(23\s?\d{2}\s?\d{2}(?:\.\d{2})?)\b", re.IGNORECASE)
SHEET_ID = r"(?:[AGCSTELPFIHM]|M[HPCDE]|H[MV]|A[DS]|E[DL]|FP|PL)(?:[ \t]*[-–—][ \t]*|[ \t])?\d{1,4}(?:[ \t]*\.[ \t]*\d{1,3})?[A-Z]?"
SHEET_NUMBER_RE = re.compile(rf"(?<!\w){SHEET_ID}(?![\w.]|[-–—]\d)", re.I)
INDEX_HEADING_RE = re.compile(
    r"^(?:(?:MECHANICAL|HVAC|PROJECT|CONTRACT)\s+)?"
    r"(?:DRAWING\s+(?:INDEX|LIST)|SHEET\s+(?:INDEX|LIST)(?:\s+SCHEDULE)?|"
    r"(?:INDEX|LIST)\s+OF\s+(?:DRAWINGS|SHEETS))\b", re.I
)
INDEX_COLUMNS_RE = re.compile(r"^\s*(?:SHEET|DRAWING)\s*(?:NO\.?|NUMBER|#|ID)\s*[:|\-]?\s*(?:(?:SHEET|DRAWING)\s*)?(?:TITLE|NAME|DESCRIPTION)\s*$", re.I)
INDEX_ROW_RE = re.compile(rf"^({SHEET_ID})(?![\w.]|[-–—]\d)(?:\s|[:|–—-]|$)\s*[:|–—-]*\s*(.*)$", re.I)
SHEET_REFERENCE_RE = re.compile(r"\b(?:SEE|REFER TO|CONTINUED ON|SHOWN ON|PER\s+(?:SHEET|DRAWING))\b", re.I)
DIV23_SECTION_RE = re.compile(r"^\s*SECTION\s+23\s?\d{2}\s?\d{2}\b", re.I)

# Serialize pypdfium2 renders safely (PDFium itself is not guaranteed thread-safe across threads)
_PDFIUM_LOCK = threading.Lock()


@dataclass
class PageResult:
    page_number: int
    ocr_applied: bool
    categories: List[str] = field(default_factory=list)
    is_any_diagram: bool = False
    inferred_title: str = ""
    sheet_numbers: List[str] = field(default_factory=list)
    equipment_tags: List[str] = field(default_factory=list)
    capacities: List[str] = field(default_factory=list)
    csi_sections: List[str] = field(default_factory=list)
    title_block_lines: List[str] = field(default_factory=list)
    schedule_lines: List[str] = field(default_factory=list)
    text: str = ""
    ocr_warning: str = ""
    classification_source: str = "unclassified"
    index_page: Optional[int] = None
    page_label: str = ""


def sanitize_ascii(text: str) -> str:
    return re.sub(r"[^\x20-\x7E]", " ", text or "").strip()


def extract_entities(text: str) -> Tuple[List[str], List[str], List[str], List[str]]:
    tags = sorted({m.group(0).upper() for m in EQUIPMENT_TAG_RE.finditer(text)})
    caps = sorted({" ".join(m.group(0).upper().split()) for m in AIRFLOW_CAPACITY_RE.finditer(text)})
    csi = sorted({" ".join(m.group(1).split()) for m in CSI_DIV23_RE.finditer(text)})
    sheets = sorted({m.group(0).upper() for m in SHEET_NUMBER_RE.finditer(text)})
    return sheets, tags, caps, csi


def sheet_key(number: str) -> str:
    return re.sub(r"[-–—\s]", "", number.upper())


def text_lines(text: str) -> List[str]:
    return [line.strip() for line in text.splitlines() if line.strip()]


def read_sheet_index(text: str) -> dict[str, tuple[str, str]]:
    lines = text_lines(text)
    if not any(INDEX_HEADING_RE.search(line) or INDEX_COLUMNS_RE.search(line) for line in lines[:18]):
        return {}
    rows: dict[str, tuple[str, str]] = {}
    for i, line in enumerate(lines):
        row = INDEX_ROW_RE.match(line)
        if not row:
            continue
        number, title = row.groups()
        following = lines[i + 1] if i + 1 < len(lines) else ""
        if not title and following and not INDEX_ROW_RE.match(following) and not INDEX_COLUMNS_RE.match(following):
            title = following
        if (3 <= len(title) <= 135 and re.search(r"[A-Z]{2}", title, re.I)
                and not SHEET_REFERENCE_RE.search(title)):
            rows.setdefault(sheet_key(number), (number.upper(), title))
    return rows if len(rows) >= 2 else {}


TITLE_CATEGORIES = [
    ("sequence_of_ops", r"\b(?:SEQUENCES? OF OPERATIONS?|CONTROL SEQUENCE)\b"),
    ("control_diagram", r"\b(?:(?:CONTROL[S]?|DDC|BAS|WIRING)\s+(?:DIAGRAMS?|SCHEMATICS?)|POINTS LIST)\b"),
    ("schedule", r"\bSCHEDULES?\b"),
    ("diagram", r"\b(?:DIAGRAMS?|SCHEMATICS?|RISERS?)\b"),
    ("floorplan", r"\bPLANS?\b"),
    ("detail", r"\bDETAILS?\b"),
    ("general", r"\b(?:NOTES|LEGEND|SYMBOLS|ABBREVIATIONS|COVER)\b"),
]


def categories_for_title(title: str, number: str) -> List[str]:
    if number and not re.match(r"^[MH]", number, re.I):
        return []
    if not number and not re.search(
        r"\b(?:MECHANICAL|HVAC|DUCT\w*|PIPING|HYDRONIC|CONTROL\w*|DDC|BAS|AHU|RTU|VAV|EQUIPMENT|SEQUENCE)\b", title, re.I
    ):
        return []
    # Specific control diagrams should not also land in the generic diagram group.
    categories = [category for category, pattern in TITLE_CATEGORIES if re.search(pattern, title, re.I)]
    if "control_diagram" in categories and "diagram" in categories:
        categories.remove("diagram")
    return categories


SHEET_LABEL_RE = re.compile(r"^(?:SHEET|DRAWING)\b\s*(?:NO\.?|NUMBER|#|ID)?\s*[:#]?\s*", re.I)
TITLE_BLOCK_MARGIN = 0.24


def is_title_block_point(x: float, y: float, width: float, height: float) -> bool:
    return (0 <= x <= width and 0 <= y <= height
            and min(x / width, 1 - x / width, y / height, 1 - y / height) <= TITLE_BLOCK_MARGIN)


def sheet_candidate(line: str, index: dict) -> tuple[str, int]:
    if len(line) > 135 or SHEET_REFERENCE_RE.search(line):
        return "", 0
    label = SHEET_LABEL_RE.match(line)
    clean = line[label.end():] if label else line
    numbers = list(SHEET_NUMBER_RE.finditer(clean))
    if len(numbers) != 1:
        return "", 0
    match = numbers[0]
    number = re.sub(r"\s*([-–—.])\s*", r"\1", match.group().upper())
    rest = (clean[:match.start()] + " " + clean[match.end():]).strip(" \t:|–—-")
    if label and not clean[:match.start()].strip(" \t:|–—-"):
        return number, 3
    if not rest:
        return number, 2
    indexed = index.get(sheet_key(number))
    if (indexed and indexed[1].casefold() in rest.casefold()) or categories_for_title(rest, number):
        return number, 1
    return "", 0


def identify_sheet(lines: List[str], title_block: List[str], label: str, index: dict) -> str:
    if SHEET_NUMBER_RE.fullmatch(label):
        return label.upper()
    edge_lines = lines[:7] + lines[-7:]
    for evidence in (title_block, edge_lines):
        candidates = {}
        best_rank = 0
        for line in evidence:
            number, rank = sheet_candidate(line, index)
            if not rank or rank < best_rank:
                continue
            if rank > best_rank:
                candidates.clear()
                best_rank = rank
            candidates[sheet_key(number)] = number
        if len(candidates) == 1:
            return next(iter(candidates.values()))
        if candidates:
            indexed = [number for key, number in candidates.items() if key in index]
            return indexed[0] if len(indexed) == 1 else ""
    return ""


def classify_document(results: List[PageResult]) -> None:
    index_pages = set()
    index = {}
    conflicts = set()
    for result in results:
        rows = read_sheet_index(result.text)
        if rows:
            index_pages.add(result.page_number)
        for key, (number, title) in rows.items():
            if key in index and index[key][1].casefold() != title.casefold():
                conflicts.add(key)
            index.setdefault(key, (number, title, result.page_number))
    for key in conflicts:
        index.pop(key, None)

    numbers_by_title: dict[str, List[str]] = {}
    for number, title, _page in index.values():
        if len(title.split()) >= 3:
            numbers_by_title.setdefault(" ".join(title.upper().split()), []).append(number)

    for result in results:
        lines = text_lines(result.text)
        fallback_title = lines[0][:135] if lines else "Untitled Sheet"
        if result.page_number in index_pages:
            result.categories = ["sheet_index"]
            result.inferred_title = "Drawing Index"
            result.classification_source = "index_page"
            result.sheet_numbers = []
            continue

        sheet = identify_sheet(lines, result.title_block_lines, result.page_label, index)
        headings = list(dict.fromkeys(result.title_block_lines + (lines[:5] if not sheet or re.match(r"^[MH]", sheet) else [])))
        headings = [line for line in headings if len(line) <= 135 and not SHEET_REFERENCE_RE.search(line)]
        section = next((line for line in lines[:6] if DIV23_SECTION_RE.search(line)), "")
        if not sheet and not section:
            title_matches = {
                number for line in headings
                if len(numbers := numbers_by_title.get(" ".join(line.upper().split()), [])) == 1
                for number in numbers
            }
            if len(title_matches) == 1:
                sheet = title_matches.pop()
        indexed = index.get(sheet_key(sheet))
        if indexed:
            sheet, title, index_page = indexed
            result.inferred_title = title
            result.categories = categories_for_title(title, sheet)
            if not result.categories:
                result.categories = next((cats for line in headings if (cats := categories_for_title(line, sheet))), [])
            result.classification_source = "sheet_index"
            result.index_page = index_page
        elif section and not sheet:
            result.inferred_title = next((line for line in lines[:6] if re.search(TITLE_CATEGORIES[0][1], line, re.I)), section)
            result.categories = ["sequence_of_ops"] if re.search(TITLE_CATEGORIES[0][1], result.inferred_title, re.I) or re.search(r"23\s?09\s?93", section) else ["spec"]
            result.classification_source = "section_heading"
        else:
            for line in headings:
                cats = categories_for_title(line, sheet)
                if cats:
                    result.inferred_title = line
                    result.categories = cats
                    result.classification_source = "page_heading"
                    break
        result.inferred_title = result.inferred_title or fallback_title
        result.sheet_numbers = [sheet] if sheet else []
        result.categories = result.categories or ["unclassified"]
        result.is_any_diagram = any(cat in result.categories for cat in ("diagram", "control_diagram"))


def build_invisible_text_overlay(
    width_pt: float,
    height_pt: float,
    words: List[dict],
) -> bytes:
    buf = io.BytesIO()
    c = rl_canvas.Canvas(buf, pagesize=(width_pt, height_pt))
    for w in words:
        txt = sanitize_ascii(w["text"])
        if not txt:
            continue
        font_size = max(4.0, min(w["h_pt"] * 0.92, 72.0))
        measured_w = stringWidth(txt, "Helvetica", font_size)
        h_scale = 100.0
        if measured_w > 0.5 and w["w_pt"] > 1.0:
            h_scale = max(40.0, min(250.0, (w["w_pt"] / measured_w) * 100.0))

        c.saveState()
        c.translate(w["x_pt"], w["y_pt"])
        if w.get("rot", 0):
            c.rotate(w["rot"])
        tobj = c.beginText(0, 0)
        tobj.setFont("Helvetica", font_size)
        tobj.setHorizScale(h_scale)
        tobj.setTextRenderMode(3)  # Invisible, selectable & searchable
        tobj.textOut(txt)
        c.drawText(tobj)
        c.restoreState()

    c.showPage()
    c.save()
    return buf.getvalue()


def unrotate_point(x: float, y: float, width: int, height: int, turn: int) -> tuple[float, float]:
    # Map OCR pixels from a clockwise-rotated image to the displayed page.
    return ((x, y), (y, height - x), (width - x, height - y), (width - y, x))[turn // 90]


def perimeter_image(gray: Image.Image) -> Image.Image:
    width, height = gray.size
    mx, my = round(width * TITLE_BLOCK_MARGIN), round(height * TITLE_BLOCK_MARGIN)
    mask = Image.new("L", gray.size, 255)
    for box in ((0, 0, width, my), (0, height - my, width, height),
                (0, my, mx, height - my), (width - mx, my, width, height - my)):
        mask.paste(gray.crop(box), box[:2])
    return mask


@dataclass
class OcrLine:
    text: str
    words: list
    bbox: tuple
    confidence: float
    turn: int
    edge: bool

    @property
    def score(self) -> float:
        return self.confidence + 24 * sheet_candidate(self.text, {})[1] + (5 if self.turn == 0 else 0)


def read_ocr_lines(image: Image.Image, turn: int, width: int, height: int, psm: int) -> List[OcrLine]:
    data = pytesseract.image_to_data(image, lang="eng", config=f"--oem 3 --psm {psm}",
                                    output_type=pytesseract.Output.DICT, timeout=30 if turn else 45)
    groups: dict[Tuple[int, int, int], list] = {}
    for i, raw in enumerate(data["text"]):
        text = raw.strip()
        if not text:
            continue
        x, y, w, h = (data[key][i] for key in ("left", "top", "width", "height"))
        key = tuple(data[key][i] for key in ("block_num", "par_num", "line_num"))
        groups.setdefault(key, []).append((text, x, y, w, h, float(data["conf"][i])))

    lines = []
    for words in groups.values():
        text = " ".join(word[0] for word in words)
        confidence = sum(word[5] for word in words) / len(words)
        rank = sheet_candidate(text, {})[1]
        if turn and (confidence < (48 if rank else 65) or not re.search(r"[a-z0-9]{2}", text, re.I)):
            continue
        left = min(word[1] for word in words)
        top = min(word[2] for word in words)
        right = max(word[1] + word[3] for word in words)
        bottom = max(word[2] + word[4] for word in words)
        a = unrotate_point(left, top, width, height, turn)
        b = unrotate_point(right, bottom, width, height, turn)
        x0, x1 = sorted((a[0], b[0]))
        y0, y1 = sorted((a[1], b[1]))
        edge = is_title_block_point((x0 + x1) / 2, (y0 + y1) / 2, width, height)
        lines.append(OcrLine(text, words, (x0, y0, x1, y1), confidence, turn, edge))
    return lines


def overlaps_ocr_line(a: tuple, b: tuple) -> bool:
    intersection = (min(a[2], b[2]) - max(a[0], b[0]), min(a[3], b[3]) - max(a[1], b[1]))
    if min(intersection) <= 0:
        return False
    smaller_area = min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]))
    return intersection[0] * intersection[1] >= 0.55 * smaller_area


def ocr_page_lossless(
    pdf_path: str,
    page_index: int,
    cancel_event: Optional[threading.Event] = None,
    title_block_only: bool = False,
    native_title_lines: tuple = (),
) -> Tuple[Optional[bytes], tuple, str, List[str], str]:
    if cancel_event and cancel_event.is_set():
        return None, (), "", [], ""

    with _PDFIUM_LOCK:
        with pdfium.PdfDocument(pdf_path) as doc:
            page = doc[page_index]
            try:
                width_pt, height_pt = page.get_size()
                # Cap raster size on large sheets while leaving the source PDF intact.
                scale = min(190 / 72, 3600 / max(width_pt, height_pt))
                bitmap = page.render(scale=scale)
                try:
                    img_w, img_h = bitmap.width, bitmap.height
                    pos = bitmap.get_posconv(page)
                    x0, y0 = pos.to_page(0, img_h)
                    xx, yx = pos.to_page(img_w, img_h)
                    xy, yy = pos.to_page(0, 0)
                    ctm = ((xx - x0) / width_pt, (yx - y0) / width_pt,
                           (xy - x0) / height_pt, (yy - y0) / height_pt, x0, y0)
                    pil_img = bitmap.to_pil().copy()
                finally:
                    bitmap.close()
            finally:
                page.close()

    is_landscape = width_pt > height_pt
    if cancel_event and cancel_event.is_set():
        return None, (), "", [], ""

    gray = ImageOps.autocontrast(ImageOps.grayscale(pil_img), cutoff=1)
    if is_landscape:
        gray = ImageEnhance.Contrast(gray).enhance(1.3).filter(ImageFilter.SHARPEN)

    sx = width_pt / max(1, img_w)
    sy = height_pt / max(1, img_h)

    perimeter = perimeter_image(gray)
    turns = ((90, Image.Transpose.ROTATE_270), (180, Image.Transpose.ROTATE_180), (270, Image.Transpose.ROTATE_90))
    warning = ""
    psm = 11 if is_landscape or title_block_only else 3
    try:
        lines = read_ocr_lines(perimeter if title_block_only else gray, 0, img_w, img_h, psm)
    except RuntimeError as exc:
        if str(exc) != "Tesseract process timeout":
            raise
        lines = []
        warning = "OCR timed out on this page."

    initial_text = "\n".join(line.text for line in lines)
    # A clearly labeled sheet number can be inset. Search the full image when
    # there is no initial title-block identity, without admitting body text as title evidence.
    initial_id = identify_sheet([], [line.text for line in lines if line.edge], "", {})
    search_interior = (not initial_id and not read_sheet_index(initial_text)
                       and not any(DIV23_SECTION_RE.search(line.text) for line in lines[:6]))
    for turn, transform in turns:
        if cancel_event and cancel_event.is_set():
            return None, (), "", [], ""
        try:
            rotated = (gray if search_interior else perimeter).transpose(transform)
            for line in read_ocr_lines(rotated, turn, img_w, img_h, 11):
                if line.edge or (search_interior and sheet_candidate(line.text, {})[1] == 3):
                    line.edge = True
                    lines.append(line)
        except RuntimeError as exc:
            if str(exc) != "Tesseract process timeout":
                raise
            warning = warning or "Some title-block OCR passes timed out."

    edges = []
    for line in sorted((line for line in lines if line.edge), key=lambda line: -line.score):
        if not any(overlaps_ocr_line(line.bbox, other.bbox) for other in edges):
            edges.append(line)

    native_lines = {" ".join(line.upper().split()) for line in native_title_lines}
    if title_block_only:
        edges = [line for line in edges if " ".join(line.text.upper().split()) not in native_lines]
    selected_edges = {id(line) for line in edges}
    selected = [
        line for line in lines
        if id(line) in selected_edges or (not title_block_only and not line.edge
                                         and not any(other.turn and overlaps_ocr_line(line.bbox, other.bbox) for other in edges))
    ]
    overlay_words = []
    for line in selected:
        for text, x, y, width, height, _confidence in line.words:
            left, bottom = unrotate_point(x, y + height, img_w, img_h, line.turn)
            advance, side = unrotate_point(x + width, y + height, img_w, img_h, line.turn)
            top_x, top_y = unrotate_point(x, y, img_w, img_h, line.turn)
            overlay_words.append({
                "text": text,
                "x_pt": left * sx,
                "y_pt": height_pt - bottom * sy,
                "w_pt": ((advance - left) ** 2 * sx ** 2 + (side - bottom) ** 2 * sy ** 2) ** 0.5,
                "h_pt": ((top_x - left) ** 2 * sx ** 2 + (top_y - bottom) ** 2 * sy ** 2) ** 0.5,
                "rot": line.turn,
            })

    overlay_pdf = build_invisible_text_overlay(width_pt, height_pt, overlay_words) if overlay_words else None
    return overlay_pdf, ctm, "\n".join(line.text for line in selected), [line.text for line in edges], warning


def add_engineering_bookmarks(writer: pypdf.PdfWriter, results: List[PageResult]) -> None:
    sections = [
        ("Drawing Index", [r for r in results if "sheet_index" in r.categories]),
        ("Floor Plans", [r for r in results if "floorplan" in r.categories]),
        ("Schedules", [r for r in results if "schedule" in r.categories]),
        ("Control Diagrams", [r for r in results if "control_diagram" in r.categories]),
        ("Sequence of Operations", [r for r in results if "sequence_of_ops" in r.categories]),
        ("All Diagrams & Schematics", [r for r in results if r.is_any_diagram]),
        ("Specifications (Div 23)", [r for r in results if "spec" in r.categories]),
        ("Details", [r for r in results if "detail" in r.categories]),
        ("General Notes & Legends", [r for r in results if "general" in r.categories]),
    ]

    for heading, items in sections:
        if not items:
            continue
        parent = writer.add_outline_item(f"{heading} ({len(items)})", items[0].page_number - 1)
        for item in items:
            tag = f"[{item.sheet_numbers[0]}] " if item.sheet_numbers else ""
            label = f"{tag}{item.inferred_title} (p.{item.page_number})"
            writer.add_outline_item(label, item.page_number - 1, parent=parent)

    tag_map: dict[str, List[PageResult]] = {}
    for r in results:
        for t in r.equipment_tags:
            tag_map.setdefault(t, []).append(r)

    if tag_map:
        first_page = next(iter(tag_map.values()))[0].page_number - 1
        eq_root = writer.add_outline_item(f"Equipment Cross-Reference ({len(tag_map)})", first_page)
        cat_names = {
            "floorplan": "Floor Plan",
            "schedule": "Schedule",
            "control_diagram": "Control Diagram",
            "sequence_of_ops": "Sequence of Ops",
            "diagram": "Diagram",
            "spec": "Spec",
        }
        for tag in sorted(tag_map.keys()):
            pages = tag_map[tag]
            tag_node = writer.add_outline_item(tag, pages[0].page_number - 1, parent=eq_root)
            for r in pages:
                cat = cat_names.get(r.categories[0], "Sheet") if r.categories else "Sheet"
                sh = f" ({r.sheet_numbers[0]})" if r.sheet_numbers else ""
                writer.add_outline_item(f"{cat}{sh} - p.{r.page_number}", r.page_number - 1, parent=tag_node)


def process_pdf_lossless(
    input_pdf: Path,
    output_pdf: Optional[Path] = None,
    workers: Optional[int] = None,
    progress_cb: Optional[Callable[[int, str], None]] = None,
    cancel_event: Optional[threading.Event] = None,
    *,
    existing_text_only: bool = False,
    add_bookmarks: bool = True,
) -> dict:
    if output_pdf is None:
        output_pdf = input_pdf.with_name(f"{input_pdf.stem}_searchable.pdf")

    reader = pypdf.PdfReader(str(input_pdf))
    if reader.is_encrypted and not reader.decrypt(""):
        raise ValueError("Open the PDF with its password and save an unlocked copy before processing.")
    total = len(reader.pages)
    if total == 0:
        raise ValueError("The PDF has no pages.")
    if progress_cb:
        progress_cb(4, f"Inspecting {total} page(s) for existing text...")

    existing_texts: List[str] = []
    page_labels = reader.page_labels
    native_title_blocks: List[List[str]] = []
    ocr_indices: dict[int, bool] = {}

    for idx, page in enumerate(reader.pages):
        if cancel_event and cancel_event.is_set():
            raise RuntimeError("Cancelled by user.")
        title_block = []
        box = page.cropbox
        w, h = float(box.width), float(box.height)
        rotation = page.rotation % 360
        visual_width, visual_height = (h, w) if rotation % 180 else (w, h)

        def capture_title_block(text, cm, tm, _font, _size):
            x = tm[4] * cm[0] + tm[5] * cm[2] + cm[4]
            y = tm[4] * cm[1] + tm[5] * cm[3] + cm[5]
            local_x, local_y = x - float(box.left), y - float(box.bottom)
            visual_x, visual_y = ((local_x, h - local_y), (local_y, local_x),
                                  (w - local_x, local_y), (h - local_y, w - local_x))[rotation // 90]
            at_edge = is_title_block_point(visual_x, visual_y, visual_width, visual_height)
            title_block.extend(line for line in text_lines(text) if at_edge or sheet_candidate(line, {})[1] == 3)

        txt = (page.extract_text(visitor_text=capture_title_block) or "").strip()
        existing_texts.append(txt)
        native_title_blocks.append(title_block)
        if not existing_text_only:
            if len(txt) < 80:
                ocr_indices[idx] = False
            elif not identify_sheet([], title_block, page_labels[idx], {}) and not read_sheet_index(txt) and len(page.images):
                ocr_indices[idx] = True

    ocr_map: dict[int, Tuple[Optional[bytes], tuple, str, List[str], str]] = {}

    if ocr_indices:
        # ThreadPoolExecutor runs external C++ tesseract.exe processes in true parallel
        # with zero Windows PyInstaller multiprocessing deadlocks!
        max_w = workers or max(2, min((os.cpu_count() or 4), 6))
        actual_w = max(1, min(max_w, len(ocr_indices)))
        if progress_cb:
            progress_cb(
                10,
                f"Running parallel OCR on {len(ocr_indices)}/{total} page(s) ({actual_w} threads)...",
            )

        done = 0
        with concurrent.futures.ThreadPoolExecutor(max_workers=actual_w) as pool:
            futs = {
                pool.submit(
                    ocr_page_lossless,
                    str(input_pdf),
                    idx,
                    cancel_event,
                    ocr_indices[idx],
                    tuple(native_title_blocks[idx]),
                ): idx
                for idx in ocr_indices
            }
            for fut in concurrent.futures.as_completed(futs):
                if cancel_event and cancel_event.is_set():
                    pool.shutdown(wait=False, cancel_futures=True)
                    raise RuntimeError("Cancelled by user.")
                ocr_map[futs[fut]] = fut.result()
                done += 1
                if progress_cb:
                    pct = 10 + int((done / len(ocr_indices)) * 78)
                    progress_cb(pct, f"OCR completed {done} of {len(ocr_indices)} page(s)...")

    if cancel_event and cancel_event.is_set():
        raise RuntimeError("Cancelled by user.")

    if progress_cb:
        progress_cb(90, "Merging lossless text layer & building PDF bookmarks...")

    writer = pypdf.PdfWriter(clone_from=reader)
    results: List[PageResult] = []

    for idx in range(total):
        if cancel_event and cancel_event.is_set():
            raise RuntimeError("Cancelled by user.")
        warning = ""
        if idx in ocr_map:
            ov_bytes, ctm, txt, tb_lines, warning = ocr_map[idx]
            if ov_bytes:
                ov_page = pypdf.PdfReader(io.BytesIO(ov_bytes)).pages[0]
                output_page = writer.pages[idx]
                output_page.merge_transformed_page(ov_page, ctm)
                # Merging expands the original content streams. Store them compressed again.
                output_page.compress_content_streams()
            tb_lines = list(dict.fromkeys(tb_lines + native_title_blocks[idx]))
            native = existing_texts[idx]
            if native and not all(line in txt for line in native.splitlines()):
                txt = "\n".join(filter(None, (native, txt)))
            ocr_applied = ov_bytes is not None
        else:
            txt = existing_texts[idx]
            if existing_text_only and not txt:
                warning = "No existing text. Run OCR in Revu or HVAC OCR Studio."
            tb_lines = native_title_blocks[idx]
            ocr_applied = False

        _, tags, caps, csi = extract_entities(txt)
        sched_lines = [line for line in text_lines(txt) if re.search(
            r"\b(?:SCHEDULES?|CFM|GPM|TONS?|MBH|ESP|HP)\b", line, re.I
        )]
        results.append(
            PageResult(
                page_number=idx + 1,
                ocr_applied=ocr_applied,
                page_label=page_labels[idx],
                equipment_tags=tags,
                capacities=caps,
                csi_sections=csi,
                title_block_lines=tb_lines,
                schedule_lines=sched_lines,
                text=txt,
                ocr_warning=warning,
            )
        )

    if add_bookmarks:
        classify_document(results)
        add_engineering_bookmarks(writer, results)
    if cancel_event and cancel_event.is_set():
        raise RuntimeError("Cancelled by user.")
    output_pdf.parent.mkdir(parents=True, exist_ok=True)
    with open(output_pdf, "wb") as f:
        writer.write(f)

    if progress_cb:
        progress_cb(100, f"Done — {total} page(s) processed.")

    return {
        "source_file": str(input_pdf),
        "output_pdf": str(output_pdf),
        "total_pages": total,
        "pages_ocr_processed": sum(r.ocr_applied for r in results),
        "pages": [asdict(r) for r in results],
    }


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python hvac_pdf_ocr.py <input.pdf> [output.pdf]")
        raise SystemExit(1)
    inp = Path(sys.argv[1])
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    rep = process_pdf_lossless(inp, out, progress_cb=lambda p, m: print(f"[{p:3d}%] {m}"))
    print(f"Done: {rep['output_pdf']} ({rep['pages_ocr_processed']}/{rep['total_pages']} OCR'd)")
