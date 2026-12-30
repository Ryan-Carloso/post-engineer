import { randomUUID } from 'node:crypto';

import type { PostEngineerClient } from './client.js';
import type { PublishExistingInput, PublishExistingResult, PublishExistingWarning } from './client-types.js';
import { publishExisting } from './client-publish-existing.js';
import { readLocalImage } from './local-image.js';
import { apiErrorBody, ApiError, getErrorMessage } from './errors.js';
import {
  IMAGE_PROVIDERS,
  TEXT_ONLY_PROVIDERS,
  isImageProvider,
  isTextOnlyProvider,
  postsFirstComment,
  type SocialProvider as Provider,
} from './contracts/providers.js';
import { boundAccounts } from './bound-accounts.js';
import { PublishExistingSchema, type PublishExistingArgs } from './publish-existing-shape.js';
import { createRefResolvers } from './refs.js';
import { publishWarningSuffix } from './publish-warnings.js';
import { promptDecisionFailure, resolveSkillPath } from './prompt-decision.js';
import { type McpToolResponse } from './tools-call.js';
import { uploadBytes } from './signed-upload.js';

function warningSentence(warning: PublishExistingWarning): string {
  if (warning.code === 'account_needs_reconnect') {
    const named = warning.accounts.map((account) => `${account.provider} ${account.accountId}`).join(', ');
    return `Warning account_needs_reconnect: reconnect ${named} before the slot publishes.\n`;
  }
  const { id, title, similarity } = warning.similarPost;
  const named = title === null || title.trim() === '' ? `post ${id}` : `post ${id} ("${title}")`;
  return (
    `Warning NEAR_DUPLICATE_COPY: the title and description are ${Math.round(similarity * 100)}% similar to ${named} of the same persona. ` +
    'It still went through; vary the title, hook and description of the next posts, since networks demote repetitive content.\n'
  );
}

function warningSentences(result: PublishExistingResult): string {
  return 'warnings' in result && result.warnings !== undefined ? result.warnings.map(warningSentence).join('') : '';
}

function warningsJson(result: PublishExistingResult): { warnings?: PublishExistingWarning[] } {
  return 'warnings' in result && result.warnings !== undefined ? { warnings: result.warnings } : {};
}

type Resolved<T> = { kind: 'ok'; value: T } | { kind: 'response'; response: McpToolResponse };

function failure(message: string, idempotencyKey?: string): McpToolResponse {
  const retry = idempotencyKey === undefined ? '' : ` Retry with idempotencyKey "${idempotencyKey}" to get the original result instead of publishing again.`;
  const end = message.endsWith('.') ? '' : '.';
  return { content: [{ type: 'text', text: `Error in publish_video · publish_existing: ${message}${end}${retry}` }], isError: true };
}

async function resolveTargets(
  client: PostEngineerClient,
  args: PublishExistingArgs,
): Promise<Resolved<{ accounts: Map<Provider, string[]>; note: string }>> {
  if (!args.personaId) {
    return { kind: 'response', response: failure('personaId is required: publish under a persona.') };
  }
  const accounts = new Map<Provider, string[]>();
  const notes: string[] = [];
  if (args.accounts !== undefined) {
    const resolvers = createRefResolvers(client);
    for (const ref of args.accounts) {
      const outcome = await resolvers.account(ref);
      if (outcome.kind === 'response') return outcome;
      const provider = outcome.value.provider as Provider;
      const ids = accounts.get(provider) ?? [];
      if (!ids.includes(outcome.value.id)) accounts.set(provider, [...ids, outcome.value.id]);
      notes.push(`account "${ref}" → ${provider} ${outcome.value.id}`);
    }
    return { kind: 'ok', value: { accounts, note: notes.join('; ') } };
  }
  let bound: Map<Provider, string[]>;
  try {
    bound = await boundAccounts(client, args.personaId);
  } catch (error) {
    return { kind: 'response', response: failure(`could not read the persona's publishing accounts: ${getErrorMessage(error)}`) };
  }
  if (bound.size === 0) {
    return { kind: 'response', response: failure('the persona has no account bound to it, so there is nowhere to publish. Bind one first: accounts_write (action: set_persona_publishing) with persona and an account id from accounts (action: list); it replaces every publishing account the persona has, and passing accounts here cannot help when the persona has none.') };
  }
  const note = `the persona's bound accounts: ${[...bound].map(([provider, ids]) => `${provider} (${ids.join(', ')})`).join('; ')}`;
  return { kind: 'ok', value: { accounts: bound, note } };
}

type CheckedImage = { buffer: Buffer; mimeType: string };

async function readCheckedImage(imagePath: string): Promise<Resolved<CheckedImage>> {
  let image: CheckedImage;
  try {
    image = await readLocalImage(imagePath);
  } catch (error) {
    return { kind: 'response', response: failure(getErrorMessage(error)) };
  }
  if (image.mimeType !== 'image/jpeg' && image.mimeType !== 'image/png') {
    return { kind: 'response', response: failure('Image posts take a JPEG or PNG; convert the WebP first.') };
  }
  return { kind: 'ok', value: image };
}

async function uploadLocalImage(client: PostEngineerClient, imagePath: string): Promise<Resolved<string>> {
  const image = await readCheckedImage(imagePath);
  if (image.kind === 'response') return image;
  const uploadId = await uploadBytes(client, 'media', image.value.mimeType, new Uint8Array(image.value.buffer));
  return { kind: 'ok', value: uploadId };
}

async function resolveImagePaths(
  client: PostEngineerClient,
  imagePaths: string[],
): Promise<Resolved<PublishExistingInput['media']>> {
  const images: CheckedImage[] = [];
  for (const imagePath of imagePaths) {
    const image = await readCheckedImage(imagePath);
    if (image.kind === 'response') return image;
    images.push(image.value);
  }
  const uploadIds: string[] = [];
  for (const image of images) {
    uploadIds.push(await uploadBytes(client, 'media', image.mimeType, new Uint8Array(image.buffer)));
  }
  const [first] = uploadIds;
  if (first === undefined) return { kind: 'response', response: failure('imagePaths needs at least two images.') };
  return { kind: 'ok', value: { kind: 'upload', uploadId: first, uploadIds } };
}

async function resolveMedia(client: PostEngineerClient, args: PublishExistingArgs): Promise<Resolved<PublishExistingInput['media']>> {
  if (args.mediaKind === 'text') return { kind: 'ok', value: { kind: 'text' } };
  if (args.mediaKind === 'upload' && args.uploadId !== undefined) {
    return {
      kind: 'ok',
      value: { kind: 'upload', uploadId: args.uploadId, ...(args.uploadIds === undefined ? {} : { uploadIds: args.uploadIds }) },
    };
  }
  if (args.imagePaths !== undefined) return resolveImagePaths(client, args.imagePaths);
  if (args.imagePath !== undefined) {
    const uploaded = await uploadLocalImage(client, args.imagePath);
    if (uploaded.kind === 'response') return uploaded;
    return { kind: 'ok', value: { kind: 'upload', uploadId: uploaded.value } };
  }
  return { kind: 'response', response: failure(`mediaKind ${args.mediaKind} needs its media reference.`) };
}

function summary(result: PublishExistingResult, mediaKind: string, resolvedNote: string, idempotencyKey: string): string {
  const resolved = resolvedNote === '' ? '' : `Resolved: ${resolvedNote}.\n`;
  if (result.mode === 'scheduled') {
    const posts = result.slots.map((slot) => `- postId ${slot.id} at ${slot.slot_at} (${slot.status})`).join('\n');
    return (
      `${resolved}Scheduled existing ${mediaKind}${result.replayed ? ' (replayed: the same request was already scheduled)' : ''}.\n` +
      `Schedule ${result.scheduleId}.\n${posts}\n` +
      warningSentences(result) +
      JSON.stringify({
        success: true,
        mode: 'scheduled',
        idempotencyKey,
        replayed: result.replayed,
        scheduleId: result.scheduleId,
        posts: result.slots.map((slot) => ({ postId: slot.id, publishAt: slot.slot_at, title: slot.title, status: slot.status })),
        ...warningsJson(result),
      })
    );
  }
  if (result.mode === 'asap' && 'queued' in result) {
    return (
      `${resolved}Queued existing ${mediaKind}${result.replayed ? ' (replayed: the same request was already queued)' : ''}: ` +
      `postId ${result.slot.id} is due now (status ${result.slot.status}). ` +
      `It publishes in the background, so nothing is live yet: poll posts (action: get, postId: ${result.slot.id}) until its status is published or failed, and read the per-account results and links there.\n` +
      warningSentences(result) +
      JSON.stringify({
        success: true,
        mode: 'asap',
        idempotencyKey,
        status: 'queued',
        replayed: result.replayed,
        postId: result.slot.id,
        publishAt: result.slot.slotAt,
        ...warningsJson(result),
      })
    );
  }
  return publishedSummary(result, mediaKind, resolved, idempotencyKey);
}

function publishedSummary(result: Extract<PublishExistingResult, { publishes: unknown }>, mediaKind: string, resolved: string, idempotencyKey: string): string {
  const lines = result.publishes.map((publish) => {
    const accounts = publish.results
      .map((account) => {
        if (account.success) {
          const link = account.videoUrl ?? account.permalink ?? account.postId ?? account.videoId ?? '';
          return `- ${account.accountId}: published${link ? ` (${link})` : ''}${publishWarningSuffix(account)}`;
        }
        return `- ${account.accountId}: FAILED — ${account.error ?? 'unknown error'}`;
      })
      .join('\n');
    return `${publish.provider}: ${publish.success ? 'published' : 'FAILED'}\n${accounts}`;
  });
  const outcome = result.replayed
    ? 'replayed from the first call: nothing was posted again'
    : result.success
      ? 'all networks succeeded'
      : 'some networks failed';
  return (
    `${resolved}Published existing ${mediaKind} (${outcome}).\n${lines.join('\n')}\n` +
    warningSentences(result) +
    JSON.stringify({
      success: result.success,
      mode: 'asap',
      idempotencyKey,
      replayed: result.replayed,
      mediaKind: result.mediaKind,
      publishes: result.publishes,
      logId: result.logId,
      ...warningsJson(result),
    })
  );
}

function providerRulesFailure(providers: Provider[], input: PublishExistingArgs): string | null {
  const commenters = providers.filter((provider) => postsFirstComment(provider));
  if ((input.firstComment === undefined || input.firstComment.trim() === '') && commenters.length > 0) {
    return `firstComment is required for ${commenters.join(', ')}: those networks post a first comment. Send firstComment with the publish call.`;
  }
  const textOnly = providers.filter((provider) => isTextOnlyProvider(provider));
  if (input.mediaKind === 'text' && textOnly.length !== providers.length) {
    const notText = providers.filter((provider) => !isTextOnlyProvider(provider));
    return `mediaKind text goes to ${TEXT_ONLY_PROVIDERS.join(', ')} only; drop the ${notText.join(', ')} account(s).`;
  }
  if (input.mediaKind === 'text' && (input.title.trim() === '' || input.description.trim() === '')) {
    return `${textOnly.join(', ')} publish text only: title and description are the post and must not be blank.`;
  }
  if (input.mediaKind !== 'text' && textOnly.length > 0) {
    return textOnly.length === providers.length
      ? `${textOnly.join(', ')} publish text only: use mediaKind text (no uploadId or imagePath).`
      : `cannot mix text-only providers (${textOnly.join(', ')}) with media providers in one call.`;
  }
  const videoOnly = providers.filter((provider) => !isImageProvider(provider));
  if (input.mediaKind === 'image' && videoOnly.length > 0) {
    return `images go to ${IMAGE_PROVIDERS.join(', ')} only; drop the ${videoOnly.join(', ')} account(s).`;
  }
  return null;
}

export async function handlePublishExisting(client: PostEngineerClient, args: PublishExistingArgs, remote = false): Promise<McpToolResponse> {
  const parsed = PublishExistingSchema.safeParse(args);
  if (!parsed.success) {
    return failure(parsed.error.issues.map((issue) => `${issue.path.join('.') || '(input)'}: ${issue.message}`).join('; '));
  }
  const input = parsed.data;
  const idempotencyKey = input.idempotencyKey ?? randomUUID();
  const resolvedPrompt = resolveSkillPath(input, remote);
  if (resolvedPrompt.kind === 'error') return failure(resolvedPrompt.message);
  const decisionFailure = promptDecisionFailure(resolvedPrompt.resolved);
  if (decisionFailure !== null) return failure(decisionFailure);
  try {
    const targets = await resolveTargets(client, input);
    if (targets.kind === 'response') return targets.response;
    const providers = [...targets.value.accounts.keys()];
    const rulesFailure = providerRulesFailure(providers, input);
    if (rulesFailure !== null) return failure(rulesFailure);
    const media = await resolveMedia(client, input);
    if (media.kind === 'response') return media.response;
    const result = await publishExisting(client, {
      media: media.value,
      accounts: Object.fromEntries(targets.value.accounts),
      title: input.title,
      description: input.description,
      caption: input.caption,
      firstComment: input.firstComment,
      personaId: input.personaId,
      mode: input.mode,
      publishAt: input.publishAt,
      timezone: input.timezone,
      tags: input.tags,
      privacyStatus: input.privacyStatus,
      scheduleMode: input.scheduleMode,
      boardId: input.boardId,
      promptVersionId: input.promptVersionId,
      promptRef: resolvedPrompt.resolved.promptRef,
      thumbnailUploadId: input.thumbnailUploadId,
      scriptId: input.scriptId,
      experimentAssignmentId: input.experimentAssignmentId,
      idempotencyKey,
    });
    const partialFailure = 'publishes' in result && result.success === false;
    return {
      content: [{ type: 'text', text: summary(result, input.mediaKind, targets.value.note, idempotencyKey) }],
      ...(partialFailure ? { isError: true } : {}),
    };
  } catch (error) {
    if (error instanceof ApiError) {
      return {
        content: [
          {
            type: 'text',
            text: `Error in publish_video · publish_existing: ${JSON.stringify({ ...apiErrorBody(error, 'publish_video', 'publish_existing'), idempotencyKey })}`,
          },
        ],
        isError: true,
      };
    }
    return failure(getErrorMessage(error), idempotencyKey);
  }
}
