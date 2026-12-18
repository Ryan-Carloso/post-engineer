import type { Meta, StoryObj } from '@storybook/react-vite';
import { Suspense } from 'react';

import LoginPage from '@/app/login/page';
import {
  LoginAgreeNote,
  LoginAuthNotice,
  LoginBottomBar,
  LoginCard,
  LoginCardHeader,
  LoginHero,
  LoginPasswordDisclosure,
  LoginTopBar,
} from '@/app/login/login-chrome';
import { OAuthLogin } from '@/app/login/oauth-login';
import { PasswordLogin } from '@/app/login/password-login';

const meta = {
  title: 'Pages/Login',
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;

type Story = StoryObj;

export const Page: Story = { name: 'LoginPage', render: () => <LoginPage /> };
export const Hero: Story = { render: () => <LoginHero /> };
export const TopBar: Story = { render: () => <LoginTopBar /> };
export const CardHeader: Story = {
  render: () => (
    <div style={{ maxWidth: 448 }}>
      <LoginCard>
        <LoginCardHeader />
        <LoginAgreeNote />
      </LoginCard>
    </div>
  ),
};
export const AuthNotice: Story = {
  render: () => (
    <div style={{ maxWidth: 448 }}>
      <LoginAuthNotice />
      <p className="text-sm text-muted-text">Sem parâmetro de erro na URL, o aviso não aparece.</p>
    </div>
  ),
};
export const AgreeNote: Story = {
  render: () => (
    <div style={{ maxWidth: 448 }}>
      <LoginAgreeNote />
    </div>
  ),
};
export const BottomBar: Story = { render: () => <LoginBottomBar /> };
export const OAuth: Story = {
  name: 'OAuthLogin',
  render: () => (
    <div style={{ maxWidth: 448 }}>
      <OAuthLogin />
    </div>
  ),
};
export const Password: Story = {
  name: 'PasswordLogin',
  parameters: { layout: 'padded' },
  render: () => (
    <div style={{ maxWidth: 448 }}>
      <PasswordLogin />
    </div>
  ),
};
export const PasswordDisclosure: Story = {
  name: 'LoginPasswordDisclosure',
  parameters: { layout: 'padded' },
  render: () => (
    <div style={{ maxWidth: 448 }}>
      <LoginPasswordDisclosure>
        <Suspense fallback={null}>
          <PasswordLogin />
        </Suspense>
      </LoginPasswordDisclosure>
    </div>
  ),
};
