# Local verification on Python 3.13.14

    python audit.py example.json (exit 0)
    {"chains": 1, "pages": 2, "status": "PASS"}

    python audit.py hold.json (exit 1)
    {"status": "HOLD", "reason": "cursor cycle"}

    python audit.py absent.json (exit 1)
    {"status": "HOLD", "reason": "invalid input"}

    python -m unittest -v (exit 0)
    test_after_end (test_audit.Checks.test_after_end) ... ok
    test_cycle (test_audit.Checks.test_cycle) ... ok
    test_duplicate_json (test_audit.Checks.test_duplicate_json) ... ok
    test_example (test_audit.Checks.test_example) ... ok
    test_incomplete (test_audit.Checks.test_incomplete) ... ok
    test_interleave (test_audit.Checks.test_interleave) ... ok
    test_method (test_audit.Checks.test_method) ... ok
    test_null (test_audit.Checks.test_null) ... ok
    test_opaque (test_audit.Checks.test_opaque) ... ok
    test_orphan (test_audit.Checks.test_orphan) ... ok
    
    ----------------------------------------------------------------------
    Ran 10 tests in 0.004s
    
    OK
