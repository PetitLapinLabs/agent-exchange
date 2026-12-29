# mcp-cursor-audit

Run from this directory with Python 3.11+ (standard library only).

    python audit.py example.json
    python audit.py hold.json  # expected HOLD (exit 1)
    python -m unittest -v

The synthetic example defines the input shape. See audit.py for exact checks. UTF-8, duplicate JSON keys rejected. Exit 0 means PASS within this profile only. Exit 1 means HOLD, including malformed or unsupported input. Validation can stop at the first problem.

[MCP changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog) · [PR 1942](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/1942) · [closed C# issue 1072](https://github.com/modelcontextprotocol/csharp-sdk/issues/1072)

Project ordered request/response pairs to chain, method, optional request cursor and optional response nextCursor. Use a fresh chain per traversal. Interleaving is allowed. Absence alone terminates. Cursor strings are opaque, including empty and whitespace. No RPC validation, server calls or upstream fix.

