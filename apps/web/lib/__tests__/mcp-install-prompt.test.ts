import { describe, expect, it } from 'vitest';
import { buildAgentSetupPrompt, buildInstallPrompt, REMOTE_MCP_URL, type AgentSetupPromptId } from '../mcp-install-prompt';

describe('buildInstallPrompt', () => {
  it('pins the full install prompt in each locale (agent-facing contract)', () => {
    expect(buildInstallPrompt('en').split('\n')).toEqual(EXPECTED_EN_PROMPT);
    expect(buildInstallPrompt('pt').split('\n')).toEqual(EXPECTED_PT_PROMPT);
  });

  const TOOL_ACTIONS: Record<string, string[]> = {
    publish_video: ['from_file', 'create_upload', 'complete_upload', 'publish_upload', 'publish_existing'],
    personas: ['list', 'get', 'get_pipeline'],
    personas_write: ['create', 'update', 'delete', 'set_pipeline'],
    persona_media: ['get_card', 'render_prompt'],
    persona_personality: ['get', 'history'],
    persona_personality_write: ['set', 'propose'],
    persona_memory: ['context', 'list'],
    persona_memory_write: ['add', 'update', 'delete'],
    accounts: ['list', 'get_persona_publishing', 'list_boards'],
    accounts_write: ['connect', 'disconnect', 'set_persona_publishing'],
    tool_config: ['get'],
    tool_config_write: ['save'],
    schedules: ['list', 'get_slot'],
    schedules_write: ['cancel', 'update_slot_title', 'delete_slot', 'retry_slot', 'retry_dispatch', 'replace_media', 'resync_native'],
    posts: ['list', 'get'],
    insights: ['post_metrics', 'last_day', 'retention_curve', 'publish_failures'],
    scripts: ['list', 'get'],
    scripts_write: ['create', 'next', 'release'],
    experiments: ['results', 'tests'],
    experiments_write: ['queue', 'next_variant', 'stop'],
    prompts: ['list', 'get', 'versions', 'personas'],
    prompts_write: ['create', 'update', 'delete', 'restore'],
    pipeline_posts: ['queue'],
    pipeline_posts_write: ['enqueue', 'claim', 'submit'],
    live: ['get'],
    live_write: ['create', 'end', 'pairing_code'],
  };

  it.each(['en', 'pt'] as const)('documents the 26 tools and every action in the %s prompt', (locale) => {
    const prompt = buildInstallPrompt(locale);
    expect(Object.keys(TOOL_ACTIONS)).toHaveLength(26);
    for (const [tool, actions] of Object.entries(TOOL_ACTIONS)) {
      const bullet = prompt.split('\n').find((line) => line.startsWith(`- ${tool}:`));
      expect(bullet, `${locale} prompt bullet for ${tool}`).toBeDefined();
      for (const action of actions) {
        expect(bullet, `${locale} prompt: ${tool} must name the ${action} action`).toContain(action);
      }
    }
  });

  it('keeps the agent-facing facts the prompt must carry', () => {
    const prompt = buildInstallPrompt('en');
    expect(prompt).toContain('post-engineer');
    expect(prompt).toContain('POST_ENGINEER_API_KEY');
    expect(prompt).toContain('"command": ["npx", "-y", "post-engineer-mcp@latest"]');
    expect(prompt).toContain('persona and account fields accept a name or an id');
    expect(prompt).toContain('prompts: list');
    expect(prompt).toContain('does not generate video');
    expect(prompt).toContain('How to work with me');
    expect(prompt).toContain('never create a duplicate');
    expect(prompt).toContain('posts: list (my upcoming and past posts; optional limit, default 20, max 500;');
    expect(prompt).toContain('delete (without confirmToken it only previews what would be removed');
    expect(prompt).not.toContain('Clone');
    expect(prompt).not.toContain('apps/mcp/dist/index.js');
    expect(prompt).not.toContain('POST_ENGINEER_API_URL');
    for (const old of ['generate_video', 'video_tasks', 'cancel_video', 'check_script', 'billing', 'tokens', 'generate_persona_video', 'list_personas', 'get_video_status', 'wait_for_video_tasks', 'list_social_accounts', 'validate_script', 'get_persona_delete_preview', 'cancel_video_task']) {
      expect(prompt, old).not.toContain(old);
    }
  });

  it('documents the hosted remote MCP endpoint beside the npx snippet', () => {
    for (const locale of ['en', 'pt'] as const) {
      const prompt = buildInstallPrompt(locale);
      expect(prompt, locale).toContain('https://post-engineer.com/mcp');
      expect(prompt, locale).toContain('publish_video from_file');
      expect(prompt, locale).toContain('publish_video create_upload');
      expect(prompt, locale).toContain('complete_upload');
      expect(prompt, locale).toContain('publish_upload');
    }
  });

  it.each([
    ['en', '<MY_API_KEY>'],
    ['pt', '<MINHA_API_KEY>'],
  ] as const)('gives each client family a config shape it actually parses (%s)', (locale, placeholder) => {
    const lines = buildInstallPrompt(locale).split('\n');
    const snippets: unknown[] = [];
    let current: string[] | null = null;
    for (const line of lines) {
      if (line === '   {') current = [];
      if (current !== null) current.push(line);
      if (line === '   }' && current !== null) {
        snippets.push(JSON.parse(current.join('\n')));
        current = null;
      }
    }
    expect(snippets).toEqual([
      {
        mcpServers: {
          'post-engineer': {
            command: 'npx',
            args: ['-y', 'post-engineer-mcp@latest'],
            env: { POST_ENGINEER_API_KEY: placeholder },
          },
        },
      },
      {
        mcp: {
          'post-engineer': {
            type: 'local',
            command: ['npx', '-y', 'post-engineer-mcp@latest'],
            environment: { POST_ENGINEER_API_KEY: placeholder },
            timeout: 30000,
          },
        },
      },
    ]);
  });

  it.each([
    [
      'en',
      'If your agent supports remote MCP servers',
      'The OAuth sign-in reaches every persona of my account, including the ones I create later: it has no persona selection.',
    ],
    [
      'pt',
      'Se o seu agente suporta servidores MCP remotos',
      'O login OAuth acessa todas as personas da minha conta, inclusive as que eu criar depois: ele não tem seleção de personas.',
    ],
  ] as const)('warns in the remote section that OAuth reaches every persona (%s)', (locale, anchor, notice) => {
    const remote = buildInstallPrompt(locale)
      .split('\n')
      .find((line) => line.startsWith(anchor));
    expect(remote, `${locale} remote section`).toBeDefined();
    expect(remote).toContain(notice);
    expect(remote?.match(/https?:\/\/\S+/g) ?? []).toEqual(['https://post-engineer.com/mcp']);
  });

  it('points at the prompts hub, never the removed /api-keys page', () => {
    for (const locale of ['en', 'pt'] as const) {
      const prompt = buildInstallPrompt(locale);
      expect(prompt, locale).toContain('https://post-engineer.com/recipes.');
      expect(prompt, locale).not.toContain('/api-keys');
    }
  });

  it.each([
    ['en', '<MY_API_KEY>'],
    ['pt', '<MINHA_API_KEY>'],
  ] as const)('keeps the %s key placeholder in the env and tells the agent never to take the key in chat', (locale, placeholder) => {
    const prompt = buildInstallPrompt(locale);
    expect(prompt).toContain(`"POST_ENGINEER_API_KEY": "${placeholder}"`);
    expect(prompt).not.toMatch(/pe_live_/);
    expect(prompt.split('\n').find((line) => line.startsWith('2. '))).toContain(
      locale === 'en' ? 'Never paste my API key into this chat' : 'Nunca cole minha API key neste chat',
    );
  });

  it('takes no API key argument, so a key can never be embedded', () => {
    expect(buildInstallPrompt.length).toBe(1);
  });

  it('documents the same minimum schedule window in the EN and PT install prompts', () => {
    const prompts: Record<string, string> = {
      en: buildInstallPrompt('en'),
      pt: buildInstallPrompt('pt'),
    };
    for (const locale of ['en', 'pt'] as const) {
      expect(prompts[locale], `${locale} prompt`).not.toMatch(
        /24h\s*[-–]\s*30d|between 24h and 30|de 24h a 30/,
      );
      const videoLine = prompts[locale]
        .split('\n')
        .find((line) => line.startsWith('- publish_video:'));
      expect(videoLine, `${locale} prompt`).toBeDefined();
      expect(videoLine, `${locale} prompt`).toContain('3h');
      const step3Line = prompts[locale]
        .split('\n')
        .find((line) => line.startsWith('3. '));
      expect(step3Line, `${locale} prompt step 3`).toBeDefined();
      expect(step3Line, `${locale} prompt step 3`).toContain('3h');
      const packageLines = prompts[locale]
        .split('\n')
        .filter((line) => line.includes('"-y", "post-engineer-mcp'));
      expect(packageLines, `${locale} prompt npx package lines`).toHaveLength(2);
      for (const line of packageLines) {
        expect(line, `${locale} prompt npx package`).toContain('"post-engineer-mcp@latest"]');
      }
    }
  });
});


describe('buildAgentSetupPrompt', () => {
  const AGENT_IDS: AgentSetupPromptId[] = ['claude_code', 'muse_code', 'opencode', 'other_local'];

  it.each(['en', 'pt'] as const)('returns a pinned, placeholder-only prompt for every local agent in %s', (locale) => {
    const placeholder = locale === 'en' ? '<MY_API_KEY>' : '<MINHA_API_KEY>';
    for (const id of AGENT_IDS) {
      const prompt = buildAgentSetupPrompt(locale, id);
      expect(prompt.length, `${locale} ${id} non-empty`).toBeGreaterThan(0);
      expect(prompt, `${locale} ${id} pinned package`).toContain('post-engineer-mcp@latest');
      expect(prompt, `${locale} ${id} placeholder`).toContain(placeholder);
      expect(prompt, `${locale} ${id} never a real key`).not.toContain('pe_live_');
      expect(prompt, `${locale} ${id} lists accounts and personas after connecting`).toContain('accounts (action: list)');
      expect(prompt, `${locale} ${id} lists personas after connecting`).toContain('personas (action: list)');
    }
  });

  it('uses each agent config format', () => {
    expect(buildAgentSetupPrompt('en', 'claude_code')).toContain('.mcp.json');
    expect(buildAgentSetupPrompt('pt', 'claude_code')).toContain('.mcp.json');
    expect(buildAgentSetupPrompt('en', 'opencode')).toContain('opencode.json');
    expect(buildAgentSetupPrompt('pt', 'opencode')).toContain('"timeout": 30000');
    expect(buildAgentSetupPrompt('en', 'other_local')).toContain('"mcpServers"');
    expect(buildAgentSetupPrompt('pt', 'muse_code')).toContain('POST_ENGINEER_API_KEY');
  });

  it('keeps the remote URL single-sourced in the full prompt', () => {
    for (const locale of ['en', 'pt'] as const) {
      expect(buildInstallPrompt(locale)).toContain(REMOTE_MCP_URL);
    }
  });
});

const EXPECTED_EN_PROMPT: string[] = [
  "Add the Post Engineer MCP server to my AI agent configuration.",
  "",
  "I already generated my API key on https://post-engineer.com/recipes.",
  "",
  "Installation:",
  "1. Configure the MCP server. Claude Desktop (claude_desktop_config.json), Claude Code (.mcp.json) and Cursor (.cursor/mcp.json) use mcpServers:",
  "   {",
  "     \"mcpServers\": {",
  "       \"post-engineer\": {",
  "         \"command\": \"npx\",",
  "         \"args\": [\"-y\", \"post-engineer-mcp@latest\"],",
  "         \"env\": {",
  "           \"POST_ENGINEER_API_KEY\": \"<MY_API_KEY>\"",
  "         }",
  "       }",
  "     }",
  "   }",
  "   OpenCode (opencode.json) uses mcp instead, with the command as an array, environment instead of env, and a 30 s timeout so the first npx download does not time out:",
  "   {",
  "     \"mcp\": {",
  "       \"post-engineer\": {",
  "         \"type\": \"local\",",
  "         \"command\": [\"npx\", \"-y\", \"post-engineer-mcp@latest\"],",
  "         \"environment\": {",
  "           \"POST_ENGINEER_API_KEY\": \"<MY_API_KEY>\"",
  "         },",
  "         \"timeout\": 30000",
  "       }",
  "     }",
  "   }",
  "2. Never paste my API key into this chat and never ask me for it. Tell me to replace <MY_API_KEY> in the POST_ENGINEER_API_KEY environment variable myself, or to load it from my vault or secret store. No repository clone or local build is required. The @latest tag forces npx to fetch the newest version instead of reusing a stale cached copy.",
  "",
  "Remote (hosted) option — no local install needed:",
  "If your agent supports remote MCP servers (for example ChatGPT), connect it to https://post-engineer.com/mcp instead of the npx command above. It serves the same 26 tools over Streamable HTTP with OAuth sign-in — sign in to Post Engineer when prompted. The OAuth sign-in reaches every persona of my account, including the ones I create later: it has no persona selection. To limit an agent to some personas, use the npx server with an API key that selects those personas instead. The actions that read a file from your own machine (publish_video from_file, and a local imagePath or avatarPath) are not available remotely: upload a video or image with publish_video create_upload (PUT the bytes to its signed URL), then complete_upload, then publish_upload or publish_existing.",
  "",
  "Available tools after connecting (26 tools; every one takes an \"action\"; persona and account fields accept a name or an id). Post Engineer does not generate video: I make the media with my own tools, and these tools upload, publish, schedule and measure it:",
  "- publish_video: publish media I made: from_file (a local .mp4/.mov, max 200 MB, published now), create_upload, complete_upload and publish_upload (a signed upload, video or JPEG/PNG: the bytes never pass through the server; published now), and publish_existing (a completed upload, a local image, or text for text-only Blogger with mediaKind text, to every network of its accounts in one call, with mode asap or scheduled at publishAt 3h-30d ahead; a scheduled post accepts a promptVersionId for experiments; a YouTube video accepts a thumbnailUploadId, a JPEG/PNG upload up to 2 MB, as its custom thumbnail). Every publish action requires a persona (publish_existing takes persona by name or id; from_file and publish_upload take personaId), target accounts must be bound to that persona, and a firstComment is required on comment networks. YouTube needs title, description, tags and privacyStatus; Rumble, Fanvue, WordPress, Blogger, Ghost and Dev.to title and description (Blogger is text only; Ghost and Dev.to take images only, one featured/main image per post); the other networks a caption. Publishing needs an active account: the first 30 accounts are admitted at signup, and while the account has no active access window (seats taken, revoked or ended), the call fails with BETA_ACCESS_REQUIRED and names the Discord invite.",
  "- personas: list (id and name), get (with its bound publishing accounts) and get_pipeline (the persona pipeline graph — a saved template pipeline, or the default template graph when none is saved yet — with the queue at each node and the matched template). Writes are on personas_write.",
  "- personas_write: create (a name and at least one publishing account; a photo is optional), update (only the given fields change; identityCard sets the identity card, or null removes it), delete (without confirmToken it only previews what would be removed; send that token to delete) and set_pipeline (replaces the graph; items in flight keep the version they started on).",
  "- persona_media: get_card returns the persona's identity card (or null); render_prompt renders a deterministic image-edit prompt from the card plus a scene (outfit, pose, setting, lighting, framing) — advice for your image tool, nothing is generated or stored.",
  "- persona_personality: get (who the persona is, as markdown sections: summary, backstory, audience, tone, values, catchphrases, what to avoid, content pillars and example hooks — read it before you write a script, caption or prompt for the persona); history (the saved versions, newest first, each with its markdown). Write it with persona_personality_write.",
  "- persona_personality_write: set (REPLACES the whole personality: call get first, change only what I asked for and send the complete markdown; title-only clears it and takes no reason; optional reason); propose (a change of 1-2 fields backed by a finished test labelled clear: only a change of backed style list items applies at once (hook: exampleHooks, catchphrases; title: exampleHooks, pillars), everything else waits for my approval in the app).",
  "- persona_memory: context (the personality markdown, the newest memories and the recent posts with views, likes and comments — call it before you write for the persona) and list (the memories themselves). Write them with persona_memory_write.",
  "- persona_memory_write: add (one learning, decision or note per fact, with source = your agent name; list first so you do not duplicate), update (by id; pinned keeps it on top) and delete (by id).",
  "- accounts: list (my connected social accounts with the names and ids to publish with), get_persona_publishing (the accounts a persona publishes to by default) and list_boards (Pinterest boards). Connect and disconnect with accounts_write.",
  "- accounts_write: connect (OAuth link for youtube/instagram/linkedin/threads/facebook/pinterest/fanvue/tumblr/blogger/kick; direct connect on the accounts page for bluesky, 3speak, rumble, telegram, wordpress, ghost and devto — Ghost takes the Admin API URL and key there, never in chat), disconnect (by name or id) and set_persona_publishing (the accounts a persona publishes to by default).",
  "- accounts: list (my connected social accounts with the names and ids to publish with), get_persona_publishing (the accounts a persona publishes to by default) and list_boards (Pinterest boards). Connect and disconnect with accounts_write (Mastodon connects in the browser on the accounts page: enter your instance host there; this server never takes the host or credentials).",
  "- accounts_write: connect (OAuth link for youtube/instagram/linkedin/threads/facebook/pinterest/fanvue/tumblr/blogger/kick; direct connect on the accounts page for bluesky, 3speak, rumble, telegram, wordpress and ghost — Ghost takes the Admin API URL and key there, never in chat), disconnect (by name or id) and set_persona_publishing (the accounts a persona publishes to by default).",
  "- tool_config: get (my saved search and stock tool configuration: which search tool and stock sources I have keys for — keys are never shown back in full). Save it with tool_config_write.",
  "- tool_config_write: save (replace the whole set, keys included, stored encrypted).",
  "- schedules: list (the recurring rule of each schedule: days, hour window, posts per day, accounts and persona) and get_slot (one post by postId, with its status and notices). Change a post with schedules_write.",
  "- schedules_write: cancel (a whole schedule: it previews what would be removed and returns the token the confirmed call needs), update_slot_title, delete_slot, retry_slot, retry_dispatch, replace_media and resync_native (one post).",
  "- posts: list (my upcoming and past posts; optional limit, default 20, max 500; each post carries postId, publishAt, scheduleId and media.uploadId — the upload a publish can reuse — and postUrl, the link to its detail page: send it in chat) and get (one post by postId, with its publish results, metrics and live count).",
  "- insights: post_metrics (per-video snapshots at 3d, 7d or 28d after publishing plus a live count read at most once an hour, optional persona, provider and account filters), last_day (views and engagement each YouTube video gained on its latest YouTube Analytics day, optional persona, provider and account filters), retention_curve (the audience retention curve of one of my own YouTube videos) and publish_failures (my publish failures over the last 7d or 28d by network and failure category, optional persona, provider and account filters).",
  "- scripts: list and get (my scripts with their sources and status: ready, in_production, used, discarded). Write them with scripts_write.",
  "- scripts_write: create (save a video script, ready to be produced at once: persona, title, hook, body, scene — the outfit and setting — and 1-10 sources, each with its URL and an excerpt copied word for word from the page; the server opens every source and refuses the script when an excerpt is not there, so never invent a fact; pass the promptVersionId of the prompt I followed), next (take the oldest ready script, optionally of one persona, with imagePrompt built from the persona identity card and the scene; nobody else can take it) and release (give a script back when it is the wrong one or the video cannot be made).",
  "- experiments: results (compare my prompts inside each publishing account: every post scheduled with a promptVersionId records that prompt version; window 3d, 7d or 28d; a label says whether a difference is clear, indicative or not there yet) and tests (the A/B tests of a persona with their results).",
  "- experiments_write: queue (an A/B test of one variable, hook, thumbnail or title, on one YouTube account of a persona, with variants A and B and 6-20 posts each), next_variant (before each post the server picks its variant; pass its assignmentId as experimentAssignmentId on a scheduled publish_existing) and stop.",
  "- prompts: list (the prompts this server can run: mine and the public ones, optionally filtered by kind — script, video, image or general; call it first when I ask for copy about a topic) and get (one prompt by slug, as ready-to-run instructions; unverified community prompts carry a notice, verified ones do not), plus versions (the saved texts of my prompt, newest first) and personas (which of my personas use a prompt). Write my own prompts with prompts_write.",
  "- prompts_write: create (the slug comes from the title; kind is required: script, video, image or general), update (title, text, kind, or visibility: public lets anyone read it, private keeps it to me), delete and restore (make an old version the current text, as a new version). Only I can change my prompts.",
  "- pipeline_posts: queue shows what waits on a pipeline without claiming it. Work it with pipeline_posts_write.",
  "- pipeline_posts_write: enqueue puts an item on the start node of the persona pipeline, claim takes the next item at a node and submit moves it forward with the claimToken from claim. A missing persona permission returns 403 and nothing moves.",
  "- live: get (my live multistream session: destination status, links and errors; stream keys are never shown). Create or end it with live_write.",
  "- live_write: create, end, pairing_code (go live on YouTube, Facebook, Rumble and Kick at once; create returns only a session id and a single-use pairing code for the local runner, never stream keys).",
  "- Prompts: find and run one yourself with the prompts tool (list, then get) — do not wait for me to copy one.",
  "",
  "How to work with me (agent instructions):",
  "1. Start by calling accounts (action: list) and personas (action: list) and showing me the accounts and personas I already have. If I have none, say so.",
  "2. Ask me what I want to publish and where before doing anything. To group accounts, create a persona with personas_write (action: create) after confirming its name and accounts with me; to fix one later, use personas_write (action: update) (never create a duplicate).",
  "3. For a post, upload my file with publish_video (from_file for a local video, or create_upload → PUT → complete_upload), then publish it with publish_upload or publish_existing; for Blogger publish text with publish_existing (mediaKind text). Ask me for the networks, the caption or title, and whether to publish now (mode asap) or at a time (mode scheduled, 3h to 30 days ahead, with my timezone). Share the post URL with me.",
  "4. Show my schedules with schedules (action: list) on request, and use schedules_write (action: cancel) to remove one: call it once to preview what would be removed, show me that, and only call it again with the confirmToken it returned when I agree.",
  "5. When I ask about my posts (what is coming next, what already went out), call posts (action: list) and summarize the upcoming and past posts, including any failure errors. For performance, use insights (action: post_metrics).",
];

const EXPECTED_PT_PROMPT: string[] = [
  "Adicione o servidor MCP do Post Engineer na configuração do meu agente de IA.",
  "",
  "Eu já gerei minha API key em https://post-engineer.com/recipes.",
  "",
  "Instalação:",
  "1. Configure o servidor MCP. Claude Desktop (claude_desktop_config.json), Claude Code (.mcp.json) e Cursor (.cursor/mcp.json) usam mcpServers:",
  "   {",
  "     \"mcpServers\": {",
  "       \"post-engineer\": {",
  "         \"command\": \"npx\",",
  "         \"args\": [\"-y\", \"post-engineer-mcp@latest\"],",
  "         \"env\": {",
  "           \"POST_ENGINEER_API_KEY\": \"<MINHA_API_KEY>\"",
  "         }",
  "       }",
  "     }",
  "   }",
  "   O OpenCode (opencode.json) usa mcp, com o comando como array, environment no lugar de env e timeout de 30 s para o primeiro download do npx não estourar:",
  "   {",
  "     \"mcp\": {",
  "       \"post-engineer\": {",
  "         \"type\": \"local\",",
  "         \"command\": [\"npx\", \"-y\", \"post-engineer-mcp@latest\"],",
  "         \"environment\": {",
  "           \"POST_ENGINEER_API_KEY\": \"<MINHA_API_KEY>\"",
  "         },",
  "         \"timeout\": 30000",
  "       }",
  "     }",
  "   }",
  "2. Nunca cole minha API key neste chat e nunca peça que eu a envie. Diga-me para substituir <MINHA_API_KEY> na variável de ambiente POST_ENGINEER_API_KEY eu mesmo, ou para carregá-la do meu cofre de segredos. Não é necessário clonar o repositório nem fazer build local. A tag @latest força o npx a baixar a versão mais nova em vez de reutilizar uma cópia antiga em cache.",
  "",
  "Opção remota (hospedada) — sem instalação local:",
  "Se o seu agente suporta servidores MCP remotos (por exemplo, ChatGPT), conecte-o a https://post-engineer.com/mcp em vez do comando npx acima. Ele serve as mesmas 26 tools por Streamable HTTP com login OAuth — faça login no Post Engineer quando solicitado. O login OAuth acessa todas as personas da minha conta, inclusive as que eu criar depois: ele não tem seleção de personas. Para limitar um agente a algumas personas, use o servidor npx com uma API key que seleciona essas personas. As actions que leem um arquivo da sua máquina (publish_video from_file, e um imagePath ou avatarPath local) não estão disponíveis remotamente: envie um vídeo ou imagem com publish_video create_upload (PUT dos bytes na signed URL), depois complete_upload, depois publish_upload ou publish_existing.",
  "",
  "Tools disponíveis após conectar (26 tools; todas recebem um \"action\"; os campos de persona e de conta aceitam um nome ou um id). O Post Engineer não gera vídeo: eu faço a mídia com minhas próprias ferramentas, e estas tools enviam, publicam, agendam e medem:",
  "- publish_video: publicar a mídia que eu fiz: from_file (um .mp4/.mov local, máx 200 MB, publicado na hora), create_upload, complete_upload e publish_upload (um upload assinado, vídeo ou JPEG/PNG: os bytes nunca passam pelo servidor; publicado na hora), e publish_existing (um upload concluído, uma imagem local, ou texto para o Blogger, que é só texto, com mediaKind text, para todas as redes das contas em uma chamada, com mode asap ou scheduled em publishAt de 3h a 30d à frente; um post agendado aceita um promptVersionId para experimentos; um vídeo do YouTube aceita um thumbnailUploadId, um upload JPEG/PNG de até 2 MB, como miniatura personalizada). Toda action de publicação exige uma persona (publish_existing recebe persona por nome ou id; from_file e publish_upload recebem personaId), as contas de destino precisam estar ligadas a essa persona, e um firstComment é obrigatório nas redes com comentários. YouTube exige title, description, tags e privacyStatus; Rumble, Fanvue, WordPress, Blogger, Ghost e Dev.to title e description (o Blogger é só texto; Ghost e Dev.to aceitam apenas imagens, uma imagem destacada/principal por post); as demais redes uma caption. Publicar exige conta ativa: as 30 primeiras contas entram no cadastro, e enquanto a conta não tiver uma janela de acesso ativa (vagas esgotadas, revogada ou encerrada), a chamada falha com BETA_ACCESS_REQUIRED e mostra o convite do Discord.",
  "- personas: list (id e nome), get (com as contas de publicação ligadas) e get_pipeline (o grafo do pipeline da persona — um pipeline de modelo salvo, ou o grafo do modelo padrão quando nenhum foi salvo ainda — com a fila em cada nó e o modelo correspondente). As escritas ficam em personas_write.",
  "- personas_write: create (um nome e ao menos uma conta de publicação; a foto é opcional), update (só os campos enviados mudam; identityCard define o cartão de identidade, ou null remove-o), delete (sem confirmToken só mostra o que seria removido; envie esse token para apagar) e set_pipeline (substitui o grafo; itens que já estão no meio do caminho ficam na versão em que começaram).",
  "- persona_media: get_card devolve o cartão de identidade da persona (ou null); render_prompt gera um prompt determinístico de edição de imagem a partir do cartão mais uma cena (roupa, pose, cenário, iluminação, enquadramento) — orientação para a sua ferramenta de imagem, nada é gerado ou guardado.",
  "- persona_personality: get (quem a persona é, em seções markdown: resumo, história, público, tom, valores, bordões, o que evitar, pilares de conteúdo e exemplos de gancho — leia antes de escrever um roteiro, legenda ou prompt para a persona); history (as versões salvas, da mais nova para a mais antiga, cada uma com seu markdown). Escreva com persona_personality_write.",
  "- persona_personality_write: set (SUBSTITUI a personalidade inteira: chame get primeiro, mude só o que eu pedi e envie o markdown completo; só o título apaga e não aceita reason; reason opcional); propose (uma mudança de 1-2 campos apoiada num teste terminado com resultado clear: só uma mudança de itens de lista style sustentados pelo teste entra na hora (hook: exampleHooks, bordões; title: exampleHooks, pilares), o resto espera a minha aprovação no app).",
  "- persona_memory: context (o markdown da personalidade da persona, as memórias mais novas e os posts recentes com views, curtidas e comentários — chame antes de escrever para a persona) e list (as memórias). Escreva com persona_memory_write.",
  "- persona_memory_write: add (um aprendizado, decisão ou nota por fato, com source = o nome do seu agente; use list antes para não duplicar), update (por id; pinned mantém no topo) e delete (por id).",
  "- accounts: list (minhas contas sociais conectadas com os nomes e ids para publicar), get_persona_publishing (as contas em que uma persona publica por padrão) e list_boards (boards do Pinterest). Conecte e desconecte com accounts_write.",
  "- accounts_write: connect (link OAuth para youtube/instagram/linkedin/threads/facebook/pinterest/fanvue/tumblr/blogger/kick; conexão direta na página de contas para bluesky, 3speak, rumble, telegram, wordpress, ghost e devto — o Ghost recebe a URL da Admin API e a chave lá, nunca no chat), disconnect (por nome ou id) e set_persona_publishing (as contas em que uma persona publica por padrão).",
  "- accounts: list (minhas contas sociais conectadas com os nomes e ids para publicar), get_persona_publishing (as contas em que uma persona publica por padrão) e list_boards (boards do Pinterest). Conecte e desconecte com accounts_write (o Mastodon conecta no navegador na página de contas: informe o host da instância lá; este servidor nunca recebe o host nem credenciais).",
  "- accounts_write: connect (link OAuth para youtube/instagram/linkedin/threads/facebook/pinterest/fanvue/tumblr/blogger/kick; conexão direta na página de contas para bluesky, 3speak, rumble, telegram, wordpress e ghost — o Ghost recebe a URL da Admin API e a chave lá, nunca no chat), disconnect (por nome ou id) e set_persona_publishing (as contas em que uma persona publica por padrão).",
  "- tool_config: get (minha configuração salva de pesquisa e stock: qual ferramenta de busca e fontes de stock tenho chaves — as chaves nunca são exibidas por inteiro). Salve com tool_config_write.",
  "- tool_config_write: save (substitui tudo, chaves incluídas, guardadas com criptografia).",
  "- schedules: list (a regra recorrente de cada agendamento: dias, janela de horas, posts por dia, contas e persona) e get_slot (um post por postId, com status e avisos). Altere um post com schedules_write.",
  "- schedules_write: cancel (um agendamento inteiro: mostra o que seria removido e devolve o token que a chamada confirmada precisa), update_slot_title, delete_slot, retry_slot, retry_dispatch, replace_media e resync_native (um post).",
  "- posts: list (meus posts futuros e passados; limit opcional, padrão 20, máx 500; cada post traz postId, publishAt, scheduleId e media.uploadId — o upload que uma publicação pode reutilizar — e postUrl, o link da página de detalhe: envie no chat) e get (um post por postId, com resultados da publicação, métricas e contagem ao vivo).",
  "- insights: post_metrics (retratos por vídeo 3d, 7d ou 28d depois da publicação mais uma contagem ao vivo lida no máximo uma vez por hora, filtros opcionais persona, provider e account), last_day (views e engajamento que cada vídeo do YouTube ganhou no último dia do YouTube Analytics, filtros opcionais persona, provider e account), retention_curve (a curva de retenção da audiência de um dos meus vídeos do YouTube) e publish_failures (minhas falhas de publicação dos últimos 7d ou 28d por rede e categoria de falha, filtros opcionais persona, provider e account).",
  "- scripts: list e get (meus roteiros com as fontes e o status: ready, in_production, used, discarded). Escreva com scripts_write.",
  "- scripts_write: create (salva um roteiro de vídeo, pronto para produzir na hora: persona, título, gancho, corpo, cena — a roupa e o cenário — e de 1 a 10 fontes, cada uma com a URL e um trecho copiado palavra por palavra da página; o servidor abre cada fonte e recusa o roteiro quando o trecho não está lá, então nunca invente um fato; passe o promptVersionId do prompt que segui), next (pega o roteiro pronto mais antigo, opcionalmente de uma persona, com o imagePrompt montado do cartão de identidade da persona e da cena; ninguém mais pode pegá-lo) e release (devolve um roteiro quando é o errado ou o vídeo não pode ser feito).",
  "- experiments: results (compara meus prompts dentro de cada conta de publicação: cada post agendado com um promptVersionId guarda essa versão do prompt; janela 3d, 7d ou 28d; um rótulo diz se a diferença é clara, um indício ou ainda não existe) e tests (os testes A/B de uma persona com seus resultados).",
  "- experiments_write: queue (um teste A/B de uma variável, hook, thumbnail ou title, numa conta do YouTube de uma persona, com as variantes A e B e 6-20 posts cada), next_variant (antes de cada post o servidor escolhe a variante; passe o assignmentId como experimentAssignmentId num publish_existing agendado) e stop.",
  "- prompts: list (os prompts que este servidor executa: os meus e os públicos, com filtro opcional por kind — script, video, image ou general; chame primeiro quando eu pedir um texto sobre um assunto) e get (um prompt pelo slug, como instruções prontas para executar; prompts da comunidade não verificados vêm com um aviso, os verificados não), além de versions (os textos salvos do meu prompt, do mais recente ao mais antigo) e personas (quais das minhas personas usam um prompt). Escreva meus prompts com prompts_write.",
  "- prompts_write: create (o slug vem do título; kind é obrigatório: script, video, image ou general), update (título, texto, kind ou visibility: public deixa qualquer pessoa ler, private mantém só comigo), delete e restore (volta um texto antigo como texto atual, em uma nova versão). Só eu posso alterar meus prompts.",
  "- pipeline_posts: queue mostra o que espera num pipeline sem o reivindicar. Trabalhe com pipeline_posts_write.",
  "- pipeline_posts_write: enqueue coloca um item no nó inicial do pipeline da persona, claim pega o próximo item de um nó e submit avança-o com o claimToken do claim. Uma permissão de persona ausente retorna 403 e nada se move.",
  "- live: get (minha live multistream: status dos destinos, links e erros; as chaves nunca são exibidas). Crie ou termine com live_write.",
  "- live_write: create, end, pairing_code (live no YouTube, Facebook, Rumble e Kick ao mesmo tempo; create retorna só o id da sessão e um código de uso único para o runner local, nunca as chaves).",
  "- Prompts: encontre e rode um você mesmo com a tool prompts (list, depois get) — não espere eu copiar um.",
  "",
  "Como trabalhar comigo (instruções para o agente):",
  "1. Comece chamando accounts (action: list) e personas (action: list) e me mostrando as contas e personas que eu já tenho. Se eu não tiver nenhuma, diga isso.",
  "2. Pergunte o que eu quero publicar e onde antes de qualquer ação. Para agrupar contas, crie uma persona com personas_write (action: create) depois de confirmar comigo o nome e as contas; para corrigir uma depois, use personas_write (action: update) (nunca crie uma duplicada).",
  "3. Para um post, envie meu arquivo com publish_video (from_file para um vídeo local, ou create_upload → PUT → complete_upload) e publique com publish_upload ou publish_existing; para o Blogger publique texto com publish_existing (mediaKind text). Pergunte as redes, a legenda ou título, e se é para publicar agora (mode asap) ou num horário (mode scheduled, de 3h a 30 dias à frente, com meu timezone). Compartilhe a URL do post comigo.",
  "4. Mostre meus agendamentos com schedules (action: list) quando eu pedir, e use schedules_write (action: cancel) para remover um: chame uma vez para ver o que seria removido, mostre-me isso, e só chame de novo com o confirmToken devolvido quando eu concordar.",
  "5. Quando eu perguntar sobre meus posts (o que vem aí, o que já saiu), chame posts (action: list) e resuma os próximos e os passados, incluindo os erros de falha. Para desempenho, use insights (action: post_metrics).",
];
