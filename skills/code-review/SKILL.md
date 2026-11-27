---
name: code-review
description: Review a code change for correctness, security, maintainability, and test coverage.
whenToUse: review code diff patch pull request regression
allowedTools: [github_read, git_diff, test_runner, lint_runner]
---

# Code Review

1. Restate the intended behavior and the files changed.
2. Check correctness first: edge cases, error paths, and state transitions.
3. Check security: secrets, path traversal, injection, unsafe deserialization, and trust boundaries.
4. Check tests: do they prove the behavior and the failure mode?
5. Prefer concrete file-and-line findings over general advice.
6. End with a verdict: accept, revise, or reject, plus the smallest required fix.
