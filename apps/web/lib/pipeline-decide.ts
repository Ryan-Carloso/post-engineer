import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import type { PipelineDecision } from '@/lib/contracts/persona-pipeline';
import { oneItem } from '@/lib/pipeline-item-view';

export async function decideForOwner(
  userId: string,
  itemId: string,
  decision: PipelineDecision,
  nodeId: string,
  comment: string | null,
  now: string,
  route: string,
): Promise<NextResponse> {
  const { data, error } = await createSupabaseServiceClient()
    .from('persona_pipeline_items')
    .select('id')
    .eq('id', itemId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    return apiErrorResponse(500, 'Failed to load the pipeline item.', { route, code: ERROR_CODES.INTERNAL_ERROR, cause: error });
  }
  if (data === null) {
    return apiErrorResponse(404, 'Pipeline item not found.', {
      route,
      code: ERROR_CODES.PIPELINE_ITEM_NOT_FOUND,
      field: 'itemId',
    });
  }
  const result = await createSupabaseServiceClient().rpc('decide_pipeline_item', {
    p_user_id: userId,
    p_item_id: itemId,
    p_decision: decision,
    p_comment: comment,
    p_now: now,
    p_expected_node_id: nodeId,
  });
  return oneItem(route, result.data, result.error, 'missing');
}

export async function rejectForOwner(
  userId: string,
  itemId: string,
  claimToken: string,
  comment: string,
  now: string,
  route: string,
): Promise<NextResponse> {
  const { data, error } = await createSupabaseServiceClient()
    .from('persona_pipeline_items')
    .select('id')
    .eq('id', itemId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    return apiErrorResponse(500, 'Failed to load the pipeline item.', { route, code: ERROR_CODES.INTERNAL_ERROR, cause: error });
  }
  if (data === null) {
    return apiErrorResponse(404, 'Pipeline item not found.', {
      route,
      code: ERROR_CODES.PIPELINE_ITEM_NOT_FOUND,
      field: 'itemId',
    });
  }
  const result = await createSupabaseServiceClient().rpc('reject_pipeline_item', {
    p_user_id: userId,
    p_item_id: itemId,
    p_comment: comment,
    p_now: now,
    p_machine: false,
    p_claim_token: claimToken,
  });
  return oneItem(route, result.data, result.error, 'missing');
}
