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
  pt: {
    personas: '**Personas** — agrupe as contas de publicação de uma marca ou personagem, com um cartão de identidade opcional que gera prompts de imagem para a sua ferramenta de imagem.',
    'persona-bible': '**Bíblia da persona** — quem a persona é (resumo, tom, valores, bordões, o que evitar, pilares de conteúdo), editável no painel e por agentes pela tool MCP `persona_bible`, para todo roteiro soar como o mesmo personagem.',
    'video-pipeline': '**Pipelines de vídeo** — um grafo por persona com papéis de bot (ideias, roteiro, gerar, editar, agendar), fila por nó, gate de aprovação humana com rejeição comentada quando o modelo tem um, e limite de voltas. O Post Engineer orquestra as etapas; os bots fazem a mídia.',
    approval: '**Gates do pipeline** — uma etapa de aprovação humana antes do agendamento retém a publicação até o dono decidir no site; não há modo de aprovação na chave de API.',
    metrics: '**Métricas e experimentos** — views e engajamento por post, retenção do YouTube e comparação de prompts por conta.',
  },
};

const README_META_NOTE = {
  en: '> **Instagram, Threads and Facebook:** Meta has not approved this site for production yet, so these are not self-serve. To get access, talk to us on [WhatsApp](https://wa.me/351962248268) and we enable it manually. They still appear on the connected-accounts page, marked with this restriction.',
  pt: '> **Instagram, Threads e Facebook:** a Meta ainda não aprovou este site para produção, então essas redes não são self-serve. Para ter acesso, chame a gente no [WhatsApp](https://wa.me/351962248268) que habilitamos manualmente. Elas continuam aparecendo na página de contas conectadas, marcadas com essa restrição.',
};

export const README_ANCHORS = {
  en: { heading: '## What it does', endAnchor: '- **Scheduling & publishing**' },
  pt: { heading: '## O que ele faz', endAnchor: '- **Agendamento e publicação**' },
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
  pt: [
    '**Pipelines** — toda persona nasce com um pipeline: escolha um modelo pronto (`default`, `auto` ou `review-first`), um papel de bot por etapa com sua própria fila (ideador, gerador, editor, publicador), e conecte um agente a uma etapa com a receita de configuração de `/recipes`. Um gate humano, quando o modelo tem um, retém a publicação antes do agendamento até o dono aprovar no site; edite o grafo a qualquer hora no kit da persona.',
    '',
    'Trabalhe uma etapa com `pipeline_posts_write` (`claim`, depois `submit` com o claim token); itens chegam à etapa inicial com `pipeline_posts_write (action: enqueue)`, e `pipeline_posts (action: queue)` mostra o que espera sem reivindicar.',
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
