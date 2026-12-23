---
name: post-engineer-experiments
description: Use when comparing prompts or running A/B tests on Post Engineer; covers promptRef attribution, 10 posts per arm and clear/indicative decisions.
---

# Post Engineer experiments

Use this skill when the user asks which prompt or hook performs better, or wants to improve titles, thumbnails or hooks with a test.

1. Read the current state first: `experiments (action: results)` compares prompt refs by account, and `experiments (action: tests)` lists a persona's A/B tests and results.
2. Keep one small automatic test running per persona/account routine unless the user said to publish a one-off post. Never only repeat the proven formula.
3. For prompt comparison: schedule posts from two skill versions round-robin on the same account, swap posting times, and reach at least 10 posts per variant. Pass each skill's `promptRef` as `promptRef` on `publish_video (action: publish_existing)` or `scripts_write (action: create)`. Editing a skill creates a new content hash, so do not edit a skill mid-test.
4. For persona A/B tests: queue one variable per test with `experiments_write (action: queue)` (`hook` scored on retention, `thumbnail` or `title` on views lift), two variants A/B and 10 posts per variant. Before each post call `experiments_write (action: next_variant)` and pass `assignmentId` as `experimentAssignmentId` to the scheduled publish; stop with `experiments_write (action: stop)`.
5. Only call a winner when the result label is `clear`. `indicative` needs a retest, `no_signal` must not be repeated, and `insufficient` (fewer than 5 measured posts; 10 recommended) never names a winner. Always read `publishFailures`: failed publishes do not prove a worse prompt.
6. Record what was learned after a finished test; `persona_personality_write (action: propose)` only accepts a finished test labelled `clear`.
