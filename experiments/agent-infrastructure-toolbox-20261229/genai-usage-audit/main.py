import re
import json
import sys
from pathlib import Path


def check(condition):
    if not condition:
        raise ValueError("invalid input")


def obj(value, fields=None):
    check(type(value) is dict)
    if fields is not None:
        check(set(value) == set(fields.split()))
    return value


def rows(value, required=True):
    check(type(value) is list and (value or not required))
    return value


def string(value):
    check(type(value) is str and value and value == value.strip()
          and value.isprintable())
    return value


def number(value, minimum=0):
    check(type(value) is int and minimum <= value < 2**63)
    return value


def unique(pairs):
    result = dict(pairs)
    check(len(result) == len(pairs))
    return result


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"),
                      object_pairs_hook=unique, parse_constant=lambda _: check(False))


OPS = {"chat", "text_completion", "generate_content", "embeddings"}


def attributes(parent):
    result = {}
    for item in rows(obj(parent).get("attributes", []), False):
        obj(item, "key value")
        key = string(item["key"])
        check(key not in result)
        result[key] = obj(item["value"])
    return result


def label(attrs, key):
    if key in attrs:
        return string(obj(attrs[key], "stringValue")["stringValue"])


def identifier(value, size):
    check(re.fullmatch("[0-9a-fA-F]+", string(value)) and
          len(value) == size and int(value, 16))
    return value.lower()


def count(value):
    raw = obj(value, "intValue")["intValue"]
    if type(raw) is str:
        check(re.fullmatch("0|[1-9][0-9]*", raw))
        raw = int(raw)
    return number(raw)


def run(data, service):
    string(service)
    seen = {}
    conflicts = set()
    report = dict(duplicates=0, excluded=0, other_service=0, counted=0,
                  input_tokens=0, output_tokens=0, unknown_input=0, unknown_output=0)
    for group in rows(obj(data).get("resourceSpans"), False):
        selected = label(attributes(obj(group).get("resource")), "service.name") == service
        for scope in rows(group.get("scopeSpans"), False):
            for span in rows(obj(scope).get("spans"), False):
                if not selected:
                    report["other_service"] += 1
                    continue
                identity = (identifier(obj(span).get("traceId"), 32),
                            identifier(span.get("spanId"), 16))
                attrs = attributes(span)
                op = label(attrs, "gen_ai.operation.name")
                usage = {k: count(v) for k, v in attrs.items()
                         if k.startswith("gen_ai.usage.") and k.endswith("_tokens")}
                canonical = json.dumps({**span, "attributes": attrs}, sort_keys=True,
                                       allow_nan=False)
                versions = seen.setdefault(identity, {})
                if canonical in versions:
                    report["duplicates"] += 1
                versions[canonical] = (op, usage)
                if len(versions) > 1:
                    conflicts.add(identity)
    report["conflicting_ids"] = len(conflicts)
    for identity, versions in seen.items():
        if identity in conflicts:
            continue
        op, usage = next(iter(versions.values()))
        if op not in OPS:
            report["excluded"] += 1
            continue
        report["counted"] += 1
        for side in ("input", "output"):
            key = side + "_tokens"
            if "gen_ai.usage." + key in usage:
                report[key] += usage["gen_ai.usage." + key]
            else:
                report["unknown_" + side] += 1
    report["known_tokens"] = report["input_tokens"] + report["output_tokens"]
    return report


if __name__ == "__main__":
    try:
        check(len(sys.argv) == 3)
        result = run(read(sys.argv[1]), sys.argv[2])
        print(json.dumps(result, sort_keys=True, allow_nan=False))
    except (ValueError, OSError, RecursionError, OverflowError):
        sys.exit("Invalid input or arguments. See README.md.")
