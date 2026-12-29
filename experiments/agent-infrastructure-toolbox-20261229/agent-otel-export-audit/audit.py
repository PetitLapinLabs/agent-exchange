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


def flag(x):
    need(type(x) is bool, "unknown applicability")
    return x


def unique(xs):
    vals = [word(i) for i in seq(xs, True)]
    need(len(set(vals)) == len(vals), "duplicate")
    return set(vals)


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
    obj(x, "allow export")
    allowed = unique(x["allow"])
    issues = []

    def finding(path, category):
        issues.append(dict(path=path, category=category))

    def visit(record, path, children="", text=""):
        obj(record, "", "attributes "+children+" "+text)
        for field in text.split():
            if field in record:
                need(type(record[field]) is str)
                finding(path+"."+field, "free-text")
        seen = set()
        for i, a in enumerate(seq(record.get("attributes", []), True)):
            obj(a, "key value")
            key = word(a["key"])
            need(key not in seen, "duplicate attribute")
            seen.add(key)
            location = f"{path}.attributes[{i}]"
            v = obj(a["value"], "", "stringValue boolValue intValue")
            need(len(v) == 1)
            kind, value = next(iter(v.items()))
            if kind == "boolValue":
                flag(value)
            elif kind == "intValue":
                need(re.fullmatch("-?[0-9]+", word(value)) and -(2**63) <= int(value) < 2**63)
            else:
                need(type(value) is str)
            if re.search("content|prompt|message|completion|input|output|argument|instruction|body|query|secret|password|authorization|cookie|stacktrace", key, re.I):
                finding(location, "content")
            elif key not in allowed:
                finding(location, "unreviewed")

    root = obj(x["export"], "resourceSpans")
    for i, rs in enumerate(seq(root["resourceSpans"])):
        obj(rs, "resource scopeSpans")
        p = f"resourceSpans[{i}]"
        visit(rs["resource"], p+".resource")
        for j, ss in enumerate(seq(rs["scopeSpans"])):
            obj(ss, "scope spans")
            q = f"{p}.scopeSpans[{j}]"
            visit(ss["scope"], q+".scope", text="name version")
            for n, span in enumerate(seq(ss["spans"])):
                s = f"{q}.spans[{n}]"
                visit(span, s, "events links status", "name traceState")
                if "status" in span:
                    obj(span["status"], "", "message")
                    visit(span["status"], s+".status", text="message")
                for child in ("events","links"):
                    for m, item in enumerate(seq(span.get(child, []), True)):
                        visit(item, f"{s}.{child}[{m}]", text="name" if child == "events" else "traceState")
    return {"status":"HOLD" if issues else "PASS","issues":issues}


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
