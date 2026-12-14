# Plano: funil em paridade com o Penpot (#997, follow-up de #1003)

Status: follow-up do dono em 13/12/2026. O #1003 entregou o grafo e a inbox do gate, mas a tela não ficou igual ao frame do Penpot.
Issue: #997. Design: Penpot `Post Engineer`, frames `Pipeline espaço — end to end` (file `91105550-651e-80c4-8009-122efe52759e`) e `Pipeline — aprovações e fila por passo`.
Lido pelo MCP do Executor (`tools.penpot.getFile` / `getPage`), não pelo browser.

## O que o Penpot tem e o #1003 não tinha

| Peça | Penpot | #1003 |
|---|---|---|
| Canvas | espaço escuro (`#070914`), estrelas, grelha fraca (`#16204a`) | card claro com dots |
| Paleta | painel flutuante "Adicionar ao canvas" com ponto colorido por passo | dropdown "Adicionar passo" |
| Cabeçalho | título `Pipeline · persona`, subtítulo, pill de versão, `livre / grelha`, "guardado" | linha de versão + validação + Salvar acima do canvas |
| Aprovações | pill "N por decidir" no canto do canvas | só o selo da sidebar |
| Nós | card escuro com borda tingida, dot, rotina, dono e contagem | card branco com faixa de cor |
| Gate | card âmbar com check, pill `aprovar` / `aprovar · agendar` | nó igual aos outros |
| Arestas | curva azul com pill (`flui →`, `N entram`, `1 aprovada`) | linha reta cinza |
| Rodapé | legenda "Sem gate = flui direto." / "O vídeo sobe pro Drive…" | ausente |
| Zoom | canto inferior direito com percentagem | Controls padrão |
| Inbox do gate | página escura, cartões aprovado/rejeitado e "Fila por passo" | painel claro, sem fila |

## Decisões

| Questão | Decisão |
|---|---|
| Sidebar e tabs do site | ficam como estão; o Penpot não as tem, e o site não perde navegação |
| Fullscreen | botão no cabeçalho do stage: o funil ocupa o viewport (`fixed inset-0`), chrome do site por baixo, `Esc` sai. É o único modo 100% igual ao Penpot |
| Paleta | clique adiciona encadeado (o grafo não aceita nó solto); sem drag-and-drop que criaria grafo inválido |
| Templates | não entram: não existe superfície de templates no produto; UI morta não vai para o PR |
| Fila por passo | contada a partir dos itens do gate já carregados; nenhuma rota nova |
| Tema | o stage é escuro por desenho (como o Penpot), independente do tema do site |
| Config do nó | passa a drawer flutuante sobre o canvas, mantendo testids e campos |
| Cores por passo | mapas novos `PIPELINE_NODE_TINT` e `PIPELINE_NODE_HEX`; `PIPELINE_NODE_STRIPE` passou para as cores do Penpot |

## Tokens extraídos do Penpot

- fundo `#070914`, painel `#0c1122`, borda `#2a3850`/`#3a3a3a`, grelha `#16204a`
- texto `#f8fafc`, secundário `#a8b6dc`, fraco `#7c89ad`
- azul `#60a5fa`/`#8cb4ff`, verde `#22c55e`/`#6ee7aa`, âmbar `#fbbf24`, vermelho `#f87171`, rosa `#f472b6`, roxo `#a78bfa`, laranja `#fb923c`
- título de nó 22/700, subtítulo 15/400, chips 17/700, badges de aresta 13–15/700

## Entregas

1. **Stage** — canvas escuro com estrelas e grelha, cabeçalho flutuante com menu de adicionar passo, legenda e zoom (sem paleta nem pill de aprovações).
2. **Nós e gates** — cartões escuros com rotina/dono/contagem; gate âmbar com `aprovar`/`aprovar · agendar`; revisão continua tracejada com `externo`.
3. **Arestas** — curvas com pill de fluxo (`flui →` / `N entram`) e rejeição tracejada vermelha com o limite de voltas.
4. **Fullscreen** — `pipeline-fullscreen-toggle`, `data-fullscreen`, body sem scroll, `Esc` sai; sidebar e tabs continuam no modo normal.
5. **Grelha** — alternância `livre / grelha` liga o `Background` e o `snapGrid`.
6. **Inbox do gate** — secção escura, cartões com estado aprovado/rejeitado e "Fila por passo" com contagem por passo.
7. **i18n** — chaves novas em pt e en nos dois namespaces (`personaPipeline`, `posts`), sem tocar no índice.

## Testes

- Unitários (RTL): fullscreen/`Esc`, menu do cabeçalho adiciona passo, gate com pill, pill de aresta com contagem, grelha, fila do gate e estados de decisão; sem paleta nem pill de aprovações.
- Cypress `persona-pipeline.cy.ts` continua a correr: as asserções foram atualizadas para os novos rótulos e textos dos passos.
- `pnpm exec vitest run`, `tsc --noEmit` e `eslint` em `apps/web`.

## Fora de escopo

- Múltiplas pipelines na UI (o picker do Penpot): o canvas ainda grava a pipeline `is_default`; o picker é entrega própria.
- Templates, undo/redo, comentários no canvas.
- Notificação por e-mail do gate.
