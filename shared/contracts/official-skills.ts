export interface OfficialSkillRecord {
  slug: string;
  name: string;
  description: string;
  version: number;
  file: string;
  hash: string;
  contentHash: string;
  markdown: string;
  files: { path: string; content: string }[];
}

export const OFFICIAL_SKILLS: readonly OfficialSkillRecord[] = [
  {
    "slug": "post-engineer-publish",
    "name": "Post Engineer publish",
    "description": "Use when publishing or scheduling finished media with Post Engineer; covers persona, accounts, required fields and experiment attribution.",
    "version": 1,
    "file": "post-engineer-publish/SKILL.md",
    "hash": "35ad16f723192ef064bd1a083579377cd52060c5e4b608908d555b90d3b8355f",
    "contentHash": "35ad16f723192ef064bd1a083579377cd52060c5e4b608908d555b90d3b8355f",
    "markdown": "---\nname: post-engineer-publish\ndescription: Use when publishing or scheduling finished media with Post Engineer; covers persona, accounts, required fields and experiment attribution.\n---\n\n# Post Engineer publish\n\nUse this skill when the user wants to publish or schedule finished media with Post Engineer. Post Engineer does not generate video: make the media with your own tool first.\n\n1. Call `accounts (action: list)` and `personas (action: list)` before asking the user for anything they already configured. Share the post URL after publishing.\n2. Every publish needs a persona and accounts bound to that persona. Resolve names with `personas` and `accounts`; never invent an id.\n3. Local files use `publish_video (action: from_file)` for a video, or `create_upload` -> PUT bytes to the signed URL -> `complete_upload` -> `publish_upload`; both publish now. `publish_existing` takes `mode`: `asap` publishes a completed upload, a local image, or text for text-only networks now; `scheduled` publishes once at `publishAt` (3h to 30d ahead, with `timezone`, optional `scheduleMode` site only; scheduled posts always publish from this site at `publishAt`, native is rejected).\n4. Check the required fields for the target networks before calling: YouTube needs title, description, tags and privacyStatus; Ghost, Dev.to, Hashnode, WordPress, Blogger and Fanvue need title and description; comment networks need `firstComment`.\n5. If this post was written from a skill, pass its `promptRef` (from the skill metadata) when scheduling with `publish_existing` or creating a script so experiments can compare it. If no skill was followed, pass `noPrompt: true`. Never pass both.\n6. Publishing needs an active access window. Keep the returned post id and poll `posts (action: get)` for per-account results; do not retry `from_file` or `publish_upload` blindly after a timeout.\n",
    "files": [
      {
        "path": "SKILL.md",
        "content": "---\nname: post-engineer-publish\ndescription: Use when publishing or scheduling finished media with Post Engineer; covers persona, accounts, required fields and experiment attribution.\n---\n\n# Post Engineer publish\n\nUse this skill when the user wants to publish or schedule finished media with Post Engineer. Post Engineer does not generate video: make the media with your own tool first.\n\n1. Call `accounts (action: list)` and `personas (action: list)` before asking the user for anything they already configured. Share the post URL after publishing.\n2. Every publish needs a persona and accounts bound to that persona. Resolve names with `personas` and `accounts`; never invent an id.\n3. Local files use `publish_video (action: from_file)` for a video, or `create_upload` -> PUT bytes to the signed URL -> `complete_upload` -> `publish_upload`; both publish now. `publish_existing` takes `mode`: `asap` publishes a completed upload, a local image, or text for text-only networks now; `scheduled` publishes once at `publishAt` (3h to 30d ahead, with `timezone`, optional `scheduleMode` site only; scheduled posts always publish from this site at `publishAt`, native is rejected).\n4. Check the required fields for the target networks before calling: YouTube needs title, description, tags and privacyStatus; Ghost, Dev.to, Hashnode, WordPress, Blogger and Fanvue need title and description; comment networks need `firstComment`.\n5. If this post was written from a skill, pass its `promptRef` (from the skill metadata) when scheduling with `publish_existing` or creating a script so experiments can compare it. If no skill was followed, pass `noPrompt: true`. Never pass both.\n6. Publishing needs an active access window. Keep the returned post id and poll `posts (action: get)` for per-account results; do not retry `from_file` or `publish_upload` blindly after a timeout.\n"
      }
    ]
  },
  {
    "slug": "post-engineer-experiments",
    "name": "Post Engineer experiments",
    "description": "Use when comparing prompts or running A/B tests on Post Engineer; covers promptRef attribution, 10 posts per arm and clear/indicative decisions.",
    "version": 1,
    "file": "post-engineer-experiments/SKILL.md",
    "hash": "62d36e74adc810cbee21a6ef28f52421b968ae331b06b00e929a0193992b20cb",
    "contentHash": "62d36e74adc810cbee21a6ef28f52421b968ae331b06b00e929a0193992b20cb",
    "markdown": "---\nname: post-engineer-experiments\ndescription: Use when comparing prompts or running A/B tests on Post Engineer; covers promptRef attribution, 10 posts per arm and clear/indicative decisions.\n---\n\n# Post Engineer experiments\n\nUse this skill when the user asks which prompt or hook performs better, or wants to improve titles, thumbnails or hooks with a test.\n\n1. Read the current state first: `experiments (action: results)` compares prompt refs by account, and `experiments (action: tests)` lists a persona's A/B tests and results.\n2. Keep one small automatic test running per persona/account routine unless the user said to publish a one-off post. Never only repeat the proven formula.\n3. For prompt comparison: schedule posts from two skill versions round-robin on the same account, swap posting times, and reach at least 10 posts per variant. Pass each skill's `promptRef` as `promptRef` on `publish_video (action: publish_existing)` or `scripts_write (action: create)`. Editing a skill creates a new content hash, so do not edit a skill mid-test.\n4. For persona A/B tests: queue one variable per test with `experiments_write (action: queue)` (`hook` scored on retention, `thumbnail` or `title` on views lift), two variants A/B and 10 posts per variant. Before each post call `experiments_write (action: next_variant)` and pass `assignmentId` as `experimentAssignmentId` to the scheduled publish; stop with `experiments_write (action: stop)`.\n5. Only call a winner when the result label is `clear`. `indicative` needs a retest, `no_signal` must not be repeated, and `insufficient` (fewer than 5 measured posts; 10 recommended) never names a winner. Always read `publishFailures`: failed publishes do not prove a worse prompt.\n6. Record what was learned after a finished test; `persona_personality_write (action: propose)` only accepts a finished test labelled `clear`.\n",
    "files": [
      {
        "path": "SKILL.md",
        "content": "---\nname: post-engineer-experiments\ndescription: Use when comparing prompts or running A/B tests on Post Engineer; covers promptRef attribution, 10 posts per arm and clear/indicative decisions.\n---\n\n# Post Engineer experiments\n\nUse this skill when the user asks which prompt or hook performs better, or wants to improve titles, thumbnails or hooks with a test.\n\n1. Read the current state first: `experiments (action: results)` compares prompt refs by account, and `experiments (action: tests)` lists a persona's A/B tests and results.\n2. Keep one small automatic test running per persona/account routine unless the user said to publish a one-off post. Never only repeat the proven formula.\n3. For prompt comparison: schedule posts from two skill versions round-robin on the same account, swap posting times, and reach at least 10 posts per variant. Pass each skill's `promptRef` as `promptRef` on `publish_video (action: publish_existing)` or `scripts_write (action: create)`. Editing a skill creates a new content hash, so do not edit a skill mid-test.\n4. For persona A/B tests: queue one variable per test with `experiments_write (action: queue)` (`hook` scored on retention, `thumbnail` or `title` on views lift), two variants A/B and 10 posts per variant. Before each post call `experiments_write (action: next_variant)` and pass `assignmentId` as `experimentAssignmentId` to the scheduled publish; stop with `experiments_write (action: stop)`.\n5. Only call a winner when the result label is `clear`. `indicative` needs a retest, `no_signal` must not be repeated, and `insufficient` (fewer than 5 measured posts; 10 recommended) never names a winner. Always read `publishFailures`: failed publishes do not prove a worse prompt.\n6. Record what was learned after a finished test; `persona_personality_write (action: propose)` only accepts a finished test labelled `clear`.\n"
      }
    ]
  }
];

export function findOfficialSkill(slug: string): OfficialSkillRecord | undefined {
  return OFFICIAL_SKILLS.find((skill) => skill.slug === slug);
}
