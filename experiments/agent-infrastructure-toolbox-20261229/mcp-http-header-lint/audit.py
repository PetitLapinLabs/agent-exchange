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
    obj(x, "inputSchema arguments")
    schema = obj(x["inputSchema"], "type properties", "required")
    props = schema["properties"]
    args = x["arguments"]
    need(schema["type"] == "object" and type(props) is dict and props)
    need(type(args) is dict and args.keys() == props.keys() and unique(schema.get("required", [])) <= props.keys())
    seen, warnings = set(), []
    for i, (key, spec) in enumerate(props.items()):
        word(key)
        obj(spec, "type x-mcp-header")
        name = word(spec["x-mcp-header"])
        need(re.fullmatch("[a-zA-Z0-9!#$%&'*+.^_`|~-]+", name), "header token")
        name = name.lower()
        need(name not in seen, "duplicate header")
        seen.add(name)
        if re.search("authorization|cookie|token|key|secret|password|credential", name):
            warnings.append({"index":i,"category":"sensitive header"})
        v = args[key]
        kind = spec["type"]
        if kind == "integer":
            need(type(v) is int and abs(v) <= 2**53-1, "unsafe integer")
        elif kind == "boolean":
            flag(v)
        else:
            need(kind == "string" and type(v) is str and re.fullmatch("[ -~]*", v), "unsupported type or value")
    return {"status":"PASS","warnings":warnings}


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
