const SEEN_KEY = 'post-engineer-onboarding-wizard-seen';
const SEEN_METADATA_KEY = 'onboarding_wizard_seen';

const YOUTUBE_ACCOUNT = {
  provider: 'youtube',
  recordId: 'rec-youtube-1',
  channelId: 'UC-1',
  channelName: 'My Channel',
  email: '',
  connectedAt: 1,
  lastUsed: 1,
};

function stubAccount(userMetadata: Record<string, unknown>) {
  const user = { id: 'e2e-user', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: userMetadata };
  cy.intercept('GET', '**/auth/v1/user', { statusCode: 200, body: user }).as('authUser');
  cy.intercept('PUT', '**/auth/v1/user', (req) => {
    req.reply({ statusCode: 200, body: { ...user, user_metadata: { ...userMetadata, ...req.body.data } } });
  }).as('authUserUpdate');
}

function visitPosts(setup?: (win: Window) => void) {
  cy.visit('/posts', {
    onBeforeLoad(win) {
      setup?.(win);
    },
  });
}

describe('Onboarding wizard', () => {
  let accounts: Array<Record<string, unknown>> = [];

  beforeEach(() => {
    accounts = [];
    cy.loginE2EUser();

    cy.intercept('GET', '/api/persona/list', { authenticated: true, personas: [] }).as('personas');
    cy.intercept('GET', '/api/account', (req) => {
      req.reply({ authenticated: true, accounts });
    }).as('accounts');
    cy.intercept('GET', '/api/api-keys', { success: true, keys: [] }).as('apiKeys');
    cy.intercept('GET', '/api/schedule', { success: true, schedules: [] }).as('schedules');
    cy.intercept('GET', '/api/schedule/status*', { success: true, upcoming: [], recent: [], slots: [] }).as('status');
    stubAccount({});
  });

  it('opens on the first visit, connects inline, and offers a clear way to finish later', () => {
    visitPosts();
    cy.get('[data-testid=onboarding-wizard-dialog]').should('be.visible');
    cy.contains('O que é isto?').should('be.visible');
    cy.contains('Passo 1 de 5').should('be.visible');
    cy.screenshot('onboarding-step1-welcome', { capture: 'viewport', overwrite: true });
    cy.contains('button', 'Entendi, continuar').click();
    cy.contains('Conectar 1 conta').should('be.visible');
    cy.contains('Passo 2 de 5').should('be.visible');
    cy.screenshot('onboarding-step2-connect', { capture: 'viewport', overwrite: true });

    cy.get('[data-testid=onboarding-provider-youtube]').should('not.have.attr', 'href');
    cy.contains('a', 'Conectar conta').should('not.exist');
    cy.get('[data-testid=onboarding-provider-youtube]').click();
    cy.get('[data-testid=onboarding-provider-back]').should('be.visible');
    cy.contains('button', 'Conectar uma conta').should('be.visible');
    cy.get('[data-testid=onboarding-provider-back]').click();
    cy.contains('Conectar 1 conta').should('be.visible');

    cy.contains('button', 'Faço isso depois').click();
    cy.contains('Seu primeiro post').should('be.visible');
    cy.contains('Passo 3 de 5').should('be.visible');
    cy.screenshot('onboarding-step3-first-post', { capture: 'viewport', overwrite: true });
    cy.contains('button', 'Depois eu faço').click();
    cy.contains('Seu agente via MCP').should('be.visible');
    cy.contains('Passo 4 de 5').should('be.visible');
    cy.screenshot('onboarding-step4-agent', { capture: 'viewport', overwrite: true });
    cy.contains('button', 'Pular por agora').click();
    cy.contains('Confira e termine').should('be.visible');
    cy.contains('Passo 5 de 5').should('be.visible');
    cy.contains('Falta conectar uma conta para publicar').should('be.visible');
    cy.screenshot('onboarding-finish-no-account', { capture: 'viewport', overwrite: true });
    cy.contains('button', 'Conectar uma conta agora').click();
    cy.contains('Conectar 1 conta').should('be.visible');
    cy.contains('button', 'Faço isso depois').click();
    cy.contains('button', 'Depois eu faço').click();
    cy.contains('button', 'Pular por agora').click();

    cy.contains('button', 'Fechar por enquanto').click();
    cy.get('[data-testid=onboarding-wizard-dialog]').should('not.exist');
    cy.window().then((win) => {
      expect(win.localStorage.getItem(SEEN_KEY)).to.eq('1');
    });
  });

  it('finishes and offers to start publishing when an account is connected', () => {
    accounts = [YOUTUBE_ACCOUNT];
    visitPosts();

    cy.contains('button', 'Entendi, continuar').click();
    cy.contains('Conectar 1 conta').should('be.visible');
    cy.get('[data-testid=onboarding-provider-youtube]').within(() => {
      cy.contains('Conectada').should('be.visible');
    });
    cy.contains('button', 'Próximo passo').click();

    cy.contains('Seu primeiro post').should('be.visible');
    cy.contains('button', 'Depois eu faço').click();
    cy.contains('button', 'Pular por agora').click();
    cy.contains('Confira e termine').should('be.visible');
    cy.contains('Conta conectada: YouTube').should('be.visible');
    cy.screenshot('onboarding-finish-connected', { capture: 'viewport', overwrite: true });
    cy.contains('Opcional: conectar seu agente via MCP').should('be.visible');
    cy.get('[data-testid=onboarding-github-star]').should('have.attr', 'href', 'https://github.com/Ryan-Carloso/post-engineer');

    cy.contains('a', 'Começar a publicar').click();
    cy.get('[data-testid=onboarding-wizard-dialog]').should('not.exist');
  });

  it('shows the load error when the accounts read fails', () => {
    cy.intercept('GET', '/api/account', { statusCode: 500, body: { success: false } }).as('accountsFailed');
    visitPosts();
    cy.contains('button', 'Entendi, continuar').click();
    cy.contains('Conectar 1 conta').should('be.visible');
    cy.contains('Não foi possível carregar as contas.', { timeout: 10000 }).should('be.visible');
    cy.get('[data-testid=onboarding-provider-youtube]').should('be.visible');
  });

  it('connects inline without leaving /posts', () => {
    visitPosts();
    cy.contains('button', 'Entendi, continuar').click();
    cy.get('[data-testid=onboarding-provider-youtube]').click();
    cy.url().should('include', '/posts');
    cy.get('[data-testid=onboarding-wizard-dialog]').should('be.visible');
    cy.contains('Passo 2 de 5').should('be.visible');
    cy.get('[data-testid=onboarding-provider-back]').should('be.visible');
  });

  it('marks this browser and the account seen as it opens', () => {
    visitPosts();
    cy.get('[data-testid=onboarding-wizard-dialog]').should('be.visible');
    cy.wait('@authUserUpdate').its('request.body.data').should('deep.equal', { [SEEN_METADATA_KEY]: true });
    cy.window().then((win) => {
      expect(win.localStorage.getItem(SEEN_KEY)).to.eq('1');
    });
  });

  it('stays closed on a new browser once the account saw it', () => {
    stubAccount({ [SEEN_METADATA_KEY]: true });
    visitPosts();
    cy.wait('@authUser');
    cy.window().its('localStorage').invoke('getItem', SEEN_KEY).should('eq', '1');
    cy.get('[data-testid=onboarding-wizard-dialog]').should('not.exist');
  });

  it('stays closed once seen, and reopens from the header button', () => {
    visitPosts((win) => {
      win.localStorage.setItem(SEEN_KEY, '1');
    });
    cy.get('[data-testid=onboarding-wizard-dialog]').should('not.exist');
    cy.get('[data-testid=onboarding-reopen-button]').click();
    cy.get('[data-testid=onboarding-wizard-dialog]').should('be.visible');
    cy.contains('O que é isto?').should('be.visible');
    cy.contains('Passo 1 de 5').should('be.visible');
  });

  it('closes from the X button', () => {
    visitPosts();
    cy.get('[data-testid=onboarding-wizard-dialog]').should('be.visible');
    cy.get('[data-testid=onboarding-wizard-dialog]').contains('button', 'Close').click();
    cy.get('[data-testid=onboarding-wizard-dialog]').should('not.exist');
    cy.window().then((win) => {
      expect(win.localStorage.getItem(SEEN_KEY)).to.eq('1');
    });
  });

  it('shows the English copy when the locale is en', () => {
    visitPosts((win) => {
      win.localStorage.setItem('social-hub-locale', 'en');
    });
    cy.contains('What is this?').should('be.visible');
    cy.contains('Step 1 of 5').should('be.visible');
  });

  it('opens on a narrow screen', () => {
    cy.viewport(390, 844);
    visitPosts();
    cy.get('[data-testid=onboarding-wizard-dialog]').should('be.visible');
    cy.contains('O que é isto?').should('be.visible');
    cy.contains('button', 'Entendi, continuar').click();
    cy.get('[data-testid=onboarding-more-networks]').should('be.visible');
  });
});

export {};
