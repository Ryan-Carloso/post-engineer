# Plano: pipeline definida pelo usuário (#997)

Status: aprovado pelo dono em 12/12/2026 — três PRs, nesta ordem.
Issue: #997. Residual: #927. Design: Penpot `Post Engineer`, frame `Pipeline espaço — end to end`.

## Decisões

| Questão | Decisão |
|---|---|
| Várias pipelines por persona | `persona_pipelines` ganha `slug`, `name`, `is_default`; item aponta para `pipeline_id` |
| Passos livres | `type` ganha `custom`; todo nó ganha `label`, `instructions`, `routine` |
| Gate decide item | `human_approval` deixa de ser claimável por chave; `decide_pipeline_item` decide |
| A chave perde o modo | Migração insere gate onde a chave segurava; a espera vira derivada do grafo |
| Payload rico | Reaproveita a coluna `output` existente, alargando o contrato — sem coluna nova |
| Fan-out | `submit_pipeline_item` aceita N saídas; 1 mantém o comportamento de hoje (mesma linha) |
| Rejeição no gate | Com aresta `reject`: volta e conta loop (cap mantido). Sem aresta: item `failed`, comentário guardado |

## Modelo de dados v2

`persona_pipelines`

- `slug text not null default 'default'` (`^[a-z0-9][a-z0-9-]{0,47}$`), `name text not null default 'Pipeline'`, `is_default boolean not null default true`. Um slug omitido resolve pela linha `is_default` da persona, não pelo literal `default`.
- Único `(persona_id, slug, version)`; índice parcial `unique (persona_id) where is_default` para garantir um default só.
- `nodes`/`edges` continuam jsonb; o validador continua recusando ramo paralelo — fan-out é item, não aresta.

`persona_pipeline_items`

- `pipeline_id uuid not null` → `persona_pipelines(id)`, `on delete cascade`.
- `parent_item_id uuid` (nulo no item que nasce do enqueue) → rastro do fan-out.
- `pipeline_version` e `persona_id` continuam: itens em voo não podem quebrar quando o grafo é editado.
- `output jsonb` passa a aceitar `{ text?, links?, media? }`; ao menos um dos três.

Tipos de nó: `ideas | script | generate | review | edit | custom | human_approval | schedule`.

Config do nó, além de `botRole/tool/claimLeaseMinutes/captions/rejectTargetId/maxLoops`:

- `label` (1–60, obrigatório em `custom`, opcional nos demais — é o nome que aparece no canvas),
- `instructions` (0–2000, texto que o agente lê para saber o que fazer no passo),
- `routine`: `{ kind: 'queue' }` ou `{ kind: 'daily', at: 'HH:MM', count?: 1–100 }`, default `queue`.

## PR 1 — `feat/pipeline-graph-v2`: o grafo como dado

Nada muda no comportamento de publicar. Nada remove coluna.

1. `shared/contracts/persona-pipeline.ts`: tipos novos (`review`, `custom`), `config.label`/`instructions`/`routine`, `PipelinePayloadSchema` com `{ text?, links?, media? }`, `submit` com `items[]`, `get/save` com `pipeline`/`name`/`isDefault`. O `text` antigo continua aceito como alias de um payload só. O validador ganha um caso só: `custom` exige `label`.
2. Migração `133_pipeline-graph-v2.sql`: colunas acima, backfill (`slug='default'`, `is_default=true`, `pipeline_id` do item = versão mais recente da persona), FK e índices, RPCs reescritas (`save_persona_pipeline`, `enqueue_pipeline_item`, `claim_next_pipeline_item`, `submit_pipeline_item`, `reject_pipeline_item`, `pipeline_item_counts`) tomando `p_slug text` (nulo resolve o default da persona), com `p_name` e `p_is_default` nulos preservando o que já estava salvo, e `decide_pipeline_item` já criada aqui (usada no PR 2).
3. Store e rotas: `apps/web/lib/persona-pipeline-store.ts`, `app/api/persona/pipeline/route.ts`, `app/api/pipeline/{items,claim,submit,reject}/route.ts`.
4. MCP: `apps/mcp/src/intent-pipeline.ts` (`pipeline` em toda ação, `items[]` no submit, ação `decide`), `client-persona-pipeline.ts`, `personas set_pipeline/get_pipeline` com `pipeline`/`isDefault`, `apps/mcp/src/__tests__/parity-*.json`.
5. Canvas lê o novo dado: `pipeline-node-meta.ts` (`review`, `custom`), a paleta e o rótulo do passo `custom`. O painel de config (label/instruções/rotina) entra no PR 2, junto com o picker; o `review` já vem da #1004 e o template inicial não o usa.
6. Testes: `persona-pipeline-schema` (validador), `persona-pipeline-migration.node` (SQL + snapshot), `pipeline-contract`, rotas, MCP (`pipeline-posts-tool`, `parity`), canvas RTL.

## PR 2 — `feat/pipeline-gate-decides`: o stop muda de lugar

1. Migração `134_pipeline-gate-only.sql`: insere um nó `human_approval` antes do `schedule` em todo grafo cuja persona tenha chave em `approval` (e só quando ainda não houver gate no caminho até o `schedule`) (novo default, nova versão, itens em voo intactos); depois `user_api_keys.approval_mode` deixa de ser lida. Coluna fica até o PR 3.
2. Gate dono-only: `claim_next_pipeline_item` recusa nó `human_approval` quando o chamador é chave; `decide_pipeline_item` exige chamador dono.
3. Inbox: `/posts/review` ganha os itens parados em gate (payload, link do Drive, aprovar/rejeitar com comentário). É o que permite aprovar depois que a chave perde o modo, então entra no mesmo PR.
4. Chave sem modo: `lib/api-keys.ts`, `api-keys-client.ts`, `app/api/api-keys/*`, `api-key-permissions-form.tsx`, i18n PT/EN.
5. Espera derivada do grafo: `resolveLegacyPublishGate` fica só escopo; `pipeline-legacy-publish.ts` ganha `pipelineHoldsPublish(personaId)` — existe gate no caminho do passo atual até `schedule`. Usado por `videos/publish-by-id` e `media/publish-existing`.
6. `AGENTS.md` seção "An API key is a persona scope plus one mode" reescrita: chave = acesso + escopo de persona.
7. Testes: hold/libera nas duas rotas de publish, gate recusado para chave, inbox RTL, form da chave, `pipeline-legacy-publish`, Cypress do inbox.

## PR 3 — `refactor/pipeline-one-model`: rotina para o agente e adeus legado

1. `personas get_pipeline` devolve por passo `routine`, `instructions`, `ready`, `claimed`, `oldestReadyAt`; `pipeline_posts` ganha ação `queue`. Vencido na v1 = item `ready` há mais de 24 h (o scheduler é do agente; o Post Engineer só mostra).
2. Migração `135_pipeline-legacy-posts.sql`: posts abertos em `script_awaiting_approval`/`video_awaiting_approval` viram itens no passo equivalente, `pipeline_posts` legado sai das rotas e do MCP, `user_api_keys.approval_mode` é dropada.
3. `apps/web/lib/pipeline-posts.ts` encolhe; `server-instructions.ts` e `mcp-install-prompt.ts` descrevem o fluxo novo; receita de setup escrita em `docs/` (#927).
4. Testes: migração dos posts legados, parity do MCP depois de remover ações, RTL das telas afetadas.

## Ordem, deploy e rollback

- Merge 1 → 2 → 3. O PR 2 só entra depois do 1 em produção; o 3 só depois do 2.
- Cada PR é um deploy próprio: `133` é aditivo, `134` reescreve grafos (idempotente, mas irreversível sem backup), `135` apaga coluna.
- Rollback do 1 é seguro; do 2 é reler `approval_mode` (coluna ainda existe); do 3 exige restaurar a coluna e os posts.

## Regras do repo que cada PR cumpre

- Contratos em `shared/contracts` e `node scripts/sync-contracts.mjs` antes de typecheck.
- Migração só conta como entregue com: linha no `supabase/README.md`, `scripts/db/check-*.sql` fixando o comportamento, entrada no `.github/workflows/ci.yml`, `schema.snapshot.json` via `scripts/db/dump-schema.mjs` e `database.gen.ts` via `generate-types.mjs`.
- `pnpm test`, `pnpm lint`, `pnpm typecheck`; paridade MCP em `apps/mcp/src/__tests__/parity-*.json`.

## Fora de escopo

- Ramo paralelo e aresta condicional.
- Executor que sobe o arquivo no Drive: o agente faz, o Post Engineer só recebe o link no payload.
- Notificação por e-mail; a inbox é o único canal da v1.
- Timezone por rotina: `at` é a hora local de quem lê a rotina.
