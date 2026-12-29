from hashlib import sha256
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


def artifact(value):
    obj(value, "artifactId parts")
    for part in rows(value["parts"]):
        check(type(obj(part, "text")["text"]) is str)
        part["text"].encode("utf-8")
    return string(value["artifactId"])


def digest(parts):
    encoded = json.dumps(parts, sort_keys=True, separators=(",", ":"))
    return sha256(encoded.encode()).hexdigest()


def run(events, task):
    obj(task, "id contextId artifacts")
    tid, context = string(task["id"]), string(task["contextId"])
    expected = {}
    for target in rows(task["artifacts"], False):
        key = artifact(target)
        check(key not in expected)
        expected[key] = target["parts"]

    errors = set()
    unique_events = {}
    conflicts = set()
    duplicates = 0
    for event in rows(events, False):
        obj(event, "eventId sequence taskId contextId artifact append lastChunk")
        eid = string(event["eventId"])
        number(event["sequence"])
        string(event["taskId"])
        string(event["contextId"])
        artifact(event["artifact"])
        check(type(event["append"]) is bool and type(event["lastChunk"]) is bool)
        if eid in unique_events:
            if unique_events[eid] == event:
                duplicates += 1
            else:
                conflicts.add(eid)
                errors.add("event_conflict")
        else:
            unique_events[eid] = event

    state, closed, next_seq = {}, {}, {}
    for eid, event in unique_events.items():
        if eid in conflicts:
            continue
        key = event["artifact"]["artifactId"]
        mismatch = False
        for ok, reason in ((event["taskId"] == tid, "task_mismatch"),
                           (event["contextId"] == context, "context_mismatch"),
                           (key in expected, "artifact_mismatch")):
            if not ok:
                mismatch = True
                errors.add(reason)
        if mismatch:
            continue
        seq = event["sequence"]
        if seq != next_seq.get(key, 0):
            errors.add("missing_or_unordered_chunk")
        next_seq[key] = seq + 1
        parts = event["artifact"]["parts"]
        if event["append"]:
            if key not in state:
                errors.add("unknown_base")
                continue
            if closed[key]:
                errors.add("append_after_last")
                continue
            state[key].extend(parts)
        else:
            if key in state and not closed[key]:
                errors.add("missing_last_chunk")
            state[key] = list(parts)
        closed[key] = event["lastChunk"]

    comparison = []
    for key in sorted(expected):
        actual = digest(state[key]) if key in state else None
        wanted = digest(expected[key])
        if key not in state:
            errors.add("missing_artifact")
        elif not closed[key]:
            errors.add("missing_last_chunk")
        if actual != wanted:
            errors.add("digest_mismatch")
        comparison.append(dict(artifactId=key, actual=actual, expected=wanted))
    return dict(ok=not errors, errors=sorted(errors), duplicates=duplicates,
                conflicts=len(conflicts), digests=comparison,
                artifacts=[] if errors else [dict(artifactId=k, parts=state[k])
                                              for k in sorted(state)])


if __name__ == "__main__":
    try:
        check(len(sys.argv) == 3)
        result = run(read(sys.argv[1]), read(sys.argv[2]))
        print(json.dumps(result, sort_keys=True, allow_nan=False))
    except (ValueError, OSError, RecursionError, OverflowError):
        sys.exit("Invalid input or arguments. See README.md.")
