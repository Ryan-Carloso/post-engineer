import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PIPELINE_NODE_TYPES } from '@/lib/contracts/persona-pipeline';
import { ptDictionary } from '@/lib/i18n';
import { PipelineAddMenu } from '../pipeline-add-menu';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    locale: 'pt',
    t: (key: string) => {
      const [section, name] = key.split('.');
      return (ptDictionary as unknown as Record<string, Record<string, string>>)[section]?.[name] ?? key;
    },
  }),
}));

describe('PipelineAddMenu', () => {
  it('offers every step type and reports the picked one', () => {
    const onPick = vi.fn();
    render(<PipelineAddMenu onPick={onPick}><button type="button">add</button></PipelineAddMenu>);
    fireEvent.keyDown(screen.getByRole('button', { name: 'add' }), { key: 'Enter' });
    expect(screen.getAllByRole('menuitem')).toHaveLength(PIPELINE_NODE_TYPES.length);
    expect(screen.getByTestId('pipeline-add-script')).toHaveTextContent(ptDictionary.personaPipeline.nodeScript);
    fireEvent.click(screen.getByTestId('pipeline-add-script'));
    expect(onPick).toHaveBeenCalledWith('script');
  });
});
