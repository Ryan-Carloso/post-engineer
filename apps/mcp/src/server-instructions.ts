const RECIPE_LINES = [
  'post-engineer schedules and publishes finished media (videos and images) to social accounts, measures the posts, and compares prompts.',
  'It does not generate video: make the media with your own tool, upload it, then publish it.',
  'Every tool only reads or only writes: a tool named *_write changes something, every other tool only reads.',
  'When the user asks for copy about a topic, call prompts (action: list) first and follow the matching prompt via prompts (action: get) instead of assembling the copy yourself.',
  'Bot flow: call prompts (action: get) with persona, account and topic for the run context, then pass its promptVersionId on scripts_write (action: create) or publish_video (action: publish_existing, mode scheduled); when no prompt was followed, pass noPrompt: true instead. Mode asap takes noPrompt: true only.',
  'Interactive sessions only: after a persona exists, ask the user for the persona\'s niche, suggest 1-2 prompts by matching their title text to that niche, and offer to set up a routine in the client\'s own scheduler (Claude Code /schedule, or cron with claude -p).',
  'An unattended bot never asks: it follows its configured slug, and when topic is missing it picks one by matching prompt titles and states its choice in its output.',
];

export const ROUTING_LIFECYCLE =
  'Where each job lives: publish_video uploads media (create_upload, complete_upload) and publishes it now or schedules it (publish_existing); schedules lists the slots and reads one (get_slot); schedules_write changes a slot (cancel, retitle, delete a slot, retry, replace media); posts reads a post\'s status, links and publish results, scheduled or published; insights measures published posts; experiments compares prompts and lists A/B tests; experiments_write queues them and picks the variant of each post (next_variant). Publishing needs an active account: the first 30 accounts are admitted at signup, and while the account has no active access window (seats taken, revoked or ended), publish_video and schedules creation fail with BETA_ACCESS_REQUIRED and the message names the Discord invite; reading stays allowed.';

export const POINTER_PERSONA_ACCOUNTS =
  'To rebind the accounts a persona publishes to, use accounts_write (action: set_persona_publishing); personas (action: get) only shows them.';

export const POINTER_IMAGES =
  'A persona\'s photo is set with personas_write (action: create or update); its identity card lives in persona_media.';

export const POINTER_POSTS_SCHEDULES =
  'To read a post\'s status, links or publish results, use posts; to list or read a slot, use schedules; to cancel, retitle or delete a slot, use schedules_write.';

export const POINTER_HISTORY =
  'posts (action: list) lists posts with their publish status.';

export const POINTER_PIPELINE =
  'The persona pipeline graph is read with personas (action: get_pipeline) and replaced with personas_write (action: set_pipeline); a persona can hold several named pipelines, so pass `pipeline` when it has more than one. pipeline_posts_write (action: enqueue) puts an item on the start node, pipeline_posts_write (action: claim) takes the next item at a node, pipeline_posts_write (action: submit) moves it forward or fans it out into several items on the next step with the claimToken from claim, and pipeline_posts (action: queue) shows what waits on a pipeline (ready and claimed totals plus the oldest ready timestamp) without claiming it. An item carries text, links and media references. This server never generates media. A missing persona permission returns 403 and the post stays where it is.';

const ROUTING_POINTERS = [POINTER_PERSONA_ACCOUNTS, POINTER_IMAGES, POINTER_POSTS_SCHEDULES, POINTER_HISTORY, POINTER_PIPELINE];

export const TESTING_WHEN =
  'Keep one small automatic test running on a persona routine (one variable — hook, title, thumbnail or caption — against the current baseline) unless the user said to just publish this one or a test is already running; a one-off "post this" just publishes. Never only repeat the proven formula.';

export const TESTING_PROMPT_FLOW =
  'To compare prompts: create or update your own prompt for each variant (prompts_write (action: update) works only on your own prompts — copy a community prompt with prompts_write (action: create) first), take each versionId from prompts (action: get) (versions is keyed by version number, not versionId), pass it as promptVersionId when you schedule each post with publish_video (action: publish_existing, mode scheduled), rotate the variants round-robin on the same account, then read experiments (action: results).';

export const TESTING_SAMPLE_RULES =
  'Schedule at least 10 posts per variant; fewer than 5 is always insufficient. Call a prompt the winner only when results labels it clear. Prefer rotating variants across posts the user already plans to make.';

export const TESTING_KNOBS =
  'Other comparisons (posting time, caption style) are read with insights (action: post_metrics). Posts made with noPrompt: true are the "no prompt" baseline group.';

export const TESTING_FOLLOW_UPS =
  '"Which prompt won?" → experiments (action: results), only clear counts. "Now what?" → clear: keep using that version (prompts_write (action: restore) if it is an older one); insufficient or no_signal: keep rotating until each variant reaches 10.';

const TESTING_LINES = [TESTING_WHEN, TESTING_PROMPT_FLOW, TESTING_SAMPLE_RULES, TESTING_KNOBS, TESTING_FOLLOW_UPS];

export const SERVER_INSTRUCTIONS = [...RECIPE_LINES, ROUTING_LIFECYCLE, ...ROUTING_POINTERS, ...TESTING_LINES].join(' ');
