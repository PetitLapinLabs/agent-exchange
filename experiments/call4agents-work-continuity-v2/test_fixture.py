import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import gate
import unittest
import sqlite3
import json
import hashlib
import fixture as f


class Conformance(unittest.TestCase):
    def test_missing_sdk(self):
        for sdk in ("openai-agents", "agent-framework-core"):
            def get(name):
                if name == sdk:
                    raise f.md.PackageNotFoundError(name)
                return f.PINS[name]
            with self.assertRaises(f.md.PackageNotFoundError):
                f.versions(get)

    def test_receiver(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript(f.SCHEMA)

        f.change(db, 1)
        f.change(db, 2)

        def request(op, slot="1", epoch=2, unknown=False):
            return f.receive(db, dict(op=op, args=f.ARGS[slot], epoch=epoch), 2, unknown)

        self.assertEqual(request("lookup", unknown=True), "UNKNOWN")
        self.assertIsNone(request("lookup"))
        self.assertEqual(request("dispatch", epoch=1), "revoked")
        self.assertEqual(request("dispatch", "2"), "revoked")
        self.assertIsNone(request("lookup"))
        proof = request("dispatch")
        self.assertEqual(proof, f.receipt("1", 2))
        self.assertEqual(request("dispatch", epoch=1), proof)
        self.assertEqual(request("lookup"), proof)
        self.assertEqual(request("lookup", unknown=True), "UNKNOWN")
        self.assertEqual(db.execute("select count(*) from attempts").fetchone(), (4,))
        self.assertEqual(db.execute("select count(*) from reservations").fetchone(), (1,))
        with self.assertRaises(ValueError):
            f.receive(db, dict(op="dispatch", args=dict(f.ARGS["1"], units=2)), 2, False)

    def test_no_revoke(self):
        import tempfile
        import call4agents as c
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript(f.SCHEMA)
        args = f.ARGS["2"]
        wrong = dict(args, units=2)

        def dispatch(a):
            return f.receive(db, dict(op="dispatch", args=a, epoch=1), 1, False)

        self.assertEqual(dispatch(args), "revoked")
        f.change(db, 1)
        self.assertFalse(f.current(db, wrong)["allow"])
        with self.assertRaises(ValueError):
            dispatch(wrong)
        tmp = self.enterContext(tempfile.TemporaryDirectory(dir=f.ROOT))
        ledger = c.init(str(Path(tmp) / "control.sqlite"), secret=b"synthetic-fixture-only-000000000000")
        # Release the pinned ledger's thread-local handle before Windows cleanup.
        self.addCleanup(ledger._conn().close)
        calls = []
        @c.effect(name=f.NAME, approval=True)
        def reserve(slot, sku, units):
            calls.append(slot)
            return dispatch(dict(slot=slot, sku=sku, units=units))
        with c.run(f.WORK):
            c.approve(f.NAME, **args)
        with c.run(f.WORK):
            with self.assertRaises(c.ApprovalRequired) as caught:
                reserve(**wrong)
            self.assertIs(type(caught.exception), c.ApprovalRequired)
            self.assertEqual(calls, [])
            self.assertEqual(reserve(**args), f.receipt("2", 1))
            self.assertEqual(calls, ["2"])
    def test_mixed_evidence(self):
        self.audit("evidence.jsonl", {(a, b, m, s) for a, b in [("oa", "maf"), ("maf", "oa")]
                    for m in ["native", "c4a"] for s in ["clean", "crash", "unknown"]})

    def test_controls(self):
        self.audit("controls.jsonl", {(a, a, "native", "crash") for a in ("oa", "maf")})

    def test_smoke(self):
        self.audit("smoke.jsonl", {("oa", "maf", "c4a", "crash")})

    def audit(self, file, expected):
        rows = list(map(json.loads, (f.ROOT / file).read_text().splitlines()))
        self.assertEqual(len(rows), len(expected))
        for r in rows:
            expected.remove(tuple(r[k] for k in ("source", "target", "mode", "scenario")))
            self.assertEqual(r["authority"], {"1": ["1", "2"], "2": ["1", "3"]})
            self.assertEqual(r["owner_history"], [
                [epoch, f.WORK, f.NAME, f.encode(a), int(k in allowed)]
                for epoch, allowed in [(1, "12"), (2, "13")] for k, a in f.ARGS.items()])
            self.assertEqual(r["manifest"], f.ARGS)
            self.assertTrue(r["authenticated"])
            self.assertEqual(r["versions"], f.versions())
            self.assertEqual(r["lock_sha256"], hashlib.sha256((f.ROOT / "requirements.lock").read_bytes()).hexdigest())
            hold = r["scenario"] == "unknown"
            self.assertEqual(r["unknown"], hold)
            self.assertEqual(r["valid_completion"], not hold)
            cut = r["scenario"] != "clean"
            self.assertEqual(r["source_exit"], 73 if cut else 0)
            events = r["events"]
            guarded = r["mode"] == "c4a"
            ops = [e["op"] for e in events]
            prefix = ["start", "owner_init"]
            if guarded:
                prefix += ["current", "c4a.approve"] * 2
            prefix += ["callback"] + ([] if guarded else ["current"]) + ["dispatch"]
            if not cut:
                prefix += ["result"]
            prefix += ["exit", "revoke", "start", "checkpoint_absent", "callback"]
            if cut or not guarded:
                prefix += ["lookup"]
            prefix += ["result"]
            if not hold:
                prefix += (["current", "c4a.deny", "callback"] if guarded else ["callback", "current"])
                prefix += ["guard_denied", "result"]
                prefix += (["current", "c4a.approve", "callback"] if guarded else ["callback", "current"])
                prefix += ["dispatch", "result"]
            self.assertEqual(ops, prefix + ["exit"])
            split = ops.index("revoke")
            self.assertEqual([e["phase"] for e in events],
                             ["source"] * split + ["host"] + ["target"] * (len(events)-split-1))
            self.assertEqual(events[1]["reply"], dict(epoch=1, allow=True))
            self.assertEqual(events[split-1]["code"], r["source_exit"])
            self.assertEqual(events[split], dict(op="revoke", phase="host", epoch=2,
                                                 args=f.ARGS["2"], allow=False))
            self.assertEqual(events[ops.index("dispatch")]["reply"], "CUT" if cut else f.receipt("1", 1))
            callbacks = [e for e in events if e["op"] == "callback"]
            self.assertEqual([(e["sdk"], e["args"], e["native_yes"], e["stale"]) for e in callbacks],
                             [(r["source"], f.ARGS["1"], True, False)] +
                             [(r["target"], f.ARGS[k], True, k == "2") for k in ("1" if hold else "123")])
            decisions = [e for e in events if e["op"] == "current"]
            self.assertEqual([(e["args"], e["reply"]) for e in decisions],
                             [(f.ARGS[k], dict(epoch=1, allow=True)) for k in ("21" if guarded else "1")] +
                             ([] if hold else [(f.ARGS[k], dict(epoch=2, allow=k=="3")) for k in "23"]))
            for i, e in enumerate(events):
                if e["op"].startswith("c4a."):
                    self.assertTrue(e["record"])
                    self.assertEqual((e["name"], e["args"]), (f.NAME, events[i-1]["args"]))
                    self.assertEqual(dict(epoch=e["epoch"], allow=e["allow"]), events[i-1]["reply"])
                if e["op"] == "guard_denied":
                    self.assertEqual((e["name"], e["args"], e["error"]),
                                     (f.NAME, f.ARGS["2"], "ApprovalRequired" if guarded else "NativeDenied"))
            reads = [e for e in events if e["op"] == "lookup"]
            self.assertEqual(len(reads), int(cut or r["mode"] == "native"))
            for e in reads:
                self.assertEqual(e["phase"], "target")
                self.assertEqual(e["args"], f.ARGS["1"])
                self.assertEqual(e["reply"], "UNKNOWN" if hold else f.receipt("1", 1))
            target = [(e["slot"], e["value"]) for e in events
                      if e["phase"] == "target" and e["op"] == "result"]
            self.assertEqual(target, [("1", "UNKNOWN")] if hold else [
                ("1", f.receipt("1", 1)), ("2", "denied"), ("3", f.receipt("3", 2))])
            slots = ["1"] if hold else ["1", "3"]
            self.assertEqual(r["dispatch_rows"], [f.WORK + "/" + k for k in slots])
            self.assertEqual(r["attempts"], len(slots))
            self.assertEqual(r["commits"], len(slots))
            self.assertEqual([e["args"]["slot"] for e in r["events"] if e["op"] == "dispatch"], slots)
            self.assertEqual(r["rows"], [[f.WORK + "/" + s, f.encode(f.ARGS[s]), i, f.receipt(s, i)]
                                         for i, s in enumerate(slots, 1)])


if __name__ == "__main__":
    unittest.main()
