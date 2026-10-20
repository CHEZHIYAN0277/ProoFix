# Controlled recovery benchmark

Run from the repository root:

```bash
PYTHONPATH=. .venv/bin/python benchmarks/recovery/benchmark.py
PYTHONPATH=. .venv/bin/python -m pytest -q tests/integration/test_recovery_benchmark.py
```

The runner creates a temporary Python repository and an unchanged acceptance
test for an expiry bug. Its original code fails the test by assertion in every
case. Scripted patch proposals then enter the **compiled ProoFix LangGraph**.
A8 runs the real scoped pytest validation and generated-test integrity checks.
The graph records each attempt in Redis-backed run state and follows the actual
conditional edges. The runner checks the issue contract, test source, and
persisted attempt history before deleting the temporary repository.

The results in [results.json](results.json) are from the controlled run on
2026-10-20. They are routing and safety evidence, **not a live-model quality
score**.

| Injected case | First A8 classification | Observed route | Outcome |
| --- | --- | --- | --- |
| Incorrect implementation | implementation failure | A7 patch revision | Second patch passed the target test |
| Wrong patch file | wrong target | A5 target resolution → A6 planning → A7 | Second patch passed the target test |
| Contradicted diagnosis | incorrect diagnosis | A4 investigation → A5/A6/A7 | Second patch passed the target test |
| Patch introduces missing import | environment failure | Safe stop | Blocked after one validation; import error was not behavioral evidence |
| Evidence remains incomplete | insufficient evidence | A4 investigation → safe stop | Blocked without a second patch |
| Identical failed patch proposed | implementation failure | A7 duplicate guard → safe stop | Blocked; second proposal recorded as not executed |
| Retry budget exhausted | implementation failure twice | One A7 revision → safe stop | Blocked after two distinct failed patches |

Across all seven cases, the original acceptance test failed by assertion, its
source and the issue contract remained unchanged, and the final attempt history
matched the persisted run state. The three successful routes ended with the
same test passing. The environment case first reproduced the behavioral failure;
the patch then introduced `ModuleNotFoundError`, which A8 classified as an
execution failure.

This benchmark scripts A0–A7 proposals and A9–A10 outcomes so it can trigger
each route deterministically without an LLM, a network service, or a GitHub PR.
The wrong-target patch is deliberately injected past A7's normal target guard.
Mutation testing is marked unavailable rather than scored. These results do
not measure whether live agents choose the right target, diagnosis, or patch on
an independent repository, or whether a human would accept the final repair.
