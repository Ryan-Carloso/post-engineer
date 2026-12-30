'use client';

import { useId, useRef } from 'react';
import Image from 'next/image';
import { Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { FieldHint, InlineFieldError } from '@/components/ui/form-field';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/lib/i18n/provider';
import { UploadIcon, formatFileSize } from '@/lib/ui';
import { MAX_CAROUSEL_IMAGES, type ComposerMediaKind, type MediaContentType } from '@/lib/post-composer/compose';

export interface MediaSelection {
  file: File;
  contentType: MediaContentType;
  kind: ComposerMediaKind;
  previewUrl: string;
}

const ACCEPT = '.mp4,.mov,.jpg,.jpeg,.png,video/mp4,video/quicktime,image/jpeg,image/png';

export function MediaField({
  media,
  textMode,
  issue,
  error,
  disabled,
  onSelect,
  onRemove,
  onSelectText,
  onClearText,
}: {
  media: MediaSelection[];
  textMode: boolean;
  issue: string | null;
  error: string | null;
  disabled: boolean;
  onSelect: (files: File[]) => void;
  onRemove: (previewUrl: string) => void;
  onSelectText: () => void;
  onClearText: () => void;
}) {
  const { t } = useI18n();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFiles = (files: FileList | null): void => {
    if (files === null) return;
    const list = Array.from(files);
    if (list.length > 0) onSelect(list);
  };

  const [first] = media;
  const isVideo = first !== undefined && first.kind === 'video';
  const canAddMore = !isVideo && media.length > 0 && media.length < MAX_CAROUSEL_IMAGES;

  return (
    <Card as="section"
      onDragOver={(event) => {
        if (disabled) return;
        event.preventDefault();
      }}
      onDrop={(event) => {
        if (disabled) return;
        event.preventDefault();
        handleFiles(event.dataTransfer.files);
      }}
      data-testid="composer-media"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold text-ink">{t('composer.mediaLabel')}</h2>
        <FieldHint className="mt-0">{t('composer.mediaHint')}</FieldHint>
      </div>

      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={ACCEPT}
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        disabled={disabled}
        onChange={(event) => {
          handleFiles(event.target.files);
          event.target.value = '';
        }}
        data-testid="composer-file-input"
      />

      {textMode && (
        <div
          className="mt-4 flex flex-col items-start gap-3 rounded-xl border border-dashed border-line bg-surface px-4 py-6"
          data-testid="composer-text-only"
        >
          <p className="text-sm font-semibold text-ink">{t('composer.textOnlyTitle')}</p>
          <p className="text-sm text-muted-text">{t('composer.textOnlyHint')}</p>
          <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onClearText}>
            {t('composer.textOnlyUseFile')}
          </Button>
        </div>
      )}
      {!textMode && media.length === 0 && (
        <div className="mt-4 flex flex-col items-center gap-3 rounded-xl border border-dashed border-line bg-surface px-4 py-8 text-center">
          <span className="flex size-11 items-center justify-center rounded-full bg-sunken text-muted-text">
            <UploadIcon />
          </span>
          <p className="text-sm text-muted-text">{t('composer.mediaDrop')}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
          >
            <UploadIcon />
            {t('composer.mediaChoose')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={onSelectText}
            data-testid="composer-text-mode"
          >
            {t('composer.textOnlyChoose')}
          </Button>
        </div>
      )}
      {!textMode && isVideo && first !== undefined && (
        <div className="mt-4 space-y-3">
          <div className="overflow-hidden rounded-xl border border-line bg-black">
            <video
              src={first.previewUrl}
              controls
              playsInline
              className="max-h-80 w-full object-contain"
              data-testid="composer-video-preview"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">{first.file.name}</p>
              <p className="text-xs text-muted-text">
                {t('composer.mediaVideo')}, {formatFileSize(first.file.size)}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => inputRef.current?.click()}
              >
                {t('composer.mediaReplace')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => onRemove(first.previewUrl)}
              >
                <Trash2 aria-hidden />
                {t('composer.mediaRemove')}
              </Button>
            </div>
          </div>
        </div>
      )}
      {!textMode && !isVideo && media.length > 0 && (
        <div className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="composer-image-grid">
            {media.map((item, index) => (
              <div key={`${item.previewUrl}-${index}`} className="space-y-2">
                <div className="overflow-hidden rounded-xl border border-line bg-black">
                  <Image
                    src={item.previewUrl}
                    alt={item.file.name}
                    width={640}
                    height={360}
                    unoptimized
                    className="aspect-4/3 w-full object-cover"
                    data-testid={index === 0 ? 'composer-image-preview' : undefined}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <p className="min-w-0 truncate text-xs text-muted-text">
                    {item.file.name} <span className="text-line">({formatFileSize(item.file.size)})</span>
                  </p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    onClick={() => onRemove(item.previewUrl)}
                    aria-label={`${t('composer.mediaRemove')} ${item.file.name}`}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-text">
              {media.length > 1
                ? t('composer.mediaCarouselCount', { count: media.length })
                : `${t('composer.mediaImage')}, ${formatFileSize(first?.file.size ?? 0)}`}
            </p>
            {canAddMore && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => inputRef.current?.click()}
              >
                <UploadIcon />
                {t('composer.mediaAddMore')}
              </Button>
            )}
          </div>
        </div>
      )}

      {issue !== null && <InlineFieldError message={issue} />}
      {error !== null && <InlineFieldError message={error} />}
    </Card>
  );
}
