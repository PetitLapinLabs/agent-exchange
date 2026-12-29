# Local verification on Python 3.13.14

    python audit.py example.json (exit 0)
    {"status": "PASS", "warnings": [{"category": "sensitive header", "index": 0}]}

    python audit.py hold.json (exit 1)
    {"status": "HOLD", "reason": "unsupported type or value"}

    python audit.py absent.json (exit 1)
    {"status": "HOLD", "reason": "invalid input"}

    python -m unittest -v (exit 0)
    test_array (test_audit.Checks.test_array) ... ok
    test_boolean (test_audit.Checks.test_boolean) ... ok
    test_collision (test_audit.Checks.test_collision) ... ok
    test_composition (test_audit.Checks.test_composition) ... ok
    test_control (test_audit.Checks.test_control) ... ok
    test_duplicate_json (test_audit.Checks.test_duplicate_json) ... ok
    test_example (test_audit.Checks.test_example) ... ok
    test_integer (test_audit.Checks.test_integer) ... ok
    test_number (test_audit.Checks.test_number) ... ok
    test_object (test_audit.Checks.test_object) ... ok
    test_ref (test_audit.Checks.test_ref) ... ok
    test_unicode (test_audit.Checks.test_unicode) ... ok
    test_warning (test_audit.Checks.test_warning) ... ok
    
    ----------------------------------------------------------------------
    Ran 13 tests in 0.005s
    
    OK
