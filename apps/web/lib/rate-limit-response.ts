import { NextResponse } from 'next/server';
import type { RateLimitDecision } from '@/lib/rate-limit-shared';

export function rateLimitedResponse(decision: RateLimitDecision, limit: number, message: string): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: message,
      errorType: 'RATE_LIMITED',
      retryAfterSeconds: decision.retryAfterSeconds,
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(decision.retryAfterSeconds),
        'X-RateLimit-Limit': String(limit),
        'X-RateLimit-Remaining': String(decision.remaining),
      },
    },
  );
}
