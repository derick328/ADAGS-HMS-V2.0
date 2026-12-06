import runpy
import unittest
from pathlib import Path


MODULE = runpy.run_path(str(Path(__file__).resolve().parents[1] / "build-legacy-clinical-import.py"))


class LegacyClinicalImportConversionTest(unittest.TestCase):
    def test_copy_text_restores_escaped_clinical_content(self):
        decode = MODULE["decode_copy"]
        self.assertIsNone(decode(r"\N"))
        self.assertEqual(decode(r"First line\nSecond\tvalue\\path"),
                         "First line\nSecond\tvalue\\path")

    def test_sql_quoting_preserves_apostrophes_and_json_backslashes(self):
        quote = MODULE["sql"]
        self.assertEqual(quote("O'Connor"), "'O''Connor'")
        self.assertEqual(quote(r"\n"), "'\\n'")

    def test_source_wall_clock_is_interpreted_in_tanzania(self):
        local, instant = MODULE["event_time"](
            {"visit_date": "2026-07-04 09:15:00"}, "medical_records")
        self.assertEqual(local, "2026-07-04 09:15:00")
        self.assertEqual(instant, "2026-07-04T06:15:00+00:00")

    def test_reviewed_pair_uses_full_middle_name_as_target(self):
        short = {"id": "source-short", "first_name": "Test", "middle_name": "J",
                 "last_name": "Person", "date_of_birth": "1990-01-01",
                 "phone": "000", "next_of_kin_id": "kin-short"}
        full = {**short, "id": "source-full", "middle_name": "Jacob",
                "next_of_kin_id": "kin-full"}
        kin = [{"id": "kin-short", "full_name": "Synthetic Kin", "phone": "000"},
               {"id": "kin-full", "full_name": "Synthetic Kin", "phone": "000"}]
        identity_map = MODULE["reviewed_identity_map"](
            {"patients": [short, full], "next_of_kin": kin},
            MODULE["REVIEWED_ARCHIVE_SHA256"])
        self.assertEqual(identity_map, {"source-short": "source-full"})

    def test_reviewed_pair_rejects_different_archive(self):
        with self.assertRaisesRegex(ValueError, "archive changed"):
            MODULE["reviewed_identity_map"]({"patients": [], "next_of_kin": []}, "changed")


if __name__ == "__main__":
    unittest.main()
