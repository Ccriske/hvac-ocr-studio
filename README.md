# HVAC OCR Studio

[Open HVAC OCR Studio](https://ccriske.github.io/hvac-ocr-studio/) to prepare mechanical drawings and project specifications for Bluebeam Revu. Studio adds sheet and spec bookmarks, drawing index links, and editable highlights. It automatically reuses selectable PDF text and recommends Bluebeam Revu when pages appear to need OCR.

## Process a plan set

1. Choose or drop a PDF. For separate plans and specs, choose the plans as the first PDF and use **Add specifications PDF** for the project manual or cut sheets. You can also use the specifications picker by itself. Select **Prepare PDF**. **Try the sample** runs a synthetic set with a drawing index, schedules, and rotated title blocks.
2. Studio checks each page for selectable text. If it recommends OCR, open the original PDF in Revu and use **Document → OCR**. Save the PDF and choose the saved copy in Studio. Use **Run OCR here** to process the flagged pages in your browser. The sample runs its browser OCR automatically.
3. Select **Download PDF** and open it in Bluebeam Revu. A paired export appends the specification pages after the plans and creates new bookmarks for the appended specs. Original plan bookmarks and drawings are retained. Keep the original specifications PDF for its document-level navigation.
4. Select **Download takeoff CSV** when the app finds equipment references on controls source sheets. **Review processing details** contains the JSON report for unresolved drawing-index rows and other extraction details.

## Open the export in Bluebeam Revu

- Press **Alt+B** to open the Bookmarks panel. Start with **Bid Review** if it’s present. **Controls Takeoff** lists controls source sheets by type. **Mechanical Sheets** collects mechanical drawings. **Specifications** groups spec sections and their relevant requirements, with Divisions 23 and 25 first.
- Evidence bookmarks open around the highlighted note, tag, or heading when the app can locate the text reliably. Otherwise the bookmark opens the page. In the Markups List, filter to author **HVAC OCR Studio** to find the evidence by subject.

### Possible plan and spec discrepancies

Open **Bid Review → Possible plan / spec discrepancies**. Each item has a plans bookmark and a specifications bookmark for the two cited statements. The JSON report includes both excerpts and their source page numbers.

The comparison checks explicit requirements for BAS wiring in conduit, BAS network protocols, and BAS trend intervals. It skips recognized alternatives, conditions, and topics with multiple values on either side. A clear review list does not establish that the plans and specs agree. Verify which requirements apply and which document governs before bidding.

[Revu Bookmarks panel](https://support.bluebeam.com/user-manual/menus/window/create-edit-bookmarks.html) · [Revu OCR options](https://support.bluebeam.com/user-manual/menus/document/ocr.html) · [Revu Highlight tool](https://support.bluebeam.com/user-manual/menus/tools/highlight-tool.html)

## Prepare a controls estimate

In Bluebeam, expand **Controls Takeoff** for source pages grouped by control schematics, sequences of operation, points lists, equipment schedules, controls notes, and any detected Division 23 controls specifications. A sheet that contains a schematic and a points list can appear in both groups.

**Bid Review** links to trade responsibility, specification references, conduit and wiring, integration, and closeout notes. It recognizes forms such as “Div. 23,” “Division 25,” and “Section 23 09 23,” plus relevant references to Divisions 26, 27, and 28. It scans the full PDF, including electrical notes with controls context, and highlights the matching phrase when it can locate it accurately. It also groups possible tag variants, existing or demolition scope, and missing exact schedule matches. The takeoff CSV carries the equipment review notes, and the JSON report carries excerpts from the document-wide scan. Confirm the full requirement and scope on the source sheet.

### Verify schematic quantities

In Bluebeam, open **Controls Quantity Takeoff**, expand a schematic sheet, and select an equipment or device type. Each blue highlight marks one tag counted on that sheet. **Download quantity CSV** lists the same tags and counts and leaves **Verified quantity** blank for the estimator.

The first pass counts recognizable equipment and device tags once per sheet, including explicit shorthand such as `AHU-01 & -02`. It flags tags seen on multiple sheets and leaves typical multipliers and unlabeled symbols for manual takeoff. If schematic and points-list regions cannot be separated, it limits the count to explicit schematic heading tags and flags the sheet for review. Sheet counts are intended for verification before they are used as bid quantities.

Select **Download takeoff CSV** for one row per equipment tag found on a schedule, schematic, sequence, or points-list sheet. Each source column shows the sheet ID and PDF page where available. An unqualified entry means the exact tag appears on that page. **Typical, verify** marks a possible match from an explicitly labeled typical detail for the equipment family. **OCR match, verify** marks a corrected OCR lookalike. A tag can appear on a page as part of an interlock or another system’s detail, so confirm applicability on the drawing.

Equipment tags are highlighted when they are evidence for a Bid Review item. Verify the applicable scope, quantities, and system assemblies before entering them in BidTracer. The **Verified quantity** and **BidTracer system or assembly** columns start blank.

The CSV is a review worksheet. It does not connect to BidTracer or populate an estimate.

## How sheet identification works

Studio reads a drawing index or sheet list by finding its column headers and matching sheet numbers with titles on the same row. The printed value in a labeled title-block field takes precedence over nearby callouts. It matches using title-block text, PDF page labels, and distinctive headings. For sheets it cannot match to the index, it checks page headings and Division 23 section headings. A reference such as “See M-601” is treated as a reference, and conflicting or weak evidence can leave a page unclassified. When a set has a consistent labeled sheet-ID field, Studio skips uncertain identities and avoids using body notes as sheet titles.

Browser OCR checks all four page edges on portrait and landscape sheets at 0°, 90°, 180°, and 270°. It also checks for explicitly labeled sheet numbers inside the page when edge text does not identify the sheet. Low-resolution scans, ambiguous sheet numbers, and text split across unusual layouts can still require review.

## How the OCR check works

Studio looks for usable selectable text, including text saved by OCR and text embedded when the PDF was created. Pages with little selectable text and substantial raster or vector drawing content may need OCR. Blank pages and simple graphics generally pass without a prompt. This is a page-level check. A page with sufficient body text and an image-only title block can pass, so review any missing sheet IDs in Bluebeam.

## Data handling

Studio processes PDFs in your browser. The app loads its PDF and OCR libraries from public CDNs. Project PDFs stay on your device.

## Branding

The header uses the [EMCOR logo from EMCOR Group’s SEC filing](https://www.sec.gov/Archives/edgar/data/105634/000114036126015809/0001140361-26-015809-index.htm). The site bundles that image and uses its teal as the basis for the interface colors.

## Build and verify

- GitHub Pages deploys the static files in `site/` from `main`. There is no build step.
- For local development, run `python -m http.server 8000 --directory site` and open `http://localhost:8000`.
- Run `node --test tests/*.test.cjs` for the export layout, OCR preflight, and controls takeoff tests.

The Windows desktop app is [archived](archive/desktop/README.md).

## Changes

- **Mechanical bid review** prioritizes mechanical and controls sources, shortens bookmarks, and adds scope-note review and highlights.

- **Bid Review** adds source bookmarks for estimating exceptions and labels typical and OCR-inferred sources in the takeoff CSV.

- **Bluebeam-first OCR** checks the PDF on upload and offers browser OCR for pages that appear to need it.

- **Controls estimating handoff** groups scope references in the PDF and adds a takeoff worksheet with equipment, evidence, and review fields.

- **Web workflow** focuses on choosing a PDF, following progress, and downloading the result for Bluebeam. The desktop build is archived.

- **Linked drawing index and positioned sheet IDs** match printed rows and title-block fields, link confident matches, and flag ambiguous rows.

- **Title-block recognition and automatic highlights** expanded the layouts Studio checks and made editable PDF highlights part of each export.
- **Drawing index classification** added index-based sheet identification, an Unclassified view, and more focused bookmark groups. [PR #2](https://github.com/Ccriske/hvac-ocr-studio/pull/2)
- **PDF export and Revu workflow** preserved original bookmarks and links, improved rotated text alignment and cancellation, and added existing-text mode. [PR #1](https://github.com/Ccriske/hvac-ocr-studio/pull/1)
