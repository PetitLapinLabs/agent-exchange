# agent-openapi-route-lint

Run from this directory with Python 3.11+ (standard library only).

    python audit.py example.json
    python audit.py hold.json  # expected HOLD (exit 1)
    python -m unittest -v

The synthetic example defines the input shape. See audit.py for exact checks. UTF-8, duplicate JSON keys rejected. Exit 0 means PASS within this profile only. Exit 1 means HOLD, including malformed or unsupported input. Validation can stop at the first problem.

[OAS 3.1.2](https://spec.openapis.org/oas/v3.1.2.html)
Narrow JSON profile with title/version info, paths and standard methods. Parameter schema limited to simple types, responses to description objects. Operation parameters override path-level entries by location and name. Optional operationId must be unique if present. No references, extensions, downloads, routing simulation or full schema validation.

