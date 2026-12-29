import unittest
from pathlib import Path
import audit


class Checks(unittest.TestCase):
    def setUp(self):
        self.x = audit.load(Path(__file__).with_name("example.jsonl"))

    def test_example(self):
        self.assertEqual(audit.check(self.x)["status"], "PASS")

    def test_duplicate_json(self):
        with self.assertRaises(ValueError):
            audit.parse('{"a":1,"a":2}')

    def test_dangling(self):
        x = self.x
        x.pop(0)
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_incomplete(self):
        x = self.x
        x.pop()
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_duplicate(self):
        x = self.x
        x.insert(1,x[0])
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_terminal(self):
        x = self.x
        x[1]["eventType"]="FAIL"
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_job(self):
        x = self.x
        x[1]["job"]["name"]="other"
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_time(self):
        x = self.x
        x[2]["eventTime"]=x[0]["eventTime"]
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_union(self):
        x = self.x
        x[2]["inputs"]=x[1]["inputs"]; self.assertEqual(len(audit.check(x)["edges"]),2)
        self.assertEqual(audit.check(x)["status"], "PASS")

    def test_failed(self):
        x = self.x
        x[2]["eventType"]="ABORT"; self.assertFalse(audit.check(x)["edges"])
        self.assertEqual(audit.check(x)["status"], "PASS")
