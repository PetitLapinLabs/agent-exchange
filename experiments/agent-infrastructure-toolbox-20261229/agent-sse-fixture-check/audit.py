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


def pairs(items):
    need(len(dict(items)) == len(items), "duplicate key")
    return dict(items)


def invalid(_):
    raise ValueError("nonfinite")


def parse(s):
    return json.loads(s, object_pairs_hook=pairs, parse_constant=invalid, parse_float=Decimal)


def read(path):
    return parse(Path(path).read_text(encoding="utf8"))
import codecs


def lines(chunks):
    decoder = codecs.getincrementaldecoder("utf-8-sig")()
    buf = []
    cr = False
    for chunk in chunks:
        for c in decoder.decode(chunk):
            if c == "\n" and cr:
                cr = False
                continue
            cr = c == "\r"
            if c in "\r\n":
                yield "".join(buf)
                buf.clear()
            else:
                buf.append(c)
    decoder.decode(b"", final=True)


def replay(chunks):
    events, data = [], []
    ident = committed = event = ""
    retry = None
    for line in lines(chunks):
        if not line:
            committed = ident
            if data:
                events.append(dict(event=event or "message", data="\n".join(data), id=ident))
            data.clear()
            event = ""
            continue
        key, _, value = line.partition(":")
        value = value.removeprefix(" ")
        if key == "data":
            data.append(value)
        elif key == "event":
            event = value
        elif key == "id" and "\0" not in value:
            ident = value
        elif key == "retry" and re.fullmatch("[0-9]+", value):
            retry = value
    return events, committed, retry


def check(x):
    obj(x, "stream events lastEventId retry")
    need(type(x["stream"]) is str)
    raw = x["stream"].encode()
    need(len(raw) <= 8192, "fixture too large")
    for e in seq(x["events"], True):
        obj(e, "event data id")
        need(all(type(v) is str for v in e.values()))
    expected = x["events"], x["lastEventId"], x["retry"]
    for i in range(len(raw)+1):
        need(replay((raw[:i], raw[i:])) == expected, "split mismatch")
    need(replay(bytes([b]) for b in raw) == expected, "byte mismatch")
    return {"status":"PASS","splits":len(raw)+1,"events":len(x["events"])}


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
