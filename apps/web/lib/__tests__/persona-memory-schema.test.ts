import { describe, expect, it } from 'vitest';
import {
  AddPersonaMemoryBodySchema,
  ListPersonaMemoriesQuerySchema,
  PERSONA_MEMORY_CONTENT_MAX_LENGTH,
  PERSONA_MEMORY_KINDS,
  PERSONA_MEMORY_LIST_MAX_LIMIT,
  PERSONA_MEMORY_SOURCE_MAX_LENGTH,
  UpdatePersonaMemoryBodySchema,
  firstIssue,
} from '@/lib/contracts/persona-memory';

const PERSONA_ID = '11111111-1111-4111-8111-111111111111';

describe('persona memory contract', () => {
  it('knows the three kinds', () => {
    expect(PERSONA_MEMORY_KINDS).toEqual(['learning', 'decision', 'note']);
  });

  it('trims content and keeps line breaks', () => {
    const parsed = AddPersonaMemoryBodySchema.parse({ personaId: PERSONA_ID, kind: 'note', content: '  first\nsecond  ' });
    expect(parsed.content).toBe('first\nsecond');
  });

  it('accepts the limits exactly and rejects one more', () => {
    const base = { personaId: PERSONA_ID, kind: 'learning' as const };
    expect(AddPersonaMemoryBodySchema.safeParse({ ...base, content: 'x'.repeat(PERSONA_MEMORY_CONTENT_MAX_LENGTH) }).success).toBe(true);
    expect(AddPersonaMemoryBodySchema.safeParse({ ...base, content: 'x'.repeat(PERSONA_MEMORY_CONTENT_MAX_LENGTH + 1) }).success).toBe(false);
    expect(AddPersonaMemoryBodySchema.safeParse({ ...base, content: 'x', source: 's'.repeat(PERSONA_MEMORY_SOURCE_MAX_LENGTH) }).success).toBe(true);
    expect(AddPersonaMemoryBodySchema.safeParse({ ...base, content: 'x', source: 's'.repeat(PERSONA_MEMORY_SOURCE_MAX_LENGTH + 1) }).success).toBe(false);
  });

  it('rejects control characters, a multi-line source and unknown keys', () => {
    const base = { personaId: PERSONA_ID, kind: 'note' as const };
    expect(AddPersonaMemoryBodySchema.safeParse({ ...base, content: 'a\u0000b' }).success).toBe(false);
    expect(AddPersonaMemoryBodySchema.safeParse({ ...base, content: 'a', source: 'a\nb' }).success).toBe(false);
    expect(AddPersonaMemoryBodySchema.safeParse({ ...base, content: 'a', mood: 'x' }).success).toBe(false);
  });

  it('needs at least one change on update', () => {
    const empty = UpdatePersonaMemoryBodySchema.safeParse({});
    expect(empty.success).toBe(false);
    if (!empty.success) expect(firstIssue(empty.error, '')).toBe(': send at least one of kind, content or pinned');
    expect(UpdatePersonaMemoryBodySchema.safeParse({ pinned: false }).success).toBe(true);
  });

  it('coerces the list limit from the query string and bounds it', () => {
    expect(ListPersonaMemoriesQuerySchema.parse({ personaId: PERSONA_ID, limit: '7' }).limit).toBe(7);
    expect(ListPersonaMemoriesQuerySchema.safeParse({ personaId: PERSONA_ID, limit: String(PERSONA_MEMORY_LIST_MAX_LIMIT + 1) }).success).toBe(false);
  });

  it('names the failing path in the first issue', () => {
    const parsed = AddPersonaMemoryBodySchema.safeParse({ personaId: PERSONA_ID, kind: 'note', content: '' });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(firstIssue(parsed.error, 'body')).toMatch(/^body\.content: /);
  });
});
