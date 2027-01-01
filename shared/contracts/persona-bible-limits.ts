import type { ExperimentVariable } from './experiment-tests-limits.js';

export const PERSONA_BIBLE_VERSION = 1;
export const PERSONA_BIBLE_MAX_BYTES = 16384;
export const PERSONA_BIBLE_TEXT_MAX_LENGTH = 2000;
export const PERSONA_BIBLE_LIST_MAX_ITEMS = 20;
export const PERSONA_BIBLE_ITEM_MAX_LENGTH = 200;

export const PERSONA_BIBLE_TEXT_FIELDS = ['summary', 'backstory', 'audience', 'tone', 'notes'] as const;
export const PERSONA_BIBLE_LIST_FIELDS = ['values', 'catchphrases', 'avoid', 'pillars', 'exampleHooks'] as const;

export const PERSONA_BIBLE_AUTHORS = ['owner', 'agent'] as const;
export const PERSONA_BIBLE_VERSION_ORIGINS = ['direct', 'proposal_owner', 'proposal_auto', 'rollback'] as const;
export type PersonaBibleVersionOrigin = (typeof PERSONA_BIBLE_VERSION_ORIGINS)[number];
export const PERSONA_BIBLE_REASON_MAX_LENGTH = 200;
export const PERSONA_BIBLE_EVIDENCE_MAX_POSTS = 20;
export const PERSONA_BIBLE_VERSIONS_DEFAULT_LIMIT = 20;
export const PERSONA_BIBLE_VERSIONS_MAX_LIMIT = 50;

export const PERSONA_BIBLE_LAYERS = ['core', 'style'] as const;
export type PersonaBibleLayer = (typeof PERSONA_BIBLE_LAYERS)[number];

export const PERSONA_BIBLE_FIELD_LAYERS = {
  summary: 'core',
  backstory: 'core',
  audience: 'core',
  values: 'core',
  avoid: 'core',
  tone: 'style',
  notes: 'style',
  catchphrases: 'style',
  pillars: 'style',
  exampleHooks: 'style',
} as const satisfies Record<(typeof PERSONA_BIBLE_TEXT_FIELDS)[number] | (typeof PERSONA_BIBLE_LIST_FIELDS)[number], PersonaBibleLayer>;

export const PERSONA_BIBLE_FIELDS_BY_TEST_VARIABLE = {
  hook: ['exampleHooks', 'catchphrases'],
  title: ['exampleHooks', 'pillars'],
  thumbnail: [],
} as const satisfies Record<ExperimentVariable, ReadonlyArray<(typeof PERSONA_BIBLE_LIST_FIELDS)[number]>>;

export const PERSONA_BIBLE_PROPOSAL_STATUSES = ['pending', 'applied', 'rejected'] as const;
export const PERSONA_BIBLE_PROPOSAL_DECIDERS = ['owner', 'auto'] as const;
export const PERSONA_BIBLE_PROPOSAL_MAX_FIELDS = 2;
export const PERSONA_BIBLE_PROPOSAL_MAX_ITEM_CHANGES = 3;
export const PERSONA_BIBLE_PROPOSAL_MAX_NEW_CATCHPHRASES = 1;
export const PERSONA_BIBLE_PROPOSAL_CATCHPHRASES_MAX = 6;
export const PERSONA_BIBLE_PROPOSALS_LIST_LIMIT = 50;
