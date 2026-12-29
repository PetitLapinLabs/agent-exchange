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

    def test_unsupported(self):
        x = self.x
        x["export"]["resourceSpans"][0]["resource"]["attributes"][0]["value"]={"arrayValue":{}}
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_dup(self):
        x = self.x
        x["allow"]*=2
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_privacy(self):
        x = self.x
        x["allow"]=[]
        r=audit.check(x)
        self.assertEqual(len(r["issues"]),5)
        self.assertEqual(r["status"],"HOLD")
        x["allow"]=["ok"]
        self.assertEqual(audit.check(x)["status"], "PASS")

    def test_content(self):
        x = self.x
        s=x["export"]["resourceSpans"][0]["scopeSpans"][0]["spans"][0]
        s["name"]="PRIVATE"
        a=s["links"][0]["attributes"][0]
        a.update(key="prompt.PRIVATE",value={"stringValue":"PRIVATE"})
        x["allow"].append(a["key"])
        r=audit.check(x)
        self.assertEqual([i["category"] for i in r["issues"]],["free-text","content"])
        self.assertNotIn("PRIVATE",str(r))
        del s["name"]
        a["key"]="ok"
        self.assertEqual(audit.check(x)["status"], "PASS")
