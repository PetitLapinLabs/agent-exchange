"""Offline fixture checker. No external dependencies."""
import json
import re
import sys
from pathlib import Path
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


def pairs(items):
    need(len(dict(items)) == len(items), "duplicate key")
    return dict(items)


def invalid(_):
    raise ValueError("nonfinite")


def parse(s):
    return json.loads(s, object_pairs_hook=pairs, parse_constant=invalid, parse_float=Decimal)


def read(path):
    return parse(Path(path).read_text(encoding="utf8"))


def check(x):
    chains = {}
    for p in seq(x):
        obj(p, "chain method", "cursor nextCursor")
        key, method = word(p["chain"]), word(p["method"])
        for k in ("cursor", "nextCursor"):
            if k in p:
                need(type(p[k]) is str, "cursor type")
        if key in chains:
            original, expected, seen = chains[key]
            need(method == original, "method changed")
            need(expected is not None and p.get("cursor") == expected, "broken chain")
        else:
            need("cursor" not in p, "orphan request")
            seen = set()
        nxt = p.get("nextCursor")
        if nxt is not None:
            need(nxt not in seen, "cursor cycle")
            seen.add(nxt)
        chains[key] = (method, nxt, seen)
    need(all(n is None for _, n, _ in chains.values()), "incomplete chain")
    return {"status": "PASS", "chains": len(chains), "pages": len(x)}


def load(path):
    return read(path)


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
