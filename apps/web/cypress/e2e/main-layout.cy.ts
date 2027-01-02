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

function interceptShellData(): void {
  cy.intercept('GET', '/api/account', {
    statusCode: 200,
    body: { authenticated: true, accounts: [], message: 'ok' },
  }).as('getAccounts');

  cy.intercept('GET', '/api/schedule/status**', {
    statusCode: 200,
    body: { success: true, upcoming: [], recent: [] },
  }).as('getScheduleStatus');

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

const TALL_VIEWPORT: [number, number] = [1280, 1440];

function openAccountMenu(): void {
  cy.get('[data-testid=account-menu-trigger]', { timeout: 10_000 }).click();
}

function visitHome(): void {
  cy.visit('/');
}

describe('Main Layout — navegação', () => {
  beforeEach(() => {
    cy.viewport(...TALL_VIEWPORT);
    cy.loginE2EUser();
    interceptShellData();
  });

  it('navega entre as três áreas pela barra do topo', () => {
    visitHome();
    cy.location('pathname', { timeout: 15_000 }).should('eq', '/posts');
    cy.get('[data-testid=nav-brand]').should('be.visible');
    cy.wait('@getScheduleStatus');

    cy.get('[data-testid=top-bar] nav a').should('have.length', 3);
    cy.get('[data-testid=top-bar] nav').contains('a', 'Canais').click();
    cy.location('pathname', { timeout: 60_000 }).should('eq', '/personas');
    cy.get('[data-testid=top-bar] nav').contains('a', 'Canais').should('have.attr', 'aria-current', 'page');
    cy.get('[data-testid=top-bar] nav').contains('a', 'Início').should('not.have.attr', 'aria-current');

    cy.get('[data-testid=top-bar] nav').contains('a', 'Início').click();
    cy.location('pathname', { timeout: 60_000 }).should('eq', '/posts');
  });

  it('leva os endereços antigos de redes e prompts às páginas novas', () => {
    cy.visit('/accounts');
    cy.location('pathname').should('eq', '/personas');
    cy.location('hash').should('eq', '#networks');
    cy.visit('/prompts');
    cy.location('pathname').should('eq', '/recipes');
    cy.location('hash').should('eq', '#prompts');
  });

  it('exibe o avatar do utilizador no botão da conta', () => {
    seedUserMetadata({ name: 'Cypress', avatar_url: '/cypress-avatar.png' });
    visitHome();
    cy.get('[data-testid=account-menu-trigger] img[alt="Cypress"]', { timeout: 10_000 }).should('exist');
  });

  it('mostra o nome no menu da conta e permite sair por ele', () => {
    seedUserMetadata({ name: 'Cypress' });
    visitHome();
    cy.intercept('POST', '**/auth/v1/logout*', { statusCode: 204 });

    openAccountMenu();
    cy.get('[data-testid=account-menu]').should('contain', 'Cypress');
    cy.get('[data-testid=account-menu] button[title="Sair"]').click();
    cy.url().should('match', /\/login$/);
  });
});

describe('Sign out everywhere — /account page', () => {
  beforeEach(() => {
    cy.viewport(...TALL_VIEWPORT);
    cy.loginE2EUser();
    interceptShellData();
  });

  it('pede confirmação antes de sair de todos os dispositivos', () => {
    seedUserMetadata({ name: 'Cypress' });
    cy.visit('/account');
    cy.contains('p', 'Cypress', { timeout: 10_000 }).scrollIntoView().should('be.visible');

    cy.get('[data-testid=sign-out-all-button]').scrollIntoView().click();
    cy.get('[data-testid=sign-out-all-dialog]').should('be.visible');
    cy.get('[data-testid=sign-out-all-confirm]').should('be.visible');
    cy.get('[data-testid=sign-out-all-cancel]').should('be.visible');

    cy.get('[data-testid=sign-out-all-cancel]').click();
    cy.get('[data-testid=sign-out-all-dialog]').should('not.exist');
  });

  it('confirma o sair de todos os dispositivos com o logout stubado (nunca real)', () => {
    seedUserMetadata({ name: 'Cypress' });
    cy.visit('/account');
    cy.contains('p', 'Cypress', { timeout: 10_000 }).scrollIntoView().should('be.visible');

    cy.intercept('POST', '**/auth/v1/logout*', { statusCode: 204 });

    cy.get('[data-testid=sign-out-all-button]').scrollIntoView().click();
    cy.get('[data-testid=sign-out-all-dialog]').should('be.visible');
    cy.get('[data-testid=sign-out-all-confirm]').click();
    cy.url().should('match', /\/login$/);
  });

  it('mostra o erro retryable quando o sair de todos falha (stub 500)', () => {
    seedUserMetadata({ name: 'Cypress' });
    cy.visit('/account');
    cy.contains('p', 'Cypress', { timeout: 10_000 }).scrollIntoView().should('be.visible');

    cy.intercept('POST', '**/auth/v1/logout*', { statusCode: 500, body: { msg: 'kaboom' } });

    cy.get('[data-testid=sign-out-all-button]').scrollIntoView().click();
    cy.get('[data-testid=sign-out-all-dialog]').should('be.visible');
    cy.get('[data-testid=sign-out-all-confirm]').click();
    cy.get('[data-testid=sign-out-all-error]').should('be.visible');
    cy.get('[data-testid=sign-out-all-dialog]').should('be.visible');
    cy.url().should('not.match', /\/login$/);
  });

  it('encerra chaves e apps antes de sair quando a pessoa marca a opção', () => {
    seedUserMetadata({ name: 'Cypress' });
    cy.visit('/account');
    cy.contains('p', 'Cypress', { timeout: 10_000 }).scrollIntoView().should('be.visible');

    cy.intercept('POST', '/api/account/revoke-access', { statusCode: 200, body: { success: true, apiKeys: 1, apps: 1 } }).as('revokeAccess');
    cy.intercept('POST', '**/auth/v1/logout*', { statusCode: 204 });

    cy.get('[data-testid=sign-out-all-button]').scrollIntoView().click();
    cy.get('[data-testid=sign-out-all-dialog]').contains('As chaves de API e os apps conectados continuam ativos').should('be.visible');
    cy.get('[data-testid=sign-out-all-dialog] input[type=checkbox]').should('not.be.checked').check();
    cy.get('[data-testid=sign-out-all-confirm]').click();
    cy.wait('@revokeAccess');
    cy.url().should('match', /\/login$/);
  });

  it('o diálogo aplica o focus trap e o Escape', () => {
    seedUserMetadata({ name: 'Cypress' });
    cy.visit('/account');
    cy.contains('p', 'Cypress', { timeout: 10_000 }).scrollIntoView().should('be.visible');

    cy.get('[data-testid=sign-out-all-button]').scrollIntoView().click();
    cy.get('[data-testid=sign-out-all-dialog]').should('be.visible');
    cy.focused().should('have.attr', 'data-testid', 'sign-out-all-cancel');
    cy.get('[data-testid=sign-out-all-dialog] input[type=checkbox]').focus();

    cy.window().then((win) => {
      win.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
      );
    });
    cy.focused().should('have.attr', 'data-testid', 'sign-out-all-confirm');

    cy.window().then((win) => {
      win.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
      );
    });
    cy.focused().should('have.attr', 'type', 'checkbox');

    cy.document().then((doc) => {
      (doc.activeElement as HTMLElement | null)?.blur();
    });
    cy.window().then((win) => {
      win.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
      );
    });
    cy.focused().should('have.attr', 'type', 'checkbox');

    cy.window().then((win) => {
      win.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    cy.get('[data-testid=sign-out-all-dialog]').should('not.exist');
  });

  it('com o sign-out em curso, o Tab fica preso no diálogo', () => {
    seedUserMetadata({ name: 'Cypress' });
    cy.visit('/account');
    cy.contains('p', 'Cypress', { timeout: 10_000 }).scrollIntoView().should('be.visible');

    cy.intercept('POST', '**/auth/v1/logout*', (req) => {
      req.reply({ statusCode: 204, delay: 100_000 });
    });

    cy.get('[data-testid=sign-out-all-button]').scrollIntoView().click();
    cy.get('[data-testid=sign-out-all-dialog]').should('be.visible');
    cy.get('[data-testid=sign-out-all-confirm]').click();
    cy.get('[data-testid=sign-out-all-confirm]').should('be.disabled');

    cy.window().then((win) => {
      win.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
      );
    });
    cy.get('[data-testid=sign-out-all-dialog]').should('be.visible');
  });
});

describe('Main Layout — nome da conta', () => {
  beforeEach(() => {
    cy.viewport(...TALL_VIEWPORT);
    cy.loginE2EUser();
    interceptShellData();
  });

  it('exibe user_name quando o user_metadata não tem name', () => {
    seedUserMetadata({ user_name: 'ghuser' });
    visitHome();
    openAccountMenu();
    cy.get('[data-testid=account-menu]').should('contain', 'ghuser');
  });

  it('exibe o provider_id como último fallback de nome', () => {
    seedUserMetadata({ provider_id: 'pid123' });
    visitHome();
    openAccountMenu();
    cy.get('[data-testid=account-menu]').should('contain', 'pid123');
  });

  it('exibe nome padrão quando o user_metadata está vazio', () => {
    seedUserMetadata({});
    visitHome();
    openAccountMenu();
    cy.get('[data-testid=account-menu]').should('contain', 'Sua conta');
  });
});

describe('Main Layout — visitante sem sessão', () => {
  it('redirige um caminho protegido com extensão estática para /landing, sem sessão', () => {
    cy.clearCookies();
    cy.visit('/posts/probe.txt', { failOnStatusCode: false });
    cy.location('pathname', { timeout: 15_000 }).should('eq', '/landing');
    cy.get('[data-testid=nav-brand]').should('not.exist');
  });

  it('redirige uma página protegida para /landing, sem sessão', () => {
    cy.clearCookies();
    cy.visit('/posts', { failOnStatusCode: false });
    cy.location('pathname', { timeout: 15_000 }).should('eq', '/landing');
  });
});

export {};