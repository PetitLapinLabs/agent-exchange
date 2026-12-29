import unittest
from main import read, run, Path


class Audit(unittest.TestCase):
    def setUp(self):
        self.data = read(Path(__file__).with_name("sample.json"))
        self.spans = self.data["resourceSpans"][0]["scopeSpans"][0]["spans"]

    def test_totals(self):
        self.assertEqual(run(self.data, "demo"), dict(duplicates=1, conflicting_ids=1,
            counted=2, excluded=1, other_service=1, input_tokens=19, output_tokens=5,
            known_tokens=24, unknown_input=0, unknown_output=1))

    def test_private(self):
        self.spans[0]["name"] = "SECRET"
        self.spans[3]["attributes"].append(dict(key="prompt", value=dict(stringValue="SECRET")))
        report = run(self.data, "demo")
        self.assertNotIn("SECRET", str(report))
        self.assertEqual(report["conflicting_ids"], 2)

    def test_invalid(self):
        for value in (-1, True, 1.5, "01", "1.0", None, 2**63):
            self.spans[0]["attributes"][1]["value"]["intValue"] = value
            with self.assertRaises(ValueError):
                run(self.data, "demo")

    def test_structure(self):
        for value in ({}, [], {"resourceSpans":[None]}):
            with self.assertRaises(ValueError):
                run(value, "demo")
        self.spans[0]["traceId"] = "0"*32
        with self.assertRaises(ValueError):
            run(self.data, "demo")
