# Local verification on Python 3.13.14

    python audit.py example.json (exit 0)
    {"events": 3, "splits": 104, "status": "PASS"}

    python audit.py hold.json (exit 1)
    {"status": "HOLD", "reason": "split mismatch"}

    python audit.py absent.json (exit 1)
    {"status": "HOLD", "reason": "invalid input"}

    python -m unittest -v (exit 0)
    test_bom (test_audit.Checks.test_bom) ... ok
    test_cr (test_audit.Checks.test_cr) ... ok
    test_drop (test_audit.Checks.test_drop) ... ok
    test_duplicate_json (test_audit.Checks.test_duplicate_json) ... ok
    test_eof (test_audit.Checks.test_eof) ... ok
    test_example (test_audit.Checks.test_example) ... ok
    test_id (test_audit.Checks.test_id) ... ok
    test_multiline (test_audit.Checks.test_multiline) ... ok
    test_retry (test_audit.Checks.test_retry) ... ok
    
    ----------------------------------------------------------------------
    Ran 9 tests in 0.012s
    
    OK
