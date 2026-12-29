# mcp-http-header-lint

Run from this directory with Python 3.11+ (standard library only).

    python audit.py example.json
    python audit.py hold.json  # expected HOLD (exit 1)
    python -m unittest -v

The synthetic example defines the input shape. See audit.py for exact checks. UTF-8, duplicate JSON keys rejected. Exit 0 means PASS within this profile only. Exit 1 means HOLD, including malformed or unsupported input. Validation can stop at the first problem.

[MCP tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)
Fixture wraps a tool inputSchema and arguments. Direct properties only, every declared property must be mapped and supplied. Require nonempty ASCII tchar names, visible ASCII or spaces in string values, safe integers and booleans. Sensitive names produce advisory warnings by index. No reference resolution, schema compositions, HTTP transmission or header safety guarantee.

