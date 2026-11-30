---
name: systematic-debugging
description: Reproduce, isolate root cause, fix, verify, and prevent — never guess-and-check.
whenToUse: debug bug reproduce root cause isolate fix verify regression
allowedTools: []
---

# Systematic Debugging

1. Reproduce the failure reliably before changing anything.
2. Isolate the root cause by removing variables one at a time.
3. Form and test a hypothesis against the failing case.
4. Apply the smallest fix that addresses the root cause, not the symptom.
5. Verify the fix against the reproduction and related cases.
6. Add a regression test so the failure cannot recur silently.
