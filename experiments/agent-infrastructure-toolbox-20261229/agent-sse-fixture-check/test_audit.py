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

    def test_eof(self):
        x = self.x
        x["stream"]+="\n\n"
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_id(self):
        x = self.x
        x["events"][1]["id"]="x"
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_retry(self):
        x = self.x
        x["retry"]="９"
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_multiline(self):
        x = self.x
        x["events"][0]["data"]="hétwo"
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_bom(self):
        x = self.x
        x["stream"]="\ufeffdata: more\n"+x["stream"]
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_cr(self):
        x = self.x
        x.update(stream="event: ping\rdata:  x\r\r",events=[dict(event="ping",data=" x",id="")],retry=None)
        self.assertEqual(audit.check(x)["status"], "PASS")

    def test_drop(self):
        x = self.x
        x.update(stream="id: a\ndata: test\n",events=[],retry=None)
        self.assertEqual(audit.check(x)["status"], "PASS")
