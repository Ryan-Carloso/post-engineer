import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FILES, checkContents } from './check.mjs';
import { README_ANCHORS, assertPublicFeatures, renderReadmeBlock } from './copy.mjs';

const FEATURES = ['personas', 'persona-bible', 'video-pipeline', 'approval', 'metrics'];
const META = ['instagram', 'threads', 'facebook'];

function readme(locale) {
  const { heading, endAnchor } = README_ANCHORS[locale];
  return `${heading}\n\n${renderReadmeBlock(locale, FEATURES)}\n${endAnchor} — rest\n`;
}

function cleanFiles() {
  const landingCopy = [
    'featurePersonas:', 'featureBible:', 'featurePipeline:', 'featureApproval:', 'featureMetrics:', 'metaNote:',
  ].join('\n');
  return {
    readmeEn: readme('en'),
    landing: 'PUBLIC_PROVIDERS.map((provider) => provider) PUBLIC_FEATURES.map((feature) => feature)',
    hero: "networks: ['youtube', 'bluesky']",
    comparison: 'String(PUBLIC_PROVIDERS.length)',
    landingEn: landingCopy,
    landingPt: landingCopy,
    accounts: 'metaRestricted MetaNotice',
    metaNotice: 'whatsappUrl',
    accountsEn: 'metaRestrictedTitle:',
    accountsPt: 'metaRestrictedTitle:',
    agents: 'public-copy',
  };
}

test('clean surfaces pass', () => {
  assert.deepEqual(checkContents(cleanFiles(), { features: FEATURES, metaProviders: META }), []);
});

test('README drift fails', () => {
  const files = cleanFiles();
  files.readmeEn = files.readmeEn.replace('Persona bible', 'Persona bibble');
  const messages = checkContents(files, { features: FEATURES, metaProviders: META }).map((v) => v.message);
  assert.ok(messages.some((m) => m.includes('drifts')));
});

test('landing featuring every provider fails', () => {
  const files = cleanFiles();
  files.landing = 'SOCIAL_PROVIDERS.map((provider) => provider) PUBLIC_FEATURES.map((feature) => feature)';
  const messages = checkContents(files, { features: FEATURES, metaProviders: META }).map((v) => v.message);
  assert.ok(messages.some((m) => m.includes('SOCIAL_PROVIDERS')));
});

test('hero featuring a Meta provider fails', () => {
  const files = cleanFiles();
  files.hero = "networks: ['instagram']";
  const messages = checkContents(files, { features: FEATURES, metaProviders: META }).map((v) => v.message);
  assert.ok(messages.some((m) => m.includes("Meta provider 'instagram'")));
});

test('dropping a public feature from landing copy fails', () => {
  const files = cleanFiles();
  files.landingPt = files.landingPt.replace('featurePipeline:', 'featurePipelines:');
  const messages = checkContents(files, { features: FEATURES, metaProviders: META }).map((v) => v.message);
  assert.ok(messages.some((m) => m.includes("'video-pipeline'")));
});

test('empty PUBLIC_FEATURES fails', () => {
  const messages = checkContents(cleanFiles(), { features: [], metaProviders: META }).map((v) => v.message);
  assert.ok(messages.some((m) => m.includes('must not be empty')));
});

test('accounts page without the Meta notice fails', () => {
  const files = cleanFiles();
  files.accounts = 'MetaNotice';
  const messages = checkContents(files, { features: FEATURES, metaProviders: META }).map((v) => v.message);
  assert.ok(messages.some((m) => m.includes('Meta restricted-access notice')));
});

test('accounts page without MetaNotice fails', () => {
  const files = cleanFiles();
  files.accounts = 'metaRestricted';
  const messages = checkContents(files, { features: FEATURES, metaProviders: META }).map((v) => v.message);
  assert.ok(messages.some((m) => m.includes('must render MetaNotice')));
});

test('MetaNotice without the WhatsApp link fails', () => {
  const files = cleanFiles();
  files.metaNotice = '';
  const messages = checkContents(files, { features: FEATURES, metaProviders: META }).map((v) => v.message);
  assert.ok(messages.some((m) => m.includes('whatsappUrl()')));
});

test('comparison counting every provider fails', () => {
  const files = cleanFiles();
  files.comparison = 'String(SOCIAL_PROVIDERS.length)';
  const messages = checkContents(files, { features: FEATURES, metaProviders: META }).map((v) => v.message);
  assert.ok(messages.some((m) => m.includes('comparison table must not count SOCIAL_PROVIDERS')));
});

test('rendered README block carries the Pipelines section', () => {
  const en = renderReadmeBlock('en', FEATURES);
  assert.ok(en.includes('**Pipelines**'));
  assert.ok(en.includes('born with a pipeline'));
  assert.ok(en.includes('`pipeline_posts_write`'));
  assert.ok(en.includes('`pipeline_posts (action: queue)`'));
  assert.ok(!en.includes('**Approval mode**'));
});

test('dropping the Pipelines section from a README fails drift', () => {
  const files = cleanFiles();
  files.readmeEn = files.readmeEn.replace('`pipeline_posts_write` (`claim`, then `submit` with the claim token)', '`pipeline_posts`');
  const messages = checkContents(files, { features: FEATURES, metaProviders: META }).map((v) => v.message);
  assert.ok(messages.some((m) => m.includes('drifts')));
});

test('generator guard rejects empty PUBLIC_FEATURES', () => {
  assert.throws(() => assertPublicFeatures([]), /must not be empty/);
  assert.doesNotThrow(() => assertPublicFeatures(FEATURES));
});

test('hero gate reads the persona mockup file that holds the sample networks', () => {
  assert.equal(FILES.hero, 'apps/web/app/landing/persona-mockup.tsx');
});
