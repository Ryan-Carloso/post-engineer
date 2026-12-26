import { z } from 'zod';

export const PROMPT_REF_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PROMPT_REF_MAX_LENGTH = 200;
const SLUG_MAX_LENGTH = 64;
const PROMPT_REF_MESSAGE =
  'promptRef must be official:<slug>@sha256:<64hex>, local:<slug>@sha256:<64hex> or legacy:<uuid>';

type PromptRefKind = 'official' | 'local' | 'legacy';

interface ParsedPromptRef {
  kind: PromptRefKind;
  slug: string | null;
  hash: string | null;
  legacyVersionId: string | null;
}

const FULL_SHA256_HEX = /^[0-9a-f]{64}$/;

export function buildPromptRef(kind: 'official' | 'local', slug: string, sha256Hex: string): string {
  if (slug.length > SLUG_MAX_LENGTH || !PROMPT_REF_SLUG_PATTERN.test(slug)) {
    throw new Error('prompt ref slug must be lowercase letters, digits and single hyphens, up to 64 characters.');
  }
  const hash = sha256Hex.toLowerCase();
  if (!FULL_SHA256_HEX.test(hash)) throw new Error('prompt ref hash must be 64 hex characters.');
  return `${kind}:${slug}@sha256:${hash}`;
}

export function buildLegacyPromptRef(versionId: string): string {
  return `legacy:${versionId.toLowerCase()}`;
}

export function parsePromptRef(value: string): ParsedPromptRef | null {
  if (value.length === 0 || value.length > PROMPT_REF_MAX_LENGTH) return null;
  if (value.startsWith('legacy:')) {
    const id = value.slice('legacy:'.length);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
    return { kind: 'legacy', slug: null, hash: null, legacyVersionId: id.toLowerCase() };
  }
  const separator = value.indexOf(':');
  const at = value.lastIndexOf('@sha256:');
  if (separator === -1 || at === -1 || at <= separator) return null;
  const kind = value.slice(0, separator);
  if (kind !== 'official' && kind !== 'local') return null;
  const slug = value.slice(separator + 1, at);
  const hash = value.slice(at + '@sha256:'.length);
  if (slug.length > SLUG_MAX_LENGTH || !PROMPT_REF_SLUG_PATTERN.test(slug)) return null;
  if (!FULL_SHA256_HEX.test(hash)) return null;
  return { kind, slug, hash, legacyVersionId: null };
}

const PROMPT_REF_PREFIX = /^(?:official|local|legacy):/;

export const PromptRefSchema = z
  .string()
  .min(1)
  .max(PROMPT_REF_MAX_LENGTH)
  .regex(PROMPT_REF_PREFIX, PROMPT_REF_MESSAGE)
  .refine((value) => parsePromptRef(value) !== null, { message: PROMPT_REF_MESSAGE });
