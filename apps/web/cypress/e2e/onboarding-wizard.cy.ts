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

  it('opens on the first visit and walks all four steps', () => {
    visitPosts();
    cy.get('[data-testid=onboarding-wizard-dialog]').should('be.visible');
    cy.contains('Bem-vindo ao Post Engineer').should('be.visible');
    cy.contains('Passo 1 de 4').should('be.visible');

    cy.contains('button', 'Começar').click();
    cy.contains('Onde você quer publicar?').should('be.visible');
    cy.contains('Passo 2 de 4').should('be.visible');
    cy.get('[data-testid=onboarding-provider-youtube]').should('not.have.attr', 'href');
    cy.contains('a', 'Conectar conta').should('not.exist');
    cy.get('[data-testid=onboarding-provider-youtube]').click();
    cy.get('[data-testid=onboarding-provider-back]').should('be.visible');
    cy.contains('button', 'Conectar uma conta').should('be.visible');
    cy.get('[data-testid=onboarding-provider-back]').click();
    cy.contains('Onde você quer publicar?').should('be.visible');

    cy.contains('button', 'Conecto depois').click();
    cy.contains('Seu assistente de IA (opcional)').should('be.visible');
    cy.contains('Crie uma chave.').should('be.visible');
    cy.contains('Entregue o guia de configuração ao seu assistente.').should('be.visible');
    cy.contains('Diga o que publicar e quando.').should('be.visible');
    cy.contains('a', 'Abrir o guia de configuração')
      .should('have.attr', 'href', '/recipes')
      .and('have.attr', 'target', '_blank');

    cy.contains('button', 'Continuar').click();
    cy.contains('Falta um passo').should('be.visible');
    cy.contains('Você ainda não conectou uma conta.').should('be.visible');
    cy.contains('a', 'Falar com a gente').should('not.exist');
    cy.contains('button', 'Conectar uma conta').click();
    cy.contains('Onde você quer publicar?').should('be.visible');

    cy.get('[data-testid=onboarding-wizard-dialog]').contains('button', 'Close').click();
    cy.get('[data-testid=onboarding-wizard-dialog]').should('not.exist');
    cy.window().then((win) => {
      expect(win.localStorage.getItem(SEEN_KEY)).to.eq('1');
    });
  });

  it('finishes and offers to start publishing when an account is connected', () => {
    accounts = [YOUTUBE_ACCOUNT];
    visitPosts();

    cy.contains('button', 'Começar').click();
    cy.contains('Onde você quer publicar?').should('be.visible');
    cy.get('[data-testid=onboarding-provider-youtube]').within(() => {
      cy.contains('Conectada').should('be.visible');
    });
    cy.contains('button', 'Continuar').click();
    cy.contains('Seu assistente de IA (opcional)').should('be.visible');
    cy.contains('button', 'Continuar').click();

    cy.contains('Tudo pronto').should('be.visible');
    cy.contains('Conta conectada: YouTube').should('be.visible');
    cy.contains('Assistente de IA (opcional)').should('be.visible');
    cy.get('[data-testid=onboarding-wizard-dialog] [data-testid=community-github-star]').should('have.attr', 'href', 'https://github.com/Ryan-Carloso/post-engineer');
    cy.get('[data-testid=onboarding-wizard-dialog] [data-testid=community-discord]').should('have.attr', 'href', 'https://discord.gg/ukmCXMCDJ');

    cy.contains('button', 'Começar a publicar').click();
    cy.get('[data-testid=onboarding-wizard-dialog]').should('not.exist');
  });

  it('shows the load error when the accounts read fails', () => {
    cy.intercept('GET', '/api/account', { statusCode: 500, body: { success: false } }).as('accountsFailed');
    visitPosts();
    cy.contains('button', 'Começar').click();
    cy.contains('Não foi possível carregar as contas.', { timeout: 10000 }).should('be.visible');
    cy.get('[data-testid=onboarding-provider-youtube]').should('be.visible');
  });

  it('connects inline without leaving /posts', () => {
    visitPosts();
    cy.contains('button', 'Começar').click();
    cy.get('[data-testid=onboarding-provider-youtube]').click();
    cy.url().should('include', '/posts');
    cy.get('[data-testid=onboarding-wizard-dialog]').should('be.visible');
    cy.contains('Passo 2 de 4').should('be.visible');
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
    cy.contains('Bem-vindo ao Post Engineer').should('be.visible');
    cy.contains('Passo 1 de 4').should('be.visible');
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
    cy.contains('Welcome to Post Engineer').should('be.visible');
    cy.contains('Step 1 of 4').should('be.visible');
    cy.contains('button', 'Get started').click();
    cy.contains('Where do you want to publish?').should('be.visible');
  });

  it('opens on a narrow screen', () => {
    cy.viewport(390, 844);
    visitPosts();
    cy.get('[data-testid=onboarding-wizard-dialog]').should('be.visible');
    cy.contains('Bem-vindo ao Post Engineer').should('be.visible');
    cy.contains('button', 'Começar').click();
    cy.contains('Onde você quer publicar?').should('be.visible');
  });
});

export {};
