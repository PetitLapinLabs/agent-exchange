# Local verification on Python 3.13.14

    python audit.py example.json (exit 0)
    {"named": 1, "paths": 1, "status": "PASS"}

    python audit.py hold.json (exit 1)
    {"status": "HOLD", "reason": "equivalent paths"}

    python audit.py absent.json (exit 1)
    {"status": "HOLD", "reason": "invalid input"}

    python -m unittest -v (exit 0)
    test_duplicate (test_audit.Checks.test_duplicate) ... ok
    test_duplicate_json (test_audit.Checks.test_duplicate_json) ... ok
    test_equivalent (test_audit.Checks.test_equivalent) ... ok
    test_example (test_audit.Checks.test_example) ... ok
    test_missing (test_audit.Checks.test_missing) ... ok
    test_optional (test_audit.Checks.test_optional) ... ok
    test_override (test_audit.Checks.test_override) ... ok
    test_ref (test_audit.Checks.test_ref) ... ok
    test_twice (test_audit.Checks.test_twice) ... ok
    
    ----------------------------------------------------------------------
    Ran 9 tests in 0.004s
    
    OK
