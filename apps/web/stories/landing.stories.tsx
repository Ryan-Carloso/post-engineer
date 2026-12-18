import type { Meta, StoryObj } from '@storybook/react-vite';

import LandingPage from '@/app/landing/page';
import { LandingComparison } from '@/app/landing/comparison';
import { LandingDifferentiators, LandingPlatforms } from '@/app/landing/sections';
import { LandingFaq } from '@/app/landing/faq';
import { LandingFinalCta } from '@/app/landing/final-cta';
import { LandingHeader } from '@/app/landing/header';
import { LocaleSwitcher as LocaleSwitcherComponent } from '@/components/ui/locale-switcher';
import { LandingHero } from '@/app/landing/hero';
import { LandingHowItWorks } from '@/app/landing/how-it-works';
import { PersonaMockup } from '@/app/landing/persona-mockup';
import { LandingPricing } from '@/app/landing/pricing-section';
import { LandingSections } from '@/app/landing/sections';

const meta = {
  title: 'Pages/Landing',
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;

type Story = StoryObj;

export const Page: Story = { name: 'LandingPage', render: () => <LandingPage /> };
export const Header: Story = { render: () => <LandingHeader /> };
export const LocaleSwitcher: Story = { render: () => <LocaleSwitcherComponent /> };
export const Hero: Story = { render: () => <LandingHero /> };
export const PersonaMockupStory: Story = { name: 'PersonaMockup', render: () => <PersonaMockup /> };
export const Platforms: Story = { render: () => <LandingPlatforms /> };
export const HowItWorks: Story = { render: () => <LandingHowItWorks /> };
export const Differentiators: Story = { render: () => <LandingDifferentiators /> };
export const Comparison: Story = { render: () => <LandingComparison /> };
export const Pricing: Story = { render: () => <LandingPricing /> };
export const Faq: Story = { render: () => <LandingFaq /> };
export const FinalCta: Story = { render: () => <LandingFinalCta /> };
export const Sections: Story = { render: () => <LandingSections /> };
