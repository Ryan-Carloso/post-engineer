export const FEATURE_I18N_KEYS = {
  personas: 'featurePersonas',
  'persona-bible': 'featureBible',
  'video-pipeline': 'featurePipeline',
  approval: 'featureApproval',
  metrics: 'featureMetrics',
};

const README_FEATURES = {
  en: {
    personas: '**Personas** — one brand or character and its publishing accounts, with an optional identity card for your image prompts.',
    'persona-bible': '**Persona bible** — tone, values and what to avoid, so every script sounds like the same character.',
    'video-pipeline': '**Video pipelines** — bot roles (ideas, script, generate, edit, schedule) with a queue per step. Your bots make the media.',
    approval: '**Pipeline gates** — optional human approval: nothing publishes until you approve it on the site.',
    metrics: '**Metrics and experiments** — views, engagement, YouTube retention and prompt A/B tests per account.',
  },
};

const README_META_NOTE = {
  en: '> **Instagram, Threads and Facebook** are not self-serve: Meta has not approved this site for production yet. Ask us on [WhatsApp](https://wa.me/351962248268) and we enable it manually.',
};

export const README_ANCHORS = {
  en: { heading: '## What it does', endAnchor: '- **Scheduling & publishing**' },
};

export function assertPublicFeatures(features) {
  if (features.length === 0) throw new Error('PUBLIC_FEATURES must not be empty');
}

const README_PIPELINES_SECTION = {
  en: [
    '**Pipelines** — every persona is born with a pipeline (`default`, `auto` or `review-first`). Agents work each step with `pipeline_posts_write` (`claim`, then `submit` with the claim token); `pipeline_posts (action: queue)` shows what waits.',
  ],
};

export function renderReadmeBlock(locale, features) {
  const lines = features.map((id) => `- ${README_FEATURES[locale][id]}`);
  return [...lines, '', ...README_PIPELINES_SECTION[locale], '', README_META_NOTE[locale]].join('\n');
}

export function extractBlock(text, locale) {
  const { heading, endAnchor } = README_ANCHORS[locale];
  const headingAt = text.indexOf(`${heading}\n`);
  const endAt = text.indexOf(`\n${endAnchor}`);
  if (headingAt === -1 || endAt === -1 || endAt < headingAt) return null;
  const start = headingAt + heading.length + 1;
  return text.slice(start, endAt).replace(/^\n+/, '').replace(/\n+$/, '');
}

export function replaceBlock(text, locale, block) {
  const { heading, endAnchor } = README_ANCHORS[locale];
  const current = extractBlock(text, locale);
  if (current === null) return null;
  const start = text.indexOf(`${heading}\n`) + heading.length + 1;
  const endAt = text.indexOf(`\n${endAnchor}`);
  return `${text.slice(0, start)}\n${block}\n${text.slice(endAt + 1)}`;
}
