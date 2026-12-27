import { describe, expect, it } from 'vitest';
import { OFFICIAL_SKILLS } from '@/lib/contracts/official-skills';
import { checkOfficialPromptRef, legacyPromptVersionId } from '@/lib/prompt-ref-check';
import { buildPromptRef, parsePromptRef, PromptRefSchema } from '@/lib/contracts/prompt-ref';

describe('checkOfficialPromptRef', () => {
  it('accepts a promptRef that matches a bundled official skill', () => {
    const skill = OFFICIAL_SKILLS[0];
    expect(skill).toBeDefined();
    expect(checkOfficialPromptRef(`official:${skill?.slug}@sha256:${skill?.hash}`)).toBeNull();
  });

  it('rejects an unknown official skill slug', () => {
    const problem = checkOfficialPromptRef(`official:not-a-skill@sha256:${'a'.repeat(64)}`);
    expect(problem?.message).toContain('Unknown official skill "not-a-skill"');
  });

  it('rejects an official promptRef whose hash differs from the bundled manifest', () => {
    const skill = OFFICIAL_SKILLS[0];
    const wrong = '0'.repeat(64) === skill?.hash ? '1'.repeat(64) : '0'.repeat(64);
    const problem = checkOfficialPromptRef(`official:${skill?.slug}@sha256:${wrong}`);
    expect(problem?.message).toContain('does not match the bundled official skill');
    expect(problem?.message).toContain(skill?.hash ?? 'missing');
  });

  it('leaves local, legacy and malformed refs to their own validators', () => {
    expect(checkOfficialPromptRef(`local:my-skill@sha256:${'a'.repeat(64)}`)).toBeNull();
    expect(checkOfficialPromptRef('legacy:44444444-4444-4444-8444-444444444444')).toBeNull();
    expect(checkOfficialPromptRef('not-a-ref')).toBeNull();
  });
});

describe('legacyPromptVersionId', () => {
  it('extracts the version UUID from a legacy ref only', () => {
    expect(legacyPromptVersionId('legacy:44444444-4444-4444-8444-444444444444')).toBe('44444444-4444-4444-8444-444444444444');
    expect(legacyPromptVersionId(`local:my-skill@sha256:${'a'.repeat(64)}`)).toBeNull();
    expect(legacyPromptVersionId(undefined)).toBeNull();
  });
});

describe('buildPromptRef validation', () => {
  it('rejects invalid slugs and hashes', () => {
    expect(() => buildPromptRef('local', 'Bad Slug', 'a'.repeat(64))).toThrow('prompt ref slug');
    expect(() => buildPromptRef('local', 'good-slug', 'not-a-hash')).toThrow('prompt ref hash');
    expect(buildPromptRef('local', 'good-slug', 'A'.repeat(64))).toBe(`local:good-slug@sha256:${'a'.repeat(64)}`);
  });
});

describe('prompt ref schema agreement', () => {
  const hash = 'a'.repeat(64);

  it('bounds local and official slugs to 64 characters like buildPromptRef and parsePromptRef', () => {
    const longest = `local:${'a'.repeat(64)}@sha256:${hash}`;
    const tooLong = `local:${'a'.repeat(65)}@sha256:${hash}`;
    expect(PromptRefSchema.safeParse(longest).success).toBe(true);
    expect(parsePromptRef(longest)).not.toBeNull();
    expect(PromptRefSchema.safeParse(tooLong).success).toBe(false);
    expect(parsePromptRef(tooLong)).toBeNull();
    expect(PromptRefSchema.safeParse(`official:${'a'.repeat(65)}@sha256:${hash}`).success).toBe(false);
  });

  it('accepts an uppercase legacy UUID and normalizes it', () => {
    const ref = 'legacy:AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE';
    expect(PromptRefSchema.safeParse(ref).success).toBe(true);
    expect(parsePromptRef(ref)).toEqual({
      kind: 'legacy',
      slug: null,
      hash: null,
      legacyVersionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    });
  });
});
