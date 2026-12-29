import unittest
from pathlib import Path
import audit


class Checks(unittest.TestCase):
    def setUp(self):
        self.x = audit.load(Path(__file__).with_name("example.json"))

    def test_example(self):
        self.assertEqual(audit.check(self.x)["status"], "PASS")

    def test_duplicate_json(self):
        with self.assertRaises(ValueError):
            audit.parse('{"a":1,"a":2}')

    def test_positional(self):
        x = self.x
        x["baseline"][0]["key"]=1
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_epoch(self):
        x = self.x
        x["baseline"][0]["epoch"]=True
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_nan(self):
        x = self.x
        x["baseline"][0]["score"]=float("nan")
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_boolean(self):
        x = self.x
        x["candidate"][0]["score"]=False
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_duplicate(self):
        x = self.x
        x["baseline"].append(x["baseline"][0]); self.assertTrue(audit.check(x)["duplicateBaseline"]); x["baseline"].pop()
        self.assertEqual(audit.check(x)["status"], "PASS")

    def test_missing(self):
        x = self.x
        r=x["candidate"].pop(); self.assertEqual(audit.check(x)["missingCandidate"],[("a",2)]); x["candidate"].append(r)
        self.assertEqual(audit.check(x)["status"], "PASS")

    def test_csv(self):
        x = self.x
        self.assertEqual(audit.check(x),audit.check(audit.load(Path(__file__).with_name("example.csv"))))
        self.assertEqual(audit.check(x)["status"], "PASS")

    def test_bootstrap(self):
        x = self.x
        x["bootstrap"]=200; self.assertEqual(audit.check(x),audit.check(x)); self.assertAlmostEqual(audit.check(x)["mean"],2/3)
        self.assertEqual(audit.check(x)["status"], "PASS")
