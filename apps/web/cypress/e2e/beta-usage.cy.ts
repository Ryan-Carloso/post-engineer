const WHATSAPP_GROUP_URL = 'https://chat.whatsapp.com/IyQlA8LhnQbH3Sno4NI5uG';
const GITHUB_URL = 'https://github.com/Ryan-Carloso/post-engineer';

function interceptShellData(): void {
  cy.intercept('GET', '/api/account', {
    statusCode: 200,
    body: { authenticated: true, accounts: [], message: 'ok' },
  });
  cy.intercept('GET', '/api/schedule', { statusCode: 200, body: { success: true, schedules: [] } });
  cy.intercept('GET', '/api/schedule/status**', { statusCode: 200, body: { success: true, upcoming: [], recent: [] } });
  cy.intercept('GET', '/api/persona/list', { statusCode: 200, body: { authenticated: true, personas: [] } });
}

describe('Beta usage in the account menu', () => {
  beforeEach(() => {
    cy.viewport(1280, 1000);
    cy.loginE2EUser();
    interceptShellData();
    cy.visit('/account');
  });

  it('shows the admitted account its month post count against the limit, with no banner', () => {
    cy.get('[data-testid=account-menu-trigger]', { timeout: 10_000 }).click();
    cy.get('[data-testid="account-menu"] [data-testid="beta-usage-card"]').should('be.visible').and('contain.text', 'Posts no beta grátis');
    cy.get('[data-testid="account-menu"] [data-testid="beta-usage-count"]').invoke('text').should('match', /^\d+\/1000$/);
    cy.get('[data-testid="account-menu"] [role="progressbar"]').should('be.visible');
    cy.get('[data-testid="access-inactive-card"]').should('not.exist');
  });

  it('sends questions to WhatsApp or the WhatsApp group and asks for a GitHub star from the account menu', () => {
    cy.get('[data-testid=account-menu-trigger]', { timeout: 10_000 }).click();
    cy.get('[data-testid="account-menu"] [data-testid="community-whatsapp"]').should('have.attr', 'href').and('include', 'https://wa.me/351962248268');
    cy.get('[data-testid="account-menu"] [data-testid="community-whatsapp-group"]').should('have.attr', 'href', WHATSAPP_GROUP_URL).and('have.attr', 'target', '_blank');
    cy.get('[data-testid="account-menu"] [data-testid="community-github-star"]')
      .should('have.attr', 'href', GITHUB_URL)
      .and('contain.text', 'Dar estrela no GitHub');
  });
});

export {};
