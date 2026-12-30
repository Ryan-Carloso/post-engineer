'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import { parseJsonBody, throwForBadResponse } from '@/lib/api-response';
import { CreatePinterestBoardResponseSchema, SetPinterestDefaultBoardResponseSchema } from '@/lib/contracts/accounts';
import type { ServerAccountPayload } from '@/lib/social-accounts-queries';

export interface BoardOption {
  id: string;
  name: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseBoards(payload: unknown): BoardOption[] {
  if (!isRecord(payload) || !Array.isArray(payload.boards)) return [];
  const boards: BoardOption[] = [];
  for (const item of payload.boards) {
    if (!isRecord(item) || typeof item.id !== 'string') continue;
    const name = typeof item.name === 'string' && item.name !== '' ? item.name : item.id;
    boards.push({ id: item.id, name });
  }
  return boards;
}

async function fetchPinterestBoards(accountId: string): Promise<BoardOption[]> {
  const response = await fetch(
    `/api/pinterest/boards?accountId=${encodeURIComponent(accountId)}`,
  );
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok || !isRecord(payload) || payload.success !== true) {
    throw new Error('pinterest boards request failed');
  }
  return parseBoards(payload);
}

export function usePinterestBoardsQuery(accountId: string | null) {
  return useQuery<BoardOption[]>({
    queryKey: ['pinterest-boards', accountId],
    queryFn: () => fetchPinterestBoards(accountId ?? ''),
    enabled: accountId !== null,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

interface BoardRequest {
  accountId: string;
  onlyIfMissing: boolean;
}

interface BoardDialogState {
  request: BoardRequest | null;
  open: (request: BoardRequest) => void;
  close: () => void;
}

export const usePinterestBoardDialog = create<BoardDialogState>()((set) => ({
  request: null,
  open: (request) => set({ request }),
  close: () => set({ request: null }),
}));

export function pinterestBoardOpener(accountId: string | null): (() => void) | null {
  if (accountId === null) return null;
  return () => usePinterestBoardDialog.getState().open({ accountId, onlyIfMissing: false });
}

async function saveDefaultBoard(input: { accountId: string; boardId: string }): Promise<BoardOption> {
  const response = await fetch('/api/pinterest/boards', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!response.ok) await throwForBadResponse(response, 'Failed to save the Pinterest board');
  return SetPinterestDefaultBoardResponseSchema.parse(await parseJsonBody<unknown>(response)).board;
}

async function createBoard(input: { accountId: string; name: string }): Promise<BoardOption> {
  const response = await fetch('/api/pinterest/boards', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!response.ok) await throwForBadResponse(response, 'Failed to create the Pinterest board');
  return CreatePinterestBoardResponseSchema.parse(await parseJsonBody<unknown>(response)).board;
}

function useDefaultBoardMutation<TInput extends { accountId: string }>(
  mutationFn: (input: TInput) => Promise<BoardOption>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (board, { accountId }) => {
      queryClient.setQueryData<ServerAccountPayload>(['social-accounts'], (current) => current && {
        ...current,
        accounts: current.accounts.map((account) => (
          account.provider === 'pinterest' && account.providerAccountId === accountId
            ? { ...account, defaultBoard: board }
            : account
        )),
      });
      void queryClient.invalidateQueries({ queryKey: ['social-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['pinterest-boards', accountId] });
    },
  });
}

export function useSaveDefaultBoardMutation() {
  return useDefaultBoardMutation(saveDefaultBoard);
}

export function useCreateBoardMutation() {
  return useDefaultBoardMutation(createBoard);
}
