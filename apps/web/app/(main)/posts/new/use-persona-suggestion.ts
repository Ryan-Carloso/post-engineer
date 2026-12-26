import { useState } from 'react';
import type { PersonaRecord } from '@/lib/persona-record';
import { onlyPublishablePersona } from './composer-accounts';

export function usePersonaSuggestion({
  personas,
  accounts,
  onSuggest,
}: {
  personas: readonly PersonaRecord[] | undefined;
  accounts: unknown;
  onSuggest: (persona: PersonaRecord) => void;
}): () => void {
  const [suggested, setSuggested] = useState(false);
  if (!suggested && personas !== undefined && accounts !== undefined) {
    setSuggested(true);
    const persona = onlyPublishablePersona(personas);
    if (persona !== null) onSuggest(persona);
  }
  return () => setSuggested(false);
}
