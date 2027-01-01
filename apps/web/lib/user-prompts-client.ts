import type { z } from 'zod';
import {
  DeleteUserPromptResponseSchema,
  GetPromptResponseSchema,
  GetPromptVersionResponseSchema,
  ListPromptVersionsResponseSchema,
  ListPromptsResponseSchema,
  PromptPersonasResponseSchema,
  RestorePromptVersionResponseSchema,
  legacyPromptKind,
  type PromptKind,
  type PromptSource,
  type PromptVisibility,
} from '@/lib/contracts/prompts';
import type { TranslationKey } from '@/lib/i18n';
import { notifyIfSessionExpired } from '@/lib/session-expiry';

export interface PromptCallFailure {
  success: false;
  status: number;
  code: string | null;
}

export type PromptCall<Body> = { success: true; body: Body } | PromptCallFailure;

export interface PromptDraft {
  title: string;
  prompt: string;
  kind: PromptKind;
  visibility: PromptVisibility;
}

export type PromptChanges = Partial<PromptDraft>;

const NETWORK_FAILURE: PromptCallFailure = { success: false, status: 0, code: null };

function normalizeKindEntry(entry: unknown): void {
  if (typeof entry === 'object' && entry !== null) {
    const target = entry as Record<string, unknown>;
    target.kind = legacyPromptKind(target.kind);
  }
}

function normalizeKinds(body: unknown): void {
  if (typeof body !== 'object' || body === null) return;
  const record = body as Record<string, unknown>;
  for (const key of ['prompts', 'versions'] as const) {
    const entries = record[key];
    if (Array.isArray(entries)) {
      for (const entry of entries) normalizeKindEntry(entry);
    }
  }
  normalizeKindEntry(record.prompt);
  normalizeKindEntry(record.version);
}

function codeOf(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('code' in body)) return null;
  return typeof body.code === 'string' ? body.code : null;
}

async function call<Schema extends z.ZodType>(
  path: string,
  schema: Schema,
  init?: { method: string; body?: unknown },
): Promise<PromptCall<z.output<Schema>>> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: init?.method ?? 'GET',
      headers: init?.body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    return NETWORK_FAILURE;
  }
  notifyIfSessionExpired(response);
  const parsed: unknown = await response.json().catch(() => null);
  if (!response.ok) return { success: false, status: response.status, code: codeOf(parsed) };
  normalizeKinds(parsed);
  const checked = schema.safeParse(parsed);
  if (!checked.success) return { success: false, status: response.status, code: null };
  return { success: true, body: checked.data };
}

const promptPath = (slug: string): string => `/api/prompts/${encodeURIComponent(slug)}`;

export interface PromptListOptions {
  source?: PromptSource;
  personaId?: string;
}

function promptListPath(kind: PromptKind | undefined, options: PromptListOptions): string {
  const params = new URLSearchParams();
  if (kind !== undefined) params.set('kind', kind);
  if (options.source !== undefined) params.set('source', options.source);
  if (options.personaId !== undefined) params.set('personaId', options.personaId);
  const query = params.toString();
  return query === '' ? '/api/prompts' : `/api/prompts?${query}`;
}

export const fetchPrompts = (
  kind?: PromptKind,
  options: PromptListOptions = {},
): Promise<PromptCall<z.output<typeof ListPromptsResponseSchema>>> =>
  call(promptListPath(kind, options), ListPromptsResponseSchema);

export const fetchPrompt = (slug: string): Promise<PromptCall<z.output<typeof GetPromptResponseSchema>>> =>
  call(promptPath(slug), GetPromptResponseSchema);

export const fetchPromptVersions = (
  slug: string,
  options: { before?: number } = {},
): Promise<PromptCall<z.output<typeof ListPromptVersionsResponseSchema>>> =>
  call(
    `${promptPath(slug)}/versions${options.before === undefined ? '' : `?before=${options.before}`}`,
    ListPromptVersionsResponseSchema,
  );

export const fetchPromptVersion = (
  slug: string,
  version: number,
): Promise<PromptCall<z.output<typeof GetPromptVersionResponseSchema>>> =>
  call(`${promptPath(slug)}/versions/${version}`, GetPromptVersionResponseSchema);

export const restorePromptVersion = (
  slug: string,
  version: number,
  expectedCurrentVersion: number,
): Promise<PromptCall<z.output<typeof RestorePromptVersionResponseSchema>>> =>
  call(`${promptPath(slug)}/versions/${version}/restore`, RestorePromptVersionResponseSchema, {
    method: 'POST',
    body: { expectedCurrentVersion },
  });

export const createPrompt = (draft: PromptDraft): Promise<PromptCall<z.output<typeof GetPromptResponseSchema>>> =>
  call('/api/prompts', GetPromptResponseSchema, { method: 'POST', body: draft });

export const updatePrompt = (
  slug: string,
  changes: PromptChanges,
): Promise<PromptCall<z.output<typeof GetPromptResponseSchema>>> =>
  call(promptPath(slug), GetPromptResponseSchema, { method: 'PATCH', body: changes });

export const deletePrompt = (slug: string): Promise<PromptCall<z.output<typeof DeleteUserPromptResponseSchema>>> =>
  call(promptPath(slug), DeleteUserPromptResponseSchema, { method: 'DELETE' });

export const fetchPromptPersonas = (
  slug: string,
): Promise<PromptCall<z.output<typeof PromptPersonasResponseSchema>>> =>
  call(`${promptPath(slug)}/personas`, PromptPersonasResponseSchema);

export const setPromptPersonas = (
  slug: string,
  personaIds: string[],
): Promise<PromptCall<z.output<typeof PromptPersonasResponseSchema>>> =>
  call(`${promptPath(slug)}/personas`, PromptPersonasResponseSchema, { method: 'PUT', body: { personaIds } });

const PROMPT_FAILURE_KEYS = new Map<string, TranslationKey>([
  ['PROMPT_SLUG_TAKEN', 'userPrompts.errorSlugTaken'],
  ['PROMPT_LIMIT_REACHED', 'userPrompts.errorLimitReached'],
  ['PROMPT_PUBLIC_LIMIT_REACHED', 'userPrompts.errorPublicLimitReached'],
  ['VALIDATION_FAILED', 'userPrompts.errorValidation'],
  ['PROMPT_VERSION_CONFLICT', 'userPrompts.errorVersionConflict'],
  ['PROMPT_VERSION_NOT_FOUND', 'userPrompts.errorVersionNotFound'],
]);

export function promptFailureKey(failure: PromptCallFailure): TranslationKey {
  const byCode = failure.code === null ? undefined : PROMPT_FAILURE_KEYS.get(failure.code);
  if (byCode !== undefined) return byCode;
  if (failure.status === 429) return 'userPrompts.errorRateLimited';
  if (failure.status === 403) return 'userPrompts.errorForbidden';
  return 'userPrompts.errorGeneric';
}
