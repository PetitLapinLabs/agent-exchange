# A2A artifact reconcile

Python 3.11+ standard library. Run `python -B main.py events.json task.json` and `python -B -m unittest -v`. Synthetic replay expects one duplicate and matching parts. Check the JSON ok flag for reconciliation success. Invalid schemas exit with an error.

Offline normalized text-part subset. Input is an ordered array of artifact updates and a projected Task snapshot. Supply capture metadata eventId and zero-based contiguous sequence per artifact across replacements. Both booleans are mandatory. append false starts or replaces a completed artifact. True extends an open base by ordered parts. lastChunk closes it. Replays are ignored and conflicting IDs quarantined. Missing sequences, absent endings and scope errors block materialized output. SHA-256 covers compact ASCII-escaped sorted-key JSON of the parts array, preserving part boundaries. Digests compare content only. Successful output includes text.

No transport, protocol certification or detection of omissions invisible to both capture metadata and snapshot. Offline references supplied with the brief and unverified here
- [A2A v1 specification](https://a2a-protocol.org/v1.0.0/specification/)
- [Python SDK issue 1038](https://github.com/a2aproject/a2a-python/issues/1038)
