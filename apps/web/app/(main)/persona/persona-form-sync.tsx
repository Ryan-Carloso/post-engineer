'use client';

import { useEffect } from 'react';
import { useFormContext } from 'react-hook-form';
import { usePersonaStore } from '@/lib/store';

export const PersonaFormSync = () => {
  const { watch } = useFormContext();

  useEffect(() => {
    const subscription = watch((values, { name, type }) => {
      if (type === 'change' && name === 'name' && typeof values.name === 'string') {
        usePersonaStore.getState().setName(values.name);
      }
    });
    return () => subscription.unsubscribe();
  }, [watch]);

  return null;
};
