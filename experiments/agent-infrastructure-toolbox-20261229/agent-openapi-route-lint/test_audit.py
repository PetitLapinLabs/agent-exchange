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

    def test_equivalent(self):
        x = self.x
        p=x["paths"]["/a/{id}"]; a=p["parameters"][0]
        x["paths"]["/a/{other}"]=p
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_duplicate(self):
        x = self.x
        p=x["paths"]["/a/{id}"]; a=p["parameters"][0]
        p["post"]=p["get"]
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_optional(self):
        x = self.x
        p=x["paths"]["/a/{id}"]; a=p["parameters"][0]
        a["required"]=False
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_missing(self):
        x = self.x
        p=x["paths"]["/a/{id}"]; a=p["parameters"][0]
        a["name"]="other"
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_ref(self):
        x = self.x
        p=x["paths"]["/a/{id}"]; a=p["parameters"][0]
        p["parameters"]=[{"$ref":"external"}]
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_twice(self):
        x = self.x
        p=x["paths"]["/a/{id}"]; a=p["parameters"][0]
        p["parameters"].append(a)
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_override(self):
        x = self.x
        p=x["paths"]["/a/{id}"]; p["get"]["parameters"]=p["parameters"]
        self.assertEqual(audit.check(x)["status"], "PASS")
