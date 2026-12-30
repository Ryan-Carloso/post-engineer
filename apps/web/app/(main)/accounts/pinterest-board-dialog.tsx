'use client';

import { useId, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { LoadingCenter } from '@/components/ui/loading-center';
import { ModalShell } from '@/components/ui/modal-shell';
import { SelectField } from '@/components/ui/select';
import { accountOption } from '@/lib/account-options';
import { useI18n } from '@/lib/i18n/provider';
import { usePinterestAccountsQuery } from '@/lib/pinterest-accounts';
import { usePinterestBoardDialog, usePinterestBoardsQuery, useSaveDefaultBoardMutation, type BoardOption } from '@/lib/pinterest-boards';
import type { PinterestAccountData } from '@/lib/providers/registry';

const PINTEREST_URL = 'https://www.pinterest.com/';

export function PinterestBoardDialog(): ReactNode {
  const request = usePinterestBoardDialog((state) => state.request);
  const close = usePinterestBoardDialog((state) => state.close);
  const accountsQuery = usePinterestAccountsQuery();
  if (request === null) return null;
  const account = accountsQuery.data?.accounts.find(({ providerAccountId }) => providerAccountId === request.accountId);
  if (account === undefined || (request.onlyIfMissing && account.defaultBoard !== undefined)) return null;
  return <BoardDialog key={account.providerAccountId} account={account} onClose={close} />;
}

function BoardDialog({ account, onClose }: { account: PinterestAccountData; onClose: () => void }): ReactNode {
  const { t } = useI18n();
  const titleId = useId();
  const boardsQuery = usePinterestBoardsQuery(account.providerAccountId);
  return (
    <ModalShell aria-labelledby={titleId} onEscapeClose={onClose} onBackdropClose={onClose} className="max-w-md">
      <h2 id={titleId} className="text-lg font-bold text-ink">{t('accounts.boardTitle')}</h2>
      <p className="mt-1 truncate text-sm text-muted-text" data-ui-diff-mask="">{accountOption(account).label}</p>
      <div className="mt-5">
        {boardsQuery.isFetching && (boardsQuery.data === undefined || boardsQuery.data.length === 0)
          ? <LoadingCenter label={t('accounts.boardLoading')} />
          : <BoardChoice account={account} boards={boardsQuery.data} onRetry={() => void boardsQuery.refetch()} onClose={onClose} />}
      </div>
    </ModalShell>
  );
}

function BoardChoice({ account, boards, onRetry, onClose }: {
  account: PinterestAccountData;
  boards: BoardOption[] | undefined;
  onRetry: () => void;
  onClose: () => void;
}): ReactNode {
  const { t } = useI18n();
  if (boards === undefined) {
    return (
      <>
        <InlineFieldError className="mt-0" message={t('accounts.boardLoadError')} />
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>{t('accounts.boardLater')}</Button>
          <Button type="button" onClick={onRetry}>{t('accounts.tryAgain')}</Button>
        </div>
      </>
    );
  }
  if (boards.length === 0) {
    return (
      <>
        <InlineFieldError className="mt-0" data-testid="pinterest-no-boards" message={t('accounts.boardNone')} />
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button asChild variant="outline">
            <a href={PINTEREST_URL} target="_blank" rel="noopener noreferrer">{t('accounts.boardOpenPinterest')}</a>
          </Button>
          <Button type="button" onClick={onRetry}>{t('accounts.boardCheckAgain')}</Button>
        </div>
      </>
    );
  }
  return <BoardForm account={account} boards={boards} onClose={onClose} />;
}

function initialBoard(boards: readonly BoardOption[], current: string | undefined): string | null {
  if (boards.length === 1) return boards[0].id;
  return boards.some((board) => board.id === current) && current !== undefined ? current : null;
}

function BoardForm({ account, boards, onClose }: { account: PinterestAccountData; boards: BoardOption[]; onClose: () => void }): ReactNode {
  const { t } = useI18n();
  const fieldId = useId();
  const save = useSaveDefaultBoardMutation();
  const [boardId, setBoardId] = useState(() => initialBoard(boards, account.defaultBoard?.id));
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (boardId !== null) save.mutate({ accountId: account.providerAccountId, boardId }, { onSuccess: onClose });
      }}
    >
      <FieldLabel htmlFor={fieldId}>{t('accounts.boardLabel')}</FieldLabel>
      <SelectField
        id={fieldId}
        data-testid="pinterest-board-select"
        value={boardId}
        disabled={save.isPending}
        placeholder={t('accounts.boardChoose')}
        onValueChange={setBoardId}
        options={boards.map((board) => ({ value: board.id, label: board.name }))}
        className="mt-1.5"
      />
      {save.isError ? <InlineFieldError message={t('accounts.boardSaveError')} /> : null}
      <div className="mt-5 flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>{t('accounts.boardLater')}</Button>
        <Button type="submit" disabled={boardId === null || save.isPending}>{t('accounts.boardSave')}</Button>
      </div>
    </form>
  );
}
