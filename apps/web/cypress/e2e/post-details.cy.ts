const POST_DETAIL_SLOT_ID = 'slot-e2e-1';
const POST_DETAIL_SCHEDULE_ID = 'sched-e2e-1';

function slotDetailPayload() {
  return {
    success: true,
    slot: {
      id: POST_DETAIL_SLOT_ID,
      scheduleId: POST_DETAIL_SCHEDULE_ID,
      slotAt: '2030-06-01T10:00:00.000Z',
      status: 'ready',
      title: 'E2E caption for the post details page',
      description: 'E2E description for the post details page',
      firstComment: 'E2E first comment',
      media: { kind: 'upload', url: 'https://example.com/clip.mp4', contentType: 'video/mp4' },
      customThumbnailUrl: 'https://example.com/thumb.jpg',
      error: null,
      publishedAt: null,
      publishLinks: [],
      userNotices: [],
      providerFailures: [],
      postUrl: null,
    },
    schedule: {
      id: POST_DETAIL_SCHEDULE_ID,
      personaId: 'persona-e2e-1',
      providers: ['youtube', 'instagram'],
      youtubeAccountIds: ['ch-e2e-1'],
      instagramAccountIds: ['ig-e2e-1'],
      linkedinAccountIds: [],
      blueskyAccountIds: [],
      timezone: 'Europe/Lisbon',
    },
    persona: { id: 'persona-e2e-1', name: 'E2E Persona' },
    prompt: null,
  };
}

function accountsPayload() {
  return {
    authenticated: true,
    accounts: [
      {
        provider: 'youtube',
        recordId: 'rec-yt-1',
        channelId: 'ch-e2e-1',
        channelName: 'Projeto Europa E2E Channel With A Long Name',
        email: 'e2e@example.com',
        connectedAt: Date.now(),
        lastUsed: Date.now(),
      },
      {
        provider: 'instagram',
        recordId: 'rec-ig-1',
        igUserId: 'ig-e2e-1',
        username: 'e2e.insta',
        connectedAt: Date.now(),
        lastUsed: Date.now(),
      },
    ],
  };
}

function stubClipboard(): void {
  cy.window().then((win) => {
    const nav = win.navigator as Navigator & {
      clipboard?: { writeText: (text: string) => Promise<void> };
    };
    if (!nav.clipboard) {
      Object.defineProperty(nav, 'clipboard', {
        value: { writeText: (): Promise<void> => Promise.resolve() },
        configurable: true,
      });
    }
    const clipboard = nav.clipboard as { writeText: (text: string) => Promise<void> };
    cy.wrap(cy.stub(clipboard, 'writeText').resolves()).as('clipboardWrite');
  });
}

function openSection(testId: string): void {
  cy.get(`[data-testid="${testId}"] > summary`).scrollIntoView().click();
}

describe('Post details page', () => {
  beforeEach(() => {
    cy.loginE2EUser();

    cy.intercept('GET', '/api/posts/*', slotDetailPayload()).as('slotDetail');
    cy.intercept('GET', '/api/account', accountsPayload()).as('accounts');
    cy.visit(`/posts/${POST_DETAIL_SLOT_ID}`);
    cy.wait('@slotDetail');
  });

  it('shows the post ID and copies it to the clipboard', () => {
    stubClipboard();

    openSection('post-details');
    cy.contains(/ID do post|Post ID/).scrollIntoView().should('be.visible');
    cy.contains('code', POST_DETAIL_SLOT_ID).scrollIntoView().should('be.visible');

    cy.contains('button', /Copiar|Copy/).scrollIntoView().click();
    cy.get('@clipboardWrite').should('have.been.calledWith', POST_DETAIL_SLOT_ID);
    cy.contains(/Copiado|Copied/).should('be.visible');
  });

  it('labels the scheduled post Agendado, never Pronto', () => {
    cy.contains(/^Agendado$|^Scheduled$/).should('be.visible');
    cy.contains(/^Pronto$|^Ready$/).should('not.exist');
  });

  it('shows the scheduled date in the schedule timezone', () => {
    cy.contains('11:00').scrollIntoView().should('be.visible');
    openSection('post-details');
    cy.contains('Europe/Lisbon').scrollIntoView().should('be.visible');
  });

  it('lists the target accounts by name', () => {
    openSection('post-accounts');
    cy.contains('Projeto Europa E2E Channel With A Long Name').scrollIntoView().should('be.visible');
    cy.contains('@e2e.insta').scrollIntoView().should('be.visible');
  });

  it('shows the title and description and saves an edited title', () => {
    cy.intercept('PATCH', '/api/schedule/slots/*', {
      success: true,
      title: 'Updated E2E title',
    }).as('updateTitle');

    cy.contains('E2E caption for the post details page').scrollIntoView().should('be.visible');
    cy.contains('E2E description for the post details page').scrollIntoView().should('be.visible');
    openSection('post-first-comment');
    cy.contains('E2E first comment').scrollIntoView().should('be.visible');
    cy.get('button[aria-label="Reproduzir vídeo"], button[aria-label="Play video"]').scrollIntoView().should('be.visible');

    cy.contains('button', /^Editar$|^Edit$/).scrollIntoView().should('be.visible').click();
    cy.get('#slot-title').should('be.visible');
    cy.get('#slot-description').scrollIntoView().should('be.visible');
    cy.get('#slot-first-comment').scrollIntoView().should('be.visible');
    cy.contains('button', /Editar descrição|Edit description/).should('not.exist');
    cy.contains('button', /Editar primeiro comentário|Edit first comment/).should('not.exist');
    cy.get('#slot-title').scrollIntoView().clear().type('Updated E2E title');
    cy.contains(/Alterações por guardar|Unsaved changes/).should('be.visible');
    cy.contains('button', /^Salvar alterações$|^Save changes$/).click();

    cy.wait('@updateTitle').its('request.body').should('deep.equal', {
      title: 'Updated E2E title',
    });
    cy.get('#post-editor textarea').should('not.exist');
    cy.get('[data-testid="edit-success"]').should('contain.text', 'Editado com sucesso');
  });

  it('deletes the post after holding the button and goes back to the list', () => {
    cy.intercept('DELETE', '/api/schedule/slots/*', { success: true }).as('deleteSlot');

    openSection('post-details');
    cy.contains('button', /Segure para apagar|Hold to delete/).trigger('pointerdown', { button: 0 });

    cy.wait('@deleteSlot');
    cy.url().should('match', /\/posts$/);
  });
});

function publishedSlotDetailPayload() {
  const payload = slotDetailPayload();
  return {
    ...payload,
    slot: {
      ...payload.slot,
      status: 'published',
      publishedAt: '2030-06-01T10:00:00.000Z',
      customThumbnailUrl: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%221280%22 height=%22720%22%3E%3Crect width=%221280%22 height=%22720%22 fill=%22%231d4ed8%22/%3E%3C/svg%3E',
      publishLinks: [{ provider: 'youtube', accountId: 'ch-e2e-1', url: 'https://www.youtube.com/watch?v=e2e-video' }],
    },
    schedule: {
      ...payload.schedule,
      providers: ['youtube'],
      instagramAccountIds: [],
    },
    metrics: [
      { window: '3d', entries: [] },
      { window: '7d', entries: [] },
      { window: '28d', entries: [] },
    ],
    live: [],
    dailyMetrics: [
      {
        provider: 'youtube',
        externalId: 'e2e-video',
        views: 1234,
        likes: 56,
        comments: 7,
        saves: null,
        collectedAt: '2030-06-01T12:00:00.000Z',
        snapshotDate: '2030-06-01',
      },
      {
        provider: 'youtube',
        externalId: 'e2e-video',
        views: 1000,
        likes: 40,
        comments: 5,
        saves: null,
        collectedAt: '2030-05-31T12:00:00.000Z',
        snapshotDate: '2030-05-31',
      },
    ],
  };
}

describe('Published post details page', () => {
  beforeEach(() => {
    cy.loginE2EUser();
    cy.intercept('GET', '/api/posts/*', publishedSlotDetailPayload()).as('slotDetail');
    cy.intercept('GET', '/api/account', accountsPayload()).as('accounts');
    cy.visit(`/posts/${POST_DETAIL_SLOT_ID}`);
    cy.wait('@slotDetail');
  });

  it('shows one account row with the publish link, thumbnail facade and dated metrics', () => {
    openSection('post-accounts');
    cy.contains('Projeto Europa E2E Channel With A Long Name').scrollIntoView().should('be.visible');
    cy.contains('a', /Ver no YouTube|View on YouTube/)
      .should('have.attr', 'href', 'https://www.youtube.com/watch?v=e2e-video');
    cy.get('button[aria-label="Reproduzir vídeo"], button[aria-label="Play video"]').scrollIntoView().should('be.visible');
    cy.get('[role="img"][aria-label*="3D"]').scrollIntoView().should('be.visible');
    cy.contains('button', '7D').scrollIntoView().click();
    cy.get('[role="img"][aria-label*="7D"]').should('be.visible');
    cy.contains('button', '28D').should('be.visible');
    openSection('post-first-comment');
    cy.contains('E2E first comment').scrollIntoView().should('be.visible');
    cy.contains(/^Sucesso$|^Success$/).scrollIntoView().should('be.visible');
    cy.get('[data-testid="published-success"]').should('not.exist');
  });
});

function failedSlotDetailPayload() {
  const payload = slotDetailPayload();
  return {
    ...payload,
    slot: {
      ...payload.slot,
      status: 'failed',
      error: 'Video tags are required',
      retry: 'available',
    },
  };
}

describe('Failed post recovery', () => {
  beforeEach(() => {
    cy.loginE2EUser();

    cy.intercept('GET', '/api/posts/*', failedSlotDetailPayload()).as('slotDetail');
    cy.intercept('GET', '/api/account', accountsPayload()).as('accounts');
    cy.visit(`/posts/${POST_DETAIL_SLOT_ID}`);
    cy.wait('@slotDetail');
  });

  it('lets the user fix a field and try the post again', () => {
    cy.intercept('PATCH', '/api/schedule/slots/*', { success: true, firstComment: 'Fixed E2E comment' }).as(
      'updateComment',
    );
    cy.intercept('POST', '/api/schedule/slots/*/retry', { success: true, status: 'ready' }).as('retry');

    cy.contains('button', /Tentar de novo|Try again/).should('be.enabled');
    cy.contains('button', /Editar publicação|Edit post/).scrollIntoView().click();
    cy.contains('button', /^Salvar$|^Save$/).should('not.exist');
    cy.contains('button', /Tentar de novo|Try again/).should('be.enabled');
    cy.get('#slot-first-comment').clear().type('Fixed E2E comment');
    cy.contains('button', /Tentar de novo|Try again/).should('be.enabled').click();
    cy.wait('@updateComment').its('request.body').should('deep.equal', { firstComment: 'Fixed E2E comment' });
    cy.wait('@retry');
  });

  it('marks the empty description that made the post fail and blocks retry until fixed', () => {
    cy.intercept('GET', '/api/posts/*', {
      ...failedSlotDetailPayload(),
      slot: {
        ...failedSlotDetailPayload().slot,
        description: null,
        error: 'slot has no video description: the agent must send one',
      },
    }).as('emptyDescriptionDetail');
    cy.intercept('PATCH', '/api/schedule/slots/*', { success: true, description: 'Fixed description' }).as(
      'updateDescription',
    );
    cy.intercept('POST', '/api/schedule/slots/*/retry', { success: true, status: 'ready' }).as('retry');
    cy.visit(`/posts/${POST_DETAIL_SLOT_ID}`);
    cy.wait('@emptyDescriptionDetail');

    cy.contains('button', /Editar publicação|Edit post/).scrollIntoView().click();
    cy.contains(/Falhou porque a descrição está vazia|It failed because the description is empty/)
      .scrollIntoView()
      .should('be.visible');
    cy.get('#slot-description').should('have.attr', 'aria-invalid', 'true');
    cy.contains(/Descrição obrigatória|Description required/).should('be.visible');
    cy.contains('button', /Tentar de novo|Try again/).should('be.disabled');

    cy.get('#slot-description').type('Fixed description');
    cy.contains('button', /Tentar de novo|Try again/).should('be.enabled').click();
    cy.wait('@updateDescription').its('request.body').should('deep.equal', { description: 'Fixed description' });
    cy.wait('@retry');
  });

  it('offers to upload new media when the failed media expired', () => {
    cy.intercept('GET', '/api/posts/*', {
      ...failedSlotDetailPayload(),
      slot: { ...failedSlotDetailPayload().slot, retry: 'media_expired' },
    }).as('expiredDetail');
    cy.visit(`/posts/${POST_DETAIL_SLOT_ID}`);
    cy.wait('@expiredDetail');

    cy.contains(/A mídia desta publicação expirou|The media of this post expired/).scrollIntoView().should('be.visible');
    cy.contains('button', /Enviar nova mídia|Upload new media/).scrollIntoView().should('be.visible');
  });
});

export {};
