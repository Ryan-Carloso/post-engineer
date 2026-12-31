import { describe, it } from 'node:test';
import { crc32 } from 'node:zlib';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { buildGalleryWithFallback, cypressRan, fetchCurrentPullRequest, findBaseArtifact, workflowRunContext, buildMissingSection, buildSection, ensureAssetsBranch, hasUiChanges, mergeScreenshotSection, publishImage, removeLegacyComment, request, selectScreenshotArtifact, upsertPullRequestBody, validateScreenshotBytes } from './comment.mjs';

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const chunk = (type, data) => {
  const header = Buffer.alloc(4);
  header.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([header, body, crc]);
};

const ihdr = () => {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(1, 0);
  data.writeUInt32BE(1, 4);
  data[8] = 8;
  data[9] = 6;
  return chunk('IHDR', data);
};

const entry = (path, bytes, sha256) => ({ path, bytes, sha256 });

describe('selectScreenshotArtifact', () => {
  it('matches the screenshots of a pull request run even though the artifact carries the merge commit', () => {
    const picked = selectScreenshotArtifact([
      { id: 1, name: 'coverage-vitest', expired: false, created_at: '2026-12-08T16:00:00Z' },
      { id: 2, name: 'cypress-ui-screenshots-acf9274b3596f59a12c781585db2251ccfe1e8a1', expired: false, created_at: '2026-12-08T16:10:00Z' },
    ]);
    assert.equal(picked?.id, 2);
  });

  it('returns null when the run has no screenshots or they expired', () => {
    assert.equal(selectScreenshotArtifact([]), null);
    assert.equal(selectScreenshotArtifact([{ id: 1, name: 'cypress-ui-screenshots-acf9274', expired: true }]), null);
    assert.equal(selectScreenshotArtifact([{ id: 1, name: 'cypress-ui-screenshots', expired: false }]), null);
  });

  it('takes the newest screenshot artifact when a run was repeated', () => {
    const picked = selectScreenshotArtifact([
      { id: 1, name: 'cypress-ui-screenshots-old', expired: false, created_at: '2026-12-08T10:00:00Z' },
      { id: 2, name: 'cypress-ui-screenshots-new', expired: false, created_at: '2026-12-08T12:00:00Z' },
    ]);
    assert.equal(picked?.id, 2);
  });
});

describe('mergeScreenshotSection', () => {
  const section = '<!-- cypress-ui-screenshots:start -->\n### Screenshots\n<!-- cypress-ui-screenshots:end -->';

  it('appends the section to the description and keeps it idempotent', () => {
    const once = mergeScreenshotSection('Corpo do PR', section);
    const twice = mergeScreenshotSection(once, section);
    assert.equal(once, 'Corpo do PR\n\n' + section);
    assert.equal(twice, once);
  });

  it('replaces a stale section without touching the author text', () => {
    const stale = 'Intro\n\n<!-- cypress-ui-screenshots:start -->\nold\n<!-- cypress-ui-screenshots:end -->\n\nFim';
    assert.equal(mergeScreenshotSection(stale, section), 'Intro\n\nFim\n\n' + section);
  });

  it('handles an empty description', () => {
    assert.equal(mergeScreenshotSection('', section), section);
  });
});

describe('hasUiChanges', () => {
  it('detects product UI files', () => {
    assert.equal(hasUiChanges(['apps/web/components/ui/page-header.tsx']), true);
    assert.equal(hasUiChanges(['apps/web/app/(main)/posts/page.tsx']), true);
    assert.equal(hasUiChanges(['apps/web/lib/schedule-range.ts']), true);
    assert.equal(hasUiChanges(['shared/contracts/providers.ts']), true);
  });

  it('ignores CI, tests, cypress specs and package metadata', () => {
    assert.equal(hasUiChanges(['.github/workflows/ci.yml']), false);
    assert.equal(hasUiChanges(['apps/web/__tests__/cypress.config.test.ts']), false);
    assert.equal(hasUiChanges(['apps/web/cypress/e2e/posts-create.cy.ts']), false);
    assert.equal(hasUiChanges(['apps/web/lib/__tests__/ui-diff-config.test.ts']), false);
    assert.equal(hasUiChanges(['apps/web/package.json']), false);
    assert.equal(hasUiChanges([]), false);
  });
});

describe('buildSection', () => {
  const baseArtifact = { runId: 3, artifact: { id: 4 } };
  const gallery = [{ label: 'login: tela', beforeUrl: 'https://example.test/b.png', afterUrl: 'https://example.test/a.png' }];
  const states = [
    { baseArtifact: null, gallery: [], uiChanged: true },
    { baseArtifact, gallery: [], uiChanged: false },
    { baseArtifact, gallery: [], uiChanged: true, publishFailed: true },
    { baseArtifact, gallery: [], uiChanged: true },
    { baseArtifact, gallery, uiChanged: true },
  ];

  it('never links downloads in any state', () => {
    for (const state of states) {
      const section = buildSection(state);
      assert.doesNotMatch(section, /Download|ZIP|artifacts\//);
    }
  });

  it('says the base has no captures instead of claiming nothing changed', () => {
    const section = buildSection({ baseArtifact: null, gallery: [], uiChanged: true });
    assert.match(section, /Sem capturas da base para comparar/);
    assert.doesNotMatch(section, /Nenhuma tela mudou/);
  });

  it('skips the comparison when the PR has no UI changes', () => {
    const section = buildSection({ baseArtifact, gallery: [], uiChanged: false });
    assert.match(section, /não altera arquivos de UI/);
  });

  it('reports a publish failure in one short line', () => {
    const section = buildSection({ baseArtifact, gallery: [], uiChanged: true, publishFailed: true });
    assert.match(section, /Não foi possível publicar as imagens/);
  });

  it('says no screen changed when the gallery is empty', () => {
    const section = buildSection({ baseArtifact, gallery: [], uiChanged: true });
    assert.match(section, /Nenhuma tela mudou/);
  });

  it('renders only the changed screens and escapes labels that could break the table', () => {
    const section = buildSection({
      baseArtifact,
      uiChanged: true,
      gallery: [{ label: 'a|b<c>', beforeUrl: 'https://example.test/b.png', afterUrl: 'https://example.test/a.png' }],
    });
    assert.match(section, /Telas que mudaram \(1\)/);
    assert.ok(section.includes('| a b c  | <img'));
    assert.ok(!section.includes('<c>'));
  });

  it('renders every changed screen in the gallery table', () => {
    const section = buildSection({
      baseArtifact,
      uiChanged: true,
      gallery: [
        { label: 'login: tela', beforeUrl: 'https://example.test/1b.png', afterUrl: 'https://example.test/1a.png' },
        { label: 'posts: lista', beforeUrl: 'https://example.test/2b.png', afterUrl: 'https://example.test/2a.png' },
      ],
    });
    assert.match(section, /Telas que mudaram \(2\)/);
    assert.ok(section.includes('https://example.test/1b.png'));
    assert.ok(section.includes('https://example.test/2a.png'));
  });

  it('keeps the section markers around the gallery', () => {
    const section = buildSection({ baseArtifact, gallery, uiChanged: true });
    assert.ok(section.startsWith('<!-- cypress-ui-screenshots:start -->'));
    assert.ok(section.endsWith('<!-- cypress-ui-screenshots:end -->'));
  });

  it('shows no version table above the gallery', () => {
    const section = buildSection({ baseArtifact, gallery, uiChanged: true });
    assert.doesNotMatch(section, /\| Version \|/);
    assert.doesNotMatch(section, /Before —/);
  });
});

describe('validateScreenshotBytes', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

  it('accepts a real PNG', () => {
    assert.equal(validateScreenshotBytes(png), png);
  });

  it('rejects bytes that are not a PNG', () => {
    assert.throws(() => validateScreenshotBytes(Buffer.from('<script>'.repeat(20))), /not a PNG/);
  });

  it('rejects a PNG with trailing data', () => {
    assert.throws(() => validateScreenshotBytes(Buffer.concat([png, Buffer.from('arbitrary payload')])), /trailing data/);
  });

  it('rejects a PNG whose chunk checksum does not match', () => {
    const corrupted = Buffer.from(png);
    const idat = corrupted.indexOf(Buffer.from('IDAT', 'latin1'));
    corrupted[idat + 6] = corrupted[idat + 6] ^ 0xff;
    assert.throws(() => validateScreenshotBytes(corrupted), /bad checksum/);
  });

  it('rejects a truncated PNG', () => {
    assert.throws(() => validateScreenshotBytes(png.subarray(0, png.length - 6)), /truncated|IEND/);
  });

  it('rejects ancillary chunks that could carry arbitrary text', () => {
    const crafted = Buffer.concat([
      pngSignature,
      ihdr(),
      chunk('tEXt', Buffer.from('comment\0payload')),
      chunk('IDAT', Buffer.from([0x78, 0x9c, 0x03])),
      chunk('IEND', Buffer.alloc(0)),
    ]);
    assert.throws(() => validateScreenshotBytes(crafted), /unexpected chunk tEXt/);
  });

  it('rejects fixed-size chunks with a payload appended', () => {
    const crafted = Buffer.concat([
      pngSignature,
      ihdr(),
      chunk('gAMA', Buffer.from([0, 0, 0, 1, 0x41])),
      chunk('IDAT', Buffer.from([0x78, 0x9c, 0x03])),
      chunk('IEND', Buffer.alloc(0)),
    ]);
    assert.throws(() => validateScreenshotBytes(crafted), /gAMA with an unexpected length/);
  });

  it('rejects oversized palette transparency data', () => {
    const crafted = Buffer.concat([
      pngSignature,
      ihdr(),
      chunk('tRNS', Buffer.alloc(300)),
      chunk('IDAT', Buffer.from([0x78, 0x9c, 0x03])),
      chunk('IEND', Buffer.alloc(0)),
    ]);
    assert.throws(() => validateScreenshotBytes(crafted), /tRNS larger than allowed/);
  });

  it('rejects screenshots larger than the limit', () => {
    const oversized = Buffer.concat([png, Buffer.alloc(10 * 1024 * 1024)]);
    assert.throws(() => validateScreenshotBytes(oversized), /Rejected screenshot/);
  });
});

describe('buildMissingSection', () => {
  it('names the head sha so a stale comparison cannot pass as current', () => {
    const section = buildMissingSection('a'.repeat(40));
    assert.match(section, /Sem artefato de screenshots para o head `aaaaaaa`/);
    assert.ok(section.startsWith('<!-- cypress-ui-screenshots:start -->'));
    assert.ok(section.endsWith('<!-- cypress-ui-screenshots:end -->'));
  });
});

describe('publishImage', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

  const withScreenshot = async (run) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'publish-image-test-'));
    try {
      const file = path.join(dir, 'shot.png');
      await writeFile(file, png);
      return await run(file);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };

  it('retries a failed upload and returns the raw URL', async () => {
    await withScreenshot(async (file) => {
      let puts = 0;
      const api = async (url, options = {}) => {
        if (options.method === 'PUT') {
          puts += 1;
          if (puts === 1) throw new Error('GitHub API PUT failed with 409: conflict');
          return {};
        }
        return null;
      };
      const url = await publishImage(api, 'owner/repo', 'cypress-screenshots/abc/0-before.png', file, 'a'.repeat(40), { sleep: async () => {}, random: () => 0 });
      assert.equal(puts, 2);
      assert.equal(url, 'https://raw.githubusercontent.com/owner/repo/ui-diff-assets/cypress-screenshots/abc/0-before.png');
    });
  });

  it('backs off with jitter and re-reads the existing sha after a 409 branch-tip conflict', async () => {
    await withScreenshot(async (file) => {
      const delays = [];
      const putBodies = [];
      let puts = 0;
      let gets = 0;
      const api = async (url, options = {}) => {
        if (options.method === 'PUT') {
          puts += 1;
          putBodies.push(JSON.parse(options.body));
          if (puts < 3) throw new Error('GitHub API PUT failed with 409: ui-diff-assets is at 2b58f4f but expected 6b1db6e');
          return {};
        }
        gets += 1;
        return gets === 1 ? null : { sha: `existing-${gets}` };
      };
      const url = await publishImage(api, 'owner/repo', 'cypress-screenshots/abc/1-after.png', file, 'a'.repeat(40), {
        sleep: async (ms) => { delays.push(ms); },
        random: () => 0.5,
      });
      assert.equal(puts, 3);
      assert.equal(gets, 3);
      assert.deepEqual(delays, [1500, 2500]);
      assert.equal(putBodies[0].sha, undefined);
      assert.equal(putBodies[1].sha, 'existing-2');
      assert.equal(putBodies[2].sha, 'existing-3');
      assert.equal(url, 'https://raw.githubusercontent.com/owner/repo/ui-diff-assets/cypress-screenshots/abc/1-after.png');
    });
  });

  it('detects a conflict from error.status alone, without 409 in the message', async () => {
    await withScreenshot(async (file) => {
      const delays = [];
      let puts = 0;
      const api = async (url, options = {}) => {
        if (options.method === 'PUT') {
          puts += 1;
          if (puts < 3) throw Object.assign(new Error('branch tip moved'), { status: 409 });
          return {};
        }
        return null;
      };
      await publishImage(api, 'owner/repo', 'cypress-screenshots/abc/5-after.png', file, 'a'.repeat(40), {
        sleep: async (ms) => { delays.push(ms); },
        random: () => 0,
      });
      assert.equal(puts, 3);
      assert.deepEqual(delays, [1000, 2000]);
    });
  });

  it('keeps separate retry budgets for conflicts and other errors', async () => {
    await withScreenshot(async (file) => {
      const delays = [];
      const failures = [409, 409, 500, 500];
      let puts = 0;
      const api = async (url, options = {}) => {
        if (options.method === 'PUT') {
          puts += 1;
          const status = failures[puts - 1];
          if (status !== undefined) throw new Error(`GitHub API PUT failed with ${status}: boom`);
          return {};
        }
        return null;
      };
      const url = await publishImage(api, 'owner/repo', 'cypress-screenshots/abc/3-after.png', file, 'a'.repeat(40), {
        sleep: async (ms) => { delays.push(ms); },
        random: () => 0,
      });
      assert.equal(puts, 5);
      assert.deepEqual(delays, [1000, 2000]);
      assert.equal(url, 'https://raw.githubusercontent.com/owner/repo/ui-diff-assets/cypress-screenshots/abc/3-after.png');
    });
  });

  it('stops backing off when the shared gallery backoff budget is spent', async () => {
    await withScreenshot(async (file) => {
      const delays = [];
      const backoffBudget = { remainingMs: 2500 };
      let puts = 0;
      const api = async (url, options = {}) => {
        if (options.method === 'PUT') {
          puts += 1;
          throw new Error('GitHub API PUT failed with 409: ui-diff-assets moved again');
        }
        return null;
      };
      await assert.rejects(
        publishImage(api, 'owner/repo', 'cypress-screenshots/abc/4-after.png', file, 'a'.repeat(40), {
          sleep: async (ms) => { delays.push(ms); },
          random: () => 0,
          backoffBudget,
        }),
        /409/,
      );
      assert.equal(puts, 2);
      assert.deepEqual(delays, [1000]);
      assert.equal(backoffBudget.remainingMs, 1500);
    });
  });

  it('gives up after repeated 409 conflicts so the gallery falls back to a section without images', async () => {
    await withScreenshot(async (file) => {
      const delays = [];
      let puts = 0;
      const api = async (url, options = {}) => {
        if (options.method === 'PUT') {
          puts += 1;
          throw new Error('GitHub API PUT failed with 409: ui-diff-assets moved again');
        }
        return null;
      };
      const result = await buildGalleryWithFallback(true, () =>
        publishImage(api, 'owner/repo', 'cypress-screenshots/abc/2-after.png', file, 'a'.repeat(40), {
          sleep: async (ms) => { delays.push(ms); },
          random: () => 0,
        }),
      );
      assert.deepEqual(result, { gallery: [], publishFailed: true });
      assert.equal(puts, 6);
      assert.deepEqual(delays, [1000, 2000, 4000, 8000, 15000]);
    });
  });

  it('rejects after three failed uploads', async () => {
    await withScreenshot(async (file) => {
      let puts = 0;
      const api = async (url, options = {}) => {
        if (options.method === 'PUT') {
          puts += 1;
          throw new Error('GitHub API PUT failed with 500: boom');
        }
        return null;
      };
      await assert.rejects(publishImage(api, 'owner/repo', 'cypress-screenshots/abc/0-after.png', file, 'a'.repeat(40), { sleep: async () => {}, random: () => 0 }), /500/);
      assert.equal(puts, 3);
    });
  });
});

describe('buildGalleryWithFallback', () => {
  it('marks publishFailed when building the gallery throws', async () => {
    const result = await buildGalleryWithFallback(true, async () => {
      throw new Error('publish exploded');
    });
    assert.deepEqual(result, { gallery: [], publishFailed: true });
  });

  it('returns the gallery when publishing succeeds', async () => {
    const gallery = [{ label: 'x', beforeUrl: 'https://example.test/b.png', afterUrl: 'https://example.test/a.png' }];
    const result = await buildGalleryWithFallback(true, async () => gallery);
    assert.deepEqual(result, { gallery, publishFailed: false });
  });

  it('does not build a gallery without UI changes', async () => {
    let called = false;
    const result = await buildGalleryWithFallback(false, async () => {
      called = true;
      return [];
    });
    assert.equal(called, false);
    assert.deepEqual(result, { gallery: [], publishFailed: false });
  });
});

describe('ensureAssetsBranch', () => {
  it('does nothing when the assets branch already exists', async () => {
    const calls = [];
    const api = async (url, options = {}) => {
      calls.push([url, options.method ?? 'GET']);
      return { object: { sha: 'abc' } };
    };
    await ensureAssetsBranch(api, 'owner/repo');
    assert.deepEqual(calls, [['/repos/owner/repo/git/ref/heads/ui-diff-assets', 'GET']]);
  });

  it('creates the assets branch from the default branch when missing', async () => {
    const calls = [];
    const api = async (url, options = {}) => {
      calls.push([url, options.method ?? 'GET', options.body]);
      if (url.endsWith('/git/ref/heads/ui-diff-assets')) return null;
      if (url === '/repos/owner/repo') return { default_branch: 'main' };
      if (url.endsWith('/git/ref/heads/main')) return { object: { sha: 'deadbeef' } };
      return {};
    };
    await ensureAssetsBranch(api, 'owner/repo');
    const create = calls.find(([, method]) => method === 'POST');
    assert.equal(create[0], '/repos/owner/repo/git/refs');
    assert.deepEqual(JSON.parse(create[2]), { ref: 'refs/heads/ui-diff-assets', sha: 'deadbeef' });
  });
});

describe('upsertPullRequestBody', () => {
  const section = '<!-- cypress-ui-screenshots:start -->\n### Screenshots\n<!-- cypress-ui-screenshots:end -->';

  it('patches the merged body when it did not change meanwhile', async () => {
    const patches = [];
    const api = async (url, options = {}) => {
      if (options.method === 'PATCH') {
        patches.push(JSON.parse(options.body).body);
        return {};
      }
      return { body: 'Corpo do autor' };
    };
    await upsertPullRequestBody(api, 'owner/repo', 967, section);
    assert.deepEqual(patches, ['Corpo do autor\n\n' + section]);
  });

  it('skips the patch when the author edited the body meanwhile', async () => {
    const bodies = ['Corpo do autor', 'Corpo do autor editado durante o job'];
    let patches = 0;
    const api = async (url, options = {}) => {
      if (options.method === 'PATCH') {
        patches += 1;
        return {};
      }
      return { body: bodies.shift() };
    };
    await upsertPullRequestBody(api, 'owner/repo', 967, section);
    assert.equal(patches, 0);
  });

  it('does not patch when the section is already current', async () => {
    let calls = 0;
    const api = async () => {
      calls += 1;
      return { body: 'Corpo do autor\n\n' + section };
    };
    await upsertPullRequestBody(api, 'owner/repo', 967, section);
    assert.equal(calls, 1);
  });
});

describe('workflowRunContext', () => {
  const event = {
    workflow_run: {
      id: 42,
      event: 'pull_request',
      conclusion: 'failure',
      head_sha: 'b'.repeat(40),
      head_repository: { full_name: 'owner/repo' },
      pull_requests: [{ number: 967 }],
    },
  };

  it('resolves the pull request and triggering run', () => {
    assert.deepEqual(workflowRunContext(event, 'owner/repo'), {
      pullNumber: 967,
      headSha: 'b'.repeat(40),
      headRunId: 42,
    });
  });

  it('rejects fork, cancelled, non-pull-request and pull-request-less runs', () => {
    const variant = (patch) => ({ workflow_run: { ...event.workflow_run, ...patch } });
    assert.equal(workflowRunContext(variant({ head_repository: { full_name: 'fork/repo' } }), 'owner/repo'), null);
    assert.equal(workflowRunContext(variant({ conclusion: 'cancelled' }), 'owner/repo'), null);
    assert.equal(workflowRunContext(variant({ event: 'push' }), 'owner/repo'), null);
    assert.equal(workflowRunContext(variant({ pull_requests: [] }), 'owner/repo'), null);
    assert.equal(workflowRunContext({}, 'owner/repo'), null);
  });
});

describe('cypressRan', () => {
  it('is true only when the cypress job ran in the triggering run', async () => {
    const apiWith = (jobs) => async () => ({ jobs });
    assert.equal(await cypressRan(apiWith([{ name: 'cypress', conclusion: 'success' }]), 'owner/repo', 42), true);
    assert.equal(await cypressRan(apiWith([{ name: 'cypress', conclusion: 'failure' }]), 'owner/repo', 42), true);
    assert.equal(await cypressRan(apiWith([{ name: 'cypress', conclusion: 'skipped' }]), 'owner/repo', 42), false);
    assert.equal(await cypressRan(apiWith([{ name: 'web', conclusion: 'success' }]), 'owner/repo', 42), false);
  });
});

describe('fetchCurrentPullRequest', () => {
  it('returns the current base when the head still matches the triggering run', async () => {
    const api = async () => ({ head: { sha: 'b'.repeat(40) }, base: { sha: 'a'.repeat(40), ref: 'main' } });
    assert.deepEqual(await fetchCurrentPullRequest(api, 'owner/repo', 967, 'b'.repeat(40)), {
      baseSha: 'a'.repeat(40),
    });
  });

  it('returns null when a newer push moved the head', async () => {
    const api = async () => ({ head: { sha: 'c'.repeat(40) }, base: { sha: 'a'.repeat(40), ref: 'main' } });
    assert.equal(await fetchCurrentPullRequest(api, 'owner/repo', 967, 'b'.repeat(40)), null);
  });
});

describe('findBaseArtifact', () => {
  it('queries runs without the stale status filter and filters success client-side', async () => {
    const sha = 'a'.repeat(40);
    const urls = [];
    const api = async (url) => {
      urls.push(url);
      if (url.includes('/actions/workflows/ci.yml/runs')) {
        return {
          workflow_runs: [
            { id: 3, head_sha: sha, conclusion: null, status: 'in_progress', created_at: '2026-12-09T03:00:00Z' },
            { id: 2, head_sha: sha, conclusion: 'success', status: 'completed', created_at: '2026-12-09T02:00:00Z' },
            { id: 1, head_sha: 'b'.repeat(40), conclusion: 'success', status: 'completed', created_at: '2026-12-09T04:00:00Z' },
          ],
        };
      }
      if (url.includes('/actions/runs/2/artifacts')) {
        return { artifacts: [{ id: 9, name: `cypress-ui-screenshots-${sha}`, expired: false, created_at: '2026-12-09T02:10:00Z' }] };
      }
      throw new Error(`unexpected url ${url}`);
    };
    const found = await findBaseArtifact(api, 'owner/repo', sha);
    assert.equal(urls[0].includes('status='), false);
    assert.equal(found.runId, 2);
    assert.equal(found.artifact.id, 9);
  });

  it('returns null when no successful base run has a screenshot artifact', async () => {
    const sha = 'a'.repeat(40);
    const api = async (url) => {
      if (url.includes('/actions/workflows/ci.yml/runs')) {
        return { workflow_runs: [{ id: 2, head_sha: sha, conclusion: 'failure', created_at: '2026-12-09T02:00:00Z' }] };
      }
      throw new Error(`unexpected url ${url}`);
    };
    assert.equal(await findBaseArtifact(api, 'owner/repo', sha), null);
  });
});

describe('request', () => {
  it('attaches the HTTP status to the thrown error', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: false, status: 409, text: async () => 'branch tip moved' });
    try {
      await assert.rejects(
        request('https://api.example.test', 'token', '/repos/owner/repo/contents/x.png', { method: 'PUT' }),
        (error) => error.status === 409 && /failed with 409/.test(error.message),
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('returns null for a successful 204 response with an empty body', async () => {
    const originalFetch = globalThis.fetch;
    let jsonCalls = 0;
    globalThis.fetch = async () => ({
      ok: true,
      status: 204,
      text: async () => '',
      json: async () => {
        jsonCalls += 1;
        throw new SyntaxError('Unexpected end of JSON input');
      },
    });
    try {
      assert.equal(
        await request('https://api.example.test', 'token', '/repos/owner/repo/issues/comments/1', { method: 'DELETE' }),
        null,
      );
      assert.equal(jsonCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('returns null for an empty successful body and parses a JSON body', async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => '  ' });
      assert.equal(await request('https://api.example.test', 'token', '/repos/owner/repo/pulls/1'), null);
      globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => '{"id":7}' });
      assert.deepEqual(await request('https://api.example.test', 'token', '/repos/owner/repo/pulls/1'), { id: 7 });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('removeLegacyComment', () => {
  it('deletes only legacy comments written by github-actions[bot]', async () => {
    const legacyMarker = '<!-- cypress-ui-screenshots -->';
    const comments = [
      { id: 1, user: { login: 'github-actions[bot]', type: 'Bot' }, body: `${legacyMarker}\nold report` },
      { id: 2, user: { login: 'someone-else', type: 'User' }, body: `${legacyMarker}\nquoted by a person` },
      { id: 3, user: { login: 'dependabot[bot]', type: 'Bot' }, body: `${legacyMarker}\nposted by another bot` },
      { id: 4, user: { login: 'github-actions[bot]', type: 'Bot' }, body: 'no marker here' },
    ];
    const deleted = [];
    const api = async (url, options = {}) => {
      if (options.method === 'DELETE') {
        deleted.push(url);
        return null;
      }
      return comments;
    };

    await removeLegacyComment(api, 'owner/repo', 7);

    assert.deepEqual(deleted, ['/repos/owner/repo/issues/comments/1']);
  });
});
