const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const PATH = `/personas/${PERSONA_ID}/identidade`;
const EMPTY_ACCOUNTS = {
  youtube: [], instagram: [], bluesky: [], linkedin: [], threads: [], facebook: [],
  pinterest: [], '3speak': [], rumble: [], fanvue: [], telegram: [], tumblr: [], ghost: [],
  wordpress: [], blogger: [], mastodon: [], devto: [], hashnode: [],
};

interface Memory {
  id: string;
  personaId: string;
  kind: 'learning' | 'decision' | 'note';
  content: string;
  source: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

interface MemoryState {
  memories: Memory[];
  patches: Array<{ id: string; body: unknown }>;
  deletes: string[];
  full: boolean;
}

function memory(id: string, overrides: Partial<Memory>): Memory {
  return {
    id,
    personaId: PERSONA_ID,
    kind: 'learning',
    content: 'x',
    source: 'web',
    pinned: false,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function sorted(memories: Memory[]): Memory[] {
  return [...memories].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt.localeCompare(a.createdAt));
}

function mockEditPage(state: MemoryState): void {
  cy.intercept('GET', '/api/persona/list', {
    statusCode: 200,
    body: {
      authenticated: true,
      personas: [{ id: PERSONA_ID, name: 'Ana Memory', createdAt: new Date().toISOString(), avatarUrl: '/caracter-samples/file-3.png' }],
    },
  });
  cy.intercept('GET', '/api/account', {
    statusCode: 200,
    body: { authenticated: true, accounts: [{ provider: 'youtube', recordId: 'r1', channelId: 'UC1', channelName: 'Canal Um' }], message: 'ok' },
  });
  cy.intercept('GET', '/api/persona/publishing-accounts*', { statusCode: 200, body: { success: true, defaults: { ...EMPTY_ACCOUNTS, youtube: ['UC1'] } } });
  cy.intercept('GET', '/api/persona/identity-card*', { statusCode: 200, body: { success: true, identityCard: null } });
  cy.intercept('GET', '/api/persona/personality*', { statusCode: 200, body: { success: true, personalityMarkdown: '# Personality\n', personalityUpdatedAt: null, version: null } });
  cy.intercept('GET', '/api/persona/memory*', (request) => {
    request.reply({ statusCode: 200, body: { success: true, memories: sorted(state.memories), total: state.memories.length } });
  }).as('listMemories');
  cy.intercept('POST', '/api/persona/memory', (request) => {
    if (state.full) {
      request.reply({ statusCode: 409, body: { success: false, code: 'PERSONA_MEMORY_LIMIT_REACHED', error: 'full' } });
      return;
    }
    const body = request.body as { personaId: string; kind: Memory['kind']; content: string; pinned: boolean };
    const created = memory(`m-${state.memories.length + 1}`, {
      kind: body.kind,
      content: body.content,
      pinned: body.pinned,
      createdAt: new Date().toISOString(),
    });
    state.memories.push(created);
    request.reply({ statusCode: 201, body: { success: true, memory: created } });
  }).as('addMemory');
  cy.intercept('PATCH', '/api/persona/memory/*', (request) => {
    const id = request.url.split('/').at(-1) ?? '';
    const body = request.body as { pinned: boolean };
    state.patches.push({ id, body });
    state.memories = state.memories.map((entry) => (entry.id === id ? { ...entry, pinned: body.pinned } : entry));
    request.reply({ statusCode: 200, body: { success: true, memory: state.memories.find((entry) => entry.id === id) } });
  }).as('patchMemory');
  cy.intercept('DELETE', '/api/persona/memory/*', (request) => {
    const id = request.url.split('/').at(-1) ?? '';
    state.deletes.push(id);
    state.memories = state.memories.filter((entry) => entry.id !== id);
    request.reply({ statusCode: 200, body: { success: true, id } });
  }).as('deleteMemory');
}

function visitEdit(): void {
  cy.visit(PATH);
  cy.location('pathname', { timeout: 15_000 }).then((pathname) => {
    if (pathname === '/landing') {
      cy.loginE2EUser();
      cy.visit(PATH);
    }
  });
  cy.get('#persona-name', { timeout: 15_000 }).should('have.value', 'Ana Memory');
}

describe('Persona — shared memory', () => {
  beforeEach(() => {
    cy.loginE2EUser();
  });

  it('shows what agents wrote, adds a pinned decision and keeps it on top', () => {
    const state: MemoryState = {
      memories: [memory('agent-1', { content: 'Preços em euros tiveram 3x mais views.', source: 'sonnet-bot' })],
      patches: [],
      deletes: [],
      full: false,
    };
    mockEditPage(state);

    visitEdit();
    cy.wait('@listMemories');
    cy.get('[data-testid="persona-memory"]').scrollIntoView();
    cy.get('[data-testid="persona-memory-item-agent-1"]').should('contain.text', 'sonnet-bot').and('contain.text', 'Aprendizado');
    cy.get('[data-testid="persona-memory-count"]').should('contain.text', '1 de 200 memórias');

    cy.get('[data-testid="persona-memory-kind"]').click();
    cy.contains('[role="option"]', 'Decisão').click();
    cy.get('[data-testid="persona-memory-content"]').type('Nunca falar de política.');
    cy.get('[data-testid="persona-memory-pinned"]').check();
    cy.get('[data-testid="persona-memory-add"]').click();
    cy.wait('@addMemory').its('request.body').should('deep.equal', {
      personaId: PERSONA_ID,
      kind: 'decision',
      content: 'Nunca falar de política.',
      pinned: true,
    });
    cy.wait('@listMemories');
    cy.get('[data-testid="persona-memory-content"]').should('have.value', '');
    cy.get('[data-testid="persona-memory-list"] li').first().should('contain.text', 'Nunca falar de política.').and('contain.text', 'Fixada');
  });

  it('unpins and deletes a memory', () => {
    const state: MemoryState = {
      memories: [memory('pinned-1', { kind: 'decision', content: 'Sem política.', pinned: true })],
      patches: [],
      deletes: [],
      full: false,
    };
    mockEditPage(state);

    visitEdit();
    cy.wait('@listMemories');
    cy.get('[data-testid="persona-memory-pin-pinned-1"]').should('contain.text', 'Desafixar').click();
    cy.wait('@patchMemory').then(() => expect(state.patches).to.deep.equal([{ id: 'pinned-1', body: { pinned: false } }]));
    cy.get('[data-testid="persona-memory-pin-pinned-1"]').should('contain.text', 'Fixar');
    cy.get('[data-testid="persona-memory-delete-pinned-1"]').click();
    cy.wait('@deleteMemory').then(() => expect(state.deletes).to.deep.equal(['pinned-1']));
    cy.get('[data-testid="persona-memory-empty"]').scrollIntoView().should('be.visible');
  });

  it('explains that a full persona cannot take more memories', () => {
    const state: MemoryState = { memories: [], patches: [], deletes: [], full: true };
    mockEditPage(state);

    visitEdit();
    cy.wait('@listMemories');
    cy.get('[data-testid="persona-memory-content"]').type('Mais uma.');
    cy.get('[data-testid="persona-memory-add"]').click();
    cy.wait('@addMemory');
    cy.contains('Esta persona já tem 200 memórias').should('be.visible');
  });
});

export {};
