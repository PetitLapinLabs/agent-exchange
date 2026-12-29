import unittest
from main import run, read, Path


class Stream(unittest.TestCase):
    def setUp(self):
        root = Path(__file__).parent
        self.events = read(root / "events.json")
        self.task = read(root / "task.json")

    def result_of_stream(self):
        return run(self.events, self.task)

    def test_replay(self):
        result = self.result_of_stream()
        self.assertTrue(result["ok"])
        self.assertEqual(result["artifacts"], self.task["artifacts"])
        self.assertEqual(result["duplicates"], 1)
        self.assertEqual(result, self.result_of_stream())

    def test_replace(self):
        self.events = self.events[1:]
        self.events[0]["lastChunk"] = True
        self.events[1]["append"] = False
        self.task["artifacts"][0]["parts"].pop(0)
        self.assertTrue(self.result_of_stream()["ok"])

    def test_conflict(self):
        self.events[0]["lastChunk"] = True
        result = self.result_of_stream()
        self.assertIn("event_conflict", result["errors"])
        self.assertIn("unknown_base", result["errors"])
        self.assertEqual(result["artifacts"], [])

    def test_scope(self):
        event = self.events[-1]
        event.update(taskId="x", contextId="y")
        event["artifact"]["artifactId"] = "z"
        self.assertTrue({"task_mismatch","context_mismatch","artifact_mismatch",
                         "digest_mismatch","missing_last_chunk"} <= set(self.result_of_stream()["errors"]))

    def test_gap(self):
        self.events[-1]["sequence"] = 2
        self.assertIn("missing_or_unordered_chunk", self.result_of_stream()["errors"])

    def test_invalid(self):
        for key, value in (("append",1), ("sequence",False), ("artifact",{})):
            self.setUp()
            self.events[-1][key] = value
            with self.assertRaises(ValueError):
                self.result_of_stream()
        del self.events[-1]["append"]
        with self.assertRaises(ValueError):
            self.result_of_stream()
