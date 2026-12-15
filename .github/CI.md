# CI operations

## What runs when

| Job | Pull request | Push to `main` | Required by the `main` ruleset |
| --- | --- | --- | --- |
| `review-workflows`, `secrets-hygiene`, `web`, `mcp` | always | always | yes |
| `codecov/patch` | after the uploads below | after the uploads | yes |
| `ci-change-detection` | always | always (reports `true` for `cypress`, `migrations` and `wakeup`) | no |
| `cypress` | when `ci-change-detection` does not report `false` | always | no |
| `supabase-migrations` | when `ci-change-detection` does not report `false` | always | no |
| `wakeup` | when `ci-change-detection` does not report `false` | always | no |
| `ui-coverage-gates` | always (passes vacuously with no UI change) | skipped | no |

The ruleset's required contexts were read from `GET /repos/{owner}/{repo}/rules/branches/main` on 2026-12-01: `review-workflows`, `secrets-hygiene`, `web`, `mcp`, `codecov/patch`. `ci-health` reads the same list from that endpoint on every run, so the report cannot drift from the ruleset.

## Cypress and path-based jobs

Cypress runs once against an instrumented production build (Babel plus istanbul, `CYPRESS_COVERAGE=1`). That one run is the E2E gate, the Codecov `cypress` flag upload and the `coverage-cypress` artifact read by `ui-coverage-gates`. Before this change a plain `cypress` job and a `cypress-coverage` job ran the same suite in parallel on every pull request. The `web` job still builds the SWC production app; the E2E build now goes through Babel, so SWC-only build problems are caught by `web`, not by Cypress.

`.github/scripts/ci-changes/detect.mjs` compares `base...head` with `--no-renames` and no status filter, so a deleted or renamed path counts. Cypress turns on for any change under `apps/web/`, `shared/`, `supabase/migrations/`, `.github/actions/local-supabase/`, `scripts/dev/` or `.github/scripts/ci-changes/`, and for `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc`, `tsconfig.base.json`, `nx.json`, `cypress.config.ts`, `VERSION`, `supabase/config.toml` and `.github/workflows/ci.yml`. Migration validation turns on for `supabase/migrations/`, `supabase/config.toml`, `supabase/schema.snapshot.json`, `scripts/db/`, `.github/scripts/ci-changes/` and `.github/workflows/ci.yml`. The `wakeup` job turns on for `apps/wakeup/`, `.github/actions/setup-pnpm/`, `.github/scripts/ci-changes/` and for `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `nx.json`, `tsconfig.base.json` and `.github/workflows/ci.yml`; it runs the Worker's vitest suite and typecheck and validates the Wrangler configuration with `wrangler deploy --dry-run`, and it never deploys the Worker because no Cloudflare credentials are available. `apps/mcp/` alone does not run Cypress: `web` and `mcp` build and test it on every pull request.

Safety properties, each pinned by a test in `.github/scripts/ci-changes/` or `.github/scripts/ci-policy/workflow-invariants.test.mjs`:

- Fail open. Cypress, migration validation and `wakeup` all run unless detection reports exactly `false`. If detection fails or prints nothing, the jobs run and the failed `ci-change-detection` job is itself red.
- UI coverage gate. Every UI file the gate measures lives under `apps/web/`, so Cypress runs whenever the gate has work. If the two detectors ever drift, `ui-coverage-gates` fails with `UI files changed but the cypress job was skipped` instead of passing without E2E coverage.
- Branch protection. `cypress`, `supabase-migrations`, `wakeup` and `ui-coverage-gates` are not required contexts. A job skipped by an `if:` condition reports as skipped, which GitHub treats as passing for required checks, so adding one of them to the ruleset later would not block pull requests that skip it. Pushes to `main` run `cypress`, `supabase-migrations` and `wakeup`, so a skipped pull request check never hides a broken `main`; `ui-coverage-gates` is skipped on `main` too.
- Codecov. `codecov.yml` carries the `cypress` flag forward, so a pull request that skips Cypress does not read as an E2E coverage drop.

## Feedback time, before and after

Measured from `gh api .../actions/runs/{id}/jobs` for completed, first-attempt, successful `ci.yml` runs. Wall clock is workflow creation to the last job completing; runner minutes are the sum of job durations (billing rounds each job up to a whole minute, shown as billed minutes). Samples were taken on 2026-12-01.

| | Before: pull requests (n=17) | Before: pushes to `main` (n=3) | After: this pull request (n=2 runs) |
| --- | --- | --- | --- |
| Jobs that ran | 17 | 16 | 17 (all, `ci.yml` changed) and 16 (migrations skipped) |
| Cypress jobs | 2 in parallel: `cypress` 7.1 min and `cypress-coverage` 8.3 min (medians) | same | 1: `cypress` 9.5 min (instrumented build) |
| Wall clock | median 14.4 min (8.7 to 42.2) | median 8.8 min | 10.5 and 10.7 min |
| Runner minutes | median 28.9 (25.6 to 62.2) | median 30.4 | 23.2 and 23.6 |
| Billed minutes | median 38 (35 to 72) | median 40 | 33 and 32 |

Reading the numbers:

- A pull request that still runs Cypress saves one whole Cypress job: about 5.7 runner minutes (median 28.9 to 23.2) and one runner slot, even though the single instrumented job is about 2 minutes longer than the old plain job.
- The long "before" wall-clock tail comes from `ui-coverage-gates` (Stryker) on pull requests that change UI files, which waits for Cypress and is not affected by this change. The "after" sample changes no UI file, so wall-clock is not comparable like for like; only two runs of one pull request exist so far, so treat the wall-clock improvement as unproven.
- Required checks are unaffected by Cypress: none of the five required contexts depends on it. The weekly `ci-health` baseline over the 7 days before this change (270 pull-request head commits, 257 complete) was p95 18.7 min to the last required context, 178 of 257 within the 10-minute target, 20.6% with at least one failed required context.
- Derived, not measured: a pull request that skips Cypress and migrations (for example an `apps/mcp/` only or documentation change) also drops the 9.5 min Cypress job, about 13.7 runner minutes in total. Re-run the table from `gh run list` once such runs exist.


## Flaky-test quarantine

When a reproducible flaky test must be temporarily skipped, add its test name, file, owner, tracking issue, quarantine date and expiry date to `.github/ci/flake-quarantine.json`, and disable the test with the runner's native skip mechanism. CI retries must never turn a failed test green. An entry lives at most 14 days; it is valid through its expiry day (UTC) and rejected from the next day. `review-workflows` runs `check-quarantine.mjs`, so an expired or incomplete entry turns the required check red for every pull request until the test is fixed or the entry and its skip are removed. The registry is empty today.

## Weekly health report and main alerts

`ci-health` (Mondays and on demand) samples every completed pull-request CI run of the past seven days, one sample per head commit, and measures creation of the run to completion of the last required context. It reports the nearest-rank p95, the failure rate, missing contexts and the share within the 10-minute target. It fails loudly on API errors, refuses to undercount when a commit has more than one page of check runs or statuses, and warns when the window holds more than 1000 runs. It is observational and never changes merge decisions.

`main-ci-alert` runs after `CI` or `CodeQL Advanced` completes on `main`. It reads the latest conclusive push or schedule run of both workflows (cancelled and skipped runs do not decide), then opens one issue, rewrites its body with the failing runs, or comments and closes it once both are green. Runs are serialized, so two workflows finishing together cannot open two issues, and the decision does not depend on which finished last. The workflow does not fail when `main` is red; it only fails when it cannot reach the API.

## Workflow security checks

`workflow-quality` runs actionlint and zizmor when workflow files, `.github/ci/` or `.github/zizmor.yml` change, on pushes to `main` and weekly. It is advisory under the current ruleset; promote it to a required context only with the owner's ruleset change. `.github/zizmor.yml` holds the only exceptions:

- `dangerous-triggers` for `main-ci-alert.yml` (`workflow_run`: checks out the default branch, never a pull request ref, reads run metadata through the API).
- `adhoc-packages` for `release-mcp.yml:259`: the pinned `npm@11.6.2` upgrade that OIDC trusted publishing needs.
- `self-repository` is disabled: it asks for `uses: $/...`, which actionlint rejects as an invalid action reference.

Every other finding is fixed in the workflows: expressions reach scripts through `env:`, checkouts do not persist the token (`release-mcp.yml` keeps it to push the tag), third-party actions are pinned to a full SHA with a version comment, and every job declares its permissions. `workflow-invariants.test.mjs` pins the last three.
