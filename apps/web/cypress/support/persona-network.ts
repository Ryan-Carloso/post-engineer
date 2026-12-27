const PERSONA = { id: '11111111-1111-4111-8111-111111111111', name: 'Ana', createdAt: '2026-08-29T00:00:00Z', aiLabel: false };

export function mockPersonaWithoutNetworks(): void {
  cy.intercept('GET', '/api/persona/list', {
    statusCode: 200,
    body: { authenticated: true, personas: [PERSONA] },
  }).as('getPersonas');
}

export function missingNetwork(network: string): Cypress.Chainable<JQuery<HTMLElement>> {
  return cy.get(`button[aria-label="Adicionar ${network} a ${PERSONA.name}"]`).scrollIntoView();
}

export function otherAccounts(): Cypress.Chainable<JQuery<HTMLElement>> {
  return cy.contains('h2', 'Outras contas').scrollIntoView().parent();
}
