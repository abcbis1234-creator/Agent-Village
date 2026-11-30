---
name: handoff
description: Produce a structured session-end summary: what changed, evidence, open questions, and next actions so the next run can inherit state.
whenToUse: handoff summary session end inherit next actions open questions
allowedTools: []
---

# Handoff

1. What changed: artifacts created, modified, or deleted, with ids.
2. Evidence: tool outputs, test results, memory records supporting each change.
3. Open questions: unresolved ambiguities and decisions deferred.
4. Next actions: the smallest concrete steps to resume progress.
5. State what the next run can safely assume and what it must re-verify.
