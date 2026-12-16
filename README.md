# BAS Takeoff

[Open BAS Takeoff](https://ccriske.github.io/hvac-ocr-studio/) to build a building automation takeoff from mechanical drawings and controls specifications. It returns a PDF bookmarked and highlighted for Bluebeam Revu and an Excel workbook with the BOM and takeoff.

## Use it

1. Drop the drawing and specification PDFs on the page, or use **Choose PDFs**, then select **Build takeoff**. If a file isn't recognized, pick its type.
2. If pages need OCR, run **Document → OCR** in Revu and choose the saved copy, or use **Run OCR here**.
3. Download the PDF and the Excel workbook.

## In Bluebeam Revu

- **Page labels** are the sheet numbers (M-601) and spec section pages (23 09 93-2), so thumbnails, page navigation and the Markups list show sheets instead of PDF page numbers.
- **Markups list (Alt+L).** Each scheduled unit gets one green highlight on its schedule row, with Subject set to its type (`VAV tag`, `CV tag`) and the tag and schedule ratings in Comments. Sort or filter by Subject to count units by type. Yellow highlights mark controls sources, notes and spec requirements. Blue highlights mark search terms, with Subject `Search: UPS`, `Search: NEMA` and so on. All markups use author **HVAC OCR Studio**.
- **Bookmarks (Alt+B).**
  - **Equipment** groups every tag by type. Each tag opens at its schedule row, with its schedule, schematic, sequence and points list sheets beneath it.
  - **Bid Review** lists plan notes that change the controls price (responsibility, conduit and wiring, integration, closeout), possible plan and spec discrepancies, tag variants, existing or demolition scope, missing schedule matches, and items added since an earlier set.
  - **Search Terms** lists every line with a word from the estimating search list, one group per term: UPS, lock, enclosure, NEMA, conduit, rigid / EMT, CO2, pressure independent valve, explosion-proof, workstation, laptop, PoE, outdoor rated, failure, bid bond, occupancy and training. Rare terms are found anywhere in the set. Words common to every trade (lock, enclosure, NEMA, conduit, EMT, workstation, outdoor rated, failure, occupancy, training) are found only on mechanical and controls sheets, Division 23 and 25 sections, or a line that names the BAS. Up to six lines per term per page.
  - **Controls Takeoff** lists source pages by type: schematics, sequences, points lists, equipment schedules, controls notes and controls spec sections.
  - **Mechanical Sheets**, **Controls Specification Review** and **Drawing Index** follow. Index rows link to their sheets.

[Revu Bookmarks panel](https://support.bluebeam.com/user-manual/menus/window/create-edit-bookmarks.html) · [Revu OCR options](https://support.bluebeam.com/user-manual/menus/document/ocr.html) · [Revu Highlight tool](https://support.bluebeam.com/user-manual/menus/tools/highlight-tool.html)

## Excel workbook

Sheets appear only when they have content, in this order:

- **Summary**: documents, counts, and what each sheet holds.
- **BOM**: see below. Each equipment type starts with a bold Equipment line listing its tags.
- **Takeoff**: one row per equipment tag found on a schedule, schematic, sequence or points list, shaded by type. **Schedule data (verify)** lists ratings from the unit's own schedule row. Source columns cite the sheet and PDF page. **Typical, verify** marks a match from a labeled typical detail, and **OCR match, verify** a corrected OCR lookalike. The yellow **Verified quantity** and **BidTracer system or assembly** columns are for the estimator.
- **Plan notes**, **Spec requirements**, **Search terms**, **Discrepancies** and **Changes**, each with the source sheet or section and PDF page. Plan notes, spec requirements and search terms have a yellow **User note** column for the estimator.

Every table has a frozen, filterable header and prints landscape at page width with the header repeated.

## BOM

The BOM lists each equipment type with its count, then the controls devices for it.

- Devices start from a typical list per type, for example a VAV box gets a controller, space sensor, discharge air sensor and reheat valve.
- A device is marked **Drawings** with the sheet when a line on that unit's schematic, points list or sequence names both the unit and the device. Devices named only beside other units stay **Typical, verify**. Devices the drawings show that aren't on the typical list are added.
- Control valve (CV) and control damper (CD) schedules count as the valves and actuators for the units they serve, so those aren't counted twice.

Every **Typical, verify** line is a starting point. Check it against the points list and sequence before pricing.

## Plan and spec discrepancies

**Bid Review → Possible plan / spec discrepancies** pairs a plans bookmark with a specs bookmark. It checks BAS wiring in conduit, network protocols, trend intervals, acceptable manufacturers, control power, controls warranty and training hours. A clear list doesn't mean the documents agree.

## Compare with an earlier set

Open **Compare with an earlier set** and choose the earlier issue, such as the bid set before an addendum. Added equipment tags, controls plan notes, spec sections and spec requirements are bookmarked under **Bid Review → Added since previous set**, and the workbook's **Changes** sheet lists added and removed items. The earlier set is read without OCR.

## How sheet identification works

The app reads a drawing index or sheet list by finding its column headers and matching sheet numbers with titles on the same row. The printed value in a labeled title-block field takes precedence over nearby callouts. It matches using title-block text, PDF page labels, and distinctive headings. For sheets it cannot match to the index, it checks page headings and Division 23 section headings. A reference such as “See M-601” is treated as a reference, and conflicting or weak evidence can leave a page unclassified. When a set has a consistent labeled sheet-ID field, the app skips uncertain identities and avoids using body notes as sheet titles.

Browser OCR checks all four page edges on portrait and landscape sheets at 0°, 90°, 180°, and 270°. It also checks for explicitly labeled sheet numbers inside the page when edge text does not identify the sheet. Low-resolution scans, ambiguous sheet numbers, and text split across unusual layouts can still require review.

## How the OCR check works

The app looks for usable selectable text, including text saved by OCR and text embedded when the PDF was created. Pages with little selectable text and substantial raster or vector drawing content may need OCR. Blank pages and simple graphics generally pass without a prompt. This is a page-level check. A page with sufficient body text and an image-only title block can pass, so review any missing sheet IDs in Bluebeam.

## Data handling

The app processes PDFs in your browser. It loads its PDF and OCR libraries from public CDNs and its typeface (Archivo) from Google Fonts. Project PDFs stay on your device.

## Branding

The header uses the [EMCOR logo from EMCOR Group’s SEC filing](https://www.sec.gov/Archives/edgar/data/105634/000114036126015809/0001140361-26-015809-index.htm). The site bundles that image and uses its teal as the basis for the interface colors.

## Build and verify

- GitHub Pages deploys the static files in `site/` from `main`. There is no build step.
- For local development, run `python -m http.server 8000 --directory site` and open `http://localhost:8000`.
- Run `node --test tests/*.test.cjs` for the export layout, OCR preflight, controls takeoff, workbook, exclusions, and set compare tests.
- The Pages workflow runs these tests on every pull request and push to `main`, and deploys only if they pass.

