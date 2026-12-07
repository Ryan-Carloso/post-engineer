export const TOOL_DESCRIPTIONS = [
  ['personas', 'List, read, create, update and delete personas (avatar, language, niche). Writes are previewed first, then confirmed. Personas are given by name or id.'],
  ['persona_media', 'A persona\'s identity card and the image prompts rendered from it, for your own image tool.'],
  ['persona_bible', 'Who a persona is (summary, backstory, audience, tone, values, catchphrases, what to avoid, pillars, example hooks): read it before you write for the persona.'],
  ['persona_memory', 'Shared memory of a persona: context (bible, newest memories, recent posts with metrics) before you write, then add what you learned or the user decided.'],
  ['accounts', 'List, connect and disconnect social accounts, read or set which accounts a persona publishes to, and list Pinterest boards. Accounts are given by name or id.'],
  ['schedules', 'List scheduled posts, cancel a schedule, read a slot, change a slot title, delete a slot or retry a failed one.'],
  ['posts', 'List published posts and read one.'],
  ['insights', 'Post metrics, the last-24-hours metrics and the YouTube retention curve.'],
  ['scripts', 'Video scripts between a prompt and a video: save a draft for a persona with its outfit, approve or reject it, take the next approved script to make the video, or give it back.'],
  ['experiments', 'Compare your prompts inside each publishing account: per account, each prompt version with its results.'],
  ['publish_video', 'Publish a finished video or image you made elsewhere, directly or through a staged upload, now or at a scheduled time.'],
  ['prompts', 'The prompt library: list and read prompts, and create, update, delete and restore your own, with version history. The owner links a prompt to personas that use it; a public prompt never shows who uses it.'],
  ['tool_config', 'Read and save the search tool and the licensed stock sources. Keys are stored encrypted and only their presence and last 4 characters are ever returned.'],
  ['pipeline_posts', 'Pipeline posts and the persona queue: the site stores one post per persona, and an agent enqueues, claims, submits or rejects items on that persona\'s pipeline graph. A missing persona permission returns 403 and the post stays where it is.'],
];

export const MORE_SECTION = [
  '## More',
  '',
  '- [OpenAPI spec](https://post-engineer.com/openapi.json): every endpoint callable with an API key.',
  '- [MCP server docs](https://github.com/Ryan-Carloso/post-engineer/tree/main/apps/mcp): setup, tool list, prompts, and social account ID mapping.',
  '- [Prompts and recipes](https://post-engineer.com/recipes): the prompt hub.',
].join('\n');
