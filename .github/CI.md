# CI operations

## Cypress and path-based jobs

The Cypress suite runs once against an instrumented production build. That run supplies both the E2E gate and the `coverage-cypress` artifact used by the UI coverage gate. The regular `web` job still builds the non-instrumented production app.

On pull requests, Cypress runs when the diff touches `apps/web/**`, root build configuration, the CI workflow, the local Supabase action, or database migrations/config that affect its test stack. Migration-chain validation runs for `supabase/migrations/**`, Supabase config/schema snapshots, and `scripts/db/**`. The change-detection job always runs, and the `web`, `mcp`, `review-workflows`, and `secrets-hygiene` contexts stay unconditional so the existing required contexts are always reported.

## Flaky-test quarantine

When a reproducible flaky test must be temporarily skipped, add its test name, file, owner, tracking issue, quarantine date, and expiry date to `.github/ci/flake-quarantine.json`. Disable the test with the test runner's native skip mechanism; CI retries must never turn a failed test green. An entry can live for at most 14 days. The required `review-workflows` job rejects expired entries and entries without an owner or issue. Remove the entry when the test is repaired, or remove the skip and registry entry together.

The registry is currently empty because no specific test has been identified for quarantine.

## Weekly health report and main-branch alerts

`ci-health` measures the time from the latest CI run's creation to completion of all five required contexts: `review-workflows`, `secrets-hygiene`, `web`, `mcp`, and `codecov/patch`. It reports the nearest-rank p95, failure rate, missing contexts, and the share of samples within the initial 10-minute target. It is observational; it does not change merge decisions. The list must stay aligned with the active `main` ruleset.

`main-ci-alert` opens or updates one GitHub issue when CI or CodeQL fails on a push or scheduled run for `main`, and closes it when the latest run of both workflows is successful. The issue is the persistent alert; each failed workflow run remains linked from it for diagnosis.

## Workflow security checks

`workflow-quality` runs actionlint and zizmor when workflow files change and once a week. It is advisory under the current branch ruleset. Keep its tools and actions pinned, and promote it to a required context only after its findings are resolved and the owner updates the ruleset.
