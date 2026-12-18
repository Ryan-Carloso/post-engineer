'use client';

import { Square, Volume2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { InlineFieldError } from '@/components/ui/form-field';
import { SelectField } from '@/components/ui/select';
import { useI18n } from '@/lib/i18n/provider';
import type { SpeechLanguageOption } from '@/lib/use-script-speech';

export interface ScriptListenProps {
  languageOptions: SpeechLanguageOption[];
  language: string | null;
  speaking: boolean;
  failed: boolean;
  onLanguageChange: (language: string) => void;
  onListen: () => void;
  onStop: () => void;
}

export function ScriptListenControls({
  listen,
  disabled,
}: {
  listen: ScriptListenProps;
  disabled: boolean;
}) {
  const { t } = useI18n();
  if (listen.languageOptions.length === 0 || listen.language === null) return null;

  return (
    <div data-testid="script-listen" className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <SelectField
          value={listen.language}
          options={listen.languageOptions}
          onValueChange={listen.onLanguageChange}
          disabled={disabled || listen.speaking}
          aria-label={t('scripts.listenLanguage')}
          data-testid="script-listen-language"
          className="w-auto min-w-0 flex-1 py-2 sm:max-w-64"
        />
        {listen.speaking ? (
          <Button type="button" variant="outline" data-testid="script-listen-stop" className="h-10" disabled={disabled} onClick={listen.onStop}>
            <Square className="size-4" aria-hidden />
            {t('scripts.listenStop')}
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            data-testid="script-listen-play"
            className="h-10"
            disabled={disabled}
            onClick={listen.onListen}
          >
            <Volume2 className="size-4" aria-hidden />
            {t('scripts.listen')}
          </Button>
        )}
      </div>
      {listen.failed && (
        <InlineFieldError className="mt-0" data-testid="script-listen-error" message={t('scripts.listenError')} />
      )}
    </div>
  );
}
