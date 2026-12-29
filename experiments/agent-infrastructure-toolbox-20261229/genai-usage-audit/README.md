# GenAI usage audit

Run `python -B main.py sample.json demo` and `python -B -m unittest -v` here with Python 3.11+. Offline, standard library only. Synthetic example expects 19 input and 5 output tokens, one missing output, one duplicate and one conflicting identity.

Use OTLP JSON resourceSpans with exact service.name and gen_ai.operation.name in chat, text_completion, generate_content or embeddings. Wrapper operations are excluded. Incorrectly labelled wrappers cannot be distinguished. Only input_tokens and output_tokens contribute. Cache and reasoning are subsets. Missing counts stay unknown. Accept nonnegative int64 JSON integers or canonical decimal intValue strings.

Within the service, repeated trace/span pairs count once. Distinct span versions quarantine the whole pair, including differences in metadata. Attribute order is ignored. Reports contain only counters. Supply content-free exports. No pricing estimates or general OTLP schema validation.

Offline design references supplied with the brief, not independently checked
- [Aggregation issue](https://github.com/open-telemetry/semantic-conventions-genai/issues/19)
- [Token aggregation](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/README.md#how-to-aggregate-token-usage)
