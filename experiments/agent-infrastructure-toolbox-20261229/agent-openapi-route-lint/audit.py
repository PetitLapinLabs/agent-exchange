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


def words(x, fields):
    for k in fields.split():
        word(x[k])


def flag(x):
    need(type(x) is bool, "unknown applicability")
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


def params(rows):
    keys = set()
    for p in seq(rows, True):
        obj(p, "name in schema", "required")
        loc = p["in"]
        need(loc in ("path", "query", "header", "cookie"))
        key = loc, word(p["name"])
        need(key not in keys, "duplicate parameter")
        keys.add(key)
        required = flag(p.get("required", False))
        need(loc != "path" or required, "path parameter optional")
        need(obj(p["schema"], "type")["type"] in ("integer","string","number","boolean"))
    return {n for loc, n in keys if loc == "path"}


def check(x):
    obj(x, "openapi info paths")
    need(x["openapi"] == "3.1.2")
    words(obj(x["info"], "title version"), "title version")
    paths = x["paths"]
    need(type(paths) is dict and paths)
    shapes, ids = set(), set()
    for path, item in paths.items():
        need(re.fullmatch(r"/(?:[^{}?#\s]|\{[^{}?#/\s]+\})*", word(path)))
        pattern = r"\{([^{}]+)\}"
        shape = re.sub(pattern, "{}", path)
        need(shape not in shapes, "equivalent paths")
        shapes.add(shape)
        names = set(re.findall(pattern, path))
        obj(item, "", "parameters get put post delete options head patch trace")
        base = params(item.get("parameters", []))
        need(item.keys() - {"parameters"})
        for method, op in item.items():
            if method == "parameters":
                continue
            obj(op, "responses", "parameters operationId")
            need(base | params(op.get("parameters", [])) == names, "template mismatch")
            if "operationId" in op:
                ident = word(op["operationId"])
                need(ident not in ids, "duplicate operation")
                ids.add(ident)
            responses = op["responses"]
            need(type(responses) is dict and responses)
            for code, resp in responses.items():
                need(re.fullmatch("default|[1-5]([0-9]{2}|XX)", code))
                words(obj(resp, "description"), "description")
    return {"status": "PASS", "paths": len(paths), "named": len(ids)}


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
