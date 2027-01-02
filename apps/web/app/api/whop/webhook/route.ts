import { NextResponse } from 'next/server';
import { withApiErrorReporting } from '@/lib/api-error-reporting';
import { logger } from '@/lib/logger';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { readBoundedText } from '@/lib/oauth/dcr-limits';
import { bodyTooLargeResponse } from '@/lib/request-body';
import { extractWhopEvent, verifyWhopWebhookSignature, whopWebhookIsRecent } from '@/lib/whop/whop-core';
import { whopConfig } from '@/lib/whop/whop-client';
import { whopService } from '@/lib/whop/whop-route';
import { WhopStore } from '@/lib/whop/whop-store';

const ROUTE = 'POST /api/whop/webhook';
const WEBHOOK_BODY_MAX_BYTES = 1024 * 1024;

function invalidSignature(): NextResponse {
  return NextResponse.json({ success: false, error: 'Invalid webhook signature.' }, { status: 401 });
}

async function postHandler(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.whopWebhook);
  if (limited) return limited;
  const webhookId = request.headers.get('webhook-id');
  const timestamp = request.headers.get('webhook-timestamp');
  const signature = request.headers.get('webhook-signature');
  if (webhookId === null || timestamp === null || signature === null) {
    return NextResponse.json({ success: false, error: 'Missing webhook signature headers.' }, { status: 400 });
  }
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!whopWebhookIsRecent(timestamp, nowSeconds)) return invalidSignature();
  let secret: string;
  try {
    secret = whopConfig().webhookSecret;
  } catch (error) {
    logger.error('[whop] webhook received but Whop is not configured', error);
    return NextResponse.json({ success: false, error: 'Webhook not configured.' }, { status: 503 });
  }
  const body = await readBoundedText(request, WEBHOOK_BODY_MAX_BYTES);
  if (!body.ok) return bodyTooLargeResponse(ROUTE, WEBHOOK_BODY_MAX_BYTES);
  const rawBody = body.text;
  const valid = verifyWhopWebhookSignature({
    secret,
    webhookId,
    timestamp,
    signatureHeader: signature,
    rawBody,
    nowSeconds,
  });
  if (!valid) return invalidSignature();
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody) as unknown;
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON body.' }, { status: 400 });
  }
  const event = extractWhopEvent(payload);
  const store = new WhopStore();
  const fresh = await store.recordWebhookEvent(webhookId, event.eventType, event.businessId);
  if (!fresh) return NextResponse.json({ success: true, duplicate: true });
  try {
    await whopService().processWebhookEvent(payload);
    await store.markWebhookProcessed(webhookId);
  } catch (error) {
    logger.error('[whop] webhook processing failed', error, { eventType: event.eventType });
    return NextResponse.json({ success: false, error: 'Webhook processing failed.' }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}

export const POST = withApiErrorReporting(ROUTE, postHandler);
