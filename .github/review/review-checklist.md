# post-engineer review checklist

Apply each section whose trigger matches the changed files. Each item names
what to check and where the contract lives. Grep, don't guess.

Write the entire review in English.

Sections that CI, the policy lints, the mutation run or the deterministic
review scripts already prove are NOT in this checklist: strict types and
MCP parity, migration numbering and workflow pinning/permissions, and
assertions that cannot fail. Do not re-report what a machine already
decides.

## 1. Telemetry and collection edge cases (adjudication only)

Trigger: a heuristic warning in `pr-context.md` about unscrubbed free text
sent to telemetry, or about an empty-collection aggregate
(`not any(...)` / `all(...)` with no empty guard).

- These two classes are detected deterministically by
  `review-heuristics.py`; the warnings are in `pr-context.md`. Do not hunt
  for more instances yourself.
- For each warning, either report it as a finding (quote the call site and
  the contract it breaks: free text goes through `scrubErrorText()` in
  `apps/web/lib/publisher/scrub-error.ts` before PostHog, Discord, the
  stored error or email; `not any([])` and `all([])` are both `True`, so
  the empty case must be handled) or write one `Refuted:` line explaining
  why it does not apply.

## 2. Idempotency, retries, restarts (publish scheduler)

Trigger: `apps/web/lib/publisher/**`, `apps/web/lib/scheduler*.ts`,
`claim_next_publish_slot`, or the publish ledger.

- Does every publish path go through the SQL slot claim? A slot claimed by a
  second worker must not publish twice.
- Idempotency markers (`publish_outcomes`, the publish ledger, status
  flags): does the change alter when they are written? Could a retry now be
  skipped forever, or double-post?
- A resumed `publishing` slot (lease expired, or no lease) must skip the
  accounts the ledger already published.
- Terminal writes (failed / published) and the media cleanup happen exactly
  once, on every branch.
- Partial success: is the outcome visible to the user, and do retries /
  idempotency checks still let the failed part be retried?

## 3. Cross-file contracts

Trigger: any change to a function's return shape, a persisted state key, an
API response field, an event name/properties, or a DB column.

- Grep every consumer in `apps/web` and `apps/mcp`.
  New/removed keys (e.g. a `status` field, entries without `videoUrl`) must
  be handled by readers or flagged.
- Docstrings that describe behaviour (Raises:, Returns:) must match the new
  behaviour. A docstring or comment that describes the opposite of the code
  is a finding: future readers will follow the comment.
- Absence of code is a finding: a missing guard, a missing scrub call, a
  missing branch that a contract requires. Quote the nearest existing lines
  where the code should be.

## 4. PR hygiene / what actually merges

Trigger: always. Use `pr-context.md`.

- If the body says "stacked on #N" / "depends on #N", the **base branch**
  must be #N's head branch, not `main`, unless #N is merged. If base is
  `main` and the diff contains #N's commits/files, merging this PR silently
  merges #N → MAJOR.
- Does the diff contain files the body does not mention (another feature,
  generated assets, unrelated tests)?

## 5. Test quality

Trigger: any changed test file.

- **Dead mocks:** a `patch(...)`/`patch.object(...)` whose target is
  re-patched inside the same `with` before the code under test runs; a
  `side_effect` that is never reached; mocks configured but never asserted.
- A test that asserts the opposite of what the code under test actually
  runs.
- Comments that contradict the assertions (e.g. "both fail → raises" above
  code that asserts no exception).
