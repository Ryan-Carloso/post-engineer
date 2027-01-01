import { describe, expect, it } from 'vitest';
import { buildAgentSetupPrompt, buildInstallPrompt, REMOTE_MCP_URL, type AgentSetupPromptId } from '../mcp-install-prompt';

describe('buildInstallPrompt', () => {
  it('pins the full install prompt in each locale (agent-facing contract)', () => {
    expect(buildInstallPrompt('en').split('\n')).toEqual(EXPECTED_EN_PROMPT);
    expect(buildInstallPrompt('pt').split('\n')).toEqual(EXPECTED_PT_PROMPT);
  });

  const TOOL_ACTIONS: Record<string, string[]> = {
    publish_video: ['from_file', 'create_upload', 'complete_upload', 'publish_upload', 'publish_existing'],
    personas: ['list', 'get'],
    personas_write: ['create', 'update', 'delete'],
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
    insights: ['post_metrics', 'last_day', 'retention_curve', 'publish_failures', 'persona_summary'],
    scripts: ['list', 'get'],
    scripts_write: ['create', 'next', 'release', 'delete'],
    experiments: ['results', 'tests'],
    experiments_write: ['queue', 'next_variant', 'stop'],
    commerce: ['status', 'products', 'sales'],
    commerce_write: ['create_product', 'checkout_link'],
    live: ['get'],
    live_write: ['create', 'end', 'pairing_code'],
    skills: ['list', 'get'],
  };

  it.each(['en', 'pt'] as const)('documents the 25 tools and every action in the %s prompt', (locale) => {
    const prompt = buildInstallPrompt(locale);
    expect(Object.keys(TOOL_ACTIONS)).toHaveLength(25);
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
    expect(prompt).toContain('skills: official Post Engineer skills');
    expect(prompt).toContain('skill://official/<slug>');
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
  "Remote (hosted) option \u2014 no local install needed:",
  "If your agent supports remote MCP servers (for example ChatGPT), connect it to https://post-engineer.com/mcp instead of the npx command above. It serves the same 25 tools over Streamable HTTP with OAuth sign-in \u2014 sign in to Post Engineer when prompted. The OAuth sign-in reaches every persona of my account, including the ones I create later: it has no persona selection. An API key is the same: it also reaches every persona, including later ones, with no persona selection. Local host files (publish_video from_file, a local imagePath or avatarPath, and skillPath) are not available remotely: upload a video or image with publish_video create_upload (PUT the bytes to its signed URL), then complete_upload, then publish_upload or publish_existing. Official skills are served as skill://official/<slug> MCP resources; user skills live only on the local machine.",
  "",
  "Available tools after connecting (25 tools; every one takes an \"action\"; persona and account fields accept a name or an id). Post Engineer does not generate video: I make the media with my own tools, and these tools upload, publish, schedule and measure it:",
  "- publish_video: publish media I made: from_file (a local .mp4/.mov, max 200 MB, published now), create_upload, complete_upload and publish_upload (a signed upload, video or JPEG/PNG: the bytes never pass through the server; published now), and publish_existing (a completed upload, a local image, or text for text-only Blogger with mediaKind text, to every network of its accounts in one call, requires mode asap (publishes now) or scheduled at publishAt 3h-30d ahead (optional scheduleMode native or site); a scheduled post accepts a promptRef for experiments (or skillPath on local stdio); a YouTube video accepts a thumbnailUploadId, a JPEG/PNG upload up to 2 MB, as its custom thumbnail). Every publish action requires a persona (publish_existing takes persona by name or id; from_file and publish_upload take personaId), target accounts must be bound to that persona, and a firstComment is required on comment networks. YouTube needs title, description, tags and privacyStatus; Fanvue, WordPress, Blogger, Ghost and Dev.to title and description (Blogger is text only; Ghost and Dev.to take images only, one featured/main image per post); the other networks a caption. Publishing needs an active account: the first 30 accounts are admitted at signup, and while the account has no active access window (seats taken, revoked or ended), the call fails with BETA_ACCESS_REQUIRED and names the WhatsApp group invite.",
  "- personas: list (id and name) and get (with its bound publishing accounts). Writes are on personas_write.",
  "- personas_write: create (a name and at least one publishing account; a photo is optional), update (only the given fields change; identityCard sets the identity card, or null removes it) and delete (without confirmToken it only previews what would be removed; send that token to delete).",
  "- persona_media: get_card returns the persona's identity card (or null); render_prompt renders a deterministic image-edit prompt from the card plus a scene (outfit, pose, setting, lighting, framing) \u2014 advice for your image tool, nothing is generated or stored.",
  "- persona_personality: get (who the persona is, as markdown sections: summary, backstory, audience, tone, values, catchphrases, what to avoid, content pillars and example hooks \u2014 read it before you write a script, caption or prompt for the persona); history (the saved versions, newest first, each with its markdown). Write it with persona_personality_write.",
  "- persona_personality_write: set (REPLACES the whole personality: call get first, change only what I asked for and send the complete markdown; title-only clears it and takes no reason; optional reason); propose (a change of 1-2 fields backed by a finished test labelled clear: only a change of backed style list items applies at once (hook: exampleHooks, catchphrases; title: exampleHooks, pillars), everything else waits for my approval in the app).",
  "- persona_memory: context (the personality markdown, the newest memories and the recent posts with views, likes and comments \u2014 call it before you write for the persona) and list (the memories themselves). Write them with persona_memory_write.",
  "- persona_memory_write: add (one learning, decision or note per fact, with source = your agent name; list first so you do not duplicate), update (by id; pinned keeps it on top) and delete (by id).",
  "- accounts: list (my connected social accounts with the names and ids to publish with), get_persona_publishing (the accounts a persona publishes to by default) and list_boards (Pinterest boards). Connect and disconnect with accounts_write (Mastodon connects in the browser on the accounts page: enter your instance host there; this server never takes the host or credentials).",
  "- accounts_write: connect (OAuth link for youtube/instagram/linkedin/threads/facebook/pinterest/fanvue/tumblr/blogger/kick; direct connect on the accounts page for bluesky, 3speak, telegram, ghost, wordpress, devto and hashnode \u2014 Ghost takes the Admin API URL and key there, never in chat), disconnect (by name or id) and set_persona_publishing (the accounts a persona publishes to by default).",
  "- tool_config: get (my saved search and stock tool configuration: which search tool and stock sources I have keys for \u2014 keys are never shown back in full). Save it with tool_config_write.",
  "- tool_config_write: save (replace the whole set, keys included, stored encrypted).",
  "- schedules: list (the recurring rule of each schedule: days, hour window, posts per day, accounts and persona) and get_slot (one post by postId, with its status and notices). Change a post with schedules_write.",
  "- schedules_write: cancel (a whole schedule: it previews what would be removed and returns the token the confirmed call needs), update_slot_title, delete_slot, retry_slot, retry_dispatch, replace_media and resync_native (one post).",
  "- posts: list (my upcoming and past posts; optional limit, default 20, max 500; each post carries postId, publishAt, scheduleId and media.uploadId \u2014 the upload a publish can reuse \u2014 and postUrl, the link to its detail page: send it in chat) and get (one post by postId, with its publish results, metrics and live count).",
  "- insights: post_metrics (per-video snapshots at 3d, 7d or 28d after publishing plus a live count read at most once an hour, optional persona, provider and account filters), last_day (views and engagement each YouTube video gained on its latest YouTube Analytics day, optional persona, provider and account filters), retention_curve (the audience retention curve of one of my own YouTube videos), publish_failures (my publish failures over the last 7d or 28d by network and failure category, optional persona, provider and account filters) and persona_summary (one persona as a whole over 7d, 30d or a custom date range with from/to: daily views and interactions per network with totals, its top posts, and its Whop sales and revenue; persona required).",
  "- scripts: list and get (my scripts with their sources and status: ready, in_production, used, discarded). Write them with scripts_write.",
  "- scripts_write: create (save a video script, ready to be produced at once: persona, title, hook, body, scene \u2014 the outfit and setting \u2014 and 1-10 sources, each with its URL and an excerpt copied word for word from the page; the server opens every source and refuses the script when an excerpt is not there, so never invent a fact; pass the promptRef of the skill I followed (or skillPath on local stdio)), next (take the oldest ready script, optionally of one persona, with imagePrompt built from the persona identity card and the scene; nobody else can take it), release (give a script back when it is the wrong one or the video cannot be made) and delete (remove for good a script that is not in production and that no post uses).",
  "- experiments: results (compare my prompts inside each publishing account: every post scheduled with a promptRef records that prompt version; window 3d, 7d or 28d; a label says whether a difference is clear, indicative or not there yet) and tests (the A/B tests of a persona with their results).",
  "- experiments_write: queue (an A/B test of one variable, hook, thumbnail or title, on one YouTube account of a persona, with variants A and B and 6-20 posts each), next_variant (before each post the server picks its variant; pass its assignmentId as experimentAssignmentId on a scheduled publish_existing) and stop.",
  "- skills: official Post Engineer skills can be read with skills (action: list) and skills (action: get, slug) (also MCP resources at skill://official/<slug>) and installed locally with npx post-engineer-mcp@latest skills install --client claude|opencode|codex|copilot|cursor (or --dir <path>); skills list shows installed status, local path and promptRef, and skills export imports my own legacy web prompts. My own skills live only on my machine as SKILL.md directories; the server never stores them.",
  "- commerce: status, products, sales (Whop commerce for one persona: connection status, products, revenue per post and persona, gross before Whop fees and taxes; connecting and variant picking happen in the UI only).",
  "- commerce_write: create_product, checkout_link (create and publish a Whop product with pricing variants directly, then create the tracked checkout link for a post with the picked variant).",
  "- live: get (my live multistream session: destination status, links and errors; stream keys are never shown). Create or end it with live_write.",
  "- live_write: create, end, pairing_code (go live on YouTube, Facebook and Kick at once; create returns only a session id and a single-use pairing code for the local runner, never stream keys).",
  "- Skills: read the official skill that matches what I asked for with skills (action: get) before writing copy, or follow my local SKILL.md; pass its promptRef (or skillPath on local stdio) when scheduling \u2014 never wait for me to copy a prompt.",
  "",
  "How to work with me (agent instructions):",
  "1. Start by calling accounts (action: list) and personas (action: list) and showing me the accounts and personas I already have. If I have none, say so.",
  "2. Ask me what I want to publish and where before doing anything. To group accounts, create a persona with personas_write (action: create) after confirming its name and accounts with me; to fix one later, use personas_write (action: update) (never create a duplicate).",
  "3. For a post, upload my file with publish_video (from_file for a local video, or create_upload \u2192 PUT \u2192 complete_upload), then publish it now with publish_upload or publish_existing (mode asap), or schedule it with publish_existing (mode scheduled at publishAt, 3h to 30 days ahead, with my timezone); for Blogger, use publish_existing (mediaKind text) with mode asap to publish now or mode scheduled to schedule it. Ask me for the networks, the caption or title, and whether to publish it now or schedule it. Share the post URL with me.",
  "4. Show my schedules with schedules (action: list) on request, and use schedules_write (action: cancel) to remove one: call it once to preview what would be removed, show me that, and only call it again with the confirmToken it returned when I agree.",
  "5. When I ask about my posts (what is coming next, what already went out), call posts (action: list) and summarize the upcoming and past posts, including any failure errors. For performance, use insights (action: post_metrics).",
];

const EXPECTED_PT_PROMPT: string[] = [
  "Adicione o servidor MCP do Post Engineer na configura\u00e7\u00e3o do meu agente de IA.",
  "",
  "Eu j\u00e1 gerei minha API key em https://post-engineer.com/recipes.",
  "",
  "Instala\u00e7\u00e3o:",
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
  "   O OpenCode (opencode.json) usa mcp, com o comando como array, environment no lugar de env e timeout de 30 s para o primeiro download do npx n\u00e3o estourar:",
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
  "2. Nunca cole minha API key neste chat e nunca pe\u00e7a que eu a envie. Diga-me para substituir <MINHA_API_KEY> na vari\u00e1vel de ambiente POST_ENGINEER_API_KEY eu mesmo, ou para carreg\u00e1-la do meu cofre de segredos. N\u00e3o \u00e9 necess\u00e1rio clonar o reposit\u00f3rio nem fazer build local. A tag @latest for\u00e7a o npx a baixar a vers\u00e3o mais nova em vez de reutilizar uma c\u00f3pia antiga em cache.",
  "",
  "Op\u00e7\u00e3o remota (hospedada) \u2014 sem instala\u00e7\u00e3o local:",
  "Se o seu agente suporta servidores MCP remotos (por exemplo, ChatGPT), conecte-o a https://post-engineer.com/mcp em vez do comando npx acima. Ele serve as mesmas 25 tools por Streamable HTTP com login OAuth \u2014 fa\u00e7a login no Post Engineer quando solicitado. O login OAuth acessa todas as personas da minha conta, inclusive as que eu criar depois: ele n\u00e3o tem sele\u00e7\u00e3o de personas. Uma API key \u00e9 igual: ela tamb\u00e9m acessa todas as personas, inclusive as que eu criar depois, sem sele\u00e7\u00e3o de personas. Arquivos locais da minha m\u00e1quina (publish_video from_file, um imagePath ou avatarPath local e skillPath) n\u00e3o est\u00e3o dispon\u00edveis remotamente: envie um v\u00eddeo ou imagem com publish_video create_upload (PUT dos bytes na signed URL), depois complete_upload, depois publish_upload ou publish_existing. Skills oficiais s\u00e3o servidas como recursos skill://official/<slug> do MCP; skills do usu\u00e1rio ficam s\u00f3 na m\u00e1quina local.",
  "",
  "Tools dispon\u00edveis ap\u00f3s conectar (25 tools; todas recebem um \"action\"; os campos de persona e de conta aceitam um nome ou um id). O Post Engineer n\u00e3o gera v\u00eddeo: eu fa\u00e7o a m\u00eddia com minhas pr\u00f3prias ferramentas, e estas tools enviam, publicam, agendam e medem:",
  "- publish_video: publicar a m\u00eddia que eu fiz: from_file (um .mp4/.mov local, m\u00e1x 200 MB, publicado na hora), create_upload, complete_upload e publish_upload (um upload assinado, v\u00eddeo ou JPEG/PNG: os bytes nunca passam pelo servidor; publicado na hora), e publish_existing (um upload conclu\u00eddo, uma imagem local, ou texto para o Blogger, que \u00e9 s\u00f3 texto, com mediaKind text, para todas as redes das contas em uma chamada, exige mode asap (publica na hora) ou scheduled em publishAt de 3h a 30d \u00e0 frente (scheduleMode native ou site opcional); um post agendado aceita promptRef para experimentos (ou skillPath no stdio local); um v\u00eddeo do YouTube aceita um thumbnailUploadId, um upload JPEG/PNG de at\u00e9 2 MB, como miniatura personalizada). Toda action de publica\u00e7\u00e3o exige uma persona (publish_existing recebe persona por nome ou id; from_file e publish_upload recebem personaId), as contas de destino precisam estar ligadas a essa persona, e um firstComment \u00e9 obrigat\u00f3rio nas redes com coment\u00e1rios. YouTube exige title, description, tags e privacyStatus; Fanvue, WordPress, Blogger, Ghost e Dev.to title e description (o Blogger \u00e9 s\u00f3 texto; Ghost e Dev.to aceitam apenas imagens, uma imagem destacada/principal por post); as demais redes uma caption. Publicar exige conta ativa: as 30 primeiras contas entram no cadastro, e enquanto a conta n\u00e3o tiver uma janela de acesso ativa (vagas esgotadas, revogada ou encerrada), a chamada falha com BETA_ACCESS_REQUIRED e mostra o convite do grupo WhatsApp.",
  "- personas: list (id e nome) e get (com as contas de publica\u00e7\u00e3o ligadas). As escritas ficam em personas_write.",
  "- personas_write: create (um nome e ao menos uma conta de publica\u00e7\u00e3o; a foto \u00e9 opcional), update (s\u00f3 os campos enviados mudam; identityCard define o cart\u00e3o de identidade, ou null remove-o) e delete (sem confirmToken s\u00f3 mostra o que seria removido; envie esse token para apagar).",
  "- persona_media: get_card devolve o cart\u00e3o de identidade da persona (ou null); render_prompt gera um prompt determin\u00edstico de edi\u00e7\u00e3o de imagem a partir do cart\u00e3o mais uma cena (roupa, pose, cen\u00e1rio, ilumina\u00e7\u00e3o, enquadramento) \u2014 orienta\u00e7\u00e3o para a sua ferramenta de imagem, nada \u00e9 gerado ou guardado.",
  "- persona_personality: get (quem a persona \u00e9, em se\u00e7\u00f5es markdown: resumo, hist\u00f3ria, p\u00fablico, tom, valores, bord\u00f5es, o que evitar, pilares de conte\u00fado e exemplos de gancho \u2014 leia antes de escrever um roteiro, legenda ou prompt para a persona); history (as vers\u00f5es salvas, da mais nova para a mais antiga, cada uma com seu markdown). Escreva com persona_personality_write.",
  "- persona_personality_write: set (SUBSTITUI a personalidade inteira: chame get primeiro, mude s\u00f3 o que eu pedi e envie o markdown completo; s\u00f3 o t\u00edtulo apaga e n\u00e3o aceita reason; reason opcional); propose (uma mudan\u00e7a de 1-2 campos apoiada num teste terminado com resultado clear: s\u00f3 uma mudan\u00e7a de itens de lista style sustentados pelo teste entra na hora (hook: exampleHooks, bord\u00f5es; title: exampleHooks, pilares), o resto espera a minha aprova\u00e7\u00e3o no app).",
  "- persona_memory: context (o markdown da personalidade da persona, as mem\u00f3rias mais novas e os posts recentes com views, curtidas e coment\u00e1rios \u2014 chame antes de escrever para a persona) e list (as mem\u00f3rias). Escreva com persona_memory_write.",
  "- persona_memory_write: add (um aprendizado, decis\u00e3o ou nota por fato, com source = o nome do seu agente; use list antes para n\u00e3o duplicar), update (por id; pinned mant\u00e9m no topo) e delete (por id).",
  "- accounts: list (minhas contas sociais conectadas com os nomes e ids para publicar), get_persona_publishing (as contas em que uma persona publica por padr\u00e3o) e list_boards (boards do Pinterest). Conecte e desconecte com accounts_write (o Mastodon conecta no navegador na p\u00e1gina de contas: informe o host da inst\u00e2ncia l\u00e1; este servidor nunca recebe o host nem credenciais).",
  "- accounts_write: connect (link OAuth para youtube/instagram/linkedin/threads/facebook/pinterest/fanvue/tumblr/blogger/kick; conex\u00e3o direta na p\u00e1gina de contas para bluesky, 3speak, telegram, ghost, wordpress, devto e hashnode \u2014 o Ghost recebe a URL da Admin API e a chave l\u00e1, nunca no chat), disconnect (por nome ou id) e set_persona_publishing (as contas em que uma persona publica por padr\u00e3o).",
  "- tool_config: get (minha configura\u00e7\u00e3o salva de pesquisa e stock: qual ferramenta de busca e fontes de stock tenho chaves \u2014 as chaves nunca s\u00e3o exibidas por inteiro). Salve com tool_config_write.",
  "- tool_config_write: save (substitui tudo, chaves inclu\u00eddas, guardadas com criptografia).",
  "- schedules: list (a regra recorrente de cada agendamento: dias, janela de horas, posts por dia, contas e persona) e get_slot (um post por postId, com status e avisos). Altere um post com schedules_write.",
  "- schedules_write: cancel (um agendamento inteiro: mostra o que seria removido e devolve o token que a chamada confirmada precisa), update_slot_title, delete_slot, retry_slot, retry_dispatch, replace_media e resync_native (um post).",
  "- posts: list (meus posts futuros e passados; limit opcional, padr\u00e3o 20, m\u00e1x 500; cada post traz postId, publishAt, scheduleId e media.uploadId \u2014 o upload que uma publica\u00e7\u00e3o pode reutilizar \u2014 e postUrl, o link da p\u00e1gina de detalhe: envie no chat) e get (um post por postId, com resultados da publica\u00e7\u00e3o, m\u00e9tricas e contagem ao vivo).",
  "- insights: post_metrics (retratos por v\u00eddeo 3d, 7d ou 28d depois da publica\u00e7\u00e3o mais uma contagem ao vivo lida no m\u00e1ximo uma vez por hora, filtros opcionais persona, provider e account), last_day (views e engajamento que cada v\u00eddeo do YouTube ganhou no \u00faltimo dia do YouTube Analytics, filtros opcionais persona, provider e account), retention_curve (a curva de reten\u00e7\u00e3o da audi\u00eancia de um dos meus v\u00eddeos do YouTube), publish_failures (minhas falhas de publica\u00e7\u00e3o dos \u00faltimos 7d ou 28d por rede e categoria de falha, filtros opcionais persona, provider e account) e persona_summary (uma persona inteira em 7d, 30d ou um intervalo de datas personalizado com from/to: views e intera\u00e7\u00f5es di\u00e1rias por rede com totais, seus posts de destaque, e vendas e receita Whop; persona obrigat\u00f3ria).",
  "- scripts: list e get (meus roteiros com as fontes e o status: ready, in_production, used, discarded). Escreva com scripts_write.",
  "- scripts_write: create (salva um roteiro de v\u00eddeo, pronto para produzir na hora: persona, t\u00edtulo, gancho, corpo, cena \u2014 a roupa e o cen\u00e1rio \u2014 e de 1 a 10 fontes, cada uma com a URL e um trecho copiado palavra por palavra da p\u00e1gina; o servidor abre cada fonte e recusa o roteiro quando o trecho n\u00e3o est\u00e1 l\u00e1, ent\u00e3o nunca invente um fato; passe o promptRef da skill que segui (ou skillPath no stdio local)), next (pega o roteiro pronto mais antigo, opcionalmente de uma persona, com o imagePrompt montado do cart\u00e3o de identidade da persona e da cena; ningu\u00e9m mais pode peg\u00e1-lo), release (devolve um roteiro quando \u00e9 o errado ou o v\u00eddeo n\u00e3o pode ser feito) e delete (apaga de vez um roteiro que n\u00e3o est\u00e1 em produ\u00e7\u00e3o e que nenhum post usa).",
  "- experiments: results (compara meus prompts dentro de cada conta de publica\u00e7\u00e3o: cada post agendado com um promptRef guarda essa vers\u00e3o do prompt; janela 3d, 7d ou 28d; um r\u00f3tulo diz se a diferen\u00e7a \u00e9 clara, um ind\u00edcio ou ainda n\u00e3o existe) e tests (os testes A/B de uma persona com seus resultados).",
  "- experiments_write: queue (um teste A/B de uma vari\u00e1vel, hook, thumbnail ou title, numa conta do YouTube de uma persona, com as variantes A e B e 6-20 posts cada), next_variant (antes de cada post o servidor escolhe a variante; passe o assignmentId como experimentAssignmentId num publish_existing agendado) e stop.",
  "- skills: skills oficiais do Post Engineer podem ser lidas com skills (action: list) e skills (action: get, slug) (tamb\u00e9m recursos MCP em skill://official/<slug>) e instaladas localmente com npx post-engineer-mcp@latest skills install --client claude|opencode|codex|copilot|cursor (ou --dir <path>); skills list mostra o status instalado, o caminho local e o promptRef, e skills export importa meus prompts legados da web. Minhas skills ficam s\u00f3 na minha m\u00e1quina como diret\u00f3rios SKILL.md; o servidor nunca as guarda.",
  "- commerce: status, products, sales (comércio Whop de uma persona: estado da conexão, produtos, receita por post e persona, bruto antes de taxas e impostos da Whop; conectar e escolher a variante é só na UI).",
  "- commerce_write: create_product, checkout_link (crie e publique um produto Whop com variantes de preço diretamente, depois crie o link de checkout rastreado de um post com a variante escolhida).",
  "- live: get (minha live multistream: status dos destinos, links e erros; as chaves nunca s\u00e3o exibidas). Crie ou termine com live_write.",
  "- live_write: create, end, pairing_code (live no YouTube, Facebook e Kick ao mesmo tempo; create retorna s\u00f3 o id da sess\u00e3o e um c\u00f3digo de uso \u00fanico para o runner local, nunca as chaves).",
  "- Skills: leia com skills (action: get) a skill oficial que casa com o que pedi antes de escrever, ou siga meu SKILL.md local; passe o promptRef dela (ou skillPath no stdio local) ao agendar \u2014 n\u00e3o espere eu copiar o prompt.",
  "",
  "Como trabalhar comigo (instru\u00e7\u00f5es para o agente):",
  "1. Comece chamando accounts (action: list) e personas (action: list) e me mostrando as contas e personas que eu j\u00e1 tenho. Se eu n\u00e3o tiver nenhuma, diga isso.",
  "2. Pergunte o que eu quero publicar e onde antes de qualquer a\u00e7\u00e3o. Para agrupar contas, crie uma persona com personas_write (action: create) depois de confirmar comigo o nome e as contas; para corrigir uma depois, use personas_write (action: update) (nunca crie uma duplicada).",
  "3. Para um post, envie meu arquivo com publish_video (from_file para um v\u00eddeo local, ou create_upload \u2192 PUT \u2192 complete_upload) e publique agora com publish_upload ou publish_existing (mode asap), ou agende com publish_existing (mode scheduled em publishAt, de 3h a 30 dias \u00e0 frente, com meu timezone); para o Blogger, use publish_existing (mediaKind text) com mode asap para publicar agora ou mode scheduled para agendar. Pergunte as redes, a legenda ou t\u00edtulo, e se \u00e9 para publicar agora ou agendar. Compartilhe a URL do post comigo.",
  "4. Mostre meus agendamentos com schedules (action: list) quando eu pedir, e use schedules_write (action: cancel) para remover um: chame uma vez para ver o que seria removido, mostre-me isso, e s\u00f3 chame de novo com o confirmToken devolvido quando eu concordar.",
  "5. Quando eu perguntar sobre meus posts (o que vem a\u00ed, o que j\u00e1 saiu), chame posts (action: list) e resuma os pr\u00f3ximos e os passados, incluindo os erros de falha. Para desempenho, use insights (action: post_metrics).",
];
