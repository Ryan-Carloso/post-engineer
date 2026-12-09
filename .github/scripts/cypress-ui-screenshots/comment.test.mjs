import { describe, it } from 'node:test';
import { crc32 } from 'node:zlib';
import assert from 'node:assert/strict';

import { buildMissingSection, buildSection, hasUiChanges, mergeScreenshotSection, selectChangedPairs, selectScreenshotArtifact, validateScreenshotBytes } from './comment.mjs';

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

describe('selectChangedPairs', () => {
  it('keeps only screenshots whose bytes changed between base and head', () => {
    const pairs = selectChangedPairs(
      [entry('posts/a.png', 1000, 'aaa'), entry('posts/b.png', 1000, 'bbb')],
      [entry('posts/a.png', 3000, 'ccc'), entry('posts/b.png', 1000, 'bbb')],
    );
    assert.deepEqual(pairs.map((pair) => pair.path), ['posts/a.png']);
    assert.equal(pairs[0].before.sha256, 'aaa');
    assert.equal(pairs[0].after.sha256, 'ccc');
  });

  it('ignores screenshots that exist on only one side', () => {
    const pairs = selectChangedPairs([entry('only-before.png', 10, 'a')], [entry('only-after.png', 10, 'b')]);
    assert.deepEqual(pairs, []);
  });

  it('orders by how much the screenshot changed and caps the gallery', () => {
    const pairs = selectChangedPairs(
      [entry('small.png', 1000, 'a'), entry('big.png', 1000, 'b')],
      [entry('small.png', 1010, 'c'), entry('big.png', 5000, 'd')],
      1,
    );
    assert.deepEqual(pairs.map((pair) => pair.path), ['big.png']);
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
  const base = {
    repository: 'owner/repo',
    baseRef: 'main',
    baseSha: 'a'.repeat(40),
    headSha: 'b'.repeat(40),
    headRunId: 1,
    headArtifact: { id: 2 },
  };
  const baseArtifact = { runId: 3, artifact: { id: 4 } };

  it('says the base has no artifact instead of claiming nothing changed', () => {
    const section = buildSection({ ...base, baseArtifact: null, gallery: [], uiChanged: true });
    assert.match(section, /Sem artefato de screenshots na base/);
    assert.doesNotMatch(section, /Nenhuma captura em comum mudou/);
  });

  it('skips the comparison when the PR has no UI changes', () => {
    const section = buildSection({ ...base, baseArtifact, gallery: [], uiChanged: false });
    assert.match(section, /não altera arquivos de UI/);
  });

  it('keeps the ZIP links when publishing the images fails', () => {
    const section = buildSection({ ...base, baseArtifact, gallery: [], uiChanged: true, publishFailed: true });
    assert.match(section, /Não foi possível publicar as imagens/);
    assert.match(section, /Download after screenshots/);
  });

  it('renders the gallery and escapes labels that could break the table', () => {
    const section = buildSection({
      ...base,
      baseArtifact,
      uiChanged: true,
      gallery: [{ label: 'a|b<c>', beforeUrl: 'https://example.test/b.png', afterUrl: 'https://example.test/a.png' }],
    });
    assert.match(section, /Telas que mudaram \(1\)/);
    assert.ok(section.includes('| a b c  | <img'));
    assert.ok(!section.includes('<c>'));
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
