# HVAC OCR Studio

HVAC OCR Studio gives engineers a way to navigate mechanical drawings and Division 23 specifications. It reads the drawing index, organizes the sheets, and builds a bookmarked PDF for Bluebeam Revu. It uses existing PDF text where possible and runs local OCR where it needs to recover text.

## Process a plan set

1. Open the [web app](https://ccriske.github.io/hvac-ocr-studio/) or download `HVAC_OCR_Studio_Windows.zip` from [GitHub Releases](https://github.com/Ccriske/hvac-ocr-studio/releases/latest). On Windows, extract the full folder and run `HVAC_OCR_Studio.exe`. The desktop app uses a local engine and opens its workspace in an Edge or Chrome app window.
2. Open a mechanical plan or spec PDF. **Load sample HVAC package** opens a synthetic set with a drawing index, schedules, and rotated title blocks.
3. Use **Drawing Index**, the sheet categories, and **Equipment Links** to find pages. Matched index rows jump to the drawing, and unresolved or duplicate matches are labeled. Search by sheet number, title, or extracted text. **Schedules** and **Title Blocks** show the relevant extracted lines. Review **Unclassified** for sheets the app could not identify with enough confidence.
4. Select **Download PDF**. The export preserves the original page order, vector drawings, and existing bookmarks. The app adds sheet-number and HVAC bookmarks, links from matched sheet numbers in a detected index table, and editable highlight markups for the sheet number and one located occurrence of each equipment tag per page. CSV, JSON, and TXT are also available for review and downstream use.

## Open the export in Bluebeam Revu

- Press **Alt+B** to open the Bookmarks panel. The export groups drawings by type and includes an **Equipment Cross-Reference**. Expand an equipment tag such as `AHU-1` to jump to pages that mention it.
- In the Markups List, look for the author **HVAC OCR Studio** to review, hide, or remove generated highlights. Highlights appear only where the app can locate the text on the PDF page.
- If the team runs OCR in Revu, save the PDF from Revu, then select **Use existing PDF text only** in Studio before opening it. Studio builds the same bookmarks and highlights from the saved text. Pages without selectable text are identified in the workspace.

[Revu Bookmarks panel](https://support.bluebeam.com/user-manual/menus/window/create-edit-bookmarks.html) · [Revu OCR options](https://support.bluebeam.com/user-manual/menus/document/ocr.html) · [Revu Highlight tool](https://support.bluebeam.com/user-manual/menus/tools/highlight-tool.html)

## How sheet identification works

Studio reads a drawing index or sheet list by finding its column headers and matching sheet numbers with titles on the same row. The printed value in a labeled title-block field takes precedence over nearby callouts, and the highlight uses that field’s location. It matches using title-block text, PDF page labels, and distinctive headings. For sheets it cannot match to the index, it checks page headings and Division 23 section headings. A reference such as “See M-601” is treated as a reference, and conflicting or weak evidence can leave a page unclassified. When a set has a consistent labeled sheet-ID field, Studio skips uncertain identities and avoids using body notes as sheet titles.

Title-block OCR checks all four page edges on portrait and landscape sheets at 0°, 90°, 180°, and 270°. It also checks for explicitly labeled sheet numbers inside the page when edge text does not identify the sheet. A scanned title block can be recovered on a page with selectable body text. Low-resolution scans, ambiguous sheet numbers, and text split across unusual layouts can still require review.

## Data handling

The browser processes PDFs in memory. The desktop app uses a local server and temporary files on the same machine. It recompresses page content after adding the searchable layer. Both interfaces load browser libraries from public CDNs. Project PDFs stay on the user's machine.

## Build and verify

- `site/index.html` is the shared interface. It runs browser OCR and renders the desktop workflow and PDF highlights.
- `hvac_pdf_ocr.py` is the native OCR, drawing classification, and PDF bookmark engine. `hvac_ocr_desktop.py` serves the interface and launches the desktop app window.
- For a local Windows build, install Python 3.11 or later and Tesseract OCR, then run `build_exe.bat`. The portable build is under `dist\HVAC_OCR_Studio`.
- Run `python -m unittest discover -s tests` with the native engine’s Python dependencies installed and `node --test tests/sheet_navigation.test.cjs` for the shared export layout logic.
- The GitHub Actions workflows deploy `site/` to GitHub Pages and build and publish the portable Windows ZIP from `main` when the relevant files change.

## Changes

- **Linked drawing index and positioned sheet IDs** match printed rows and title-block fields, link confident matches, and flag ambiguous rows.

- **Title-block recognition and automatic highlights** expanded the layouts Studio checks and made editable PDF highlights part of each export.
- **Drawing index classification** added index-based sheet identification, an Unclassified view, and more focused bookmark groups. [PR #2](https://github.com/Ccriske/hvac-ocr-studio/pull/2)
- **PDF export and Revu workflow** preserved original bookmarks and links, improved rotated text alignment and cancellation, and added existing-text mode. [PR #1](https://github.com/Ccriske/hvac-ocr-studio/pull/1)
