import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';
import { SOCIAL_PROVIDERS } from './providers.js';
import { METRICS_FILTER_MAX_LENGTH, UUID } from './metrics.js';


type ParamRead = string | null | { error: string; field: string };

function readParam(params: URLSearchParams, key: string): ParamRead {
  const all = params.getAll(key);
  if (all.length === 0) return null;
  if (all.length > 1) return { error: `Duplicate ${key} parameter.`, field: key };
  const value = all[0];
  if (value === '') return { error: `Empty ${key} parameter.`, field: key };
  if (value.length > METRICS_FILTER_MAX_LENGTH) return { error: `${key} is too long.`, field: key };
  return value;
}

const PERSONA_SERIES_PRESETS = ['7d', '30d'] as const;
type PersonaSeriesPreset = (typeof PERSONA_SERIES_PRESETS)[number];
export const PERSONA_SERIES_CUSTOM = 'custom';

export const PERSONA_SERIES_PRESET_DAYS: Record<PersonaSeriesPreset, number> = {
  '7d': 7,
  '30d': 30,
};
export const PERSONA_SERIES_MAX_DAYS = 90;

export type PersonaSeriesRange =
  | { period: PersonaSeriesPreset }
  | { period: typeof PERSONA_SERIES_CUSTOM; from: string; to: string };
export type PersonaSeriesQuery = PersonaSeriesRange & { personaId: string };

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function isPersonaSeriesPreset(value: unknown): value is PersonaSeriesPreset {
  return typeof value === 'string' && (PERSONA_SERIES_PRESETS as readonly string[]).includes(value);
}

function dayTime(value: string | null): number | null {
  if (value === null || !ISO_DAY.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) return null;
  return time;
}

type RangeParseResult = { ok: true; range: PersonaSeriesRange } | { ok: false; error: string; field: string };

export function parsePersonaSeriesRange(
  period: string | null,
  from: string | null,
  to: string | null,
): RangeParseResult {
  if (isPersonaSeriesPreset(period)) {
    if (from !== null) return { ok: false, error: 'from needs period=custom.', field: 'from' };
    if (to !== null) return { ok: false, error: 'to needs period=custom.', field: 'to' };
    return { ok: true, range: { period } };
  }
  if (period !== PERSONA_SERIES_CUSTOM) return { ok: false, error: 'period must be 7d, 30d or custom.', field: 'period' };
  const start = dayTime(from);
  if (from === null || start === null) return { ok: false, error: 'from must be a YYYY-MM-DD date.', field: 'from' };
  const end = dayTime(to);
  if (to === null || end === null) return { ok: false, error: 'to must be a YYYY-MM-DD date.', field: 'to' };
  if (end < start) return { ok: false, error: 'to must not be before from.', field: 'to' };
  if ((end - start) / DAY_MS >= PERSONA_SERIES_MAX_DAYS) {
    return { ok: false, error: `The range must have at most ${PERSONA_SERIES_MAX_DAYS} days.`, field: 'to' };
  }
  return { ok: true, range: { period, from, to } };
}

type PersonaSeriesParseResult = { ok: true; query: PersonaSeriesQuery } | { ok: false; error: string; field: string };

const PERSONA_SERIES_PARAMS = new Set(['persona', 'period', 'from', 'to']);

export function parsePersonaSeriesQuery(params: URLSearchParams): PersonaSeriesParseResult {
  for (const key of params.keys()) {
    if (!PERSONA_SERIES_PARAMS.has(key)) return { ok: false, error: `Unknown parameter: ${key}.`, field: key };
  }
  const persona = readParam(params, 'persona');
  if (typeof persona === 'object' && persona !== null) return { ok: false, error: persona.error, field: persona.field };
  if (typeof persona !== 'string' || !UUID.test(persona)) {
    return { ok: false, error: 'persona must be a uuid.', field: 'persona' };
  }
  const period = readParam(params, 'period');
  if (typeof period === 'object' && period !== null) return { ok: false, error: period.error, field: period.field };
  const from = readParam(params, 'from');
  if (typeof from === 'object' && from !== null) return { ok: false, error: from.error, field: from.field };
  const to = readParam(params, 'to');
  if (typeof to === 'object' && to !== null) return { ok: false, error: to.error, field: to.field };
  const parsed = parsePersonaSeriesRange(period, from, to);
  if (!parsed.ok) return parsed;
  return { ok: true, query: { personaId: persona.toLowerCase(), ...parsed.range } };
}

export function personaSeriesSearchParams(query: PersonaSeriesQuery): URLSearchParams {
  const params = new URLSearchParams({ persona: query.personaId, period: query.period });
  if (query.period === PERSONA_SERIES_CUSTOM) {
    params.set('from', query.from);
    params.set('to', query.to);
  }
  return params;
}

const PersonaSeriesNetworkSchema = z.object({
  provider: z.enum(SOCIAL_PROVIDERS),
  views: z.array(z.number().nullable()),
  interactions: z.array(z.number().nullable()),
  dataThrough: z.string().nullable(),
  siteUrl: z.string().optional(),
});
export type PersonaSeriesNetworkView = z.infer<typeof PersonaSeriesNetworkSchema>;

const PersonaSeriesPostSchema = z.object({
  postId: z.string(),
  provider: z.enum(SOCIAL_PROVIDERS),
  externalId: z.string(),
  publishedAt: z.string(),
  title: z.string().nullable(),
  views: z.number(),
});
export type PersonaSeriesPostView = z.infer<typeof PersonaSeriesPostSchema>;

const PersonaSeriesWhopSchema = z.object({
  connected: z.boolean(),
  days: z.array(z.string()),
  sales: z.array(z.number().int().nonnegative()),
  totalSales: z.number().int().nonnegative(),
  revenue: z.array(z.object({ currency: z.string(), gross: z.string() })),
});
export type PersonaSeriesWhopView = z.infer<typeof PersonaSeriesWhopSchema>;

export const PersonaSeriesResponseSchema = z.object({
  success: z.literal(true),
  period: z.enum([...PERSONA_SERIES_PRESETS, PERSONA_SERIES_CUSTOM]),
  days: z.array(z.string()),
  networks: z.array(PersonaSeriesNetworkSchema),
  posts: z.array(PersonaSeriesPostSchema),
  whop: PersonaSeriesWhopSchema,
});
export type PersonaSeriesResponse = z.infer<typeof PersonaSeriesResponseSchema>;

const PersonaSeriesQueryParamsSchema = z.strictObject({
  persona: z.string(),
  period: z.string(),
  from: z.string().optional(),
  to: z.string().optional(),
});

export const getPersonaSeries = defineEndpoint({
  method: 'GET',
  path: '/api/metrics/persona-series',
  query: PersonaSeriesQueryParamsSchema,
  response: PersonaSeriesResponseSchema,
});

