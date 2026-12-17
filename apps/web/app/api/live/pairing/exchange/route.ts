import { NextResponse } from 'next/server';
import { withApiErrorReporting } from '@/lib/api-error-reporting';
import { ExchangePairingBodySchema } from '@/lib/contracts/live';
import { liveOutcomeResponse, liveService, readLiveBody } from '@/lib/live-route';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';

const ROUTE = 'POST /api/live/pairing/exchange';

async function postHandler(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.livePairingExchange);
  if (limited) return limited;
  const body = await readLiveBody(request, ROUTE, ExchangePairingBodySchema);
  if (body instanceof NextResponse) return body;
  const outcome = await liveService().exchange(body.pairingCode);
  return liveOutcomeResponse(ROUTE, outcome);
}

export const POST = withApiErrorReporting(ROUTE, postHandler);
