'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { ModalShell } from '@/components/ui/modal-shell';
import { sameEmail } from '@/lib/account-deletion/contract';
import { leaveSession, requestAccountDeletion, type DeletionOutcome } from '@/lib/account-deletion/request-deletion';
import { useMounted } from '@/hooks/use-mounted';
import { useSessionQuery } from '@/lib/api';
import { useI18n } from '@/lib/i18n/provider';
import { INPUT_CLASS } from '@/lib/ui';

type Problem = Exclude<DeletionOutcome, { kind: 'deleted' }>;

const PROBLEM_KEYS = {
  signIn: 'account.deleteSignIn',
  publishing: 'account.deletePublishing',
  networks: 'account.deleteNetworks',
  refused: 'account.deleteRefused',
  incomplete: 'account.deleteIncomplete',
} as const;

function DeleteAccountModal({ email, onClose }: { email: string; onClose: () => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const networks = problem?.kind === 'networks' ? problem.networks : null;
  const needsSignIn = problem?.kind === 'signIn';

  const handleDelete = async (): Promise<void> => {
    setPending(true);
    setProblem(null);
    const outcome = await requestAccountDeletion({ email: typed, leaveScheduledOnNetworks: networks !== null });
    if (outcome.kind === 'deleted') {
      await leaveSession(queryClient, '/login');
      return;
    }
    setProblem(outcome);
    setPending(false);
  };

  const confirmLabel = (): string => {
    if (pending) return t('account.deletePending');
    return networks === null ? t('account.deleteConfirm') : t('account.deleteAnyway');
  };

  return (
    <ModalShell
      role="alertdialog"
      aria-labelledby="delete-account-title"
      aria-describedby="delete-account-desc"
      data-testid="delete-account-dialog"
      onEscapeClose={pending ? undefined : onClose}
      className="max-h-[90vh] max-w-lg overflow-y-auto"
    >
      <h2 id="delete-account-title" className="text-lg font-semibold text-ink">
        {t('account.deleteTitle')}
      </h2>
      <div id="delete-account-desc" className="mt-2 space-y-3 text-sm leading-6 text-muted-text">
        <p>{t('account.deleteGone')}</p>
        <p>{t('account.deleteStays')}</p>
        <p>{t('account.deleteSeat')}</p>
      </div>
      <FieldLabel htmlFor="delete-account-email" className="mt-5">
        {t('account.deleteTypeEmail', { email })}
      </FieldLabel>
      <input
        id="delete-account-email"
        type="email"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        autoComplete="off"
        disabled={pending}
        data-testid="delete-account-email"
        className={INPUT_CLASS}
      />
      {pending && (
        <p role="status" className="mt-3 text-sm text-muted-text">
          {t('account.deletePendingHint')}
        </p>
      )}
      {problem !== null && (
        <InlineFieldError
          className="mt-3"
          data-testid="delete-account-problem"
          message={t(PROBLEM_KEYS[problem.kind], networks === null ? undefined : { networks: networks.join(', ') })}
        />
      )}
      <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          disabled={pending}
          className="min-h-11 rounded-lg px-5 py-2.5 text-sm font-semibold text-ink-soft hover:bg-sunken hover:text-ink-soft"
        >
          {t('account.deleteCancel')}
        </Button>
        {needsSignIn ? (
          <Button
            type="button"
            onClick={() => void leaveSession(queryClient, '/login?next=/account')}
            data-testid="delete-account-sign-in"
            className="min-h-11 rounded-lg px-5 py-2.5 text-sm font-semibold"
          >
            {t('account.deleteSignInAgain')}
          </Button>
        ) : (
          <Button
            type="button"
            variant="destructive"
            onClick={() => void handleDelete()}
            disabled={pending || !sameEmail(typed, email)}
            data-testid="delete-account-confirm"
            className="min-h-11 rounded-lg px-5 py-2.5 text-sm font-semibold"
          >
            {confirmLabel()}
          </Button>
        )}
      </div>
    </ModalShell>
  );
}

export function DeleteAccountSection() {
  const { t } = useI18n();
  const mounted = useMounted();
  const email = useSessionQuery().data?.email;
  const [open, setOpen] = useState(false);
  if (!mounted || email === undefined || email === '') return null;
  return (
    <section className="flex items-center justify-between gap-4 border-t border-hairline pt-6">
      <p className="text-sm text-muted-text">{t('account.deleteSectionHint')}</p>
      <Button
        type="button"
        variant="outline"
        onClick={() => setOpen(true)}
        data-testid="delete-account-open"
        className="min-h-11 shrink-0 rounded-lg px-5 py-2.5 text-sm font-semibold text-destructive hover:bg-destructive-soft hover:text-destructive"
      >
        {t('account.deleteOpen')}
      </Button>
      {open && <DeleteAccountModal email={email} onClose={() => setOpen(false)} />}
    </section>
  );
}
