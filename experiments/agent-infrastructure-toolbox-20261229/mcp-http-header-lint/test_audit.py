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

    def test_collision(self):
        x = self.x
        p=x["inputSchema"]["properties"]
        p["key"]["x-mcp-header"]="x-LIMIT"
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_control(self):
        x = self.x
        p=x["inputSchema"]["properties"]
        x["arguments"]["key"]="a\r\nb"
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_unicode(self):
        x = self.x
        p=x["inputSchema"]["properties"]
        p["key"]["x-mcp-header"]="É"
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_integer(self):
        x = self.x
        p=x["inputSchema"]["properties"]
        x["arguments"]["limit"]+=1
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_boolean(self):
        x = self.x
        p=x["inputSchema"]["properties"]
        x["arguments"]["limit"]=True
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_ref(self):
        x = self.x
        p=x["inputSchema"]["properties"]
        p["key"]["$ref"]="url"
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_composition(self):
        x = self.x
        p=x["inputSchema"]["properties"]
        p["key"]["oneOf"]=[]
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_number(self):
        x = self.x
        p=x["inputSchema"]["properties"]
        p["limit"]["type"]="number"
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_array(self):
        x = self.x
        p=x["inputSchema"]["properties"]
        p["limit"]["type"]="array"
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_object(self):
        x = self.x
        p=x["inputSchema"]["properties"]
        p["key"]["type"]="object"
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_warning(self):
        x = self.x
        self.assertEqual(len(audit.check(x)["warnings"]),1)
        self.assertEqual(audit.check(x)["status"], "PASS")
