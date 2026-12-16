# HVAC OCR Studio

[Open HVAC OCR Studio](https://ccriske.github.io/hvac-ocr-studio/) to prepare mechanical drawings and project specifications for Bluebeam Revu. Studio adds sheet and spec bookmarks, drawing index links, and editable highlights. It automatically reuses selectable PDF text and recommends Bluebeam Revu when pages appear to need OCR.

## Process a plan set

1. Drop the plan and specification PDFs into the same area, in any order, or use **Choose PDFs**. Select **Process**. A single plan set, specification volume, or combined PDF works too. Studio checks the content for sheet labels, drawing indexes, and specification sections. If it can’t identify a file, it asks you to choose its type.
2. Studio checks each page for selectable text. If it recommends OCR, open the original PDF in Revu and use **Document → OCR**. Save the PDF and choose the saved copy in Studio. Use **Run OCR here** to process the flagged pages in your browser. The sample runs its browser OCR automatically.
3. Select **Download PDF** and open it in Bluebeam Revu. Multi-file exports place plan and combined PDFs before separate specifications. The first PDF in the resulting order supplies the original bookmarks. Appended PDFs get Studio bookmarks. Keep the originals for their document-level navigation.
4. Select **Download Excel workbook** for one file to share with estimators and sales: a summary, the takeoff, equipment counts by type, draft exclusions, plan notes, spec requirements, possible discrepancies, changes since a previous set, and Find terms hits. PDF page numbers refer to the downloaded PDF.
5. Select **Copy draft exclusions** to paste a numbered list of exclusions, clarifications, and inclusions into a proposal. See [Draft exclusions and clarifications](#draft-exclusions-and-clarifications).
6. Select **Download takeoff CSV** when the app finds equipment references on controls source sheets. **Review processing details** contains the JSON report for unresolved drawing-index rows and other extraction details.

## Open the export in Bluebeam Revu

- Press **Alt+B** to open the Bookmarks panel. Start with **Find Terms** or **Bid Review** if present. **Controls Takeoff** lists controls drawing sources by type. **Mechanical Sheets** collects mechanical drawings. **Controls Specification Review** contains sections with requirements that can affect the controls estimate.
- Studio limits generated bookmark names to 40 characters. Specification evidence names use the article number, subject, and any available duration or quantity. Each specification evidence bookmark opens at its highlight. Requirements without reliable text geometry appear in the JSON report. Drawing and discrepancy references marked **(page)** open at the full page. In the Markups List, filter to author **HVAC OCR Studio** to find the evidence by subject.
- The specification scan reads every page, including continuation pages. It bookmarks only requirements that change the controls price: scope and responsibility (who furnishes or installs, work by others, demolition or reuse), acceptable manufacturers, conduit and control power, integration and network, and testing, training, warranty, and software closeout items. Product descriptions, sequences of operation, setpoints and alarms, and routine submittals stay in the PDF without bookmarks. Wiring, integration, and closeout requirements get one bookmark per keyword in each section. Each scope and manufacturer statement gets its own bookmark. Outside dedicated controls sections, a clause needs a controls scope or a clear equipment integration requirement.

### Possible plan and spec discrepancies

Open **Bid Review → Possible plan / spec discrepancies**. Each item has a plans bookmark and a specifications bookmark for the two cited statements. The JSON report includes both excerpts and their source page numbers.

The comparison checks explicit requirements for BAS wiring in conduit, BAS network protocols, BAS trend intervals, acceptable BAS manufacturers, who provides control power, the controls warranty period, and controls training hours. Warranty periods compare in months, so 1 year matches 12 months. Manufacturer lists can be one sentence or a numbered list under a "Manufacturers:" heading. It skips recognized alternatives, negations, conditions, "or approved equal" and "minimum" language, lists with a manufacturer it doesn't recognize, training given per session, and topics with multiple values on either side. Manufacturer, warranty, and training statements count only in controls sections, on controls sheets, or when they name the BAS or controls contractor. A clear review list does not establish that the plans and specs agree. Verify which requirements apply and which document governs before bidding.

[Revu Bookmarks panel](https://support.bluebeam.com/user-manual/menus/window/create-edit-bookmarks.html) · [Revu OCR options](https://support.bluebeam.com/user-manual/menus/document/ocr.html) · [Revu Highlight tool](https://support.bluebeam.com/user-manual/menus/tools/highlight-tool.html)

### Find terms

Open **Find terms** before you select **Process**. Enter one term per line, and use `|` for alternate wording, such as `liquidated damages | LD`. **Add preset** appends the Division 01, Mechanical / HVAC, or Electrical term list. **Whole words** is on by default, so `LD` doesn’t match `BUILD`. The terms and options are saved in this browser.

Each term found gets a group under **Find Terms** in the Bookmarks panel, with one bookmark per page. Each bookmark is labeled with the spec section or sheet ID, plus the hit count. Every match is highlighted in blue. The results screen lists terms that weren’t found. The JSON report includes each term’s pages, counts, and first-match context.

## Prepare a controls estimate

In Bluebeam, expand **Controls Takeoff** for source pages grouped by control schematics, sequences of operation, points lists, equipment schedules, controls notes, and the Division 23 09 and Division 25 controls specification sections (one bookmark per section). A sheet that contains a schematic and a points list can appear in both groups.

**Bid Review** links to plan notes that change the controls price: trade responsibility for controls items (who furnishes, installs, or wires them), conduit and control power, integration and interlocks, and testing and closeout on controls sheets. Each note appears under one topic. Each scope note gets its own bookmark named for the item. Other topics get one bookmark per keyword on a sheet. “See Section…” references and general trade notes, such as cutting and patching or test and balance, are not bookmarked. It scans the full PDF, including electrical notes with controls context, and highlights the matching phrase when it can locate it accurately. It also groups possible tag variants, existing or demolition scope, and missing exact schedule matches. The takeoff CSV carries the equipment review notes, and the JSON report carries excerpts from the document-wide scan. Confirm the full requirement and scope on the source sheet.

Select **Download takeoff CSV** for one row per equipment tag found on a schedule, schematic, sequence, or points-list sheet. Compound tags such as VAV-1-01 and VAV-1-02 stay separate rows, and long family names are read with or without a hyphen (AHU-1, AHU 1, AHU1). A sequence of operations specification section (23 09 93) is cited in **Sequences of operation** for tags that also appear on the drawings. **Type** holds the equipment family (AHU, VAV, EF…) for pivoting counts. **Schedule data (verify)** lists ratings such as CFM, GPM, HP, and tons printed on the tag’s schedule row, including a row that wraps onto the next line. Each source column shows the sheet ID and PDF page where available. An unqualified entry means the exact tag appears on that page. **Typical, verify** marks a possible match from an explicitly labeled typical detail for the equipment family. **OCR match, verify** marks a corrected OCR lookalike. A tag can appear on a page as part of an interlock or another system’s detail, so confirm applicability on the drawing.

Equipment tags are highlighted when they are evidence for a Bid Review item. Verify the applicable scope, quantities, and system assemblies before entering them in BidTracer. The **Verified quantity** and **BidTracer system or assembly** columns start blank.

The CSV is a review worksheet. It does not connect to BidTracer or populate an estimate.

## Compare with a previous set

Open **Compare with a previous set** before you select **Process**, and choose the earlier issue of the same documents, such as the bid set before an addendum. Studio reads both sets the same way and lists equipment tags, controls plan notes, spec sections, and controls spec requirements that were added or removed.

- In Bluebeam, open **Bid Review → Added since previous set**. Each added item opens at its highlight in the new set.
- The Excel workbook's **Changes** sheet lists added and removed items. Removed items cite the page in the previous set.
- Reworded requirements appear as one removed and one added item.
- The previous set is read without OCR. Run OCR in Revu first if it is a scan. The results screen says how many previous pages had no selectable text.

## Draft exclusions and clarifications

Studio turns its scope findings into a starting list for the proposal. Each item quotes and cites its sheet or section.

- **Exclusions** come from notes that put an item by others, by the owner, or not in contract.
- **Clarifications** come from furnish, install, and wiring splits, existing-system work, manufacturer requirements, and possible plan / spec discrepancies (with a blank for the basis of the bid).
- **Inclusions** come from closeout requirements with a duration, such as a 2-year warranty or 16 hours of training.

The list is a draft. Edit the wording and confirm the scope before it goes in a proposal.

## How sheet identification works

Studio reads a drawing index or sheet list by finding its column headers and matching sheet numbers with titles on the same row. The printed value in a labeled title-block field takes precedence over nearby callouts. It matches using title-block text, PDF page labels, and distinctive headings. For sheets it cannot match to the index, it checks page headings and Division 23 section headings. A reference such as “See M-601” is treated as a reference, and conflicting or weak evidence can leave a page unclassified. When a set has a consistent labeled sheet-ID field, Studio skips uncertain identities and avoids using body notes as sheet titles.

Browser OCR checks all four page edges on portrait and landscape sheets at 0°, 90°, 180°, and 270°. It also checks for explicitly labeled sheet numbers inside the page when edge text does not identify the sheet. Low-resolution scans, ambiguous sheet numbers, and text split across unusual layouts can still require review.

## How the OCR check works

Studio looks for usable selectable text, including text saved by OCR and text embedded when the PDF was created. Pages with little selectable text and substantial raster or vector drawing content may need OCR. Blank pages and simple graphics generally pass without a prompt. This is a page-level check. A page with sufficient body text and an image-only title block can pass, so review any missing sheet IDs in Bluebeam.

## Data handling

Studio processes PDFs in your browser. The app loads its PDF and OCR libraries from public CDNs and its typeface (Archivo) from Google Fonts. Project PDFs stay on your device.

## Branding

The header uses the [EMCOR logo from EMCOR Group’s SEC filing](https://www.sec.gov/Archives/edgar/data/105634/000114036126015809/0001140361-26-015809-index.htm). The site bundles that image and uses its teal as the basis for the interface colors.

## Build and verify

- GitHub Pages deploys the static files in `site/` from `main`. There is no build step.
- For local development, run `python -m http.server 8000 --directory site` and open `http://localhost:8000`.
- Run `node --test tests/*.test.cjs` for the export layout, OCR preflight, controls takeoff, workbook, exclusions, and set compare tests.
- The Pages workflow runs these tests on every pull request and push to `main`, and deploys only if they pass.

