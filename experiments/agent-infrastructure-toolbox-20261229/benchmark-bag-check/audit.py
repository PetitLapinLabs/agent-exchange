"""Offline fixture checker. No external dependencies."""
import json
import re
import sys
from pathlib import Path


def need(ok, reason="schema"):
    if not ok:
        raise ValueError(reason)
import hashlib
import stat


def kind(path):
    s = path.lstat()
    need(not getattr(s, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT, "reparse point")
    if stat.S_ISDIR(s.st_mode):
        return "dir"
    need(stat.S_ISREG(s.st_mode) and s.st_nlink == 1, "linked or special file")
    return "file"


def canonical(name):
    parts = name.split("/")
    need(len(parts) > 1 and parts[0] == "data", "payload path")
    for part in parts[1:]:
        need(re.fullmatch("[a-zA-Z0-9_-][a-zA-Z0-9_.-]*", part) and not part.endswith("."), "unsafe component")
        need(not re.fullmatch("CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9]", part.split(".")[0], re.I))
    return name


def walk(folder):
    for p in folder.iterdir():
        if kind(p) == "dir":
            yield from walk(p)
        else:
            yield p


def check(root):
    need(kind(root) == "dir")
    entries = {p.name:kind(p) for p in root.iterdir()}
    need(entries.pop("data", None) == "dir" and entries.pop("bagit.txt", None) == "file", "bag layout")
    need(entries and entries.keys() <= {"manifest-sha256.txt","manifest-sha512.txt"}
         and set(entries.values()) == {"file"}, "unsupported tag")
    header = (root/"bagit.txt").read_text(encoding="utf8")
    need(header == "BagIt-Version: 1.0\nTag-File-Character-Encoding: UTF-8\n", "declaration")
    files = {canonical(p.relative_to(root).as_posix()):p for p in walk(root/"data")}
    need(files and len({n.lower() for n in files}) == len(files), "empty or ambiguous payload")
    for name in sorted(entries):
        algo = name[9:-4]
        width = hashlib.new(algo).digest_size * 2
        seen = set()
        with (root/name).open(encoding="utf8") as manifest:
            for line in manifest:
                digest, sep, rel = line.removesuffix("\n").partition("  ")
                need(sep and len(digest) == width and re.fullmatch("[0-9a-f]+", digest), "digest format")
                need(canonical(rel) in files and rel not in seen, "missing or duplicate payload")
                seen.add(rel)
                with files[rel].open("rb") as stream:
                    need(hashlib.file_digest(stream, algo).hexdigest() == digest, "digest mismatch")
        need(seen == files.keys(), "extra payload")
    return {"status":"PASS","files":len(files),"manifests":sorted(entries)}


def load(path):
    return Path(path)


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
