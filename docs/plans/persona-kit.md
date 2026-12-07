# Plano: app centrado na persona ("kit da persona")

Status: aprovado pelo dono em 07/12/2026 (variante C do mock).
Mock de referência: https://claude.ai/artifact/35D5eh81A1ADWgWb9H6tFA (privado; código local em `/tmp/opencode/mock-v3-c/index.html`).

## Objetivo

Tudo gira em torno da persona. Menu com só **Personas**, **Posts** e **Configurações**. Cada persona tem um kit em 6 passos:

| # | Passo | Rota | O que entra | Já existe |
|---|---|---|---|---|
| 1 | Pipeline | `/personas/[id]/pipeline` | canvas no desktop, fluxo vertical + bottom sheet no celular | `persona/pipeline/*` (#933) |
| 2 | Identidade | `/personas/[id]/identidade` | foto, nome, nicho, identity card, selo de IA, checklist de consistência, prompt pronto da folha de referência | foto, identity card (`persona-identity-card-section.tsx`), render_prompt no MCP |
| 3 | Personalidade | `/personas/[id]/personalidade` | bíblia + memória da persona | `persona-bible-section.tsx`, `persona-memory-section.tsx` |
| 4 | Roteiros | `/personas/[id]/roteiros` | prompts da persona (`persona_prompts`), roteiros por status com aprovar/rejeitar, link para a comunidade (`/recipes`) | `/api/scripts?personaId=`, `posts/scripts`, `posts/review`, migração 110 |
| 5 | Contas | `/personas/[id]/contas` | contas ligadas, ligar outra conta, horários, preferências | `persona-publishing-accounts-section.tsx`, `persona-preferences-section.tsx` |
| 6 | Resultados | `/personas/[id]/resultados` | KPIs, views por post, testes de prompt, por tipo de gancho | `/api/metrics?personaId=`, `/api/experiments` (sem filtro de persona para sessão) |

O que **não** muda: backend de contas, prompts, scripts, pipeline e métricas; ferramentas MCP; `/recipes` pública.

## Regras de design (da variante C)

- Mobile-first: cada passo é desenhado para 390px e depois abre em colunas a partir de 900px. Sem rolagem horizontal da página.
- Cabeçalho da persona: capa curta na cor da persona, avatar sobreposto, nome, nicho, ícones das contas, seletor de persona.
- Passos: segmented control preso no topo (`sticky`), 3×2 com ícone + nome curto abaixo de 700px, 6 colunas acima.
- Avisos ficam no card da persona (página Personas) e no passo afetado. Não existe faixa de resumo de números no topo.
- Pipeline: canvas (`@xyflow/react`) acima de 700px; abaixo, fluxo vertical tocável com bottom sheet de parâmetros e fila.
- Tokens de `apps/web/app/globals.css`; nada de cor fixa nova. Cor da persona derivada do id (hash → paleta fixa de 8 cores validada em claro e escuro).

## Fatias (um PR por linha, nesta ordem)

### PR 1 — Rotas e esqueleto do kit
- `app/(main)/personas/[id]/layout.tsx` monta o kit (`persona-kit.tsx`): cabeçalho com capa na cor da persona, avatar, progresso "X de 6 etapas", seletor de persona e a barra das 6 etapas (3×2 abaixo de 700px, 6 colunas acima). `[step]/page.tsx` só recusa etapas desconhecidas (404).
- Pipeline é a primeira etapa. `/personas/[id]` → `pipeline`. `/persona?edit=ID` e `/personas/ID/edit` → `/personas/ID/identidade` (redirecionamentos temporários no `next.config.ts`). A lista de personas e o aviso do compositor de posts apontam para o kit. Criar persona continua em `/persona` até o PR 6.
- O formulário da persona (Identidade + Publicação) fica montado nas duas etapas e salva junto, como hoje. Ao salvar, o kit fica na página e mostra "Alterações salvas". Se faltar conta, Identidade mostra um link para Publicação.
- Personalidade e Pipeline reaproveitam os editores atuais. Roteiros e Resultados mostram links para as telas atuais até os PRs 3 e 4 (essas telas ainda não filtram por persona na URL).
- `lib/persona-kit.ts`: etapas, links, cor da persona e progresso. Cada etapa fica `done`, `todo` ou `unknown` (dado ainda não carregado ou ainda sem fonte):
  - Identidade: foto + identity card.
  - Personalidade: bíblia não vazia.
  - Roteiros: pelo menos 1 prompt ligado (fonte no PR 3).
  - Pipeline: pipeline salvo e válido.
  - Publicação: pelo menos 1 conta ligada.
  - Resultados: pelo menos 1 post publicado (fonte no PR 2/4).
- Testes: unidade de `persona-kit`, rotas, componente do kit, `PersonaSubmit` com `onSaved`, redirecionamentos do `next.config`, Cypress `persona-kit.cy.ts` em 390px e 1280px. As specs Cypress de bíblia, identity card, memória e pipeline passam a abrir o kit.

### PR 2 — Página Personas (cards de perfil)
- Campo **nicho** (saiu do PR 1 para manter o PR pequeno): migração `113_persona-niche.sql` (`niche text`, até 80 caracteres), contrato em `shared/contracts/personas.ts`, PATCH/POST da persona, MCP `personas` create/update, campo na etapa Identidade.
- Card: capa na cor da persona, avatar, anel de progresso do kit, nome, nicho, ícones de contas (com ponto amarelo quando o token expirou), próximo post, até 2 chips de atenção, botão "Continuar kit" ou "Abrir kit".
- Novo endpoint `GET /api/persona/overview` (uma chamada para todas as personas): `{ personaId, kitDone[], nextPostAt, draftsToApprove, accounts[{provider, handle, status}], views7d }`. Contrato em `shared/contracts/personas.ts`, rate limit, telemetria, OpenAPI, paridade MCP se fizer sentido.
- Chips: roteiros para aprovar, conta para reconectar, nenhuma conta ligada, nenhum prompt.
- Testes: rota (node), chips (unidade), página (RTL), Cypress.

### PR 3 — Passo Roteiros
- Lista "Prompts desta persona" (via `persona_prompts`), com versão, estado do teste e ações Versões / Gerar roteiro. Botões "Novo prompt" e "Explorar comunidade" (`/recipes`).
- Roteiros por status (rascunho, aprovado, em produção, usado, rejeitado) reaproveitando os componentes de `posts/scripts` e `posts/review`. Aprovar e rejeitar com nota.
- Testes de componente e Cypress (aprovar e rejeitar no celular).

### PR 4 — Passo Resultados
- KPIs, views por post e testes de prompt filtrados pela persona.
- `/api/experiments` passa a aceitar `personaId` para sessão de usuário (hoje só filtra chaves com escopo). Teste de rota.
- Reaproveita `metrics-charts.tsx` e `experiments-view.tsx` com a prop `personaId`.

### PR 5 — Pipeline flexível (estilo n8n) + celular
- Cada persona monta o próprio fluxo. Exemplos que precisam funcionar em poucos toques: `Ideias → Roteiro → Gerar → Agendar`, só `Gerar → Agendar`, ou o fluxo completo com Aprovação e Edição. O grafo já aceita isso hoje (regras: 1 início, termina em Agendar, voltas só por rejeição com limite); o trabalho é deixar a UI fácil.
- Modelos prontos ao criar: "Simples" (Ideias → Gerar → Agendar), "Com roteiro" (Ideias → Roteiro → Gerar → Agendar), "Completo" (com Aprovação e Edição). O usuário começa de um modelo e edita.
- Adicionar nó entre dois nós (botão "+" na ligação, como no n8n), remover nó religando vizinhos, reordenar.
- Abaixo de 700px: fluxo vertical com os mesmos nós do grafo salvo (não uma lista fixa), "+" entre os cartões, saída "rejeitado" tracejada e bottom sheet com parâmetros e fila (`/api/persona/pipeline`, itens ready/claimed/done/failed).
- Desktop: alças de entrada e saída, saída "rejeitado" própria no nó de aprovação, `MiniMap` do xyflow, painel de parâmetros lateral.
- Depois (fora deste PR, precisa mudar contrato e workers): ramificações paralelas (ex.: um roteiro gera vídeo curto e carrossel) e novos tipos de nó.
- Testes: unidade das operações de inserir/remover nó e dos modelos, componente do fluxo vertical, Cypress em 390px.

### PR 6 — Navegação e Configurações
- Sidebar e barra inferior com Personas, Posts e Configurações; o badge de aprovação continua em Posts.
- `/settings` com abas: Minha conta (`/account`), Contas sociais (conteúdo de `/accounts`, com a coluna "Personas que usam" e reconectar), Chaves de API e MCP, Plano.
- Redirecionamentos permanentes: `/accounts` → `/settings/contas`, `/account` → `/settings/conta`, `/persona` (criar) → `/personas/nova`. `/metrics` sai do menu e continua acessível pelo link "Ver tudo" em Resultados. `/recipes` sai do menu e continua pública.
- Atualizar `llms.txt`, `llms-full.txt`, docs MCP, `mcp-install-prompt`, `ui-diff.config.json` (rotas novas) e os Cypress de navegação.

### PR 7 — Folha de referência (6 ângulos)
- `persona_media` ganha `render_sheet`: prompt da folha a partir do identity card (frente, 3/4, perfil, sorrindo, corpo inteiro, segurando o celular).
- Upload e aprovação da folha como imagem da persona (R2, mesmo fluxo do #929); `scripts next` devolve a URL da folha junto com o `imagePrompt`.
- Passo Identidade mostra a folha, o selo "Folha aprovada" e a checklist de consistência.

### PR 8 — Takes e tipo de gancho
- `takes[]` opcional no roteiro (intervalo, objetivo, direção) no contrato `video-scripts.ts`, no MCP e na UI do passo 3.
- Ganchos da bíblia com categoria (dor, curiosidade, prova, contraintuitivo, confissão, pergunta, provocação, lista); versão 2 do `PersonaBibleSchema` aceitando a v1.
- Resultados agrupa views por tipo de gancho.

## Regras para todos os PRs

- Trabalhar em worktree; nunca na checkout de produção.
- Cada PR com testes (`pnpm exec nx test web|mcp`), `pnpm lint`, `pnpm typecheck`, i18n pt e en, e o template de PR (ui-diff + diagrama Excalidraw).
- Nenhuma rota antiga quebra: tudo que sai do menu ganha redirecionamento permanente.

## Decisões em aberto

1. Cor da persona: derivada do id (proposta) ou escolhida pelo usuário (precisaria de coluna).
2. `/metrics` global: manter fora do menu (proposta) ou remover de vez depois do PR 4.
