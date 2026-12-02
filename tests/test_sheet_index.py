import unittest

from hvac_pdf_ocr import PageResult, classify_document, is_title_block_point, unrotate_point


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

    def test_labeled_title_block_wins_over_other_edge_numbers(self):
        index = PageResult(1, False, text="SHEET LIST\nM-101 HVAC FLOOR PLAN\nMH-2.01 RISER DIAGRAM")
        sheet = PageResult(2, False, title_block_lines=["M-101", "SHEET NO: MH – 2 . 01"])
        classify_document([index, sheet])
        self.assertEqual(sheet.sheet_numbers, ["MH-2.01"])
        self.assertEqual(sheet.categories, ["diagram"])

    def test_right_angle_coordinates_on_non_square_pages(self):
        expected = {0: (30, 70), 90: (70, 170), 180: (270, 130), 270: (230, 30)}
        for turn, point in expected.items():
            with self.subTest(turn=turn):
                self.assertEqual(unrotate_point(30, 70, 300, 200, turn), point)
        for x, y in [(6, 100), (295, 100), (130, 3), (130, 190)]:
            self.assertTrue(is_title_block_point(x, y, 300, 200))
        self.assertFalse(is_title_block_point(150, 100, 300, 200))

    def test_portrait_and_landscape_size_are_not_classification_evidence(self):
        pages = [
            PageResult(1, False, text="PROJECT COVER CORRESPONDENCE\nSee M-101 for floor plans"),
            PageResult(2, False, text="PART 1 - GENERAL\nReferenced work includes HVAC"),
            PageResult(3, False, text="SECTION 23 05 00\nCOMMON WORK RESULTS FOR HVAC"),
        ]

        classify_document(pages)

        self.assertEqual([p.categories for p in pages], [["unclassified"], ["unclassified"], ["spec"]])
