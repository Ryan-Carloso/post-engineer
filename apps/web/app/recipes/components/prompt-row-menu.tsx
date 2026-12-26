'use client';

import { MoreHorizontal } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import { SpinnerIcon } from '@/lib/ui';
import { usePromptPersonasQuery, useSetPromptPersonasMutation } from '@/lib/use-user-prompts';

interface PromptRowMenuProps {
  slug: string;
  title: string;
  isPublic: boolean;
  busy: boolean;
  onToggleVisibility: () => void;
}

export function PromptRowMenu({ slug, title, isPublic, busy, onToggleVisibility }: PromptRowMenuProps): React.ReactElement {
  const { t } = useI18n();
  const mutation = useSetPromptPersonasMutation();
  const failed = mutation.isError || mutation.data?.success === false;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          aria-label={t('userPrompts.moreActions', { title })}
          data-testid={`user-prompt-menu-${slug}`}
        >
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onToggleVisibility}>
          {t(isPublic ? 'userPrompts.makePrivate' : 'userPrompts.makePublic')}
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger data-testid={`user-prompt-personas-${slug}`}>{t('userPrompts.personasMenu')}</DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            <DropdownMenuSubContent className="max-h-80 max-w-64 overflow-y-auto">
              <PromptPersonaItems slug={slug} mutation={mutation} />
              {failed ? (
                <DropdownMenuLabel role="alert" className="text-xs font-medium text-destructive">
                  {t('userPrompts.personasSaveError')}
                </DropdownMenuLabel>
              ) : null}
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PromptPersonaItems({ slug, mutation }: { slug: string; mutation: ReturnType<typeof useSetPromptPersonasMutation> }): React.ReactElement {
  const { t } = useI18n();
  const query = usePromptPersonasQuery(slug);

  if (query.isPending) {
    return <DropdownMenuItem disabled aria-label={t('loading.page')}><SpinnerIcon /></DropdownMenuItem>;
  }
  if (query.data?.success !== true) {
    return <DropdownMenuItem disabled>{t('userPrompts.personasError')}</DropdownMenuItem>;
  }
  const { personas } = query.data.body;
  if (personas.length === 0) {
    return <DropdownMenuItem disabled>{t('userPrompts.personasEmpty')}</DropdownMenuItem>;
  }
  const linkedIds = personas.filter((persona) => persona.linked).map((persona) => persona.id);
  return (
    <>
      {personas.map((persona) => (
        <DropdownMenuCheckboxItem
          key={persona.id}
          checked={persona.linked}
          disabled={mutation.isPending}
          onSelect={(event) => event.preventDefault()}
          onCheckedChange={(checked) => mutation.mutate({
            slug,
            personaIds: checked ? [...linkedIds, persona.id] : linkedIds.filter((id) => id !== persona.id),
          })}
        >
          <span className="truncate">{persona.name}</span>
        </DropdownMenuCheckboxItem>
      ))}
    </>
  );
}
