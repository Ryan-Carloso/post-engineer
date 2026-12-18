export const FEATURE_I18N_KEYS = {
  personas: 'featurePersonas',
  'persona-bible': 'featureBible',
  'video-pipeline': 'featurePipeline',
  approval: 'featureApproval',
  metrics: 'featureMetrics',
};

const README_FEATURES = {
  en: {
    personas: '**Personas** — group the publishing accounts of one brand or character, with an optional identity card that renders image prompts for your own image tool.',
    'persona-bible': '**Persona bible** — who the persona is (summary, tone, values, catchphrases, what to avoid, content pillars), editable in the dashboard and by agents through the MCP `persona_bible` tool, so every script sounds like the same character.',
    'video-pipeline': '**Video pipelines** — a per-persona graph of bot roles (ideas, script, generate, edit, schedule) with a per-node queue, a human approval gate with reject-and-comment when the template has one, and a loop cap. Post Engineer orchestrates the stages; the bots make the media.',
    approval: '**Pipeline gates** — a human approval step before scheduling holds publishing until the owner decides on the site; there is no approval mode on the API key.',
    metrics: '**Metrics and experiments** — per-post views and engagement, YouTube retention, and prompt comparisons per account.',
  },
};

const README_META_NOTE = {
  en: '> **Instagram, Threads and Facebook:** Meta has not approved this site for production yet, so these are not self-serve. To get access, talk to us on [WhatsApp](https://wa.me/351962248268) and we enable it manually. They still appear on the connected-accounts page, marked with this restriction.',
};

export const README_ANCHORS = {
  en: { heading: '## What it does', endAnchor: '- **Scheduling & publishing**' },
};

export function assertPublicFeatures(features) {
  if (features.length === 0) throw new Error('PUBLIC_FEATURES must not be empty');
}

const README_PIPELINES_SECTION = {
  en: [
    '**Pipelines** — every persona is born with a pipeline: pick a ready template (`default`, `auto` or `review-first`), one bot role per step with its own queue (ideator, generator, editor, publisher), and connect an agent to a step with the setup recipe from `/recipes`. A human gate, when the template has one, holds publishing before scheduling until the owner approves on the site; edit the graph any time in the persona kit.',
    '',
    'Work a step with `pipeline_posts_write` (`claim`, then `submit` with the claim token); items reach the start step with `pipeline_posts_write (action: enqueue)`, and `pipeline_posts (action: queue)` shows what waits without claiming it.',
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
