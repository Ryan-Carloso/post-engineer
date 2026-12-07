import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { enDictionary, ptDictionary } from '@/lib/i18n';
import { PipelinePalette } from '../pipeline-palette';

const locale = vi.hoisted(() => ({ value: 'en' as 'en' | 'pt' }));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => {
    const dictionary = locale.value === 'pt' ? ptDictionary : enDictionary;
    return {
      locale: locale.value,
      t: (key: string) => {
        const [section, name] = key.split('.');
        return (dictionary as unknown as Record<string, Record<string, string>>)[section]?.[name] ?? key;
      },
    };
  },
}));

describe('PipelinePalette', () => {
  it('lists every node in English and Portuguese and only drags while enabled', () => {
    locale.value = 'en';
    const onAdd = vi.fn();
    const { rerender } = render(<PipelinePalette disabled={false} onAdd={onAdd} />);
    expect(screen.getByText(enDictionary.personaPipeline.paletteTitle)).toBeInTheDocument();
    expect(screen.getByText(enDictionary.personaPipeline.paletteHint)).toBeInTheDocument();
    const ideas = screen.getByTestId('pipeline-palette-ideas');
    expect(ideas).toHaveTextContent(enDictionary.personaPipeline.nodeIdeas);
    expect(ideas).toHaveAttribute('draggable', 'true');
    expect(screen.getByTestId('pipeline-palette-script')).toHaveTextContent(enDictionary.personaPipeline.nodeScript);
    expect(screen.getByTestId('pipeline-palette-human_approval')).toHaveTextContent(enDictionary.personaPipeline.nodeHumanApproval);
    expect(screen.getByTestId('pipeline-palette-generate')).toHaveTextContent(enDictionary.personaPipeline.nodeGenerate);
    expect(screen.getByTestId('pipeline-palette-edit')).toHaveTextContent(enDictionary.personaPipeline.nodeEdit);
    expect(screen.getByTestId('pipeline-palette-schedule')).toHaveTextContent(enDictionary.personaPipeline.nodeSchedule);
    fireEvent.click(ideas);
    expect(onAdd).toHaveBeenCalledWith('ideas');
    const transfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(ideas, { dataTransfer: transfer });
    expect(transfer.setData).toHaveBeenCalledWith('application/pipeline-node', 'ideas');
    expect(transfer.effectAllowed).toBe('move');

    locale.value = 'pt';
    rerender(<PipelinePalette disabled onAdd={onAdd} />);
    const schedule = screen.getByTestId('pipeline-palette-schedule');
    expect(schedule).toHaveTextContent(ptDictionary.personaPipeline.nodeSchedule);
    expect(schedule).toBeDisabled();
    expect(schedule).toHaveAttribute('draggable', 'false');
  });
});
