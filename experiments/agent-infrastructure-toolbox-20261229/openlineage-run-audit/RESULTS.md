# Local verification on Python 3.13.14

    python audit.py example.jsonl (exit 0)
    {"edges": [{"dataset": ["demo", "a"], "direction": "inputs", "job": ["demo", "load"], "run": "00000000-0000-4000-8000-000000000001"}, {"dataset": ["demo", "b"], "direction": "outputs", "job": ["demo", "load"], "run": "00000000-0000-4000-8000-000000000001"}], "status": "PASS", "terminal": {"00000000-0000-4000-8000-000000000001": "COMPLETE"}}

    python audit.py hold.jsonl (exit 1)
    {"status": "HOLD", "reason": "incomplete run"}

    python audit.py absent.json (exit 1)
    {"status": "HOLD", "reason": "invalid input"}

    python -m unittest -v (exit 0)
    test_dangling (test_audit.Checks.test_dangling) ... ok
    test_duplicate (test_audit.Checks.test_duplicate) ... ok
    test_duplicate_json (test_audit.Checks.test_duplicate_json) ... ok
    test_example (test_audit.Checks.test_example) ... ok
    test_failed (test_audit.Checks.test_failed) ... ok
    test_incomplete (test_audit.Checks.test_incomplete) ... ok
    test_job (test_audit.Checks.test_job) ... ok
    test_terminal (test_audit.Checks.test_terminal) ... ok
    test_time (test_audit.Checks.test_time) ... ok
    test_union (test_audit.Checks.test_union) ... ok
    
    ----------------------------------------------------------------------
    Ran 10 tests in 0.005s
    
    OK
