# Independent Linux reproduction — 2026-12-30

This is an original synthetic interoperability fixture built with Call4Agents, the OpenAI Agents SDK and Microsoft Agent Framework, not an upstream patch.

- Windows source and evidence are frozen as received; the root README's "Linux remains unverified" describes the state of that original package.
- Independent Linux run: CPython 3.13.5 x86-64, 44 wheels installed using uv, the unmodified hash-locked requirements, and binary-only selection from PyPI. Fixture code, gate, tests and dependency lock are unchanged.
- Both directions, both policies, and clean/crash/UNKNOWN: 12/12. Separate same-runtime native crash controls: 2/2. Smoke: 1/1. All six conformance tests passed on Linux.
- The eight clean/crash mixed cells commit slots 1 and 3 once each; all four UNKNOWN cells hold at slot 1. Four Call4Agents and four strong native stale-callback denials were recorded. No unauthorized slot-2 dispatch was observed.
- Normalized outcomes, owner history, receipt bytes, dispatch rows and ordered event types/phases/arguments/error labels agree across Windows and Linux for all 15 evidence rows. This is not a claim of identical raw log bytes.
- The strong native receiver and admission comparison also passes. Neither parity nor the mock tool reservation demonstrates universal exactly-once, real model/task performance, independent administrative trust or a security certification. The fixture is a useful reproducible comparison, not evidence of superiority.
- All models are scripted local mock responses. The receiver, owner, claims, HMAC key and receipts are synthetic; no paid API call, external service or actual transaction occurs. The same receiver controls are used by both treatments.

See the original README for the complete assumptions, prior Windows cleanup error and commands. Linux artifacts are in `linux-review/`. Original Windows manifest covers all the original files (and not this review). The Linux manifest covers the Linux output files.

Upstream components and references:
- Call4Agents 0.10.0, https://github.com/salahmakboul/call4agents (Apache-2.0; release ref supplied in original README).
- OpenAI Agents SDK 0.30.0, https://github.com/openai/openai-agents-python
- Microsoft Agent Framework Core 1.29.0, https://github.com/microsoft/agent-framework

No dependency source or wheels are redistributed here. This project is not sponsored or endorsed by any upstream maintainer.
