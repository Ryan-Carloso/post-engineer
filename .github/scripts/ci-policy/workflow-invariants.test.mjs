import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const WORKFLOWS_DIR = path.join(REPOSITORY_ROOT, '.github/workflows');
const PINNED = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d/;
const CREDENTIAL_PUSHING_CHECKOUTS = new Set(['release-mcp.yml']);

const workflows = readdirSync(WORKFLOWS_DIR)
  .filter((file) => file.endsWith('.yml'))
  .map((file) => ({ file, text: readFileSync(path.join(WORKFLOWS_DIR, file), 'utf8') }));

function indentOf(line) {
  return line.length - line.trimStart().length;
}

function steps(text) {
  const lines = text.split('\n');
  const found = [];
  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index].trimStart();
    if (!trimmed.startsWith('- ')) continue;
    const indent = indentOf(lines[index]);
    const block = [lines[index]];
    for (let next = index + 1; next < lines.length; next += 1) {
      const line = lines[next];
      if (line.trim().length > 0 && indentOf(line) <= indent) break;
      block.push(line);
    }
    found.push(block.join('\n'));
  }
  return found;
}

function jobBlock(text, name) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line === `  ${name}:`);
  assert.notEqual(start, -1, `job ${name} not found`);
  const block = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lines[index].length > 0 && indentOf(lines[index]) <= 2 && !lines[index].trimStart().startsWith('#')) break;
    block.push(lines[index]);
  }
  return block.join('\n');
}

function jobNames(text) {
  const lines = text.split('\n');
  const jobsAt = lines.findIndex((line) => line === 'jobs:');
  return lines.slice(jobsAt + 1).filter((line) => /^ {2}[\w-]+:$/.test(line)).map((line) => line.trim().slice(0, -1));
}

function triggers(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line === 'on:');
  const found = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lines[index].trim().length === 0) continue;
    if (indentOf(lines[index]) === 0) break;
    const match = /^ {2}([\w-]+):?$/.exec(lines[index]);
    if (match) found.push(match[1]);
  }
  return found;
}

function checkName(text, job) {
  const explicit = /^ {4}name: (.+)$/m.exec(jobBlock(text, job));
  return explicit === null ? job : explicit[1].trim();
}

const ci = workflows.find((workflow) => workflow.file === 'ci.yml').text;

describe('workflow hygiene', () => {
  it('runs exactly the reviewed workflow inventory', () => {
    assert.deepEqual(
      workflows.map((workflow) => workflow.file).sort(),
      [
        'api-naming.yml',
        'ci-health.yml',
        'ci.yml',
        'codeql.yml',
        'comments.yml',
        'cypress-screenshots.yml',
        'dead-code.yml',
        'dependency-audit.yml',
        'deploy.yml',
        'duplication.yml',
        'file-size.yml',
        'frontend-ci.yml',
        'main-ci-alert.yml',
        'mutation.yml',
        'opencode-review.yml',
        'policy-lints.yml',
        'release-mcp.yml',
        'sonarjs.yml',
        'stale-cleanup.yml',
        'storybook.yml',
        'workflow-quality.yml',
      ],
      'a new workflow or a renamed one must be listed here, because the ruleset, ci-health and the alerting read these files',
    );
  });

  it('keeps every consolidated policy check and its unit test running in policy-lints.yml', () => {
    const policy = workflows.find((workflow) => workflow.file === 'policy-lints.yml').text;
    const checks = [
      'api-error-quality',
      'dispatch-sync',
      'expiry-sync',
      'i18n',
      'mcp-surface',
      'mcp-tool-guard',
      'no-masking',
      'provider-lists',
      'public-copy',
      'publish-required-fields',
      'rate-limits',
      'route-validation',
    ];
    for (const check of checks) {
      assert.ok(policy.includes(`node .github/scripts/${check}/check.mjs`), `${check} check must run`);
      assert.ok(policy.includes(`.github/scripts/${check}/check.test.mjs`), `${check} unit tests must run`);
    }
    assert.ok(policy.includes('.github/scripts/ci-policy/workflow-invariants.test.mjs'), 'the guard test must run in the job it guards');
    assert.ok(policy.includes('pnpm --filter post-engineer-mcp build'), 'mcp-surface needs the built server');
    assert.match(
      policy,
      /^concurrency:\n {2}group: policy-lints-\$\{\{ github\.event\.pull_request\.number \|\| github\.ref \}\}\n {2}cancel-in-progress: true$/m,
      'superseded PR pushes must cancel the combined lint job',
    );
  });

  it('pins every third-party action to a full commit SHA with a version comment', () => {
    const unpinned = [];
    for (const { file, text } of workflows) {
      for (const match of text.matchAll(/^\s*(?:- )?uses: (\S.*)$/gm)) {
        const target = match[1];
        if (target.startsWith('./') || target.startsWith('docker://')) continue;
        if (!PINNED.test(target)) unpinned.push(`${file}: ${target}`);
      }
    }
    assert.deepEqual(unpinned, []);
  });

  it('does not persist the checkout token except where the job pushes a tag', () => {
    const persisting = [];
    for (const { file, text } of workflows) {
      for (const step of steps(text)) {
        if (!/uses: actions\/checkout@/.test(step)) continue;
        const keepsToken = !/persist-credentials: false/.test(step);
        if (keepsToken && !CREDENTIAL_PUSHING_CHECKOUTS.has(file)) persisting.push(`${file}: ${step.split('\n')[0].trim()}`);
      }
    }
    assert.deepEqual(persisting, []);
  });

  it('caches ESLint results across frontend-ci lint runs', () => {
    const frontend = workflows.find((workflow) => workflow.file === 'frontend-ci.yml').text;
    const lint = jobBlock(frontend, 'lint');
    assert.match(lint, /name: Restore ESLint cache\n\s+uses: actions\/cache\/restore@/);
    assert.ok(lint.includes('pnpm exec eslint . --cache --cache-location .eslintcache --cache-strategy content'));
    assert.match(lint, /name: Save ESLint cache\n\s+if: always\(\) && hashFiles\('apps\/web\/\.eslintcache'\) != ''/);
    assert.match(lint, /uses: actions\/cache\/save@[^\n]+\n\s+with:\n\s+path: apps\/web\/\.eslintcache/);
    assert.ok(readFileSync(path.join(REPOSITORY_ROOT, '.gitignore'), 'utf8').includes('apps/web/.eslintcache'));
    const key = "eslint-web-${{ hashFiles('pnpm-lock.yaml', 'apps/web/eslint.config.mjs', 'tooling/eslint/**/*', '.github/scripts/**/eslint-*.mjs') }}-";
    assert.equal(lint.split(`key: ${key}`).length - 1, 2, 'restore and save must share the same cache key');
  });

  it('declares permissions at the workflow level or on every job', () => {
    const missing = [];
    for (const { file, text } of workflows) {
      if (/^permissions:/m.test(text)) continue;
      for (const name of jobNames(text)) {
        if (!/^ {4}permissions:/m.test(jobBlock(text, name))) missing.push(`${file}: ${name}`);
      }
    }
    assert.deepEqual(missing, []);
  });

  it('never expands github context values directly into a run script', () => {
    const risky = [];
    const untrusted = /\$\{\{\s*(?:github\.(?:head_ref|base_ref|event\.[\w.]*(?:title|body|ref|label|message|name|email))|inputs\.|steps\.[\w-]+\.outputs\.)/;
    for (const { file, text } of workflows) {
      for (const step of steps(text)) {
        const run = step.split(/\n\s*run: /)[1];
        if (run === undefined) continue;
        const script = run.split(/\n\s{2,}(?:env|with|if|name|id|shell|working-directory):/)[0];
        if (untrusted.test(script)) risky.push(`${file}: ${script.split('\n')[0].trim()}`);
      }
    }
    assert.deepEqual(risky, []);
  });

  it('cancels superseded CodeQL, comments and dead-code runs and keeps non-JS CodeQL on main and schedule', () => {
    const codeql = workflows.find((workflow) => workflow.file === 'codeql.yml').text;
    assert.match(codeql, /^concurrency:\n {2}group: codeql-\$\{\{ github\.event_name \}\}-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: true$/m);
    assert.ok(jobBlock(codeql, 'analyze').includes('languages: javascript-typescript'));
    const analyzeExtra = jobBlock(codeql, 'analyze-extra');
    assert.ok(analyzeExtra.includes("if: github.event_name != 'pull_request'"));
    assert.ok(analyzeExtra.includes('- language: actions'));
    assert.ok(analyzeExtra.includes('- language: python'));
    for (const file of ['comments.yml', 'dead-code.yml']) {
      const text = workflows.find((workflow) => workflow.file === file).text;
      const group = file.replace('.yml', '');
      assert.match(
        text,
        new RegExp(`^concurrency:\\n {2}group: ${group}-\\$\\{\\{ github\\.event\\.pull_request\\.number \\|\\| github\\.ref \\}\\}\\n {2}cancel-in-progress: true$`, 'm'),
        file,
      );
    }
  });

  it('gives every job a check name no other workflow uses', () => {
    const owners = new Map();
    for (const { file, text } of workflows) {
      const workflowTriggers = triggers(text);
      if (workflowTriggers.length === 1 && workflowTriggers[0] === 'workflow_call') continue;
      for (const job of jobNames(text)) {
        const name = checkName(text, job);
        if (!owners.has(name)) owners.set(name, []);
        owners.get(name).push(`${file}: ${job}`);
      }
    }
    const shared = [...owners]
      .filter(([, where]) => where.length > 1)
      .map(([name, where]) => `${name} <- ${where.join(', ')}`);
    assert.deepEqual(shared, [], 'a ruleset cannot require two workflows that report the same check name');
  });
});

describe('path-based job gating in ci.yml', () => {
  it('runs cypress, supabase-migrations and wakeup unless detection says exactly false, so a failed detection fails open', () => {
    const gated = [
      ['cypress', 'cypress', 'needs: [ci-change-detection, cypress-build, cypress-shard]'],
      ['cypress-build', 'cypress', 'needs: [ci-change-detection]'],
      ['cypress-shard', 'cypress', 'needs: [ci-change-detection]'],
      ['supabase-migrations', 'migrations', 'needs: [ci-change-detection]'],
      ['wakeup', 'wakeup', 'needs: [ci-change-detection]'],
    ];
    for (const [job, output, needs] of gated) {
      const block = jobBlock(ci, job);
      assert.ok(block.includes(needs), job);
      assert.ok(block.includes(`if: \${{ !cancelled() && needs.ci-change-detection.outputs.${output} != 'false' }}`), job);
    }
  });

  it('splits Cypress into a shared instrumented build, parallel shards and an aggregator that still owns coverage-cypress', () => {
    const build = jobBlock(ci, 'cypress-build');
    assert.ok(build.includes('name: cypress-next-build'));
    assert.ok(build.includes('include-hidden-files: true'));
    const shards = jobBlock(ci, 'cypress-shard');
    assert.match(shards, /fail-fast: false/);
    assert.match(shards, /shard: \[1, 2, 3, 4\]/);
    assert.ok(shards.includes('cypress-coverage-shard-${{ matrix.shard }}'));
    assert.ok(shards.includes('cypress-ui-screenshots-shard-${{ matrix.shard }}'));
    assert.ok(shards.includes('.github/scripts/cypress-e2e/shard.mjs'));
    assert.ok(shards.includes('pnpm exec cypress run --spec "$specs"'));
    assert.ok(shards.includes('.github/scripts/cypress-e2e/wait-for-build.mjs'), 'shards start setup while the build runs');
    assert.match(shards, /permissions:\n {6}contents: read\n {6}actions: read/);
    const aggregate = jobBlock(ci, 'cypress');
    assert.ok(aggregate.includes('.github/scripts/cypress-e2e/merge-lcov.mjs'));
    assert.ok(aggregate.includes('name: cypress-ui-screenshots-${{ github.sha }}'));
    assert.ok(aggregate.includes('needs.cypress-shard.result'));
  });

  it('runs every gated job on each push to main', () => {
    const detection = jobBlock(ci, 'ci-change-detection');
    assert.match(detection, /id: detect\n\s+if: github\.event_name == 'pull_request'/);
    assert.match(detection, /id: branch\n\s+if: github\.event_name != 'pull_request'/);
    assert.match(detection, /echo "cypress=true" >> "\$GITHUB_OUTPUT"/);
    assert.match(detection, /echo "migrations=true" >> "\$GITHUB_OUTPUT"/);
    assert.match(detection, /echo "wakeup=true" >> "\$GITHUB_OUTPUT"/);
    assert.match(detection, /^ {6}wakeup: \$\{\{ steps\.detect\.outputs\.wakeup \|\| steps\.branch\.outputs\.wakeup \}\}$/m);
  });

  it('tests and typechecks the wake-up Worker without deploying it', () => {
    const block = jobBlock(ci, 'wakeup');
    assert.match(block, /pnpm exec nx test wakeup/);
    assert.match(block, /pnpm exec nx typecheck wakeup/);
    assert.ok(block.includes('apps/wakeup'), 'the Wrangler validation runs in the Worker package');
    for (const line of block.split('\n').filter((entry) => entry.includes('wrangler'))) {
      assert.ok(/deploy --dry-run/.test(line), `the Worker job may only dry-run a deploy, not run one: ${line.trim()}`);
    }
  });

  it('keeps the unconditional required contexts out of path gating', () => {
    for (const job of ['review-workflows', 'secrets-hygiene', 'mcp', 'web']) {
      const block = jobBlock(ci, job);
      assert.ok(!block.includes('ci-change-detection'), job);
    }
  });

  it('fails the UI coverage gate when UI files changed but cypress was skipped', () => {
    const block = jobBlock(ci, 'ui-coverage-gates');
    assert.match(block, /needs: \[web, cypress, ui-mutation\]/);
    assert.ok(block.includes('NEEDS_CYPRESS_RESULT: ${{ needs.cypress.result }}'));
    assert.match(block, /-n "\$\{STEPS_DETECT_OUTPUTS_FILES\}" && "\$\{NEEDS_CYPRESS_RESULT\}" == "skipped"/);
    assert.ok(block.includes('UI files changed but the cypress job was skipped'));
  });

  it('does not fail ui-coverage-gates when the PR comment cannot be posted', () => {
    const gates = jobBlock(ci, 'ui-coverage-gates');
    const comment = steps(gates).find((step) => step.includes('Post/update PR comment'));
    assert.notEqual(comment, undefined);
    assert.match(comment, /continue-on-error: true/);
    const fail = steps(gates).find((step) => step.includes('Fail on gate violations'));
    assert.notEqual(fail, undefined);
    assert.ok(!fail.includes('continue-on-error'), 'the gate verdict step must still fail the job');
    assert.ok(fail.includes('STEPS_EVALUATE_OUTPUTS_GATES_EXIT'));
  });

  it('falls back to the job summary when the review comment cannot be posted', () => {
    const review = workflows.find((workflow) => workflow.file === 'opencode-review.yml').text;
    const job = jobBlock(review, 'review');
    const post = steps(job).find((step) => step.includes('Post review as a new PR comment'));
    assert.notEqual(post, undefined);
    assert.ok(post.includes('GITHUB_STEP_SUMMARY'), 'fork PR tokens cannot post comments, so the verdict needs a summary fallback');
    const fail = steps(job).find((step) => step.includes('Fail job on mechanical check failure'));
    assert.notEqual(fail, undefined);
    assert.ok(!fail.includes('continue-on-error'), 'the mechanical verdict step must still fail the job');
  });

  it('starts Stryker at minute zero and keeps ui-coverage-gates as the aggregator', () => {
    const mutation = jobBlock(ci, 'ui-mutation');
    assert.ok(!mutation.includes('needs:'), 'ui-mutation must not wait for web or cypress');
    assert.ok(mutation.includes('Run Stryker on changed UI files'));
    assert.ok(mutation.includes('stryker-inc-ui-gates-pr-'));
    const gates = jobBlock(ci, 'ui-coverage-gates');
    assert.ok(!gates.includes('stryker run'), 'the aggregator must not run Stryker serially');
    assert.ok(gates.includes('NEEDS_UI_MUTATION_RESULT: ${{ needs.ui-mutation.result }}'));
    assert.ok(gates.includes('coverage-mutation'));
  });

  it('keeps contents write out of the pull-request-controlled CI workflow', () => {
    assert.ok(!ci.includes('contents: write'), 'ci.yml runs from the PR merge commit, so its token must not write contents');
    assert.ok(!ci.includes('publish-cypress-screenshots'), 'the screenshot publisher must not be a ci.yml job');
  });

  it('runs the screenshot publisher from a workflow_run workflow on the default branch', () => {
    const publisher = workflows.find((workflow) => workflow.file === 'cypress-screenshots.yml');
    assert.notEqual(publisher, undefined, 'cypress-screenshots.yml workflow missing');
    assert.match(publisher.text, /workflow_run:\n {4}workflows: \[CI\]\n {4}types: \[completed\]/);
    assert.match(publisher.text, /^concurrency:\n {2}group: cypress-screenshots\n {2}cancel-in-progress: false\n {2}queue: max$/m, 'publishers from different PRs share the ui-diff-assets branch, so they must serialize globally and queue instead of cancelling each other');
    assert.match(publisher.text, /^ {4}timeout-minutes: 20$/m, 'conflict backoff (up to 120s per gallery) plus artifact downloads and uploads need more than the old 10-minute budget, or the job dies before writing the fallback section');
    const block = jobBlock(publisher.text, 'publish-cypress-screenshots');
    assert.match(block, /^ {4}permissions:\n(?: {6}#.*\n)* {6}actions: read\n {6}contents: write\n(?: {6}#.*\n)* {6}pull-requests: write\n/m);
    assert.ok(!block.includes('issues: write'), 'PR body edits need pull-requests: write; issues: write returns 403');
    assert.ok(!block.includes('ref:'), 'the publisher must check out the default branch, never PR code');
    assert.match(block, /node \.github\/scripts\/cypress-ui-screenshots\/comment\.mjs/);
  });

  it('uploads cypress coverage from the job the UI coverage gate waits for', () => {
    const cypress = jobBlock(ci, 'cypress');
    const upload = /- name: Upload Cypress coverage for UI gates\n([\s\S]*?)(?=\n {6}- name:|\s*$)/.exec(cypress);
    assert.notEqual(upload, null, 'the cypress job must upload coverage for the UI gates');
    assert.ok(upload[1].includes('if: always()'), 'a failed cypress run must still upload its coverage');
    assert.ok(upload[1].includes('name: coverage-cypress'), 'the cypress job must upload coverage-cypress');
    assert.ok(upload[1].includes('path: apps/web/coverage/lcov.info'), 'the upload must carry the cypress lcov report');
    const publisher = workflows.find((workflow) => workflow.file === 'cypress-screenshots.yml');
    assert.notEqual(publisher, undefined, 'cypress-screenshots.yml workflow missing');
    assert.ok(!jobBlock(publisher.text, 'publish-cypress-screenshots').includes('coverage-cypress'), 'the publisher runs after CI completes, so the gate cannot wait for it');
    const gate = jobBlock(ci, 'ui-coverage-gates');
    assert.match(gate, /needs: \[[^\]]*\bcypress\b[^\]]*\]/, 'the gate must wait for the job that uploads coverage-cypress');
    assert.ok(gate.includes('-n coverage-cypress'), 'the gate must download coverage-cypress');
  });

  it('carries forward the codecov flag of every path-gated job so a skipped upload is not a coverage drop', () => {
    const codecov = readFileSync(path.join(REPOSITORY_ROOT, 'codecov.yml'), 'utf8');
    for (const job of ['cypress']) {
      const flag = /flags: (\w+)/.exec(jobBlock(ci, job));
      assert.notEqual(flag, null, job);
      assert.ok(codecov.includes(`  ${flag[1]}:\n    carryforward: true`), flag[1]);
    }
  });
});
