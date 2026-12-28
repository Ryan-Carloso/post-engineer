describe('Legal pages — privacy and terms', () => {
  it('renders the privacy policy with a Portuguese browser title in the PT UI', () => {
    cy.visit('/privacy');
    cy.contains('h1', 'Política de Privacidade').should('be.visible');
    cy.title().should('eq', 'Política de Privacidade — Post Engineer');
    cy.contains('GitHub, Google, ou email e senha').should('be.visible');
  });

  it('renders the terms of service with a Portuguese browser title in the PT UI', () => {
    cy.visit('/terms');
    cy.contains('h1', 'Termos de Serviço').should('be.visible');
    cy.title().should('eq', 'Termos de Serviço — Post Engineer');
  });

  it('shows the English privacy title and sign-in methods when the saved locale is English', () => {
    cy.visit('/landing');
    cy.window().then((win) => {
      win.localStorage.setItem('social-hub-locale', 'en');
    });
    cy.visit('/privacy');
    cy.title().should('eq', 'Privacy Policy — Post Engineer');
    cy.contains('GitHub, Google, or email and password').should('be.visible');
  });
});

export {};
