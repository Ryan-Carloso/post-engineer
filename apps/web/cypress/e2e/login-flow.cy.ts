describe('Login (UI)', () => {
  it('não pede uma estrela no GitHub na página de login', () => {
    cy.visit('/login');
    cy.contains('button', 'Continuar com GitHub').should('be.visible');
    cy.get('[role="dialog"]').should('not.exist');
    cy.reload();
    cy.contains('button', 'Continuar com GitHub').should('be.visible');
    cy.get('[role="dialog"]').should('not.exist');
  });

  it('renderiza título, subtítulo e botão de login GitHub', () => {
    cy.visit('/login');
    cy.contains('h2', 'Bem-vindo de volta').should('be.visible');
    cy.contains('p', 'Conecte suas contas e continue agendando e publicando').should('be.visible');
    cy.contains('Beta fechado: acesso por convite').should('be.visible');
    cy.contains('button', 'Continuar com GitHub').should('be.visible');
  });

  it('aplicação de login é responsiva (layout centrado)', () => {
    cy.viewport(375, 667);
    cy.visit('/login');
    cy.contains('button', 'Continuar com GitHub').should('be.visible');
  });
});
export {};
