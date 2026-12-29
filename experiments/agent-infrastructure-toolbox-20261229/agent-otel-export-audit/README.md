# agent-otel-export-audit

Run from this directory with Python 3.11+ (standard library only).

    python audit.py example.json
    python audit.py hold.json  # expected HOLD (exit 1)
    python -m unittest -v

The synthetic example defines the input shape. See audit.py for exact checks. UTF-8, duplicate JSON keys rejected. Exit 0 means PASS within this profile only. Exit 1 means HOLD, including malformed or unsupported input. Validation can stop at the first problem.

[Sensitive data guidance](https://opentelemetry.io/docs/security/handling-sensitive-data/) · [GenAI observability](https://opentelemetry.io/blog/2026/genai-observability/)
Wrap a reduced OTLP JSON trace export in export. Supply allow as an explicit list of reviewed attribute keys (use [] to deny all). Content-like keys always hold. Free text outside attributes always holds. Only scalar string, bool and integer AnyValues supported. Omit IDs, timing and other fields in this projection. Reports use fixed paths and array indices only. Allowlisted strings can still leak secrets. No sanitization or anonymity guarantee.

