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


def integer(x, minimum=1):
    need(type(x) is int and x >= minimum)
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
import csv
import math
import random
from statistics import fmean


def index(rows):
    out, duplicates = {}, set()
    for row in seq(rows, True):
        obj(row, "key epoch score")
        pair = word(row["key"]), integer(row["epoch"])
        score = row["score"]
        need(type(score) in (int, Decimal, float) and abs(score) <= 10**100 and math.isfinite(score), "score")
        if pair in out:
            duplicates.add(pair)
        out[pair] = float(score)
    return out, sorted(duplicates)


def check(x):
    obj(x, "baseline candidate", "bootstrap")
    n = integer(x.get("bootstrap", 0), 0)
    need(n == 0 or 100 <= n <= 10000)
    a, da = index(x["baseline"])
    b, db = index(x["candidate"])
    common = sorted(a.keys() & b.keys())
    out = dict(status="HOLD", baselineUnique=len(a), candidateUnique=len(b),
               shared=len(common), duplicateBaseline=da, duplicateCandidate=db,
               missingBaseline=sorted(b.keys()-a.keys()), missingCandidate=sorted(a.keys()-b.keys()))
    if da or db or not common or a.keys() != b.keys():
        return out
    clusters = {}
    deltas = []
    for pair in common:
        d = b[pair]-a[pair]
        clusters.setdefault(pair[0], []).append(d)
        deltas.append(dict(key=pair[0], epoch=pair[1], delta=d))
    out.update(status="PASS", deltas=deltas, mean=fmean(r["delta"] for r in deltas))
    if n:
        rng = random.Random(0)
        groups = list(clusters.values())
        values = sorted(fmean(v for _ in groups for v in rng.choice(groups)) for _ in range(n))
        out["interval"] = [values[int((n-1)*p)] for p in (.025,.975)]
    return out


def load(path):
    if Path(path).suffix != ".csv":
        return read(path)
    out = {"baseline":[], "candidate":[]}
    try:
        with Path(path).open(encoding="utf8", newline="") as f:
            rows = csv.reader(f, strict=True)
            need(next(rows, None) == ["side","key","epoch","score"])
            for side, key, epoch, score in rows:
                need(side in out)
                out[side].append(dict(key=key,epoch=parse(epoch),score=parse(score)))
    except csv.Error:
        raise ValueError("csv")
    return out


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
