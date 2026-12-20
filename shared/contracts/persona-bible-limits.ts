export const PERSONA_BIBLE_VERSION = 1;
export const PERSONA_BIBLE_MAX_BYTES = 16384;
export const PERSONA_BIBLE_TEXT_MAX_LENGTH = 2000;
export const PERSONA_BIBLE_LIST_MAX_ITEMS = 20;
export const PERSONA_BIBLE_ITEM_MAX_LENGTH = 200;

export const PERSONA_BIBLE_TEXT_FIELDS = ['summary', 'backstory', 'audience', 'tone', 'notes'] as const;
export const PERSONA_BIBLE_LIST_FIELDS = ['values', 'catchphrases', 'avoid', 'pillars', 'exampleHooks'] as const;

export const PERSONA_BIBLE_AUTHORS = ['owner', 'agent'] as const;
export const PERSONA_BIBLE_REASON_MAX_LENGTH = 200;
export const PERSONA_BIBLE_EVIDENCE_MAX_POSTS = 20;
export const PERSONA_BIBLE_VERSIONS_DEFAULT_LIMIT = 20;
export const PERSONA_BIBLE_VERSIONS_MAX_LIMIT = 50;
