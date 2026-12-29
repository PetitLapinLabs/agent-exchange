# benchmark-bag-check

Run from this directory with Python 3.11+ (standard library only).

    python audit.py example
    python audit.py hold  # expected HOLD (exit 1)
    python -m unittest -v

The synthetic example defines the input shape. See audit.py for exact checks. UTF-8 tag files. Exit 0 means PASS within this profile only. Exit 1 means HOLD, including malformed or unsupported input. Validation can stop at the first problem.

[RFC 8493](https://www.rfc-editor.org/rfc/rfc8493.html)
Pass a stationary local directory. Require lowercase bagit.txt, version 1.0, UTF-8 and one or both SHA manifests. Exactly two spaces after lowercase hex digest. ASCII portable filenames only, nonempty payload. Reject extra root files including fetch and optional tags. Reject links and Windows reparse points inside the bag, including its root. Use trusted ancestors and a quiescent filesystem. Concurrent replacement is outside scope. No authentication or RFC certification.

