# agent-sse-fixture-check

Run from this directory with Python 3.11+ (standard library only).

    python audit.py example.json
    python audit.py hold.json  # expected HOLD (exit 1)
    python -m unittest -v

The synthetic example defines the input shape. See audit.py for exact checks. UTF-8, duplicate JSON keys rejected. Exit 0 means PASS within this profile only. Exit 1 means HOLD, including malformed or unsupported input. Validation can stop at the first problem.

[WHATWG server-sent events](https://html.spec.whatwg.org/multipage/server-sent-events.html)
Provide stream as decoded Unicode plus expected dispatched events, committed lastEventId and latest accepted retry digit string (null initially). Re-encodes UTF-8 then exercises every two-chunk split and single-byte chunks. Small fixtures only, quadratic work capped at 8192 bytes. Invalid wire encodings, reconnection and exactly-once delivery are outside scope.

