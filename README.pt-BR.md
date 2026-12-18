# Post Engineer

[![CI](https://github.com/Ryan-Carloso/post-engineer/actions/workflows/ci.yml/badge.svg)](https://github.com/Ryan-Carloso/post-engineer/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/post-engineer-mcp.svg)](https://www.npmjs.com/package/post-engineer-mcp)

[🇬🇧 Read in English](README.md)

Agende e publique automaticamente os vídeos e imagens que você faz, em todas as
redes de uma vez.

Faça a mídia com as suas próprias ferramentas, envie uma vez, e o Post
Engineer publica nas suas redes sociais agora ou no horário que você escolher,
tenta de novo uma conta que falhou e mede o desempenho de cada post. Personas
agrupam as contas de publicação de uma marca ou personagem. Gerencie tudo pelo
painel web, controle programaticamente via API, ou deixe seu agente de IA operar
pelo servidor MCP — tudo neste único monorepo. O Post Engineer não gera mídia.
O beta é grátis: as 30 primeiras contas entram automaticamente no cadastro, com
até 200 posts por mês. Esgotadas as vagas, peça uma no Discord.

> Prefere a versão hospedada? A mesma plataforma roda em
> [post-engineer.com](https://post-engineer.com) — você pode pular a
> instalação local e conectar o servidor MCP direto na sua conta (veja
> [Servidor MCP](#servidor-mcp)).

## O que ele faz

- **Personas** — agrupe as contas de publicação de uma marca ou personagem, com um cartão de identidade opcional que gera prompts de imagem para a sua ferramenta de imagem.
- **Bíblia da persona** — quem a persona é (resumo, tom, valores, bordões, o que evitar, pilares de conteúdo), editável no painel e por agentes pela tool MCP `persona_bible`, para todo roteiro soar como o mesmo personagem.
- **Pipelines de vídeo** — um grafo por persona com papéis de bot (ideias, roteiro, gerar, editar, agendar), fila por nó, gate de aprovação humana com rejeição comentada quando o modelo tem um, e limite de voltas. O Post Engineer orquestra as etapas; os bots fazem a mídia.
- **Gates do pipeline** — uma etapa de aprovação humana antes do agendamento retém a publicação até o dono decidir no site; não há modo de aprovação na chave de API.
- **Métricas e experimentos** — views e engajamento por post, retenção do YouTube e comparação de prompts por conta.

**Pipelines** — toda persona nasce com um pipeline: escolha um modelo pronto (`default`, `auto` ou `review-first`), um papel de bot por etapa com sua própria fila (ideador, gerador, editor, publicador), e conecte um agente a uma etapa com a receita de configuração de `/recipes`. Um gate humano, quando o modelo tem um, retém a publicação antes do agendamento até o dono aprovar no site; edite o grafo a qualquer hora no kit da persona.

Trabalhe uma etapa com `pipeline_posts_write` (`claim`, depois `submit` com o claim token); itens chegam à etapa inicial com `pipeline_posts_write (action: enqueue)`, e `pipeline_posts (action: queue)` mostra o que espera sem reivindicar.

> **Instagram, Threads e Facebook:** a Meta ainda não aprovou este site para produção, então essas redes não são self-serve. Para ter acesso, chame a gente no [WhatsApp](https://wa.me/351962248268) que habilitamos manualmente. Elas continuam aparecendo na página de contas conectadas, marcadas com essa restrição.
- **Agendamento e publicação** — agende posts em todas as redes conectadas
  (canais e grupos onde a rede tem); acompanhe posts futuros e passados com
  status por conta.
- **Painel web** — personas, calendário e histórico de posts, contas sociais
  conectadas, métricas e chaves de API em um único app Next.js.
- **Controle por agentes** — um servidor MCP ([`apps/mcp/`](apps/mcp/)) expõe
  as mesmas funcionalidades para agentes de IA (Claude, Cursor, Codex,
  OpenCode): enviar e publicar mídia, agendar posts, gerenciar personas e ler
  métricas.

## Estrutura do repositório

Este é um monorepo pnpm/Nx — o app web e o servidor MCP vivem juntos:

```text
apps/web/       Painel Next.js 15, rotas de API e agendador de publicação (TypeScript)
apps/mcp/       Servidor MCP para agentes de IA (pacote npm: post-engineer-mcp)
```

O app web cuida de autenticação, personas, agendamento, uploads, OAuth, do
controle de acesso ao beta, da API e da publicação: um agendador no próprio processo pega
cada slot vencido no Postgres e publica pelo mesmo núcleo de upload que a API
usa. O servidor MCP fala com a API web usando uma chave de API do usuário. O
Postgres (via Supabase) é o sistema de registro: personas, agendamentos,
uploads, tokens OAuth (criptografados em repouso) e chaves de API.

## Pré-requisitos

- **Node.js** 20+ e **pnpm** 10 (`npm install -g pnpm` ou via corepack)
- **Docker** (desenvolvimento local)

## Desenvolvimento local

```bash
git clone https://github.com/Ryan-Carloso/post-engineer.git
cd post-engineer
pnpm install && pnpm dev:setup && pnpm dev:web
```

Essa é a instalação local inteira: Node 22+, pnpm 10 e Docker. `pnpm dev:setup`
sobe um Supabase e um armazenamento S3 (SeaweedFS) locais, grava `apps/web/.env` e cria um usuário de
teste. O painel fica em http://localhost:3434.

## Verificações

```bash
pnpm test
pnpm lint
pnpm typecheck
pnpm build
pnpm graph
```

Detalhes por app: [apps/web/README.md](apps/web/README.md),
[apps/mcp/README.md](apps/mcp/README.md).

## Storybook

As stories dos componentes ficam em [`apps/web/stories/`](apps/web/stories/). Rode
localmente com `pnpm storybook:web` (porta 6006), ou navegue no build publicado:

- `main`: https://ryan-carloso.github.io/post-engineer/main/
- Pull request: `https://ryan-carloso.github.io/post-engineer/pr-<number>/`

## Servidor MCP

O servidor MCP ([`apps/mcp/`](apps/mcp/), pacote npm
[`post-engineer-mcp`](https://www.npmjs.com/package/post-engineer-mcp)) permite
que agentes de IA enviem e publiquem mídia, agendem posts, gerenciem personas e
leiam métricas na sua conta. Você não precisa clonar este repositório para
usá-lo com a plataforma hospedada:

```json
{
  "mcpServers": {
    "post-engineer": {
      "command": "npx",
      "args": ["-y", "post-engineer-mcp@latest"],
      "env": {
        "POST_ENGINEER_API_KEY": "<MY_API_KEY>"
      }
    }
  }
}
```

Esse é o formato do Claude Desktop, Claude Code (`.mcp.json`) e Cursor; o
OpenCode usa `mcp` com `command` como array e `environment` (veja
[apps/mcp/README.md](apps/mcp/README.md#opencode)). Agentes que suportam
servidores MCP remotos podem se conectar a `https://post-engineer.com/mcp` com
login OAuth, sem instalação; esse login acessa todas as personas da conta,
inclusive as criadas depois. Para limitar um agente a algumas personas, use uma
API key que seleciona essas personas.

Gere `<MY_API_KEY>` em
[post-engineer.com/recipes](https://post-engineer.com/recipes). A tag
`@latest` é importante: o `npx` reutiliza a cópia em cache sem verificar
atualizações. Para apontar
o servidor para outra implantação, defina
`POST_ENGINEER_API_URL` (veja [apps/mcp/README.md](apps/mcp/README.md) para a
lista completa de tools, dicas de timeout no OpenCode e desenvolvimento local).

## Serviços externos que você precisa provisionar

| Serviço | Obrigatório? | Para quê | Onde obter |
|---|---|---|---|
| Supabase | **Sim** | Postgres, auth, storage | [supabase.com](https://supabase.com) ou self-hosted |
| App OAuth Google | Para publicar no YouTube | OAuth client id/secret | Google Cloud Console |
| App Instagram (Meta) | Para publicar no Instagram | OAuth client id/secret | developers.facebook.com |
| App LinkedIn | Para publicar no LinkedIn | OAuth client id/secret | developer.linkedin.com |
| `TOKEN_ENCRYPTION_KEY` | **Sim** | Criptografa tokens OAuth em repouso | Gere você mesmo (`openssl rand -base64 32`) |
| `MCP_OAUTH_PRIVATE_KEY_PEM` | Para OAuth do servidor MCP | Assina tokens MCP | Gere você mesmo (PKCS8 P-256) |
| Chave de projeto PostHog (`NEXT_PUBLIC_POSTHOG_KEY`) | Opcional | Rastreamento de erros + analytics de produto | Configurações do projeto PostHog |
| Webhook do Discord | Opcional | Notificações do agendador de publicação | Configurações do canal do Discord |
| `ZAI_API_KEY` | Somente CI | Workflow de code-review com IA | Não é dependência de runtime |

## Suporte e contato

Dúvidas, entre em contato:

- **E-mail:** [ryan@post-engineer.com](mailto:ryan@post-engineer.com)
- **WhatsApp:** [+351 962 248 268](https://wa.me/351962248268)

## Licença

Licenciado sob a [Apache License, Version 2.0](LICENSE) — veja
[CONTRIBUTING.md](CONTRIBUTING.md) e [SECURITY.md](SECURITY.md).
