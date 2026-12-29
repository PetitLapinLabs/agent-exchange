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

    def test_cycle(self):
        x = self.x
        x[1]["nextCursor"]=""
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_orphan(self):
        x = self.x
        x[1]["chain"]="B"
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_method(self):
        x = self.x
        x[1]["method"]="resources/list"
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_null(self):
        x = self.x
        x[1]["cursor"]=None
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_incomplete(self):
        x = self.x
        x.pop()
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_after_end(self):
        x = self.x
        x.append(dict(x[1]))
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_interleave(self):
        x = self.x
        x.insert(1,dict(chain="B",method="tools/list"))
        self.assertEqual(audit.check(x)["status"], "PASS")

    def test_opaque(self):
        x = self.x
        x[0]["nextCursor"]=x[1]["cursor"]="  "
        self.assertEqual(audit.check(x)["status"], "PASS")
