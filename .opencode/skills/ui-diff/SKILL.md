---
name: cypress-screenshots
description: Use the automated Cypress before/after screenshot artifacts attached to PRs. Add or maintain focused Cypress screenshot cases when a screen needs coverage.
---

# Cypress screenshots

CI does this on its own for every push to a same-repo PR where the Cypress job runs: it keeps a screenshots section in the pull request body with the ZIP links, and embeds before/after images only when the PR touches product UI files. It captures the final viewport of every passing Cypress E2E case and compares those captures with the base commit. Nothing has to be requested: never run `ui-diff`, compare pixels, attach screenshots by hand, or post a separate screenshot comment. The section appears in the PR body after the Cypress job finishes, roughly ten minutes into the run.

The global screenshot hook runs only in CI and takes one viewport screenshot after each passing E2E case. Existing explicit screenshots in `apps/web/cypress/e2e/posts-calendar-shot.cy.ts` and `apps/web/cypress/e2e/post-composer.cy.ts` still preserve additional states within a test. Keep test state deterministic with intercepts; use the same route, viewport, locale, and state across revisions. Use `cy.loginE2EUser()` for authenticated screens; CI seeds this test account in local Supabase, so no email inbox, real account, or `ui_diff_session` is needed.

The Cypress CI job runs once for the PR revision and saves its screenshot artifact. The body section finds the successful artifact for the exact base SHA, embeds the captures that changed, and links both ZIP files. ZIP artifacts expire after 30 days; the embedded before/after images published to the `ui-diff-assets` branch do not expire and are not pruned, so the branch keeps growing by up to 16 PNGs per UI-changing push. If there is no base artifact, the section says so; this can happen until the base branch has run CI with screenshot artifact upload enabled, or when Cypress was skipped. For a newly introduced screenshot case, the base revision cannot produce that image until the case exists there; preserve screenshot cases across revisions for automatic before/after pairs.

Never commit PR screenshots to a feature branch. The workflow publishes the embedded images to the tool-owned `ui-diff-assets` branch and references those raw URLs from the body section; fork PRs skip the section because the job needs write access, and a PR that only touches CI, tests or docs gets no comparison because Cypress screenshots are not deterministic enough to call state changes visual changes.
