'use client';

import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { FieldHint, FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { ModalShell } from '@/components/ui/modal-shell';
import {
  deletePersona,
  fetchDeletePreview,
  type DeletePreview,
} from '@/lib/api';
import { Button } from '@/components/ui/button';

interface DeletePersonaModalProps {
  persona: { id: string; name: string } | null;
  onClose: () => void;
  onDeleted: () => void;
}

type Phase = 'loading' | 'ready' | 'loadError' | 'deleting' | 'deleteError';

export function DeletePersonaModal({ persona, onClose, onDeleted }: DeletePersonaModalProps) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>('loading');
  const [preview, setPreview] = useState<DeletePreview | null>(null);
  const [typedName, setTypedName] = useState('');
  const [attempt, setAttempt] = useState(0);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const personaId = persona?.id ?? null;
  const [prevPersonaId, setPrevPersonaId] = useState<string | null>(personaId);
  if (prevPersonaId !== personaId) {
    setPrevPersonaId(personaId);
    setPhase('loading');
    setPreview(null);
    setTypedName('');
  }

  useEffect(() => {
    if (phase === 'ready') {
      nameInputRef.current?.focus();
    }
  }, [phase]);

  useEffect(() => {
    if (!personaId) return;
    let cancelled = false;
    void fetchDeletePreview(personaId)
      .then((result) => {
        if (cancelled) return;
        if (result.success) {
          setPreview(result);
          setPhase('ready');
        } else if (result.code === 'PERSONA_NOT_FOUND') {
          onDeleted();
          onClose();
        } else {
          setPhase('loadError');
        }
      })
      .catch(() => {
        if (!cancelled) setPhase('loadError');
      });
    return () => {
      cancelled = true;
    };
  }, [personaId, attempt]);

  if (!persona) return null;

  const counts = preview?.counts;
  const nameMatches = typedName === persona.name;

  const handleDelete = (): void => {
    if (!nameMatches || phase === 'deleting') return;
    setPhase('deleting');
    void deletePersona(persona.id)
      .then((result) => {
        if (result.success) {
          onDeleted();
          onClose();
        } else if (result.code === 'PERSONA_NOT_FOUND') {
          onDeleted();
          onClose();
        } else {
          setPhase('deleteError');
        }
      })
      .catch(() => setPhase('deleteError'));
  };

  return (
    <ModalShell
      role="alertdialog"
      aria-labelledby="delete-persona-title"
      onEscapeClose={phase === 'deleting' ? undefined : onClose}
      className="max-h-[90vh] max-w-lg overflow-y-auto"
    >
      <h2 id="delete-persona-title" className="text-lg font-semibold text-ink">
        {t('personas.deleteDialogTitle')}
      </h2>

      {phase === 'loading' && (
        <p className="mt-4 text-sm text-muted-text">{t('personas.deleteDialogIntro')}</p>
      )}

      {phase === 'loadError' && (
        <div className="mt-4">
          <InlineFieldError className="mt-0" message={t('personas.deleteDialogLoadError')} />
          <Button variant="ghost"
            type="button"
            onClick={() => {
              setPhase('loading');
              setPreview(null);
              setAttempt((n) => n + 1);
            }}
            className="mt-3 inline-flex min-h-11 items-center justify-center rounded-lg border border-line px-5 py-2.5 text-sm font-semibold text-ink-soft hover:bg-surface"
          >
            {t('personas.tryAgain')}
          </Button>
        </div>
      )}

      {(phase === 'ready' || phase === 'deleting' || phase === 'deleteError') && counts && (
        <>
          <p className="mt-2 text-sm leading-6 text-muted-text">
            {t('personas.deleteDialogIntro')}
          </p>
          <ul className="mt-3 space-y-1.5 text-sm text-ink">
            <li>
              <strong className="font-semibold">{counts.schedules}</strong>{' '}
              {t(counts.schedules === 1 ? 'personas.deleteDialogSchedule' : 'personas.deleteDialogSchedules')}
            </li>
            <li>
              <strong className="font-semibold">{counts.upcomingSlots}</strong>{' '}
              {t(counts.upcomingSlots === 1 ? 'personas.deleteDialogSlot' : 'personas.deleteDialogSlots')}
            </li>
            {counts.publishedSlots > 0 && (
              <li>
                <strong className="font-semibold">{counts.publishedSlots}</strong>{' '}
                {t(
                  counts.publishedSlots === 1
                    ? 'personas.deleteDialogPublishedSlot'
                    : 'personas.deleteDialogPublishedSlots',
                )}
              </li>
            )}
            {counts.failedSlots > 0 && (
              <li>
                <strong className="font-semibold">{counts.failedSlots}</strong>{' '}
                {t(
                  counts.failedSlots === 1
                    ? 'personas.deleteDialogFailedSlot'
                    : 'personas.deleteDialogFailedSlots',
                )}
              </li>
            )}
          </ul>

          {phase === 'deleteError' && (
            <InlineFieldError className="mt-4" message={t('personas.deleteDialogDeleteError')} />
          )}

          <FieldLabel htmlFor="delete-persona-confirm-name" className="mt-5">
            {t('personas.deleteDialogTypeName')}
          </FieldLabel>
          <input
            ref={nameInputRef}
            id="delete-persona-confirm-name"
            type="text"
            value={typedName}
            onChange={(event) => setTypedName(event.target.value)}
            placeholder={persona.name}
            autoComplete="off"
            disabled={phase === 'deleting'}
            aria-describedby={typedName !== '' && !nameMatches ? 'delete-persona-name-hint' : undefined}
            className="mt-1.5 w-full rounded-lg border border-line px-3 py-2.5 text-sm text-ink placeholder:text-faint focus:border-destructive focus:outline-none"
          />
          {typedName !== '' && !nameMatches && (
            <FieldHint id="delete-persona-name-hint">
              {t('personas.deleteDialogNameMismatch')}
            </FieldHint>
          )}
        </>
      )}

      <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <Button variant="ghost"
          type="button"
          onClick={onClose}
          disabled={phase === 'deleting'}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-line px-5 py-2.5 text-sm font-semibold text-ink-soft transition-colors hover:bg-surface disabled:opacity-50"
        >
          {t('personas.cancel')}
        </Button>
        {(phase === 'ready' || phase === 'deleting' || phase === 'deleteError') && (
          <Button variant="ghost"
            type="button"
            onClick={handleDelete}
            disabled={!nameMatches || phase === 'deleting'}
            className="inline-flex min-h-11 items-center justify-center rounded-lg bg-destructive px-5 py-2.5 text-sm font-semibold text-destructive-foreground transition-colors hover:bg-destructive-hover disabled:opacity-40"
          >
            {t('personas.deleteConfirm')}
          </Button>
        )}
      </div>
    </ModalShell>
  );
}
