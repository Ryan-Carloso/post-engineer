import { NextRequest, NextResponse } from 'next/server';
import { assertAccessActive } from '@/lib/access';
import type { ApprovalMode } from '@/lib/api-keys';
import { logger } from '@/lib/logger';
import { ValidationError } from '@/lib/errors';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { buildUploadErrorResponse } from '@/lib/upload/handlers';
import { publishContent } from '@/lib/upload/publish-content';
import { SOCIAL_PROVIDERS, isSocialProvider, type SocialProvider } from '@/lib/providers/registry';
import { PUBLISH_ACCOUNT_FIELDS, isCommentProvider } from '@/lib/contracts/providers';
import { checkFirstComment, FIRST_COMMENT_FIELD } from '@/lib/contracts/first-comment';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { gateFailureExtra, resolveDirectPublishGate, resolveLegacyPublishGate, validateDirectPersonaBinding } from '@/lib/pipeline-legacy-publish';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { boundedFormDataFailureResponse, readBoundedFormData } from '@/lib/upload/bounded-form-data';
import { UPLOAD_CONTENT_MAX_BODY_BYTES, hasOversizeMedia } from '@/lib/upload/upload-content-limits';
import { VIDEO_TOO_LARGE_MESSAGE } from '@/lib/contracts/upload-types';

type UploadAuth =
  | { kind: 'session'; userId: string; isApiKey?: boolean; keyId?: string; personaIds?: string[] | null; approvalMode?: ApprovalMode }
  | { kind: 'denied'; error: NextResponse };

async function authenticateUpload(request: NextRequest): Promise<UploadAuth> {
  const session = await requireSupabaseSession(request);
  if (session.auth) {
    return {
      kind: 'session',
      userId: session.auth.userId,
      isApiKey: session.auth.isApiKey,
      keyId: session.auth.keyId,
      personaIds: session.auth.personaIds,
      approvalMode: session.auth.approvalMode,
    };
  }

  return {
    kind: 'denied',
    error:
      session.error ??
      NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 }),
  };
}

function requiredDirectFields(formData: FormData, provider: SocialProvider): { personaId: string; accountIds: string[] } {
  const personaId = formData.get('personaId');
  if (typeof personaId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(personaId.trim())) {
    throw new ValidationError('personaId is required: publish under a persona.', 'personaId');
  }
  const firstComment = checkFirstComment(formData.get(FIRST_COMMENT_FIELD));
  if (!firstComment.ok) throw new ValidationError(firstComment.error, 'firstComment');
  if (isCommentProvider(provider) && firstComment.value === null) {
    throw new ValidationError('firstComment is required: the selected network posts a first comment.', 'firstComment');
  }
  const accountIds = formData
    .getAll(PUBLISH_ACCOUNT_FIELDS[provider])
    .filter((accountId): accountId is string => typeof accountId === 'string');
  return { personaId: personaId.trim(), accountIds };
}

async function directGateFailure(
  upload: Extract<UploadAuth, { kind: 'session' }>,
  userId: string,
  provider: SocialProvider,
  personaId: string,
  accountIds: string[],
): Promise<NextResponse | null> {
  const supabase = createSupabaseServiceClient();
  const personaGate = resolveLegacyPublishGate(upload, personaId);
  if (!personaGate.ok) {
    return NextResponse.json(
      { success: false, error: personaGate.failure.error, ...gateFailureExtra(personaGate.failure) },
      { status: personaGate.failure.status },
    );
  }
  const gate = await resolveDirectPublishGate(supabase, upload, provider, accountIds);
  if (!gate.ok) {
    return NextResponse.json(
      {
        success: false,
        error: gate.failure.error,
        ...(gate.failure.code !== undefined
          ? { code: gate.failure.code, personaId: gate.failure.personaId }
          : {}),
      },
      { status: gate.failure.status },
    );
  }
  if (gate.approvalMode === 'approval') {
    return NextResponse.json(
      { success: false, error: 'Approval-mode API keys cannot publish directly.' },
      { status: 403 },
    );
  }
  const binding = await validateDirectPersonaBinding(supabase, userId, personaId, provider, accountIds);
  if (binding !== null) {
    return NextResponse.json(
      { success: false, error: binding.failure.error, code: binding.failure.code, field: binding.failure.field },
      { status: binding.failure.status },
    );
  }
  return null;
}

async function postHandler(request: NextRequest) {
  const logId = logger.generateLogId();
  const startTime = Date.now();

  try {
    const upload = await authenticateUpload(request);
    if (upload.kind === 'denied') return upload.error;

    const bounded = await readBoundedFormData(request, UPLOAD_CONTENT_MAX_BODY_BYTES);
    if (!bounded.ok) return boundedFormDataFailureResponse(bounded);
    const formData = bounded.formData;
    if (hasOversizeMedia(formData)) {
      return NextResponse.json(
        { success: false, error: VIDEO_TOO_LARGE_MESSAGE, code: 'VIDEO_UPLOAD_TOO_LARGE' },
        { status: 413 },
      );
    }

    const userId = upload.userId;
    const provider = formData.get('provider');

    if (!isSocialProvider(provider)) {
      throw new ValidationError(
        `Invalid provider. Use one of: ${SOCIAL_PROVIDERS.join(', ')}`,
        'provider',
      );
    }

    const { personaId, accountIds } = requiredDirectFields(formData, provider);
    const gateFailure = await directGateFailure(upload, userId, provider, personaId, accountIds);
    if (gateFailure !== null) return gateFailure;

    const rateProfile =
      provider === 'youtube'
        ? RATE_LIMITS.youtubeUpload
        : provider === 'pinterest'
          ? RATE_LIMITS.pinterestUpload
          : RATE_LIMITS.instagramPost;
    const limited = await applyRateLimit(request, rateProfile, userId);
    if (limited) return limited;
    const blocked = await assertAccessActive(userId, { route: 'POST /api/upload-content' });
    if (blocked) return blocked;

    logger.info('[upload-content] request recebido', {
      logId,
      metadata: {
        provider,
        userId,
        fields: Array.from(formData.keys()),
      },
    });

    logger.logUploadStart(logId, {
      endpoint: '/api/upload-content',
      method: 'POST',
      timestamp: new Date().toISOString(),
    });

    const result = await publishContent({
      provider,
      userId,
      formData,
      scopeKeyRaw: formData.get('publishScopeKey'),
      logId,
      startTime,
    });
    if (!result.ok) {
      logger.error('[upload-content] ERRO', result.cause, { logId });
      return buildUploadErrorResponse(result.cause, logId, startTime);
    }
    const response = result.response;
    return NextResponse.json(response);
  } catch (error) {
    logger.error('[upload-content] ERRO', error, { logId });
    return buildUploadErrorResponse(error, logId, startTime);
  }
}

export const POST = withApiErrorReporting('POST /api/upload-content', postHandler, { getUserId: resolveReportingUserId });
