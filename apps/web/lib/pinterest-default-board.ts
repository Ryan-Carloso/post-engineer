import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { AccountNotFoundError, ValidationError } from '@/lib/errors';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import type { PinterestBoard } from '@/lib/contracts/accounts';

export async function savePinterestDefaultBoard(
  userId: string,
  accountId: string,
  board: PinterestBoard,
): Promise<void> {
  const { data, error } = await createSupabaseServiceClient()
    .from('social_accounts')
    .update({
      pinterest_board_id: board.id,
      pinterest_board_name: board.name,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', userId)
    .eq('provider', 'pinterest')
    .eq('provider_account_id', accountId)
    .select('id');
  if (error) throw new Error(`Failed to save the Pinterest default board: ${error.message}`);
  if (data === null || data.length === 0) {
    throw new AccountNotFoundError(`Social account not found for pinterest/${accountId}`);
  }
}

export async function loadPinterestDefaultBoards(
  supabase: SupabaseClient,
  userId: string,
  accountIds: readonly string[],
): Promise<Map<string, string>> {
  const boards = new Map<string, string>();
  if (accountIds.length === 0) return boards;
  const { data, error } = await supabase
    .from('social_accounts')
    .select('provider_account_id, pinterest_board_id')
    .eq('user_id', userId)
    .eq('provider', 'pinterest')
    .in('provider_account_id', [...accountIds]);
  if (error) throw new Error(`Failed to load the Pinterest default boards: ${error.message}`);
  for (const row of Array.isArray(data) ? data : []) {
    const { provider_account_id: accountId, pinterest_board_id: boardId } = row as Record<string, unknown>;
    if (typeof accountId === 'string' && typeof boardId === 'string' && boardId !== '') boards.set(accountId, boardId);
  }
  return boards;
}

export async function requirePinterestBoard(
  supabase: SupabaseClient,
  userId: string,
  accountIds: readonly string[],
  boardId: string | null,
  field: string,
): Promise<string> {
  if (boardId !== null && boardId.trim() !== '') return boardId.trim();
  if (accountIds.length !== 1) {
    throw new ValidationError(`Pinterest publishing needs a board: a board belongs to one account, so set ${field}.`, field);
  }
  const saved = (await loadPinterestDefaultBoards(supabase, userId, accountIds)).get(accountIds[0]);
  if (saved === undefined) {
    throw new ValidationError(
      `Pinterest publishing needs a board: set ${field}, or choose the default board of this account on the Channels page.`,
      field,
    );
  }
  return saved;
}
