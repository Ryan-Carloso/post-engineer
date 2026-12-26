export const login = {
  title: 'Sign in or create your account',
  githubButton: 'Continue with GitHub',
  googleButton: 'Continue with Google',
  emailLabel: 'Email',
  passwordLabel: 'Password',
  passwordButton: 'Sign in with email',
  passwordPending: 'Signing in…',
  passwordError: 'Could not sign in. Check the email and password and try again.',
  otherMethodsToggle: 'Other sign-in options',
  redirecting: 'Redirecting…',
  oauthRedirectDebug: 'Login redirect',
  oauthError: 'Could not start sign-in with this provider. Allow popups for this site and try again.',
  cancelled: 'Sign-in cancelled. Try again whenever you like.',
  authError: 'Could not sign you in. Please try again.',
  agreePrefix: 'By continuing, you agree to our',
  agreeAnd: 'and',
} as const;

export const oauth = {
  startFailed: 'Could not start OAuth.',
  popupBlocked: 'Could not open the OAuth window. Allow popups for this site.',
  popupClosed: 'The OAuth window was closed before completing.',
  failed: 'OAuth authentication failed.',
} as const;
