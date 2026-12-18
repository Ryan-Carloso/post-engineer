import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock('../components/role-setup-recipes', () => ({
  default: () => <div data-testid="role-setup-recipes" />,
}));

import WhyMcpSection from '../components/why-mcp-section';
import RoleSetupSection from '../components/role-setup-section';

describe('recipes sections', () => {
  it('renders the why-MCP copy', () => {
    render(<WhyMcpSection />);
    expect(screen.getByRole('heading', { name: 'recipes.whyMcpTitle' })).toBeInTheDocument();
    expect(screen.getByText('recipes.whyMcpRoutinesTitle')).toBeInTheDocument();
    expect(screen.getByText('recipes.whyMcpRoutinesBody')).toBeInTheDocument();
    expect(screen.getByText('recipes.whyMcpAutomationTitle')).toBeInTheDocument();
    expect(screen.getByText('recipes.whyMcpAutomationBody')).toBeInTheDocument();
  });

  it('renders the role setup copy with the recipes list', () => {
    render(<RoleSetupSection />);
    expect(screen.getByRole('heading', { name: 'personaPipeline.setupRecipeTitle' })).toBeInTheDocument();
    expect(screen.getByText('personaPipeline.setupRecipeSubtitle')).toBeInTheDocument();
    expect(screen.getByTestId('role-setup-recipes')).toBeInTheDocument();
  });
});
