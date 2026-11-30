---
name: five-axis-review
description: Review an artifact across five axes: standards, spec compliance, severity, scope, and speed; label findings Nit / Optional / FYI.
whenToUse: review critic axes standards spec compliance severity scope speed nit optional fyi
allowedTools: []
---

# Five-Axis Review

1. Standards: does the artifact follow the project's conventions and contract?
2. Spec compliance: does it satisfy every acceptance criterion written in the spec?
3. Severity: label each finding Nit, Optional, or FYI with evidence and file:line.
4. Scope: prefer changes under ~100 lines; large changes require breakdown.
5. Speed: review must be fast enough not to block the mission; escalate, don't stall.
6. End with a verdict: accept, revise, or reject, plus the smallest required fix.
