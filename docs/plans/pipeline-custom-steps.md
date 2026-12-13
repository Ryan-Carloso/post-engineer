# Plano: pipeline definida pelo usuário (#997)

Status: aprovado pelo dono em 12/12/2026; em 13/12/2026 o dono juntou as três entregas em um PR único.
Issue: #997. Residual: #927. Design: Penpot `Post Engineer`, frame `Pipeline espaço — end to end`.
PR único: #1003, branch `feat/pipeline-graph-v2`.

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

## No PR único

O grafo é a única máquina de estados: o tipo do passo, a fila e se publicar espera um humano vêm do pipeline salvo da persona, nunca do modo da chave de API.

### Entregue

1. **Pipelines nomeadas** — `slug`, `name`, `is_default` na `133_pipeline-graph-v2.sql`, um default por persona (o primeiro pipeline de uma persona é sempre default, mesmo com `isDefault: false`), versão contada por slug, e slug nulo resolvendo a linha `is_default` — com queda para o slug `default` só quando não existe default — nas RPCs e na leitura.
2. **Passos do usuário** — `custom` entra nos tipos e exige `label`; toda config aceita `label`, `instructions` e `routine`, todos opcionais para grafo salvo continuar parseando.
3. **Payload rico** — `output` aceita `text`, `links` e `media` (ao menos um); `items` e `submit` seguem aceitando o `text` antigo como alias de um payload só, nas rotas e no MCP.
4. **Fan-out** — `submit` aceita 1–10 payloads: um move a mesma linha, N fecham o pai e criam N filhos com `parent_item_id` (`on delete set null`, fixado em teste). A rota responde o pai, mesmo quando os filhos chegam primeiro.
5. **O gate é do dono** — `POST /api/pipeline/decide` só decide item `ready` parado num nó `human_approval` da sua própria versão do grafo; chave não claima nem decide no gate (`PIPELINE_GATE_OWNER_ONLY`). A RPC `claim_next_pipeline_item` lê o tipo do nó na linha de pipeline do próprio item (`p_machine`), então uma versão nova que moveu o gate não libera item antigo para chave.
6. **Publicar espera pelo grafo** — `publish-by-id` e `media/publish-existing` perguntam `pipelineHoldsPublish`: a linha `is_default` cujo `schedule` é alcançado por algum `human_approval` segura a publicação, e o dono decide no site. Persona sem grafo salvo continua publicando livre.
7. **A chave perde o modo** — `user_api_keys.approval_mode` sai com a `135`: a chave é só um escopo de persona, o formulário não tem mais a chave de yolo/aprovação, a espera vem do grafo em todas as rotas (inclusive nos posts legados e no publish-now) e `AGENTS.md` passa a descrever um modelo só. A guarda que recusava chave em `approval` sai junto, então nenhum caminho publica sem passar pelo gate do grafo.
8. **Superfície e docs** — MCP `pipeline_posts` e `personas get_pipeline`/`set_pipeline` acompanham; OpenAPI, `llms-full`, schema expectations e a documentação de API regerados.

9. **Inbox do gate** — `/posts/review` lista os itens `ready` parados num nó `human_approval` da versão do próprio grafo (`GET /api/pipeline/items?gate=1`, só sessão), com o payload, os links, a mídia e o rótulo do nó; aprovar/rejeitar usam `POST /api/pipeline/decide` e a rejeição aceita comentário. Item `ready` há mais de 24 h aparece como vencido — o scheduler é do agente, o Post Engineer só mostra. O selo de Posts na navegação conta esses itens.
10. **O post legado vira item** — a `136` copia cada `scheduled_posts` com `pipeline_status` para `persona_pipeline_items` (nó pelo estágio, `created_at` do post) e a `137` apaga `pipeline_status`, `pipeline_error`, o CHECK e o índice. As rotas `/api/pipeline/posts`, a ação MCP `create`/`list`/`update_status` de `pipeline_posts` e o kanban antigo saem; a fila (`enqueue`/`claim`/`submit`/`queue`, com `claimToken` no submit; rejeitar é só do dono na sessão web, no gate) e o grafo são a única superfície.

### Em aterrissagem

1. `get_pipeline` responde `routine`, `instructions` e a fila; `pipeline_posts` ganha `queue`. Vencido na v1 = item `ready` há mais de 24 h (o scheduler é do agente; o Post Engineer só mostra).
2. Notificação por e-mail do gate.

## Ordem, deploy e rollback

- Um deploy só: `133` é aditiva, `134` reescreve grafos e `136` copia os posts legados (idempotentes, mas irreversíveis sem backup), `135` e `137` apagam colunas. As cinco rodam na ordem do nome do arquivo.
- Rollback: `133`, `134` e `136` saem com os dados no lugar; `135` e `137` exigem restaurar as colunas e os posts legados.

## Regras do repo que o PR cumpre

- Contratos em `shared/contracts` e `node scripts/sync-contracts.mjs` antes de typecheck.
- Migração só conta como entregue com: linha no `supabase/README.md`, `scripts/db/check-*.sql` fixando o comportamento, entrada no `.github/workflows/ci.yml`, `schema.snapshot.json` via `scripts/db/dump-schema.mjs` e `database.gen.ts` via `generate-types.mjs`.
- `pnpm test`, `pnpm lint`, `pnpm typecheck`; paridade MCP em `apps/mcp/src/__tests__/parity-*.json`.

## Fora de escopo

- Ramo paralelo e aresta condicional.
- Executor que sobe o arquivo no Drive: o agente faz, o Post Engineer só recebe o link no payload.
- Notificação por e-mail no v1: a inbox é o único canal.
- Timezone por rotina: `at` é a hora local de quem lê a rotina.
