---
name: post-engineer-publish
description: Use when publishing or scheduling finished media with Post Engineer; covers persona, accounts, required fields and experiment attribution.
---

# Post Engineer publish

Use this skill when the user wants to publish or schedule finished media with Post Engineer. Post Engineer does not generate video: make the media with your own tool first.

1. Call `accounts (action: list)` and `personas (action: list)` before asking the user for anything they already configured. Share the post URL after publishing.
2. Every publish needs a persona and accounts bound to that persona. Resolve names with `personas` and `accounts`; never invent an id.
3. Local files use `publish_video (action: from_file)` for a video, or `create_upload` -> PUT bytes to the signed URL -> `complete_upload` -> `publish_upload`; both publish now. `publish_existing` takes `mode`: `asap` publishes a completed upload, a local image, or text for text-only networks now; `scheduled` publishes once at `publishAt` (3h to 30d ahead, with `timezone`, optional `scheduleMode` site only; scheduled posts always publish from this site at `publishAt`, native is rejected).
4. Check the required fields for the target networks before calling: YouTube needs title, description, tags and privacyStatus; Ghost, Dev.to, Hashnode, WordPress, Blogger, Rumble and Fanvue need title and description; comment networks need `firstComment`.
5. If this post was written from a skill, pass its `promptRef` (from the skill metadata) when scheduling with `publish_existing` or creating a script so experiments can compare it. If no skill was followed, pass `noPrompt: true`. Never pass both.
6. Publishing needs an active access window. Keep the returned post id and poll `posts (action: get)` for per-account results; do not retry `from_file` or `publish_upload` blindly after a timeout.
