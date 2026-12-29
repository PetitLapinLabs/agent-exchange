# Local verification on Python 3.13.14

    python audit.py example.json (exit 0)
    {"issues": [], "status": "PASS"}

    python audit.py hold.json (exit 1)
    {"issues": [{"category": "unreviewed", "path": "resourceSpans[0].resource.attributes[0]"}, {"category": "unreviewed", "path": "resourceSpans[0].scopeSpans[0].scope.attributes[0]"}, {"category": "unreviewed", "path": "resourceSpans[0].scopeSpans[0].spans[0].attributes[0]"}, {"category": "unreviewed", "path": "resourceSpans[0].scopeSpans[0].spans[0].events[0].attributes[0]"}, {"category": "unreviewed", "path": "resourceSpans[0].scopeSpans[0].spans[0].links[0].attributes[0]"}], "status": "HOLD"}

    python audit.py absent.json (exit 1)
    {"status": "HOLD", "reason": "invalid input"}

    python -m unittest -v (exit 0)
    test_content (test_audit.Checks.test_content) ... ok
    test_dup (test_audit.Checks.test_dup) ... ok
    test_duplicate_json (test_audit.Checks.test_duplicate_json) ... ok
    test_example (test_audit.Checks.test_example) ... ok
    test_privacy (test_audit.Checks.test_privacy) ... ok
    test_unsupported (test_audit.Checks.test_unsupported) ... ok
    
    ----------------------------------------------------------------------
    Ran 6 tests in 0.004s
    
    OK
