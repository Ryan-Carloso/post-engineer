const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const EMPTY_ACCOUNTS = {
  youtube: [], instagram: [], bluesky: [], linkedin: [], threads: [], facebook: [],
  pinterest: [], '3speak': [], fanvue: [], telegram: [], tumblr: [], ghost: [],
  wordpress: [], blogger: [], mastodon: [], devto: [], hashnode: [], kick: [],
};

describe('Whop commerce on the persona', () => {
  beforeEach(() => {
    cy.viewport(1280, 900);
    cy.loginE2EUser();
    cy.intercept('GET', '/api/persona/list', {
      statusCode: 200,
      body: {
        authenticated: true,
        personas: [{ id: PERSONA_ID, name: 'CheckTheFilings', createdAt: new Date().toISOString() }],
      },
    });
    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: { authenticated: true, accounts: [], message: 'ok' },
    });
    cy.intercept('GET', '/api/persona/publishing-accounts*', {
      statusCode: 200,
      body: { success: true, defaults: EMPTY_ACCOUNTS },
    });
    cy.intercept('GET', '/api/persona/bible*', { statusCode: 200, body: { success: true, bible: null, bibleUpdatedAt: null } });
    cy.intercept('GET', '/api/whop/status*', {
      statusCode: 200,
      body: {
        success: true,
        connected: true,
        businessId: 'biz_checkthefilings',
        businessName: 'CheckTheFilings',
        status: 'connected',
        pickedVariantId: 'plan_alerts',
      },
    });
    cy.intercept('GET', '/api/whop/sales*', {
      statusCode: 200,
      body: {
        success: true,
        label: 'gross before Whop fees and taxes',
        byCurrency: [{ currency: 'usd', gross: '27.00', newSales: 3, renewals: 1 }],
      },
    });
  });

  it('shows the connected Whop business, picked variant and revenue', () => {
    cy.visit(`/personas/${PERSONA_ID}?section=whop`);
    cy.get('[data-testid=persona-whop]', { timeout: 15_000 }).should('have.attr', 'open');
    cy.contains('CheckTheFilings').should('be.visible');
    cy.contains('plan_alerts').should('be.visible');
    cy.contains('27.00 USD').should('be.visible');
    cy.screenshot('whop-persona-section');
  });

  it('finds Whop from the accounts page and opens it on the picked persona', () => {
    cy.visit('/accounts');
    cy.get('button[aria-label="Conectar Whop"]', { timeout: 15_000 }).scrollIntoView().should('be.enabled');
    cy.screenshot('whop-accounts-tile');
    cy.get('button[aria-label="Conectar Whop"]').click();
    cy.get('[data-testid=whop-persona-picker]').should('be.visible');
    cy.screenshot('whop-persona-picker');
    cy.contains('button', 'CheckTheFilings').click();
    cy.url().should('include', `/personas/${PERSONA_ID}?section=whop`);
    cy.get('[data-testid=persona-whop]', { timeout: 15_000 }).should('have.attr', 'open');
    cy.contains('plan_alerts').scrollIntoView().should('be.visible');
    cy.screenshot('whop-accounts-tile-picker');
  });
});

export {};
