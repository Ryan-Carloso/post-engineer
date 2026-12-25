function stripBase64Padding(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === '=') end -= 1;
  return value.slice(0, end);
}

function authCookieName(): string {
  const supabaseUrl = Cypress.expose('supabaseUrl') as string | undefined;
  if (typeof supabaseUrl !== 'string' || supabaseUrl.length === 0) {
    throw new Error('CYPRESS_SUPABASE_URL is not defined');
  }
  const ref = new URL(supabaseUrl).hostname.split('.')[0];
  return `sb-${ref}-auth-token`;
}

function seedUserMetadata(userMetadata: Record<string, unknown>): void {
  const cookieName = authCookieName();
  cy.getCookie(cookieName).then((cookie) => {
    if (cookie === null || typeof cookie.value !== 'string') {
      throw new Error('loginE2EUser did not write the session cookie');
    }
    const encoded = cookie.value.replace(/^base64-/, '');
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const session = JSON.parse(atob(padded)) as Record<string, unknown>;
    const user = session.user as Record<string, unknown>;
    session.user = { ...user, user_metadata: userMetadata };
    const next = stripBase64Padding(
      window.btoa(JSON.stringify(session)).replace(/\+/g, '-').replace(/\//g, '_'),
    );
    cy.setCookie(cookieName, `base64-${next}`);
  });
}

function interceptShellData(): void {
  cy.intercept('GET', '/api/account', {
    statusCode: 200,
    body: { authenticated: true, accounts: [], message: 'ok' },
  }).as('getAccounts');


  cy.intercept('GET', '/api/schedule', {
    statusCode: 200,
    body: { success: true, schedules: [] },
  }).as('getSchedules');

  cy.intercept('GET', '/api/schedule/status**', {
    statusCode: 200,
    body: { success: true, upcoming: [], recent: [] },
  }).as('getScheduleStatus');

}

const MOBILE_VIEWPORT: [number, number] = [390, 844];

function visitHomeAsReturningUser(): void {
  cy.visit('/', {
    onBeforeLoad(win) {
      win.localStorage.setItem('post-engineer-onboarding-wizard-seen', '1');
    },
  });
}

const TALL_DESKTOP_VIEWPORT: [number, number] = [1280, 1100];

describe('Account area — mobile header (390px)', () => {
  beforeEach(() => {
    cy.viewport(...MOBILE_VIEWPORT);
    cy.loginE2EUser();
    seedUserMetadata({ name: 'Cypress' });
    interceptShellData();
  });

  it('shows the version badge and the avatar button in the mobile header', () => {
    visitHomeAsReturningUser();

    cy.get('[data-testid=mobile-header]').should('be.visible');
    cy.get('[data-testid=mobile-header] [data-testid=version-badge]')
      .should('be.visible')
      .and('contain', 'BETA');
    cy.get('[data-testid=mobile-profile-link]')
      .should('be.visible')
      .and('have.attr', 'href', '/account');
    cy.get('[data-testid=mobile-profile-link]').should('contain', 'C');
  });

  it('navigates to /account when the avatar button is clicked', () => {
    visitHomeAsReturningUser();

    cy.get('[data-testid=mobile-profile-link]').click();
    cy.url().should('include', '/account');
    cy.contains('h1', 'Perfil').should('be.visible');
  });

  it('opens Personas from the bottom tab bar', () => {
    visitHomeAsReturningUser();
    cy.intercept('GET', '/api/persona/list', { statusCode: 200, body: { authenticated: true, personas: [] } });

    cy.get('nav.fixed.bottom-0').contains('a', 'Personas').click();
    cy.url().should('include', '/personas');
    cy.contains('h1', 'Personas').should('be.visible');
  });

  it('has five bottom tab links starting at /posts', () => {
    visitHomeAsReturningUser();

    cy.get('nav.fixed.bottom-0').as('bottomNav');
    cy.get('@bottomNav')
      .find('a')
      .should('have.length', 5)
      .first()
      .should('have.attr', 'href', '/posts');
    cy.get('@bottomNav').contains('a', 'API Keys').should('not.exist');
  });
});

describe('Account area — /account page', () => {
  beforeEach(() => {
    cy.viewport(...MOBILE_VIEWPORT);
    cy.loginE2EUser();
    seedUserMetadata({ name: 'Cypress' });
    interceptShellData();
  });

  it('navigates to the setup page from the profile API Keys row', () => {
    cy.visit('/account');

    cy.get('[data-testid=account-page]')
      .find('[data-testid=profile-api-keys-link]')
      .click();
    cy.location('pathname').should('eq', '/recipes');
  });

  it('signs out and lands on /login', () => {
    cy.visit('/account');

    cy.intercept('POST', '**/auth/v1/logout*', { statusCode: 204 });

    cy.get('[data-testid=account-page]').find('button[title="Sair"]').scrollIntoView().click();
    cy.url().should('match', /\/login$/);
  });
});

describe('Account area — desktop sidebar footer', () => {
  beforeEach(() => {
    cy.viewport(...TALL_DESKTOP_VIEWPORT);
    cy.loginE2EUser();
    seedUserMetadata({ name: 'Cypress' });
    interceptShellData();
  });

  it('sidebar has five tabs starting at /posts and has no API Keys tab', () => {
    visitHomeAsReturningUser();

    cy.get('aside nav')
      .first()
      .find('a')
      .should('have.length', 5)
      .first()
      .should('have.attr', 'href', '/posts');
    cy.get('aside nav').first().find('a[href="/metrics"]').should('not.exist');
    cy.get('aside nav').first().contains('a', 'API Keys').should('not.exist');
  });

  it('account menu links to /account', () => {
    visitHomeAsReturningUser();

    cy.get('[data-testid=account-menu-trigger]', { timeout: 10_000 })
      .scrollIntoView()
      .should('contain', 'Cypress')
      .click();
    cy.get('[data-testid=profile-user-link]').should('be.visible').and('have.attr', 'href', '/account');

    cy.get('[data-testid=profile-user-link]').click();
    cy.url().should('include', '/account');
    cy.contains('h1', 'Perfil').should('be.visible');
  });
});

export {};
