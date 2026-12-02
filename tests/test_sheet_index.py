import unittest

from hvac_pdf_ocr import PageResult, classify_document


class SheetIndexTest(unittest.TestCase):
    def test_index_titles_override_cross_references_and_generic_headings(self):
        pages = [
            PageResult(1, False, text="MECHANICAL DRAWING INDEX\n"
                       "M-101 LEVEL 1 HVAC FLOOR PLAN\nM-601 EQUIPMENT SCHEDULES\n"
                       "MH-501\nHYDRONIC PIPING RISER DIAGRAM\nE-201 ELECTRICAL LIGHTING PLAN"),
            PageResult(2, False, text="EQUIPMENT SCHEDULE\nSEE M-601",
                       title_block_lines=["M101"]),
            PageResult(3, False, text="EQUIPMENT DATA AND FAN CAPACITIES", page_label="M-601"),
            PageResult(4, False, text="HYDRONIC PIPING RISER DIAGRAM"),
            PageResult(5, False, text="E-201\nELECTRICAL LIGHTING PLAN\nSEE M-101"),
            PageResult(6, False, text="SECTION 23 09 93\nSEQUENCE OF OPERATIONS"),
            PageResult(7, False, text="FIELD CORRESPONDENCE\nREFER TO M-101 AND M-601"),
        ]

        classify_document(pages)

        self.assertEqual([page.categories for page in pages], [
            ["sheet_index"], ["floorplan"], ["schedule"], ["diagram"],
            ["unclassified"], ["sequence_of_ops"], ["unclassified"],
        ])
        self.assertEqual([page.sheet_numbers for page in pages], [
            [], ["M-101"], ["M-601"], ["MH-501"], ["E-201"], [], [],
        ])
        self.assertEqual(pages[1].inferred_title, "LEVEL 1 HVAC FLOOR PLAN")
        self.assertEqual(pages[1].index_page, 1)
        self.assertEqual(pages[1].classification_source, "sheet_index")

    def test_conflicting_index_titles_use_sheet_heading(self):
        pages = [
            PageResult(1, False, text="DRAWING INDEX\nM-201 FLOOR PLAN\nM-301 LEGENDS"),
            PageResult(2, False, text="SHEET LIST (CONTINUED)\nM201 EQUIPMENT SCHEDULE\nM-501 DETAILS"),
            PageResult(3, False, text="MECHANICAL ROOF PLAN", page_label="M-201"),
        ]

        classify_document(pages)

        self.assertEqual(pages[2].categories, ["floorplan"])
        self.assertEqual(pages[2].classification_source, "page_heading")
        self.assertIsNone(pages[2].index_page)

    def test_portrait_and_landscape_size_are_not_classification_evidence(self):
        pages = [
            PageResult(1, False, text="PROJECT COVER CORRESPONDENCE\nSee M-101 for floor plans"),
            PageResult(2, False, text="PART 1 - GENERAL\nReferenced work includes HVAC"),
            PageResult(3, False, text="SECTION 23 05 00\nCOMMON WORK RESULTS FOR HVAC"),
        ]

        classify_document(pages)

        self.assertEqual([p.categories for p in pages], [["unclassified"], ["unclassified"], ["spec"]])
