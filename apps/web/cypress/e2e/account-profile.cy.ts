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

function visitHome(): void {
  cy.visit('/');
}

const TALL_DESKTOP_VIEWPORT: [number, number] = [1280, 1100];

describe('Account area — phone (390px)', () => {
  beforeEach(() => {
    cy.viewport(...MOBILE_VIEWPORT);
    cy.loginE2EUser();
    seedUserMetadata({ name: 'Cypress' });
    interceptShellData();
  });

  it('opens the account from the avatar in the top bar', () => {
    visitHome();
    cy.get('[data-testid=top-bar] [data-testid=account-menu-trigger]').should('be.visible').and('contain', 'C').click();
    cy.get('[data-testid=profile-user-link]').click();
    cy.url().should('include', '/account');
    cy.contains('h1', 'Perfil').should('be.visible');
  });

  it('has three places and one new post button on the dock', () => {
    visitHome();
    cy.intercept('GET', '/api/persona/list', { statusCode: 200, body: { authenticated: true, personas: [] } });
    cy.get('[data-testid=mobile-dock] a').should('have.length', 3).first().should('have.attr', 'href', '/posts');
    cy.get('a[aria-label="Novo post"]').should('be.visible').and('have.attr', 'href', '/posts/new');
    cy.get('[data-testid=mobile-dock]').contains('a', 'Canais').click();
    cy.url().should('include', '/personas');
    cy.contains('h1', 'Canais').should('be.visible');
  });
});

describe('Account area — /account page', () => {
  beforeEach(() => {
    cy.viewport(...MOBILE_VIEWPORT);
    cy.loginE2EUser();
    seedUserMetadata({ name: 'Cypress' });
    interceptShellData();
  });

  it('navigates to the setup page from the account page through the mobile dock', () => {
    cy.visit('/account');

    cy.get('[data-testid=account-page]').should('be.visible');
    cy.get('[data-testid=mobile-dock] a[href="/recipes"]').click();
    cy.location('pathname').should('eq', '/recipes');
  });

  it('signs out and lands on /login', () => {
    cy.visit('/account');

    cy.intercept('POST', '**/auth/v1/logout*', { statusCode: 204 });

    cy.get('[data-testid=account-page]').find('button[title="Sair"]').scrollIntoView().click();
    cy.url().should('match', /\/login$/);
  });
});

describe('Account area — desktop account menu', () => {
  beforeEach(() => {
    cy.viewport(...TALL_DESKTOP_VIEWPORT);
    cy.loginE2EUser();
    seedUserMetadata({ name: 'Cypress' });
    interceptShellData();
  });

  it('account menu links to /account', () => {
    visitHome();

    cy.get('[data-testid=account-menu-trigger]', { timeout: 10_000 }).click();
    cy.get('[data-testid=account-menu]').should('contain', 'Cypress');
    cy.get('[data-testid=profile-user-link]').should('be.visible').and('have.attr', 'href', '/account');

    cy.get('[data-testid=profile-user-link]').click();
    cy.url().should('include', '/account');
    cy.contains('h1', 'Perfil').should('be.visible');
  });
});

export {};
