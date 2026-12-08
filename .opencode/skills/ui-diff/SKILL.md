---
name: cypress-screenshots
description: Use the automated Cypress before/after screenshot artifacts attached to PRs. Add or maintain focused Cypress screenshot cases when a screen needs coverage.
---

# Cypress screenshots

The CI workflow captures the final viewport for every passing Cypress E2E case, uploads those screenshots, and posts a PR comment linking artifacts from the exact base commit and the PR run. Do not run the `ui-diff` CLI, compare pixels, or post a separate screenshot comment.

The global screenshot hook runs only in CI and takes one viewport screenshot after each passing E2E case. Existing explicit screenshots in `apps/web/cypress/e2e/posts-calendar-shot.cy.ts` and `apps/web/cypress/e2e/post-composer.cy.ts` still preserve additional states within a test. Keep test state deterministic with intercepts; use the same route, viewport, locale, and state across revisions. Use `cy.loginE2EUser()` for authenticated screens; CI seeds this test account in local Supabase, so no email inbox, real account, or `ui_diff_session` is needed.

The Cypress CI job runs once for the PR revision and saves its screenshot artifact. The PR comment finds the successful artifact for the exact base SHA and links both ZIP files. Artifacts expire after 30 days. If there is no base artifact, the comment says so; this can happen until the base branch has run CI with screenshot artifact upload enabled, or when Cypress was skipped. For a newly introduced screenshot case, the base revision cannot produce that image until the case exists there; preserve screenshot cases across revisions for automatic before/after pairs.

Never commit PR screenshots to a branch. The workflow publishes artifact links on the PR automatically.
