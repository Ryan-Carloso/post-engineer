import type { ExperimentVariable } from './experiment-tests-limits.js';

export const PERSONA_PERSONALITY_VERSION = 1;
export const PERSONA_PERSONALITY_MAX_BYTES = 16384;
export const PERSONALITY_MARKDOWN_MAX_BYTES = 65536;
export const PERSONA_PERSONALITY_TEXT_MAX_LENGTH = 2000;
export const PERSONA_PERSONALITY_LIST_MAX_ITEMS = 20;
export const PERSONA_PERSONALITY_ITEM_MAX_LENGTH = 200;
export const PERSONA_LEARNINGS_MAX_BYTES = 8192;
export const PERSONA_LEARNINGS_MAX_ITEMS = 40;
export const PERSONA_LEARNING_ITEM_MAX_LENGTH = 1100;

export const PERSONA_PERSONALITY_TEXT_FIELDS = ['summary', 'backstory', 'audience', 'tone', 'notes'] as const;
export const PERSONA_PERSONALITY_LIST_FIELDS = ['values', 'catchphrases', 'avoid', 'pillars', 'exampleHooks'] as const;

export const PERSONA_PERSONALITY_AUTHORS = ['owner', 'agent', 'migration'] as const;
export const PERSONA_PERSONALITY_REASON_MAX_LENGTH = 200;
export const PERSONA_PERSONALITY_EVIDENCE_MAX_POSTS = 20;
export const PERSONA_PERSONALITY_VERSIONS_DEFAULT_LIMIT = 20;
export const PERSONA_PERSONALITY_VERSIONS_MAX_LIMIT = 50;

export const PERSONA_PERSONALITY_LAYERS = ['core', 'style'] as const;
export type PersonaPersonalityLayer = (typeof PERSONA_PERSONALITY_LAYERS)[number];

export const PERSONA_PERSONALITY_FIELD_LAYERS = {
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
  learnings: 'style',
} as const satisfies Record<(typeof PERSONA_PERSONALITY_TEXT_FIELDS)[number] | (typeof PERSONA_PERSONALITY_LIST_FIELDS)[number] | 'learnings', PersonaPersonalityLayer>;

export const PERSONA_PERSONALITY_FIELDS_BY_TEST_VARIABLE = {
  hook: ['exampleHooks', 'catchphrases'],
  title: ['exampleHooks', 'pillars'],
  thumbnail: [],
} as const satisfies Record<ExperimentVariable, ReadonlyArray<(typeof PERSONA_PERSONALITY_LIST_FIELDS)[number]>>;

export const PERSONA_PERSONALITY_PROPOSAL_STATUSES = ['pending', 'applied', 'rejected'] as const;
export const PERSONA_PERSONALITY_PROPOSAL_DECIDERS = ['owner', 'auto'] as const;
export const PERSONA_PERSONALITY_PROPOSAL_MAX_FIELDS = 2;
export const PERSONA_PERSONALITY_PROPOSAL_MAX_ITEM_CHANGES = 3;
export const PERSONA_PERSONALITY_PROPOSAL_MAX_NEW_CATCHPHRASES = 1;
export const PERSONA_PERSONALITY_PROPOSAL_CATCHPHRASES_MAX = 6;
export const PERSONA_PERSONALITY_PROPOSALS_LIST_LIMIT = 50;
