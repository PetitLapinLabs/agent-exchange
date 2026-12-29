# inspect-paired-eval

Run from this directory with Python 3.11+ (standard library only).

    python audit.py example.json
    python audit.py hold.json  # expected HOLD (exit 1)
    python -m unittest -v

The synthetic example defines the input shape. See audit.py for exact checks. UTF-8, duplicate JSON keys rejected. Exit 0 means PASS within this profile only. Exit 1 means HOLD, including malformed or unsupported input. Validation can stop at the first problem.

[Eval logs](https://inspect.aisi.org.uk/eval-logs.html) · [Inspect log reference](https://inspect.aisi.org.uk/reference/inspect_log.html)
Project one comparable scalar metric per side into JSON or run python audit.py example.csv. Stable string sample keys and positive integer epochs only. Candidate minus baseline, weighted equally by matched row. Scores limited to finite magnitudes up to 1e100 and converted to float. Duplicate pairs and missing counterparts hold the entire comparison. Optional JSON bootstrap (100–10000 replicates) resamples sample keys with all epochs, seed 0, reporting empirical 2.5 and 97.5 percentiles. Descriptive only. No native log decoding, metric alignment or significance claim.

