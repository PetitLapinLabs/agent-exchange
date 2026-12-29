"""Offline fixture checker. No external dependencies."""
import json
import re
import sys
from pathlib import Path
from datetime import datetime
from decimal import Decimal


def need(ok, reason="schema"):
    if not ok:
        raise ValueError(reason)


def obj(x, fields, optional=""):
    need(type(x) is dict and set(fields.split()) <= x.keys() <= set((fields+" "+optional).split()))
    return x


def seq(x, allow_empty=False):
    need(type(x) is list and (allow_empty or x))
    return x


def word(x):
    need(type(x) is str and x.strip() == x and x and x.isprintable())
    return x


def instant(x):
    need(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", word(x)))
    return datetime.fromisoformat(x)


def pairs(items):
    need(len(dict(items)) == len(items), "duplicate key")
    return dict(items)


def invalid(_):
    raise ValueError("nonfinite")


def parse(s):
    return json.loads(s, object_pairs_hook=pairs, parse_constant=invalid, parse_float=Decimal)
from uuid import UUID


def identity(item):
    obj(item, "namespace name")
    return word(item["namespace"]), word(item["name"])


def check(x):
    runs = {}
    for r in seq(x):
        obj(r, "eventType eventTime run job", "inputs outputs")
        rid = word(obj(r["run"], "runId")["runId"])
        need(str(UUID(rid)) == rid)
        job = identity(r["job"])
        when = instant(r["eventTime"])
        event = r["eventType"]
        if rid not in runs:
            need(event == "START", "dangling event")
            runs[rid] = dict(job=job, last=when, end=None, inputs=set(), outputs=set())
        else:
            need(event in ("RUNNING","OTHER","COMPLETE","FAIL","ABORT"), "duplicate start or invalid event")
        state = runs[rid]
        need(state["job"] == job, "job changed")
        need(state["end"] is None, "event after terminal")
        need(when >= state["last"], "chronology")
        state["last"] = when
        for field in ("inputs","outputs"):
            state[field].update(identity(d) for d in seq(r.get(field, []), True))
        if event in ("COMPLETE","FAIL","ABORT"):
            state["end"] = event
    edges = []
    terminal = {}
    for rid, state in sorted(runs.items()):
        need(state["end"], "incomplete run")
        terminal[rid] = state["end"]
        if state["end"] == "COMPLETE":
            for field in ("inputs","outputs"):
                for dataset in sorted(state[field]):
                    edges.append(dict(run=rid, job=state["job"], direction=field, dataset=dataset))
    return {"status":"PASS","terminal":terminal,"edges":edges}


def load(path):
    with Path(path).open(encoding="utf8") as stream:
        return [parse(line) for line in stream]


def main():
    try:
        need(len(sys.argv) == 2, "expected one input")
        report = check(load(sys.argv[1]))
        print(json.dumps(report, sort_keys=True, allow_nan=False))
        return int(report["status"] != "PASS")
    except (ValueError, TypeError, KeyError, OSError, ArithmeticError, RecursionError, IndexError) as exc:
        reason = str(exc) if type(exc) is ValueError and re.fullmatch("[a-zA-Z -]{1,70}", str(exc)) else "invalid input"
        print(json.dumps({"status": "HOLD", "reason": reason}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
