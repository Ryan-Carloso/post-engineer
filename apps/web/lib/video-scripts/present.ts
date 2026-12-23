import { z } from 'zod';
import {
  VIDEO_SCRIPT_STATUSES,
  VideoScriptSourceSchema,
  type VideoScript,
  type VideoScriptDetail,
  type VideoScriptStatus,
} from '@/lib/contracts/video-scripts';
import { parseIdentityCardValue, parseSceneValue } from '@/lib/contracts/persona-identity-card';
import { buildIdentityPrompt } from '@/lib/persona-identity-prompt';
import { logger } from '@/lib/logger';

export const VIDEO_SCRIPT_COLUMNS =
  'id, persona_id, prompt_version_id, prompt_ref, title, hook, body, scene, sources, sources_verified_at, status, release_note, created_at, claimed_at';

export const VIDEO_SCRIPT_DETAIL_COLUMNS = `${VIDEO_SCRIPT_COLUMNS}, persona_card`;

export function recordOf(raw: unknown): Record<string, unknown> | null {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}

function nullableString(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === 'string' ? value : undefined;
}

const StoredSourcesSchema = z.array(VideoScriptSourceSchema);

function isStatus(value: unknown): value is VideoScriptStatus {
  return typeof value === 'string' && (VIDEO_SCRIPT_STATUSES as readonly string[]).includes(value);
}

export function presentVideoScript(raw: unknown): VideoScript | null {
  const row = recordOf(raw);
  if (row === null) return null;
  const { id, persona_id: personaId, title, hook, body, status, created_at: createdAt } = row;
  if (
    typeof id !== 'string' ||
    typeof personaId !== 'string' ||
    typeof title !== 'string' ||
    typeof hook !== 'string' ||
    typeof body !== 'string' ||
    typeof createdAt !== 'string' ||
    !isStatus(status)
  ) {
    return null;
  }
  const promptVersionId = nullableString(row.prompt_version_id);
  const promptRef = nullableString(row.prompt_ref);
  const releaseNote = nullableString(row.release_note);
  const claimedAt = nullableString(row.claimed_at);
  const sourcesVerifiedAt = nullableString(row.sources_verified_at);
  if (
    promptVersionId === undefined ||
    releaseNote === undefined ||
    claimedAt === undefined ||
    sourcesVerifiedAt === undefined
  ) {
    return null;
  }
  const scene = parseSceneValue(row.scene);
  if (!scene.ok) return null;
  const sources = StoredSourcesSchema.safeParse(row.sources);
  if (!sources.success) return null;
  return {
    id,
    personaId,
    promptVersionId,
    ...(promptRef === undefined ? {} : { promptRef }),
    title,
    hook,
    body,
    scene: scene.value,
    sources: sources.data,
    sourcesVerifiedAt,
    status,
    releaseNote,
    createdAt,
    claimedAt,
  };
}

function imagePromptOf(script: VideoScript, card: unknown): string | null {
  if (card === null || card === undefined) return null;
  const parsed = parseIdentityCardValue(card, 'persona_card');
  if (!parsed.ok) {
    logger.error('[video-scripts] stored persona card failed validation', new Error(parsed.error), { scriptId: script.id });
    return null;
  }
  return buildIdentityPrompt(parsed.value, script.scene).prompt;
}

export function presentVideoScriptDetail(raw: unknown): VideoScriptDetail | null {
  const script = presentVideoScript(raw);
  if (script === null) return null;
  return { ...script, imagePrompt: imagePromptOf(script, recordOf(raw)?.persona_card) };
}
