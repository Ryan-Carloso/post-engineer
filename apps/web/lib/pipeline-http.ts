import { NextResponse } from 'next/server';
import type { PipelineFailure } from '@/lib/pipeline-posts';

export function pipelineFailureResponse(failure: PipelineFailure): NextResponse {
  if (failure.status === 403 && 'code' in failure && failure.code === 'persona_scope_denied') {
    return NextResponse.json(
      { success: false, error: failure.error, code: failure.code, personaId: failure.personaId },
      { status: 403 },
    );
  }
  return NextResponse.json({ success: false, error: failure.error }, { status: failure.status });
}
