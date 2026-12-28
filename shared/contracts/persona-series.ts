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

export const PERSONA_SERIES_PERIODS = ['24h', '7d', '30d'] as const;
export type PersonaSeriesPeriod = (typeof PERSONA_SERIES_PERIODS)[number];

export const PERSONA_SERIES_PERIOD_DAYS: Record<PersonaSeriesPeriod, number> = {
  '24h': 1,
  '7d': 7,
  '30d': 30,
};

function isPersonaSeriesPeriod(value: unknown): value is PersonaSeriesPeriod {
  return typeof value === 'string' && (PERSONA_SERIES_PERIODS as readonly string[]).includes(value);
}

export interface PersonaSeriesQuery {
  personaId: string;
  period: PersonaSeriesPeriod;
}

type PersonaSeriesParseResult = { ok: true; query: PersonaSeriesQuery } | { ok: false; error: string; field: string };

const PERSONA_SERIES_PARAMS = new Set(['persona', 'period']);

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
  if (!isPersonaSeriesPeriod(period)) return { ok: false, error: 'period must be 24h, 7d or 30d.', field: 'period' };
  return { ok: true, query: { personaId: persona.toLowerCase(), period } };
}

export function personaSeriesSearchParams(query: PersonaSeriesQuery): URLSearchParams {
  return new URLSearchParams({ persona: query.personaId, period: query.period });
}

const PersonaSeriesNetworkSchema = z.object({
  provider: z.enum(SOCIAL_PROVIDERS),
  views: z.array(z.number().nullable()),
  interactions: z.array(z.number().nullable()),
  dataThrough: z.string().nullable(),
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
  period: z.enum(PERSONA_SERIES_PERIODS),
  days: z.array(z.string()),
  networks: z.array(PersonaSeriesNetworkSchema),
  posts: z.array(PersonaSeriesPostSchema),
  whop: PersonaSeriesWhopSchema,
});
export type PersonaSeriesResponse = z.infer<typeof PersonaSeriesResponseSchema>;

const PersonaSeriesQueryParamsSchema = z.strictObject({
  persona: z.string(),
  period: z.string(),
});

export const getPersonaSeries = defineEndpoint({
  method: 'GET',
  path: '/api/metrics/persona-series',
  query: PersonaSeriesQueryParamsSchema,
  response: PersonaSeriesResponseSchema,
});

