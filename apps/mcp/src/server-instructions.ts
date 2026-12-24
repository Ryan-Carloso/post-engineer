import { officialSkillUri, officialSkills } from './official-skills.js';

const RECIPE_LINES = [
  'post-engineer schedules and publishes finished media (videos and images) to social accounts, measures the posts, and compares prompts.',
  'It does not generate video: make the media with your own tool, upload it, then publish it.',
  'Every tool only reads or only writes: a tool named *_write changes something, every other tool only reads.',
  'Official Post Engineer skills ship with this server: call skills (action: list) to read their slugs, versions and promptRefs and skills (action: get, slug) to read one in full before writing copy; do not improvise when a skill applies. The same skills are also MCP resources under skill://official/<slug> (and skill://official/manifest.json), and installable into a client skill folder with the CLI. User-created skills live only on the local machine as SKILL.md directories.',
  'When a post or script follows a skill, pass its promptRef from skills (action: get) or the skill metadata (official:<slug>@sha256:<64hex> or local:<slug>@sha256:<64hex>), or pass skillPath on the local stdio server so the server hashes the skill directory at use time; when no skill was followed, pass noPrompt: true. The server validates official promptRefs against its bundled manifest.',
  'To make official skills available in the client local skill folder, ask the user to run npx post-engineer-mcp@latest skills install --client claude|opencode|codex|copilot|cursor (or --dir <path>). Never install silently; skills (action: list/get) works without it.',
  'Official skills: ' + officialSkills().map((skill) => `${skill.slug} (${skill.promptRef}) at ${officialSkillUri(skill.slug)}`).join('; ') + '.',
  'Interactive sessions only: after a persona exists, ask the user for the persona\'s niche and offer to set up a routine in the client\'s own scheduler (Claude Code /schedule, or cron with claude -p).',
  'An unattended bot never asks: it follows its installed skill or configured promptRef, and when the topic is missing it picks one from the persona context and states its choice in its output.',
];

export const ROUTING_LIFECYCLE =
  'Where each job lives: publish_video uploads media (create_upload, complete_upload) and publishes it now (from_file, publish_upload) or schedules it (publish_existing needs mode: asap or scheduled at publishAt); schedules lists the slots and reads one (get_slot); schedules_write changes a slot (cancel, retitle, delete a slot, retry, replace media); posts reads a post\'s status, links and publish results, scheduled or published; insights measures published posts; experiments compares prompts and lists A/B tests; experiments_write queues them and picks the variant of each post (next_variant). Publishing needs an active account: the first 30 accounts are admitted at signup, and while the account has no active access window (seats taken, revoked or ended), publish_video and schedules creation fail with BETA_ACCESS_REQUIRED and the message names the WhatsApp group invite; reading stays allowed.';

export const POINTER_PERSONA_ACCOUNTS =
  'To rebind the accounts a persona publishes to, use accounts_write (action: set_persona_publishing); personas (action: get) only shows them.';

export const POINTER_IMAGES =
  'A persona\'s photo is set with personas_write (action: create or update); its identity card lives in persona_media.';

export const POINTER_POSTS_SCHEDULES =
  'To read a post\'s status, links or publish results, use posts; to list or read a slot, use schedules; to cancel, retitle or delete a slot, use schedules_write.';

export const POINTER_HISTORY =
  'posts (action: list) lists posts with their publish status.';

const ROUTING_POINTERS = [POINTER_PERSONA_ACCOUNTS, POINTER_IMAGES, POINTER_POSTS_SCHEDULES, POINTER_HISTORY];

export const TESTING_WHEN =
  'Keep one small automatic test running on a persona routine (one variable — hook, title, thumbnail or caption — against the current baseline) unless the user said to just publish this one or a test is already running; a one-off "post this" just publishes. Never only repeat the proven formula.';

export const TESTING_PROMPT_FLOW =
  'To compare prompts: write each variant as a local SKILL.md or use an official skill resource; schedule at least 10 posts per variant with publish_video (action: publish_existing) or scripts_write (action: create), passing each skill\'s promptRef as promptRef, rotate the variants round-robin on the same account, and read experiments (action: results). Do not edit a SKILL.md mid-test: its full content hash is its version.';

export const TESTING_SAMPLE_RULES =
  'Schedule at least 10 posts per variant; fewer than 5 is always insufficient. Call a prompt the winner only when results labels it clear. Prefer rotating variants across posts the user already plans to make.';

export const TESTING_KNOBS =
  'Other comparisons (posting time, caption style) are read with insights (action: post_metrics). Posts made with noPrompt: true are the "no prompt" baseline group.';

export const TESTING_FOLLOW_UPS =
  '"Which prompt won?" → experiments (action: results), only clear counts. "Now what?" → clear: keep using that skill version, or copy it into a new local skill for the next test; insufficient or no_signal: keep rotating until each variant reaches 10.';

const TESTING_LINES = [TESTING_WHEN, TESTING_PROMPT_FLOW, TESTING_SAMPLE_RULES, TESTING_KNOBS, TESTING_FOLLOW_UPS];

export const SERVER_INSTRUCTIONS = [...RECIPE_LINES, ROUTING_LIFECYCLE, ...ROUTING_POINTERS, ...TESTING_LINES].join(' ');
