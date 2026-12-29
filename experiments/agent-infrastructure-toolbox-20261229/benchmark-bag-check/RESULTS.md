# Local verification on Python 3.13.14

    python audit.py example (exit 0)
    {"files": 1, "manifests": ["manifest-sha256.txt"], "status": "PASS"}

    python audit.py hold (exit 1)
    {"status": "HOLD", "reason": "digest mismatch"}

    python audit.py absent.json (exit 1)
    {"status": "HOLD", "reason": "invalid input"}

    python -m unittest -v (exit 0)
    test_absolute (test_audit.Checks.test_absolute) ... ok
    test_declaration (test_audit.Checks.test_declaration) ... ok
    test_duplicate (test_audit.Checks.test_duplicate) ... ok
    test_encoding (test_audit.Checks.test_encoding) ... ok
    test_example (test_audit.Checks.test_example) ... ok
    test_extra (test_audit.Checks.test_extra) ... ok
    test_fetch (test_audit.Checks.test_fetch) ... ok
    test_hardlink (test_audit.Checks.test_hardlink) ... ok
    test_missing (test_audit.Checks.test_missing) ... ok
    test_sha512 (test_audit.Checks.test_sha512) ... ok
    test_symlink (test_audit.Checks.test_symlink) ... ok
    test_tamper (test_audit.Checks.test_tamper) ... ok
    test_traversal (test_audit.Checks.test_traversal) ... ok
    
    ----------------------------------------------------------------------
    Ran 13 tests in 0.229s
    
    OK
