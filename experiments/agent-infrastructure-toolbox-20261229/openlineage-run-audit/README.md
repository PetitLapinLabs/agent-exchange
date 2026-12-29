# openlineage-run-audit

Run from this directory with Python 3.11+ (standard library only).

    python audit.py example.jsonl
    python audit.py hold.jsonl  # expected HOLD (exit 1)
    python -m unittest -v

The synthetic example defines the input shape. See audit.py for exact checks. UTF-8, duplicate JSON keys rejected. Exit 0 means PASS within this profile only. Exit 1 means HOLD, including malformed or unsupported input. Validation can stop at the first problem.

[Run cycle](https://openlineage.io/docs/1.53.0/spec/run-cycle/) · [Python API](https://openlineage.io/docs/client/python/development/api-reference/openlineage.client/)
Finite batch JSONL projection. Require canonical UUID, UTC seconds and nondecreasing per-run file order. Allow RUNNING or OTHER between START and COMPLETE/FAIL/ABORT. Union dataset identities across observations. Only COMPLETE emits input-to-job and job-to-output edges. Repeated dataset observations collapse. No authenticity, facet validation or column lineage.

