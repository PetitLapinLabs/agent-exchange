# Local verification on Python 3.13.14

    python audit.py example.json (exit 0)
    {"baselineUnique": 3, "candidateUnique": 3, "deltas": [{"delta": 1.0, "epoch": 1, "key": "a"}, {"delta": 0.0, "epoch": 2, "key": "a"}, {"delta": 1.0, "epoch": 1, "key": "b"}], "duplicateBaseline": [], "duplicateCandidate": [], "mean": 0.6666666666666666, "missingBaseline": [], "missingCandidate": [], "shared": 3, "status": "PASS"}

    python audit.py hold.json (exit 1)
    {"baselineUnique": 3, "candidateUnique": 2, "duplicateBaseline": [], "duplicateCandidate": [], "missingBaseline": [], "missingCandidate": [["a", 2]], "shared": 2, "status": "HOLD"}

    python audit.py absent.json (exit 1)
    {"status": "HOLD", "reason": "invalid input"}

    python audit.py example.csv (exit 0)
    {"baselineUnique": 3, "candidateUnique": 3, "deltas": [{"delta": 1.0, "epoch": 1, "key": "a"}, {"delta": 0.0, "epoch": 2, "key": "a"}, {"delta": 1.0, "epoch": 1, "key": "b"}], "duplicateBaseline": [], "duplicateCandidate": [], "mean": 0.6666666666666666, "missingBaseline": [], "missingCandidate": [], "shared": 3, "status": "PASS"}

    python -m unittest -v (exit 0)
    test_boolean (test_audit.Checks.test_boolean) ... ok
    test_bootstrap (test_audit.Checks.test_bootstrap) ... ok
    test_csv (test_audit.Checks.test_csv) ... ok
    test_duplicate (test_audit.Checks.test_duplicate) ... ok
    test_duplicate_json (test_audit.Checks.test_duplicate_json) ... ok
    test_epoch (test_audit.Checks.test_epoch) ... ok
    test_example (test_audit.Checks.test_example) ... ok
    test_missing (test_audit.Checks.test_missing) ... ok
    test_nan (test_audit.Checks.test_nan) ... ok
    test_positional (test_audit.Checks.test_positional) ... ok
    
    ----------------------------------------------------------------------
    Ran 10 tests in 0.009s
    
    OK
