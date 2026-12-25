import { NextResponse } from 'next/server';
import { withApiErrorReporting } from '@/lib/api-error-reporting';
import { logger } from '@/lib/logger';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { extractWhopEvent, verifyWhopWebhookSignature } from '@/lib/whop/whop-core';
import { whopConfig } from '@/lib/whop/whop-client';
import { whopService } from '@/lib/whop/whop-route';
import { WhopStore } from '@/lib/whop/whop-store';

const ROUTE = 'POST /api/whop/webhook';

async function postHandler(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.whopWebhook);
  if (limited) return limited;
  const rawBody = await request.text();
  const webhookId = request.headers.get('webhook-id');
  const timestamp = request.headers.get('webhook-timestamp');
  const signature = request.headers.get('webhook-signature');
  if (webhookId === null || timestamp === null || signature === null) {
    return NextResponse.json({ success: false, error: 'Missing webhook signature headers.' }, { status: 400 });
  }
  let secret: string;
  try {
    secret = whopConfig().webhookSecret;
  } catch (error) {
    logger.error('[whop] webhook received but Whop is not configured', error);
    return NextResponse.json({ success: false, error: 'Webhook not configured.' }, { status: 503 });
  }
  const valid = verifyWhopWebhookSignature({
    secret,
    webhookId,
    timestamp,
    signatureHeader: signature,
    rawBody,
    nowSeconds: Math.floor(Date.now() / 1000),
  });
  if (!valid) {
    return NextResponse.json({ success: false, error: 'Invalid webhook signature.' }, { status: 401 });
  }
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
